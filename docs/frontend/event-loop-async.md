---
title: 事件迴圈與 async / await：為什麼畫面會卡住
date: 2026-12-25
tags: [javascript, event-loop, promise, async, await, microtask, settimeout, abortsignal, concurrency]
summary: JavaScript 只有一個主執行緒，一次只做一件事。await 是「先讓出來，等好了再繼續」，不會讓計算變快；同步的重計算照樣會卡住畫面。可以同時做的事用 Promise.all，要限制時間用 AbortSignal.timeout。
decideTitle: 決策速查：該用哪一個？
decide:
  - { q: "好幾個互不相干的請求", a: "Promise.all" }
  - { q: "部分失敗也要拿到其他結果", a: "Promise.allSettled" }
  - { q: "後面的要用到前面的結果", a: "依序 await" }
  - { q: "一百個檔案要上傳", a: "限制同時數，不要全部一起送" }
  - { q: "超過 5 秒就放棄", a: "AbortSignal.timeout(5000)" }
  - { q: "大量計算卡住畫面", a: "Web Worker，或切成小段" }
---

# 事件迴圈與 async / await：為什麼畫面會卡住

> 執行順序和時間都在 Chromium、Node.js 22 實際跑過。

## 一、一個執行緒，輪流做事

```mermaid
%%{init: {"htmlLabels": false, "flowchart": {"wrappingWidth": 400}}}%%
flowchart TB
  A["拿出一個任務執行：點擊事件、setTimeout、網路回應"] --> B["把微任務全部做完：then、await 之後的程式"]
  B --> C["需要的話更新畫面"]
  C --> A
```

瀏覽器的主執行緒要負責跑 JavaScript、處理點擊、排版、畫畫面，而且一次只能做一件。

- **任務**（task）：點擊事件、`setTimeout`、收到網路回應。每一輪拿**一個**
- **微任務**（microtask）：`.then()`、`await` 之後的程式。每一輪要**全部做完**才往下
- 一個任務沒做完，畫面就不會更新，點擊也沒反應

螢幕每秒更新 60 次，一輪只有約 16 ms。一段程式同步跑了 200 ms，使用者就會感覺到卡頓。

### 執行順序

```js
console.log('同步 1')
setTimeout(() => console.log('setTimeout'), 0)
Promise.resolve().then(() => console.log('then'))
;(async () => {
  console.log('async 開頭')      // await 之前都是同步執行
  await null
  console.log('await 之後')
})()
console.log('同步 2')
```

```
同步 1 → async 開頭 → 同步 2 → then → await 之後 → setTimeout
```

規則只有三條：**同步的先跑完 → 微任務全部跑完 → 才輪到下一個任務**。
`setTimeout(fn, 0)` 不是「立刻」，是「排到隊伍後面」。

## 二、await 到底做了什麼

`await` 會**暫停這個函式**，把執行緒讓給別人，等結果好了再回來。所以：

| | 會卡住畫面嗎 |
|---|---|
| `await fetch(…)`，等 3 秒 | ❌ 不會，等待期間執行緒是空的 |
| `for` 迴圈算 3 秒 | ✅ 會 |
| `async` 函式裡的 `for` 迴圈算 3 秒 | ✅ **一樣會**，加上 `async` 不會變成背景執行 |
| `JSON.parse` 一個 50 MB 的字串 | ✅ 會 |

::: warning 微任務塞太多，一樣會卡死
微任務要全部做完才會往下。不斷產生新的微任務（例如遞迴的 `Promise.resolve().then(…)`），計時器和畫面都輪不到。
實測連續塞 200 ms 的微任務，一個 `setTimeout(fn, 0)` 真的等了 200 ms 才執行。
:::

### 計算太重怎麼辦

```js
// 切成小段，每做一批就讓出執行緒，畫面有機會更新
async function processAll(items) {
  for (let i = 0; i < items.length; i++) {
    heavyWork(items[i])
    if (i % 200 === 199) await new Promise((r) => setTimeout(r))
  }
}
```

這裡一定要用 `setTimeout`（任務）讓出來，用 `await Promise.resolve()`（微任務）沒有用，畫面還是不會更新。
真的很重的計算，搬到 [Web Worker](/frontend/web-worker)，主執行緒完全不受影響。

## 三、同時做還是依序做

```js
// ❌ 兩個互不相干，卻一個等一個：各 100 ms，總共 200 ms
const user = await fetchUser()
const news = await fetchNews()

// ✅ 同時發出：總共 100 ms
const [user, news] = await Promise.all([fetchUser(), fetchNews()])
```

| 方法 | 全部成功 | 有一個失敗 |
|---|---|---|
| `Promise.all` | 回傳所有結果 | **立刻失敗**，其他結果拿不到（但請求還是會跑完） |
| `Promise.allSettled` | 每個都有 `status` | 一樣等全部結束，成功失敗都拿得到 |
| `Promise.any` | 第一個成功的 | 忽略失敗，全部失敗才算失敗 |
| `Promise.race` | 第一個結束的 | 第一個結束的是失敗，就是失敗 |

### 迴圈裡的 async

```js
// ❌ forEach 不會等，「完成」會先印出來
items.forEach(async (item) => { await save(item) })
console.log('完成')

// ✅ 依序
for (const item of items) await save(item)

// ✅ 同時
await Promise.all(items.map((item) => save(item)))
```

### 限制同時的數量

100 個檔案用 `Promise.all` 會同時送出 100 個請求，伺服器或瀏覽器都吃不消：

```ts
async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let next = 0
  async function worker() {
    while (next < items.length) {
      const i = next++
      results[i] = await fn(items[i])
    }
  }
  await Promise.all(Array.from({ length: limit }, worker))
  return results
}

await mapLimit(files, 3, uploadFile)   // 永遠只有 3 個在跑，做完一個補一個
```

`next++` 不需要加鎖：同一時間只有一段程式在執行，兩個 worker 不可能同時讀到同一個值。

## 四、錯誤處理

```js
// ❌ 沒有 await，錯誤抓不到，變成 Unhandled rejection
try { save() } catch (e) { showError(e) }

// ❌ 直接 return promise，離開 try 之後才失敗，也抓不到
async function load() {
  try { return fetchData() } catch { return fallback }
}

// ✅ 在 try 裡面 await
async function load() {
  try { return await fetchData() } catch { return fallback }
}
```

不需要等結果的呼叫（例如送統計資料），也要接住錯誤：`sendStats().catch(console.warn)`。

## 五、逾時與取消

`fetch` **沒有預設的逾時**，伺服器一直不回應，它就一直等。

```js
// 5 秒沒回應就放棄
try {
  const res = await fetch(url, { signal: AbortSignal.timeout(5000) })
} catch (e) {
  if (e.name === 'TimeoutError') showMessage('伺服器沒有回應')
  else if (e.name === 'AbortError') return      // 使用者自己取消的
  else throw e                                  // 連線失敗等
}
```

```js
// 使用者可以按取消，又有逾時：兩個條件合在一起
const controller = new AbortController()
cancelButton.onclick = () => controller.abort()

await fetch(url, {
  signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
})
```

`Promise.race` 加計時器也能做到「不等了」，但請求**其實還在跑**。用 `signal` 才是真的中斷連線。

## 六、常見問題

| 狀況 | 原因 |
|---|---|
| 顯示「載入中」之後馬上做重計算，但「載入中」沒出現 | 畫面還沒更新就被計算占住了，先 `await` 一次 `setTimeout` |
| 按鈕連點兩下，送出兩次 | `await` 期間執行緒是空的，第二次點擊進得來。開始時就停用按鈕 |
| `await` 之後 `state` 已經不一樣了 | 等待期間別的程式改過，重新讀取再判斷 |
| 變數印出 `Promise { <pending> }` | 少寫 `await` |

> 單執行緒不代表沒有競爭問題。**每一個 `await` 都是別人可以插進來的地方。**

## 參考資料

- [MDN：Microtasks and the JavaScript runtime environment](https://developer.mozilla.org/en-US/docs/Web/API/HTML_DOM_API/Microtask_guide/In_depth)
- [React hooks：useEffect](/frontend/react-hooks-useeffect)（舊的回應蓋掉新的）
- [Redis 用法與功能介紹](/database/redis)（同樣是單執行緒加事件迴圈）

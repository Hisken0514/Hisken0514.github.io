---
title: Web Worker：把重的計算移出主執行緒
date: 2026-12-25
tags: [web worker, worker, comlink, postmessage, structured clone, transferable, offscreencanvas, vite, 主執行緒, performance, main thread]
summary: Worker 不會讓計算變快，只是讓畫面不會卡住。資料用複製的方式傳遞，所以盡量只傳小的東西；檔案直接把 File 傳進去，在 Worker 裡讀。async 函式裡的錯誤不會觸發 worker.onerror，用 Comlink 可以省掉這些麻煩。
decideTitle: 決策速查：要不要用 Worker？
decide:
  - { q: "計算超過 50 ms，畫面會卡", a: "用 Worker" }
  - { q: "等 API、等資料庫", a: "不用，等待不會卡住畫面" }
  - { q: "要改 DOM", a: "Worker 做不到，算完傳回來再改" }
  - { q: "很大的檔案要解析", a: "把 File 傳給 Worker，在裡面讀" }
  - { q: "很大的 ArrayBuffer", a: "用轉移，不要複製" }
---

# Web Worker：把重的計算移出主執行緒

瀏覽器的主執行緒同時負責執行 JS、排版、繪圖和處理點擊。JS 算太久，其他事情就全部停下來（為什麼見[事件迴圈](/frontend/event-loop-async)）。Worker 是**另一個執行緒**，在裡面算多久都不會擋到畫面。

## 一、差在哪裡

同一段計算（400 萬以內的質數）：

| | 花費時間 | 最久多久沒有更新畫面 |
|---|---|---|
| 主執行緒 | 733 ms | **750 ms**，按鈕按了沒反應 |
| Worker | 736 ms | 17 ms，跟平常一樣順 |

時間**沒有變短**，差別只在使用者有沒有感覺到卡。

## 二、寫法

直接用 `postMessage` 和 `onmessage` 要自己配對「哪個回應是哪個請求的」，很容易寫錯。用 Comlink 這個小套件包起來，看起來就像呼叫一般的非同步函式：

```bash
npm install comlink
```

```ts
// src/stats.worker.ts
import * as Comlink from 'comlink'

const api = {
  async countBy(file: File, key: string) {
    const rows: Record<string, string>[] = JSON.parse(await file.text())
    if (!rows[0] || !(key in rows[0])) throw new Error(`沒有「${key}」這個欄位`)

    const out = new Map<string, number>()
    for (const r of rows) out.set(r[key]!, (out.get(r[key]!) ?? 0) + 1)
    return out
  },
}
export type StatsApi = typeof api
Comlink.expose(api)
```

```ts
// src/stats.ts
import * as Comlink from 'comlink'
import type { StatsApi } from './stats.worker'

const worker = new Worker(new URL('./stats.worker.ts', import.meta.url), { type: 'module' })
export const stats = Comlink.wrap<StatsApi>(worker)
```

```ts
const result = await stats.countBy(file, 'city')   // 型別都在，錯誤也會丟回來
```

::: danger new URL(…) 一定要直接寫在 new Worker(…) 裡面
```ts
const url = new URL('./stats.worker.ts', import.meta.url)
const worker = new Worker(url, { type: 'module' })        // ❌ 開發時正常，建置後壞掉
```

[Vite](/tools/vite) 是靠「`new Worker(new URL(…))`」這個寫法認出來要打包 Worker 的。拆成變數之後，它把 TypeScript 原始碼當成一般檔案塞進網址裡（`data:video/mp2t;base64,…`），瀏覽器看不懂。最麻煩的是 Console 裡**沒有任何錯誤訊息**。
:::

## 三、資料怎麼傳

兩邊**沒有共用記憶體**，傳過去的東西會複製一份。複製也要時間，而且是在主執行緒上做：

| 傳什麼 | 主執行緒卡多久 |
|---|---|
| 1 萬個物件（JSON 約 0.4 MB） | 3 ms |
| 20 萬個物件（JSON 約 8 MB） | 送出 32 ms，收回來 47 ms |
| 100 MB 的 `ArrayBuffer`，複製 | 74 ms |
| 100 MB 的 `ArrayBuffer`，**轉移** | **0.2 ms** |

### 三個原則

**1. 檔案直接傳 `File`，在 Worker 裡讀。** `File` 只是一個參照，傳過去幾乎不用時間。32 MB 的 JSON 檔：

| | 最久多久沒有更新畫面 |
|---|---|
| 主執行緒讀檔、解析、統計 | 155 ms |
| 把 `File` 傳給 Worker | 18 ms |

**2. 只傳回結果，不要傳回全部資料。** 20 萬筆算完只回傳 50 個城市的統計，畫面完全不受影響；把 20 萬筆整個傳回來就卡 47 ms。

**3. 大的 `ArrayBuffer` 用轉移。** 整塊記憶體交給對方，自己這邊就不能再用：

```ts
worker.postMessage({ buf }, [buf])                    // 原生寫法
await api.process(Comlink.transfer(buf, [buf]))       // Comlink 寫法
buf.byteLength                                        // 0，已經是空的了
```

圖片用 `createImageBitmap()` 得到的 `ImageBitmap`、影片的 `VideoFrame` 也可以轉移。

### 有些東西傳不過去

| 東西 | 結果 |
|---|---|
| `Date`、`Map`、`Set`、`Error`、陣列 | ✅ 正常 |
| 函式 | ❌ `DataCloneError: … could not be cloned.` |
| DOM 元素 | ❌ 同上 |
| 自己寫的 class | 資料還在，**方法全部不見** |

最後一種不會報錯，要等到呼叫方法時才發現 `is not a function`。

## 四、錯誤會不見

不用 Comlink、自己寫 `onmessage` 時，最容易踩到這個：

| Worker 裡發生什麼 | 主執行緒的 `worker.onerror` |
|---|---|
| 一般函式丟出例外 | ✅ 收得到，有訊息 |
| **`async` 函式丟出例外** | ❌ **收不到** |
| Worker 的檔案不存在（404） | 收得到，但 `message` 是 `undefined` |

`onmessage` 常常寫成 `async`，出錯時主執行緒就**永遠等不到回應**，畫面一直停在「計算中」。自己包的話，一定要接住再傳回去：

```ts
self.onmessage = async (e: MessageEvent<{ id: number; file: File }>) => {
  const { id, file } = e.data
  try {
    self.postMessage({ id, result: await analyze(file) })
  } catch (err) {
    self.postMessage({ id, error: err instanceof Error ? err.message : String(err) })
  }
}
```

Comlink 已經做好這件事，Worker 裡丟出的錯誤會變成 `await` 那一行的例外，照一般的 `try / catch` 處理就好。

## 五、重複使用和取消

啟動一個 Worker 到收到第一個回應約 5 ms，之後來回一次約 0.1 ms。Worker 裡要載入 WASM 或模型的話，啟動會更久。所以**建立一次、重複使用**，不要每次計算都開新的。

Worker 正在跑迴圈時，收不到新的訊息，所以不能用 `postMessage('取消')` 叫它停。要取消只能整個關掉重開：

```ts
worker.terminate()
```

要同時處理很多件事時，Worker 的數量不要超過 `navigator.hardwareConcurrency`（CPU 的執行緒數），再多也只是輪流執行。

## 六、在 React 裡用

Worker 放在模組最外層，不要放在元件裡，不然每次重新渲染都會多一個。

```tsx
import { stats } from './stats'

function CityStats({ file }: { file: File }) {
  const [result, setResult] = useState<Map<string, number>>()
  const [error, setError] = useState<string>()

  useEffect(() => {
    let ignore = false                       // 換了檔案，舊的結果就不要了
    setResult(undefined)
    setError(undefined)
    stats.countBy(file, 'city').then(
      (r) => { if (!ignore) setResult(r) },
      (e: Error) => { if (!ignore) setError(e.message) },
    )
    return () => { ignore = true }
  }, [file])

  if (error) return <p role="alert">{error}</p>
  if (!result) return <p>計算中…</p>
  return <ul>{[...result].map(([city, n]) => <li key={city}>{city}：{n}</li>)}</ul>
}
```

`ignore` 的用途見 [useEffect](/frontend/react-hooks-useeffect)。

## 七、連畫圖都搬過去：OffscreenCanvas

Worker 不能碰 DOM，但可以接手一個 `<canvas>`：

```ts
const offscreen = canvas.transferControlToOffscreen()
worker.postMessage({ canvas: offscreen }, [offscreen])
```

```ts
// Worker 裡
self.onmessage = (e: MessageEvent<{ canvas: OffscreenCanvas }>) => {
  const ctx = e.data.canvas.getContext('2d')!
  const tick = () => {
    draw(ctx)
    requestAnimationFrame(tick)              // Worker 裡也有
  }
  tick()
}
```

測試時讓主執行緒故意卡住 1 秒，Worker 裡的動畫照樣畫了 70 幾張。圖表、影片、[WebCodecs](/xr/webcodecs-basics) 解碼後的畫面都適合這樣做。

## 八、什麼時候不需要

| 狀況 | 做法 |
|---|---|
| 等 API 回應 | 不用 Worker，`await fetch()` 本來就不會卡 |
| 計算只要 10 ms | 不用，一個畫面的時間內就做完了 |
| 是渲染太多元件造成的卡 | Worker 幫不上忙，見 [React 渲染效能](/frontend/react-rendering-performance) |
| 計算一定要讀 DOM | 切成小段，每段之間讓出主執行緒 |

另外，Worker 的檔案必須和網頁**同一個來源**。放在 CDN 上會得到 `SecurityError: … cannot be accessed from origin …`。

需要兩邊真的共用記憶體（`SharedArrayBuffer`，例如 WASM 多執行緒）時，伺服器要另外設定標頭，見[這篇踩坑紀錄](/pitfalls/github-pages-coop-coep)。

## 參考資料

- 本篇的數字用 Chromium 159、Vite 8、Comlink 4.4 在 2 核心的機器上測量
- [事件迴圈與 async / await](/frontend/event-loop-async)
- [ONNX Runtime Web](/wasm/onnxruntime-web)（在 Worker 裡跑 AI 模型）

---
title: SSR 與 hydration：為什麼畫面出來了卻按不動
date: 2026-12-25
tags: [ssr, hydration, react, nextjs, csr, ssg, hydration-mismatch, useid, usesyncexternalstore, dark-mode]
summary: SSR 是伺服器先送畫好的 HTML，瀏覽器下載完 JS 之後再「接上」事件，這一步叫 hydration。瀏覽器的第一次渲染必須和伺服器畫的一模一樣，所以時間、亂數、localStorage 不能直接用在第一次渲染；不一樣時，輕則重畫一次，重則畫面一直停在錯的內容。
decideTitle: 決策速查：這個值第一次渲染能不能用？
decide:
  - { q: "現在時間、使用者的時區", a: "先畫固定的內容，掛載後再換成當地時間" }
  - { q: "localStorage、螢幕寬度", a: "useSyncExternalStore，給一個伺服器用的預設值" }
  - { q: "需要唯一的 id", a: "useId()，不要用 Math.random()" }
  - { q: "深色模式不想閃一下", a: "在 head 放一小段 script，畫面出現前就設好" }
  - { q: "只有文字會差一點、不重要", a: "suppressHydrationWarning（但畫面不會更新）" }
---

# SSR 與 hydration：為什麼畫面出來了卻按不動

## 一、先分清楚：HTML 是誰、什麼時候產生的

| | HTML 在哪裡產生 | 第一眼看到什麼 | 需要伺服器嗎 | 適合 |
|---|---|---|---|---|
| **CSR**（一般的 SPA） | 瀏覽器，JS 跑完才有內容 | 空白或載入中 | ❌ 靜態主機就好 | 登入後才用的後台、工具 |
| **SSG**（靜態產生） | 建置的時候 | 完整內容 | ❌ | 部落格、文件（本站就是） |
| **SSR**（伺服器渲染） | 每次請求 | 完整內容 | ✅ | 內容常變又要被搜尋、分享的頁面 |

SSR 和 SSG 送到瀏覽器的都是「已經有內容的 HTML」，所以後面說的 hydration 兩種都會遇到。

> 重點：SSR 只讓使用者**更早看到**內容，不會讓他更早能**操作**。要能按，還是得等 JS 下載並執行完。

## 二、hydration 在做什麼

```mermaid
sequenceDiagram
  participant S as 伺服器
  participant B as 瀏覽器
  B->>S: 要求頁面
  S->>S: 執行元件，產生 HTML
  S->>B: 完整的 HTML
  Note over B: 看得到內容<br/>但按鈕還沒有反應
  B->>S: 下載 JS
  S->>B: client.js
  B->>B: 再執行一次元件，和現有的 HTML 比對
  B->>B: 把 onClick 等事件接上去（hydration）
  Note over B: 可以操作了
```

用 React 自己寫，核心只有兩個函式：

```tsx
// 伺服器
import { renderToString } from 'react-dom/server'
const html = renderToString(<App />)
res.end(`<div id="root">${html}</div><script type="module" src="/client.js"></script>`)

// 瀏覽器：不是 createRoot，是 hydrateRoot
import { hydrateRoot } from 'react-dom/client'
hydrateRoot(document.getElementById('root')!, <App />)
```

把 `client.js` 刻意延遲 1.5 秒，在它載入前按計數按鈕 3 次，結果是：

```
JS 載入前按 3 次： 按了 0 次
hydration 之後：   按了 0 次     ← 前面 3 次就這樣不見了
再按 1 次：        按了 1 次
```

這就是「畫面出來了卻按不動」。JS 越大、手機越慢，這段空窗越長。能做的是減少送到瀏覽器的 JS，見 [Next.js App Router 重點](/frontend/nextjs-app-router)的 Server Component。

::: warning 'use client' 不代表只在瀏覽器執行
Next.js 裡標了 `'use client'` 的元件，**一樣會先在伺服器執行一次**產生 HTML。它的意思是「這個元件需要 hydration」，所以在元件最外層直接用 `window`、`localStorage` 還是會出錯。
:::

## 三、hydration mismatch：兩邊畫得不一樣

hydration 時，React 會假設「瀏覽器第一次渲染的結果，和伺服器送來的 HTML **完全相同**」。不同的時候，後果看差在哪裡：

| 差在哪 | 開發模式 | 正式環境的畫面 |
|---|---|---|
| **文字或結構**不同 | `Hydration failed because the server rendered text didn't match the client` | 整塊丟掉（到最近的 `<Suspense>` 為止），在瀏覽器重畫一次：內容正確，但會閃，也白做了 SSR |
| 只有**屬性**不同（`className`、`style`） | `some attributes … didn't match … This won't be patched up` | **不會修正**，一直停在伺服器的值，也沒有錯誤 |
| 加了 `suppressHydrationWarning` 的文字 | 沒有訊息 | **不會修正**，一直停在伺服器的值 |

最麻煩的是第二種：從 localStorage 讀到 `dark`，`className` 卻一直是 `light`，正式環境的 Console 什麼都沒有。

::: tip 開發模式會直接指出哪一行
訊息最後有一段比對，`+` 是瀏覽器畫的，`-` 是伺服器畫的：

```
<p id="time">
+   2025/12/25 上午2:13:20
-   2025/12/24 下午6:13:20
```

正式環境只剩代號 `Minified React error #418`，看到它就回開發模式重現。
:::

## 四、常見原因與修法

| 原因 | 例子 | 改成 |
|---|---|---|
| 時區不同 | 伺服器是 UTC，使用者在台灣 | 掛載後再顯示當地時間（見下面） |
| 亂數、流水號 | `Math.random()`、`crypto.randomUUID()` 當 id | `useId()` |
| 只有瀏覽器有的資料 | `localStorage`、`window.innerWidth` | `useSyncExternalStore` |
| 用 `typeof window` 分兩種畫法 | `typeof window === 'undefined' ? A : B` | 同上，兩邊的第一次要一樣 |
| HTML 巢狀不合法 | `<p>` 裡面放 `<div>` | 改用 `<div>` 包。瀏覽器會自動把 `<p>` 提早結束，結構就變了 |
| 瀏覽器擴充功能改了 HTML | 翻譯、密碼管理工具 | 用無痕模式確認，不是自己的問題 |

### 時間：同一個時區也可能不一樣

直覺的修法是兩邊都指定時區，但這樣**還是會 mismatch**：

```tsx
<p>{date.toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })}</p>
```

```
+   2025/12/25 上午2:13:20
-   2025/12/25 上午2:13:20
```

兩行看起來一樣，其實日期和時間中間的空白不同：Node 22 給的是 `U+2009`（窄空白），Chromium 給的是一般空白。格式化的規則來自兩邊各自內建的語言資料，版本不同就可能有差。

所以**格式化只在一邊做**。穩定的寫法是先畫機器格式，掛載後再換成使用者當地的格式：

```tsx
function LocalTime({ iso }: { iso: string }) {
  const [text, setText] = useState(iso.slice(0, 10))   // 兩邊都是 2025-12-24
  useEffect(() => {
    setText(new Date(iso).toLocaleString('zh-TW'))     // 只在瀏覽器執行
  }, [iso])
  return <time dateTime={iso}>{text}</time>
}
```

在 Next.js 也可以反過來：放在 Server Component 裡格式化好，直接送字串，瀏覽器就不會再算一次。

### localStorage、螢幕寬度：useSyncExternalStore

它的第三個參數就是「伺服器和 hydration 時要用的值」。React 會先用它完成 hydration，再自動換成真正的值，不會有 mismatch：

```tsx
import { useSyncExternalStore } from 'react'

const subscribe = (cb: () => void) => {
  addEventListener('storage', cb)
  return () => removeEventListener('storage', cb)
}

function useSavedTheme() {
  return useSyncExternalStore(
    subscribe,
    () => localStorage.getItem('theme') ?? 'light',   // 瀏覽器
    () => 'light',                                    // 伺服器、hydration 時
  )
}
```

`storage` 事件只有**其他分頁**改資料時才會觸發。同一頁自己改了，要另外通知訂閱者，或直接交給 Zustand 處理。

[Zustand](/frontend/zustand-selectors) 5 的 `persist` 內部就是這樣做，所以從 localStorage 讀回資料不會出現 mismatch 的錯誤。但畫面還是會**先出現預設值、再跳成存的值**，這個閃爍要用下面的方法解決。

### 需要 id：useId

```tsx
function NameField() {
  const id = useId()                        // 伺服器和瀏覽器算出來一樣
  return (
    <>
      <label htmlFor={id}>姓名</label>
      <input id={id} />
    </>
  )
}
```

清單的 `key` 不要用 `useId`，用資料本身的 id。

## 五、深色模式不要閃一下

不管用上面哪一種寫法，第一眼都是預設值。要在**第一眼就正確**，得在畫面出現之前就把主題設好。

| 做法 | 怎麼做 | 代價 |
|---|---|---|
| `<head>` 裡放一小段 script | 瀏覽器讀到就立刻執行，那時 `<body>` 還沒畫 | 有設 CSP 的話，要給這段 script nonce 或 hash |
| 把主題存在 Cookie | 伺服器讀得到，直接畫出正確的版本 | 這一頁變成每個人不同，不能放進共用快取 |

```tsx
<html lang="zh-Hant" suppressHydrationWarning>
  <head>
    <script
      dangerouslySetInnerHTML={{
        __html: "document.documentElement.dataset.theme = localStorage.getItem('theme') || 'light'",
      }}
    />
  </head>
```

CSS 用 `[data-theme='dark'] { … }` 寫。`<html>` 上多了 React 不知道的 `data-theme`，所以要加 `suppressHydrationWarning`。它**只影響這一個標籤**，裡面的元件有 mismatch 還是會提醒你，不用擔心把真正的問題蓋掉。

## 六、把資料交給瀏覽器時的安全問題

自己寫 SSR 時，常把伺服器查到的資料塞進 HTML，讓瀏覽器不用再查一次：

```tsx
// ❌ 資料裡有 </script> 就會被當成 HTML 執行
`<script>window.__DATA__ = ${JSON.stringify(data)}</script>`

// ✅ 把 < 換成 \u003c，解析出來的值完全一樣
`<script>window.__DATA__ = ${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`
```

使用者把名字取成 `</script><script>…</script>`，第一種寫法就會執行他的程式碼。Next.js 傳給 Client Component 的 props 已經處理好，不用自己跳脫。

## 七、串流：慢的部分晚一點送

`renderToString` 要等**全部**資料都好了才送出第一個字。`renderToPipeableStream` 可以先送外殼，`<Suspense>` 裡慢的部分好了再補：

```tsx
<h1>標題</h1>
<Suspense fallback={<p>留言載入中…</p>}>
  <Comments />        {/* 要查 0.8 秒 */}
</Suspense>
```

同一個 HTTP 回應，分兩次送到：

```
26ms   標題、按鈕、「留言載入中…」
815ms  留言的 HTML，加上一小段把它換進去的 script
```

外殼的部分也會先做 hydration，不用等留言。Next.js App Router 的 `loading.tsx` 就是這個機制。

::: warning 中間有 nginx 時
nginx 預設會先把回應存起來再送，串流就沒有效果。後端的回應加上 `X-Accel-Buffering: no` 標頭，或在那個 `location` 設 `proxy_buffering off`。
:::

## 八、上線前怎麼檢查

1. **伺服器用 UTC 跑一次**：`TZ=UTC npm run dev`。本機的伺服器和瀏覽器時區相同，時區問題平常不會出現
2. localStorage 放一些不是預設值的資料，再重新整理
3. DevTools 的 Network 調成慢速 4G，看畫面出來後多久才能按
4. 正式環境用 `hydrateRoot` 的 `onRecoverableError` 把錯誤送回伺服器，不然使用者遇到了你也不知道

```tsx
hydrateRoot(root, <App />, {
  onRecoverableError: (error) => {
    navigator.sendBeacon('/api/client-errors', String(error))
  },
})
```

## 參考資料

- 本篇的訊息、時間和 HTML 都是用 React 19.3、Node 22、Chromium 實際跑出來的
- [Next.js App Router 重點](/frontend/nextjs-app-router)
- [React hooks：useEffect](/frontend/react-hooks-useeffect)
- [前端儲存與 Cookie 安全 Header](/frontend/storage-and-cookie-security)（CSP 的 nonce、Zustand persist）
- [HTTP 快取](/frontend/http-caching)

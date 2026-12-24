---
title: GitHub Pages 不能設標頭，WASM 多執行緒開不起來
date: 2026-12-25
tags: [github-pages, coop, coep, wasm, sharedarraybuffer, service-worker, cross-origin-isolated, threads]
summary: WASM 多執行緒需要 SharedArrayBuffer，瀏覽器只在「跨來源隔離」的頁面開放，而這要靠 COOP、COEP 兩個回應標頭。GitHub Pages 不能自訂標頭，解法是用 Service Worker 攔下回應補上標頭，並保留單執行緒的退路。
decideTitle: 快速判斷：為什麼不能用多執行緒？
decide:
  - { q: "SharedArrayBuffer is not defined", a: "頁面沒有跨來源隔離" }
  - { q: "能自己設定伺服器標頭", a: "直接加 COOP、COEP，不需要 Service Worker" }
  - { q: "GitHub Pages 這類靜態空間", a: "Service Worker 補標頭" }
  - { q: "加了之後外部圖片全部破圖", a: "改放自己的網站，或加 crossorigin 屬性" }
  - { q: "還是開不起來", a: "numThreads 設 1，功能照常、只是比較慢" }
---

# GitHub Pages 不能設標頭，WASM 多執行緒開不起來

::: danger 問題
在瀏覽器裡用 WASM 跑模型，本機開發時可以開多執行緒，部署到 GitHub Pages 之後變成：

```
ReferenceError: SharedArrayBuffer is not defined
```

或是沒有報錯，但只用到一個執行緒，速度慢很多。
:::

## 環境

- 靜態網站放在 GitHub Pages
- 用到需要多執行緒的 WASM（ONNX Runtime Web、FFmpeg.wasm 等）
- 用 Chromium 重現，伺服器同樣不送任何額外標頭

## 原因

多個執行緒要共用同一塊記憶體，靠的是 `SharedArrayBuffer`。但它可以被拿來做出非常精準的計時器，配合 CPU 的漏洞（Spectre）偷讀其他網站的資料，所以瀏覽器只在**跨來源隔離**（cross-origin isolated）的頁面開放。

要進入這個狀態，HTML 的回應必須帶兩個標頭：

```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

| 標頭 | 意思 |
|---|---|
| COOP `same-origin` | 不和其他網站的視窗放在同一個群組 |
| COEP `require-corp` | 只載入「明確同意被別人嵌入」的資源 |

本機開發可以在開發伺服器的設定加上去；**GitHub Pages 沒有提供設定回應標頭的方法**，`<meta>` 標籤也不能取代這兩個標頭。

在 console 輸入這行就知道目前的狀態：

```js
crossOriginIsolated   // false 就是沒有隔離
```

## 解法

Service Worker 可以攔截頁面的所有請求，並且自己組出回應。只要頁面本身也是從它那裡拿到的，補上去的標頭就算數。

### 1. Service Worker：替每個回應加上標頭

```js
// coi-sw.js，要放在網站的根目錄（或和頁面同一層）
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.cache === 'only-if-cached' && req.mode !== 'same-origin') return
  event.respondWith(
    fetch(req).then((res) => {
      if (res.status === 0) return res            // 不透明的回應不能改
      const headers = new Headers(res.headers)
      headers.set('Cross-Origin-Opener-Policy', 'same-origin')
      headers.set('Cross-Origin-Embedder-Policy', 'require-corp')
      return new Response(res.body, {
        status: res.status,
        statusText: res.statusText,
        headers,
      })
    }),
  )
})
```

### 2. 註冊之後重新整理一次

第一次造訪時，HTML 是直接從 GitHub Pages 拿到的，Service Worker 還來不及介入，所以要重新整理一次：

```js
// coi-register.js，放在 <head> 最前面，不要加 type="module"
if (!crossOriginIsolated && 'serviceWorker' in navigator && isSecureContext) {
  navigator.serviceWorker.register('./coi-sw.js').then(async () => {
    await navigator.serviceWorker.ready
    if (sessionStorage.getItem('coi-reloaded')) return   // 避免無限重新整理
    sessionStorage.setItem('coi-reloaded', '1')
    location.reload()
  })
}
```

實測的狀態變化：

| | `crossOriginIsolated` | `SharedArrayBuffer` |
|---|---|---|
| 第一次載入 | `false` | 不存在 |
| 自動重新整理之後 | **`true`** | 可以用 |
| 之後每次造訪 | `true` | 可以用 |

### 3. 處理外部資源

COEP 開啟後，其他網站的圖片、腳本、字型**預設會被擋掉**。測試三種圖片：

| 圖片 | 隔離後 |
|---|---|
| 對方沒有特別的標頭 | ❌ 載入失敗 |
| 對方送 `Cross-Origin-Resource-Policy: cross-origin` | ✅ |
| 對方支援 CORS，而且 `<img crossorigin>` | ✅ |

最省事的做法是把需要的檔案都放在自己的網站。`fetch` 抓外部的模型檔不受影響，只要對方支援 CORS。

COEP 另外有一個比較寬鬆的值 `credentialless`，但 Safari 不支援，要顧到 iPhone 就用 `require-corp`。

### 4. 一定要有退路

無痕模式、公司的瀏覽器政策、不支援的 WebView，都可能讓 Service Worker 不能用。執行緒數要依照實際狀態決定，不要寫死：

```js
const threads = crossOriginIsolated
  ? Math.min(4, navigator.hardwareConcurrency || 1)
  : 1
```

::: warning 能設定標頭就不要用這招
自己有伺服器，或用 Cloudflare Pages、Netlify 這類可以設定標頭的平台，直接加兩行設定就好。
Service Worker 的做法第一次會多重新整理一次，之後更新網站也要多顧一層快取問題。
:::

::: tip 下次怎麼避免
- 要用 WASM 多執行緒，選部署平台時先確認「能不能自訂回應標頭」
- 本機開發伺服器會幫你加標頭，所以**本機可以不代表部署後可以**。上線前用一個不加標頭的靜態伺服器測一次
- 頁面上顯示目前的執行緒數，使用者回報「很慢」時比較好判斷
:::

## 參考資料

- [MDN：Window.crossOriginIsolated](https://developer.mozilla.org/en-US/docs/Web/API/Window/crossOriginIsolated)
- [前端儲存與 Cookie 安全 Header](/frontend/storage-and-cookie-security)（COOP、COEP、CORP 的說明）

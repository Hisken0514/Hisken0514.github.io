---
title: Service Worker 與 PWA：離線、更新與安裝
date: 2026-12-25
tags: [service-worker, pwa, offline, cache-storage, manifest, push, workbox]
summary: Service Worker 是夾在頁面和網路之間的程式，可以決定每個請求要走快取還是網路，所以能做到離線使用。最難的不是離線，是「更新」：新版會排隊等所有舊分頁關掉才生效，要自己做提示。沒有離線需求就不要裝，它會多一層快取問題。
decideTitle: 決策速查：這個檔案用哪種策略？
decide:
  - { q: "HTML 頁面", a: "先走網路，失敗才用快取或離線頁" }
  - { q: "檔名有雜湊的 JS、CSS、圖片", a: "先用快取" }
  - { q: "檔名固定的檔案", a: "不要先用快取，會拿到舊版" }
  - { q: "API 資料", a: "不要在這裡快取，交給 TanStack Query 或 IndexedDB" }
  - { q: "只想讓使用者加到主畫面", a: "只要 manifest，不一定需要 Service Worker" }
---

# Service Worker 與 PWA：離線、更新與安裝

> 範例程式在 Chromium 實際跑過：安裝、改版更新、斷網三種狀況。

## 一、它是什麼

```mermaid
%%{init: {"htmlLabels": false, "flowchart": {"wrappingWidth": 300}}}%%
flowchart LR
  P["頁面"] --> S["Service Worker"]
  S --> C["快取（Cache Storage）"]
  S --> N["網路"]
```

- 在背景執行的獨立程式，**沒有畫面，不能碰 DOM**
- 頁面發出的請求都會先經過它，由它決定怎麼回應
- 沒事時會被瀏覽器關掉，有事件才叫醒，所以**不能把狀態存在變數裡**
- 只在 HTTPS 或 `localhost` 才能用
- 只管得到自己所在的路徑以下：放在 `/js/sw.js` 就只能控制 `/js/`，所以通常放在根目錄

**PWA**（漸進式網頁應用）是「像 App 的網頁」的統稱，由兩個部分組成：

| | 負責 |
|---|---|
| `manifest.webmanifest` | 名稱、圖示、打開時有沒有網址列。寫法見 [全螢幕按鈕在 iPhone 上沒反應](/pitfalls/fullscreen-not-available) |
| Service Worker | 離線、背景更新、推播通知 |

## 二、需要嗎？

| 需求 | 需要 Service Worker 嗎 |
|---|---|
| 地下室、倉庫、展場等網路不穩的地方也要能用 | ✅ |
| 推播通知 | ✅ |
| 加快重複造訪的速度 | ❌ [HTTP 快取](/frontend/http-caching) 就夠了 |
| 加到主畫面、沒有網址列 | ❌ 只要 manifest |
| 一般的公司後台、部落格 | ❌ 不要裝 |

裝了之後，瀏覽器裡就多了一層**你自己寫的快取**。寫錯的話，使用者會一直看到舊版，而且你沒辦法從伺服器叫它更新。

## 三、完整範例

```js
// sw.js，放在網站根目錄
const CACHE = 'app-v3'                        // 每次改版就換名稱
const PRECACHE = ['/offline.html']

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)))
})

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys()          // 清掉舊版的快取
    await Promise.all(
      keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)),
    )
    await self.clients.claim()                // 立刻接管已經打開的頁面
  })())
})

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting()
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== location.origin) return
  if (url.pathname.startsWith('/api/')) return        // API 不處理

  if (request.mode === 'navigate') {
    // 頁面：先走網路，斷線才顯示離線頁
    event.respondWith(
      fetch(request).catch(() => caches.match('/offline.html')),
    )
    return
  }

  if (url.pathname.startsWith('/assets/')) {
    // 檔名有雜湊的靜態檔：有快取就用
    event.respondWith((async () => {
      const cached = await caches.match(request)
      if (cached) return cached
      const res = await fetch(request)
      if (res.ok) {
        const cache = await caches.open(CACHE)
        event.waitUntil(cache.put(request, res.clone()))
      }
      return res
    })())
  }
})
```

沒有呼叫 `respondWith` 的請求，就照平常的方式走網路。

::: danger 先用快取的策略，只能用在檔名有雜湊的檔案
如果 `app.js` 檔名固定，又設成「有快取就用」，部署新版之後會變成：

| | 內容 |
|---|---|
| 頁面 HTML（走網路） | 第 2 版 |
| `app.js`（走快取） | **第 1 版** |

這是實際測試的結果，和 [手機把新舊版的檔案混著用](/pitfalls/stale-cache-mixed-versions) 是同一種問題，只是這次是自己造成的。
:::

## 四、更新：最容易出問題的地方

`sw.js` 內容有變，瀏覽器就會在背景安裝新的，但**不會馬上生效**：

```mermaid
%%{init: {"htmlLabels": false, "flowchart": {"wrappingWidth": 300}}}%%
flowchart LR
  A["installing 下載中"] --> B["waiting 等待中"] --> C["active 生效"]
```

只要還有任何一個分頁在用舊版，新版就停在 `waiting`。**按重新整理也沒用**，要全部關掉才會換。這是為了避免同一個網站的兩個分頁，一個用新的、一個用舊的。

比較好的做法是提示使用者，按了再更新：

```js
async function setupServiceWorker(askToUpdate) {
  if (!('serviceWorker' in navigator)) return
  const reg = await navigator.serviceWorker.register('/sw.js')

  const prompt = () => {
    if (reg.waiting && navigator.serviceWorker.controller) {
      askToUpdate(() => reg.waiting.postMessage('SKIP_WAITING'))
    }
  }
  prompt()                                       // 上次就在等了
  reg.addEventListener('updatefound', () => {
    reg.installing.addEventListener('statechange', prompt)
  })

  let reloading = false
  const hadController = !!navigator.serviceWorker.controller
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return      // 第一次安裝不用重新整理
    reloading = true
    location.reload()
  })
}

setupServiceWorker((update) => {
  showToast('有新版本', { action: '更新', onClick: update })
})
```

| 步驟 | 狀態 |
|---|---|
| 部署新版，使用者打開網站 | 先用舊的，幾秒後在背景裝好新的，出現提示 |
| 按下「更新」 | 新版生效 → 舊快取清掉 → 自動重新整理 |

::: warning 不要直接在 install 裡 skipWaiting
這樣新版會在使用者操作到一半時突然換掉，舊頁面配上新的快取，動態載入的檔案可能已經不存在。除非你的 Service Worker 完全不快取東西。
:::

## 五、離線時的資料

Cache Storage 適合存「檔案」，資料要存進 IndexedDB（寫法見 [IndexedDB 實務](/frontend/indexeddb)）：

- **讀**：連線時把清單存進 IndexedDB，離線時從那裡讀，畫面標示「資料更新於 3 小時前」
- **寫**：離線時先存成待送清單，恢復連線再依序送出。要處理重複送出（用 [冪等](/frontend/http-methods-status) 的設計）和衝突（別人也改了同一筆）

`navigator.onLine` 只代表「有連上某個網路」，不保證連得到你的伺服器。判斷要不要重送，以實際請求的結果為準。

恢復連線時自動在背景補送的 API（Background Sync），Safari 和 Firefox 都不支援，所以仍要在頁面打開時自己檢查一次待送清單。

## 六、各平台支援

| 功能 | Chrome / Android | Safari / iPhone |
|---|---|---|
| 離線快取 | ✅ | ✅ |
| 網頁自己跳出「安裝」按鈕 | ✅ `beforeinstallprompt` | ❌ 要請使用者手動「加入主畫面」 |
| 推播通知 | ✅ | ✅ iOS 16.4 以後，**要先加入主畫面** |
| 背景同步 | ✅ | ❌ |

## 七、除錯與移除

DevTools → Application → Service Workers：

- **Update on reload**：開發時打開，每次重新整理都用最新的
- **Bypass for network**：暫時跳過 Service Worker，判斷問題是不是它造成的
- **Unregister**：移除

### 不想用了，怎麼從使用者的瀏覽器移除

直接刪掉 `sw.js` 檔案**沒有用**，舊的還會繼續執行。要部署一個「自我解除」的版本，並保留一段時間：

```js
// sw.js
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) await caches.delete(key)
    await self.registration.unregister()
    for (const client of await self.clients.matchAll({ type: 'window' })) {
      client.navigate(client.url)
    }
  })())
})
```

::: tip 實務上用工具產生
自己維護要快取的檔案清單很容易漏。Vite 專案用 `vite-plugin-pwa`（底層是 Workbox），會依建置結果自動產生清單和更新提示。先看懂上面的原理，出問題時才知道要查哪裡。
:::

## 參考資料

- [MDN：Using Service Workers](https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API/Using_Service_Workers)
- [HTTP 快取：Cache-Control、ETag 與檔名雜湊](/frontend/http-caching)
- [前端儲存與 Cookie 安全 Header](/frontend/storage-and-cookie-security)（IndexedDB）

---
title: 全螢幕按鈕在 iPhone 上沒反應
date: 2026-12-25
tags: [fullscreen, iphone, safari, pwa, manifest, mobile, feature-detection]
summary: iPhone 的 Safari 不支援 Fullscreen API（iPad 才有），按鈕按了不會有任何反應。先偵測能不能用，不能用就改成顯示「加入主畫面」的說明，再搭配 web app manifest，從主畫面打開時就沒有網址列。
decideTitle: 快速判斷：為什麼進不了全螢幕？
decide:
  - { q: "iPhone 的任何瀏覽器", a: "不支援，改用「加入主畫面」" }
  - { q: "Permissions check failed", a: "不是由使用者點擊直接觸發" }
  - { q: "網頁被嵌在別人的 iframe 裡", a: "iframe 要加 allow=\"fullscreen\"" }
  - { q: "只是要播影片", a: "用 video 元素內建的全螢幕，iPhone 也可以" }
---

# 全螢幕按鈕在 iPhone 上沒反應

::: danger 問題
網頁上做了「全螢幕」按鈕，電腦和 Android 都正常，在 iPhone 上按了**完全沒反應**，畫面上也沒有錯誤訊息。
:::

## 環境

- 需要大畫面的網頁（3D 場景、儀表板、遊戲）
- 支援狀況查自 MDN 的 browser-compat-data 8.1.14（2026 年 12 月，iOS Safari 27.3）
- 點擊觸發、iframe 的行為用 Chromium 實測

## 原因

`requestFullscreen()` 不是每個裝置都有：

| 裝置 | 支援 |
|---|---|
| Chrome、Edge、Firefox（電腦） | ✅ |
| Android Chrome、Samsung Internet、Quest 瀏覽器 | ✅ |
| Mac 的 Safari | ✅ 16.4 以後 |
| iPad 的 Safari | 部分支援：會有一個拿不掉的關閉按鈕，往下滑就會離開 |
| **iPhone 的 Safari** | ❌ 沒有這個 API |

::: warning iPhone 換一個瀏覽器也沒用
iPhone 上的 Chrome、Firefox 底層通常和 Safari 是同一個引擎，一樣不能用。
:::

如果程式直接呼叫 `el.requestFullscreen()`，在 iPhone 上會丟出「不是函式」的錯誤，只出現在 console，使用者看到的就是沒反應。

支援的瀏覽器也有兩個限制：

| 限制 | 沒遵守時 |
|---|---|
| 必須由使用者的操作**直接觸發** | `TypeError: Permissions check failed` |
| 在 iframe 裡，外層要允許 | `document.fullscreenEnabled` 是 `false` |

所以頁面一載入就自動進入全螢幕是做不到的；點擊之後先 `await` 一段很久的事情再呼叫，也可能失敗。

## 解法

### 1. 先偵測，再決定顯示什麼

不要用 User-Agent 猜裝置，直接問瀏覽器支不支援：

```ts
const root = document.documentElement
const canFullscreen =
  document.fullscreenEnabled === true &&
  typeof root.requestFullscreen === 'function'

// 已經是從主畫面打開的（沒有網址列），就不需要按鈕
const isStandalone =
  matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches

const button = document.querySelector<HTMLButtonElement>('#fullscreen')!
button.hidden = isStandalone

button.addEventListener('click', async () => {
  if (!canFullscreen) {
    showInstallHint()          // 顯示說明，不要默默沒反應
    return
  }
  try {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await root.requestFullscreen()
  } catch (e) {
    showInstallHint()
  }
})

// 使用者也可能按 Esc 離開，按鈕文字要跟著事件更新，不要自己記狀態
document.addEventListener('fullscreenchange', () => {
  button.textContent = document.fullscreenElement ? '離開全螢幕' : '全螢幕'
})
```

說明文字寫清楚步驟：

> 這台裝置不支援全螢幕。請點 Safari 的「分享」→「加入主畫面」，再從主畫面打開，就不會有網址列。

### 2. 加上 web app manifest

加入主畫面之後，要用什麼樣子打開，由 manifest 決定：

```html
<link rel="manifest" href="/manifest.webmanifest" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
```

```json
{
  "name": "3D 場景檢視器",
  "short_name": "3D 檢視",
  "start_url": "./",
  "display": "fullscreen",
  "background_color": "#ffffff",
  "icons": [
    { "src": "icon-192.png", "sizes": "192x192", "type": "image/png" },
    { "src": "icon-512.png", "sizes": "512x512", "type": "image/png" }
  ]
}
```

| `display` | 效果 | iPhone |
|---|---|---|
| `fullscreen` | 連狀態列都不顯示 | ❌ 不支援，自動改用 `standalone` |
| `standalone` | 沒有網址列，保留狀態列 | ✅ |
| `minimal-ui` | 有簡單的上一頁按鈕 | ❌ |
| `browser` | 一般分頁 | ✅ |

寫 `fullscreen` 就好，不支援的裝置會自己往下退。

### 3. 版面要避開瀏海和底部橫條

`viewport-fit=cover` 會讓內容延伸到螢幕邊緣，按鈕可能被瀏海或底部橫條擋住：

```css
.toolbar {
  padding-bottom: env(safe-area-inset-bottom);
}
.stage {
  height: 100dvh;   /* 不要用 100vh，手機網址列出現時會超出畫面 */
}
```

::: tip 下次怎麼避免
- 用到「比較新」或「和裝置有關」的 API，先查 iOS Safari 的支援狀況，**iPhone 和 iPad 可能不一樣**
- 按鈕按下去一定要有反應：成功、或告訴使用者為什麼不行
- 需要 iPhone 也能接近全螢幕的功能，一開始就把 manifest 加上去，不要等使用者反應
:::

## 參考資料

- MDN browser-compat-data 8.1.14（npm 套件 `@mdn/browser-compat-data`）：`api.Element.requestFullscreen`、`manifests.webapp.display`
- [Quest 瀏覽器的 WebXR 地雷](/pitfalls/webxr-quest-browser)

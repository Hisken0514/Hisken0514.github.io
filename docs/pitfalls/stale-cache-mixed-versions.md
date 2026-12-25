---
title: 更新網站後，手機把新舊版的檔案混著用
date: 2026-12-25
tags: [cache, http-cache, cache-busting, github-pages, mobile, es-module, import-map]
summary: 每個檔案的快取各自到期，更新後可能拿到「新的腳本配舊的資料」，畫面就壞掉，而且手機沒有強制重新整理。解法是在網址加上版本，讓新版的每個檔案都是新網址；有打包工具就用檔名雜湊，不要自己維護。
decideTitle: 決策速查：怎麼避免新舊混用？
decide:
  - { q: "有用 Vite 等打包工具", a: "檔名雜湊（預設就有），資料檔也用 import 引入" }
  - { q: "沒有打包工具", a: "HTML 裡的 app.js?v=版本，資料檔沿用同一個 v" }
  - { q: "模組裡還有 import 別的模組", a: "import map，或乾脆打包" }
  - { q: "能自己設定回應標頭", a: "HTML 用 no-cache，帶版本的檔案快取一年" }
---

# 更新網站後，手機把新舊版的檔案混著用

::: danger 問題
部署新版之後，有些人的手機畫面是壞的：按鈕沒反應、資料欄位是空的、出現 `undefined`。
電腦按 `Ctrl + F5` 就好了，手機怎麼重新整理都沒用，過一陣子又自己恢復正常。
:::

## 環境

- 沒有打包工具的靜態網站：HTML 引用 `app.js`，`app.js` 再用 `fetch` 讀 `data.json`
- 這一版**同時改了**腳本和資料的格式
- 用 Chromium 重現：伺服器回 `Cache-Control: max-age=3`，把常見的快取時間縮短成 3 秒來觀察

## 原因

瀏覽器快取是**每個檔案各自計時**的。使用者不是在同一瞬間載入所有檔案，到期時間也就不同：

| 時間 | 發生什麼 |
|---|---|
| 0 秒 | 打開網頁，快取 `index.html`、`app.js` 第 1 版 |
| 1.8 秒 | 按下按鈕，才載入 `data.json` 第 1 版 |
| — | 部署第 2 版，兩個檔案都改了 |
| 3.5 秒 | 重新打開：`app.js` 過期了，拿到**第 2 版**；`data.json` 還沒過期，用快取的**第 1 版** |

重現的結果：

```
app v2 | util v2 | data v1
```

新的腳本去讀舊格式的資料，就壞了。這種狀況會一直持續到最後一個檔案過期為止，所以「過一陣子就自己好了」，也因此很難重現。

手機比電腦更常遇到，因為沒有 `Ctrl + F5`。一般的重新整理不保證每個檔案都重新下載。

::: info GitHub Pages 不能自己設定快取時間
所有檔案都是固定的短時間快取，沒辦法針對單一檔案調整。想知道實際的值，用 `curl -I 網址` 看 `cache-control`。
:::

## 解法

核心觀念：**快取是用「完整網址」當鑰匙的**。`app.js?v=2` 和 `app.js?v=1` 對瀏覽器來說是兩個不同的檔案，新網址一定會重新下載。

### 1. 整組檔案用同一個版本號

HTML 帶上版本：

```html
<script type="module" src="/app.js?v=20261225"></script>
```

`app.js` 從自己的網址讀出版本，再傳給資料檔，版本號就只需要維護一個地方：

```js
// app.js
const VERSION = new URL(import.meta.url).searchParams.get('v') ?? ''

export async function loadData() {
  const res = await fetch(`/data.json?v=${VERSION}`)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}
```

HTML 是新的，後面整串就都是新的；HTML 是舊的，整串都是舊的，**不會混在一起**。

### 2. 小心模組裡的 import

`app.js` 裡如果寫 `import { util } from './util.js'`，這個網址**沒有版本**，還是會拿到舊的。實測：

| 做法 | 部署後馬上重新打開 |
|---|---|
| 只有 `app.js?v=2` 帶版本 | app v2、**util v1**、data v2 |
| 再加上 import map | app v2、util v2、data v2 ✅ |

```html
<script type="importmap">
{
  "imports": {
    "/util.js": "/util.js?v=20261225"
  }
}
</script>
<script type="module" src="/app.js?v=20261225"></script>
```

檔案一多就很難維護，這時候應該改用打包工具。

### 3. 部署時自動換版本號

手動改一定會忘記。在 GitHub Actions 部署前，用 commit 編號取代掉：

```yaml
- run: sed -i "s/__VERSION__/${GITHUB_SHA::8}/g" index.html
```

```html
<script type="module" src="/app.js?v=__VERSION__"></script>
```

### 4. 長期的做法：檔名雜湊

[Vite](/tools/vite) 這類工具會產生 `app-3f9a2c1b.js`，內容有變檔名就變，完全不用自己管版本。
資料檔也用 `import` 引入，就會一起被處理：

```js
import dataUrl from './data.json?url'   // Vite：打包後變成 /assets/data-8c1d.json
const data = await fetch(dataUrl).then((r) => r.json())
```

### 5. 再加一道保險：資料自己帶版本

就算混到了，也要顯示看得懂的訊息，而不是壞掉的畫面：

```js
const data = await loadData()
if (data.schema !== 2) {
  throw new Error('資料版本不符，請稍後重新整理')
}
```

::: tip 下次怎麼避免
- 腳本和資料的格式要一起改的時候，一定要換版本號
- 改格式時盡量「只新增欄位、不改名、不刪除」，舊腳本讀新資料也不會壞
- 自己的伺服器可以這樣設定：HTML 用 `Cache-Control: no-cache`（每次都確認有沒有新版），帶版本或雜湊的檔案用 `max-age=31536000, immutable`
- 部署後用手機的**一般視窗**測，不要只用無痕模式。無痕模式沒有舊快取，測不出這個問題
:::

## 參考資料

- [MDN：HTTP caching](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Caching)（Cache busting）

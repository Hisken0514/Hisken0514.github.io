---
title: Vite：環境變數、代理、分包，以及部署後的坑
date: 2026-12-25
order: 7
tags: [vite, rolldown, env, proxy, code-splitting, build, react, deploy, bundle, lazy]
summary: VITE_ 開頭的變數會原封不動寫進打包結果，任何人都看得到，而且建置完就固定了。開發時用 proxy 連後端，部署後記得 index.html 不能快取，並處理「舊分頁載不到新檔案」造成的整頁空白。
decideTitle: 決策速查：這個設定寫在哪裡？
decide:
  - { q: "開發時呼叫後端 API", a: "程式寫 /api/…，server.proxy 轉給後端" }
  - { q: "密碼、金鑰", a: "不能放前端。VITE_ 開頭的一定會公開" }
  - { q: "用手機連開發中的網站", a: "vite --host" }
  - { q: "第一次載入太慢", a: "先看打包內容，再用 lazy() 拆頁面" }
  - { q: "放在子路徑底下", a: "base: '/子路徑/'" }
---

# Vite：環境變數、代理、分包，以及部署後的坑

範例用 Vite 8.4。Vite 8 的打包工具換成 Rolldown（用 Rust 寫的），一個小專案建置不到 0.2 秒；有些舊設定因此改了名稱，見[第八節](#八、從舊文章抄設定時要換的寫法)。

## 一、三個指令在做什麼

```bash
npm create vite@latest myapp -- --template react-ts
```

| 指令 | 做什麼 |
|---|---|
| `vite` | 開發伺服器。不打包，瀏覽器要哪個檔案才轉哪個 |
| `vite build` | 打包到 `dist/`，給正式環境用 |
| `vite preview` | 在本機看打包結果。**不是**正式的伺服器 |

::: warning Vite 不檢查型別
不管開發還是打包，Vite 都只是把型別**拿掉**，有型別錯誤一樣會過。範本的 `build` 寫成 `tsc -b && vite build` 就是這個原因，不要把前半段刪掉。
:::

## 二、常用設定

```ts
// vite.config.ts
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react()],
  resolve: { tsconfigPaths: true },          // 直接用 tsconfig 的 paths（@/…）
  server: {
    port: 5173,
    strictPort: true,                        // port 被占用就報錯，不要偷偷換一個
    proxy: {
      '/api': 'http://localhost:3000',
      '/ws': { target: 'ws://localhost:3000', ws: true },
    },
  },
  build: { sourcemap: 'hidden' },            // 產生 source map，但檔案裡不寫它的位置
})
```

`sourcemap: 'hidden'` 的 `.map` 檔還是在 `dist/` 裡，部署時不要一起放上去，留著查錯誤用。

## 三、環境變數：會公開，而且建置完就固定

```bash
# .env
VITE_API_URL=https://api.example.com
DB_PASSWORD=super-secret          # 沒有 VITE_ 開頭
```

```ts
import.meta.env.VITE_API_URL      // "https://api.example.com"
import.meta.env.DB_PASSWORD       // undefined，前端拿不到
import.meta.env.MODE              // "development" 或 "production"
```

只有 `VITE_` 開頭的才會給前端，打包時直接把**值**寫進 JS。在打包結果裡搜尋：

```
VITE_SECRET_KEY 的值   → 找得到，任何人打開 DevTools 都看得到
DB_PASSWORD 的值       → 找不到
```

::: danger 前端沒有「保密的環境變數」
API 金鑰放進 `VITE_…` 就等於公開。需要金鑰的呼叫，要由後端代為處理。
:::

### 檔案的優先順序

後面的蓋掉前面的：

| 檔案 | 什麼時候讀 | 進 git 嗎 |
|---|---|---|
| `.env` | 永遠 | ✅ |
| `.env.local` | **永遠**，包含 `vite build` | ❌ |
| `.env.production` | `vite build` | ✅ |
| `.env.production.local` | `vite build` | ❌ |

容易踩到的是第二列：本機的 `.env.local` 寫了 `VITE_API_URL=http://localhost:3000`，在自己電腦上執行 `npm run build`，**正式版的 API 位址就變成 localhost**。用 Docker 建置時也一樣，`.dockerignore` 要排除 `.env*.local`（見 [Dockerfile 指令速查](/devops/dockerfile)）。

只想影響開發模式的設定，放在 `.env.development.local`。

### 同一個映像要部署到好幾個環境

變數在建置時就寫死了，所以測試、正式環境得各建一次，或是換個做法：

| 做法 | 說明 |
|---|---|
| **前端一律呼叫 `/api/…`**，由 nginx 轉給後端 | 最簡單，根本不需要這個變數，也沒有 [CORS](/frontend/cors) 問題 |
| 啟動時才產生設定檔 | `index.html` 先載入 `/config.js`，容器啟動時依環境變數產生這個檔案 |

## 四、開發時連後端、用手機看

前端在 `localhost:5173`，後端在 `localhost:3000`，直接呼叫會被 CORS 擋。設好 `proxy` 之後，程式一律寫相對路徑 `fetch('/api/users')`，開發和正式環境的程式碼就完全一樣。

要用手機或另一台電腦看：

```bash
npx vite --host
```

```
➜  Local:   http://localhost:5173/
➜  Network: http://192.0.2.10:5173/      ← 手機開這個
```

用網域或通道服務連進來時，會看到：

```
Blocked request. This host ("dev.example.com") is not allowed.
To allow this host, add "dev.example.com" to `server.allowedHosts` in vite.config.js.
```

照它說的加進 `server.allowedHosts` 就好。不要圖方便設成 `true`，這個檢查是防止別的網站偷讀你開發中的程式碼。

手機用 `http://192.0.2.10` 開的時候不算安全環境，相機、`crypto.subtle` 這類 API 不能用，見[用 http://IP:port 開網站，按登入沒反應](/pitfalls/crypto-subtle-http-login)。

## 五、圖片和靜態檔放哪裡

| | `import url from './logo.png'` | 放在 `public/` |
|---|---|---|
| 打包後的網址 | `/assets/logo-BSLr1EZR.png`（內容變、檔名就變） | `/logo.png`（永遠不變） |
| 檔案不見時 | 建置就失敗 | 上線才發現 404 |
| 4 KB 以下的小圖 | 直接寫進 JS，少一次請求 | 不處理 |
| 適合 | 絕大多數的圖片、字型、資料檔 | `favicon.ico`、`robots.txt` 這種網址固定的 |

檔名帶雜湊才能放心快取很久，見 [HTTP 快取](/frontend/http-caching)。

## 六、第一次載入太慢：先看，再拆

先看是誰占空間：

```bash
npm install -D rollup-plugin-visualizer
```

```ts
import { visualizer } from 'rollup-plugin-visualizer'
// plugins 加上：visualizer({ filename: 'stats.html', gzipSize: true })
```

建置後打開 `stats.html`，方塊越大占越多。常見的兇手是整包引入的圖示、圖表、日期套件。

最有效的是把**不是每個人都會打開的頁面**拆出去，點了才下載：

```tsx
import { lazy, Suspense } from 'react'

const Report = lazy(() => import('./pages/Report'))

<Suspense fallback={<p>載入中…</p>}>
  <Report />
</Suspense>
```

另外可以把很少更新的套件獨立成一個檔案。總大小不會變，但改自己的程式時，使用者不用重新下載 React：

```ts
build: {
  rolldownOptions: {
    output: {
      codeSplitting: {
        groups: [{ name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ }],
      },
    },
  },
},
```

```
dist/assets/index-BcqhOkpY.js     3.44 kB   ← 自己的程式，常常變
dist/assets/react-qlmahkq8.js   217.53 kB   ← 不太會變
```

## 七、更新網站後，有人點了按鈕整頁變空白

使用者早上打開網頁，中午你部署了新版。他下午才點「報表」，瀏覽器去要 `Report-舊雜湊.js`，伺服器上已經沒有了：

```
Failed to fetch dynamically imported module:
https://app.example.com/assets/Report-Bw9uZzrB.js
```

React 沒有接到這個錯誤，**整個畫面就清空**。伺服器如果把找不到的網址都回 `index.html`（SPA 常見設定），Console 的訊息會變成比較難懂的 MIME type 錯誤，原因是同一個。

Vite 會先送出 `vite:preloadError` 事件，接住它、重新整理一次，就會拿到新版：

```ts
// main.tsx
window.addEventListener('vite:preloadError', (event) => {
  const last = Number(sessionStorage.getItem('reloadedAt') ?? 0)
  if (Date.now() - last < 10_000) return       // 剛重新整理過還是失敗，就讓錯誤浮現
  event.preventDefault()
  sessionStorage.setItem('reloadedAt', String(Date.now()))
  location.reload()
})
```

中間那個檢查不能省：檔案如果真的壞了，沒有它就會無限重新整理。

伺服器端也要配合：
- `index.html` 設 `Cache-Control: no-cache`，不然重新整理還是拿到舊的
- 部署時**舊的檔案多留幾天**，不要先清空資料夾。用 Docker 換整個映像做不到的話，就靠上面那段程式

## 八、從舊文章抄設定時要換的寫法

| 舊寫法 | Vite 8 |
|---|---|
| `build.rollupOptions` | `build.rolldownOptions`（舊名稱還能用） |
| `manualChunks: { react: ['react'] }`（物件） | **直接建置失敗**，改用 `codeSplitting.groups` |
| `manualChunks(id) { … }`（函式） | 還能用，但已標示棄用 |
| `vite-tsconfig-paths` 套件 | 內建，`resolve: { tsconfigPaths: true }` |
| `process.env.REACT_APP_…`（CRA） | `import.meta.env.VITE_…` |

## 九、上線前檢查

- [ ] 放在子路徑的話，有設 `base` 嗎？（[GitHub Pages 部署](/tools/github-pages)）
- [ ] 在 CI 建置，不要在自己電腦上（避開 `.env.local`）
- [ ] 在 `dist/` 裡搜尋一次 `localhost` 和金鑰的開頭幾個字
- [ ] `index.html` 不快取，`/assets/` 快取一年
- [ ] SPA 重新整理不會 404（nginx 的 `try_files`）
- [ ] `.map` 檔沒有放上去

開發時出現奇怪的錯誤（剛換過套件版本、分支），先試 `npx vite --force`，它會重新處理套件的快取。

## 參考資料

- 本篇用 Vite 8.4.6、React 19.3、Chromium 實際執行過；選項名稱以套件內附的型別說明為準
- [HTTP 快取](/frontend/http-caching)
- [更新網站後，手機把新舊版的檔案混著用](/pitfalls/stale-cache-mixed-versions)
- [TypeScript 實務應用](/languages/typescript/practical)（環境變數的型別、tsconfig）
- [React 渲染效能](/frontend/react-rendering-performance)

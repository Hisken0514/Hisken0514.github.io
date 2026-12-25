---
title: GitHub Pages 部署：從 repo 到自己的網域
order: 6
date: 2026-12-25
tags: [github-pages, github-actions, 部署, vite, vitepress, spa, "404", base, custom-domain, dns]
summary: GitHub Pages 只能放靜態檔案，用 GitHub Actions 建置後上傳最有彈性。最常踩到的是 base：網址有 repo 名稱時，建置設定也要寫上，不然畫面全白或沒有樣式。
decideTitle: 決策速查：部署後不正常
decide:
  - { q: "整個網站 404", a: "Settings → Pages 的 Source 選 GitHub Actions" }
  - { q: "畫面全白、CSS 和 JS 404", a: "建置時沒有設 base" }
  - { q: "首頁正常，重新整理子頁面就 404", a: "SPA 要多放一份 404.html" }
  - { q: "本機正常，上線後圖片 404", a: "檔名大小寫不一致" }
  - { q: "需要後端、資料庫、自訂標頭", a: "Pages 做不到，換平台" }
---

# GitHub Pages 部署：從 repo 到自己的網域

## 一、它能做什麼

GitHub Pages 幫你把一堆**靜態檔案**放上網，免費、有 HTTPS、有 CDN。

| 可以 | 不可以 |
|---|---|
| HTML、CSS、JS、圖片、WASM | 後端程式、資料庫 |
| React、Vue、VitePress 建置後的結果 | SSR、API Route |
| 在瀏覽器呼叫別的 API | 藏 API key（前端的東西都看得到） |
| 自訂網域 | [自訂回應標頭](/pitfalls/github-pages-coop-coep)、密碼保護 |

限制：網站最大 1 GB、每月流量約 100 GB、一次部署最多 10 分鐘。條款規定不能拿來經營網路商店或商業 SaaS，也不要用來收密碼和信用卡。

免費方案的 repo 必須是**公開**的。付費方案可以用私有 repo，但**網站本身還是公開的**。

## 二、網址有兩種，差別在 base

| repo 名稱 | 網址 | `base` |
|---|---|---|
| `帳號.github.io` | `https://帳號.github.io/` | `/` |
| 其他，例如 `myrepo` | `https://帳號.github.io/myrepo/` | `/myrepo/` |

第二種的網站不在根目錄。建置工具預設以為在根目錄，產生的路徑就會錯：

```html
<!-- 沒設 base：去找 帳號.github.io/assets/…，404 -->
<script src="/assets/index-BiDNqn9Y.js"></script>

<!-- 設了 base -->
<script src="/myrepo/assets/index-BH5-icLa.js"></script>
```

```bash
vite build --base=/myrepo/
```

VitePress 是在 `config.mts` 寫 `base: '/myrepo/'`。設好之後還有兩個地方要注意：

```tsx
// 1. 自己寫死的路徑不會自動加上去
<img src="/logo.svg" />                                  // ❌ 404
<img src={`${import.meta.env.BASE_URL}logo.svg`} />      // ✅

// 2. 前端路由也要知道
<BrowserRouter basename={import.meta.env.BASE_URL}>
```

放在 `src/` 裡用 `import logo from './logo.svg'` 的，工具會自動處理，不用改。

## 三、用 GitHub Actions 部署

先到 repo 的 **Settings → Pages → Source 選 GitHub Actions**，再加這個檔案：

```yaml
# .github/workflows/deploy.yml
name: Deploy

on:
  push:
    branches: [main]
  workflow_dispatch:          # 可以在網頁上手動執行

permissions:
  contents: read
  pages: write
  id-token: write

concurrency:
  group: pages
  cancel-in-progress: false   # 正在部署的讓它做完

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6
      - uses: actions/setup-node@v6
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: npx vite build --base=/${{ github.event.repository.name }}/
      - uses: actions/configure-pages@v5
      - uses: actions/upload-pages-artifact@v4
        with:
          path: dist

  deploy:
    needs: build
    runs-on: ubuntu-latest
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    steps:
      - id: deployment
        uses: actions/deploy-pages@v4
```

- 三個 `permissions` 缺一個就會部署失敗
- `needs: build` 不能少，不然兩個工作會同時跑，部署時找不到檔案
- 另一種方式是「從分支部署」，直接把檔案放在 `gh-pages` 分支。建置結果會進 Git 紀錄，現在比較少用

Actions 的語法見 [GitHub Actions：從推程式到自動部署](/devops/github-actions)。

## 四、SPA 重新整理就 404

React Router 這類前端路由，`/about` 其實沒有對應的檔案。從首頁點過去沒問題，但直接打開網址或重新整理，Pages 找不到檔案就回 404。

Pages 找不到檔案時會回傳根目錄的 `404.html`，所以把首頁複製一份：

```yaml
- run: cp dist/index.html dist/404.html
```

瀏覽器拿到 `404.html`，裡面是同一個程式，路由就會顯示正確的頁面。

| 做法 | 畫面 | 狀態碼 |
|---|---|---|
| 什麼都不做 | 404 頁面 | 404 |
| 複製成 `404.html` | ✅ 正常 | 還是 **404** |
| 用 `HashRouter`（`/#/about`） | ✅ 正常 | 200 |
| 改成每一頁都產生 HTML | ✅ 正常 | 200 |

狀態碼還是 404，搜尋引擎不會收錄。部落格、文件這類需要被搜尋到的網站，要用最後一種（VitePress、Astro、Next.js 的靜態輸出）。

## 五、自訂網域

順序很重要，**先在 GitHub 設定，再改 DNS**：

1. Settings → Pages → Custom domain 填 `www.example.com`
2. 到 DNS 服務商新增紀錄
3. 等 DNS 生效，勾選 **Enforce HTTPS**（憑證最久可能要等 24 小時）

| 網域 | 紀錄 | 值 |
|---|---|---|
| `www.example.com` | `CNAME` | `帳號.github.io`（**不要**加 repo 名稱） |
| `example.com` | `A`，四筆 | `185.199.108.153`、`.109.`、`.110.`、`.111.153` |

```bash
dig +short www.example.com
```

換成自訂網域之後，網站就在根目錄了，**`base` 要改回 `/`**。這是「加完網域，樣式全部不見」的原因。

::: danger 不要留著沒在用的 DNS 紀錄
網站停用了，DNS 卻還指著 GitHub，別人就能在他的 repo 填上你的網域，用你的名義放內容。
停用時記得刪掉 DNS 紀錄，也不要用萬用字元 `*.example.com` 指到 Pages。在帳號設定裡**驗證網域**可以防止被別人拿走。
:::

用 Actions 部署時不需要 `CNAME` 檔案，設定存在 repo 的 Settings 裡。

## 六、常見的問題

| 狀況 | 原因 |
|---|---|
| Actions 失敗：`Get Pages site failed` | 還沒到 Settings → Pages 開啟，或 Source 沒選 GitHub Actions |
| `Branch "xxx" is not allowed to deploy` | Settings → Environments → `github-pages` 只允許 `main` |
| 圖片在本機正常，上線後 404 | Windows、Mac 的檔名不分大小寫，Pages 會分。`Logo.png` ≠ `logo.png` |
| 部署成功，看到的還是舊的 | 瀏覽器快取，最多等 10 分鐘，或用無痕視窗確認 |
| 有人說畫面壞掉，重新整理就好 | 新舊檔案混用，見 [手機把新舊版混著用](/pitfalls/stale-cache-mixed-versions) |
| `SharedArrayBuffer is not defined` | 不能自訂標頭，見 [COOP / COEP](/pitfalls/github-pages-coop-coep) |

大小寫的問題在本機測不出來，用 Git 改檔名時也要特別處理：`git mv Logo.png tmp && git mv tmp logo.png`。

## 七、什麼時候該換平台

| 需要 | 換到 |
|---|---|
| 自訂標頭、轉址規則 | Cloudflare Pages、Netlify |
| SSR、API Route | Vercel、Cloudflare、自己的伺服器 |
| 只給公司內部看 | 自己的伺服器 + [SSO](/devops/oauth-oidc-pkce) |
| 流量很大、商業用途 | 物件儲存 + CDN |

這些平台都能直接接 GitHub repo，建置指令和輸出資料夾照填，搬過去很快。

## 參考資料

- [GitHub Docs：GitHub Pages limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)
- [GitHub Docs：Using custom workflows with GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)
- [GitHub Docs：Managing a custom domain](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/managing-a-custom-domain-for-your-github-pages-site)

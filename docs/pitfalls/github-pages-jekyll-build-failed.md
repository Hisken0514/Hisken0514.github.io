---
title: GitHub Pages 第一次部署出現紅色的 pages build and deployment
date: 2026-12-13
tags: [github-pages, github-actions, jekyll, deploy]
summary: 建 repo 後還沒把 Pages 來源改成 GitHub Actions 就 push，GitHub 會用預設的 Jekyll 流程建置而失敗；改好來源後重新觸發部署即可，紅色那筆可以忽略。
---

# GitHub Pages 第一次部署出現紅色的 pages build and deployment

::: danger 問題
用 VitePress 做網站，push 到 GitHub 之後，Actions 分頁出現一筆**紅色 ❌ 的「pages build and deployment」**，
但自己寫的「Deploy to GitHub Pages」workflow 是綠色的，搞不清楚網站到底有沒有部署成功。
:::

## 環境

- 新建的 repo `帳號.github.io`
- 專案裡有自己的 `.github/workflows/deploy.yml`（VitePress 建置後用 `actions/deploy-pages` 部署）
- 先 push，**之後**才到 Settings → Pages 設定來源

## 原因

repo 剛建立時，Pages 的預設來源是 **Deploy from a branch**（傳統的 Jekyll 建置）。

push 的當下，GitHub 用 Jekyll 流程去建置 `main` 分支。但這是 VitePress 專案，根目錄不是可以直接發布的網站，所以這筆失敗了。
自己的 workflow 雖然跑完了建置，但部署那一步需要 Pages 來源是 **GitHub Actions** 才能成功。

## 解法

1. 到 repo 的 **Settings → Pages → Build and deployment → Source**，改成 **GitHub Actions**
2. 重新觸發一次部署（任一種都可以）：

```bash
# 方法一：推一個空 commit
git commit --allow-empty -m "ci: 觸發部署"
git push

# 方法二：到 Actions 分頁，選 workflow → Run workflow（需要 workflow_dispatch）
```

3. 之後的部署都會走自己的 workflow，紅色那筆舊的 Jekyll 紀錄可以忽略。

::: tip 下次怎麼避免
- 建好 repo 後，**先**把 Pages 來源改成 GitHub Actions，**再** push 程式碼
- workflow 加上 `workflow_dispatch`，需要時可以手動重跑
- 用 VitePress、Vite、Next.js 這類要建置的框架時，可以在 `public/` 放一個空的 `.nojekyll`，避免 Jekyll 處理底線開頭的檔案
:::

## 參考資料

- [GitHub Docs：設定 GitHub Pages 的發布來源](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)
- [VitePress：部署到 GitHub Pages](https://vitepress.dev/guide/deploy#github-pages)

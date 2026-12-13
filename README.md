# 我的開發筆記

用 [VitePress](https://vitepress.dev) 建置的學習筆記與踩坑紀錄網站，部署在 GitHub Pages。

## 功能

- 🔍 全文搜尋（`Ctrl` + `K`），不需要外部服務
- 📁 依資料夾自動產生側邊欄分類
- 🚀 push 到 `main` 自動部署
- 📝 筆記模板：一般筆記、踩坑紀錄
- 🤖 `CLAUDE.md` 寫好了規則，可以直接請 Claude 幫忙寫筆記

## 第一次設定

### 1. 建立 GitHub repo

到 GitHub 新增一個 **public** repo，例如 `dev-notes`。

> 如果 repo 名稱取成 `你的帳號.github.io`，網址會是 `https://你的帳號.github.io/`；
> 其他名稱的網址會是 `https://你的帳號.github.io/dev-notes/`。兩種都會自動處理。

### 2. 上傳專案

```bash
cd dev-notes
npm install
git init
git add .
git commit -m "init: 建立筆記網站"
git branch -M main
git remote add origin https://github.com/你的帳號/dev-notes.git
git push -u origin main
```

### 3. 開啟 GitHub Pages

repo 的 **Settings → Pages → Build and deployment → Source** 選 **GitHub Actions**。

到 **Actions** 分頁看部署進度，完成後就能打開網站。

### 4. 改成你自己的資訊

- `docs/.vitepress/config.mts`：網站標題、`socialLinks` 的 GitHub 網址
- `docs/index.md`：首頁文字

## 日常使用

```bash
npm run dev                                         # 本機預覽 http://localhost:5173
npm run new -- frontend my-note "筆記標題"            # 新增一般筆記
npm run new -- pitfalls my-bug "踩坑標題"              # 新增踩坑紀錄
npm run build                                       # 確認可以建置
```

詳細寫法請看網站上的「工具 → 怎麼新增筆記」。

## 資料夾結構

```
dev-notes/
├── .github/workflows/deploy.yml   # 自動部署
├── CLAUDE.md                      # 給 Claude 的寫作規則
├── docs/
│   ├── .vitepress/
│   │   ├── config.mts             # 網站設定（標題、導覽列、搜尋）
│   │   └── sidebar.mts            # 自動產生側邊欄
│   ├── public/                    # 圖片等靜態檔案
│   ├── index.md                   # 首頁
│   ├── frontend/                  # 分類：前端
│   ├── pitfalls/                  # 分類：踩坑紀錄
│   └── tools/                     # 分類：工具
├── scripts/new-note.mjs           # npm run new
└── templates/                     # 筆記模板
```

## 請 Claude 幫忙寫筆記

`CLAUDE.md` 定義了檔案位置、格式和寫作原則。
在 Claude（或 Claude Code）裡打開這個專案，直接說「幫我把 ○○ 寫成一篇筆記」就可以。

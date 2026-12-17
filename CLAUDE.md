# 寫筆記的規則（給 Claude 看的）

這個 repo 是我的個人學習筆記網站，用 VitePress 建置，部署在 GitHub Pages。
請 Claude 幫我新增或修改筆記時，照以下規則做。

## 檔案放哪裡

- 所有筆記都在 `docs/` 底下，**一個資料夾 = 一個分類**
- 現有分類：
  - `docs/frontend/`：前端知識
  - `docs/pitfalls/`：踩坑紀錄（錯誤、原因、解法）
  - `docs/tools/`：工具、指令、設定
  - `docs/devops/`：部署與維運（nginx、Docker、SSO）
  - `docs/database/`：資料庫（Redis 等）
  - `docs/xr/`：VR 與串流（WebXR、WebCodecs、NVENC）
  - `docs/languages/`：程式語言，**每個語言一個子資料夾**（例如 `docs/languages/typescript/`），子資料夾也要有 `index.md`
- 如果內容不屬於任何現有分類，可以新建資料夾，並在裡面放一個 `index.md`（含 `title` 和 `order`）
- 檔名用**英文小寫 + `-`**，例如 `zustand-persist.md`，不要用中文或空格
- 側邊欄會自動產生，**不需要**修改 `config.mts`（除非要把新分類加到上方 `nav`）

## 每篇筆記的格式

開頭一定要有 frontmatter：

```md
---
title: 中文標題
date: YYYY-MM-DD
tags: [關鍵字1, 關鍵字2]
---

# 中文標題
```

- `title` 和第一個 `#` 標題要一致
- 選填：`summary`（一句話重點摘要）和 `decide`（決策速查清單），會顯示在標題下方的「重點摘要」卡：

```md
summary: 一句話講完這篇的結論。
decideTitle: 決策速查：資料該放哪？   # 選填，預設「決策速查」
decide:
  - { q: 問題或情境, a: 答案 }
```

- `decide` 的值如果有 `{ } < > | ' :` 等符號，要用雙引號包起來，例如 `{ q: "元件的 props", a: "type Props = {...}" }`，不然 YAML 會解析失敗
- `##` 標題可以用「一、二、三、」開頭，網站會把數字顯示成強調色的大字
- 表格、清單裡開頭的 ✅ / ❌ 會自動變成綠色 ✓ / 紅色 ✕
- 分類的 `index.md` 可以加 `description`，會顯示在側欄分類名稱下方
- `tags` 放容易被搜尋到的關鍵字，英文技術名詞用小寫
- 內文用**繁體中文**，技術名詞保留英文
- 標題層級從 `##` 開始往下，不要跳級（本頁目錄會讀 `##` 和 `###`）

## 踩坑紀錄的格式

`docs/pitfalls/` 底下的筆記照 `templates/pitfall.md` 的結構：

1. `::: danger 問題`：狀況和錯誤訊息
2. `## 環境`：版本、情境
3. `## 原因`
4. `## 解法`：附程式碼
5. `::: tip 下次怎麼避免`
6. `## 參考資料`

一般筆記照 `templates/note.md`。

## 名詞解釋

- 名詞資料在 `docs/.vitepress/theme/glossary-data.ts`，每筆有 `what`（是什麼）、`uses`（應用）、`example`、`related`、`link`
- 筆記裡每個名詞**第一次出現**的地方會自動變成可以點的連結，點了跳出解釋卡；所有名詞也列在 `/glossary/` 頁
- 寫新筆記時，如果用到 glossary 裡還沒有的重要名詞，**順便新增一筆**（`id` 用英文小寫 + `-`，`group` 用現有分類）
- 英文名詞大小寫要和 `term` / `match` 一致才會被偵測到；標題、連結文字、程式碼裡的名詞不會被轉換

## 練習題

- 題庫在 `docs/.vitepress/theme/quiz-data.ts`，每題綁定一篇筆記（`note` 是筆記路徑，不含 `.md`）
- 有題目的筆記，最下面會自動出現「本篇小測驗」；所有題目也會出現在 `/practice/` 練習區
- **寫新筆記時，順便出 3～7 題選擇題**：考重點觀念和常見陷阱，不考死背的細節
- 每題 3～4 個選項，`answer` 是正確選項的索引（從 0 開始，網站會打亂選項順序），`explain` 說明為什麼
- `id` 用「主題-編號」（例如 `redis-8`），**建立後不要改**（錯題紀錄靠它對應）
- 名詞卡直接用名詞解釋的資料，不用另外寫

## 寫作原則

- 先寫結論或重點摘要，再寫細節
- 每個觀念盡量附一段可以執行的程式碼範例
- 比較型的內容用表格
- 用 `::: tip`、`::: warning`、`::: danger` 標出重點和陷阱
- 筆記之間互相連結時用絕對路徑，不加 `.md`，例如 `[Cookie 安全](/frontend/storage-and-cookie-security)`
- **不要寫進**：公司內部資訊、真實的 token、密碼、API key、內部網址（這個網站是公開的）

## 改完之後

1. 執行 `npm run build` 確認可以建置成功（連結壞掉會建置失敗）
2. commit 訊息格式：`docs: 新增 xxx 筆記` 或 `docs: 更新 xxx`
3. push 到 `main`，GitHub Actions 會自動部署

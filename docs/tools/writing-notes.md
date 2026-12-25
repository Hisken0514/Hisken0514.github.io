---
title: 怎麼新增筆記
order: 1
date: 2026-12-13
tags: [vitepress, markdown, mermaid]
summary: 在 docs/ 底下新增一個 .md 檔、寫好 frontmatter，push 之後一兩分鐘網站就會更新；側邊欄、名詞連結、小測驗都會自動產生。
---

# 怎麼新增筆記

## 方法一：直接新增 md 檔

1. 在 `docs/` 底下挑一個分類資料夾（或新建一個）
2. 新增一個 `.md` 檔，檔名用英文小寫和 `-`，例如 `react-useeffect.md`
3. 檔案開頭寫 frontmatter：

```md
---
title: useEffect 的依賴陣列
date: 2026-12-13
tags: [react, hooks]
---
```

4. push 到 GitHub，大約一兩分鐘後網站就會更新

側邊欄會**自動**出現新的筆記，不用改任何設定。

## 方法二：用指令產生

```bash
# 一般筆記
npm run new -- frontend react-useeffect "useEffect 的依賴陣列"

# 踩坑紀錄（會套用「問題 → 原因 → 解法」的模板）
npm run new -- pitfalls npm-peer-deps "npm install 出現 peer dependency 錯誤"
```

## 新增分類

直接建立資料夾就好，例如 `docs/backend/`。

想自訂分類名稱和排序，就在資料夾裡放一個 `index.md`：

```md
---
title: 後端
order: 4
---

# 後端
```

想讓分類出現在上方導覽列，要到 `docs/.vitepress/config.mts` 的 `nav` 加一行。

## 排序

frontmatter 加上 `order`，數字小的排前面；沒設的話就照標題排序。

## 好用的 Markdown 語法

::: tip 提示
`::: tip`、`::: warning`、`::: danger`、`::: info`、`::: details` 可以做出這種提示框
:::

::: details 點我展開
`::: details` 可以把長內容收起來
:::

程式碼可以標記重點行：

```ts{2}
const a = 1
const b = 2 // 這一行會被標亮
```

### 兩個容易踩到的地方

**內文裡的雙大括號會被 Vue 當成程式執行。** 放在程式碼區塊裡沒問題，但寫在一行文字中間的時候，就算用反引號包起來也會消失或讓建置失敗，要改用 `v-pre`：

```md
<code v-pre>${{ secrets.TOKEN }}</code>
```

**流程圖的字被切掉。** `flowchart` 的方塊裡，中文字的下緣可能會被切到。在圖的第一行加上這行設定就會正常：

````md
```mermaid
%%{init: {"htmlLabels": false, "flowchart": {"wrappingWidth": 400}}}%%
flowchart TB
  A[開始] --> B[結束]
```
````

mermaid 語法寫錯時，**建置不會失敗**，只會在頁面上顯示錯誤，所以有圖的筆記要用 `npm run dev` 打開看過。

## 新增名詞解釋

在 `docs/.vitepress/theme/glossary-data.ts` 加一筆：

```ts
{
  id: 'jwt',
  term: 'JWT',
  full: 'JSON Web Token',
  group: '登入與驗證',
  what: '一兩句話說明它是什麼。',
  uses: ['應用場景一', '應用場景二'],
  example: '選填的程式碼範例',
  related: ['session', 'cookie'],
  link: '/frontend/storage-and-cookie-security',
},
```

之後所有筆記裡第一次出現「JWT」的地方都會自動變成可以點的名詞，也會出現在[名詞解釋](/glossary/)頁。

## 新增練習題

在 `docs/.vitepress/theme/quiz-data.ts` 加一筆：

```ts
{
  id: 'redis-8',                         // 唯一，建立後不要改
  note: '/database/redis',               // 對應的筆記
  q: '題目？',
  options: ['選項一', '選項二', '選項三', '選項四'],
  answer: 1,                             // 正確答案的索引，從 0 開始
  explain: '為什麼是這個答案。',
},
```

那篇筆記最下面會自動出現「本篇小測驗」，[練習區](/practice/)也會出現這題。

## 本機預覽

```bash
npm install     # 第一次才需要
npm run dev     # 打開 http://localhost:5173
```

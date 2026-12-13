---
title: markdown-it 外掛把頁面標題的字吃掉
date: 2026-12-14
tags: [vitepress, markdown-it, plugin, title]
summary: VitePress 推算頁面標題時會用 parseInline 另外解析一次，自訂的 core rule 也會跑；在 inlineMode 時直接跳過就好。
---

# markdown-it 外掛把頁面標題的字吃掉

::: danger 問題
寫了一個 markdown-it 外掛，把內文裡的名詞（例如 Cookie）自動換成 `<Term>` 元件。
內文正常，但**頁面標題**少了字：

```
預期：前端儲存與 Cookie 安全 Header
實際：前端儲存與  安全 Header
```

瀏覽器分頁標題、頁面上方的大標題都少了「Cookie」。
:::

## 環境

- VitePress 1.6
- 自訂 `markdown.config`，用 `md.core.ruler.push()` 加規則
- 規則裡已經有判斷「在 `heading_open` 和 `heading_close` 之間就跳過」

## 原因

VitePress 推算 `page.title` 時，會把 `# 標題` 的文字**另外丟給 `md.parseInline()` 解析一次**。

`parseInline` 產生的 token 沒有 `heading_open` / `heading_close` 包著，所以「跳過標題」的判斷失效，「Cookie」被換成 `html_inline` token。
VitePress 算標題時只取純文字 token，`html_inline` 被丟掉，字就不見了。

## 解法

`parseInline` 時 `state.inlineMode` 會是 `true`，在規則一開頭直接跳過：

```ts{3-4}
export function glossaryMarkdown(md: MarkdownIt) {
  md.core.ruler.push('glossary-terms', (state) => {
    // parseInline（例如 VitePress 推算頁面標題時）不處理
    if ((state as any).inlineMode) return

    // ...原本的處理
  })
}
```

確認方式：建置後看產生的 JS 裡的 `"title"` 欄位。

```bash
npm run build
grep -o '"title":"[^"]*"' docs/.vitepress/dist/assets/*.js
```

::: tip 下次怎麼避免
- 寫 markdown-it core rule 時，先想清楚 `parse` 和 `parseInline` 兩種情況都會跑到
- 會改寫文字的規則，預設在 `inlineMode` 時跳過
- 改完外掛後，除了看內文，也要檢查**頁面標題、目錄、搜尋結果**這些「從同一份文字衍生出來」的地方
:::

## 參考資料

- [markdown-it：StateCore](https://markdown-it.github.io/markdown-it/#StateCore)
- [VitePress：Markdown 設定](https://vitepress.dev/reference/site-config#markdown)

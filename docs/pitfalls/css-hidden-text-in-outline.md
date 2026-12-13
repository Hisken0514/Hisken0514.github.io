---
title: 標題用 HTML 包起來後，右側目錄的字黏在一起
date: 2026-12-13
tags: [vitepress, outline, css, markdown-it]
summary: VitePress 的目錄抓的是標題的 textContent；被拆開或刪掉的字會讓目錄變得不好讀。要在畫面上隱藏的字，用 CSS 藏起來，不要從 DOM 刪掉。
---

# 標題用 HTML 包起來後，右側目錄的字黏在一起

::: danger 問題
想讓 `## 一、儲存方式總覽` 的「一」顯示成強調色的大字，寫了 markdown-it 外掛把「一、」拆掉，換成 `<span class="h-num">一</span>`。

標題本身看起來正確，但右側「本頁目錄」變成：

```
一儲存方式總覽
二各自的優缺點
```

數字和標題黏在一起，很難讀。
:::

## 環境

- VitePress 1.6，右側目錄（outline）預設開啟
- 自訂 markdown-it 規則改寫 h2 的內容

## 原因

VitePress 的目錄是在瀏覽器端讀取標題元素的**文字內容（textContent）**產生的。
外掛把「、」整個刪掉，DOM 裡就只剩「一」加「儲存方式總覽」，目錄自然就黏在一起。

## 解法

保留「、」，用 CSS 在標題裡隱藏它。目錄讀得到，畫面上看不到：

```ts
// markdown-it 外掛
num.content = `<span class="h-num">${m[1]}<span class="h-sep">、</span></span>`
```

```css
.vp-doc h2 .h-sep {
  display: none;
}
```

目錄變回：

```
一、儲存方式總覽
二、各自的優缺點
```

::: tip 下次怎麼避免
- 改寫標題時，記得目錄、搜尋、錨點連結都是從同一段文字產生的
- 「畫面上不想看到、但語意上需要」的字，用 CSS 隱藏，不要從 DOM 刪掉
- 改完要同時檢查：標題本身、右側目錄、搜尋結果
:::

## 參考資料

- [VitePress：outline 設定](https://vitepress.dev/reference/default-theme-config#outline)
- [markdown-it 外掛把頁面標題的字吃掉](/pitfalls/vitepress-plugin-eats-title)

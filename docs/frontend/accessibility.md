---
title: 無障礙：不用滑鼠、看不到畫面，也能用你的網站
date: 2026-12-25
tags: [accessibility, a11y, 無障礙, aria, axe, eslint, jsx-a11y, dialog, focus-visible, screen reader, 鍵盤, wcag]
summary: 用對 HTML 標籤就解決大部分問題，按鈕用 button、換頁用 a、對話框用 dialog。上線前拔掉滑鼠，只用鍵盤操作一次，這是最有效的檢查。ESLint 和 axe 各抓一部分，兩個都要用，而且都抓不到全部。
decideTitle: 決策速查：最常見的幾個狀況
decide:
  - { q: "可以點的東西", a: "做事用 button，換頁用 a，不要用 div" }
  - { q: "只有圖示的按鈕", a: "加 aria-label" }
  - { q: "對話框", a: "dialog 元素 + showModal()" }
  - { q: "不想要點擊後的外框", a: ":focus-visible，不要 outline none" }
  - { q: "操作後的「已儲存」提示", a: "放在 role=status 的區塊裡" }
---

# 無障礙：不用滑鼠、看不到畫面，也能用你的網站

有些人用鍵盤操作，有些人聽螢幕報讀軟體唸，有些人只是在大太陽下看手機、或一隻手抱著小孩。做好無障礙，這些人都能用，**自動化測試也會比較好寫**，因為測試和報讀軟體找東西的方式一樣（見[前端測試](/frontend/testing)）。

## 一、用對標籤，大部分就解決了

```html
<!-- ❌ -->
<div class="btn" onclick="save()">儲存</div>

<!-- ✅ -->
<button type="button" onclick="save()">儲存</button>
```

看起來一樣，用鍵盤操作的結果：

| | `<div onclick>` | `<button>` |
|---|---|---|
| 按 Tab 選得到嗎 | ❌ 直接跳過 | ✅ |
| 按 Enter、空白鍵 | 沒反應 | 觸發 |
| 報讀軟體唸什麼 | 「儲存」（只是文字） | 「儲存，按鈕」 |

| 要做的事 | 用 |
|---|---|
| 執行動作：儲存、展開、開對話框 | `<button>` |
| 換到另一個網址 | `<a href>`，使用者才能開新分頁、複製連結 |
| 主要內容、導覽 | `<main>`、`<nav>`，報讀軟體可以直接跳過去 |
| 標題 | `<h1>` 到 `<h6>`，依照層級，不要因為字的大小去選 |

`<button>` 不好看的話，用 CSS 改掉外觀就好，不要換成 `div` 再把功能一個一個補回來。

## 二、每個東西都要有名字

報讀軟體唸的是元素的「名字」。沒有名字，使用者只會聽到「按鈕」：

```html
<!-- ❌ 只聽到「按鈕」 -->
<button><svg>…</svg></button>

<!-- ✅「刪除商品，按鈕」 -->
<button aria-label="刪除商品"><svg aria-hidden="true">…</svg></button>
```

| 東西 | 名字從哪裡來 |
|---|---|
| 按鈕、連結 | 裡面的文字。只有圖示就加 `aria-label` |
| 輸入框 | `<label for>`。`placeholder` 一打字就消失，不能取代 |
| 圖片 | `alt`。**純裝飾的圖寫 `alt=""`**，不要省略，省略的話會唸出檔名 |
| 頁面 | `<title>`，每一頁都要不同 |

連結的文字要單獨聽也懂。報讀軟體可以列出所有連結，一整排的「點這裡」、「更多」沒有用。

表單的錯誤訊息怎麼寫，見 [React 表單](/frontend/react-forms)。

## 三、對話框用 dialog

自己用 `div` 做的對話框，鍵盤使用者會跑到背後的頁面去：

| | 自己用 `div` 做 | `<dialog>` + `showModal()` |
|---|---|---|
| 打開後焦點在哪 | 還在背後的按鈕上 | 對話框裡的第一個按鈕 |
| 按 Tab | 先走完背景的按鈕，才進到對話框 | 只在對話框裡 |
| 按 Esc | 沒反應 | 關閉 |
| 關閉後 | 焦點不知道跑去哪 | 回到原本打開它的按鈕 |

```html
<dialog id="confirm" aria-labelledby="confirm-title">
  <h2 id="confirm-title">確定刪除？</h2>
  <form method="dialog">
    <button value="cancel">取消</button>
    <button value="ok">刪除</button>
  </form>
</dialog>
```

```js
const confirmDialog = document.querySelector('#confirm')

function askDelete() {
  confirmDialog.returnValue = ''   // 清掉上一次的結果
  confirmDialog.showModal()        // 用 show() 就沒有上面這些功能
}
confirmDialog.addEventListener('close', () => {
  if (confirmDialog.returnValue === 'ok') remove()
})
```

`returnValue` 會留到下一次。上次按過「刪除」，這次用 `close()` 關掉，得到的還是 `ok`，就會多刪一次，所以打開前要先清空。

下拉選單、分頁標籤、日期選擇器這些原生元素做不到的元件，鍵盤行為很複雜，用現成的函式庫（Radix UI、React Aria、Headless UI），不要自己寫。

## 四、看得到焦點在哪裡

```css
button { outline: none; }   /* ❌ 鍵盤使用者不知道自己在哪裡 */
```

嫌滑鼠點擊後的外框不好看，用 `:focus-visible`，只有用鍵盤操作時才顯示：

```css
:focus-visible {
  outline: 3px solid #1a73e8;
  outline-offset: 2px;
}
```

順序照著 HTML 走，所以用 CSS 的 `order` 或絕對定位把畫面順序換掉時，按 Tab 會跳來跳去。`tabindex` 只用兩個值：`0`（讓它可以被選到）和 `-1`（只能用程式選到），不要用大於 0 的數字。

## 五、看得清楚

- **對比**：一般文字至少 **4.5:1**。白底的 `#999` 只有 2.84，改成 `#666` 就通過
- **不要只用顏色表達**：紅色代表錯誤的話，旁邊也要有圖示或文字
- **可以點的範圍**：至少 24×24 px，手機上做到 44×44 更好按
- **文字大小**用 `rem`，使用者在瀏覽器調大字體時才會跟著變

```css
@media (prefers-reduced-motion: reduce) {
  *, ::before, ::after {
    animation-duration: 0.01ms !important;
    transition-duration: 0.01ms !important;
  }
}
```

有些人看到大範圍的移動會頭暈，在系統裡設定了「減少動態效果」。

## 六、畫面改變時要說一聲

看得到的人會注意到右下角跳出「已儲存」，看不到的人不會。把訊息放進 `role="status"` 的區塊，報讀軟體就會自動唸出來：

```tsx
<p role="status">{saved ? '已儲存' : ''}</p>
```

- 區塊要**一開始就在畫面上**，之後只改裡面的文字。連同區塊一起插入的話，有些報讀軟體不會唸
- 緊急的錯誤用 `role="alert"`，會打斷正在唸的內容，不要濫用
- 單頁應用程式換頁時，瀏覽器不會通知使用者。要更新 `document.title`，並把焦點移到新頁面的標題

另外，`<html lang="zh-Hant">` 決定報讀軟體用什麼語言唸，也會影響瀏覽器選哪一種漢字字形。寫成 `en` 的話，中文可能完全唸不出來。

## 七、怎麼檢查

把同樣的錯誤交給不同工具：

| 問題 | ESLint（jsx-a11y） | axe | 自己用鍵盤 |
|---|---|---|---|
| `<div onClick>` 當按鈕 | ✅ | ❌ | ✅ |
| 圖示按鈕沒有名字 | ❌ | ✅ | ❌ |
| 圖片沒有 `alt` | ✅ | ✅ | ❌ |
| 顏色對比不夠 | ❌ | ✅ | ❌ |
| 焦點跑到對話框背後 | ❌ | ❌ | ✅ |
| `alt`、連結文字寫得沒意義 | ❌ | ❌ | ❌，要用人判斷 |

**沒有一個工具抓得到全部**，而且最嚴重的「`div` 當按鈕」，axe 完全沒有提。

**1. 拔掉滑鼠，用鍵盤操作一次。** 五分鐘就能做完，效果最好：Tab 往下、Shift + Tab 往回、Enter 和空白鍵觸發、Esc 關閉。過程中隨時要知道自己在哪裡。

**2. ESLint 抓寫法的問題：**

```js
// eslint.config.mjs
import jsxA11y from 'eslint-plugin-jsx-a11y'

export default [jsxA11y.flatConfigs.recommended]
```

用 [oxlint](/tools/lint-format) 的話，在 `plugins` 加上 `"jsx-a11y"` 就有同樣的規則，而且還會抓「圖示按鈕沒有名字」。

**3. axe 放進 E2E 測試：**

```ts
import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'

test('首頁沒有無障礙問題', async ({ page }) => {
  await page.goto('/')
  const { violations } = await new AxeBuilder({ page }).analyze()
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(', ')}`)).toEqual([])
})
```

失敗時會直接列出是哪個元素：

```
"button-name: #del",
"color-contrast: p",
"image-alt: img",
```

**4. 真的聽一次。** Windows 的 NVDA、Mac 的 VoiceOver（Cmd + F5）、手機內建的 TalkBack 和 VoiceOver 都是免費的。閉上眼睛試著完成一次最重要的流程，會發現很多想不到的問題。

::: tip 不要用 ARIA 補救錯的標籤
`<div role="button">` 只是讓報讀軟體**說**它是按鈕，Tab、Enter、空白鍵還是都沒有。能用原生標籤就不要用 `role`，用錯的 ARIA 比沒有更糟。
:::

## 參考資料

- 本篇的測試用 Chromium 159、axe-core 4.14、eslint-plugin-jsx-a11y 6.10、Playwright 1.63；螢幕報讀軟體沒有實際測試，「唸什麼」是依照瀏覽器的無障礙樹
- [前端測試](/frontend/testing)
- [React 表單](/frontend/react-forms)
- [iPhone 上 dialog 的內容區高度塌成 0](/pitfalls/safari-dialog-height-collapse)

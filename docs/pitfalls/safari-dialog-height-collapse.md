---
title: iPhone 上 dialog 的內容區高度塌成 0
date: 2026-12-25
tags: [dialog, safari, webkit, ios, css, flexbox, flex-basis, mobile]
summary: 把 dialog 設成直向 flex、內容區寫 flex 1，在 Chrome 正常，在 Safari 的引擎裡內容區高度會變成 0，只剩標題和按鈕。改成 flex 1 1 auto 就好；dialog 裡面的 height 100% 也會有同樣的問題。
decideTitle: 決策速查：dialog 裡的版面怎麼寫？
decide:
  - { q: "標題固定、內容捲動、按鈕固定", a: "內容區用 flex: 1 1 auto + overflow: auto" }
  - { q: "內容區寫 flex: 1", a: "不要，Safari 會塌掉" }
  - { q: "裡面包一層 height: 100%", a: "不要，高度會變成 0" }
  - { q: "限制 dialog 的高度", a: "max-height: 80dvh，寫在 dialog 上" }
---

# iPhone 上 dialog 的內容區高度塌成 0

::: danger 問題
`<dialog>` 彈窗在電腦和 Android 都正常，在 iPhone 上打開卻**只看得到標題和按鈕**，中間的內容整個不見。
用開發者工具看，內容都在，只是那一塊的高度是 0。
:::

## 環境

- 用 WebKitGTK 2.52（和 Safari 同一家的排版引擎）重現，並和 Chromium 對照
- 常見的彈窗結構：標題和按鈕固定，中間的內容太長時自己捲動

```html
<dialog class="modal">
  <header>標題</header>
  <div class="body">很長的內容…</div>
  <footer><button>關閉</button></footer>
</dialog>
```

```css
.modal { max-height: 80vh; }
.modal[open] { display: flex; flex-direction: column; }
.body { flex: 1; overflow: auto; }   /* ❌ 問題在這行 */
```

## 原因

`flex: 1` 是縮寫，展開來是 `flex: 1 1 0%`：**起始高度是容器高度的 0%**，再去分剩下的空間。

但 `<dialog>` 沒有固定高度，它的高度是「由內容決定」的（`max-height` 只是上限）。這時 `0%` 該怎麼算，兩個引擎的結果不同：

- **Chromium**：容器高度還不知道，百分比沒有意義，改用內容本身的高度
- **WebKit**：在 `<dialog>` 上算成 0，於是 dialog 的高度 = 標題 + 0 + 按鈕，內容區沒有剩下的空間可以分

實際量到的高度（標題和按鈕各 48px，內容 200px）：

| 內容區的寫法 | WebKit | Chromium |
|---|---|---|
| `flex: 1` | ❌ **0** | 200 |
| `flex: 1 1 0px` | ❌ 0 | ❌ 0 |
| `flex: 1 1 auto` | ✅ 200 | ✅ 200 |
| dialog 裡多包一層 `height: 100%` | ❌ **整個 dialog 都是 0** | 200 |

同樣的 CSS 放在一般的 `<div>` 上，兩邊都正常，所以通常是「把原本的彈窗從 `div` 改成 `<dialog>`」之後才發生。

## 解法

```css
.modal {
  max-height: 80dvh;
  padding: 0;
}
.modal[open] {              /* 只在打開時設 display，不然關不掉 */
  display: flex;
  flex-direction: column;
}
.modal > header,
.modal > footer {
  flex: none;               /* 不要被壓縮 */
}
.modal > .body {
  flex: 1 1 auto;           /* 從內容的高度開始算 */
  min-height: 0;            /* 允許縮到比內容小，才會出現捲軸 */
  overflow: auto;
  overscroll-behavior: contain;   /* 捲到底不會帶動後面的頁面 */
}
```

修改後兩種情況在兩個引擎都正確：

| 內容 | WebKit | Chromium |
|---|---|---|
| 200px（放得下） | dialog 高度剛好包住內容 | 相同 |
| 1200px（放不下） | dialog 停在上限，內容區自己捲動 | 相同 |

::: warning 不要直接在 dialog 上寫 display: flex
`<dialog>` 關閉時靠瀏覽器內建的 `display: none` 隱藏。直接寫 `dialog { display: flex }` 會蓋掉它，變成**永遠顯示**。
要寫在 `dialog[open]` 上。
:::

::: tip 下次怎麼避免
- 高度「由內容決定」的容器裡，不要用百分比高度，也不要用 `flex: 1`，用 `flex: 1 1 auto`
- 換成 `<dialog>` 這種有內建樣式的元素時，重新檢查一次高度相關的 CSS
- 沒有 iPhone 也可以先用 Playwright 的 WebKit 跑一次畫面截圖，排版問題大多抓得到；最後還是要用真機確認
- 手機上高度用 `dvh`，不要用 `vh`，網址列出現時才不會超出畫面
:::

## 參考資料

- 測試用的引擎：WebKitGTK 2.52.6、Chromium（Playwright 內建）
- [全螢幕按鈕在 iPhone 上沒反應](/pitfalls/fullscreen-not-available)（`dvh` 和安全區域）

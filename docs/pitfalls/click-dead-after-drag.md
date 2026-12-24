---
title: 拖曳過一次之後，點擊就沒反應
date: 2026-12-25
tags: [pointer-events, drag, click, setpointercapture, touch-action, pointercancel, mobile]
summary: 拖曳和點擊共用同一組指標事件，最常見的兩個原因是：記錄「有沒有移動過」的旗標沒有在下一次按下時重設，以及一按下就 setPointerCapture，把子元素的 click 搶走。改成移動超過門檻才算拖曳、才 capture，並且一定要處理 pointercancel。
decideTitle: 快速判斷：點擊為什麼不見了？
decide:
  - { q: "拖曳前正常，拖曳一次後全部失效", a: "旗標沒重設（moved、isDragging）" }
  - { q: "從一開始，裡面的按鈕就點不到", a: "父層在 pointerdown 就 setPointerCapture" }
  - { q: "只有手機會這樣，滑到一半就卡住", a: "沒處理 pointercancel，或少了 touch-action" }
  - { q: "點擊常常被當成拖曳", a: "沒有設移動門檻，手指本來就會抖" }
---

# 拖曳過一次之後，點擊就沒反應

::: danger 問題
畫面上的物件可以拖曳，也可以點擊。一開始都正常，但**只要拖曳過一次，之後點什麼都沒反應**，重新整理才會恢復。
:::

## 環境

- 用 Pointer Events（`pointerdown` / `pointermove` / `pointerup`）自己實作拖曳
- 拖曳和點擊在同一個區域
- 用 Chromium 重現，滑鼠和觸控都測過

## 原因

放開滑鼠或手指時，瀏覽器會先送 `pointerup`，**接著還是會送 `click`**，不管中間有沒有移動過。
所以大家都會自己加判斷，把「拖曳後的那次 click」忽略掉。問題就出在這段判斷。

### 1. 旗標沒有重設

```js
let moved = false
box.addEventListener('pointermove', (e) => {
  if (e.buttons) moved = true
})
box.addEventListener('click', (e) => {
  if (moved) return          // ❌ 拖曳過一次，moved 就永遠是 true
  select(e.target)
})
```

| 操作 | 結果 |
|---|---|
| 點按鈕 | ✅ 有反應 |
| 拖曳方塊 | 正確忽略 click |
| 再點按鈕 | ❌ **被 `moved` 擋掉**，之後每一次都是 |

### 2. 一按下就 setPointerCapture，搶走子元素的 click

`setPointerCapture` 會讓後續的指標事件都送到指定的元素，拖到外面也追蹤得到，做拖曳時很常用。
但它連 `click` 也會影響：**click 會改送給 capture 的那個元素**。

```js
// ❌ 父層一按下就 capture
box.addEventListener('pointerdown', (e) => box.setPointerCapture(e.pointerId))
btn.addEventListener('click', openDialog)   // 永遠不會觸發，click 的目標變成 box
```

### 3. 手機上沒有收到 pointerup

在手機上，瀏覽器會判斷這個手勢是不是要捲動頁面。一旦決定要捲動，就會收回控制權，送出 `pointercancel`，**不會再有 `pointerup`**：

| CSS | 手指往上滑時收到的事件 |
|---|---|
| 沒設定 `touch-action` | `pointerdown` → `pointermove` → **`pointercancel`**，頁面捲動 |
| `touch-action: none` | `pointerdown` → `pointermove`（好幾次）→ `pointerup`，頁面不捲動 |

只在 `pointerup` 結束拖曳的話，狀態就會卡在「拖曳中」，後面的操作全部被誤判。

## 解法

三個問題用同一個寫法解決：**按下時一律重新開始、移動超過門檻才算拖曳、結束有兩種可能**。

```ts
const THRESHOLD = 5   // px，手指點擊時本來就會抖幾 px

type Drag = { id: number; x: number; y: number; active: boolean }
let drag: Drag | null = null
let suppressClick = false

box.addEventListener('pointerdown', (e) => {
  suppressClick = false                  // 每次按下都重設，不會殘留
  drag = { id: e.pointerId, x: e.clientX, y: e.clientY, active: false }
})

box.addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.id) return
  const dx = e.clientX - drag.x
  const dy = e.clientY - drag.y

  if (!drag.active) {
    if (Math.hypot(dx, dy) < THRESHOLD) return
    drag.active = true
    box.setPointerCapture(drag.id)       // 確定是拖曳才 capture
  }
  moveItem(dx, dy)
})

const end = () => {
  if (drag?.active) suppressClick = true // 只忽略「這次拖曳」的 click
  drag = null
}
box.addEventListener('pointerup', end)
box.addEventListener('pointercancel', end)   // 手機一定要處理

// 用 capture 階段攔截，子元素的 click 也擋得到
box.addEventListener('click', (e) => {
  if (!suppressClick) return
  e.stopPropagation()
  e.preventDefault()
  suppressClick = false
}, true)
```

```css
.draggable-area {
  touch-action: none;       /* 這塊區域的手勢全部自己處理，頁面不會跟著捲動 */
}
```

`touch-action` 只加在需要拖曳的區域。整頁都設 `none`，使用者就沒辦法捲動頁面了。只需要橫向拖曳時用 `pan-y`，保留上下捲動。

::: tip 下次怎麼避免
- 有「拖曳中」這種狀態，就列出所有會結束它的路徑：放開、`pointercancel`、切換視窗、元素被移除
- 狀態在**開始時重設**，比在結束時清掉可靠。漏掉一次結束事件，下一次按下就會自己恢復
- 測試順序固定跑一輪：點 → 拖 → **再點** → 手機上滑動 → 再點
- 簡單的拖曳排序用現成套件（例如 dnd-kit），它們已經處理過這些情況
:::

## 參考資料

- MDN browser-compat-data 8.1.14：`api.Element.setPointerCapture`、`css.properties.touch-action`（目前的瀏覽器都支援）
- [Pointer Events：滑鼠、觸控、筆用同一套程式](/frontend/pointer-events)
- [Rust + WASM 3D 場景檢視器的設計原理](/wasm/rust-wasm-3d-viewer)（3D 場景裡怎麼判斷點到什麼）

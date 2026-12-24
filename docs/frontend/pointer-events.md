---
title: Pointer Events：滑鼠、觸控、筆用同一套程式
date: 2026-12-25
tags: [pointer-events, touch, mouse, drag, pinch-zoom, touch-action, canvas, gesture]
summary: 不要分開寫 mouse 和 touch 事件，用 pointer 事件一次處理。自己處理手勢時記住三件事：在 CSS 設 touch-action、處理 pointercancel、確定是拖曳才呼叫 setPointerCapture。
decideTitle: 決策速查：這個互動用什麼做？
decide:
  - { q: "按鈕、連結、選單", a: "click 就好，鍵盤也能用" }
  - { q: "拖曳、畫圖、滑桿", a: "pointerdown / move / up / cancel" }
  - { q: "雙指縮放", a: "用 Map 記住每一個 pointerId" }
  - { q: "頁面跟著手指一起捲動", a: "那塊區域設 touch-action: none" }
  - { q: "手機上不要有 hover 效果", a: "@media (hover: hover)" }
---

# Pointer Events：滑鼠、觸控、筆用同一套程式

> 事件順序和範例程式都在 Chromium 用滑鼠和模擬觸控實際測過。

## 一、為什麼用 Pointer Events

以前要同時寫 `mousedown` 和 `touchstart`，而且觸控之後瀏覽器還會**再補送一組模擬的滑鼠事件**，很容易執行兩次。實際點一下按鈕收到的事件：

| 裝置 | 順序 |
|---|---|
| 滑鼠 | `pointerdown` → `mousedown` → `pointerup` → `mouseup` → `click` |
| 觸控 | `pointerdown` → `touchstart` → `pointerup` → `touchend` → **`mousedown` → `mouseup`** → `click` |

Pointer Events 把滑鼠、觸控、觸控筆統一成同一組事件，只要寫一次：

| 事件 | 什麼時候 |
|---|---|
| `pointerdown` | 按下 |
| `pointermove` | 移動（滑鼠沒按著也會有） |
| `pointerup` | 放開 |
| `pointercancel` | **被瀏覽器收回**：變成捲動頁面、來電、切換 App |
| `pointerenter` / `pointerleave` | 進入 / 離開元素 |

| 屬性 | 內容 |
|---|---|
| `pointerId` | 這根手指的編號，多點觸控靠它分辨 |
| `pointerType` | `mouse`、`touch`、`pen` |
| `isPrimary` | 是不是第一根手指 |
| `pressure` | 壓力 0～1，筆才有意義 |
| `buttons` | 目前按著哪些按鍵，`0` 代表沒按 |

> 單純的點擊用 `click` 就好。`<button>` 的 `click` 用鍵盤 Enter、空白鍵也會觸發，自己用 `pointerdown` 做按鈕會讓鍵盤和螢幕報讀使用者不能操作。

## 二、touch-action：先告訴瀏覽器誰來處理手勢

手指在畫面上滑動，瀏覽器預設會拿去捲動頁面，接著送出 `pointercancel`，你的拖曳就中斷了。要在 **CSS** 事先宣告：

| 值 | 瀏覽器保留 | 用在 |
|---|---|---|
| `auto` | 捲動、縮放（預設） | 一般內容 |
| `none` | 都不保留，全部自己來 | 畫布、3D 場景、地圖 |
| `pan-y` | 上下捲動 | 左右滑動的輪播 |
| `pan-x` | 左右捲動 | 上下拖曳的滑桿 |
| `manipulation` | 捲動和雙指縮放，拿掉「點兩下放大」 | 需要快速連點的按鈕 |

在 `pointermove` 裡呼叫 `preventDefault()` **沒有用**，那時候已經來不及了。

::: warning 不要整頁設 none
使用者會沒辦法捲動，也沒辦法放大來看。只設在真正需要的那一塊。
:::

## 三、setPointerCapture：拖到外面也追得到

拖曳時手指很容易滑出元素範圍，之後的事件就收不到了。呼叫 `el.setPointerCapture(e.pointerId)` 之後，這根手指的事件會一直送給 `el`，放開時自動解除。

它也會讓 `click` 改送給 `el`，所以如果裡面還有按鈕要能點，等「確定是拖曳」再呼叫。完整的寫法見 [拖曳過一次之後，點擊就沒反應](/pitfalls/click-dead-after-drag)。

## 四、範例：單指平移、雙指縮放

圖片檢視、地圖、流程圖都用得到。重點是用 `Map` 記住**每一根手指**目前的位置：

```ts
type Point = { x: number; y: number }
export type View = { x: number; y: number; scale: number }

export function createPanZoom(el: HTMLElement, onChange: (v: View) => void) {
  const view: View = { x: 0, y: 0, scale: 1 }
  const pointers = new Map<number, Point>()     // 目前按著的每一根手指

  const local = (e: PointerEvent): Point => {
    const r = el.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  const zoomAt = (p: Point, factor: number) => {
    const next = Math.min(8, Math.max(0.2, view.scale * factor))
    const k = next / view.scale
    view.x = p.x - (p.x - view.x) * k           // 讓 p 底下的內容留在原地
    view.y = p.y - (p.y - view.y) * k
    view.scale = next
  }

  el.addEventListener('pointerdown', (e) => {
    el.setPointerCapture(e.pointerId)
    pointers.set(e.pointerId, local(e))
  })

  el.addEventListener('pointermove', (e) => {
    const prev = pointers.get(e.pointerId)
    if (!prev) return                           // 沒按著的滑鼠移動，忽略
    const cur = local(e)

    if (pointers.size === 1) {
      view.x += cur.x - prev.x
      view.y += cur.y - prev.y
    } else {
      const other = [...pointers].find(([id]) => id !== e.pointerId)![1]
      const before = Math.hypot(prev.x - other.x, prev.y - other.y)
      const after = Math.hypot(cur.x - other.x, cur.y - other.y)
      const mid = { x: (cur.x + other.x) / 2, y: (cur.y + other.y) / 2 }
      if (before > 0) zoomAt(mid, after / before)
    }
    pointers.set(e.pointerId, cur)
    onChange(view)
  })

  const end = (e: PointerEvent) => pointers.delete(e.pointerId)
  el.addEventListener('pointerup', end)
  el.addEventListener('pointercancel', end)

  // 電腦上用滾輪縮放；passive: false 才能阻止頁面捲動
  el.addEventListener('wheel', (e) => {
    e.preventDefault()
    const r = el.getBoundingClientRect()
    const p = { x: e.clientX - r.left, y: e.clientY - r.top }
    zoomAt(p, Math.exp(-e.deltaY * 0.002))
    onChange(view)
  }, { passive: false })
}
```

```ts
createPanZoom(stage, (v) => {
  content.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.scale})`
})
```

```css
.stage   { overflow: hidden; touch-action: none; }
.content { transform-origin: 0 0; }     /* 一定要，計算是以左上角為原點 */
```

模擬雙指從相距 100px 張開到 200px，倍率剛好變成 2 倍。

**以某個點為中心縮放**的算法值得記住：縮放前後，那個點底下的內容位置要不變，所以把「點到原點的距離」乘上倍率的變化量。

## 五、座標換算

| 屬性 | 相對於 |
|---|---|
| `clientX` / `clientY` | 可視範圍的左上角（最常用） |
| `pageX` / `pageY` | 整份文件的左上角，包含捲動 |
| `offsetX` / `offsetY` | 事件目標元素的左上角（目標可能是子元素，要小心） |

`<canvas>` 的解析度和顯示大小通常不同，要再乘上比例：

```ts
function canvasPoint(canvas: HTMLCanvasElement, e: PointerEvent) {
  const r = canvas.getBoundingClientRect()
  return {
    x: (e.clientX - r.left) * (canvas.width / r.width),
    y: (e.clientY - r.top) * (canvas.height / r.height),
  }
}
// 800×400 的 canvas 顯示成 200×100，點在 (50, 25) → 得到 (200, 100)
```

## 六、手機上的細節

```css
/* 有滑鼠的裝置才套用 hover，不然手機點完之後效果會卡住 */
@media (hover: hover) {
  .card:hover { box-shadow: 0 4px 12px rgb(0 0 0 / .15); }
}

/* 用手指操作時，把可點的範圍放大 */
@media (pointer: coarse) {
  .icon-button { min-width: 44px; min-height: 44px; }
}

/* 拖曳時不要選取到文字、不要跳出長按選單 */
.draggable {
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
}
```

- 圖片、連結預設可以被瀏覽器拖走，會干擾自己的拖曳，加上 `draggable="false"`
- 畫圖這種需要平滑線條的，用 `e.getCoalescedEvents()` 拿到兩次 `pointermove` 之間被合併掉的點
- `pointermove` 一秒可能上百次，裡面只記錄位置，重的計算放到 `requestAnimationFrame` 再做一次

::: tip 拖曳一定要有替代操作
只能用拖曳完成的功能，鍵盤使用者和手不方便的人就用不了。排序清單加上「上移、下移」按鈕，滑桿用原生的 `<input type="range">`。
:::

## 參考資料

- 瀏覽器支援：MDN browser-compat-data 8.1.14（Chrome 55、Firefox 59、iOS 13 以後都支援 Pointer Events）
- [拖曳過一次之後，點擊就沒反應](/pitfalls/click-dead-after-drag)
- [Rust + WASM 3D 場景檢視器的設計原理](/wasm/rust-wasm-3d-viewer)（把螢幕座標換算成 3D 射線）

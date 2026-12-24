---
title: CSS 版面：flex、grid 與手機視窗高度
date: 2026-12-25
tags: [css, flexbox, grid, layout, responsive, dvh, viewport, container-query, overflow]
summary: 排成一列用 flex，要對齊行和列用 grid。大部分的「撐破版面」都是同一個原因：flex 和 grid 的子元素預設不會縮到比內容小，加上 min-width 0 或 minmax(0, 1fr) 就好。手機的高度用 dvh，不要用 vh。
decideTitle: 決策速查：這個版面怎麼排？
decide:
  - { q: "一列按鈕、導覽列、左右兩端", a: "flex" }
  - { q: "卡片牆，寬度夠就多排幾欄", a: "grid + auto-fill + minmax" }
  - { q: "側欄 + 內容、儀表板", a: "grid，明確指定欄寬" }
  - { q: "長檔名把版面撐破", a: "在 flex 子元素加 min-width: 0" }
  - { q: "手機全螢幕高度", a: "100dvh" }
  - { q: "元件要依自己的寬度變化", a: "container query" }
---

# CSS 版面：flex、grid 與手機視窗高度

> 文中的尺寸在 Chromium 和 WebKitGTK（和 Safari 同一家引擎）都實際量過，兩邊結果一致。

## 一、flex 還是 grid

| | flex | grid |
|---|---|---|
| 想法 | 一條線，內容決定大小 | 先畫好格子，再把東西放進去 |
| 方向 | 一個方向（列**或**欄） | 兩個方向（列**和**欄）一起對齊 |
| 適合 | 工具列、標籤、圖示加文字 | 頁面骨架、卡片牆、表單 |

不用二選一：頁面骨架用 grid，格子裡面的內容用 flex，是最常見的組合。

## 二、flex 常用寫法

```css
/* 左邊標題、右邊按鈕，垂直置中 */
.bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; }

/* 放不下就換行 */
.tags { display: flex; flex-wrap: wrap; gap: 8px; }

/* 把其中一個推到最右邊 */
.bar .last { margin-left: auto; }
```

| 屬性 | 控制什麼 |
|---|---|
| `justify-content` | **主軸**（預設是左右）怎麼分配 |
| `align-items` | **交叉軸**（預設是上下）怎麼對齊 |
| `gap` | 間距，不用再寫 `margin` |
| `flex: 1` | 把剩下的空間吃滿 |
| `flex: none` | 保持原本大小，不要被壓縮（圖示、按鈕） |

### 長文字把版面撐破

檔名很長，希望變成「…」，結果把右邊的按鈕擠出畫面。300px 的容器，實測左邊那塊的寬度：

| 寫法 | 左邊寬度 | 整列總寬 |
|---|---|---|
| `flex: 1` | **423px** | 483px，超出容器 ❌ |
| `flex: 1; min-width: 0` | 240px | 300px ✅ |

```css
.name {
  flex: 1;
  min-width: 0;              /* 關鍵：允許縮到比內容小 */
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
```

flex 子元素的 `min-width` 預設是 `auto`，意思是「不能比內容還窄」。直向排列時同樣的問題出現在高度，要用 `min-height: 0`。

## 三、grid 常用寫法

```css
/* 側欄固定 240px，內容吃滿剩下的 */
.page { display: grid; grid-template-columns: 240px minmax(0, 1fr); gap: 24px; }

/* 三等分 */
.cols { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; }

/* 卡片牆：每張至少 240px，放得下幾張就排幾欄，不用寫 media query */
.cards {
  display: grid;
  gap: 16px;
  grid-template-columns: repeat(auto-fill, minmax(min(240px, 100%), 1fr));
}
```

### 1fr 不一定是等分

`1fr` 其實是 `minmax(auto, 1fr)`，一樣有「不能比內容窄」的限制：

| 寫法（容器 300px，左邊有長內容） | 左 | 右 |
|---|---|---|
| `1fr 1fr` | **424px** | 10px ❌ |
| `repeat(2, minmax(0, 1fr))` | 150px | 150px ✅ |

表格、程式碼區塊、長網址放進 grid 時特別容易遇到。

### auto-fill 和 auto-fit

1000px 寬、每張至少 240px，只有兩張卡片時：

| | 每張寬度 | 效果 |
|---|---|---|
| `auto-fill` | 323px | 保留空的欄位，卡片大小一致 |
| `auto-fit` | 492px | 把空的欄位收掉，兩張撐滿整列 |

`minmax(240px, 1fr)` 在比 240px 還窄的容器裡會超出去（實測 200px 的容器變成 240px），所以寫成 `minmax(min(240px, 100%), 1fr)`。

## 四、固定標題、內容自己捲動

App 式的版面最常見的需求，直向 flex 加上三個關鍵：

```css
.app    { height: 100dvh; display: flex; flex-direction: column; }
.header { flex: none; }
.main   { flex: 1; min-height: 0; overflow: auto; }
```

| 寫法 | 內容 900px、容器 300px 時 |
|---|---|
| 少了 `min-height: 0`，捲動又放在更裡面一層 | 內容區長成 900px，整頁超出去 ❌ |
| 上面的寫法 | 內容區 260px，自己捲動 ✅ |

巢狀好幾層時，**從外到內每一層**都要能縮小，漏掉一層就會被撐開。
外層的高度如果是「由內容決定」（例如彈窗），`flex: 1` 會有另一個問題，見 [dialog 高度塌成 0](/pitfalls/safari-dialog-height-collapse)。

## 五、手機的視窗高度

手機瀏覽器的網址列會隨著捲動出現和消失，所以「視窗高度」有兩種：

| 單位 | 意思 | 用在 |
|---|---|---|
| `vh` / `lvh` | 網址列**收起**時的高度（比較大） | 100vh 會超出畫面，底部按鈕被擋住 |
| `svh` | 網址列**顯示**時的高度（比較小） | 一定看得到的首屏內容 |
| `dvh` | **目前**的高度，會跟著變 | App 式的全高版面 |

```css
.app {
  height: 100vh;       /* 舊瀏覽器的退路 */
  height: 100dvh;      /* Chrome 108、Firefox 101、iOS 15.4 以後 */
}
```

另外兩個手機上要處理的：

```html
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
```

```css
/* 避開瀏海和底部橫條 */
.footer { padding-bottom: max(12px, env(safe-area-inset-bottom)); }

/* 輸入框小於 16px，iPhone 點下去會自動放大整個頁面 */
input, select, textarea { font-size: 16px; }
```

## 六、響應式：先看容器，再看視窗

同一張卡片可能放在寬的主欄，也可能放在窄的側欄。用視窗寬度判斷就不準，改看**容器**的寬度：

```css
.card-wrapper { container-type: inline-size; }

.card { display: grid; gap: 12px; }

@container (min-width: 480px) {
  .card { grid-template-columns: 160px minmax(0, 1fr); }
}
```

頁面骨架才用 `@media`。寫的時候先寫手機版，再用 `min-width` 往上加，會比反過來容易維護。

Chrome 105、Firefox 110、iOS 16 以後都支援 container query。

## 七、除錯方法

1. DevTools 的 Elements 面板，flex、grid 元素旁邊有小標籤，點下去會把格線畫出來
2. 找出誰撐破版面：在 console 執行

```js
document.querySelectorAll('*').forEach((el) => {
  if (el.scrollWidth > document.documentElement.clientWidth) console.log(el)
})
```

3. 暫時幫所有元素加外框，一眼看出誰太寬：`* { outline: 1px solid red }`

| 症狀 | 先檢查 |
|---|---|
| 橫向出現捲軸 | 有沒有固定寬度、長文字、`100vw`（它包含捲軸的寬度） |
| `height: 100%` 沒作用 | 父層有沒有明確的高度，往上一層一層看 |
| `position: sticky` 沒作用 | 某一層父元素有 `overflow: hidden` 或 `auto` |
| `z-index` 沒作用 | 父層建立了新的堆疊環境（`transform`、`opacity` 小於 1 等） |
| 內容沒有捲軸，直接超出去 | 某一層少了 `min-height: 0` |

## 參考資料

- 瀏覽器支援版本：MDN browser-compat-data 8.1.14
- [iPhone 上 dialog 的內容區高度塌成 0](/pitfalls/safari-dialog-height-collapse)
- [全螢幕按鈕在 iPhone 上沒反應](/pitfalls/fullscreen-not-available)

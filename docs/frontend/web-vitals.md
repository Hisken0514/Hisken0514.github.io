---
title: 網頁效能：LCP、INP、CLS 怎麼量、怎麼改善
date: 2026-12-25
tags: [web vitals, core web vitals, lcp, inp, cls, lighthouse, performance, fetchpriority, lazy loading, srcset, scheduler.yield, font, 效能]
summary: 效能看三個數字，LCP 是主要內容多久出現、INP 是點了多久有反應、CLS 是畫面有沒有亂跳。先量再改。最常見也最有效的改善是把首圖縮小、不要對首圖用 lazy、圖片寫上寬高、點擊後先更新畫面再做重的事。
decideTitle: 決策速查：數字不好看，先檢查什麼？
decide:
  - { q: "LCP 太慢", a: "首圖太大、寫了 loading=lazy、或是用 JS 才產生" }
  - { q: "INP 太慢", a: "點擊後做太久，先更新畫面再讓出主執行緒" }
  - { q: "CLS 太高", a: "圖片沒寫寬高、上方後來才插入東西" }
  - { q: "上線前檢查", a: "Lighthouse，但它量不到 INP" }
  - { q: "想知道真實使用者的狀況", a: "web-vitals 套件，把數字送回來" }
---

# 網頁效能：LCP、INP、CLS 怎麼量、怎麼改善

「網站很慢」要先變成數字才有辦法改善。Google 定義的三個指標（Core Web Vitals）對應使用者的三種感覺：

| 指標 | 使用者的感覺 | 良好 | 很差 |
|---|---|---|---|
| **LCP**（Largest Contentful Paint） | 主要內容怎麼還沒出來 | ≤ 2.5 秒 | > 4 秒 |
| **INP**（Interaction to Next Paint） | 按了怎麼沒反應 | ≤ 200 ms | > 500 ms |
| **CLS**（Cumulative Layout Shift） | 正要按，按鈕就跑掉了 | ≤ 0.1 | > 0.25 |

看的是**第 75 百分位**：四個使用者裡有三個要達到「良好」。只看平均，會漏掉用舊手機、網路慢的人。

## 一、先量再改

| | 實驗室（Lighthouse） | 真實使用者（web-vitals） |
|---|---|---|
| 什麼時候用 | 開發時、上線前 | 上線後 |
| 好處 | 每次條件一樣，會告訴你原因 | 真實的裝置、網路和操作 |
| 量得到 INP 嗎 | ❌ 沒有人在操作，只能看 TBT（被卡住的總時間） | ✅ |

**開發時**：Chrome DevTools 的 Performance 面板，或指令：

```bash
npx lighthouse https://example.com --only-categories=performance --view
```

一定要量**建置後的版本**，用無痕視窗（擴充功能會影響結果）。自己的電腦比使用者的手機快很多，Lighthouse 會自動模擬慢速網路和 4 倍慢的 CPU。

**上線後**：

```ts
import { onCLS, onINP, onLCP, type Metric } from 'web-vitals'

function report(m: Metric) {
  navigator.sendBeacon('/api/vitals', JSON.stringify({
    name: m.name, value: m.value, rating: m.rating, path: location.pathname,
  }))
}
onLCP(report)
onINP(report)
onCLS(report)
```

INP 和 CLS 要到**離開頁面或切換分頁**時才會送出，因為之前都還可能變得更差。所以要用 `sendBeacon`，頁面關掉也送得出去。

## 二、LCP：主要內容多久出現

LCP 的元素通常是最上面那張大圖，或是大標題。用同一個頁面（首圖 272 KB，另外有 18 張小圖、CSS、JS），模擬 1.6 Mbps 的手機網路：

| 首圖的寫法 | LCP |
|---|---|
| 一般的 `<img>` | 2.9 秒 |
| 加了 `loading="lazy"` | **6.6 秒** |
| 寫在 CSS 的 `background` | **6.6 秒** |
| 用 JS 產生 | **6.8 秒** |
| 加了 `fetchpriority="high"` | 2.1 秒 |
| CSS 背景圖，加上 `<link rel="preload">` | 2.1 秒 |
| `fetchpriority="high"`，圖片再縮到 36 KB | **0.9 秒** |

瀏覽器會先掃過 HTML，看到 `<img>` 就提早開始下載。寫在 CSS 裡或用 JS 產生的圖，要等那些檔案下載完、執行完才會發現，就排到最後面了。

::: warning 優先順序要伺服器配合
上面是會依照優先順序傳送的 HTTP/2 伺服器，很多 CDN 都有做。換成「所有檔案平分頻寬」的伺服器，除了把圖片縮小（2.6 秒）以外，**其他寫法全部都是 6.6 秒**。所以縮小檔案永遠是第一步。
:::

完整的寫法：

```html
<img
  src="/hero-1200.webp"
  srcset="/hero-600.webp 600w, /hero-1200.webp 1200w"
  sizes="100vw"
  width="1200" height="675"
  fetchpriority="high"
  alt="商品的正面照片"
>
```

- `srcset` 讓手機下載小的那張
- `fetchpriority="high"` 只給**一張**圖。每張都是最高等於沒有設定
- 第一個畫面看不到的圖才加 `loading="lazy"`

其他常見的原因：

| 原因 | 做法 |
|---|---|
| 伺服器太慢才回第一個位元組 | 快取、[索引](/database/postgresql-index-explain) |
| 畫面全部由 JS 產生 | [SSR](/frontend/ssr-hydration) 或預先產生 HTML |
| JS 太大包 | [拆分](/tools/vite)，用到才載入 |
| 每次都重新下載 | [HTTP 快取](/frontend/http-caching) |

### 中文網站：小心網頁字型

思源黑體一個粗細就要 1 MB，英文字型只要 13 KB。中文字太多，沒辦法像英文那樣直接放一個檔案。優先用系統內建的字型：

```css
font-family: system-ui, "PingFang TC", "Microsoft JhengHei", "Noto Sans TC", sans-serif;
```

一定要用特定字型時，選**有切成很多小塊**的版本（Google Fonts、npm 的 `@fontsource/noto-sans-tc` 都有），瀏覽器只下載頁面用到的那幾塊。

## 三、INP：點了多久有反應

INP 是從點擊到**下一次畫面更新**的時間。點擊之後要計算 300 ms：

| 寫法 | INP |
|---|---|
| 直接算完再更新畫面 | 304 ms |
| 先 `await Promise.resolve()` 再算 | **304 ms，沒有用** |
| 先顯示「處理中」，讓出主執行緒，再算 | **16 ms** |

```ts
const yieldToMain = () =>
  globalThis.scheduler?.yield?.() ?? new Promise<void>((r) => setTimeout(r))

button.onclick = async () => {
  status.textContent = '處理中…'
  for (const chunk of chunks) {
    await yieldToMain()          // 讓瀏覽器有機會更新畫面、處理其他點擊
    process(chunk)
  }
  status.textContent = '完成'
}
```

總時間沒有變短，但使用者馬上看到反應。`scheduler.yield()` 目前 Chrome 和 Firefox 有，Safari 沒有，所以要有 `setTimeout` 當備案。為什麼 `Promise.resolve()` 沒有用，見[事件迴圈](/frontend/event-loop-async)。

計算真的很重時，搬到 [Web Worker](/frontend/web-worker)。

**問題不一定在你的 JS。** 測試點擊後一次插入 2 萬個 `<li>`，JS 只花 11 ms，INP 卻是 288 ms，時間都花在**排版**。這種要減少一次顯示的數量，用[分頁](/database/pagination)或虛擬捲動。React 的情況見 [React 渲染效能](/frontend/react-rendering-performance)。

## 四、CLS：畫面不要亂跳

| 狀況 | CLS | 修正後 |
|---|---|---|
| 圖片沒寫寬高，載入後把文字往下推 | **0.240** | 加上 `width`、`height`：0 |
| 公告橫幅晚一點才插入最上面 | 0.096 | 先用 `min-height` 留位置：0 |
| 動畫改 `margin-top` | 0.108 | 改用 `transform`：0 |

圖片寫 `width` 和 `height` 不會讓它變成固定大小，瀏覽器是拿來算**比例**，先把位置留好：

```html
<img src="/a.jpg" width="1600" height="900" style="width: 100%; height: auto" alt="…">
```

使用者**點擊之後 0.5 秒內**的移動不算，所以按「展開」把下面的內容往下推是可以的。但如果按了之後要等 API 回來才展開，超過 0.5 秒就會算進去，要先放好骨架。

## 五、改善的順序

1. **圖片**：縮小、轉 WebP 或 AVIF、手機給小張的。最簡單，效果通常最大
2. **首圖**：不要 `lazy`，寫在 HTML 裡，加 `fetchpriority="high"`
3. **所有圖片和嵌入的內容**都寫上寬高
4. **快取和壓縮**：檔名有雜湊的檔案快取一年，文字檔開 gzip 或 brotli
5. **減少 JS**：看看打包結果裡最大的是什麼，換掉或延後載入
6. **最慢的那個點擊**：先更新畫面，再做重的事

一次只改一項，改完再量一次。沒有變快的改動就拿掉，不要留著增加複雜度。

## 參考資料

- 指標的門檻來自 `web-vitals` 6.2 套件匯出的 `LCPThresholds`、`INPThresholds`、`CLSThresholds`
- 本篇的數字用 Chromium 159、Lighthouse 13 和自己寫的 HTTP/2 測試伺服器（限制頻寬 1.6 Mbps、延遲 150 ms）測量，數字會隨頁面內容不同，要看的是差幾倍
- [HTTP 快取](/frontend/http-caching)
- [Vite 的分包](/tools/vite)
- [React 渲染效能](/frontend/react-rendering-performance)

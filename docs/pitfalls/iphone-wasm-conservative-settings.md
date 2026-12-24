---
title: iPhone 跑 WASM 模型不穩定，先用保守設定
date: 2026-12-25
tags: [wasm, onnxruntime-web, iphone, safari, simd, threads, memory, mobile]
summary: 在瀏覽器裡跑模型，iPhone 的限制比電腦多（記憶體、執行緒、舊版沒有 SIMD），為了穩定先用單執行緒、必要時關掉 SIMD，再用網址參數保留快速模式來比較。注意 ONNX Runtime Web 1.19 以後已經沒有非 SIMD 的版本，設 simd = false 不會切換。
decideTitle: 決策速查：設定怎麼選？
decide:
  - { q: "iPhone、iPad 的預設值", a: "numThreads = 1" }
  - { q: "頁面沒有跨來源隔離", a: "numThreads = 1，多執行緒本來就開不了" }
  - { q: "電腦的預設值", a: "2～4 個執行緒，再多不一定更快" }
  - { q: "要支援 iOS 16.3 以前", a: "需要非 SIMD 的 WASM（ONNX Runtime Web 1.18 以前）" }
  - { q: "想知道是哪個設定造成的", a: "做成網址參數，一次只改一個" }
---

# iPhone 跑 WASM 模型不穩定，先用保守設定

::: danger 問題
用 WASM 在瀏覽器裡跑物件偵測模型，電腦上很順，在 iPhone 上卻**不穩定**。
手機上常見的表現是初始化失敗，或是整個頁面被系統關掉、自己重新載入，console 裡通常沒有有用的訊息。
:::

## 環境

- 瀏覽器端推論：ONNX Runtime Web，用 WASM 執行
- 套件行為用 ONNX Runtime Web 1.31.1 在 Chromium 實測；瀏覽器支援查自 MDN browser-compat-data 8.1.14
- iPhone 的部分是依照平台限制整理的取捨，不是每一台都會遇到

## 原因

WASM 有兩個加速功能，都會讓「能不能跑」多一些變數：

| 功能 | 做什麼 | iPhone 的條件 |
|---|---|---|
| SIMD | 一個指令同時算好幾個數字 | iOS 16.4 以後才支援 |
| 多執行緒 | 用好幾個 Worker 一起算 | iOS 15.2 以後，**而且頁面要跨來源隔離** |

再加上手機的記憶體比較緊：

- 每多一個執行緒，就多一個 Worker 和它自己的堆疊
- 多執行緒的共享記憶體，必須一開始就宣告上限
- 一個分頁用太多記憶體，iOS 會直接把頁面關掉重來，JavaScript **攔不到這個錯誤**

所以「為了穩定」的第一步，是把這些變數先拿掉，確認基本功能可以動。

## 解法

### 1. iPhone 預設用單執行緒

```ts
import * as ort from 'onnxruntime-web/wasm'

// iPadOS 的 Safari 會說自己是 Mac，要再看有沒有觸控
const isAppleMobile =
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

function pickThreads() {
  if (!crossOriginIsolated) return 1        // 沒有隔離，設再多也沒用
  if (isAppleMobile) return 1               // 穩定優先
  return Math.min(4, Math.max(1, (navigator.hardwareConcurrency ?? 2) - 1))
}

// 一定要在建立第一個 session 之前設定
ort.env.wasm.numThreads = pickThreads()
```

沒有跨來源隔離卻設定多執行緒，套件會自己退回單執行緒，並在 console 留下警告：

```
env.wasm.numThreads is set to 2, but this will not work unless you enable crossOriginIsolated mode.
WebAssembly multi-threading is not supported in the current environment. Falling back to single-threading.
```

要開隔離的做法見 [GitHub Pages 不能設標頭](/pitfalls/github-pages-coop-coep)。

::: tip 執行緒不是越多越快
在兩核心的機器上測一個小模型，單執行緒 38 ms、兩個執行緒 35 ms，幾乎沒差。
模型小的時候，分工和等待的成本就把好處抵銷了。先量再決定要不要開。
:::

### 2. simd 設定在不同版本的意思不一樣

舊文章都寫 `ort.env.wasm.simd = false` 可以關掉 SIMD。實際打開各版本的套件來看，裡面附的 `.wasm` 檔不同：

| ONNX Runtime Web | 附的檔案 | `simd = false` |
|---|---|---|
| 1.18 以前 | 有 `ort-wasm.wasm`（沒有 SIMD）和 `ort-wasm-simd.wasm` | ✅ 會改用沒有 SIMD 的版本 |
| 1.19 以後 | 只剩 `ort-wasm-simd-threaded` 系列 | ❌ 只是不做偵測，**不會切換** |

1.31 的型別說明也寫了，設定這個值不會自動換執行檔，要自己用 `wasmPaths` 指定。所以真的需要「不用 SIMD」時，要固定用 1.18，或自己編譯。

現在 iOS 16.4 以上都支援 SIMD，新專案通常不需要再為此停在舊版。

### 3. 做成可以切換的設定

不要把判斷寫死，留一個網址參數，才能在同一台手機上比較：

```ts
const params = new URLSearchParams(location.search)
const forced = Number(params.get('threads'))
if (forced > 0) ort.env.wasm.numThreads = forced

// 顯示在畫面上，使用者回報問題時一起截圖
document.querySelector('#env')!.textContent =
  `threads=${ort.env.wasm.numThreads} isolated=${crossOriginIsolated}`
```

打開 `?threads=2` 測試，一次只改一個變數，才知道是哪一個造成的。

### 4. 記憶體用省一點

比起調執行緒，這幾項對手機的幫助通常更大：

- 換小一點的模型，或用量化過的（`int8`、`fp16`）
- 輸入尺寸從 640 降到 416 或 320，計算量和記憶體都大幅減少
- 只建立一個 session，重複使用；不用時呼叫 `await session.release()`
- 相機畫面不要每一幀都推論，等上一次做完再送下一張

```ts
let busy = false
async function onFrame() {
  requestAnimationFrame(onFrame)
  if (busy) return            // 上一次還沒做完就跳過這一幀
  busy = true
  try {
    await detect()
  } finally {
    busy = false
  }
}
```

::: tip 下次怎麼避免
- 先讓最保守的設定（單執行緒、小模型）在目標手機上穩定，再一項一項打開加速功能
- 升級這類套件時，看一下附的檔案有沒有變，不要假設舊設定還有效
- 準備一支比較舊的手機測試。開發用的新手機測不出記憶體問題
:::

## 參考資料

- 套件內的型別說明：`onnxruntime-common` 的 `env.d.ts`（`numThreads`、`simd`、`wasmPaths`）
- [GitHub Pages 不能設標頭，WASM 多執行緒開不起來](/pitfalls/github-pages-coop-coep)

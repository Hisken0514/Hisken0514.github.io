---
title: ONNX Runtime Web：在瀏覽器裡跑 AI 模型
order: 6
date: 2026-12-25
tags: [onnx, onnxruntime-web, webgpu, wasm, yolo, 物件偵測, nms, letterbox, web-worker, vite]
summary: 模型轉成 ONNX 之後，瀏覽器就能直接執行，照片不用上傳到伺服器。結果不對時九成是前處理和訓練時不一樣；畫面卡住是因為在主執行緒上跑，要搬到 Worker。
decideTitle: 決策速查：該怎麼設定？
decide:
  - { q: "模型比較大、裝置有 GPU", a: "webgpu，並把 wasm 放在後面當備案" }
  - { q: "模型很小、要支援舊裝置", a: "wasm" }
  - { q: "即時的相機畫面", a: "放進 Worker，一次只處理一張" }
  - { q: "框的位置歪掉", a: "檢查 letterbox 的縮放和位移" }
  - { q: "found 3c 21 64 6f", a: ".wasm 的路徑錯了，拿到的是 HTML" }
---

# ONNX Runtime Web：在瀏覽器裡跑 AI 模型

> 範例用 ONNX Runtime Web 1.31 + Vite 8 執行過。iPhone 上的設定見 [iPhone 跑 WASM 模型不穩定](/pitfalls/iphone-wasm-conservative-settings)。

## 一、為什麼在瀏覽器裡跑

| | 瀏覽器 | 伺服器 |
|---|---|---|
| 隱私 | 照片不離開使用者的裝置 | 要上傳 |
| 費用 | 用使用者的電腦算 | 要租 GPU |
| 沒有網路時 | 載入後可以離線使用 | 不行 |
| 第一次載入 | 要下載模型和執行環境，**幾 MB 到幾十 MB** | 不用 |
| 速度 | 看使用者的裝置，差很多 | 穩定 |
| 模型能不能保密 | ❌ 下載就拿得到 | ✅ |

適合小模型：物件偵測、去背、語音辨識。大型語言模型還是放在伺服器。

## 二、WASM 還是 WebGPU

| | WASM | WebGPU |
|---|---|---|
| 用什麼算 | CPU | GPU |
| 支援 | 所有瀏覽器 | Chrome、Safari 26、Firefox（部分系統） |
| 適合 | 小模型、量化成 `int8` 的模型 | 大模型、`fp16` |
| 執行環境的大小（壓縮後） | 約 3 MB | 約 5 MB |
| 第一次執行 | 快 | 慢，要先編譯 shader |

GPU 不一定比較快。很小的模型，光是把資料搬到 GPU 再搬回來就輸了。**在目標裝置上兩種都量一次**。

## 三、載入模型

```bash
npm install onnxruntime-web
```

```ts
import * as ort from 'onnxruntime-web/webgpu'    // WebGPU 和 WASM 都包含

export async function load(url: string) {
  const gpu = 'gpu' in navigator && (await navigator.gpu.requestAdapter())
  const session = await ort.InferenceSession.create(url, {
    executionProviders: gpu ? ['webgpu', 'wasm'] : ['wasm'],
  })
  // 第一次很慢，先用空的資料跑一次
  const blank = new ort.Tensor(
    'float32', new Float32Array(3 * SIZE * SIZE), [1, 3, SIZE, SIZE])
  const warm = await session.run({ [session.inputNames[0]!]: blank })
  for (const t of Object.values(warm)) t.dispose()
  return session
}
```

- 只用 CPU 的話，改成 `import * as ort from 'onnxruntime-web/wasm'`，下載量少一半
- 有 `navigator.gpu` 不代表真的能用，要 `requestAdapter()` 有回傳東西才算
- Vite 8 不用另外設定，`.wasm` 會自動放進建置結果

輸入叫什麼名字、什麼形狀，用 [Netron](https://netron.app) 打開模型就看得到，或印出 `session.inputNames`。

## 四、前處理：最容易出錯的地方

模型只認得訓練時的那種格式。差一點點不會有錯誤訊息，**只是結果很奇怪**。

| 要對的 | 常見的格式 | 弄錯的樣子 |
|---|---|---|
| 排列 | `[1, 3, 高, 寬]`，先全部的 R、再 G、再 B | 完全偵測不到 |
| 範圍 | 0～1，或減平均再除標準差 | 分數都很低 |
| 顏色順序 | RGB；用 OpenCV 訓練的可能是 BGR | 準確度變差 |
| 縮放方式 | 等比例縮放，旁邊補灰色（letterbox） | 框是歪的、扁的物件認不出來 |

瀏覽器拿到的是 `RGBA RGBA RGBA…`，要自己拆開：

```ts
const SIZE = 320
const canvas = new OffscreenCanvas(SIZE, SIZE)
const ctx = canvas.getContext('2d', { willReadFrequently: true })!

export function preprocess(src: CanvasImageSource, w: number, h: number) {
  const scale = Math.min(SIZE / w, SIZE / h)
  const nw = Math.round(w * scale), nh = Math.round(h * scale)
  const dx = Math.floor((SIZE - nw) / 2), dy = Math.floor((SIZE - nh) / 2)
  ctx.fillStyle = 'rgb(114 114 114)'
  ctx.fillRect(0, 0, SIZE, SIZE)
  ctx.drawImage(src, dx, dy, nw, nh)

  const { data } = ctx.getImageData(0, 0, SIZE, SIZE)
  const n = SIZE * SIZE
  const out = new Float32Array(3 * n)
  for (let i = 0; i < n; i++) {
    out[i] = data[i * 4]! / 255               // R
    out[i + n] = data[i * 4 + 1]! / 255       // G
    out[i + n * 2] = data[i * 4 + 2]! / 255   // B
  }
  const tensor = new ort.Tensor('float32', out, [1, 3, SIZE, SIZE])
  return { tensor, scale, dx, dy }            // 後處理要用來換算回去
}
```

::: tip 怎麼確認前處理是對的
拿同一張照片，在 Python 和瀏覽器各跑一次，把輸入的前 10 個數字印出來比對。一樣的話，問題就在後處理。
:::

## 五、後處理：把數字變成框

以 YOLO 常見的輸出為例，形狀是 `[1, 4 + 類別數, 候選框數]`。同一個東西會被框很多次，所以要做 **NMS**：重疊太多的只留分數最高的。

```ts
interface Box { x: number; y: number; w: number; h: number; score: number; cls: number }

export function postprocess(
  data: Float32Array, dims: readonly number[],
  { scale, dx, dy }: { scale: number; dx: number; dy: number },
  minScore = 0.25, maxIou = 0.45,
): Box[] {
  const rows = dims[1]!, n = dims[2]!
  const boxes: Box[] = []
  for (let i = 0; i < n; i++) {
    let score = 0, cls = 0
    for (let c = 4; c < rows; c++) {
      const s = data[c * n + i]!
      if (s > score) { score = s; cls = c - 4 }
    }
    if (score < minScore) continue
    const cx = data[i]!, cy = data[n + i]!
    const w = data[2 * n + i]!, h = data[3 * n + i]!
    boxes.push({                              // 換回原圖的座標
      x: (cx - w / 2 - dx) / scale, y: (cy - h / 2 - dy) / scale,
      w: w / scale, h: h / scale, score, cls,
    })
  }
  boxes.sort((a, b) => b.score - a.score)
  const keep: Box[] = []
  for (const b of boxes) {
    if (keep.every((k) => k.cls !== b.cls || iou(k, b) < maxIou)) keep.push(b)
  }
  return keep
}

/** 重疊的面積 ÷ 兩個合起來的面積 */
function iou(a: Box, b: Box) {
  const x = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x))
  const y = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
  const inter = x * y
  return inter / (a.w * a.h + b.w * b.h - inter)
}
```

框的位置固定偏一邊，就是忘了減 `dx`、`dy`；大小不對，就是忘了除 `scale`。

有些模型匯出時已經包含 NMS，輸出直接就是框。先看輸出的形狀再寫。

## 六、放進 Worker，畫面才不會卡

Worker 的寫法和常見的坑見 [Web Worker](/frontend/web-worker)，這裡只列和模型有關的部分。

推論一次可能要幾十到幾百毫秒，在主執行緒上跑，按鈕和動畫都會停住：

```ts
// worker.ts
const ready = load('/model.onnx')

self.onmessage = async (e: MessageEvent<ImageBitmap>) => {
  const bmp = e.data
  const session = await ready
  const input = preprocess(bmp, bmp.width, bmp.height)
  bmp.close()                                        // 馬上釋放
  const out = await session.run({ [session.inputNames[0]!]: input.tensor })
  const t = out[session.outputNames[0]!]!
  const data = (await t.getData()) as Float32Array   // 從 GPU 拿回來
  self.postMessage(postprocess(data, t.dims, input))
  t.dispose()
}
```

```ts
// main.ts
const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
let busy = false

async function tick() {
  requestAnimationFrame(tick)
  if (busy || video.readyState < 2) return     // 上一張還沒做完就跳過
  busy = true
  const bmp = await createImageBitmap(video)
  worker.postMessage(bmp, [bmp])               // 轉移，不複製
}
worker.onmessage = (e) => { busy = false; drawBoxes(e.data) }
requestAnimationFrame(tick)
```

`busy` 不能省。推論比相機慢，不擋的話，圖片會一直排隊，畫面越來越延遲，最後記憶體用完。

`t.dispose()` 也不能省。用 WebGPU 時結果放在 GPU 記憶體，瀏覽器的垃圾回收管不到，跑幾分鐘就會當掉。

## 七、讓它更快、更小

依照效果大概是這個順序：

1. **換小一點的模型**，例如 YOLO 的 `n` 版本
2. **縮小輸入**：640 → 320，計算量變成四分之一
3. **量化**：WASM 用 `int8`，檔案變成四分之一；WebGPU 用 `fp16`，變成一半
4. 開多執行緒：需要跨來源隔離，見 [COOP / COEP](/pitfalls/github-pages-coop-coep)
5. 讓檔案被快取：檔名加上版本，設長期快取，見 [HTTP 快取](/frontend/http-caching)

量時間要用中位數，而且**不要算第一次**。WebGPU 記得等 `getData()` 完成才停止計時，不然只量到「送出指令」的時間。

## 八、錯誤訊息

| 訊息 | 原因 |
|---|---|
| `expected magic word 00 61 73 6d, found 3c 21 64 6f` | `.wasm` 的路徑錯了。`3c 21 64 6f` 就是 `<!do`，伺服器回傳的是 HTML |
| `protobuf parsing failed` | 模型的網址錯了，或下載到一半 |
| `Got invalid dimensions for input … Got: 64 Expected: 320` | 輸入的尺寸不對 |
| `Unexpected input data type. Actual: (tensor(double))` | 型別不對，要用 `Float32Array` |
| `input 'image' is missing in 'feeds'` | 輸入的名稱打錯 |
| `no available backend found` | 執行環境載入失敗，真正的原因在這句後面 |

前兩個的共同點是：伺服器找不到檔案時沒有回 404，而是回首頁的 HTML（SPA 的設定）。打開 Network 看那個檔案的內容就知道。

## 參考資料

- 錯誤訊息和範例以 onnxruntime-web 1.31.1 實際執行；瀏覽器支援：MDN browser-compat-data 8.1.14
- [iPhone 跑 WASM 模型不穩定，先用保守設定](/pitfalls/iphone-wasm-conservative-settings)
- [GitHub Pages 不能設標頭，WASM 多執行緒開不起來](/pitfalls/github-pages-coop-coep)

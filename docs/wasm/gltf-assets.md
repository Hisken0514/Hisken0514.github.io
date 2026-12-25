---
title: 3D 模型壓縮：glTF 從 23 MB 變成 1.6 MB
date: 2026-12-25
order: 8
tags: [gltf, glb, gltf-transform, draco, meshopt, ktx2, webp, texture, three.js, 3d, performance, blender]
summary: 網頁用的 3D 模型存成 .glb，再用 gltf-transform 壓縮。貼圖縮到 1024 並轉 WebP、幾何用 meshopt，測試模型從 23 MB 變成 1.6 MB。optimize 指令預設會合併零件和材質，程式要用名稱找零件時，改成分開執行三個指令。檔案大小和顯示卡記憶體是兩件事，要分開看。
decideTitle: 決策速查：該怎麼壓？
decide:
  - { q: "先知道大在哪裡", a: "gltf-transform inspect" }
  - { q: "貼圖太大", a: "縮到 1024，轉 WebP" }
  - { q: "幾何（三角形）太大", a: "meshopt，記得開 gzip" }
  - { q: "只是展示，不用操作零件", a: "gltf-transform optimize 一次做完" }
  - { q: "要點選、移動、換色", a: "不要用 optimize，分開跑 resize、webp、meshopt" }
  - { q: "貼圖很多，手機記憶體不夠", a: "改用 KTX2，在顯示卡裡少 75%" }
---

# 3D 模型壓縮：glTF 從 23 MB 變成 1.6 MB

glTF 是網頁 3D 的標準格式，Three.js、Babylon.js、Blender 都支援。`.gltf` 是 JSON 加上一堆外部檔案，`.glb` 是全部包成一個檔案，網頁用 `.glb`。

這篇用一個產生出來的測試模型示範：40 個零件、30 萬個三角形、三張 2048×2048 的貼圖，共 **22.9 MB**。

## 一、先看大在哪裡

```bash
npm install -D @gltf-transform/cli
npx gltf-transform inspect model.glb
```

它會列出每個 mesh、材質、貼圖和動畫。貼圖的部分整理成這樣：

| 貼圖 | 解析度 | 檔案（size） | 顯示卡（gpuSize） |
|---|---|---|---|
| 顏色 | 2048×2048 | 5.26 MB | **22.37 MB** |
| 法線 | 2048×2048 | 6.42 MB | **22.37 MB** |
| 粗糙度、金屬度 | 2048×2048 | 2.37 MB | **22.37 MB** |

貼圖共 14 MB，其餘 8.9 MB 是幾何。

注意最後一欄：GPU 不能直接用 PNG、JPG、WebP，要先完全解開，所以三張圖在顯示卡裡是 67 MB，和檔案多小沒有關係。

- **檔案大小**：影響下載多久
- **顯示卡記憶體**：影響場景能放多少東西，手機上放太多會被瀏覽器關掉

## 二、每一招的效果

| 做法 | 檔案大小 | 變小的部分 |
|---|---|---|
| 原始 | 22.9 MB | |
| 只做 `quantize` | 16.7 MB | 幾何 8.9 → 2.7 MB，載入時不用解碼器 |
| 只做 `meshopt` | 15.3 MB | 幾何 8.9 → 1.2 MB |
| 只做 `draco` | 15.1 MB | 幾何 8.9 → 1.0 MB |
| 只做 `webp` | 10.1 MB | 貼圖 14 → 1.3 MB |
| **貼圖縮到 1024 + WebP + meshopt** | **1.6 MB** | |

每次都從原始檔開始壓。這些大多是有損壓縮，壓過的檔案再壓一次只會更糊。

### meshopt 還是 Draco

兩個都是壓幾何的。用同一個模型、同樣的貼圖比較：

| | meshopt | Draco |
|---|---|---|
| 檔案 | 1.64 MB | 1.42 MB |
| 再經過 gzip | 1.30 MB | 1.28 MB |
| 瀏覽器解析時間 | 約 30～45 毫秒 | 第一次約 200 毫秒，之後 65～110 毫秒 |
| 解碼器 | 一個 JS 檔，跟著程式打包 | 要另外放 WASM 檔 |
| 動畫 | ✅ 也會壓 | ❌ 只壓幾何 |

傳輸時有開 gzip 的話，兩個差不多大，meshopt 解開又比較快，所以**一般選 meshopt**。

gzip 要自己開，因為 nginx 的 `mime.types` 沒有 `.glb`：

```nginx
location ~ \.glb$ {
    types { model/gltf-binary glb; }
    gzip on;
    gzip_types model/gltf-binary;
}
```

開了之後，回應不會有 `Content-Length`，載入進度的 `total` 會變成 0，算不出百分比。介面要能處理這種情況，例如只顯示已下載幾 MB。

## 三、optimize 的坑：零件不見了

`gltf-transform optimize` 可以一次做完所有事，但它的目標是**畫得最快**，所以預設還會做這些：

| 預設會做 | 結果 |
|---|---|
| `join` | 材質一樣的零件合併成一個 |
| `flatten` | 拿掉群組，父子階層消失 |
| `instance` | 同一個 mesh 重複 5 次以上，合成一個 instanced mesh |
| `palette` | 5 種以上的純色材質，合成一張色票貼圖 |
| `simplify` | 在容許誤差內減少三角形 |

實際測試：

| 測試模型 | 原始 | `optimize` 之後 |
|---|---|---|
| 40 個零件、4 種材質 | 40 個節點 | **4 個節點**，`getObjectByName('part12')` 找不到 |
| 10 個相同的螺絲 + 6 扇不同顏色的門 | 17 個節點、7 種材質 | **2 個節點、2 種材質**，名稱都變了 |

::: danger 只加 `--join false` 不夠
第二個模型加上 `--join false --flatten false` 之後，10 個螺絲還是被 `instance` 合併，門的材質也還是被 `palette` 換掉。要一個一個把預設的最佳化關掉，很容易漏。
:::

程式要用名稱找零件、單獨移動、單獨換色時，**不要用 `optimize`**，改成分開執行三個只做壓縮的指令：

```bash
npx gltf-transform resize  model.glb out.glb --width 1024 --height 1024
npx gltf-transform webp    out.glb   out.glb
npx gltf-transform meshopt out.glb   out.glb
```

結果一樣是 1.64 MB，40 個零件和名稱都在。

只是拿來展示的模型就放心用 `optimize`，40 次 draw call 變成 4 次是好事（為什麼重要見 [Three.js 實務](/wasm/threejs)）：

```bash
npx gltf-transform optimize model.glb out.glb \
  --compress meshopt --texture-compress webp --texture-size 1024
```

## 四、貼圖

### 先決定要多大

邊長減半，顯示卡記憶體就變成**四分之一**（2048 是 22.4 MB，1024 是 5.6 MB），是最划算的一步。

| 用途 | 大概的起點 |
|---|---|
| 會湊很近看的主角 | 2048 |
| 一般物件 | 1024 |
| 小配件、背景 | 512 或 256 |

先從小的開始，在實際裝置上看得出差別再加大。

法線貼圖（normal map）對壓縮比較敏感，表面出現奇怪的紋路時，單獨提高它的品質：

```bash
npx gltf-transform webp model.glb out.glb --slots "normalTexture" --quality 95
```

### 顯示卡記憶體不夠：KTX2

WebP 只有下載時小。KTX2 是 **GPU 看得懂的壓縮格式**，放進顯示卡之後還是壓縮的：

| 1024×1024 的貼圖 | 檔案 | 在顯示卡裡 |
|---|---|---|
| WebP | 0.18 MB | 5.6 MB |
| KTX2（ETC1S） | 0.20 MB | **1.4 MB** |
| KTX2（UASTC） | 1.29 MB | **1.4 MB** |

- **ETC1S**：檔案小、畫質較差，用在顏色貼圖
- **UASTC**：畫質接近原圖、檔案大，用在法線貼圖。測試的法線貼圖用 ETC1S 壓完，打光後看得到一塊一塊的方格，UASTC 看不出差別

貼圖很多、又要在手機或頭戴裝置上跑的場景才需要。`gltf-transform` 的 `etc1s`、`uastc` 指令要另外安裝 KTX-Software；也可以用 npm 的 `ktx2-encoder` 在 Node 裡轉。

## 五、在 Three.js 載入

```ts
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'

const loader = new GLTFLoader()
loader.setMeshoptDecoder(MeshoptDecoder)

const gltf = await loader.loadAsync('/models/out.glb', (e) => {
  if (e.total) showPercent(e.loaded / e.total)
  else showMegabytes(e.loaded / 1e6)
})
scene.add(gltf.scene)
```

忘了設解碼器時，錯誤訊息很清楚：

```
THREE.GLTFLoader: setMeshoptDecoder must be called before loading compressed files
THREE.GLTFLoader: No DRACOLoader instance provided.
```

Draco 和 KTX2 的解碼器是另外的檔案，要從 `node_modules/three/examples/jsm/libs/` 複製到網站上：

```ts
// libs/draco/gltf → public/draco
loader.setDRACOLoader(new DRACOLoader().setDecoderPath('/draco/'))

// libs/basis → public/basis
loader.setKTX2Loader(new KTX2Loader().setTranscoderPath('/basis/').detectSupport(renderer))
```

模型更新後，使用者可能還拿到快取裡的舊檔。檔名加上版本或雜湊，就能放心[快取很久](/frontend/http-caching)；新舊版混用的狀況見[更新網站後，手機把新舊版的檔案混著用](/pitfalls/stale-cache-mixed-versions)。

## 六、寫成腳本，不要手動做

原始檔留在 `assets-src/`，壓縮後的放 `public/models/`，模型更新時重跑一次：

```js
// scripts/models.mjs
import { mkdir, readdir } from 'node:fs/promises'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { meshopt, textureCompress } from '@gltf-transform/functions'
import { MeshoptEncoder } from 'meshoptimizer'
import sharp from 'sharp'

await MeshoptEncoder.ready
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder })

await mkdir('public/models', { recursive: true })
for (const file of (await readdir('assets-src')).filter((f) => f.endsWith('.glb'))) {
  const doc = await io.read(`assets-src/${file}`)
  await doc.transform(
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [1024, 1024] }),
    meshopt({ encoder: MeshoptEncoder }),
  )
  await io.write(`public/models/${file}`, doc)
}
```

```bash
npm install -D @gltf-transform/core @gltf-transform/extensions @gltf-transform/functions meshoptimizer sharp
node scripts/models.mjs
```

這樣做的結果和上面三個指令相同，Windows 也能跑。原始檔很大時不要直接進 Git，用 Git LFS 或另外存放。

## 七、匯出模型時的常見問題

| 狀況 | 原因和做法 |
|---|---|
| 大小差 100 倍 | glTF 的單位是**公尺**，用公分建模要先換算 |
| 模型躺著 | glTF 是 Y 朝上，Blender 是 Z 朝上。匯出時保留 `+Y Up` 選項 |
| 材質變灰或不見 | 只認得標準的 PBR 材質（Blender 的 Principled BSDF），自己接的節點要先烘焙成貼圖 |
| 有些面是透明的 | 法線反了，回建模軟體修正。全部改成雙面材質只是把問題蓋住，還要多畫背面 |
| 檔案意外地大 | 隱藏的物件、沒用到的動畫也一起匯出了。用 `inspect` 看清單，匯出時只選需要的 |

不確定是模型壞掉還是程式寫錯，先用 `npx gltf-transform validate model.glb` 檢查檔案。

## 參考資料

- 本篇的數字用 gltf-transform 4.5、Three.js 0.188、Chromium 159、nginx 1.24 實際測量。模型不同，效果也會不同；選項的預設值來自 `gltf-transform optimize --help`
- [Three.js 實務](/wasm/threejs)
- [HTTP 快取](/frontend/http-caching)
- [Rust + WASM 3D 場景檢視器的設計原理](/wasm/rust-wasm-3d-viewer)（自訂二進位格式的做法）

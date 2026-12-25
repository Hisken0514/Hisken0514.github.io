---
title: Three.js 實務：光、效能、記憶體、點選
date: 2026-12-25
order: 7
tags: [three.js, 3d, webgl, lighting, raycaster, bvh, instancedmesh, dispose, orbitcontrols, tone-mapping, performance]
summary: 能畫出方塊之後，實際專案會卡在四件事：畫面黑（沒有環境光）、手機很燙（一直重畫、解析度太高）、用久了當掉（沒有 dispose）、點選很慢（沒有加速結構）。這篇各給一個可以直接用的寫法。
decideTitle: 決策速查：遇到這個狀況怎麼辦？
decide:
  - { q: "金屬、玻璃是黑的", a: "scene.environment 加環境貼圖" }
  - { q: "畫面靜止，手機還是很燙", a: "有變化才 render，pixelRatio 上限 2" }
  - { q: "換了幾次模型之後變慢、當掉", a: "scene.remove 不夠，要 dispose" }
  - { q: "同一個東西要畫幾千個", a: "InstancedMesh" }
  - { q: "點選、碰撞很慢", a: "three-mesh-bvh" }
---

# Three.js 實務：光、效能、記憶體、點選

場景、相機、矩陣的原理見 [3D 數學](/wasm/3d-math)和 [WebGL 基礎](/wasm/webgl-basics)。這篇用 Three.js 0.188，結果都在 Chromium 實際測過。

## 一、一個可以拿去用的檢視器

```bash
npm install three
npm install -D @types/three
```

```ts
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'

export function createViewer(container: HTMLElement) {
  const renderer = new THREE.WebGLRenderer({ antialias: true })
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2))      // 手機常是 3，要畫的像素是 9 倍
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  container.append(renderer.domElement)

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100)
  camera.position.set(2, 1.5, 3)

  // 環境光：沒有它，金屬會是黑的
  const pmrem = new THREE.PMREMGenerator(renderer)
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
  pmrem.dispose()

  // 有變化才畫，不要每秒 60 次空轉
  let queued = false
  const requestRender = () => {
    if (queued) return
    queued = true
    requestAnimationFrame(() => {
      queued = false
      controls.update()
      renderer.render(scene, camera)
    })
  }

  const controls = new OrbitControls(camera, renderer.domElement)
  controls.enableDamping = true
  controls.addEventListener('change', requestRender)

  // 看容器的大小，不是看視窗
  const ro = new ResizeObserver(() => {
    const { clientWidth: w, clientHeight: h } = container
    if (w === 0 || h === 0) return
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    renderer.setSize(w, h)
    requestRender()
  })
  ro.observe(container)

  return {
    scene, camera, renderer, requestRender,
    dispose() {
      ro.disconnect()
      controls.dispose()
      disposeObject(scene)
      scene.environment?.dispose()
      renderer.dispose()
      renderer.domElement.remove()
    },
  }
}
```

放著不動 1.5 秒，只畫了 **2 次**；轉動視角時才會連續畫。有持續播放的動畫時才改用 `renderer.setAnimationLoop`（VR 一定要用它，見 [WebXR 基礎](/xr/webxr-basics)）。

在 React 裡用，把 `createViewer` 放進 `useEffect`、清除時呼叫 `dispose()`；整個專案都是 3D 的話，可以改用 React Three Fiber。

## 二、畫面是黑的：光

`MeshStandardMaterial` 是照真實物理算的，**沒有光就是全黑**。同一顆橘色的球，畫面中間的顏色（0～255）：

| 燈光 | 顏色 |
|---|---|
| 沒有任何燈 | `0, 0, 0` |
| 平行光，強度 1 | `151, 79, 11` |
| 平行光，強度 3 | `247, 133, 26` |
| 點光源，強度 1，距離 3 | `52, 23, 1` |
| 點光源，強度 30，距離 3 | `255, 140, 28` |

點光源會隨距離變暗（兩倍遠、四分之一亮），所以強度要給很大的數字。照舊教學寫 `new PointLight(0xffffff, 1)`，現在看起來幾乎是黑的。

金屬更特別，它自己沒有顏色，只會**反射周圍的東西**：

| 金屬球（偏離亮點的位置） | 顏色 |
|---|---|
| 只有平行光 | `15, 4, 0` |
| 加上環境貼圖 | `244, 130, 5` |

所以上面的範例只放環境貼圖、一盞燈都沒有，畫面也是正常的。需要陰影時再加一盞平行光。

### 選材質

| 材質 | 需要光嗎 | 用在 |
|---|---|---|
| `MeshBasicMaterial` | ❌ | 標示、線框、貼了影片的平面 |
| `MeshStandardMaterial` | ✅ | 大部分的東西，看起來寫實 |
| `MeshPhysicalMaterial` | ✅ | 玻璃、車漆。比較吃效能，少用 |

自己載入的顏色貼圖要標明色彩空間，不然會偏白：

```ts
const map = new THREE.TextureLoader().load('wood.jpg')
map.colorSpace = THREE.SRGBColorSpace       // 只有「顏色」的貼圖要設，法線、粗糙度不要設
```

用 `GLTFLoader` 載入的模型會自動設好。

## 三、remove 不會釋放記憶體

`scene.remove(mesh)` 只是不畫它，模型和貼圖還在顯示卡裡。加 50 個物件再拿掉，看 `renderer.info.memory`：

```
加 50 個        { geometries: 53, textures: 53 }
remove 之後     { geometries: 53, textures: 53 }     ← 一個都沒少
dispose 之後    { geometries: 3,  textures: 3 }
```

```ts
/** 把物件底下用到的 GPU 資源全部還回去 */
export function disposeObject(root: THREE.Object3D) {
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return
    o.geometry.dispose()
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      for (const v of Object.values(m)) if (v instanceof THREE.Texture) v.dispose()
      m.dispose()
    }
  })
}

scene.remove(model)
disposeObject(model)
```

貼圖或材質有**好幾個物件共用**時，不要用這個函式，等最後一個不用了再 `dispose`。

::: tip 怎麼發現有沒有漏
切換模型十次，每次印出 `renderer.info.memory`。數字一直往上就是漏了。iPhone 的記憶體上限很低，漏幾次整個頁面就會重新載入。
:::

## 四、畫很多東西

畫一個物件就要叫 GPU 一次（draw call），慢的是「叫」這件事。5,000 個小方塊：

| 做法 | draw call | CPU 花的時間 |
|---|---|---|
| 5,000 個 `Mesh` | 5,000 | 8.2 ms |
| `BatchedMesh`（可以是不同形狀） | 1 | 1.5 ms |
| `InstancedMesh`（同一個形狀） | 1 | **0.02 ms** |

60 fps 一幀只有 16.7 毫秒，光是叫 GPU 就用掉一半。

```ts
const boxes = new THREE.InstancedMesh(geometry, material, 5000)
const dummy = new THREE.Object3D()
for (let i = 0; i < 5000; i++) {
  dummy.position.set(x[i], y[i], z[i])
  dummy.updateMatrix()
  boxes.setMatrixAt(i, dummy.matrix)
}
scene.add(boxes)
// 之後有改位置：boxes.instanceMatrix.needsUpdate = true
// 射線打到時，hit.instanceId 是第幾個
```

看目前的數字：`renderer.info.render.calls`。一般網頁控制在 100～200 以內，手機和 VR 更少。

## 五、點選：射線

```ts
/** 點到哪一個物件；拖曳不算點 */
export function onPick(viewer, fn: (hit: THREE.Intersection | undefined) => void) {
  const el = viewer.renderer.domElement
  const ray = new THREE.Raycaster()
  let start = { x: 0, y: 0 }
  el.addEventListener('pointerdown', (e) => { start = { x: e.clientX, y: e.clientY } })
  el.addEventListener('pointerup', (e) => {
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 5) return   // 移動超過 5px 是在轉視角
    const r = el.getBoundingClientRect()
    const ndc = new THREE.Vector2(
      ((e.clientX - r.left) / r.width) * 2 - 1,
      -((e.clientY - r.top) / r.height) * 2 + 1,
    )
    ray.setFromCamera(ndc, viewer.camera)
    fn(ray.intersectObjects(viewer.scene.children, true)[0])
  })
}
```

座標要用 **canvas 自己的位置和大小**換算。用 `window.innerWidth` 算的話，canvas 沒有占滿整個畫面就會點歪。

預設是一個三角形一個三角形檢查，模型大就很慢。先建立一次加速結構（BVH）：

```bash
npm install three-mesh-bvh
```

```ts
import { acceleratedRaycast, computeBoundsTree } from 'three-mesh-bvh'

THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree
THREE.Mesh.prototype.raycast = acceleratedRaycast

geometry.computeBoundsTree()          // 載入模型後做一次
raycaster.firstHitOnly = true         // 只要最近的那一個
```

| 模型 | 一般 | 有 BVH | 建立一次要 |
|---|---|---|---|
| 1.3 萬個三角形 | 1.86 ms | 0.005 ms | 14 ms |
| 20 萬個三角形 | **14 ms** | **0.003 ms** | 68 ms |

只是點一下的話，14 毫秒還能接受。滑鼠移動時一直檢查、[VR 手把的光線](/xr/webxr-basics)每一幀都要算，就一定要用。

## 六、WebGPURenderer 要不要用

Three.js 另外提供 `three/webgpu`，用 WebGPU 畫，不支援時自動退回 WebGL2。

| | `WebGLRenderer` | `WebGPURenderer` |
|---|---|---|
| 自己寫的 GLSL shader | ✅ | ❌ 要改用 TSL 重寫 |
| 大量粒子、GPU 上做計算 | 很難 | ✅ |
| 網路上的教學、套件 | 最多 | 還在增加 |

一般的模型展示用 `WebGLRenderer` 就好。

## 七、檢查清單

- [ ] 畫面靜止時，GPU 使用率會降下來嗎？
- [ ] `setPixelRatio` 有沒有設上限？
- [ ] 換模型、離開頁面時有 `dispose` 嗎？
- [ ] 模型有[壓縮過](/wasm/gltf-assets)嗎？
- [ ] 用 iPhone 開著五分鐘，頁面會不會自己重新載入？
- [ ] 舊教學的 `THREE.Clock` 已經標示棄用，新程式改用 `THREE.Timer`

## 參考資料

- 本篇用 Three.js 0.188、three-mesh-bvh 0.10 測試；繪圖由軟體模擬的 GPU 執行，所以只列 CPU 端的時間
- [WebGL 基礎](/wasm/webgl-basics)（黑畫面怎麼查、手機上畫面突然不見）
- [3D 數學](/wasm/3d-math)
- [Rust + WASM 3D 場景檢視器的設計原理](/wasm/rust-wasm-3d-viewer)（點選、陰影自己實作的版本）
- [拖曳過一次之後，點擊就沒反應](/pitfalls/click-dead-after-drag)

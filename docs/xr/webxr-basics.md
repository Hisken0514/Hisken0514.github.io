---
title: WebXR 基礎：第一個可以伸手抓東西的 VR 網頁
order: 2
date: 2026-12-25
tags: [webxr, vr, ar, quest, three.js, reference-space, 手把, gamepad, 移動, 模擬器]
summary: WebXR 每一幀告訴你頭和手在哪裡，你負責把左眼、右眼各畫一次。先用 three.js 做出能動的版本，再了解底下的 API。沒有頭盔也能用模擬器開發大部分的功能。
decideTitle: 決策速查：該用哪一個？
decide:
  - { q: "完全沉浸的 VR", a: "immersive-vr" }
  - { q: "看得到現實環境", a: "immersive-ar，背景清成透明" }
  - { q: "站著、會走動的體驗", a: "local-floor" }
  - { q: "把東西畫在手上、抓東西", a: "gripSpace" }
  - { q: "指向遠處的東西", a: "targetRaySpace" }
  - { q: "沒有頭盔", a: "IWER 模擬器" }
---

# WebXR 基礎：第一個可以伸手抓東西的 VR 網頁

> Quest 上實際踩過的問題見 [Quest 瀏覽器的 WebXR 地雷](/pitfalls/webxr-quest-browser)。矩陣和四元數見 [3D 數學](/wasm/3d-math)。範例用模擬的 Quest 3 測試過。

## 一、支援的裝置

| 瀏覽器 | VR | 手部追蹤 |
|---|---|---|
| Meta Quest 瀏覽器 | ✅ | ✅ |
| Chrome（電腦接頭盔、Android） | ✅ | ✅（131 起） |
| Firefox | ❌ | ❌ |
| iPhone、iPad、Mac 的 Safari | ❌ | ❌ |

（依照 MDN 的相容性資料；Apple Vision Pro 的 Safari 另外有支援。）

還有兩個必要條件：

- 一定要 **HTTPS**，或 `localhost`。用 `http://192.168.x.x` 開，`navigator.xr` 會是 `undefined`
- 進入 VR 一定要由**使用者點擊**觸發，不能網頁一打開就進去

## 二、用 three.js，30 行就能動

```js
import * as THREE from 'three'
import { VRButton } from 'three/addons/webxr/VRButton.js'

const renderer = new THREE.WebGLRenderer({ antialias: true })
renderer.setSize(innerWidth, innerHeight)
renderer.xr.enabled = true
document.body.append(renderer.domElement, VRButton.createButton(renderer))

const scene = new THREE.Scene()
scene.background = new THREE.Color(0x1a1f29)
scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 3))
const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.05, 50)
camera.position.set(0, 1.6, 0)

const box = new THREE.Mesh(
  new THREE.BoxGeometry(0.1, 0.1, 0.1),          // 單位是公尺，10 公分
  new THREE.MeshStandardMaterial({ color: 0xe0533a }),
)
box.position.set(0, 1.2, -0.6)
scene.add(box)

for (const i of [0, 1]) {                        // 兩隻手
  const grip = renderer.xr.getControllerGrip(i)
  const hand = renderer.xr.getController(i)
  hand.addEventListener('selectstart', () => {
    // 手離方塊 15 公分以內，就黏到手上
    if (grip.position.distanceTo(box.position) < 0.15) grip.attach(box)
  })
  hand.addEventListener('selectend', () => scene.attach(box))
  scene.add(grip, hand)
}

renderer.setAnimationLoop(() => renderer.render(scene, camera))
```

重點是最後一行：**不能用 `requestAnimationFrame`**，要用 `setAnimationLoop`。頭盔的更新率（72～120 Hz）和電腦螢幕不同，進入 VR 之後 `window` 的那個會停掉。

大部分的專案停在這一層就好。下面是 three.js 幫你做的事，出問題時才看得懂。

## 三、底下的 API

### 進入 VR

```js
async function enter() {
  const session = await navigator.xr.requestSession('immersive-vr', {
    requiredFeatures: ['local-floor'],           // 沒有就不能玩
    optionalFeatures: ['hand-tracking'],         // 沒有也沒關係
  })
  await gl.makeXRCompatible()
  session.updateRenderState({ baseLayer: new XRWebGLLayer(session, gl) })
  refSpace = await session.requestReferenceSpace('local-floor')

  session.addEventListener('selectstart', grab)
  session.addEventListener('end', () => { /* 回到一般網頁的畫面 */ })
  session.requestAnimationFrame(onFrame)
}
```

用到的功能要**在一開始就宣告**，之後不能再加。

### 每一幀：左眼右眼各畫一次

```js
function onFrame(time, frame) {
  const session = frame.session
  session.requestAnimationFrame(onFrame)         // 用 session 的

  const viewer = frame.getViewerPose(refSpace)
  if (!viewer) return                            // 追蹤暫時中斷

  const layer = session.renderState.baseLayer
  gl.bindFramebuffer(gl.FRAMEBUFFER, layer.framebuffer)
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)

  for (const view of viewer.views) {
    const vp = layer.getViewport(view)
    gl.viewport(vp.x, vp.y, vp.width, vp.height)
    drawScene(view.projectionMatrix, view.transform.inverse.matrix)
  }
}
```

投影矩陣和眼睛的位置都由頭盔提供，**不要自己算**。每副頭盔的瞳距和視角都不一樣。

`frame` 和裡面拿到的姿勢**只在這一幀有效**，要留著用就把數字複製出來。

### 參考空間：原點在哪裡

| | 原點 | 適合 |
|---|---|---|
| `local-floor` | 進入時的位置，y = 地板 | **大部分的 VR** |
| `local` | 進入時頭的位置 | 坐著看的內容 |
| `bounded-floor` | 遊玩區域的中心 | 需要知道邊界 |
| `viewer` | 跟著頭 | 固定在眼前的提示 |

## 四、手把

每隻手有兩個不同的位置，常常被搞混：

| | 在哪裡 | 用在 |
|---|---|---|
| `gripSpace` | 手掌握住的地方 | 畫手把模型、拿東西 |
| `targetRaySpace` | 從手把前端射出去的線 | 指向選單、遠處的物件 |

```js
function grab({ inputSource, frame }) {
  const pose = inputSource.gripSpace
    && frame.getPose(inputSource.gripSpace, refSpace)
  if (!pose) return
  const p = pose.transform.position
  // 和物件的距離小於 0.15 公尺才抓得到
}
```

`selectstart`（扳機）和 `squeezestart`（側鍵）是事件，搖桿和其他按鈕要每一幀自己讀：

| Quest 手把 | 位置 |
|---|---|
| 扳機 | `buttons[0]` |
| 側鍵（握把） | `buttons[1]` |
| 按下搖桿 | `buttons[3]` |
| X／A | `buttons[4]` |
| Y／B | `buttons[5]` |
| 搖桿左右、前後 | `axes[2]`、`axes[3]`（往前推是 **−1**） |

::: warning 搖桿不是 axes[0]
`axes[0]`、`axes[1]` 保留給觸控板，在 Quest 上永遠是 0。照一般遊戲手把的寫法會完全沒反應。
:::

## 五、用搖桿移動

不是移動相機，而是**移動參考空間**：

```js
function locomotion(session, viewer, dt) {
  for (const src of session.inputSources) {
    const x = src.gamepad?.axes[2] ?? 0, y = src.gamepad?.axes[3] ?? 0
    if (src.handedness !== 'left' || Math.hypot(x, y) < 0.15) continue

    // 只取頭的水平朝向，低頭時才不會往地板走
    const q = viewer.transform.orientation
    const yaw = Math.atan2(2 * (q.w * q.y + q.x * q.z),
                           1 - 2 * (q.y * q.y + q.x * q.x))
    const step = 1.5 * dt                        // 每秒 1.5 公尺
    const dx = (x * Math.cos(yaw) + y * Math.sin(yaw)) * step
    const dz = (y * Math.cos(yaw) - x * Math.sin(yaw)) * step
    refSpace = refSpace.getOffsetReferenceSpace(
      new XRRigidTransform({ x: -dx, y: 0, z: -dz }))   // 注意負號
  }
}
```

負號是因為移動的是「世界的原點」：人往前走，等於世界往後退。少了它會變成**推前面卻往後走**。

### 怎麼讓人不暈

| 做法 | 為什麼 |
|---|---|
| 維持 72 fps 以上，一幀都不要掉 | 頭轉了畫面沒跟上，最容易暈 |
| 不要自己轉動或搖晃使用者的視角 | 眼睛看到動，身體沒感覺 |
| 轉彎一次轉 30° 或 45°，不要慢慢轉 | 同上 |
| 提供瞬間移動 | 對容易暈的人比搖桿好很多 |
| 移動時把畫面邊緣變暗 | 減少周圍景物流動的感覺 |

## 六、效能

一幀只有 **11～14 毫秒**，而且要畫兩次。

- `framebufferScaleFactor` 調低一點，比減少三角形有效
- 繪製指令合併，見 [WebGL 基礎：效能](/wasm/webgl-basics)
- 不要在每一幀 `new` 物件，垃圾回收會造成掉幀
- 陰影和後製特效先全部關掉，再一個一個加回來量

## 七、沒有頭盔怎麼開發

**IWER**（Immersive Web Emulation Runtime）是 Meta 做的模擬器，裝成套件或 Chrome 擴充功能（Immersive Web Emulator）都可以，用滑鼠控制頭和手：

```js
import { XRDevice, metaQuest3 } from 'iwer'

if (import.meta.env.DEV) {
  const device = new XRDevice(metaQuest3)
  device.installRuntime({ forceInstall: true })
  // 自動測試也能用：直接設定手的位置、按下扳機
  device.controllers.right.position.set(0.02, 1.2, -0.55)
  device.controllers.right.updateButtonValue('trigger', 1)
}
```

電腦版 Chrome 本來就有 `navigator.xr`，沒加 `forceInstall` 會跳過安裝，然後顯示「不支援 VR」。

邏輯和操作可以在模擬器裡做完，但**大小、距離、舒適度、效能一定要戴上頭盔試**。螢幕上看起來剛好的文字，在 VR 裡常常太小。

### 連到真的頭盔除錯

1. Quest 開啟開發者模式，用 USB 接電腦
2. 執行 `adb reverse tcp:5173 tcp:5173`，頭盔的 `localhost:5173` 就會連到電腦，不需要 HTTPS 憑證
3. 電腦的 Chrome 打開 `chrome://inspect`，就能看到頭盔裡的 Console

## 參考資料

- 範例用 iwer 2.10、three.js 0.188、Chromium 159 測試；瀏覽器支援：MDN browser-compat-data 8.1.14
- [Quest 瀏覽器的 WebXR 地雷](/pitfalls/webxr-quest-browser)
- [Three.js 實務](/wasm/threejs)（材質變黑、draw call、釋放記憶體）
- [VR 網頁串流開發筆記](/xr/vr-web-streaming)

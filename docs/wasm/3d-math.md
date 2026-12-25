---
title: 3D 數學：向量、矩陣、四元數各用在哪
order: 4
date: 2026-12-25
tags: [3d, 向量, 內積, 外積, 矩陣, 四元數, quaternion, slerp, 座標系, unity, three.js, webxr]
summary: 內積回答「是不是面對著」，外積回答「在左邊還是右邊」，四元數負責旋轉，矩陣把位移、旋轉、縮放合成一次交給 GPU。順序很重要：a × b 是先做 b，再做 a。
decideTitle: 決策速查：要算這個，用什麼？
decide:
  - { q: "目標在不在前方、視野內", a: "內積 dot" }
  - { q: "在左邊還是右邊、平面的法線", a: "外積 cross" }
  - { q: "存旋轉、慢慢轉過去", a: "四元數，slerp" }
  - { q: "位置＋旋轉＋縮放，交給 GPU", a: "矩陣 T × R × S" }
  - { q: "每一幀平滑跟上", a: "1 − exp(−k × dt)，不要用固定比例" }
  - { q: "Unity 和 WebXR 互轉", a: "位置翻 z；四元數翻 x、y" }
---

# 3D 數學：向量、矩陣、四元數各用在哪

> 下面的 TypeScript 和 three.js 比對過，2000 組隨機資料結果都一樣。實際怎麼用在專案裡，見 [3D 場景檢視器的設計原理](/wasm/rust-wasm-3d-viewer)。

## 一、向量：方向和距離

兩個點相減，得到「從 B 指向 A」的向量。長度是距離，除以長度之後只剩方向：

```ts
type Vec3 = [number, number, number]

const add = (a: Vec3, b: Vec3): Vec3 =>
  [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const sub = (a: Vec3, b: Vec3): Vec3 =>
  [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const scale = (a: Vec3, s: number): Vec3 =>
  [a[0] * s, a[1] * s, a[2] * s]
const length = (a: Vec3) => Math.hypot(...a)

const normalize = (a: Vec3): Vec3 => {
  const l = length(a)
  return l > 1e-8 ? scale(a, 1 / l) : [0, 0, 0]   // 長度 0 時不要除
}

const to = sub(enemy, me)     // 我 → 敵人
length(to)                    // 距離
normalize(to)                 // 方向
```

最後那個檢查很重要。兩個點重疊時長度是 0，除下去會得到 `NaN`，然後**一路傳染**，整個物件從畫面上消失。

## 二、內積：面對面還是背對背

```ts
const dot = (a: Vec3, b: Vec3) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2]
```

兩個長度是 1 的方向，內積就是夾角的 cos：

| 結果 | 意思 |
|---|---|
| 1 | 同方向 |
| 0 | 垂直 |
| −1 | 相反 |

```ts
// 敵人在我前方 60° 以內嗎？
dot(normalize(to), forward) > Math.cos(60 * Math.PI / 180)
```

比較 cos 就好，不用真的算出角度。其他常見的用途：

| 要算什麼 | 式子 |
|---|---|
| 這個面有多亮 | `max(0, dot(法線, 往光源的方向))` |
| 某個方向上走了多遠 | `dot(位移, 方向)` |
| 撞牆後沿著牆滑 | `v - n * dot(v, n)`，把朝牆的分量拿掉 |
| 反彈 | `v - n * 2 * dot(v, n)` |

## 三、外積：左邊還是右邊

```ts
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
```

得到一個**同時垂直於兩者**的向量。

```ts
// 三角形的法線：兩條邊的外積
const n = normalize(cross(sub(b, a), sub(c, a)))

// 目標在左邊還是右邊？看 y（右手座標、y 向上）
cross(forward, to)[1]     // 負的：在右邊；正的：在左邊
```

順序相反，結果就相反。法線朝內、面看不見時，通常是三個頂點的順序反了。

## 四、旋轉為什麼用四元數

用三個角度（歐拉角）最直覺，但有兩個問題：

- **萬向鎖**：往上看到正上方 90° 時，「水平轉 30°」和「歪頭 −30°」變成同一件事，少了一個方向可以轉
- **沒辦法平順地從一個角度轉到另一個**：三個角度各自變化，路線會很奇怪

四元數用四個數字存「繞哪個軸、轉多少」。不用懂裡面的數字，會用這五個操作就夠：

```ts
type Quat = [number, number, number, number]    // x, y, z, w

// 1. 建立：繞某個軸轉
function fromAxisAngle(axis: Vec3, rad: number): Quat {
  const s = Math.sin(rad / 2)
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(rad / 2)]
}

// 2. 合成：先轉 b，再轉 a
const mul = (a: Quat, b: Quat): Quat => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
]

// 3. 反過來轉
const conj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]]

// 4. 旋轉一個向量
function rotate(q: Quat, v: Vec3): Vec3 {
  const u: Vec3 = [q[0], q[1], q[2]]
  const t = scale(cross(u, v), 2)
  return add(add(v, scale(t, q[3])), cross(u, t))
}
```

第五個是 `slerp`，在兩個旋轉之間平順地轉過去：

```ts
function slerp(a: Quat, b: Quat, t: number): Quat {
  let d = a[0]*b[0] + a[1]*b[1] + a[2]*b[2] + a[3]*b[3]
  const s = d < 0 ? -1 : 1                    // 走近的那一邊
  d *= s
  const th = Math.acos(Math.min(1, d))
  const k = Math.sin(th)
  const wa = k < 1e-4 ? 1 - t : Math.sin((1 - t) * th) / k
  const wb = (k < 1e-4 ? t : Math.sin(t * th) / k) * s
  const q = a.map((x, i) => x * wa + b[i]! * wb) as Quat
  const l = Math.hypot(...q)
  return q.map((x) => x / l) as Quat
}
```

`q` 和 `-q` 是同一個旋轉。沒有 `d < 0` 那一行，有時候會**繞遠路轉一大圈**。

::: tip 一直相乘會慢慢走樣
四元數的長度必須是 1。每一幀都乘一次，小數誤差會累積，模型就會慢慢變形或縮放。每隔一段時間除以長度，拉回 1。
:::

### 只要水平朝向

VR 裡常常要「依照頭的方向往前走」，但低頭時不能往地板走。只取水平的部分：

```ts
function yawOf(q: Quat) {
  const f = rotate(q, [0, 0, -1])     // 頭朝向哪裡（-Z 是前方）
  return Math.atan2(-f[0], -f[2])
}
const headingOnly = fromAxisAngle([0, 1, 0], yawOf(headQuat))
```

## 五、矩陣：把全部合成一次

一個 4×4 矩陣可以同時存位移、旋轉、縮放。GPU 對每個頂點只要乘一次。

```
螢幕上的位置 = 投影 × 視圖 × 模型 × 頂點
```

由右往左讀：模型放進世界 → 換成相機的角度 → 加上近大遠小。每個矩陣的內容見 [設計原理：矩陣](/wasm/rust-wasm-3d-viewer)。

### 順序不能換

```ts
// 點 (1, 0, 0)，移動 x + 5、繞 y 軸轉 90°
T × R   // (5, 0, -1)  先在原地轉，再移過去 ✅
R × T   // (0, 0, -6)  先移過去，再繞著世界中心轉
```

「物件沒有自轉，而是繞著遠方轉」就是順序反了。記法是 **T × R × S**：先縮放、再旋轉、最後位移。

父子關係也是用乘的：`手的世界矩陣 = 身體的世界矩陣 × 手的本地矩陣`。

### 記憶體裡的順序

WebGL、three.js 是**一欄一欄存**（column-major），位移在第 12、13、14 個：

```
[1,0,0,0,  0,1,0,0,  0,0,1,0,  5,6,7,1]
                                ↑ 位移
```

數學課本和 DirectX 習慣橫著寫。從別的地方拿到矩陣、畫面整個亂掉時，先試試轉置。

## 六、座標系：Unity 和 WebXR 不一樣

| | 右 | 上 | 前方 | 哪一手 |
|---|---|---|---|---|
| WebXR、three.js、WebGL | +X | +Y | **−Z** | 右手 |
| Unity | +X | +Y | **+Z** | 左手 |
| Unreal | +Y | +Z | +X | 左手 |

Blender 是 Z 朝上，匯出成 glTF 時會自動轉成 Y 朝上。

Unity 和 WebXR 只差 z 的方向，所以：

```ts
const flipPos  = ([x, y, z]: Vec3): Vec3 => [x, y, -z]
const flipQuat = ([x, y, z, w]: Quat): Quat => [-x, -y, z, w]
```

兩個方向都用同一個式子。在**資料進出的地方轉換一次**，裡面全部用同一套。到處加負號，最後一定會漏掉一個。

三角形的頂點順序也會反過來，網格要一起處理，不然會看到內側。

## 七、每一幀平滑跟上

讓相機慢慢追上目標，常見的寫法有個隱藏的問題：

```ts
x += (target - x) * 0.1                       // ❌ 和幀率有關
x += (target - x) * (1 - Math.exp(-6 * dt))   // ✅
```

一秒後走完多少：

| | 30 fps | 72 fps | 120 fps |
|---|---|---|---|
| 固定比例 0.1 | 0.958 | 0.999 | 1.000 |
| 用 `exp` | 0.998 | 0.998 | 0.998 |

第一種在 120 Hz 的頭盔上會比在 72 Hz 上「緊」很多，同一個設定每台裝置手感都不同。

## 八、精度

GPU 用 32 位元浮點數，**離原點越遠越不準**：

| 座標大約是 | 最小的間隔 |
|---|---|
| 1 m | 0.0001 mm |
| 1 km | 0.06 mm |
| 10 km | 1 mm |
| 1000 km | 6 cm |

所以大地圖走到遠處，模型會開始抖。做法是把世界移到玩家附近，而不是讓玩家走遠。

**兩個面閃爍**（z-fighting）也是精度問題。深度的精度大多用在很近的地方：近平面 0.1 m、遠平面 100 m 時，5 m 遠的東西深度就已經是 0.96 了。把 `near` 調大，比把 `far` 調小有效得多。

## 參考資料

- 用 three.js 0.188 驗證
- [Rust + WASM 3D 場景檢視器的設計原理](/wasm/rust-wasm-3d-viewer)
- [VR 網頁串流開發筆記](/xr/vr-web-streaming)

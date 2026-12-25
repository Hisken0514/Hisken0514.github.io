---
title: WebGL 基礎：從空白畫布到會轉的方塊
order: 5
date: 2026-12-25
tags: [webgl, webgl2, webgpu, three.js, shader, glsl, vao, 3d, draw-call, instancing, 黑畫面]
summary: WebGL 是一台要自己設定好的機器：把頂點放進 buffer、寫兩個小程式（shader）決定位置和顏色，再下令畫。畫面全黑時先看 shader 有沒有編譯錯誤，它預設不會告訴你。
decideTitle: 決策速查：要用哪一層？
decide:
  - { q: "做產品、要載入模型和材質", a: "three.js" }
  - { q: "只畫一種東西、想要檔案小、想搞懂原理", a: "WebGL2" }
  - { q: "要在 GPU 上做大量計算", a: "WebGPU" }
  - { q: "同一個模型要畫幾千個", a: "Instancing，一次畫完" }
  - { q: "畫面全黑", a: "先印 getShaderInfoLog，再看清單" }
---

# WebGL 基礎：從空白畫布到會轉的方塊

> 矩陣和向量見 [3D 數學](/wasm/3d-math)。做成完整專案的樣子見 [3D 場景檢視器的設計原理](/wasm/rust-wasm-3d-viewer)。

## 一、GPU 做了哪些事

```mermaid
%%{init: {"htmlLabels": false, "flowchart": {"wrappingWidth": 400}}}%%
flowchart LR
  A["頂點資料"] --> B["頂點 shader"]
  B --> C["拆成像素"]
  C --> D["片段 shader"]
  D --> E["深度測試"]
```

| 步驟 | 誰做的 | 做什麼 |
|---|---|---|
| 頂點 shader | **你寫的** | 每個頂點跑一次，算出它在螢幕上的位置 |
| 拆成像素 | GPU | 三角形蓋到哪些像素，頂點之間的值自動內插 |
| 片段 shader | **你寫的** | 每個像素跑一次，算出顏色 |
| 深度測試 | GPU | 被擋住的不要畫 |

GPU 快是因為幾千個像素**同時**算，每個像素不知道隔壁的結果。

## 二、選哪一層

| | WebGL2 | WebGPU | three.js |
|---|---|---|---|
| 是什麼 | 比較低階的繪圖 API | 新一代，還能做計算 | 包在上面的 3D 函式庫 |
| 畫一個方塊 | 約 100 行 | 約 100 行 | 約 15 行 |
| 支援 | 所有瀏覽器，2021 年起包含 Safari | Chrome、Safari 26、Firefox（部分系統） | 看底下用哪一個 |
| 適合 | 小而專用的檢視器、學原理 | 大量計算、AI、複雜場景 | **大部分的專案** |

## 三、完整的例子

這段可以直接執行，會畫出一個有光影、一直旋轉的方塊。

### 兩個 shader

```js
const canvas = document.querySelector('canvas')
const gl = canvas.getContext('webgl2', { antialias: true })
if (!gl) throw new Error('這個瀏覽器不支援 WebGL2')

const vs = `#version 300 es
in vec3 aPos;
in vec3 aNormal;
uniform mat4 uViewProj;
uniform mat4 uModel;
out vec3 vNormal;
void main() {
  gl_Position = uViewProj * uModel * vec4(aPos, 1.0);
  vNormal = mat3(uModel) * aNormal;
}`

const fs = `#version 300 es
precision highp float;
in vec3 vNormal;
uniform vec3 uColor;
out vec4 outColor;
void main() {
  vec3 light = normalize(vec3(0.5, 1.0, 0.8));
  float diffuse = max(dot(normalize(vNormal), light), 0.0);
  outColor = vec4(uColor * (0.25 + 0.75 * diffuse), 1.0);
}`
```

| 關鍵字 | 是什麼 | 多久變一次 |
|---|---|---|
| `in`（頂點 shader） | 每個頂點自己的資料：位置、法線 | 每個頂點 |
| `uniform` | 整次繪製共用：矩陣、顏色 | 每次繪製 |
| `out` → `in` | 頂點傳給像素，中間自動內插 | — |

### 編譯，一定要檢查錯誤

```js
function compile(type, src) {
  const s = gl.createShader(type)
  gl.shaderSource(s, src)
  gl.compileShader(s)
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(s))     // 一定要印出來
  }
  return s
}

const program = gl.createProgram()
gl.attachShader(program, compile(gl.VERTEX_SHADER, vs))
gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fs))
gl.linkProgram(program)
if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
  throw new Error(gl.getProgramInfoLog(program))
}
```

### 把頂點放進 GPU

```js
// 6 個面，每面 4 個頂點；每個頂點是 位置 xyz + 法線 xyz
const data = [], index = []
for (const [n, u, v] of [
  [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
  [[1, 0, 0], [0, 0, -1], [0, 1, 0]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
  [[0, 1, 0], [1, 0, 0], [0, 0, -1]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
]) {
  const base = data.length / 6
  for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    data.push(...n.map((x, i) => (x + a * u[i] + b * v[i]) / 2), ...n)
  }
  index.push(base, base + 1, base + 2, base, base + 2, base + 3)
}

const vao = gl.createVertexArray()        // 記住下面這些設定
gl.bindVertexArray(vao)
gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW)
gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer())
gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(index), gl.STATIC_DRAW)

const stride = 6 * 4                      // 6 個 float，每個 4 bytes
for (const [name, offset] of [['aPos', 0], ['aNormal', 12]]) {
  const loc = gl.getAttribLocation(program, name)
  gl.enableVertexAttribArray(loc)
  gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, stride, offset)
}
```

為什麼方塊要 24 個頂點，不是 8 個？同一個角落在三個面上的**法線不同**，不能共用。

### 每一幀

```js
const loc = (name) => gl.getUniformLocation(program, name)
const uViewProj = loc('uViewProj'), uModel = loc('uModel'), uColor = loc('uColor')
gl.enable(gl.DEPTH_TEST)                  // 近的蓋住遠的
gl.enable(gl.CULL_FACE)                   // 背面不畫

function resize() {
  const dpr = Math.min(devicePixelRatio, 2)
  const w = Math.round(canvas.clientWidth * dpr)
  const h = Math.round(canvas.clientHeight * dpr)
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w
    canvas.height = h
  }
  gl.viewport(0, 0, w, h)
}

/** 透視投影 × 把世界往後推 dist（一欄一欄存） */
function viewProj(aspect, dist) {
  const f = 1 / Math.tan(Math.PI / 6), n = 0.1, r = 100
  const a = (r + n) / (n - r), b = (2 * r * n) / (n - r)
  return [
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, a, -1,
    0, 0, -dist * a + b, dist,
  ]
}

function frame(ms) {
  resize()
  gl.clearColor(0.1, 0.11, 0.13, 1)
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)   // 兩個都要清
  gl.useProgram(program)
  gl.bindVertexArray(vao)

  const c = Math.cos(ms / 1000), s = Math.sin(ms / 1000)
  const model = [c, 0, -s, 0,  0, 1, 0, 0,  s, 0, c, 0,  0, 0, 0, 1]
  const aspect = canvas.width / canvas.height
  gl.uniformMatrix4fv(uViewProj, false, viewProj(aspect, 3))
  gl.uniformMatrix4fv(uModel, false, model)
  gl.uniform3f(uColor, 0.9, 0.5, 0.2)
  gl.drawElements(gl.TRIANGLES, index.length, gl.UNSIGNED_SHORT, 0)
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)
```

::: tip WebGL 是一台「有記憶」的機器
`bindBuffer`、`useProgram` 設定的是「現在用哪一個」，之後的指令都對它作用，直到換成別的。
大部分奇怪的 bug 都是「以為綁的是 A，其實還是 B」。每次畫之前，把需要的都重新綁一次。
:::

## 四、畫面全黑，照順序查

1. **有沒有印 `getShaderInfoLog`**？沒印的話，編譯失敗也不會有任何訊息
2. `gl.clearColor` 改成鮮豔的顏色。背景有變，代表 WebGL 有在動，問題在畫的東西
3. 片段 shader 直接寫 `outColor = vec4(1, 0, 0, 1)`。出現紅色，代表位置對、是顏色算錯
4. 先關掉 `CULL_FACE` 和 `DEPTH_TEST`。出現了，代表頂點順序反了，或忘了清深度
5. 物件是不是在相機後面、太遠、太小？把矩陣換成單位矩陣，頂點放在 −1～1 之間試試
6. 載入圖片前就畫了：貼圖還沒好會是**全黑**
7. `gl.getError()` 不是 0 時，`1281`、`1282` 分別是參數錯誤和狀態不對

| 編譯訊息 | 原因 |
|---|---|
| `#version directive must occur on the first line` | `#version` 前面有換行。反引號後面要馬上接 |
| `cannot convert from 'const int' to 'highp float'` | GLSL 不會自動轉型，`1` 要寫成 `1.0` |
| `No precision specified for (float)` | 片段 shader 少了 `precision highp float;` |
| `'o' : syntax error`，指到第 6 行 | 真正的問題在**上一行**，少了分號 |

瀏覽器外掛 **Spector.js** 可以錄下一整幀的每個指令和當下的畫面，比自己猜快很多。

## 五、效能

最貴的通常不是三角形的數量，而是**下了幾次繪製指令**。畫 5000 個小三角形，包含 GPU 處理的時間（軟體繪圖環境，看比例就好）：

| 做法 | 時間 |
|---|---|
| 5000 次 `drawArrays` | 22～27 ms |
| 1 次 `drawArraysInstanced` | **3 ms** |

Instancing 是「同一個模型，每個有不同的位置」一次畫完：

```js
gl.vertexAttribDivisor(aOffset, 1)       // 這個屬性每個實例才前進一次
gl.drawArraysInstanced(gl.TRIANGLES, 0, 3, 5000)
```

其他常見的：

- `devicePixelRatio` 在手機上常常是 3，像素是 9 倍。用 `Math.min(devicePixelRatio, 2)` 限制
- `getUniformLocation`、`getError`、`readPixels` 不要放在每一幀。後兩個會讓 CPU 停下來等 GPU
- 畫面沒變就不要重畫，手機才不會發燙

## 六、手機上會突然不見

切到別的 App、GPU 忙不過來時，瀏覽器會把 WebGL 收走，所有 buffer 和 shader 都失效：

```js
canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault()          // 沒有這行就不會恢復
  cancelAnimationFrame(raf)
})
canvas.addEventListener('webglcontextrestored', () => {
  setup()                     // 全部重新建立
  raf = requestAnimationFrame(frame)
})
```

所以建立資源的程式要包成一個 `setup()`，才能再執行一次。用 `gl.getExtension('WEBGL_lose_context').loseContext()` 可以自己觸發來測試。

一個頁面最多大約只能有 16 個 WebGL 畫布，超過時最舊的會被收走。換頁時記得釋放。

## 參考資料

- 瀏覽器支援：MDN browser-compat-data 8.1.14
- [3D 數學：向量、矩陣、四元數](/wasm/3d-math)
- [Three.js 實務](/wasm/threejs)（光、記憶體、點選）
- [Rust + WASM 3D 場景檢視器的設計原理](/wasm/rust-wasm-3d-viewer)

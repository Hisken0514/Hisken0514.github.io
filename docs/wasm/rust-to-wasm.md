---
title: Rust 編成 WASM：從零到放進網頁
order: 3
date: 2026-12-25
tags: [rust, wasm, webassembly, wasm-bindgen, wasm-pack, vite, simd, 效能, csp, mime]
summary: 用 wasm-bindgen 就能讓 JS 直接呼叫 Rust 函式。WASM 不一定比 JS 快，要計算量大、而且少搬資料才划算。最容易踩到的是記憶體變大之後，JS 手上的陣列會突然變成空的。
decideTitle: 決策速查：要不要用 WASM？
decide:
  - { q: "簡單的迴圈、操作 DOM", a: "用 JS，搬資料的時間就抵銷掉了" }
  - { q: "物理、幾何、影像處理，每一幀都要算", a: "WASM，再加 SIMD" }
  - { q: "已經有現成的 Rust、C++ 函式庫", a: "WASM，不用重寫一次" }
  - { q: "要傳字串、結構、錯誤", a: "wasm-bindgen" }
  - { q: "只傳數字，想要檔案最小", a: "extern \"C\"，不用任何套件" }
---

# Rust 編成 WASM：從零到放進網頁

> 實際的專案可以看 [Rust + WASM 3D 場景檢視器的設計原理](/wasm/rust-wasm-3d-viewer)，它用的是不依賴套件的寫法。Rust 語法見 [Rust 實務](/languages/rust/practical)。

## 一、先問：真的會比較快嗎

三種工作，JS 和 WASM 各跑九次取中位數（Chromium，WASM 的時間包含搬資料）：

| 工作 | JS | WASM | WASM + SIMD |
|---|---|---|---|
| 4K 圖片轉灰階 | **28 ms** | 31 ms | 差不多 |
| 4000 個點，兩兩找最近的 | 27 ms | **17 ms** | 17 ms |
| 2000 × 2000 模糊 | 20 ms | 16 ms | **8 ms** |

第一個 WASM 反而比較慢：計算太簡單，時間都花在把 33 MB 的圖片複製進去、再複製出來。

瀏覽器的 JS 引擎很會最佳化。值得用 WASM 的理由通常是：

- 計算量大，而且資料可以**一直留在 WASM 裡**，不用搬來搬去
- 速度要穩定：沒有垃圾回收，不會突然卡一下
- 已經有 Rust 或 C++ 的程式可以用

## 二、安裝

```bash
rustup target add wasm32-unknown-unknown    # 編譯目標
cargo install wasm-pack                     # 建置工具
```

```toml
# Cargo.toml
[package]
name = "img"
version = "0.1.0"
edition = "2024"

[lib]
crate-type = ["cdylib"]          # 產生 .wasm，不是 Rust 用的函式庫

[dependencies]
wasm-bindgen = "0.2"
console_error_panic_hook = "0.1"
```

## 三、寫程式

```rust
use wasm_bindgen::prelude::*;

#[wasm_bindgen(start)]                        // 載入時自動執行
pub fn start() {
    console_error_panic_hook::set_once();     // panic 時印出原因
}

#[wasm_bindgen]
pub fn greet(name: &str) -> String {
    format!("你好，{name}")
}

#[wasm_bindgen]
pub fn parse_port(s: &str) -> Result<u16, JsError> {
    Ok(s.trim().parse()?)                     // Err 會變成 JS 的 throw
}

#[wasm_bindgen]
pub struct Scene { points: Vec<f32> }

#[wasm_bindgen]
impl Scene {
    #[wasm_bindgen(constructor)]
    pub fn new(n: usize) -> Scene {
        Scene { points: vec![0.0; n * 3] }
    }
    pub fn step(&mut self, dt: f32) {
        for p in self.points.chunks_exact_mut(3) { p[1] += dt * p[0].sin(); }
    }
    pub fn ptr(&self) -> *const f32 { self.points.as_ptr() }
    pub fn len(&self) -> usize { self.points.len() }
}
```

```bash
wasm-pack build --target web --out-dir ../web/src/pkg
```

會產生 `img.js`、`img_bg.wasm`，還有 TypeScript 的型別 `img.d.ts`。在 Vite 裡直接 `import`，不用任何外掛：

```ts
import init, { greet, parse_port, Scene } from './pkg/img.js'

await init()                    // 一定要先等它載入
greet('小明')                   // '你好，小明'
parse_port('99999')             // 丟出 Error: number too large to fit in target type

const scene = new Scene(1000)
scene.step(0.016)
```

## 四、資料怎麼傳

WASM 有自己的一塊記憶體，JS 的物件它看不到。傳過去的意思是**複製進那塊記憶體**：

| Rust 的型別 | JS 那邊 | 發生什麼事 |
|---|---|---|
| `i32`、`f32`、`bool` | `number`、`boolean` | 直接傳，幾乎沒有成本 |
| `&str`、`&[f32]` | `string`、`Float32Array` | 複製進去 |
| `&mut [u8]` | `Uint8Array` | 複製進去，做完**再複製回來** |
| `String`、`Vec<f32>` | `string`、`Float32Array` | 複製出來 |
| 自己的 `struct` | 一個物件 | 資料**留在 WASM**，JS 只拿到編號 |

所以設計介面的原則是：**少呼叫幾次，一次做多一點**。呼叫 10 萬次 `greet('a')` 要 33 ms，同樣的事在 JS 只要 0.1 ms。

```ts
for (const p of points) scene.move_point(p)   // ❌ 每個點呼叫一次
scene.step(dt)                                // ✅ 全部在裡面算完
```

### 不複製，直接看

要把算好的結果交給 WebGL 時，複製很浪費。讓 JS 直接讀那塊記憶體：

```ts
const wasm = await init()
const view = new Float32Array(wasm.memory.buffer, scene.ptr(), scene.len())
gl.bufferSubData(gl.ARRAY_BUFFER, 0, view)
```

300 萬個 `f32`，複製出來要 6 ms，直接看是 0 ms。

::: danger 記憶體變大之後，view 會變成空的
WASM 的記憶體不夠時會自動變大，舊的 `memory.buffer` 就**失效**了：

```ts
view.length     // 3000
scene.grow(5_000_000)
view.length     // 0，view[4] 是 undefined
```

沒有錯誤訊息，畫面就是突然空白。所以 view 不要存起來，**每次用之前重新建立**，建立的成本幾乎是零。
:::

### 用完要還

`new Scene()` 的資料在 WASM 裡，JS 的垃圾回收不一定會馬上清。會一直建立新的物件時，用完要呼叫 `scene.free()`。之後再用它會得到 `null pointer passed to rust`。

## 五、出錯的時候

Rust 的 panic 在瀏覽器只會看到這個，完全不知道哪裡錯：

```
RuntimeError: unreachable
```

加上前面的 `console_error_panic_hook`，Console 就會多印出原因：

```
panicked at src/lib.rs:31:5:
index out of bounds: the len is 3 but the index is 5
```

panic 之後，那個 WASM 的狀態可能已經壞了，不要繼續用，重新載入頁面最保險。**預期會發生的錯誤用 `Result`**，不要用 `unwrap()`。

## 六、檔案大小

```toml
[profile.release]
lto = true            # 跨檔案最佳化，拿掉沒用到的
codegen-units = 1
panic = "abort"
# opt-level = "z"     # 以大小優先，會慢一些
```

| 設定 | `.wasm` | gzip 之後 |
|---|---|---|
| 預設的 `--release` | 37 KB | 15 KB |
| 上面的設定 | 36 KB | 14 KB |
| 再執行 `wasm-opt -O3` | **27 KB** | 12 KB |

- 效果最大的是 `wasm-opt`，`wasm-pack` 會自動執行
- 不要加 `strip = true`，`wasm-bindgen` 會因此讀不到需要的資訊而警告
- 字串格式化（`format!`、panic 的訊息）很佔空間，小模組裡大半都是它
- 完全不用 wasm-bindgen、只匯出一個加法函式，是 **73 bytes**。但沒有拿掉除錯資訊的話是 3.2 MB，記得加 `-C strip=symbols`

## 七、SIMD：一次算四個

加上編譯參數，編譯器會自動把適合的迴圈改成一次算四個 `f32`：

```toml
# .cargo/config.toml
[target.wasm32-unknown-unknown]
rustflags = ["-C", "target-feature=+simd128"]
```

前面的模糊從 16 ms 變成 8 ms，「找最近的點」卻完全沒變快。編譯器不一定看得懂，**改了要量**。

主要瀏覽器都支援 SIMD，但在 iPhone 上可能遇到穩定性問題，見 [iPhone 跑 WASM 模型不穩定](/pitfalls/iphone-wasm-conservative-settings)。多執行緒需要額外的標頭，見 [GitHub Pages 與 COOP / COEP](/pitfalls/github-pages-coop-coep)。

## 八、常見錯誤

| 訊息 | 原因 | 解法 |
|---|---|---|
| `Incorrect response MIME type. Expected 'application/wasm'` | 伺服器不認得 `.wasm` | nginx 的 `mime.types` 加上 `application/wasm wasm;` |
| `violates the following Content Security policy directive` | CSP 擋住 | `script-src` 加上 `'wasm-unsafe-eval'` |
| `different bindgen format than this binary` | `wasm-bindgen` 套件和指令的版本不同 | 兩邊改成完全一樣，或直接用 `wasm-pack` |
| `Cannot read properties of undefined (reading '__wbindgen_…')` | 還沒 `await init()` 就呼叫 | 先等載入 |
| 改了 Rust，網頁沒變 | 忘了重新建置，或瀏覽器快取 | 重新執行 `wasm-pack build` |

MIME 不對時 wasm-bindgen 會改用比較慢的方式載入，網站還是能動，只有 Console 的警告，很容易沒注意到。

## 參考資料

- 以上結果用 rustc 1.97、wasm-bindgen 0.2.131、wasm-pack 0.15、Vite 8、Chromium 159 執行
- [Rust + WASM 3D 場景檢視器的設計原理](/wasm/rust-wasm-3d-viewer)
- [Rust 所有權與借用](/languages/rust/ownership)

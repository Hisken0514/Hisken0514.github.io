---
title: Rust 實務：錯誤處理、enum、迭代器、Cargo
order: 2
date: 2026-12-25
tags: [rust, result, option, error, enum, match, trait, iterator, cargo, clippy, unwrap, overflow]
summary: 可能失敗就回傳 Result，用 ? 往上傳；可能沒有就用 Option。enum 搭配 match，漏掉一種情況就編譯不過。量效能一定要加 --release，預設的建置會慢好幾倍。
decideTitle: 決策速查：這時候用哪個？
decide:
  - { q: "可能失敗，要知道原因", a: "Result<T, E>" }
  - { q: "可能沒有", a: "Option<T>" }
  - { q: "把錯誤往上丟", a: "?" }
  - { q: "型別轉換", a: "try_from 或 parse；as 會默默截斷" }
  - { q: "確定不會失敗", a: "expect(\"為什麼不會失敗\")，不要 unwrap()" }
  - { q: "量效能、正式使用", a: "cargo build --release" }
---

# Rust 實務：錯誤處理、enum、迭代器、Cargo

> 借用的錯誤見 [所有權與借用](/languages/rust/ownership)。範例用 rustc 1.100 執行過。

## 一、錯誤處理：沒有例外

Rust 沒有 `try / catch`。會失敗的函式直接在回傳值說出來，呼叫的人**不能假裝沒看到**：

```rust
fn load_port(path: &str) -> Result<u16, ConfigError> {
    let text = fs::read_to_string(path)?;      // 失敗就直接回傳錯誤
    let map = parse(&text);
    let port = map.get("port")
        .ok_or(ConfigError::MissingKey("port"))?;   // None 變成錯誤
    Ok(port.parse()?)
}
```

`?` 的意思是：成功就拿到裡面的值，失敗就**馬上 return 這個錯誤**。

錯誤型別用 `enum`，把每一種可能列出來：

```rust
#[derive(Debug)]
enum ConfigError {
    Io(std::io::Error),
    MissingKey(&'static str),
    BadPort(ParseIntError),
}

// 有了 From，? 就會自動轉換
impl From<std::io::Error> for ConfigError {
    fn from(e: std::io::Error) -> Self { Self::Io(e) }
}
```

```
ok.conf: 8080
bad.conf: port 不是數字：invalid digit found in string
big.conf: port 不是數字：number too large to fit in target type
none.conf: 少了設定：port
nope.conf: 讀不到設定檔：No such file or directory (os error 2)
```

自己寫 `From` 和 `Display` 有點囉嗦，實務上用套件：

| 寫的是 | 套件 | 特色 |
|---|---|---|
| 給別人用的函式庫 | `thiserror` | 幫你產生上面那些，呼叫的人可以分辨是哪一種 |
| 應用程式 | `anyhow` | 什麼錯誤都能裝，還能加說明 `.context("讀取設定")` |

### unwrap 什麼時候可以用

`unwrap()` 遇到錯誤會讓整個程式 panic。只在這些地方用：測試、快速試驗、**真的不可能失敗**。最後一種要改用 `expect`，寫下理由：

```rust
let port: u16 = "8080".parse().expect("寫死的數字，一定能轉換");
```

## 二、Option：可能沒有

Rust 沒有 `null`。可能沒有的東西是 `Option<T>`，要先處理 `None` 才拿得到裡面的值：

```rust
names.get(5)                                     // None，不會當掉
names.first().map(|n| n.len()).unwrap_or(0)      // 有就轉換，沒有就 0

// 沒有就提早離開，後面不用一直縮排
let Some(user) = users.iter().find(|u| u.id == id) else {
    return Err(Error::NotFound);
};
```

| 想做什麼 | 寫法 |
|---|---|
| 沒有時用預設值 | `.unwrap_or(0)`、`.unwrap_or_default()` |
| 有的話才處理 | `if let Some(x) = opt { … }` |
| 轉換裡面的值 | `.map(…)` |
| 變成錯誤 | `.ok_or(錯誤)?` |
| 借來看，不要拿走 | `.as_ref()`、`.as_deref()` |

`v[5]` 超出範圍會 panic，不確定就用 `v.get(5)`。

## 三、enum + match

enum 的每一種可以帶**不同的資料**：

```rust
enum Shape {
    Circle { r: f64 },
    Rect { w: f64, h: f64 },
}

fn area(s: &Shape) -> f64 {
    match s {
        Shape::Circle { r } => PI * r * r,
        Shape::Rect { w, h } => w * h,
    }
}
```

之後多加一種 `Empty`，所有漏掉的 `match` 都會**編譯失敗**，一個一個告訴你在哪裡：

```
error[E0004]: non-exhaustive patterns: `&Shape::Empty` not covered
```

所以盡量不要寫 `_ => …` 接住其他情況，不然就失去這個保護。

這和 TypeScript 的 [判別聯合](/languages/typescript/basics) 是一樣的想法。

## 四、trait：共同的行為

```rust
trait Draw {
    fn name(&self) -> String;
    fn draw(&self) -> String { format!("畫 {}", self.name()) }   // 預設實作
}

struct Cube;
impl Draw for Cube {
    fn name(&self) -> String { "方塊".into() }
}
```

| 寫法 | 意思 | 用在 |
|---|---|---|
| `fn f(x: &impl Draw)` | 編譯時就決定，每種型別產生一份 | 預設用這個 |
| `Vec<Box<dyn Draw>>` | 執行時才決定，可以混放不同型別 | 清單裡有好幾種 |

常用的功能用 `derive` 自動產生：`#[derive(Debug, Clone, PartialEq, Default)]`。有 `Debug` 才能用 `{:?}` 印出來。

## 五、迭代器

```rust
let big: Vec<i32> = nums.iter()
    .map(|x| x * 2)
    .filter(|x| *x > 2)
    .collect();

// 只要有一個失敗，整個就是 Err
let all: Result<Vec<i32>, _> = ["1", "x", "3"].iter()
    .map(|s| s.parse::<i32>())
    .collect();

// 計數
for w in text.split(' ') { *count.entry(w).or_insert(0) += 1; }
```

和 C# 的 LINQ 一樣，**沒有 `collect()`、`sum()`、`for` 之前什麼都不會做**。只寫 `.map(|x| println!("{x}"))` 不會印東西，編譯器會警告。

`f32`、`f64` 不能直接 `sort()`，因為 `NaN` 沒辦法比大小。用 `total_cmp`：

```rust
v.sort_by(|a, b| a.total_cmp(b));
```

## 六、數字轉換和溢位

`as` 不會失敗，放不下就**默默變成別的數字**：

```rust
300_i32 as u8        // 44
-1_i32 as u32        // 4294967295
3.99_f32 as i32      // 3，直接去掉小數
```

不確定範圍時用 `u8::try_from(300)`，會得到 `Err`。

加減乘溢位時，兩種建置的行為不一樣：

| | `a + b`（a = 250、b = 20，都是 `u8`） |
|---|---|
| `cargo run` | panic：`attempt to add with overflow` |
| `cargo run --release` | **14，沒有任何提示** |

所以測試沒問題，上線後數字卻怪怪的。明確說你要哪一種：

| 寫法 | 結果 | 用在 |
|---|---|---|
| `a.checked_add(b)` | `None` | 要處理溢位 |
| `a.saturating_add(b)` | 停在最大值 255 | 音量、顏色、進度 |
| `a.wrapping_add(b)` | 繞回來 | 雜湊、亂數 |

## 七、Cargo

```bash
cargo new myapp              # 新專案
cargo add serde --features derive
cargo check                  # 只檢查能不能編譯，最快
cargo run --release          # 最佳化後執行
cargo test
cargo clippy                 # 找出不好的寫法，附建議
cargo fmt                    # 排版
```

寫的時候一直用 `cargo check`，不用每次都產生執行檔。

::: danger 量效能一定要加 --release
同一段計算 900 萬次距離的程式，實測：

| | 時間 | 檔案大小 |
|---|---|---|
| `cargo run` | 605 ms | 5.5 MB |
| `cargo run --release` | **12 ms** | 0.5 MB |

「Rust 怎麼這麼慢」，多半是忘了加。
:::

### 測試

測試直接寫在同一個檔案：

```rust
pub fn clamp(x: f32, lo: f32, hi: f32) -> f32 { x.max(lo).min(hi) }

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clamps_to_range() {
        assert_eq!(clamp(5.0, 0.0, 3.0), 3.0);
        assert_eq!(clamp(-1.0, 0.0, 3.0), 0.0);
    }
}
```

`#[cfg(test)]` 的內容不會放進正式的執行檔。

### 進 Git 的檔案

`Cargo.lock` 要進 Git，`target/` 不要。`target/` 會長到好幾 GB，用 `cargo clean` 清掉。

## 參考資料

- 內建說明：`rustc --explain 代碼`、`rustup doc`（離線的完整文件）
- [Rust 所有權與借用](/languages/rust/ownership)
- [Rust + WASM 3D 場景檢視器的設計原理](/wasm/rust-wasm-3d-viewer)

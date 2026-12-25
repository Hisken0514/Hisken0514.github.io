---
title: Rust 所有權與借用：看懂編譯錯誤
order: 1
date: 2026-12-25
tags: [rust, ownership, borrow, lifetime, move, clone, string, e0382, e0502, e0499, e0597, refcell, arc]
summary: 每份資料只有一個主人，主人離開範圍，資料就釋放。借用有兩種：很多人同時「讀」，或只有一個人「寫」，不能同時。大部分的編譯錯誤都是違反這兩條。
decideTitle: 決策速查：函式的參數該怎麼寫？
decide:
  - { q: "只是要讀", a: "&T；字串用 &str，陣列用 &[T]" }
  - { q: "要修改呼叫者的資料", a: "&mut T" }
  - { q: "要存起來、或用完就不需要了", a: "T（拿走所有權）" }
  - { q: "好幾個地方都要擁有", a: "Rc；跨執行緒用 Arc" }
  - { q: "實在解不開，又不在意效能", a: ".clone()，先求能動" }
---

# Rust 所有權與借用：看懂編譯錯誤

> 錯誤訊息都是 rustc 1.100 實際印出來的。訊息最後的 `help:` 通常就是答案，先看那裡。

## 一、為什麼要有這套規則

| 語言 | 記憶體誰來釋放 | 代價 |
|---|---|---|
| JavaScript、C#、Python | 垃圾回收 | 執行時會停頓 |
| C、C++ | 自己寫 | 忘了釋放、釋放兩次、用到已經釋放的 |
| Rust | **編譯器算好，自動插入** | 寫的時候要讓編譯器看得懂 |

規則只有三條：

1. 每份資料有一個**主人**（變數）
2. 主人離開大括號，資料就釋放
3. 主人可以把資料**借**出去：同時很多個 `&`（讀），或只有一個 `&mut`（寫）

## 二、移動（move）

```rust
let a = String::from("hello");
let b = a;                  // 主人從 a 變成 b
println!("{a}");            // ❌
```

```
error[E0382]: borrow of moved value: `a`
2 |     let a = String::from("hello");
  |         - move occurs because `a` has type `String`, which does not
  |           implement the `Copy` trait
3 |     let b = a;
  |             - value moved here
```

如果 `a` 和 `b` 都是主人，離開範圍時就會釋放兩次，所以 Rust 讓 `a` 失效。

數字、布林值、`char` 這種很小的值會直接複製（`Copy`），沒有這個問題。

### 傳進函式也是移動

```rust
fn total(items: Vec<i32>) -> i32 { items.iter().sum() }

let v = vec![1, 2, 3];
total(v);
println!("{}", v.len());    // ❌ E0382，v 已經給 total 了
```

`total` 只是要看一下，改成借用就好：

```rust
fn total(items: &[i32]) -> i32 { items.iter().sum() }

total(&v);
println!("{}", v.len());    // ✅
```

### for 迴圈也是移動

```rust
for n in names { … }        // names 之後不能用了
for n in &names { … }       // ✅ 借來看
for n in &mut names { … }   // ✅ 借來改
```

## 三、借用：讀很多個，或寫一個

```rust
let mut v = vec![1, 2, 3];
let first = &v[0];          // 借來讀
v.push(4);                  // ❌ 要寫
println!("{first}");        // 上面借的還在用
```

```
error[E0502]: cannot borrow `v` as mutable because it is also borrowed as immutable
```

這個錯誤是在救你：`push` 可能要換一塊更大的記憶體，`first` 就指到已經釋放的地方。在 C++ 裡這樣寫可以編譯，執行時才隨機壞掉。

借用到**最後一次使用**為止，不是到大括號結束。所以調整順序常常就解決了：

```rust
let first = v[0];           // ✅ 數字直接複製出來，沒有借
v.push(4);
println!("{first}");
```

## 四、方法的三種 self

```rust
impl Cart {
    fn count(&self) -> usize { self.items.len() }      // 讀
    fn add(&mut self, name: &str) { … }                // 改
    fn checkout(self) -> Vec<String> { self.items }    // 拿走，cart 之後不能用
}
```

`checkout(self)` 用過一次之後，`cart` 就不能再用了，編譯器會擋。「結帳兩次」這種 bug 在 Rust 裡**寫不出來**。

### 最常卡住的：迴圈裡呼叫自己的 &mut self 方法

```rust
for g in &self.groups {
    if *g > 0.0 { self.update(0); }    // ❌ E0502
}
```

`&self.groups` 借著，`self.update()` 又要整個 `self` 的寫入權。幾種解法：

```rust
// 1. 用索引，每次只借一下下
for i in 0..self.groups.len() {
    if self.groups[i] > 0.0 { self.update(i); }
}

// 2. 先收集要處理的，借用結束後再改
let hits: Vec<usize> = self.groups.iter().enumerate()
    .filter(|(_, g)| **g > 1.5)
    .map(|(i, _)| i)
    .collect();
for i in hits { self.update(i); }

// 3. 先把整個欄位拿出來，做完再放回去
let mut groups = std::mem::take(&mut self.groups);
// ……這裡可以同時用 groups 和 self……
self.groups = groups;
```

### 不能從借來的東西裡把資料拿走

```rust
let u = &users[0];
let name = u.name;          // ❌ E0507: cannot move out of `u.name`
let name = &u.name;         // ✅ 借
let name = u.name.clone();  // ✅ 複製一份
```

`Option` 的欄位想拿走，用 `self.name.take()`：拿到裡面的值，原地留下 `None`。

## 五、String 和 &str

| | `String` | `&str` |
|---|---|---|
| 是什麼 | 自己擁有的文字，可以加長 | 借來的一段文字 |
| 來源 | `String::from("…")`、`.to_string()` | `"直接寫的文字"`、`&owned` |
| 用在 | 結構的欄位、回傳值 | **函式的參數** |

參數寫 `&str`，兩種都能傳：

```rust
fn shout(s: &str) -> String { s.to_uppercase() }

shout("literal");
shout(&owned);
```

`s[0]` 不能用。中文字佔 3 個 bytes，`len()` 算的是 bytes：

```rust
let s = String::from("你好 rust");
s.len()              // 11
s.chars().count()    // 7
s.chars().nth(1)     // Some('好')
&s[0..1]             // 執行時 panic：切在「你」的中間
s.get(0..1)          // None，安全的寫法
```

## 六、生命週期：借用不能比主人活得久

```rust
let r;
{
    let s = String::from("hi");
    r = &s;
}                    // s 在這裡釋放
println!("{r}");     // ❌ E0597: `s` does not live long enough
```

函式回傳借用時，編譯器要知道它是從哪個參數借來的：

```rust
// ❌ E0106: missing lifetime specifier
fn longest(a: &str, b: &str) -> &str { … }

// ✅ 「回傳的東西，活得不會比 a 和 b 久」
fn longest<'a>(a: &'a str, b: &'a str) -> &'a str { … }
```

`'a` 不會改變任何東西能活多久，**只是說明關係**讓編譯器檢查。

::: tip 剛開始學，盡量不要在結構裡放借用
`struct User<'a> { name: &'a str }` 會讓所有用到它的地方都要寫 `'a`。
直接擁有資料：`struct User { name: String }`，多複製一次通常沒有感覺。
:::

## 七、真的需要共用時

| 工具 | 用在 |
|---|---|
| `Rc<T>` | 同一個執行緒裡，好幾個地方共同擁有 |
| `Arc<T>` | 跨執行緒 |
| `RefCell<T>` | 只有 `&`，卻需要改裡面的東西 |
| `Mutex<T>` | 跨執行緒要改 |

```rust
let n = Arc::new(Mutex::new(0));
let handles: Vec<_> = (0..4).map(|_| {
    let n = Arc::clone(&n);
    thread::spawn(move || {
        for _ in 0..1000 { *n.lock().unwrap() += 1; }
    })
}).collect();
for h in handles { h.join().unwrap(); }
println!("{}", *n.lock().unwrap());     // 4000，不會少
```

`RefCell` 把檢查從編譯時移到**執行時**。同時借兩次寫入，不是編譯錯誤，而是 panic：`RefCell already borrowed`。所以能不用就不用。

`thread::spawn` 的函式要加 `move`，把用到的變數一起帶走，不然會出現 E0373：主執行緒可能先結束，借來的東西就沒了。

## 八、錯誤代碼速查

| 代碼 | 白話 | 先試什麼 |
|---|---|---|
| E0382 | 已經給別人了還想用 | 傳 `&x`，或 `.clone()` |
| E0502 | 有人在讀，你要寫 | 調整順序、縮短借用、改用索引 |
| E0499 | 同時有兩個人要寫 | 一個用完再借下一個 |
| E0505 | 借出去的還沒還，就要移走 | 先用完借用 |
| E0507 | 想從借來的東西裡拿走一部分 | `&`、`.clone()`、`.take()` |
| E0597 | 主人先死了，借用還活著 | 把主人宣告在外面一層 |
| E0106 | 要說明回傳的借用來自哪裡 | 加 `'a`，或直接回傳擁有的值 |
| E0373 | 閉包可能活得比變數久 | 加 `move` |

`rustc --explain E0502` 會印出完整的說明和範例。

## 參考資料

- 內建說明：`rustc --explain 代碼`（rustc 1.100）
- [Rust + WASM 3D 場景檢視器的設計原理](/wasm/rust-wasm-3d-viewer)

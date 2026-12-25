---
title: Rust 非同步：Tokio 與 axum 寫一個 API
date: 2026-12-25
order: 3
tags: [rust, async, tokio, axum, future, spawn, mutex, select, channel, graceful-shutdown]
summary: Rust 的 async 函式不 await 就完全不會執行，而且語言本身沒有內建執行環境，要自己選一個（幾乎都用 Tokio）。最常卡住的是 spawn 的編譯錯誤，多半用 move、Arc、縮小鎖的範圍就能解決；寫 API 用 axum。
decideTitle: 決策速查：這個情況用什麼？
decide:
  - { q: "同時做兩三件事，等它們都好", a: "tokio::join!" }
  - { q: "丟到背景自己跑", a: "tokio::spawn(async move { … })" }
  - { q: "幾百個工作，限制同時數量", a: "stream 的 buffer_unordered(10)" }
  - { q: "計算很久、或只有同步版本的函式", a: "spawn_blocking" }
  - { q: "future cannot be sent between threads safely", a: "鎖不要跨過 await，用大括號提早放開" }
---

# Rust 非同步：Tokio 與 axum 寫一個 API

先看過[所有權與借用](/languages/rust/ownership)再看這篇。範例用 Rust 1.100、Tokio 1.55、axum 0.8 執行過。

## 一、和 JavaScript、C# 最大的不同

```rust
let f = fetch("a");                  // 什麼都還沒發生
sleep(Duration::from_millis(30)).await;
let result = f.await;                // 到這裡才開始執行
```

| | 呼叫 async 函式時 | 誰來執行 |
|---|---|---|
| JavaScript | 馬上開始跑 | 瀏覽器、Node 內建 |
| C# | 馬上開始跑 | .NET 內建 |
| **Rust** | **什麼都不做**，要 `.await` 才會跑 | 要自己加，通常是 Tokio |

忘記 `.await` 時程式不會壞，只是那件事沒有做。編譯器會提醒，不要忽略：

```
warning: unused implementer of `Future` that must be used
  = note: futures do nothing unless you `.await` or poll them
```

```bash
cargo add tokio --features full
```

```rust
#[tokio::main]                       // 幫 main 準備好執行環境
async fn main() {
    println!("{}", fetch("a").await);
}
```

## 二、同時做好幾件事

```rust
// 依序：202 ms
let a = fetch("a", 100).await;
let b = fetch("b", 100).await;

// 同時：101 ms
let (a, b) = tokio::join!(fetch("a", 100), fetch("b", 100));

// 有一個失敗就全部停止
let (a, b) = tokio::try_join!(load_user(id), load_orders(id))?;
```

很多個工作，限制同時最多 10 個：

```rust
use futures::StreamExt;

let results: Vec<_> = futures::stream::iter(ids)
    .map(|id| async move { fetch_order(id).await })
    .buffer_unordered(10)            // 50 個各 20 ms → 約 0.1 秒
    .collect()
    .await;
```

`buffer_unordered` 先好的先出來，順序會亂；要照原本的順序用 `buffered(10)`。

## 三、spawn：丟到背景

```rust
let handle = tokio::spawn(async move { work().await });
// … 做別的事 …
let result = handle.await;           // 裡面 panic 的話，這裡會拿到 Err，不會拖垮整個程式
```

`spawn` 的工作可能在別的執行緒上跑、可能活得比目前的函式久，所以編譯器會很嚴格。兩個一定會遇到的錯誤：

### 1. may outlive the current function

```rust
let name = String::from("小明");
tokio::spawn(async { println!("{name}") });
```

```
error[E0373]: async block may outlive the current function, but it borrows `name`
help: to force the async block to take ownership of `name`, use the `move` keyword
```

加上 `move` 就好。外面還要用的話，先 `let name = name.clone();`；要共用的大東西用 `Arc`。

### 2. future cannot be sent between threads safely

```rust
tokio::spawn(async move {
    let mut g = counter.lock().unwrap();        // std::sync::Mutex
    sleep(Duration::from_millis(1)).await;      // 還拿著鎖就去等
    *g += 1;
});
```

```
error: future cannot be sent between threads safely
  | let mut g = counter.lock().unwrap();
  |     ----- has type `std::sync::MutexGuard<'_, i32>` which is not `Send`
  | sleep(…).await;
  |          ^^^^^ await occurs here, with `mut g` maybe used later
```

拿著鎖去等本來就不好：別人會一起卡住。編譯器其實是在幫你。**先放開鎖再 `await`**：

```rust
tokio::spawn(async move {
    sleep(Duration::from_millis(1)).await;
    {
        let mut g = counter.lock().unwrap();
        *g += 1;
    }                                            // 離開大括號，鎖就放開了
});
```

| 用哪一種鎖 | 什麼時候 |
|---|---|
| `std::sync::Mutex` | 大部分的情況。只是改一下記憶體裡的資料，馬上放開 |
| `tokio::sync::Mutex` | 真的需要拿著鎖跨過 `await`（例如共用一條連線） |

## 四、不要卡住執行緒

Tokio 用少數幾條執行緒輪流跑很多工作（預設等於 CPU 核心數）。在裡面用同步的方式等待，那條執行緒就被占住：

| 20 個工作，各等 100 ms（2 核心） | 花的時間 |
|---|---|
| `std::thread::sleep` | **1,001 ms** |
| `tokio::time::sleep` | 101 ms |
| 包進 `spawn_blocking` | 100 ms |

```rust
let hash = tokio::task::spawn_blocking(move || slow_hash(&data)).await?;
```

要包的有：大量計算、壓縮、密碼雜湊、只有同步版本的資料庫或檔案函式。

## 五、逾時和取消

Rust 的取消很直接：**把 future 丟掉，它就停在那裡**。

```rust
match tokio::time::timeout(Duration::from_secs(5), fetch_order(id)).await {
    Ok(order) => …,
    Err(_) => …,                     // 超過 5 秒，fetch_order 從中間被丟掉
}
```

`select!` 等好幾件事，誰先好就做誰，**其他的全部丟掉**：

```rust
loop {
    tokio::select! {
        msg = rx.recv() => match msg {
            Some(m) => handle(m).await,
            None => break,
        },
        _ = shutdown.recv() => break,
    }
}
```

::: danger select! 裡，不要把「拿資料」和「處理」寫在同一個分支的左邊
```rust
tokio::select! {
    v = async { let m = rx.recv().await; process(&m).await; m } => …,   // ❌
    _ = tick.tick() => …,
}
```
訊息已經從佇列拿出來了，還在 `process` 的時候，另一邊先好，這個分支就被丟掉，**訊息跟著消失**。測試中送 6 筆，一筆都沒收到，也沒有任何錯誤。左邊只放 `rx.recv()`，處理寫在 `=>` 的右邊。
:::

## 六、用 axum 寫 API

```bash
cargo add axum tokio --features tokio/full
cargo add serde --features derive
cargo add thiserror anyhow
```

```rust
use std::{collections::HashMap, sync::{Arc, Mutex}};

use axum::{
    extract::{Path, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use serde::{Deserialize, Serialize};

#[derive(Clone, Serialize)]
struct Order { id: u32, title: String }

#[derive(Deserialize)]
struct NewOrder { title: String }

type Db = Arc<Mutex<HashMap<u32, Order>>>;

async fn get_order(State(db): State<Db>, Path(id): Path<u32>) -> Result<Json<Order>, AppError> {
    let order = db.lock().unwrap().get(&id).cloned();      // 鎖在這一行結束就放開
    order.map(Json).ok_or(AppError::NotFound(id))
}

async fn create_order(State(db): State<Db>, Json(input): Json<NewOrder>)
    -> Result<(StatusCode, Json<Order>), AppError>
{
    if input.title.trim().is_empty() {
        return Err(AppError::Invalid("title 不能是空的"));
    }
    let mut map = db.lock().unwrap();
    let order = Order { id: map.len() as u32 + 1, title: input.title };
    map.insert(order.id, order.clone());
    Ok((StatusCode::CREATED, Json(order)))
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let app = Router::new()
        .route("/orders/{id}", get(get_order))
        .route("/orders", post(create_order))
        .with_state(Db::default());

    let listener = tokio::net::TcpListener::bind("127.0.0.1:3000").await?;
    axum::serve(listener, app).with_graceful_shutdown(shutdown()).await?;
    Ok(())
}
```

函式的參數就是「這支 API 需要什麼」：`Path` 從網址拿、`Json` 從內容拿、`State` 是共用的資料。型別對不上時，axum 會自己回錯誤，**你的函式根本不會執行**：

| 請求 | 回應 |
|---|---|
| `GET /orders/abc` | `400 Invalid URL: Cannot parse abc to a u32` |
| `POST` 少了 `title` | `422 … missing field title at line 1 column 10` |

### 錯誤：一個型別對應到狀態碼

```rust
#[derive(Debug, thiserror::Error)]
enum AppError {
    #[error("找不到訂單 {0}")]
    NotFound(u32),
    #[error("{0}")]
    Invalid(&'static str),
    #[error(transparent)]
    Other(#[from] anyhow::Error),                 // 其他錯誤用 ? 就會自動轉成這個
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let status = match &self {
            AppError::NotFound(_) => StatusCode::NOT_FOUND,
            AppError::Invalid(_) => StatusCode::BAD_REQUEST,
            AppError::Other(e) => {
                eprintln!("{e:?}");               // 細節只記在伺服器，不要回給使用者
                return (StatusCode::INTERNAL_SERVER_ERROR, "伺服器錯誤").into_response();
            }
        };
        (status, self.to_string()).into_response()
    }
}
```

### 優雅關閉

```rust
async fn shutdown() {
    use tokio::signal::unix::{signal, SignalKind};
    let mut term = signal(SignalKind::terminate()).unwrap();
    tokio::select! {
        _ = term.recv() => {}                     // docker stop
        _ = tokio::signal::ctrl_c() => {}
    }
}
```

測試：送出一個要 0.8 秒的請求，中途送 SIGTERM，請求照樣做完、回 `200`，程式才結束。這是[不中斷部署](/devops/zero-downtime-deploy)的必要條件。

## 七、什麼時候不需要 async

命令列工具、一次處理一個檔案、純計算的程式，用一般的寫法就好。async 是給「同時等很多東西」用的：API 伺服器、爬蟲、聊天室。計算要平行用 `rayon`。

## 參考資料

- 本篇的程式、時間、編譯訊息都是實際執行的結果
- [Rust 所有權與借用](/languages/rust/ownership)
- [Rust 實務](/languages/rust/practical)（錯誤處理、`thiserror` 和 `anyhow`）
- [事件迴圈與 async / await](/frontend/event-loop-async)
- [C# 非同步實務](/languages/csharp/async)

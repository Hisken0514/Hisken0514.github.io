---
title: C# 非同步實務：取消、限流、鎖、Channel
date: 2026-12-25
order: 3
tags: [csharp, dotnet, async, await, cancellationtoken, semaphoreslim, channel, parallel, whenall, concurrency]
summary: 會用 async / await 之後，真正會出事的是四件事：沒有往下傳取消、一次開太多、await 前後資料被別人改掉、同一份資料被查好幾次。這篇各給一個可以直接用的寫法。
decideTitle: 決策速查：這個情況用什麼？
decide:
  - { q: "要處理幾千筆，但不能一次全開", a: "Parallel.ForEachAsync，設上限" }
  - { q: "檢查完再修改，中間有 await", a: "SemaphoreSlim 當鎖（lock 不能包 await）" }
  - { q: "超過 5 秒就放棄", a: "CancellationTokenSource.CancelAfter" }
  - { q: "請求先回應，工作放背景慢慢做", a: "Channel + BackgroundService" }
  - { q: "大量計算要用滿 CPU", a: "Task.Run。等待 I/O 的不要用" }
---

# C# 非同步實務：取消、限流、鎖、Channel

`Task`、`WhenAll`、為什麼不能用 `.Result`，先看 [C# 語法](/languages/csharp/basics)。這篇的數字都是用 .NET 10 執行的結果。

## 一、取消：一路往下傳

使用者關掉網頁，後端的查詢還在跑，只是浪費資源。`CancellationToken` 就是用來通知「不用做了」：

```csharp
app.MapGet("/reports/{id}", async (int id, ReportService s, CancellationToken ct) =>
    await s.BuildAsync(id, ct));          // ct 會在使用者斷線時觸發

public async Task<Report> BuildAsync(int id, CancellationToken ct)
{
    var rows = await db.Orders.Where(o => o.ReportId == id).ToListAsync(ct);   // 每一層都要傳
    foreach (var row in rows)
    {
        ct.ThrowIfCancellationRequested();   // 純計算的迴圈，要自己檢查
        Process(row);
    }
    return Summarize(rows);
}
```

取消時會丟出 `OperationCanceledException`，**不是錯誤**，不要當成錯誤記進 log。

### 加上逾時

```csharp
using var linked = CancellationTokenSource.CreateLinkedTokenSource(ct);
linked.CancelAfter(TimeSpan.FromSeconds(5));
try
{
    return await http.GetStringAsync(url, linked.Token);
}
catch (OperationCanceledException) when (!ct.IsCancellationRequested)
{
    throw new TimeoutException("對方 5 秒內沒有回應");   // 是逾時，不是使用者取消
}
```

對方沒有提供 `CancellationToken` 參數時，可以用 `task.WaitAsync(TimeSpan.FromSeconds(5))`。要注意它只是**你不等了**，原本的工作還在背景繼續跑。

## 二、一次不要開太多

要對 200 筆資料各呼叫一次 API，每次 50 毫秒：

| 寫法 | 同時進行 | 時間 |
|---|---|---|
| `foreach` 裡一個一個 `await` | 1 | 約 10 秒 |
| `Task.WhenAll` 全部一起 | **200** | 0.06 秒 |
| `Parallel.ForEachAsync`，上限 10 | 10 | 1.0 秒 |

`WhenAll` 最快，但對方可能把你[限流](/devops/rate-limiting)，資料庫連線也會用光。正式環境用有上限的：

```csharp
await Parallel.ForEachAsync(
    orders,
    new ParallelOptions { MaxDegreeOfParallelism = 10, CancellationToken = ct },
    async (order, token) => await SyncAsync(order, token));
```

需要每一筆的結果，用執行緒安全的集合收（`ConcurrentBag`、`ConcurrentDictionary`），不要直接 `list.Add`。

想要先完成的先處理，不等最慢的：

```csharp
await foreach (var task in Task.WhenEach(tasks))       // .NET 9 以後
{
    Show(await task);
}
```

## 三、await 前後，資料可能被別人改掉

庫存只剩 1，20 個人同時按購買：

```csharp
if (stock > 0)              // 20 個人都看到 1
{
    await ChargeAsync();    // 停在這裡的時候，別人也進來了
    stock--;
}
// 賣出 20 個
```

`lock` 裡面**不能**有 `await`（編譯就會擋）。改用 `SemaphoreSlim`：

```csharp
private readonly SemaphoreSlim _gate = new(1, 1);

await _gate.WaitAsync(ct);
try
{
    if (stock > 0)
    {
        await ChargeAsync(ct);
        stock--;
    }
}
finally
{
    _gate.Release();        // 一定要放在 finally，不然出錯一次就永遠卡住
}
// 賣出 1 個
```

| 用途 | 工具 |
|---|---|
| 裡面沒有 `await` 的短小區塊 | `lock` |
| 裡面有 `await` | `SemaphoreSlim(1, 1)` |
| 只是計數 | `Interlocked.Increment` |
| 字典 | `ConcurrentDictionary` |

::: danger 這只在一台機器、一個程式裡有效
開了兩台伺服器，兩邊各有自己的鎖。庫存、餘額這種資料要靠資料庫擋，見 [PostgreSQL 交易與鎖](/database/postgresql-transactions-locks)。
:::

## 四、同一份資料被查好幾次

用 `ConcurrentDictionary` 當快取，50 個請求同時要同一個 key：

```csharp
// 工廠函式可能會執行好幾次（測試查了 2 次）
await cache.GetOrAdd(key, k => LoadAsync(k));

// 包一層 Lazy，保證只查 1 次
private readonly ConcurrentDictionary<string, Lazy<Task<Product>>> _cache = new();

await _cache.GetOrAdd(key, k => new Lazy<Task<Product>>(() => LoadAsync(k))).Value;
```

`GetOrAdd` 保證最後**只存一個**，不保證工廠只跑一次。另外查詢失敗時，失敗的 `Task` 也會被存起來，記得在失敗時移除。

需要過期時間的快取用內建的 `HybridCache` 或 `IMemoryCache`。

## 五、背景慢慢做：Channel

請求進來先放進佇列，立刻回應，由背景服務一個一個處理：

```csharp
public class MailQueue
{
    private readonly Channel<int> _channel = Channel.CreateBounded<int>(1000);

    public ValueTask EnqueueAsync(int userId, CancellationToken ct) =>
        _channel.Writer.WriteAsync(userId, ct);          // 滿了會等，不會無限長大

    public IAsyncEnumerable<int> ReadAllAsync(CancellationToken ct) =>
        _channel.Reader.ReadAllAsync(ct);
}

public class MailWorker(MailQueue queue, ILogger<MailWorker> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        await foreach (var userId in queue.ReadAllAsync(ct))
        {
            try { await SendAsync(userId, ct); }
            catch (Exception e) when (e is not OperationCanceledException)
            {
                log.LogError(e, "寄信失敗 {UserId}", userId);   // 一筆失敗不能讓整個迴圈停掉
            }
        }
    }
}

builder.Services.AddSingleton<MailQueue>();
builder.Services.AddHostedService<MailWorker>();
```

一定要用 `CreateBounded` 設上限。測試中佇列只放得下 3 個、處理一個要 20 毫秒，寫 20 個就花了 330 毫秒：寫的人會被拖慢，但記憶體不會爆。

這種佇列在**記憶體裡**，程式重啟就沒了。不能掉的工作要存在資料庫或 Redis，見[背景工作與佇列](/database/job-queue)。

## 六、例外

`Task.WhenAll` 裡有兩個失敗，`await` 只會丟出**其中一個**。要全部：

```csharp
var all = Task.WhenAll(tasks);
try
{
    await all;
}
catch
{
    foreach (var e in all.Exception!.InnerExceptions) log.LogError(e, "失敗");
    throw;
}
```

::: warning 「射後不理」的例外會消失
`_ = SendAsync();` 這樣寫，出錯時完全沒有訊息，程式關閉時也不會等它做完。要在背景做的事，用上面的 Channel。
:::

## 七、Task.Run 什麼時候用

| 工作 | 該用嗎 |
|---|---|
| 大量計算（影像處理、壓縮） | ✅ 放到其他執行緒，才不會卡住畫面 |
| 等資料庫、等 API | ❌ `await` 就好，包 `Task.Run` 只是多占一條執行緒 |
| ASP.NET Core 的請求裡 | 通常不需要，本來就在執行緒池上了 |

兩個一樣的計算，2 核心的機器：依序 66 毫秒，兩個 `Task.Run` 34 毫秒。

### ConfigureAwait(false) 要不要寫

- ASP.NET Core、主控台程式：**不用寫**，沒有差別
- 給別人用的函式庫：每個 `await` 都加，因為不知道會被用在哪裡
- WPF、WinForms、Unity：預設會回到主執行緒，更新畫面時需要這個行為，**不要亂加**。也因為要回到主執行緒，在這些環境用 `.Result` 會直接卡死

## 參考資料

- 本篇的程式與數字用 .NET 10 SDK 實際執行（`ToListAsync`、寄信的片段只示意呼叫方式）
- [C# 語法](/languages/csharp/basics)
- [ASP.NET Core 基礎](/languages/csharp/aspnet-core)
- [事件迴圈與 async / await](/frontend/event-loop-async)（JavaScript 的版本）

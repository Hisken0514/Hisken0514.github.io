---
title: ASP.NET Core 基礎：API、相依注入、設定、middleware
order: 2
date: 2026-12-25
tags: [aspnetcore, csharp, dotnet, minimal-api, dependency-injection, middleware, options, problemdetails, backgroundservice]
summary: 一個 API 專案只有四件事：註冊服務、設定 middleware 的順序、定義端點、讀設定。最容易踩到的是「開發環境會報錯、正式環境不會」的問題，尤其是服務的生命週期。
decideTitle: 決策速查：這個服務要註冊成哪一種？
decide:
  - { q: "預設，尤其是有用到資料庫的", a: "AddScoped：每個請求一個" }
  - { q: "快取、設定、連線池，要共用的", a: "AddSingleton：整個程式一個" }
  - { q: "很輕、沒有狀態的小工具", a: "AddTransient：每次都新的" }
  - { q: "呼叫別的 API", a: "AddHttpClient" }
  - { q: "背景定期執行", a: "AddHostedService，裡面一定要 try / catch" }
---

# ASP.NET Core 基礎：API、相依注入、設定、middleware

> 語法見 [C# 語法](/languages/csharp/basics)。範例在 .NET 10 執行過。

## 一、完整的骨架

```csharp
using System.ComponentModel.DataAnnotations;
using Microsoft.AspNetCore.Http.HttpResults;

var builder = WebApplication.CreateBuilder(args);

// 1. 註冊服務
builder.Services.AddProblemDetails();       // 錯誤用統一的 JSON 格式
builder.Services.AddValidation();           // 自動檢查輸入（.NET 10 起）
builder.Services.AddScoped<OrderService>();

var app = builder.Build();

// 2. middleware，由上到下的順序就是執行順序
app.UseExceptionHandler();                  // 沒接住的例外變成 500
app.UseStatusCodePages();                   // 404 也變成 JSON

// 3. 端點
var orders = app.MapGroup("/api/orders");

orders.MapGet("/", (OrderService s, int page = 1) => s.List(page));

orders.MapGet("/{id:int}", Results<Ok<Order>, NotFound> (int id, OrderService s) =>
    s.Find(id) is { } order
        ? TypedResults.Ok(order)
        : TypedResults.NotFound());

orders.MapPost("/", (CreateOrder input, OrderService s) =>
{
    var order = s.Create(input);
    return TypedResults.Created($"/api/orders/{order.Id}", order);
});

app.Run();

public record CreateOrder(
    [Required, StringLength(50)] string User,
    [Range(1, 100)] int Qty);
```

參數從哪裡來，框架會自己判斷：

| 參數 | 來源 |
|---|---|
| 名稱和路徑裡的 `{id}` 一樣 | 網址路徑 |
| 簡單的型別（`int page`） | 查詢字串 `?page=2` |
| 註冊過的服務（`OrderService`） | 相依注入 |
| 其他類別、record | JSON body |

輸入不對時，不用寫任何程式就會回 400，而且說明是哪個欄位：

```json
{
  "title": "One or more validation errors occurred.",
  "status": 400,
  "errors": {
    "User": ["The User field is required."],
    "Qty": ["The field Qty must be between 1 and 100."]
  }
}
```

::: danger 型別不是 public，就不會檢查
`record CreateOrder(…)` 沒寫 `public`，`[Required]` 完全不會執行，空的資料直接進到你的程式，**而且沒有任何警告**。
輸入用的型別一律寫 `public record`，並且送一次錯的資料，確認真的有回 400。
:::

## 二、相依注入：生命週期

不自己 `new`，而是在建構式說「我需要什麼」，由框架給：

```csharp
class OrderService(AppDbContext db, ILogger<OrderService> logger)
{
    // db、logger 會自動帶入
}
```

| 註冊方式 | 什麼時候建立新的 | 適合 |
|---|---|---|
| `AddTransient` | 每次要都給新的 | 沒有狀態的小工具 |
| `AddScoped` | **每個請求**一個，同一個請求裡共用 | 大部分的服務、`DbContext` |
| `AddSingleton` | 整個程式只有一個 | 快取、設定 |

### 陷阱：Singleton 裡面用了 Scoped

```csharp
builder.Services.AddSingleton<ReportCache>();   // 建構式要求 AppDbContext（Scoped）
```

`ReportCache` 永遠活著，它拿到的 `DbContext` 也就**跟著永遠活著**，被所有請求共用。`DbContext` 不能同時給兩個請求用，流量一大就出現奇怪的錯誤，或看到別人的資料。

| 環境 | 結果 |
|---|---|
| Development | 啟動就失敗：`Cannot consume scoped service … from singleton …` |
| **Production** | ❌ **正常啟動，默默地用錯** |

正式環境預設不檢查。讓兩邊一致：

```csharp
builder.Host.UseDefaultServiceProvider(o =>
{
    o.ValidateScopes = true;     // 檢查上面這個問題
    o.ValidateOnBuild = true;    // 忘記註冊的服務，啟動時就發現
});
```

Singleton 真的需要用到 Scoped 的東西時，每次自己開一個範圍：

```csharp
class ReportCache(IServiceScopeFactory scopes)
{
    public async Task RefreshAsync()
    {
        using var scope = scopes.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        // 用完就釋放
    }
}
```

## 三、middleware 的順序

請求由上往下經過每一層，回應再由下往上回去：

```csharp
app.Use(async (ctx, next) =>
{
    Console.WriteLine("進");      // 請求進來
    await next();                 // 交給下一層；不呼叫就到此為止
    Console.WriteLine("出");      // 回應出去
});
```

順序錯了不會有錯誤訊息，只是結果不對。建議的順序：

```csharp
app.UseForwardedHeaders();     // 前面有 nginx 時，最先還原真正的網址和 IP
app.UseExceptionHandler();     // 要包住後面全部，才接得到例外
app.UseStatusCodePages();
app.UseStaticFiles();          // 靜態檔案不用登入，放在驗證之前
app.UseCors();                 // 預檢請求沒有 token，一定要在驗證之前
app.UseAuthentication();       // 你是誰
app.UseAuthorization();        // 你能不能做
app.UseRateLimiter();
// 端點
```

| 順序錯了 | 看到的狀況 |
|---|---|
| CORS 在驗證之後 | 瀏覽器說 CORS 錯誤，其實是預檢被回 401 |
| 授權在驗證之前 | 有帶 token 還是一直 401 |
| 例外處理放在最後 | 前面幾層的例外沒人接 |

相關：[CORS](/frontend/cors)、[對外網址不要用 Request.Host 推斷](/pitfalls/request-host-public-url)、[JWT 驗證](/devops/jwt-validation)。

## 四、設定

來源有好幾個，**後面的會蓋掉前面的**：

1. `appsettings.json`
2. `appsettings.{環境}.json`
3. User Secrets（只有 Development）
4. 環境變數
5. 命令列參數

環境變數用**兩個底線**代表一層：`Mail:Port` 寫成 `Mail__Port`。在 Docker 裡就是這樣設定：

```yaml
environment:
  ASPNETCORE_ENVIRONMENT: Production
  Mail__Host: smtp.example.com
  ConnectionStrings__Default: ${DB_CONNECTION}
```

### 對應到類別，啟動時就檢查

```csharp
class MailOptions
{
    [Required] public string Host { get; set; } = "";
    [Range(1, 65535)] public int Port { get; set; }
}

builder.Services.AddOptions<MailOptions>()
    .BindConfiguration("Mail")
    .ValidateDataAnnotations()
    .ValidateOnStart();          // 有問題就不要啟動
```

```csharp
class Mailer(IOptions<MailOptions> options) { /* options.Value.Host */ }
```

設定錯了，程式一啟動就會說清楚，不會等到半夜第一次寄信才壞：

```
OptionsValidationException: DataAnnotation validation failed for 'MailOptions'
members: 'Port' with the error: 'The field Port must be between 1 and 65535.'.
```

密碼不要寫在 `appsettings.json`，它會進 Git。本機用 `dotnet user-secrets set "Mail:Password" "…"`，正式環境用環境變數。

## 五、錯誤處理

有了 `AddProblemDetails()` 加 `UseExceptionHandler()`，沒接住的例外會變成：

```json
{ "title": "An error occurred while processing your request.",
  "status": 500, "traceId": "00-1a62560f17a9b955…" }
```

例外的訊息（可能包含連線字串）只寫在 log，不會傳給使用者。使用者回報 `traceId`，就能在 log 裡找到同一次請求。見 [Log 管理](/devops/logging)。

用例外處理「意外」，用回傳值處理「預期中的狀況」。找不到訂單是預期中的，回 `NotFound()` 就好，不要丟例外。

## 六、背景工作

```csharp
class CleanupWorker(IServiceScopeFactory scopes, ILogger<CleanupWorker> logger)
    : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(10));
        while (await timer.WaitForNextTickAsync(ct))
        {
            try
            {
                using var scope = scopes.CreateScope();
                // 做事
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                logger.LogError(ex, "清理失敗，十分鐘後再試");
            }
        }
    }
}
```

::: danger 沒接住的例外會讓整個網站關掉
背景工作丟出例外，預設行為是 `StopHost`：**整個程式停止**，不是只有這個工作。迴圈裡面一定要 `try / catch`。
:::

同時跑兩個以上的執行個體時，每一個都會各跑一份背景工作。要只跑一次，得用資料庫鎖或排程服務。

## 七、放進 Docker

- 官方映像（.NET 8 起）預設聽 **8080**，不是 80
- 加一個 `/healthz` 給健康檢查用：`app.MapGet("/healthz", () => "ok")`
- 收到停止通知時，會先等處理中的請求做完，預設最多 30 秒。但 `docker stop` 只等 **10 秒**，要在 compose 設 `stop_grace_period: 35s`

Dockerfile 的寫法見 [Dockerfile 指令速查](/devops/dockerfile)。

## 參考資料

- [Microsoft Learn：Minimal APIs quick reference](https://learn.microsoft.com/en-us/aspnet/core/fundamentals/minimal-apis?view=aspnetcore-11.0)
- [C# 語法：給寫過 TypeScript 的人](/languages/csharp/basics)
- [容器起不來怎麼查](/devops/container-debugging)

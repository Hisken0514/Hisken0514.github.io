---
title: C# 語法：給寫過 TypeScript 的人
order: 1
date: 2026-12-25
tags: [csharp, dotnet, record, linq, async, await, nullable, decimal, datetime, pattern-matching]
summary: 會 TypeScript 的話，大部分語法一看就懂。要特別注意三個不一樣的地方：型別在執行時也存在、LINQ 是用到才執行、非同步一定要 await 到底，不能用 .Result。
decideTitle: 決策速查：這時候用哪個？
decide:
  - { q: "傳來傳去的資料（DTO）", a: "record" }
  - { q: "有狀態、有行為的物件", a: "class" }
  - { q: "金額", a: "decimal，不要用 double" }
  - { q: "時間", a: "DateTimeOffset；只有日期用 DateOnly" }
  - { q: "可能找不到", a: "FirstOrDefault，再檢查 null" }
  - { q: "等待非同步的結果", a: "await，絕對不要 .Result 或 .Wait()" }
---

# C# 語法：給寫過 TypeScript 的人

> 範例在 .NET 10 執行過。想快速試一段程式，存成 `hello.cs`，直接 `dotnet run hello.cs`，不用建專案。

## 一、對照表

| | TypeScript | C# |
|---|---|---|
| 變數 | `const x = 1` | `var x = 1;`（可以改值） |
| 函式 | `const f = (a: number) => a * 2` | `int F(int a) => a * 2;` |
| 字串插值 | `` `你好 ${name}` `` | `$"你好 {name}"` |
| 陣列 | `number[]`、`[1, 2, 3]` | `int[]`、`List<int>`、`[1, 2, 3]` |
| 展開 | `[0, ...arr]` | `[0, .. arr]` |
| 最後一個 | `arr.at(-1)` | `arr[^1]` |
| 物件型別 | `type User = { id: number }` | `record User(int Id);` |
| 複製並修改 | `{ ...user, name: 'bob' }` | `user with { Name = "bob" }` |
| 可能沒有值 | `string \| null` | `string?` |
| 沒有就用預設值 | `x ?? 1`、`x?.y` | 一樣 |
| 找、篩選、轉換 | `find`、`filter`、`map` | `FirstOrDefault`、`Where`、`Select` |
| 非同步 | `Promise<T>` | `Task<T>` |

最大的不同：TypeScript 的型別編譯後就消失，**C# 的型別在執行時還在**。反序列化 JSON 時型別不對會直接丟例外，不會讓錯的資料默默混進來。

## 二、record、class、struct

```csharp
record Order(int Id, string User, decimal Total);

var a = new Order(1, "amy", 100m);
var b = a with { Total = 120m };         // 複製一份，改一個欄位

Console.WriteLine(b);
// Order { Id = 1, User = amy, Total = 120 }
Console.WriteLine(a == new Order(1, "amy", 100m));   // True，比內容
```

| | `record` | `class` | `struct` |
|---|---|---|---|
| 指定給另一個變數 | 同一個物件 | 同一個物件 | **複製一份** |
| `==` 比什麼 | **內容** | 是不是同一個 | 要自己定義 |
| 用在 | API 的輸入輸出、設定值 | 服務、有狀態的東西 | 座標、顏色這種很小的值 |

::: warning record 裡面有 List 時，內容一樣也不相等
比較是一個欄位一個欄位比，`List` 比的是「是不是同一個」。
`new Cart("amy", ["a"]) == new Cart("amy", ["a"])` 是 `False`。
:::

## 三、null

專案開啟 `<Nullable>enable</Nullable>`（新專案預設）之後，`string` 代表**不會是 null**，可能是 null 要寫 `string?`，沒檢查就用會有警告：

```csharp
string? name = null;
int length = name?.Length ?? 0;     // 0
name ??= "匿名";                     // 是 null 才指定
```

這只是**編譯時的提醒**，執行時不會擋。從 JSON 或資料庫來的資料，還是可能把 null 放進 `string`。

`!` 是「我保證不是 null」，用錯了就是 `NullReferenceException`。能不用就不用。

類別的欄位一定要給值時，加上 `required`，忘了給就無法編譯：

```csharp
class CreateUser
{
    public required string Email { get; init; }   // init：建立之後不能改
    public string? Phone { get; init; }
}
```

## 四、switch 運算式

比一連串 `if` 好讀，還能直接看物件裡面的值：

```csharp
string Label(object x) => x switch
{
    Order { Total: > 100 } => "大單",
    Order { User: "amy" }  => "amy 的",
    Order                  => "一般",
    null                   => "空",
    _                      => "不認識",      // 其他
};
```

由上往下比對，第一個符合的就用，所以條件嚴格的放前面。

## 五、LINQ

```csharp
var top = orders
    .Where(o => o.Total > 40)
    .OrderByDescending(o => o.Total)
    .Select(o => new { o.Id, o.Total })
    .ToList();

foreach (var g in orders.GroupBy(o => o.User))
    Console.WriteLine($"{g.Key} {g.Sum(o => o.Total)}");
```

### 用到才會執行

和 JavaScript 的 `filter` 最大的不同：`Where`、`Select` **只是記下要做什麼**，要到 `ToList()`、`Count()`、`foreach` 才真的跑，而且**每用一次就重跑一次**：

```csharp
var list = new List<int> { 1, 2, 3 };
var query = list.Where(x => x > 1);   // 還沒執行
list.Add(4);
query.Count();                        // 3，包含後來才加的 4
query.Count();                        // 又重新檢查了一次全部
```

如果來源是資料庫，就等於**查了兩次**。結果要用超過一次，先 `.ToList()`。

### 找一筆

| 方法 | 找不到 | 超過一筆 |
|---|---|---|
| `First` | 丟例外 | 拿第一筆 |
| `FirstOrDefault` | `null`（數字是 `0`） | 拿第一筆 |
| `Single` | 丟例外 | **丟例外** |

「理論上只會有一筆」時用 `Single`，資料有問題會馬上知道。

## 六、async / await

```csharp
async Task<User?> GetUserAsync(int id, CancellationToken ct)
{
    using var res = await http.GetAsync($"/users/{id}", ct);
    res.EnsureSuccessStatusCode();
    return await res.Content.ReadFromJsonAsync<User>(ct);
}

// 兩個同時進行：200 ms。一個一個 await 是 400 ms
var results = await Task.WhenAll(GetUserAsync(1, ct), GetUserAsync(2, ct));
```

::: danger 不要用 .Result 或 .Wait()
它會讓目前的執行緒**停在那裡空等**。執行緒數量有限，全部都在等的時候，就沒有人能處理新的請求了。

同樣是 200 個各等 0.1 秒的工作，實測：

| 寫法 | 全部完成 |
|---|---|
| `await` | **0.1 秒** |
| `.Wait()` | **47 秒** |

網站平常沒事，流量一大就整個卡住、CPU 卻很低，通常就是這個原因。
:::

其他要注意的：

- **忘記 `await`**：例外會默默消失，看起來像什麼事都沒發生。編譯器會有 CS4014 警告，不要忽略
- **不要寫 `async void`**：外面抓不到它的例外，會讓**整個程式結束**。一律回傳 `Task`
- `CancellationToken` 一路往下傳，使用者關掉網頁時，後面的查詢才會跟著停

逾時、限制同時數量、`await` 前後資料被改掉的處理方式，見 [C# 非同步實務](/languages/csharp/async)。

## 七、using：用完自動釋放

檔案、資料庫連線、HTTP 回應這類東西，用完要還回去。加上 `using`，離開大括號時會自動處理，就算中途出錯也一樣：

```csharp
using var file = File.OpenRead("data.csv");
// 離開這個範圍就會自動關閉
```

`HttpClient` 是例外：**不要每次都 new 一個**，會把連線用完。在 ASP.NET Core 用 `IHttpClientFactory`。

## 八、數字和日期

```csharp
0.1 + 0.2       // 0.30000000000000004（double）
0.1m + 0.2m     // 0.3（decimal）
7 / 2           // 3 ⚠️ 兩個整數相除，小數會丟掉
7 / 2.0         // 3.5
Math.Round(2.5) // 2 ⚠️ 預設是「四捨六入五取偶」
Math.Round(2.5, MidpointRounding.AwayFromZero)   // 3
```

- 金額一律用 `decimal`，數字後面加 `m`
- `int` 相加超過 21 億會**變成負數**，而且沒有錯誤。會一直累積的數字用 `long`

| 型別 | 用在 |
|---|---|
| `DateTimeOffset` | 時間點，帶著時區的差距。**預設用這個** |
| `DateOnly` | 生日、到期日 |
| `DateTime` | 舊程式。它不一定知道自己是哪個時區（`Kind` 是 `Unspecified`），很容易差 8 小時 |

存進 PostgreSQL 時的對應見 [PostgreSQL 資料型別](/database/postgresql-data-types)。

## 九、JSON

```csharp
JsonSerializer.Serialize(order);
// {"Id":1,"User":"amy","Total":100}
JsonSerializer.Serialize(order, JsonSerializerOptions.Web);
// {"id":1,"user":"amy","total":100}
```

::: warning 欄位全部變成 0 和 null
自己呼叫 `JsonSerializer` 時，預設**分大小寫**。JSON 是 `"id"`、屬性是 `Id`，對不上也不會報錯，只會拿到預設值。
加上 `JsonSerializerOptions.Web` 就好。ASP.NET Core 的 API 已經是這個設定，不用處理。
:::

## 參考資料

- 以上結果在 .NET SDK 10.0 執行
- [TypeScript 基本語法](/languages/typescript/basics)
- [JavaScript 資料處理](/languages/javascript/data-processing)

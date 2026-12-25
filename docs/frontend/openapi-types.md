---
title: 從 OpenAPI 產生 TypeScript 型別：後端改了，前端馬上知道
date: 2026-12-25
tags: [openapi, swagger, typescript, openapi-typescript, openapi-fetch, codegen, fastapi, asp.net core, react-query, api, 型別]
summary: 後端框架會產生一份描述所有 API 的 OpenAPI 文件，前端用工具轉成 TypeScript 型別，就不用自己手寫，後端改名時編譯會直接失敗。ASP.NET Core 要先把數字設成 Strict、enum 設成字串，不然型別會變成 number | string。型別只在編譯時有用，不會檢查實際收到的資料。
decideTitle: 決策速查：API 的型別怎麼來？
decide:
  - { q: "後端是 C#、Python 等其他語言", a: "OpenAPI 產生" }
  - { q: "前後端都是 TypeScript、同一個 repo", a: "直接共用型別或 tRPC，不用 OpenAPI" }
  - { q: "產生出來的數字是 number | string", a: "ASP.NET Core 設 NumberHandling = Strict" }
  - { q: "資料來自外部、不能信任", a: "再用 Zod 檢查一次" }
---

# 從 OpenAPI 產生 TypeScript 型別：後端改了，前端馬上知道

前端手寫 API 的型別，問題是**沒有人保證它是對的**。後端把 `customer` 改名成 `customer_name`，前端的型別還是舊的，編譯會過，上線後畫面變成 `undefined`。

改成由後端產生：

```mermaid
%%{init: {"htmlLabels": false, "flowchart": {"wrappingWidth": 400}}}%%
flowchart TB
  A[後端程式的型別] --> B[OpenAPI 文件 openapi.json]
  B --> C[schema.d.ts]
  C --> D[前端呼叫 API 時檢查]
```

## 一、後端：把型別寫清楚

產生出來的東西好不好，完全看後端寫得夠不夠清楚。

### FastAPI

預設就有，網址是 `/openapi.json`。**一定要寫回傳型別**：

```python
@app.get("/orders/{order_id}", responses={404: {"description": "找不到"}})
def get_order(order_id: int) -> Order: ...

@app.get("/stats")
def stats():                  # ❌ 沒寫回傳型別，前端拿到的是 unknown
    return {"count": 1}
```

### ASP.NET Core

.NET 9 以後內建（套件 `Microsoft.AspNetCore.OpenApi`），網址是 `/openapi/v1.json`。預設值有兩個地方對 TypeScript 不友善，要先改：

```csharp
builder.Services.ConfigureHttpJsonOptions(o =>
{
    o.SerializerOptions.NumberHandling = JsonNumberHandling.Strict;
    o.SerializerOptions.Converters.Add(new JsonStringEnumConverter());
});
builder.Services.AddOpenApi();

var app = builder.Build();
if (app.Environment.IsDevelopment()) app.MapOpenApi();
```

| C# | 預設產生的型別 | 改過之後 |
|---|---|---|
| `int Id` | `number \| string` | `number` |
| `decimal Price` | `number \| string` | `number` |
| `enum Status` | `number`，不知道 0、1 是什麼 | `"Pending" \| "Paid"` |

原因是 ASP.NET Core 預設也接受用字串寫的數字（`"123"`），所以文件老實地寫成兩種都可以。

用 Controller 的話，同樣的設定要寫在 `AddControllers().AddJsonOptions(…)`。設成 Strict 之後，對方用字串傳數字（`"id": "3"`）會得到 `400`，已經上線的 API 要先確認沒有人這樣傳。

Minimal API 的回傳用 `TypedResults`，文件才會知道有哪些可能：

```csharp
app.MapGet("/orders/{id}", async Task<Results<Ok<Order>, NotFound>> (int id, ShopDb db) =>
    await db.Orders.FindAsync(id) is { } order
        ? TypedResults.Ok(order)
        : TypedResults.NotFound());
```

## 二、前端：產生型別

```bash
npx openapi-typescript@7 http://localhost:8000/openapi.json -o src/api/schema.d.ts
```

::: warning 專案用 TypeScript 7 時，用 npx 執行，不要裝進專案
`openapi-typescript` 目前要求 TypeScript 5，安裝時會出現 `ERESOLVE`。用 `npx` 執行時它會用自己的版本，產生出來的檔案在 TypeScript 7 可以正常使用。
:::

產生的檔案只有型別，**不會增加打包的大小**：

```ts
Order: {
  id: number
  customer: string
  amount: string
  status: 'pending' | 'paid'
  note?: string | null
  created_at: string
}
```

## 三、呼叫 API

搭配 `openapi-fetch`，它是一層很薄的 `fetch`，網址、參數、內容、回傳都有型別：

```ts
// src/api/client.ts
import createClient from 'openapi-fetch'
import type { components, paths } from './schema'

export type Order = components['schemas']['Order']
export const api = createClient<paths>({ baseUrl: '/api' })
```

```ts
export async function getOrder(id: number): Promise<Order | null> {
  const { data, response } = await api.GET('/orders/{order_id}', {
    params: { path: { order_id: id } },
  })
  if (response.status === 404) return null
  if (!data) throw new Error(`HTTP ${response.status}`)
  return data
}
```

它**不會因為 4xx、5xx 丟出例外**，要自己檢查。用 `if (!data)` 判斷，不要用 `if (error)`：後端的文件沒有寫錯誤內容的格式時，`error` 可能是 `undefined`，TypeScript 也會提醒你 `data` 還是有可能不存在。

寫錯的地方，編譯時就會知道：

| 寫錯 | 錯誤訊息 |
|---|---|
| `order_id: 'abc'` | `Type 'string' is not assignable to type 'number'` |
| 少了必填的 `amount` | `Type '{ customer: string; }' is not assignable to …` |
| `status: 'shipped'` | `Type '"shipped"' is not assignable to type '"paid" \| "pending" \| …'` |
| 網址打錯 `/order` | `Expected 2 arguments, but got 1`，看不出是網址錯，要記一下 |

**後端把 `customer` 改名之後**，重新產生一次型別，所有用到的地方都會變紅：

```
src/orders.ts(13,41): error TS2339: Property 'customer' does not exist on type '{ id: number; customer_name: string; …'
```

### 搭配 TanStack Query

```tsx
import createClient from 'openapi-react-query'

const $api = createClient(api)

function Orders() {
  const { data, isPending } = $api.useQuery('get', '/orders', {
    params: { query: { status: 'paid' } },
  })
  if (isPending) return <p>載入中…</p>
  return <ul>{data?.map((o) => <li key={o.id}>{o.customer}</li>)}</ul>
}
```

`queryKey` 會自動用方法、網址、參數組成。[TanStack Query](/frontend/tanstack-query) 的其他設定都一樣可以用。

## 四、型別不等於檢查

產生的型別在執行時**不存在**。伺服器實際回了別的東西，TypeScript 不會發現：

- `created_at` 的型別是 `string`，不是 `Date`，要自己轉換
- `amount` 是 `string`：FastAPI 會把 `Decimal` 用字串傳，才不會失去精確度（C# 的 `decimal` 則是數字）。不要直接拿來加減，見[金額的處理](/languages/javascript/data-processing)
- 前端已經更新、後端還沒部署（或相反）的那段時間，兩邊的格式可能不同

自己的後端，相信文件就好。外部的 API、很重要的資料（付款結果），再用 [Zod](/languages/typescript/practical) 檢查一次。

## 五、讓它不會過期

產生的檔案要 commit 進 Git，這樣 PR 裡看得到 API 改了什麼。然後在 CI 檢查有沒有忘記重新產生：

```json
{
  "scripts": {
    "api:types": "npx openapi-typescript@7 openapi.json -o src/api/schema.d.ts"
  }
}
```

```yaml
- run: npx openapi-typescript@7 openapi.json -o src/api/schema.d.ts
- run: git diff --exit-code src/api/schema.d.ts    # 有差別就失敗
- run: npx tsc --noEmit
```

`openapi.json` 由後端的 CI 產生。FastAPI 不用啟動伺服器就能輸出：

```bash
python -c "import json, main; print(json.dumps(main.app.openapi(), ensure_ascii=False))" > openapi.json
```

### 後端怎麼改才不會弄壞前端

| 改動 | 安全嗎 |
|---|---|
| 回應多一個欄位 | ✅ |
| 請求多一個**選填**的欄位 | ✅ |
| 刪除、改名欄位 | ❌ 先加新的，前端都換掉之後再刪舊的 |
| 選填變必填 | ❌ |
| enum 多一個值 | ⚠️ 前端的 `switch` 可能沒有處理到 |

使用者的瀏覽器可能還開著昨天的網頁，所以就算前後端一起部署，也要相容一段時間。

## 參考資料

- [Microsoft Learn：Include OpenAPI metadata in an ASP.NET Core app](https://learn.microsoft.com/en-us/aspnet/core/fundamentals/openapi/include-metadata?view=aspnetcore-10.0)（數字、enum、`TypedResults` 的規則）
- 前端的部分用 openapi-typescript 7.13、openapi-fetch 0.17、openapi-react-query 0.5、TypeScript 7.1、FastAPI 0.168 實際測試。ASP.NET Core 的 JSON 設定和 `TypedResults` 用 .NET 10 執行過；`AddOpenApi()` 依照文件，沒有實際執行，表格裡的型別是用文件描述的格式產生的
- [FastAPI：用型別寫 API](/languages/python/fastapi)
- [ASP.NET Core 基礎](/languages/csharp/aspnet-core)
- [TypeScript 實務應用](/languages/typescript/practical)

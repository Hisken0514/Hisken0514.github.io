---
title: HTTP 方法與狀態碼：API 該回什麼
date: 2026-12-25
tags: [http, rest, api, status-code, idempotent, "401", "403", "404", "422", "500", retry]
summary: 方法決定「這個動作能不能放心重送」，狀態碼決定「該由誰處理這個問題」。4xx 是呼叫的人要改，5xx 是伺服器要修；401 是沒登入、403 是沒權限、422 是格式對但內容不合規則。
decideTitle: 決策速查：這種情況回哪個？
decide:
  - { q: "沒登入，或 token 過期", a: "401" }
  - { q: "登入了，但沒有權限", a: "403（不想讓人知道資料存在就回 404）" }
  - { q: "欄位驗證失敗", a: "422 或 400，附上每個欄位的錯誤" }
  - { q: "資料被別人改過、名稱重複", a: "409" }
  - { q: "新增成功", a: "201，附上新資料" }
  - { q: "刪除成功，沒有內容要回", a: "204" }
  - { q: "短時間呼叫太多次", a: "429 + Retry-After" }
---

# HTTP 方法與狀態碼：API 該回什麼

## 一、方法：重點是「能不能重送」

| 方法 | 用途 | 會改資料嗎 | 重送安全嗎（冪等） |
|---|---|---|---|
| `GET` | 讀取 | ❌ 不可以 | ✅ |
| `POST` | 新增、執行動作 | 會 | ❌ 送兩次可能多一筆 |
| `PUT` | 整筆取代 | 會 | ✅ 送幾次結果都一樣 |
| `PATCH` | 改部分欄位 | 會 | 看設計（`+1` 就不是） |
| `DELETE` | 刪除 | 會 | ✅ 刪第二次，結果還是「沒有了」 |
| `HEAD` | 只要標頭，不要內容 | ❌ | ✅ |
| `OPTIONS` | 詢問支援什麼、[CORS 預檢](/frontend/cors) | ❌ | ✅ |

**冪等**（idempotent）：同一個請求送一次和送十次，伺服器最後的狀態相同。

這個性質很實用：網路斷掉、逾時的時候，你**不知道伺服器有沒有收到**。冪等的請求可以直接重送，`POST` 不行。

::: danger GET 不能改資料
瀏覽器預先載入、搜尋引擎、聊天軟體的連結預覽，都會自動對網址發 `GET`。
`GET /users/5/delete` 這種設計，資料會被機器人刪光。而且 `GET` 沒有 CSRF 保護。
:::

### POST 要怎麼避免重複

- 前端：送出後把按鈕停用
- 後端：讓前端每次操作產生一個 ID，重複的 ID 直接回上一次的結果

```ts
await fetch('/api/orders', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'Idempotency-Key': crypto.randomUUID(),   // 重試時用「同一個」值
  },
  body: JSON.stringify(order),
})
```

後端把 `Idempotency-Key` 存進有 `UNIQUE` 的欄位，第二次寫入就會失敗，再回傳第一次的結果。光靠前端停用按鈕擋不住網路重送。

### PUT 和 PATCH

```http
PUT /users/5            整筆取代，沒寫的欄位會被清掉
{ "name": "小明", "email": "a@example.com", "phone": null }

PATCH /users/5          只改有寫的欄位
{ "phone": "0912345678" }
```

## 二、狀態碼：先看第一個數字

| 開頭 | 意思 | 誰要處理 |
|---|---|---|
| `2xx` | 成功 | — |
| `3xx` | 去別的地方拿 | 瀏覽器自動處理 |
| `4xx` | **請求有問題** | 呼叫的人，原封不動重送還是會失敗 |
| `5xx` | **伺服器有問題** | 後端，稍後重試可能會成功 |

::: warning 不要全部回 200
`200 { "success": false, "error": "…" }` 會讓監控、快取、重試機制全部失效：錯誤率看起來永遠是 0，CDN 還可能把錯誤快取起來。用狀態碼表達成敗，內容再放細節。
:::

### 2xx

| 狀態碼 | 用在 |
|---|---|
| `200 OK` | 一般成功，有內容 |
| `201 Created` | 新增成功，附上新資料和 `Location` |
| `202 Accepted` | 已收下，還在背景處理（產生報表、轉檔） |
| `204 No Content` | 成功，沒有內容。前端**不要**再呼叫 `res.json()`，會解析失敗 |

### 3xx

| 狀態碼 | 用在 |
|---|---|
| `301` / `308` | 永久搬家。瀏覽器會**記住**，設錯很難收回 |
| `302` / `307` | 暫時轉到別處 |
| `303` | 處理完表單後，導去結果頁 |
| `304` | 內容沒變，用快取。見 [HTTP 快取](/frontend/http-caching) |

轉址會不會改變方法，實測 `POST` 帶內容的結果：

| 狀態碼 | 轉址後 |
|---|---|
| `301`、`302`、`303` | 變成 **`GET`，內容不見了** |
| `307`、`308` | 維持 `POST`，內容也保留 |

常見的坑：前端把 API 網址寫成 `http://`，nginx 用 `301` 轉到 `https`，後端收到的 `POST` 就變成沒有內容的 `GET`。

### 4xx

| 狀態碼 | 意思 | 例子 |
|---|---|---|
| `400` | 請求格式錯誤，看不懂 | JSON 少一個括號 |
| `401` | **不知道你是誰** | 沒帶 token、token 過期 |
| `403` | **知道你是誰，但不准** | 一般使用者打開管理頁 |
| `404` | 沒有這個東西 | 訂單不存在，或不想透露它存在 |
| `405` | 網址對，方法不對 | 對只能讀的網址送 `POST` |
| `409` | 和目前的狀態衝突 | 帳號已存在、[版本不符](/database/postgresql-transactions-locks) |
| `413` | 內容太大 | 超過 nginx 的 `client_max_body_size` |
| `415` | 不支援這種格式 | 忘了加 `Content-Type: application/json` |
| `422` | 格式對，但內容不合規則 | 信箱格式錯誤、數量是負的 |
| `429` | 太頻繁 | [限流](/devops/rate-limiting)，附上 `Retry-After` |

`401` 的英文是 Unauthorized，容易誤會成「沒有權限」，它真正的意思是「還沒證明身分」。前端看到 `401` 導去登入，看到 `403` 顯示「沒有權限」。**`403` 不要導去登入頁**，登入再多次還是沒權限，會變成無限循環。

### 5xx

| 狀態碼 | 意思 | 先查哪裡 |
|---|---|---|
| `500` | 程式出錯 | 應用程式的 log |
| `502` | nginx 連不到後端，或後端回了看不懂的東西 | 後端有沒有啟動、port 對不對 |
| `503` | 暫時不提供服務 | 維護中、過載 |
| `504` | 後端太慢，nginx 等不下去 | 慢查詢、`proxy_read_timeout` |

`502` 和 `504` 都是 nginx 回的，不是你的程式回的，所以在應用程式的 log 裡找不到。

## 三、錯誤內容要長怎樣

狀態碼給程式看，內容給人看。整個專案統一格式，前端才能寫一份共用的處理：

```json
{
  "type": "https://example.com/errors/validation",
  "title": "資料驗證失敗",
  "status": 422,
  "errors": {
    "email": ["格式不正確"],
    "quantity": ["必須大於 0"]
  },
  "traceId": "00-4bf92f3577b34da6"
}
```

這是標準的 Problem Details 格式（`Content-Type: application/problem+json`），ASP.NET Core 等框架內建支援。
`traceId` 很實用：使用者回報時附上它，就能直接在 log 裡找到那一次請求。

::: danger 不要把內部錯誤直接回給前端
資料庫錯誤訊息、檔案路徑、stack trace 都會洩漏系統資訊。完整內容寫進 log，回應只給 `traceId` 和一句看得懂的話。
:::

## 四、前端怎麼處理

```ts
class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: { title?: string; errors?: Record<string, string[]> },
  ) {
    super(body.title ?? `HTTP ${status}`)
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init)
  if (res.status === 204) return undefined as T      // 沒有內容，不能解析
  const isJson = res.headers.get('content-type')?.includes('json')
  const body = isJson ? await res.json() : {}        // 502 可能是 nginx 的 HTML
  if (!res.ok) throw new ApiError(res.status, body)
  return body as T
}
```

| 狀態 | 前端的反應 |
|---|---|
| `401` | 清掉登入狀態，導去登入頁，記住原本的網址 |
| `403` | 顯示沒有權限，不要重試 |
| `404` | 顯示找不到，提供回列表的連結 |
| `409` | 提示資料已被修改，請重新載入 |
| `422` | 把錯誤顯示在對應的欄位旁邊 |
| `429` | 等 `Retry-After` 的秒數再試 |
| `5xx`、連線失敗 | `GET` 自動重試幾次（間隔逐漸拉長），`POST` 讓使用者決定 |

```ts
// TanStack Query：4xx 重試也沒用，只重試伺服器錯誤和斷線
new QueryClient({
  defaultOptions: {
    queries: {
      retry: (count, error) =>
        !(error instanceof ApiError && error.status < 500) && count < 3,
    },
  },
})
```

## 參考資料

- [MDN：HTTP response status codes](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status)
- [CORS 完整說明](/frontend/cors)、[HTTP 快取](/frontend/http-caching)
- [nginx 安裝與反向代理基礎](/devops/nginx-basics)（502、504、413 的處理）

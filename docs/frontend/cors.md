---
title: CORS 完整說明：為什麼被擋、該怎麼設定
date: 2026-12-25
tags: [cors, preflight, origin, credentials, cookie, nginx, express, aspnetcore, fetch]
summary: CORS 是瀏覽器的規則，要由「被呼叫的那台伺服器」用回應標頭允許，前端改什麼都沒用。帶 JSON 或自訂標頭會先送 OPTIONS 預檢；要帶 Cookie 就不能用萬用字元，要列出明確的來源。最省事的做法是用反向代理讓前後端同源，就完全不需要 CORS。
decideTitle: 決策速查：看到這種狀況怎麼辦？
decide:
  - { q: "No 'Access-Control-Allow-Origin' header is present", a: "後端沒設定，或後端其實是報錯了" }
  - { q: "… is not allowed by Access-Control-Allow-Headers", a: "把那個標頭加進後端的允許清單" }
  - { q: "preflight … does not have HTTP ok status", a: "登入檢查擋掉了 OPTIONS，要放行" }
  - { q: "must not be the wildcard '*'", a: "帶 Cookie 時要寫明確的來源" }
  - { q: "Postman 可以，瀏覽器不行", a: "正常，CORS 只有瀏覽器會執行" }
  - { q: "前後端都是自己的", a: "用反向代理變成同源，不用設 CORS" }
---

# CORS 完整說明：為什麼被擋、該怎麼設定

> 錯誤訊息和行為都用 Chromium 實際跑過，後端設定在 Express、ASP.NET Core 10、nginx 測試過。

## 一、CORS 在擋什麼

瀏覽器有「同源政策」：A 網站的 JavaScript **不能讀取** B 網站的回應。不然你登入著網路銀行，隨便打開一個惡意網頁，它就能用你的身分去讀你的帳戶資料。

CORS（跨來源資源共用）是這條規則的**例外申請**：B 網站在回應裡加上標頭，表示「我同意讓 A 讀取」。

三個最常被誤會的地方：

| 誤會 | 實際上 |
|---|---|
| 是前端的錯，前端要改 | 要由**被呼叫的伺服器**加標頭，前端沒辦法自己允許自己 |
| 被擋代表請求沒有送出去 | 簡單請求**已經送到伺服器、也執行了**，只是瀏覽器不讓 JS 讀結果 |
| CORS 可以保護 API | 只有瀏覽器會遵守。`curl`、Postman、其他後端都不受影響 |

> CORS 保護的是「使用者」，不是「伺服器」。API 的安全要靠登入驗證和權限檢查。

## 二、什麼算不同來源

協定、網域、port 三個都相同才是同源：

| 從 `https://app.example.com` 呼叫 | 同源嗎 |
|---|---|
| `https://app.example.com/api` | ✅ |
| `http://app.example.com` | ❌ 協定不同 |
| `https://api.example.com` | ❌ 子網域不同 |
| `https://app.example.com:8443` | ❌ port 不同 |
| `http://localhost:5173` → `http://localhost:3000` | ❌ port 不同，本機開發最常遇到 |

## 三、簡單請求與預檢

「一般 HTML 表單本來就能送出的請求」算簡單請求，直接送出。超出這個範圍，瀏覽器會先用 `OPTIONS` 問一次，叫做**預檢**（preflight）。

| | 簡單請求（全部符合） | 會觸發預檢（任一項） |
|---|---|---|
| 方法 | `GET`、`HEAD`、`POST` | `PUT`、`PATCH`、`DELETE` |
| `Content-Type` | `application/x-www-form-urlencoded`、`multipart/form-data`、`text/plain` | **`application/json`** |
| 其他標頭 | 沒有自己加 | `Authorization`、`X-CSRF-Token` 等 |

所以現在的前端 API 幾乎都會有預檢：

```mermaid
sequenceDiagram
  participant B as 瀏覽器
  participant S as api.example.com
  B->>S: OPTIONS /orders（要用 POST、帶 content-type）
  S-->>B: 204，允許的來源、方法、標頭
  Note over B: 檢查通過
  B->>S: POST /orders
  S-->>B: 200 + Access-Control-Allow-Origin
  Note over B: 再檢查一次，才把結果交給 JS
```

預檢可以用 `Access-Control-Max-Age` 快取。實測同一個請求在期限內送第二次，伺服器只收到 `POST`，沒有再收到 `OPTIONS`。

## 四、回應標頭

| 標頭 | 用在 | 說明 |
|---|---|---|
| `Access-Control-Allow-Origin` | 預檢、正式回應 | 允許的來源，只能寫**一個**，或 `*` |
| `Access-Control-Allow-Methods` | 預檢 | 允許的方法 |
| `Access-Control-Allow-Headers` | 預檢 | 允許的請求標頭 |
| `Access-Control-Allow-Credentials` | 預檢、正式回應 | 設 `true` 才能帶 Cookie |
| `Access-Control-Expose-Headers` | 正式回應 | JS 可以讀到哪些回應標頭 |
| `Access-Control-Max-Age` | 預檢 | 預檢結果快取幾秒 |
| `Vary: Origin` | 正式回應 | 依來源回不同內容時要加，避免快取拿錯 |

`Expose-Headers` 很容易漏掉。後端送了 `X-Total-Count: 42`，跨來源時前端讀到的是 `null`，要加上：

```http
Access-Control-Expose-Headers: X-Total-Count
```

## 五、帶 Cookie 的請求

跨來源時 `fetch` **預設不帶 Cookie**，兩邊都要明確同意：

```ts
await fetch('https://api.example.com/me', { credentials: 'include' })
```

```http
Access-Control-Allow-Origin: https://app.example.com
Access-Control-Allow-Credentials: true
Vary: Origin
```

- 帶 Cookie 時，`Allow-Origin`、`Allow-Headers`、`Allow-Methods`、`Expose-Headers` **都不能用 `*`**
- 有好幾個來源時，伺服器要比對白名單，再把「這次的來源」填回去

::: danger 不要把 Origin 原封不動回傳
`Access-Control-Allow-Origin: ${req.headers.origin}` 加上 `Allow-Credentials: true`，等於**允許任何網站**用使用者的身分讀你的 API。一定要先比對白名單。
:::

::: warning CORS 設對了，Cookie 還是可能不見
Cookie 要不要帶，還要看 `SameSite`。`app.example.com` 和 `api.example.com` 屬於同一個 site，`SameSite=Lax` 就可以；
完全不同的網域要 `SameSite=None; Secure`，而且很多瀏覽器會直接擋掉這種第三方 Cookie。前後端最好放在同一個主網域底下。
:::

## 六、錯誤訊息對照

瀏覽器的 JS 只會拿到 `TypeError: Failed to fetch`，**真正的原因要看 console**：

| console 訊息（節錄） | 原因 | 解法 |
|---|---|---|
| `No 'Access-Control-Allow-Origin' header is present` | 後端沒設定；**或後端回了 500，錯誤頁沒帶標頭** | 先用 `curl -i` 看後端實際回什麼 |
| `Request header field content-type is not allowed by Access-Control-Allow-Headers` | 沒允許這個標頭 | 加進 `Allow-Headers` |
| `Method PUT is not allowed by Access-Control-Allow-Methods` | 沒允許這個方法 | 加進 `Allow-Methods` |
| `Response to preflight request … does not have HTTP ok status` | `OPTIONS` 回了 401、404 | CORS 處理要放在登入檢查**之前** |
| `must not be the wildcard '*' when the request's credentials mode is 'include'` | 帶 Cookie 又用 `*` | 改成明確的來源 |
| `contains multiple values … but only one is allowed` | nginx 和後端**都加了**標頭 | 只留一邊 |
| `has a value 'https://app.example.com/' that is not equal to the supplied origin` | 設定的來源結尾多了斜線 | 拿掉斜線 |

用 `curl` 模擬預檢，可以排除瀏覽器快取的影響：

```bash
curl -i -X OPTIONS https://api.example.com/orders \
  -H 'Origin: https://app.example.com' \
  -H 'Access-Control-Request-Method: POST' \
  -H 'Access-Control-Request-Headers: content-type'
```

## 七、後端設定範例

### Express

```js
import cors from 'cors'

app.use(cors({
  origin: ['https://app.example.com', 'http://localhost:5173'],
  credentials: true,
  exposedHeaders: ['X-Total-Count'],
  maxAge: 600,
}))
// 登入檢查放在後面
app.use(requireLogin)
```

### ASP.NET Core

```csharp
builder.Services.AddCors(o => o.AddDefaultPolicy(p => p
    .WithOrigins("https://app.example.com")      // 結尾不要斜線
    .WithMethods("GET", "POST", "PUT", "DELETE")
    .WithHeaders("Content-Type", "X-CSRF-Token")
    .WithExposedHeaders("X-Total-Count")
    .AllowCredentials()
    .SetPreflightMaxAge(TimeSpan.FromMinutes(10))));

var app = builder.Build();
app.UseCors();               // 要在 UseAuthentication 之前
app.UseAuthentication();
app.UseAuthorization();
```

寫 `AllowAnyOrigin().AllowCredentials()` 的話，程式啟動時就會丟出例外，不讓你這樣設定。

### nginx

後端沒辦法改的時候，可以由 nginx 加：

```nginx
map $http_origin $cors_origin {
    default                      "";      # 不在白名單 → 空字串 → 不會送出標頭
    "https://app.example.com"    $http_origin;
    "https://admin.example.com"  $http_origin;
}

server {
    location /api/ {
        add_header Access-Control-Allow-Origin      $cors_origin always;
        add_header Access-Control-Allow-Credentials true always;
        add_header Access-Control-Allow-Methods     "GET, POST, PUT, PATCH, DELETE" always;
        add_header Access-Control-Allow-Headers     "Content-Type, Authorization, X-CSRF-Token" always;
        add_header Access-Control-Max-Age           600 always;
        add_header Vary                             Origin always;

        if ($request_method = OPTIONS) {
            return 204;
        }
        proxy_pass http://127.0.0.1:3000;
    }
}
```

`always` 很重要：沒有它，後端回 4xx、5xx 時就不會加標頭，前端只看得到 CORS 錯誤，看不到真正的錯誤內容。

## 八、更好的做法：讓前後端同源

前後端都是自己的，就用反向代理放在同一個網域，CORS、第三方 Cookie 的問題全部消失：

```nginx
server {
    server_name app.example.com;
    location /     { root /var/www/app; try_files $uri /index.html; }
    location /api/ { proxy_pass http://127.0.0.1:3000; }
}
```

本機開發用 Vite 的代理達到同樣效果，前端程式一律寫相對路徑 `/api/…`：

```ts
// vite.config.ts
export default defineConfig({
  server: {
    proxy: { '/api': 'http://localhost:3000' },
  },
})
```

真正需要 CORS 的是：API 要給別人的網站用、或前端和 API 一定要放在不同網域。

::: danger mode: 'no-cors' 不是解法
它只是讓錯誤訊息消失。拿到的回應是「不透明」的：狀態碼 `0`、內容空白，什麼都讀不到。
:::

## 參考資料

- [MDN：Cross-Origin Resource Sharing (CORS)](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS)
- [前端儲存與 Cookie 安全 Header](/frontend/storage-and-cookie-security)（`SameSite`、CSRF）
- [nginx 設定檔指令速查](/devops/nginx-directives)

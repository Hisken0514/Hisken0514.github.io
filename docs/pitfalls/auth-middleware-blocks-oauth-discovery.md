---
title: 登入檢查擋掉 /.well-known，OAuth discovery 被導去登入頁
date: 2026-12-25
tags: [oauth, oidc, middleware, well-known, discovery, mcp, aspnetcore, express, redirect]
summary: 「沒登入就導去登入頁」的 middleware 如果套用在所有路徑，OAuth 用戶端去抓 /.well-known 會拿到登入頁的 HTML，而且狀態碼還是 200。discovery 和換 token 的路徑本來就要公開，要放進白名單；給程式呼叫的路徑沒登入應該回 401，不要導頁。
decideTitle: 快速判斷：是不是被登入檢查擋住？
decide:
  - { q: "Unexpected token '<' … is not valid JSON", a: "期待 JSON 卻拿到 HTML，多半被導去登入頁" }
  - { q: "curl 看到 302，Location 是 /login", a: "路徑沒加進白名單" }
  - { q: "curl 看到 403，而且沒進到程式", a: "nginx 擋掉點開頭的路徑" }
  - { q: "API 沒登入時該回什麼", a: "401 + JSON，不要 302" }
---

# 登入檢查擋掉 /.well-known，OAuth discovery 被導去登入頁

::: danger 問題
自己的服務同時提供 OAuth 登入（給其他程式、MCP 用戶端串接）。用戶端一連線就失敗：

```
SyntaxError: Unexpected token '<', "<!doctype "... is not valid JSON
```

伺服器沒有任何錯誤紀錄，用瀏覽器登入後打開同一個網址又是正常的。
:::

## 環境

- 後端有一個「沒登入就導去 `/login`」的 middleware，套用在所有路徑
- 用 ASP.NET Core 10 和 Express 5 重現，其他框架道理相同

## 原因

OAuth 用戶端在使用者登入**之前**，要先問伺服器「授權網址、換 token 的網址在哪裡」。它會去抓固定路徑的 JSON（這叫 discovery）：

| 路徑 | 內容 | 誰會來抓 |
|---|---|---|
| `/.well-known/oauth-protected-resource` | 這個 API 要找哪個授權伺服器 | MCP 用戶端 |
| `/.well-known/oauth-authorization-server` | 授權伺服器的各個端點 | OAuth 用戶端 |
| `/.well-known/openid-configuration` | 同上，OIDC 版本 | 各種 SSO 套件 |
| `/oauth/token`、`/oauth/register` | 換 token、註冊用戶端 | 程式在背景呼叫，沒有 Cookie |

這時候當然還沒登入，所以全部被 middleware 攔下來：

```mermaid
sequenceDiagram
  participant C as OAuth 用戶端
  participant S as 你的服務
  C->>S: GET /.well-known/oauth-authorization-server
  S-->>C: 302 → /login（沒登入）
  C->>S: GET /login（自動跟著轉址）
  S-->>C: 200，登入頁的 HTML
  Note over C: 當成 JSON 解析 → 失敗
```

最容易誤導人的是**狀態碼最後是 200**：`fetch` 會自動跟著轉址走，`res.ok` 是 `true`，看起來一切正常，只是內容不是 JSON。

## 解法

### 1. 先用 curl 確認

不要用瀏覽器測，瀏覽器可能已經帶著登入的 Cookie。`curl` 預設不會跟著轉址，看得最清楚：

```bash
curl -si https://app.example.com/.well-known/oauth-authorization-server | head -5
```

```
HTTP/1.1 302 Found
Location: /login?returnUrl=%2F.well-known%2Foauth-authorization-server
```

### 2. 公開路徑放進白名單，API 回 401

ASP.NET Core：

```csharp
string[] publicPrefixes = ["/login", "/health", "/.well-known", "/oauth"];

// 放在 app.UseAuthentication() 後面，ctx.User 才有值
app.Use(async (ctx, next) =>
{
    var signedIn = ctx.User.Identity?.IsAuthenticated == true;
    var isPublic = publicPrefixes.Any(p => ctx.Request.Path.StartsWithSegments(p));

    if (signedIn || isPublic)
    {
        await next();
        return;
    }

    // 只有「瀏覽器打開網頁」才導去登入頁
    if (ctx.Request.Headers.Accept.ToString().Contains("text/html"))
    {
        ctx.Response.Redirect(
            "/login?returnUrl=" + Uri.EscapeDataString(ctx.Request.Path));
        return;
    }

    ctx.Response.StatusCode = StatusCodes.Status401Unauthorized;
    await ctx.Response.WriteAsJsonAsync(new { error = "unauthorized" });
});
```

Express：

```js
const PUBLIC = ['/login', '/health', '/.well-known', '/oauth']
// 要比對「完整的一段」，不能只用 startsWith('/login')，不然 /login-admin 也會放行
const isPublic = (path) =>
  PUBLIC.some((p) => path === p || path.startsWith(p + '/'))

app.use((req, res, next) => {
  if (req.session?.userId || isPublic(req.path)) return next()
  if (req.accepts(['json', 'html']) === 'html') return res.redirect('/login')
  res.status(401).json({ error: 'unauthorized' })
})
```

修改前後的結果：

| 請求 | 修改前 | 修改後 |
|---|---|---|
| `GET /.well-known/…` | 302 → 登入頁 | 200 JSON |
| `POST /oauth/token` | 302 → 登入頁 | 200 JSON |
| `GET /api/me`（沒登入） | 302 → 登入頁 | **401** JSON |
| 瀏覽器打開 `/`（沒登入） | 302 → 登入頁 | 302 → 登入頁 |

::: warning 公開不等於不用檢查
`/oauth/token` 公開的是「不用登入 Cookie 就能呼叫」，端點自己還是要驗證授權碼、`code_verifier`、用戶端身分。
白名單只放真的需要的路徑，不要為了方便把整個 `/api` 都放進去。
:::

### 3. 還是不行？檢查 nginx

很多範例會擋掉所有「點開頭」的路徑，避免 `.env`、`.git` 外洩，結果 `/.well-known` 一起被擋，回 403：

```nginx
# ❌ /.well-known 也被擋住（憑證自動續期的 /.well-known/acme-challenge 也會失敗）
location ~ /\. { deny all; }

# ✅ 排除 well-known
location ~ /\.(?!well-known) { deny all; }
```

::: tip 下次怎麼避免
- 登入檢查的預設行為要分兩種：**網頁導頁、API 回 401**。用戶端看到 401 才知道要去登入
- 部署後的檢查清單加上：沒帶 Cookie 用 `curl -i` 打 `/.well-known/…`，確認是 200 而且 `Content-Type` 是 JSON
- 解析 JSON 之前先看 `Content-Type`，錯誤訊息會清楚很多：

```ts
const type = res.headers.get('content-type') ?? ''
if (!type.includes('json')) {
  throw new Error(`預期 JSON，拿到 ${type}（最後網址：${res.url}）`)
}
```
:::

## 參考資料

- [MCP：Authorization Server Discovery](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/authorization-server-discovery)（用戶端會依序嘗試哪些 `/.well-known` 路徑）
- [Keycloak 登入的三種錯誤](/pitfalls/keycloak-401-redirect-uri)
- [nginx 設定檔指令速查](/devops/nginx-directives)

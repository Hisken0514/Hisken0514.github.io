---
title: JWT 驗證：後端收到 token 要檢查什麼
order: 13
date: 2026-12-25
tags: [jwt, token, 401, 403, jwks, rs256, hs256, audience, issuer, asp.net core, express, jose]
summary: 解開 JWT 不等於驗證 JWT。後端要檢查四件事：簽章、發行者（iss）、給誰用（aud）、有沒有過期（exp），而且允許的演算法要自己寫死。用成熟的套件，不要自己拆字串。
decideTitle: 決策速查：token 有問題時
decide:
  - { q: "沒帶 token、簽章錯、過期、aud 不對", a: "回 401" }
  - { q: "token 沒問題，但沒有權限", a: "回 403" }
  - { q: "抓不到登入伺服器的公鑰", a: "回 503，不是 401" }
  - { q: "簽章演算法", a: "RS256 或 ES256；HS256 只適合自己簽自己驗" }
  - { q: "要能立刻登出", a: "短效期 + 黑名單，或改用 Session" }
---

# JWT 驗證：後端收到 token 要檢查什麼

> token 怎麼拿到的，見 [OAuth、OIDC 與 PKCE](/devops/oauth-oidc-pkce)。Session 和 JWT 怎麼選，見 [前端儲存與 Cookie 安全 Header](/frontend/storage-and-cookie-security)。

## 一、JWT 長什麼樣

三段文字用 `.` 接起來：

```
eyJhbGciOiJSUzI1NiIsImtpZCI6ImsxIn0.eyJpc3MiOiJodHRwczov....簽章
└──────────── header ─────────────┘ └────── payload ───────┘
```

前兩段只是 Base64URL 編碼，**不是加密**，誰都能解開：

```bash
node -e '
const [head, body] = process.argv[1].split(".")
const show = (s) => console.log(JSON.parse(Buffer.from(s, "base64url")))
show(head); show(body)
' "$TOKEN"
```

```js
{ alg: 'RS256', kid: 'k1' }
{
  iss: 'https://sso.example.com/realms/myrealm',
  aud: 'myapp-api',
  sub: 'f3c1',
  name: '王小明',
  exp: 1798156389
}
```

| 欄位 | 意思 |
|---|---|
| `alg`、`kid` | 用什麼演算法、哪一把金鑰簽的 |
| `iss` | 誰發的 |
| `aud` | 發給誰用的 |
| `sub` | 使用者的固定編號（信箱會變，這個不會） |
| `exp`、`iat` | 過期時間、發行時間（Unix 秒數） |

::: tip 想看 token 內容，用上面的指令
在自己電腦上解開，不用把 token 貼到任何網站。正式環境的 token 等於使用者的登入狀態，貼出去就等於外洩。
:::

## 二、要檢查的四件事

| 檢查 | 沒檢查會怎樣 |
|---|---|
| **簽章** | 任何人都能把 `sub` 改成管理者 |
| **`iss`** | 接受了別的登入伺服器發的 token |
| **`aud`** | 發給 A 系統的 token，可以拿來打 B 系統 |
| **`exp`** | 外洩的 token 永遠有效 |

另外還有一條容易漏掉的：**允許的演算法要由後端寫死**，不能看 token 的 `alg` 決定。用一個模擬的登入伺服器，拿各種 token 測試的結果（套件是 `jose`）：

| 送來的 token | 結果 |
|---|---|
| 正常 | ✅ 通過 |
| `aud` 是別的服務 | ❌ `ERR_JWT_CLAIM_VALIDATION_FAILED` |
| `iss` 結尾多一個 `/` | ❌ `ERR_JWT_CLAIM_VALIDATION_FAILED` |
| 過期 10 分鐘 | ❌ `ERR_JWT_EXPIRED` |
| 內容被改過 | ❌ `ERR_JWS_SIGNATURE_VERIFICATION_FAILED` |
| `alg` 改成 `none`，沒有簽章 | ❌ `ERR_JOSE_ALG_NOT_ALLOWED` |
| `alg` 改成 `HS256`，拿公鑰當密鑰來簽 | ❌ `ERR_JOSE_ALG_NOT_ALLOWED` |

最後兩個是有名的攻擊手法。公鑰本來就是公開的，後端如果相信 `alg: HS256`，就會拿公鑰去驗，攻擊者自己簽的 token 就通過了。

## 三、HS256 和 RS256

| | HS256（對稱） | RS256 / ES256（非對稱） |
|---|---|---|
| 簽和驗用的金鑰 | **同一把** | 私鑰簽、公鑰驗 |
| 誰能發 token | 每個能驗的服務都能偽造 | 只有登入伺服器 |
| 金鑰怎麼給 | 要偷偷分給每個服務 | 公開在一個網址（JWKS） |
| 適合 | 同一個服務自己簽、自己驗 | 有登入伺服器、多個 API |

- 用 HS256 時，密鑰要是**隨機產生的 32 bytes 以上**。人想得出來的密碼會被離線猜出來：攻擊者拿到一個 token，就能在自己的電腦上一直試，伺服器完全不會知道
- 用 Keycloak、Google 這類登入伺服器，拿到的就是 RS256 或 ES256

產生隨機密鑰：

```bash
openssl rand -base64 32
```

### JWKS：公鑰放在哪

登入伺服器把公鑰公開在一個網址，每把都有編號 `kid`。後端看 token 的 `kid` 找對應的公鑰：

- 公鑰會**快取**，不是每個請求都去抓
- 登入伺服器定期換金鑰時，後端看到不認識的 `kid` 會重新抓一次
- `jose` 預設快取 10 分鐘，而且 30 秒內不會重複抓，避免被人用亂寫的 `kid` 拖垮

所以**不要把公鑰複製貼到設定檔**，對方一換金鑰就全部 401。

## 四、Node.js（Express + jose）

```ts
import { createRemoteJWKSet, errors, jwtVerify } from 'jose'
import type { RequestHandler } from 'express'

// https://sso.example.com/realms/myrealm
const ISSUER = process.env.OIDC_ISSUER!
const AUDIENCE = process.env.OIDC_AUDIENCE!   // myapp-api

// 公鑰會快取，遇到不認識的 kid 才重新抓
const jwks = createRemoteJWKSet(
  new URL(`${ISSUER}/protocol/openid-connect/certs`),
)

export const requireAuth: RequestHandler = async (req, res, next) => {
  const [scheme, token] = (req.headers.authorization ?? '').split(' ')
  if (scheme !== 'Bearer' || !token) {
    return void res.status(401).set('WWW-Authenticate', 'Bearer').end()
  }
  try {
    const { payload } = await jwtVerify(token, jwks, {
      issuer: ISSUER,
      audience: AUDIENCE,
      algorithms: ['RS256'],   // 寫死，不要相信 token 自己說的
      clockTolerance: 30,      // 容許兩台機器差 30 秒
    })
    res.locals.user = payload
    next()
  } catch (err) {
    if (!isBadToken(err)) return next(err)   // 抓不到公鑰是伺服器的問題
    console.warn('token 被拒絕', err.code)   // 原因寫在自己的 log
    res.status(401)
      .set('WWW-Authenticate', 'Bearer error="invalid_token"').end()
  }
}

function isBadToken(err: unknown): err is errors.JOSEError {
  return err instanceof errors.JOSEError
    && !['ERR_JOSE_GENERIC', 'ERR_JWKS_TIMEOUT'].includes(err.code)
}

export const requireRole = (role: string): RequestHandler =>
  (_req, res, next) => {
    const roles: string[] = res.locals.user.realm_access?.roles ?? []
    if (roles.includes(role)) next()
    else res.status(403).end()
  }
```

```ts
app.get('/api/me', requireAuth, handler)
app.get('/api/admin', requireAuth, requireRole('admin'), handler)
```

`isBadToken` 分開的是兩種完全不同的狀況。登入伺服器暫時連不上時，如果也回 401，前端會以為登入過期，**把所有使用者一起登出**。

> `realm_access.roles` 是 Keycloak 放角色的位置，其他登入伺服器不一樣，先解開一個 token 看看。

## 五、ASP.NET Core

套件是 `Microsoft.AspNetCore.Authentication.JwtBearer`：

```csharp
using System.Security.Claims;
using Microsoft.AspNetCore.Authentication.JwtBearer;

builder.Services
    .AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(options =>
    {
        // 會自動從這裡找到 JWKS
        options.Authority = builder.Configuration["Oidc:Issuer"];
        options.Audience = builder.Configuration["Oidc:Audience"];
        options.MapInboundClaims = false;      // 保留原本的欄位名稱
        options.TokenValidationParameters.ValidAlgorithms = ["RS256"];
        options.TokenValidationParameters.ClockSkew =
            TimeSpan.FromSeconds(30);          // 預設是 5 分鐘
        options.TokenValidationParameters.NameClaimType =
            "preferred_username";
        options.TokenValidationParameters.RoleClaimType = "roles";
    });
builder.Services.AddAuthorization();

var app = builder.Build();
app.UseAuthentication();   // 你是誰
app.UseAuthorization();    // 你能不能做這件事

app.MapGet("/api/me", (ClaimsPrincipal user) => user.FindFirst("sub")?.Value)
   .RequireAuthorization();
app.MapGet("/api/admin", () => "ok")
   .RequireAuthorization(p => p.RequireRole("admin"));
```

- `MapInboundClaims` 預設是 `true`，會把 `sub` 改名成一長串 `http://schemas.xmlsoap.org/...`，於是 `FindFirst("sub")` 找不到。設成 `false` 就會保留原名
- 要用 `RequireRole`，角色必須在**最外層**的欄位。Keycloak 預設放在 `realm_access` 裡面，要在 Keycloak 加一個 mapper，把角色輸出成 `roles`

## 六、401、403、404 怎麼分

```mermaid
%%{init: {"htmlLabels": false, "flowchart": {"wrappingWidth": 400}}}%%
flowchart TB
  A["收到請求"] --> B{"token 有效？"}
  B -->|"否"| C["401：請重新登入"]
  B -->|"是"| D{"有這個權限？"}
  D -->|"否"| E["403：登入也沒用"]
  D -->|"是"| F{"這筆資料是他的？"}
  F -->|"否"| G["404（或 403）"]
  F -->|"是"| H["200"]
```

最後一關**套件不會幫你做**。token 只證明他是誰，不代表他能看任何一筆訂單：

```ts
// ❌ 換一個 id 就能看到別人的訂單
db.query('select * from orders where id = $1', [req.params.id])

// ✅ 一起比對擁有者
db.query('select * from orders where id = $1 and user_id = $2',
  [req.params.id, res.locals.user.sub])
```

## 七、JWT 沒辦法馬上作廢

使用者按了登出、管理者停用帳號，已經發出去的 token 到期之前**還是有效**。

| 做法 | 多久生效 | 代價 |
|---|---|---|
| 效期設短（5～15 分鐘） | 最多等一個效期 | 要常常換 token |
| 黑名單：把要作廢的 `jti` 或 `sub` 存在 Redis | 馬上 | 每個請求多查一次 |
| 每次問登入伺服器（introspection） | 馬上 | 慢，登入伺服器壞了就全壞 |
| 改用 Session | 馬上 | 要有共用的儲存空間 |

黑名單的 Redis key 記得設過期時間，等於 token 剩下的有效時間，過了就會自己消失。

## 八、一直 401 怎麼查

先把 token 解開來看，再和後端的設定逐字比對：

| 症狀 | 看哪裡 |
|---|---|
| 登入成功，API 全部 401 | `aud` 有沒有包含你的 API，見 [Keycloak 的三種錯誤](/pitfalls/keycloak-401-redirect-uri) |
| 本機正常，容器裡 401 | `iss` 和設定差一點：`http` / `https`、port、結尾 `/` |
| 容器裡 500 或 503 | 容器連不到登入伺服器，在容器裡 `curl` 看看 discovery 網址 |
| 用一段時間後 401 | token 過期，前端沒有換新的 |
| 剛發的 token 就說過期或還沒生效 | 機器時間不準，用 `timedatectl` 檢查 |
| 某一天突然全部 401 | 公鑰寫死在設定檔，登入伺服器換金鑰了 |

ASP.NET Core 會把原因寫在回應的 `WWW-Authenticate` 標頭：

```bash
curl -si https://api.example.com/api/me \
  -H "Authorization: Bearer $TOKEN" | grep -i www-authenticate
```

::: warning 不要拿 ID Token 來呼叫 API
ID Token 也是 JWT，簽章和 `iss` 都對。如果 API 的 audience 設得和前端的 client id 一樣，ID Token 就會通過。
給 API 取一個自己的 audience（例如 `myapp-api`），兩種 token 就不會混在一起。
:::

## 參考資料

- [Microsoft Learn：Configure JWT bearer authentication in ASP.NET Core](https://learn.microsoft.com/en-us/aspnet/core/security/authentication/configure-jwt-bearer-authentication?view=aspnetcore-10.0)
- [RFC 8725：JSON Web Token Best Current Practices](https://datatracker.ietf.org/doc/html/rfc8725)
- [Keycloak 建立 OIDC client（前端 SPA 登入）](/devops/keycloak-oidc-client)

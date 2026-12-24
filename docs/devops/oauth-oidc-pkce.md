---
title: OAuth 2.0、OIDC 與 PKCE：登入流程在做什麼
order: 12
date: 2026-12-25
tags: [oauth, oidc, pkce, sso, authorization-code, access-token, id-token, refresh-token, bff]
summary: OAuth 是「授權別人替你拿資料」，OIDC 在上面加了「告訴你這個人是誰」。現在只需要學一種流程：授權碼 + PKCE。安全性來自三個檢查：redirect_uri 完全相符、state 相符、code_verifier 相符。
decideTitle: 決策速查：這個情境用哪種流程？
decide:
  - { q: "網站、SPA、手機 App 的使用者登入", a: "授權碼流程 + PKCE" }
  - { q: "後端服務之間呼叫，沒有使用者", a: "Client Credentials" }
  - { q: "電視、SSH 裡的命令列工具（開不了瀏覽器）", a: "Device Flow" }
  - { q: "Implicit、用帳號密碼直接換 token", a: "不要用，已經淘汰" }
  - { q: "顯示使用者名稱", a: "看 ID Token" }
  - { q: "呼叫 API", a: "帶 Access Token，不要帶 ID Token" }
---

# OAuth 2.0、OIDC 與 PKCE：登入流程在做什麼

> 這篇講原理和程式。Keycloak 後台怎麼設定，見 [Keycloak 建立 OIDC client](/devops/keycloak-oidc-client)。

## 一、OAuth 和 OIDC 差在哪

想像你去飯店：

- **OAuth**：櫃台給你一張房卡，可以開 502 號房。房卡只說「能開哪些門」，沒寫你是誰
- **OIDC**：櫃台另外給你一張寫著名字的證件，證明你是誰

| | OAuth 2.0 | OIDC（OpenID Connect） |
|---|---|---|
| 解決什麼 | 授權：能不能做這件事 | 身分：你是誰 |
| 拿到什麼 | Access Token | 多一張 **ID Token** |
| 怎麼區分 | — | `scope` 裡有 `openid` |

「用 Google 登入」、公司 SSO 都是 OIDC。只有 OAuth 的 Access Token 不能拿來判斷「登入的是誰」。

## 二、角色

| 名稱 | 白話 | 例子 |
|---|---|---|
| Resource Owner | 使用者 | 你 |
| Client | 想要登入、拿資料的程式 | 你寫的網站 |
| Authorization Server | 負責登入、發 token | Keycloak、Google |
| Resource Server | 有資料的 API | 你的後端 |

Client 分兩種：

- **Confidential**：有後端，藏得住密鑰（client secret）
- **Public**：SPA、手機 App，程式碼在使用者手上，**藏不住任何密鑰**，所以要靠 PKCE

## 三、授權碼流程 + PKCE

```mermaid
sequenceDiagram
  participant U as 瀏覽器（你的網站）
  participant A as 登入伺服器
  participant R as API
  Note over U: 產生 verifier（隨機字串）<br/>算出 challenge = SHA256(verifier)
  U->>A: 導向登入頁，帶 challenge、state
  Note over A: 使用者輸入帳密
  A-->>U: 導回 redirect_uri?code=...&state=...
  Note over U: 檢查 state 是不是自己產生的
  U->>A: 用 code + verifier 換 token
  Note over A: 檢查 SHA256(verifier) = challenge
  A-->>U: access_token、id_token
  U->>R: Authorization: Bearer access_token
```

為什麼要繞兩步，不直接把 token 放在網址導回來？因為**網址會留在瀏覽器紀錄、伺服器 log、Referer 裡**。`code` 只能用一次、很快過期，而且沒有 `verifier` 就換不到 token，只撿到 `code` 沒有用。

### 三個檢查各自防什麼

| 檢查 | 誰檢查 | 防什麼 |
|---|---|---|
| `redirect_uri` 要和登記的**完全相同** | 登入伺服器 | 攻擊者把 `code` 導到自己的網站 |
| `state` 要和送出去的一樣 | 你的網站 | 攻擊者讓你登入成**他的**帳號（CSRF） |
| `code_verifier` 對得上 `code_challenge` | 登入伺服器 | `code` 被攔截後拿去換 token |

::: warning 正式環境的 redirect_uri 不要用萬用字元
登記成 `https://app.example.com/*` 很方便，但只要網站上有任何一頁會把人轉到別的網址，`code` 就可能跟著被帶走。
正式環境填完整的一條，例如 `https://app.example.com/callback`。這也是 RFC 9700 要求的「完全相符」。
:::

有後端、藏得住密鑰的 client 也建議加 PKCE，密鑰和 PKCE 防的是不同的事。

## 四、自己寫一次，看懂它

實務上用現成的套件（`oidc-client-ts`、框架內建的），但自己寫過一次就會知道錯誤訊息在說什麼：

```ts
const ISSUER = 'https://sso.example.com/realms/myrealm'
const CLIENT_ID = 'myapp'
const REDIRECT_URI = `${location.origin}/callback`

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const randomString = () =>
  base64url(crypto.getRandomValues(new Uint8Array(32)))

async function discover() {
  const res = await fetch(`${ISSUER}/.well-known/openid-configuration`)
  if (!res.ok) throw new Error(`discovery 失敗：${res.status}`)
  return res.json() as Promise<{
    authorization_endpoint: string
    token_endpoint: string
  }>
}

export async function startLogin() {
  const { authorization_endpoint } = await discover()
  const verifier = randomString()
  const state = randomString()
  const digest = await crypto.subtle.digest(
    'SHA-256', new TextEncoder().encode(verifier),
  )

  // 導走之後 JS 會重新載入，先存起來
  sessionStorage.setItem('oidc', JSON.stringify({
    verifier, state, returnTo: location.pathname,
  }))

  location.assign(`${authorization_endpoint}?${new URLSearchParams({
    response_type: 'code',
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT_URI,
    scope: 'openid profile email',
    state,
    code_challenge: base64url(new Uint8Array(digest)),
    code_challenge_method: 'S256',
  })}`)
}
```

```ts
// 在 /callback 頁面執行
export async function handleCallback() {
  const params = new URLSearchParams(location.search)
  const saved = JSON.parse(sessionStorage.getItem('oidc') ?? 'null')
  sessionStorage.removeItem('oidc')                 // 只能用一次
  if (params.has('error')) throw new Error(params.get('error')!)
  if (!saved || params.get('state') !== saved.state) {
    throw new Error('state 不符，請重新登入')
  }

  const { token_endpoint } = await discover()
  const res = await fetch(token_endpoint, {
    method: 'POST',
    body: new URLSearchParams({                     // 表單格式，不是 JSON
      grant_type: 'authorization_code',
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT_URI,
      code: params.get('code')!,
      code_verifier: saved.verifier,
    }),
  })
  if (!res.ok) throw new Error(`換 token 失敗：${res.status}`)
  history.replaceState(null, '', saved.returnTo)    // 清掉網址上的 code
  return res.json() as Promise<{ access_token: string; id_token: string }>
}
```

用一個模擬的登入伺服器測試，攻擊情境都會被擋下來：

| 情境 | 結果 |
|---|---|
| 正常登入 | 拿到 token，網址恢復成登入前的頁面 |
| 把 `/callback?code=…` 的網址再開一次 | `state 不符` |
| 攻擊者拿到 `code`，但沒有 `verifier` | `invalid_grant` |
| `state` 被竄改 | `state 不符` |

> `crypto.subtle` 只有 HTTPS 或 `localhost` 才有。用 `http://內網IP` 測試會按了沒反應，見 [這篇踩坑](/pitfalls/crypto-subtle-http-login)。

## 五、三種 token

| | Access Token | ID Token | Refresh Token |
|---|---|---|---|
| 給誰看 | API | 你的網站 | 登入伺服器 |
| 用途 | 呼叫 API | 知道使用者是誰 | 換新的 Access Token |
| 有效期 | 短（5～60 分鐘） | 短 | 長（數小時～數天） |
| 常見錯誤 | 拿來判斷使用者身分 | **拿去呼叫 API** | 存在 localStorage |

- API 要檢查 Access Token 的 `aud` 是不是自己，不然別的系統拿到的 token 也能呼叫你的 API。做法見 [JWT 驗證](/devops/jwt-validation)
- Public client 的 Refresh Token 要**輪替**：每換一次就發新的、舊的作廢。舊的又被拿來用，代表有一份外洩了，登入伺服器會把整串都撤銷
- token 不要放在網址的 `?token=…`，會留在 log 和瀏覽紀錄裡

## 六、token 要放哪裡

| 做法 | 評價 |
|---|---|
| `localStorage` | ❌ 有 XSS 就被偷走，長期有效 |
| JS 變數（記憶體） | 重新整理就沒了，要重新向登入伺服器取得；仍可能被 XSS 利用 |
| **由後端保管，瀏覽器只拿 HttpOnly Cookie** | ✅ 建議 |

最後一種叫 **BFF**（Backend for Frontend）：換 token 的步驟由你的後端做，token 存在伺服器的 Session，瀏覽器完全看不到。前端只管呼叫 `/api/…`，後端再附上 token 轉給真正的 API。

有後端的網站都建議這樣做，前端的程式也會變得很簡單。Cookie 的設定見 [前端儲存與 Cookie 安全 Header](/frontend/storage-and-cookie-security)。

## 七、登出

登出其實有三層，常常只做了第一層：

1. 清掉你網站的 Session（或 token）
2. 到登入伺服器結束 SSO Session：導向 `end_session_endpoint`，帶上 `id_token_hint` 和 `post_logout_redirect_uri`
3. 其他也用同一個 SSO 的網站（單一登出，需要額外設定）

只做第 1 步的話，使用者按「登出」再按「登入」，會**不用輸入密碼就直接進來**，看起來像沒登出。

## 八、除錯

| 錯誤 | 原因 |
|---|---|
| `invalid_redirect_uri` | 網址和登記的差一點：`http` / `https`、結尾斜線、port |
| `invalid_grant` | `code` 用過了、過期、或 `verifier` 不對。常見於 React 開發模式把 callback 執行了兩次 |
| `invalid_client` | client id 錯，或 public client 被設成需要密鑰 |
| `invalid_scope` | 要求了沒有開放的 scope |
| 一直在登入頁和網站之間來回跳 | Cookie 沒有寫入成功（`Secure`、`SameSite`、網域），網站以為還沒登入 |

401 是哪一段回的，見 [Keycloak 登入的三種錯誤](/pitfalls/keycloak-401-redirect-uri)。

## 參考資料

- [RFC 9700：OAuth 2.0 Security Best Current Practice](https://datatracker.ietf.org/doc/html/rfc9700)
- [Keycloak 建立 OIDC client（前端 SPA 登入）](/devops/keycloak-oidc-client)

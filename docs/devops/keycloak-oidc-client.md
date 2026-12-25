---
title: Keycloak 建立 OIDC client（前端 SPA 登入）
order: 6
date: 2026-12-15
tags: [keycloak, oidc, sso, oauth, pkce, audience, jwt]
summary: 前端 SPA 是 public client，要關掉 Client authentication 並用 PKCE；重導向 URI、網頁來源要和實際網址完全一致；後端驗 token 時要的 audience，要靠 Audience mapper 加進 token。
decideTitle: 決策速查：這個欄位填什麼？
decide:
  - { q: Client authentication, a: 關閉（SPA 是 public client） }
  - { q: 標準流程, a: 勾選 }
  - { q: 有效的重導向 URI, a: 完整的 callback 網址（測試時才用 /*） }
  - { q: 網頁來源（Web origins）, a: https://網域（結尾不要斜線） }
  - { q: 後端 API 驗 aud, a: 加 Audience mapper }
---

# Keycloak 建立 OIDC client（前端 SPA 登入）

## 一、登入流程長什麼樣

```mermaid
sequenceDiagram
  participant B as 瀏覽器（SPA）
  participant K as Keycloak
  participant A as 後端 API
  B->>B: 產生 code_verifier，算出 code_challenge
  B->>K: 導到登入頁（帶 code_challenge）
  K->>B: 登入成功，導回 redirect_uri?code=...
  B->>K: 用 code + code_verifier 換 token
  K->>B: access token（JWT）
  B->>A: 呼叫 API，帶 Authorization: Bearer token
  A->>A: 驗簽章、issuer、audience
  A->>B: 回應資料
```

這是 **OAuth 授權碼流程 + PKCE**，也是現在前端 SPA 的標準做法。

## 二、建立 client

Keycloak 管理介面 → 選 realm → Clients → Create client。

### 2-1. 一般設定

- Client type：**OpenID Connect**
- Client ID：例如 `myapp`。**大小寫要和程式設定一致**

### 2-2. 相容性設定（Capability config）

| 欄位 | 值 | 為什麼 |
|---|---|---|
| **Client authentication** | **關閉** | 前端程式碼任何人都看得到，藏不住 client secret，所以是 public client |
| Authorization | 關閉 | 細粒度權限，一般用不到 |
| Standard flow | 勾選 | 授權碼流程 |
| 其他流程 | 不勾 | Implicit、Direct access 都不安全或用不到 |

::: warning Client authentication 開著會怎樣
Keycloak 會把它當成「機密 client」，換 token 時要求 client secret。前端沒有 secret，於是換 token 那一步回 **401**。
:::

### 2-3. 登入設定（Login settings）

| 欄位 | 值 |
|---|---|
| Root URL | `https://app.example.com` |
| Home URL | `https://app.example.com` |
| Valid redirect URIs | `https://app.example.com/callback`（程式實際送出的那一條） |
| Valid post logout redirect URIs | `https://app.example.com/`（登出後要回的網址） |
| Web origins | `https://app.example.com`（**結尾不要斜線**） |

- **Valid redirect URIs**：登入完可以導回哪裡。協定、網域、port 只要差一點就會出現 `Invalid redirect_uri`
- **Web origins**：允許哪個來源用 JS 呼叫 Keycloak（CORS）。多一個斜線就對不上

::: warning 正式環境不要填 `https://app.example.com/*`
剛開始測試時用 `/*` 比較不會卡住，但上線前要改成完整的網址。萬用字元代表網站上**任何一頁**都能收到授權碼，只要其中一頁有轉址漏洞或被放進惡意程式碼，授權碼就會外流。原因和做法見 [OAuth 2.0、OIDC 與 PKCE](/devops/oauth-oidc-pkce)。
:::

### 2-4. Audience mapper（後端要驗 audience 時一定要加）

Client → `myapp` → **Client scopes** → `myapp-dedicated` → Add mapper → By configuration → **Audience**

- Name：`myapp audience`
- Included Client Audience：`myapp`
- Add to access token：開啟

### 2-5.（選用）強制 PKCE

Client → Advanced → **Proof Key for Code Exchange Code Challenge Method** 設 `S256`。
前端套件通常本來就會送 PKCE，這裡是強制要求。

## 三、為什麼要 Audience mapper

JWT 裡的 `aud`（audience）欄位代表「這張 token 是發給誰用的」。

```json
{
  "iss": "https://sso.example.com/realms/myrealm",
  "aud": ["myapp", "account"],
  "azp": "myapp",
  "sub": "f3c1...",
  "email": "user@example.com",
  "exp": 1765800000
}
```

- 後端驗 token 時通常會檢查：**簽章**、**`iss`（誰發的）**、**`aud`（是不是發給我的）**、**`exp`（過期沒）**
- Keycloak 預設的 access token，`aud` 常常只有 `account`，沒有你的 client
- 後端設定要 `aud = myapp`，token 裡卻沒有 → **登入成功，但呼叫 API 回 401**

Audience mapper 就是把 `myapp` 加進 `aud`。

::: tip 怎麼看 token 裡有什麼
從瀏覽器開發者工具的 Network 找到 API 請求，複製 `Authorization: Bearer` 後面那段，
貼到 [jwt.io](https://jwt.io) 就能看到 payload。⚠️ 只用測試帳號的 token，正式 token 不要貼到外部網站。
:::

## 四、程式這邊要對齊的值

```bash
OIDC_ISSUER=https://sso.example.com/realms/myrealm   # = token 的 iss
OIDC_CLIENT_ID=myapp                                 # = Keycloak 的 Client ID
OIDC_AUDIENCE=myapp                                  # = Audience mapper 加的值
```

三個值只要有一個大小寫或斜線不同，就會在某一步失敗。後端驗證的程式怎麼寫，見 [JWT 驗證](/devops/jwt-validation)。

## 五、完成後的檢查

- Client 設定頁：**Client authentication 顯示關閉**
- Client scopes → dedicated 底下有 Audience mapper
- 伺服器上 `curl https://sso.example.com/realms/myrealm/.well-known/openid-configuration` 印得出 issuer
- 用瀏覽器實際登入一次，再呼叫一次 API

## 六、第一位管理者怎麼來

常見做法是在 `.env` 設一個 `ADMIN_EMAIL`，該帳號第一次登入時自動成為管理者。要注意：

- 信箱要和 Keycloak 裡的**完全一樣**
- Keycloak 裡該帳號要是 **Email 已驗證**（有些系統只信任已驗證的信箱）

## 參考資料

- [Keycloak：Securing applications（OIDC）](https://www.keycloak.org/docs/latest/securing_apps/)
- [OAuth 2.0 for Browser-Based Apps](https://datatracker.ietf.org/doc/html/draft-ietf-oauth-browser-based-apps)
- [Docker Compose 部署流程](/devops/docker-compose-deploy)
- [Keycloak 登入的三種錯誤](/pitfalls/keycloak-401-redirect-uri)

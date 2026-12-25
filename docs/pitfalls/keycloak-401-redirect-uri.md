---
title: Keycloak 登入的三種錯誤：換 token 401、API 401、Invalid redirect_uri
date: 2026-12-15
tags: [keycloak, oidc, sso, 401, audience, redirect-uri]
summary: 換 token 時 401 是 client 開了 Client authentication；登入成功但 API 401 是 token 少了 audience；Invalid redirect_uri 是重導向網址和設定差了一點點。
---

# Keycloak 登入的三種錯誤：換 token 401、API 401、Invalid redirect_uri

::: danger 問題
用 Keycloak 做 SSO 登入，依序踩到三個錯誤：

1. 按登入後，Keycloak 頁面直接顯示 **`Invalid parameter: redirect_uri`**
2. 登入頁通過了，但 Network 裡 `…/protocol/openid-connect/token` 回 **401**
3. 終於登入成功，但呼叫自己的 API 全部回 **401**
:::

## 環境

- 前端 SPA，用授權碼流程 + PKCE 登入
- 後端 API 驗證 JWT，會檢查 issuer 和 audience
- 使用公司既有的 Keycloak

## 原因與解法

### 1. Invalid redirect_uri

**原因**：前端送出的 `redirect_uri`，和 client 設定的 **Valid redirect URIs** 對不上。
常見差異：`http` / `https`、有沒有 port、網域打錯、還在用測試網址。

**解法**：打開瀏覽器的 Network，找到導去 Keycloak 的那個請求，把網址裡的 `redirect_uri` 解碼後原樣填進 Valid redirect URIs：

```
https://app.example.com/callback
```

不確定程式送出什麼時，可以先用 `https://app.example.com/*` 確認流程是通的，**上線前再改成完整的網址**（原因見 [OAuth 2.0、OIDC 與 PKCE](/devops/oauth-oidc-pkce)）。

Web origins 也要對（**結尾不要斜線**）：

```
https://app.example.com
```

### 2. 換 token 時 401

**原因**：client 的 **Client authentication** 是開著的。
Keycloak 把它當成機密 client，換 token 時要求 client secret；前端 SPA 沒有 secret，所以被拒絕。

**解法**：Client → Settings → Capability config → **Client authentication 關閉**。
前端是 public client，安全性由 PKCE 保障，不靠 secret。

### 3. 登入成功，但 API 回 401

**原因**：後端要求 token 的 `aud`（audience）包含 `myapp`，但 Keycloak 預設發的 access token 裡沒有。

把 token 解開來看會發現：

```json
{ "aud": "account", "azp": "myapp" }
```

**解法**：加一個 Audience mapper。

Client → `myapp` → Client scopes → `myapp-dedicated` → Add mapper → By configuration → **Audience**

- Included Client Audience：`myapp`
- Add to access token：開啟

後端設定的 audience 也要填一樣的值：

```bash
OIDC_AUDIENCE=myapp
```

加完之後要**重新登入**拿新的 token 才會生效。

## 怎麼判斷是哪一種

| 在哪裡出錯 | 看到什麼 | 是哪一個 |
|---|---|---|
| Keycloak 的頁面上 | `Invalid redirect_uri` | 重導向 URI |
| Network：`/openid-connect/token` | 401 | Client authentication |
| Network：自己的 API | 401 | Audience |
| 登入後不是管理者 | 權限不對 | 信箱不一致或未驗證 |

::: tip 下次怎麼避免
- 建前端用的 client 時，**第一件事就是關掉 Client authentication**
- 後端會驗 audience 的話，建 client 時順便加 Audience mapper
- 401 先分清楚是「Keycloak 回的」還是「自己 API 回的」，看 Network 的網址就知道
- 用測試帳號的 token 貼到 jwt.io 看 `iss`、`aud` 是否和設定一致
:::

## 參考資料

- [Keycloak：Server Administration Guide（Clients）](https://www.keycloak.org/docs/latest/server_admin/#_oidc_clients)
- [Keycloak 建立 OIDC client](/devops/keycloak-oidc-client)
- [JWT 驗證：後端收到 token 要檢查什麼](/devops/jwt-validation)

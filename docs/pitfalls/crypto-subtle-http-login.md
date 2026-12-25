---
title: 用 http://IP:port 開網站，按登入沒反應
date: 2026-12-15
tags: [https, secure-context, crypto-subtle, pkce, oidc]
summary: crypto.subtle 只在安全環境（HTTPS 或 localhost）才能用，PKCE 要用它算 SHA-256，所以用 http://IP 開網站時登入按了沒反應；一律走 HTTPS 網域。
---

# 用 http://IP:port 開網站，按登入沒反應

::: danger 問題
容器跑起來後，直接用瀏覽器開 `http://10.0.0.20:18000` 測試。
頁面正常顯示，但按「SSO 登入」**完全沒反應**，也沒有跳到 Keycloak。

Console 裡出現類似錯誤：

```
TypeError: Cannot read properties of undefined (reading 'digest')
```
:::

## 環境

- 前端 SPA，用授權碼流程 + PKCE 登入
- 還沒設定 nginx 和 HTTPS，直接用 IP 和 port 開

## 原因

PKCE 需要先把隨機字串做 **SHA-256** 雜湊（`code_challenge`），前端通常用瀏覽器的 `crypto.subtle.digest()` 來算。

但 `crypto.subtle` 只在**安全環境（secure context）**才存在：

| 網址 | 安全環境？ | `crypto.subtle` |
|---|---|---|
| `https://app.example.com` | ✅ | 有 |
| `http://localhost:3000` | ✅（localhost 例外） | 有 |
| `http://127.0.0.1:3000` | ✅ | 有 |
| `http://10.0.0.20:18000` | ❌ | **`undefined`** |

所以用內網 IP 加 http 開時，`crypto.subtle` 是 `undefined`，算 PKCE 失敗，登入流程卡住。

本機開發用 `localhost` 一切正常，一上伺服器用 IP 測就壞，所以很難一開始就想到原因。

## 解法

**一律用 HTTPS 的網域開**，也就是走 nginx：

```
https://app.example.com
```

在 Console 確認是不是安全環境：

```js
window.isSecureContext   // false 就是這個問題
crypto.subtle            // undefined 就是這個問題
```

如果真的需要在 http 環境測試，前端可以加備援：沒有 `crypto.subtle` 時改用 JS 實作的 SHA-256 套件。

```ts
async function sha256(input: string): Promise<ArrayBuffer> {
  const data = new TextEncoder().encode(input)
  if (globalThis.crypto?.subtle) {
    return crypto.subtle.digest('SHA-256', data)
  }
  // 非安全環境的備援（例如用 js-sha256 套件）
  const { sha256: fallback } = await import('js-sha256')
  return fallback.arrayBuffer(data)
}
```

::: tip 下次怎麼避免
- 部署後的測試一律用**正式的 HTTPS 網域**，不要用 `http://IP:port`
- 只在安全環境才能用的 API 不只 `crypto.subtle`，還有 Service Worker、Clipboard、地理位置、相機麥克風等
- 遇到「本機正常、伺服器上壞掉」，先檢查 `window.isSecureContext`
:::

## 參考資料

- [MDN：Secure contexts](https://developer.mozilla.org/en-US/docs/Web/Security/Secure_Contexts)
- [MDN：SubtleCrypto](https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto)
- [Keycloak 建立 OIDC client](/devops/keycloak-oidc-client)
- [OAuth 2.0、OIDC 與 PKCE](/devops/oauth-oidc-pkce)（PKCE 在防什麼）
- [SSL / TLS 與憑證](/devops/ssl-tls)

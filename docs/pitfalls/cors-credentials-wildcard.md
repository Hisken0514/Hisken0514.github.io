---
title: CORS 帶 Cookie 時不能用 *
date: 2026-12-13
tags: [cors, cookie, fetch]
summary: 請求帶 Cookie 時，Access-Control-Allow-Origin 必須是白名單裡的明確網域，不能用 *，還要加上 Allow-Credentials。
---

# CORS 帶 Cookie 時不能用 *

::: danger 問題
前端用 `fetch(url, { credentials: 'include' })` 呼叫 API，瀏覽器報錯：

```
The value of the 'Access-Control-Allow-Origin' header in the response must not be
the wildcard '*' when the request's credentials mode is 'include'.
```
:::

## 環境

- 前端：`https://app.example.com`
- API：`https://api.example.com`（不同網域，屬於跨來源請求）
- 後端設定了 `Access-Control-Allow-Origin: *`

## 原因

瀏覽器的規定：請求要帶 Cookie（`credentials: 'include'`）時，回應的 `Access-Control-Allow-Origin` **必須是明確的網域**，不能是 `*`，而且還要加上 `Access-Control-Allow-Credentials: true`。

這是為了避免任何網站都能帶著使用者的 Cookie 呼叫你的 API。

## 解法

後端用白名單比對 `Origin`，比對成功才回傳該網域：

```js
const allowList = ['https://app.example.com']

app.use(
  cors({
    origin: (origin, cb) => cb(null, !origin || allowList.includes(origin)),
    credentials: true,
  })
)
```

回應會變成：

```http
Access-Control-Allow-Origin: https://app.example.com
Access-Control-Allow-Credentials: true
Vary: Origin
```

::: tip 下次怎麼避免
- 要帶 Cookie 的 API，一開始就用白名單設定 CORS
- **不要**直接把請求的 `Origin` 原樣回傳，這等於允許所有網站
- 依 Origin 動態回應時記得加 `Vary: Origin`，避免 CDN 快取錯誤的版本
- Cookie 本身如果要跨站送出，還要設 `SameSite=None; Secure`
:::

## 參考資料

- [MDN：CORS 錯誤 CORSNotSupportingCredentials](https://developer.mozilla.org/zh-TW/docs/Web/HTTP/CORS/Errors/CORSNotSupportingCredentials)
- [前端儲存與 Cookie 安全 Header](/frontend/storage-and-cookie-security)

---
title: HTTP 快取：Cache-Control、ETag 與檔名雜湊
date: 2026-12-25
tags: [http-cache, cache-control, etag, "304", immutable, cdn, nginx, vite, performance]
summary: 快取只要分兩類：檔名帶雜湊的資源快取一年，其他（HTML、API）用 no-cache，每次都問伺服器有沒有新版。最常見的錯誤是什麼都不設，瀏覽器會自己猜一個時間，更新後使用者還是看到舊的 HTML。
decideTitle: 決策速查：這個回應要設什麼？
decide:
  - { q: "HTML 頁面（index.html）", a: "Cache-Control: no-cache" }
  - { q: "檔名有雜湊的 JS、CSS、圖片", a: "public, max-age=31536000, immutable" }
  - { q: "登入後的個人資料、帳務", a: "no-store" }
  - { q: "不同人內容不同的 API", a: "private, no-cache" }
  - { q: "大家都一樣、可以晚幾分鐘更新", a: "public, max-age=300" }
---

# HTTP 快取：Cache-Control、ETag 與檔名雜湊

> 內容：瀏覽器和 CDN 怎麼決定要不要重新下載。文中的行為都用 Chromium 和 nginx 實際測過。

## 一、兩個階段：新鮮、過期

```mermaid
%%{init: {"htmlLabels": false, "flowchart": {"wrappingWidth": 400}}}%%
flowchart TB
  A["需要一個檔案"] --> B{"快取裡有嗎？"}
  B -- 沒有 --> F["下載（200）"]
  B -- 有 --> C{"還在期限內？"}
  C -- 是 --> D["直接用，不發請求"]
  C -- 過期 --> E["帶 ETag 去問伺服器"]
  E --> G["沒變：304，沿用舊的"]
  E --> H["變了：200，下載新的"]
```

- **期限內**：完全不發請求，最快。這段時間伺服器改了什麼，瀏覽器不會知道
- **過期後**：不是刪掉，而是帶著 `ETag` 去問「還是這一版嗎？」。沒變就回 `304`，沒有內容，只花一次來回的時間

## 二、Cache-Control 的常用值

| 值 | 意思 |
|---|---|
| `max-age=秒數` | 這段時間內直接用快取 |
| `no-cache` | **可以存，但每次使用前都要先問**（名字很容易誤會） |
| `no-store` | 完全不要存 |
| `private` | 只有瀏覽器能存，CDN、公司代理不能存 |
| `public` | 誰都可以存 |
| `immutable` | 內容永遠不會變，重新整理也不用問 |
| `s-maxage=秒數` | 只給 CDN 用的期限 |
| `stale-while-revalidate=秒數` | 過期後先用舊的，背景再更新 |

每一種設定實際的請求情況：

| 設定 | 第一次 | 再次開啟 | 按重新整理 |
|---|---|---|---|
| `no-store` | 200 | 200 | 200 |
| `no-cache` + `ETag` | 200 | **304** | 304 |
| `max-age=60` | 200 | **不發請求** | 不發請求 |
| **完全沒設定** | 200 | **不發請求** ⚠️ | 不發請求 |

::: danger 沒設 Cache-Control 不等於不快取
最後一列是最常見的坑。伺服器沒說的時候，瀏覽器會用 `Last-Modified` **自己猜一個期限**（距離上次修改時間的一成左右）。
檔案 10 天前改過，就可能直接用 1 天而不問伺服器。

nginx 預設就是這樣：只送 `Last-Modified` 和 `ETag`，不送 `Cache-Control`。所以部署新版之後，有些人還是看到舊的 `index.html`。
**每個回應都要明確設定 `Cache-Control`。**
:::

## 三、標準做法：檔名雜湊

矛盾在於：想快取久一點（快），又想更新時馬上拿到新的。解法是讓「內容不同 = 網址不同」：

```
index.html                 ← no-cache，每次都問
  └─ assets/app-3f9a2c1b.js   ← 快取一年
  └─ assets/app-8d1e7f02.css  ← 快取一年
```

1. Vite、webpack 打包時，用檔案內容算出雜湊放進檔名
2. 改了程式，檔名就變了，`index.html` 裡的網址也跟著變
3. 使用者每次都會拿到最新的 `index.html`，裡面沒變的檔案繼續用快取，變了的才下載

所以只有 `index.html` 需要每次確認，而它很小，多半只是一個 `304`。

### nginx 設定

```nginx
server {
    root /var/www/app;

    # 檔名有雜湊：內容永遠不變
    location /assets/ {
        add_header Cache-Control "public, max-age=31536000, immutable";
        try_files $uri =404;
    }

    # HTML 和其他檔案
    location / {
        add_header Cache-Control "no-cache";
        try_files $uri $uri/ /index.html;
    }
}
```

`/assets/` 找不到檔案時要回 `404`，不要退回 `index.html`。不然舊的分頁去要已經刪除的 `app-old.js`，會拿到一份 HTML，錯誤變成難懂的 `Unexpected token '<'`。

::: warning 舊分頁的問題
使用者的分頁開著沒關，你部署了新版，舊的檔案從伺服器上消失了。他切換到還沒載入過的頁面，就會載入失敗。
處理方式：部署時保留前幾版的 `assets`，或在程式裡攔截動態載入失敗，提示重新整理。
:::

沒有打包工具的靜態網站，做法見 [手機把新舊版的檔案混著用](/pitfalls/stale-cache-mixed-versions)。

## 四、ETag：怎麼確認有沒有變

```http
# 第一次的回應
HTTP/1.1 200 OK
ETag: "6b2da792-3f"
Cache-Control: no-cache

# 之後的請求會帶上
GET / HTTP/1.1
If-None-Match: "6b2da792-3f"

# 沒有變
HTTP/1.1 304 Not Modified
```

nginx 和大部分框架會自動處理靜態檔的 `ETag`。自己寫的 API 也可以用：把內容算成雜湊當作 `ETag`，資料沒變就回 `304`，省下傳輸量（但資料庫還是查了）。

`ETag` 也能用在**存檔時防止互相覆蓋**：更新時帶上 `If-Match: "舊的 ETag"`，內容已經被別人改過就回 `412`，這就是 [樂觀鎖](/database/postgresql-transactions-locks) 的 HTTP 版本。

## 五、API 要不要快取

| API | 建議 | 原因 |
|---|---|---|
| 登入者的資料、帳務 | `no-store` | 共用電腦、上一頁都不該再看到 |
| 每個人不同，但可以省流量 | `private, no-cache` + `ETag` | 不讓 CDN 存，避免 A 看到 B 的資料 |
| 公開清單、設定值 | `public, max-age=60` | 擋掉大量重複請求 |
| `POST`、`PUT`、`DELETE` | 不用設 | 瀏覽器不會快取 |

::: danger 個人化的內容千萬不要讓 CDN 存
回應裡有登入者的資料，卻標成 `public` 或只寫 `max-age`，CDN 會把第一個人的內容送給後面所有人。
有登入的網站，預設值設 `private, no-cache` 最安全，需要公開快取的再個別打開。
:::

前端另外還有一層：[TanStack Query](/frontend/tanstack-query) 的快取在記憶體裡，和 HTTP 快取是兩回事。資料一直不更新時，兩層都要檢查。

## 六、清除快取

存進瀏覽器的檔案，**伺服器沒辦法叫它提早刪掉**。設了 `max-age=31536000` 又沒有換網址，就只能等一年。所以長期快取一定要搭配檔名雜湊。

| 情況 | 做法 |
|---|---|
| 自己測試 | DevTools → Network → 勾 **Disable cache**（要開著 DevTools） |
| 使用者電腦 | `Ctrl + F5`（手機沒有這個功能） |
| CDN | 後台手動清除，或部署時呼叫清除 API |
| 登出時清乾淨 | `Clear-Site-Data: "cache"` |

## 七、怎麼檢查

```bash
curl -I https://app.example.com/
curl -I https://app.example.com/assets/app-3f9a2c1b.js
```

DevTools 的 Network 面板，看 Size 欄：

| 顯示 | 意思 |
|---|---|
| `(memory cache)`、`(disk cache)` | 直接用快取，沒發請求 |
| 很小的數字，狀態 304 | 問過伺服器，沒變 |
| 完整大小，狀態 200 | 真的重新下載了 |

部署新版後檢查三件事：

- [ ] `index.html` 是 `no-cache`
- [ ] 帶雜湊的檔案是一年加 `immutable`
- [ ] 登入後的 API 是 `private` 或 `no-store`

## 參考資料

- [MDN：HTTP caching](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Caching)
- [更新網站後，手機把新舊版的檔案混著用](/pitfalls/stale-cache-mixed-versions)
- [nginx 設定檔指令速查](/devops/nginx-directives)
- [網頁效能：LCP、INP、CLS](/frontend/web-vitals)

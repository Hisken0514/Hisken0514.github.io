---
title: nginx 設定檔指令速查
date: 2026-12-15
tags: [nginx, config, directive, location, proxy, ssl]
order: 2
summary: nginx 設定是「區塊包區塊」：http 包 server，server 包 location；指令寫在越內層越優先。每行指令都以分號結尾，改完一律 nginx -t。
decideTitle: 決策速查：我想做的事要用哪個指令？
decide:
  - { q: 聽哪個 port, a: listen }
  - { q: 這個區塊負責哪個網域, a: server_name }
  - { q: 轉給後端程式, a: proxy_pass }
  - { q: 放靜態檔案, a: root / try_files }
  - { q: 轉址, a: return 301 }
  - { q: 上傳大小限制, a: client_max_body_size }
---

# nginx 設定檔指令速查

## 一、設定檔的結構

nginx 設定是一層一層的**區塊（context）**，每個指令都只能寫在特定區塊裡。

```nginx
# ── main：最外層，整個 nginx 程序的設定 ──
user www-data;
worker_processes auto;

events {                       # 連線處理方式
    worker_connections 1024;
}

http {                         # 所有 HTTP 相關設定
    include       mime.types;
    sendfile      on;

    server {                   # 一個網站（虛擬主機）
        listen      443 ssl;
        server_name app.example.com;

        location / {           # 這個網站底下的某個路徑
            proxy_pass http://127.0.0.1:3000;
        }
    }
}
```

| 區塊 | 寫在哪 | 作用 |
|---|---|---|
| main | 最外層 | 執行身分、worker 數量、log 位置 |
| `events` | main 裡 | 每個 worker 能處理多少連線 |
| `http` | main 裡 | 所有網站共用的 HTTP 設定 |
| `server` | http 裡 | 一個網站：哪個 port、哪個網域 |
| `location` | server 裡 | 某個網址路徑要怎麼處理 |
| `upstream` | http 裡 | 一組後端伺服器（負載平衡用） |

> 重點：外層的設定會被內層**繼承**，內層可以覆寫。例如 `http` 設了 `client_max_body_size 1m`，某個 `server` 可以改成 `200m`。

### 語法規則

- 每個指令以**分號 `;`** 結尾，漏掉是最常見的錯誤
- 區塊用 `{ }`，區塊後面不加分號
- `#` 開頭是註解
- `$` 開頭是變數，例如 `$host`、`$remote_addr`
- 一般網站的設定放在 `/etc/nginx/sites-available/`，主設定 `nginx.conf` 用 `include` 載入

## 二、main 與 events

| 指令 | 範例 | 作用 |
|---|---|---|
| `user` | `user www-data;` | worker 用哪個 Linux 帳號執行（影響能不能讀檔案） |
| `worker_processes` | `worker_processes auto;` | 開幾個 worker，`auto` = CPU 核心數 |
| `error_log` | `error_log /var/log/nginx/error.log warn;` | 錯誤 log 位置和等級 |
| `pid` | `pid /run/nginx.pid;` | 記錄主程序 PID 的檔案 |
| `include` | `include /etc/nginx/sites-enabled/*;` | 載入其他設定檔（任何區塊都能用） |
| `worker_connections` | `worker_connections 1024;` | （events 裡）每個 worker 最多同時幾個連線 |

## 三、http 區塊常用指令

| 指令 | 範例 | 作用 |
|---|---|---|
| `include mime.types` | `include mime.types;` | 依副檔名決定 `Content-Type`（`.css` → `text/css`） |
| `default_type` | `default_type application/octet-stream;` | 對不到副檔名時的類型 |
| `sendfile` | `sendfile on;` | 傳檔案時由系統直接送，效能較好 |
| `keepalive_timeout` | `keepalive_timeout 65;` | 連線閒置多久後關閉（秒） |
| `server_tokens` | `server_tokens off;` | 錯誤頁和 Header 不顯示 nginx 版本（資安建議關） |
| `access_log` | `access_log /var/log/nginx/access.log;` | 請求紀錄，`off` 可關閉 |
| `gzip` | `gzip on;` | 壓縮回應，減少傳輸量 |
| `gzip_types` | `gzip_types text/css application/javascript application/json;` | 哪些類型要壓縮（HTML 預設就會壓） |
| `client_max_body_size` | `client_max_body_size 200m;` | 請求內容大小上限，**預設 1m**，超過回 413 |

## 四、server 區塊：定義一個網站

| 指令 | 範例 | 作用 |
|---|---|---|
| `listen` | `listen 80;` | 聽哪個 port |
| | `listen 443 ssl;` | 聽 443 並啟用 TLS |
| | `listen 443 ssl default_server;` | 對不到網域時由這個區塊接手 |
| | `listen [::]:443 ssl;` | IPv6 |
| `http2` | `http2 on;` | 啟用 [HTTP/2](/devops/http2-http3)（1.25.1 以後的寫法，舊版寫在 `listen 443 ssl http2`） |
| `server_name` | `server_name app.example.com;` | 負責哪個網域 |
| | `server_name *.example.com;` | 萬用子網域 |
| | `server_name _;` | 慣用寫法，代表「不會對到任何真實網域」，常配 `default_server` |
| `root` | `root /var/www/myapp/dist;` | 靜態檔案的根目錄 |
| `index` | `index index.html;` | 請求資料夾時預設回哪個檔案 |
| `return` | `return 301 https://$host$request_uri;` | 直接回應或轉址，後面的設定都不執行 |
| `error_page` | `error_page 404 /404.html;` | 自訂錯誤頁 |

### SSL / HTTPS 相關

| 指令 | 範例 | 作用 |
|---|---|---|
| `ssl_certificate` | `ssl_certificate /etc/nginx/ssl/site.crt;` | 憑證檔（含中繼憑證的完整鏈） |
| `ssl_certificate_key` | `ssl_certificate_key /etc/nginx/ssl/site.key;` | 私鑰，權限要設嚴格 |
| `ssl_protocols` | `ssl_protocols TLSv1.2 TLSv1.3;` | 允許的 TLS 版本，舊的 TLS 1.0/1.1 不要開 |
| `ssl_session_cache` | `ssl_session_cache shared:SSL:10m;` | 快取 TLS 交握結果，加快重複連線 |
| `add_header` | `add_header Strict-Transport-Security "max-age=31536000" always;` | 加回應 Header（HSTS、CSP 等），`always` 代表錯誤回應也加 |

::: warning add_header 的繼承陷阱
內層區塊只要寫了**任何一個** `add_header`，外層的 `add_header` 就**全部不繼承**。
在 `location` 裡加一個 Header，`server` 層設好的安全 Header 就消失了。要嘛全部寫在同一層，要嘛內層全部重寫。

nginx 1.29.3 以後可以在 `http` 或 `server` 層寫 `add_header_inherit merge;`，內層就會變成「外層的加上自己的」。舊版看到這行會直接報錯，先用 `nginx -v` 確認版本。
:::

## 五、location 區塊：依路徑處理

### 比對規則

| 寫法 | 意思 | 範例 |
|---|---|---|
| `location = /path` | **完全相等** | `location = /favicon.ico` |
| `location ^~ /path` | 前綴符合，而且**不再檢查正規表示式** | `location ^~ /static/` |
| `location ~ regex` | 正規表示式（區分大小寫） | `location ~ \.php$` |
| `location ~* regex` | 正規表示式（不分大小寫） | `location ~* \.(jpg\|png)$` |
| `location /path` | 一般前綴符合 | `location /api/` |

**優先順序**：

1. `=` 完全相等：直接用
2. 找出**最長**的前綴（`^~` 和一般前綴放在一起比）。最長的那個剛好是 `^~`，就直接用
3. 正規表示式：依寫的順序，第一個符合的
4. 沒有符合的正規表示式，才用第 2 步找到的前綴

::: warning ^~ 只有在它是「最長前綴」時才有效
同時有 `^~ /static/`、`/static/img/` 和 `~ \.png$` 時，請求 `/static/img/a.png` 的最長前綴是 `/static/img/`（不是 `^~`），所以最後會被 `~ \.png$` 接走。
:::

### location 裡常用的指令

| 指令 | 範例 | 作用 |
|---|---|---|
| `try_files` | `try_files $uri $uri/ /index.html;` | 依序找檔案，都沒有就回最後一個。**SPA 一定要有**，不然重新整理會 404 |
| `alias` | `alias /data/uploads/;` | 把路徑換成另一個資料夾（和 `root` 的差別見下面） |
| `expires` | `expires 30d;` | 讓瀏覽器快取多久 |
| `deny` / `allow` | `allow 10.0.0.0/8; deny all;` | 依 IP 限制存取 |
| `limit_req` | `limit_req zone=api burst=10 nodelay;` | 限制請求頻率，見[限流](/devops/rate-limiting) |
| `auth_basic` | `auth_basic "Admin";` | 簡易帳密保護（搭配 `auth_basic_user_file`） |

### root 和 alias 的差別

```nginx
# 請求 /static/logo.png

location /static/ {
    root /var/www;          # → /var/www/static/logo.png（路徑「接在後面」）
}

location /static/ {
    alias /var/www/assets/; # → /var/www/assets/logo.png（路徑「替換掉」）
}
```

## 六、反向代理（proxy）指令

| 指令 | 範例 | 作用 |
|---|---|---|
| `proxy_pass` | `proxy_pass http://127.0.0.1:3000;` | 轉給後端 |
| `proxy_http_version` | `proxy_http_version 1.1;` | 用 HTTP/1.1 連後端（WebSocket、keepalive 需要） |
| `proxy_set_header Host` | `proxy_set_header Host $host;` | 傳原本的網域給後端 |
| `proxy_set_header X-Real-IP` | `proxy_set_header X-Real-IP $remote_addr;` | 傳使用者真實 IP |
| `proxy_set_header X-Forwarded-For` | `... $proxy_add_x_forwarded_for;` | 經過的 IP 清單 |
| `proxy_set_header X-Forwarded-Proto` | `... $scheme;` | 使用者是 http 還是 https |
| `proxy_set_header Upgrade` | `... $http_upgrade;` | WebSocket 升級（搭配 `Connection "upgrade"`） |
| `proxy_connect_timeout` | `proxy_connect_timeout 5s;` | 連上後端的逾時 |
| `proxy_read_timeout` | `proxy_read_timeout 300s;` | 等後端回應的逾時，**預設 60s**，超過回 504 |
| `proxy_buffering` | `proxy_buffering off;` | 關掉緩衝，SSE 這類串流回應需要 |

### proxy_pass 結尾斜線的差別

```nginx
# 請求 /api/users

location /api/ {
    proxy_pass http://127.0.0.1:3000;    # → 後端收到 /api/users（保留路徑）
}

location /api/ {
    proxy_pass http://127.0.0.1:3000/;   # → 後端收到 /users（去掉 /api/）
}
```

::: tip 一個斜線差很多
`proxy_pass` 後面**有沒有路徑**（包括單一個 `/`）決定要不要把 location 的前綴拿掉。後端收到的路徑不對時，先檢查這裡。
:::

### upstream：多台後端

```nginx
upstream api_backend {
    server 127.0.0.1:3001;
    server 127.0.0.1:3002;
    # least_conn;   # 改成「連線數最少的優先」，預設是輪流（round-robin）
}

server {
    location /api/ {
        proxy_pass http://api_backend;
    }
}
```

## 七、常用變數

| 變數 | 內容 | 範例值 |
|---|---|---|
| `$host` | 請求的網域 | `app.example.com` |
| `$request_uri` | 完整路徑＋查詢字串 | `/notes?id=1` |
| `$uri` | 路徑（不含查詢字串） | `/notes` |
| `$args` | 查詢字串 | `id=1` |
| `$scheme` | 協定 | `https` |
| `$remote_addr` | 使用者 IP | `203.0.113.5` |
| `$http_xxx` | 請求的 Header（小寫、`-` 換 `_`） | `$http_user_agent` |
| `$proxy_add_x_forwarded_for` | 原本的 X-Forwarded-For 加上使用者 IP | `203.0.113.5` |

## 八、完整範例：SPA 前端 + API 後端

```nginx
server {
    listen 80;
    server_name app.example.com;
    return 301 https://$host$request_uri;          # http → https
}

server {
    listen 443 ssl;
    http2 on;
    server_name app.example.com;

    ssl_certificate     /etc/nginx/ssl/site.crt;
    ssl_certificate_key /etc/nginx/ssl/site.key;
    ssl_protocols       TLSv1.2 TLSv1.3;

    server_tokens off;
    client_max_body_size 50m;

    # 安全 Header（全部寫在 server 層，避免繼承陷阱）
    add_header Strict-Transport-Security "max-age=31536000" always;
    add_header X-Content-Type-Options "nosniff" always;

    # 前端靜態檔案
    root /var/www/app/dist;
    index index.html;

    location / {
        try_files $uri $uri/ /index.html;          # SPA 路由
    }

    # 打包後的檔名帶 hash，可以快取很久（index.html 不行）
    location /assets/ {
        expires 1y;
    }

    # API 轉給後端
    location /api/ {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

`index.html` 要怎麼快取、更新後使用者才拿得到新版，見 [HTTP 快取](/frontend/http-caching)。前後端不同網域時的標頭寫法，見 [CORS 完整說明](/frontend/cors)。

## 參考資料

- [nginx 官方：指令索引](https://nginx.org/en/docs/dirindex.html)
- [nginx：location 比對規則](https://nginx.org/en/docs/http/ngx_http_core_module.html#location)
- [nginx：proxy 模組](https://nginx.org/en/docs/http/ngx_http_proxy_module.html)
- [nginx：headers 模組](https://nginx.org/en/docs/http/ngx_http_headers_module.html)（`add_header`、`expires`、`add_header_inherit`）
- [nginx 安裝與反向代理基礎](/devops/nginx-basics)

---
title: nginx 安裝與反向代理基礎
order: 1
date: 2026-12-15
tags: [nginx, reverse-proxy, https, ssl, server-block, deploy]
summary: nginx 站在使用者和應用程式中間，負責 HTTPS、網域分流和轉發請求；改完設定一定先 nginx -t 通過才 reload，一台機器上多個網站時不要動別人的設定檔。
decideTitle: 決策速查：要用哪個指令？
decide:
  - { q: 改完設定、檢查語法, a: sudo nginx -t }
  - { q: 套用設定（不中斷連線）, a: sudo systemctl reload nginx }
  - { q: 啟用一個網站, a: ln -s sites-available → sites-enabled }
  - { q: 在伺服器上測某個網域, a: curl --resolve 網域:443:伺服器IP }
  - { q: 看錯誤原因, a: sudo tail -f /var/log/nginx/error.log }
---

# nginx 安裝與反向代理基礎

## 一、nginx 在做什麼

nginx 是網頁伺服器，部署時最常拿來當**反向代理**：使用者只跟 nginx 講話，nginx 再把請求轉給後面真正的應用程式。

```mermaid
%%{init: {"htmlLabels": false, "flowchart": {"wrappingWidth": 400}}}%%
flowchart LR
  U[使用者瀏覽器] -- HTTPS 443 --> N[nginx]
  N -- HTTP 127.0.0.1:18000 --> A[應用程式容器]
  N -- HTTP 127.0.0.1:3000 --> B[另一個網站]
  A --> D[(資料庫)]
```

| nginx 負責 | 應用程式負責 |
|---|---|
| HTTPS 憑證、加密 | 商業邏輯 |
| 依網域分流到不同網站 | API、頁面 |
| 上傳大小、逾時限制 | 資料庫存取 |
| http 轉 https | 登入驗證 |

> 重點：應用程式只聽 `127.0.0.1`（本機），不直接對外；對外的只有 nginx 的 80 / 443。

## 二、安裝（Ubuntu）

```bash
sudo apt update
sudo apt install -y nginx
sudo systemctl enable --now nginx   # 開機自動啟動，並立即啟動
systemctl status nginx              # 看是否 active (running)
nginx -v                            # 看版本
```

防火牆要開 80、443：

```bash
sudo ufw allow 'Nginx Full'
```

## 三、設定檔放在哪裡

```
/etc/nginx/
├── nginx.conf              # 主設定（通常不用改）
├── sites-available/        # 所有網站的設定檔（草稿區）
│   ├── default
│   └── myapp
├── sites-enabled/          # 真正會生效的網站（放捷徑）
│   └── myapp -> ../sites-available/myapp
└── ssl/                    # 憑證（自己建的資料夾，名稱不固定）
    ├── example-com.crt
    └── example-com.key

/var/log/nginx/
├── access.log              # 每個請求的紀錄
└── error.log               # 出錯時先看這裡
```

- **sites-available**：寫設定的地方，放在這裡**不會生效**
- **sites-enabled**：用捷徑（symlink）指過去才生效，想停用就刪捷徑，原檔還在

::: warning 同一台機器有多個網站時
不要刪 `default` 或別人的設定檔。nginx 是**所有網站共用一個程序**，任何一份設定寫錯，reload 會影響所有網站。
:::

## 四、基本的反向代理設定

`/etc/nginx/sites-available/myapp`：

```nginx
# 1. http 一律轉到 https
server {
    listen 80;
    server_name app.example.com;
    return 301 https://$host$request_uri;
}

# 2. https 本體
server {
    listen 443 ssl;
    server_name app.example.com;

    ssl_certificate     /etc/nginx/ssl/example-com.crt;
    ssl_certificate_key /etc/nginx/ssl/example-com.key;

    client_max_body_size 200m;     # 上傳檔案大小上限（預設只有 1m）

    location / {
        proxy_pass http://127.0.0.1:18000;
        proxy_http_version 1.1;
        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 300s;       # 後端處理比較久的請求（預設 60 秒）
    }
}
```

### 每一行在做什麼

| 設定 | 說明 |
|---|---|
| `listen 443 ssl` | 聽 443 port，並啟用 TLS |
| `server_name` | 這個區塊負責哪個網域；一台機器多個網站就是靠它分流 |
| `ssl_certificate` / `_key` | 憑證和私鑰。萬用憑證（`*.example.com`）可以多個子網域共用 |
| `return 301 https://...` | 永久轉址到 https |
| `client_max_body_size` | 請求內容的大小上限，超過會回 **413** |
| `proxy_pass` | 轉給後面的應用程式 |
| `proxy_set_header Host` | 把原本的網域傳給後端，不然後端只會看到 `127.0.0.1` |
| `X-Forwarded-For` / `X-Real-IP` | 使用者的真實 IP，不然後端看到的都是 nginx 的 IP |
| `X-Forwarded-Proto` | 告訴後端使用者是用 https 連進來的（產生網址、判斷 Cookie Secure 時需要） |
| `proxy_read_timeout` | 等後端回應的時間上限，超過回 **504** |

### 要用 WebSocket 時

```nginx
location /ws/ {
    proxy_pass http://127.0.0.1:18000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade    $http_upgrade;
    proxy_set_header Connection "upgrade";
}
```

## 五、啟用網站與套用設定

```bash
# 1. 建捷徑，讓設定生效
sudo ln -sf /etc/nginx/sites-available/myapp /etc/nginx/sites-enabled/myapp

# 2. 檢查語法（一定要先做）
sudo nginx -t

# 3. 通過才 reload
sudo systemctl reload nginx
```

`nginx -t` 要看到這兩行才可以 reload：

```
nginx: the configuration file /etc/nginx/nginx.conf syntax is ok
nginx: configuration file /etc/nginx/nginx.conf test is successful
```

| 指令 | 差別 |
|---|---|
| `reload` | 重新讀設定，**不中斷**現有連線。平常改設定用這個 |
| `restart` | 整個停掉再啟動，會中斷連線。只有 reload 沒用時才用 |

## 六、nginx 怎麼決定由哪個 server 區塊處理

一台機器有很多網站時，請求進來後 nginx 依序判斷：

1. **先比對 `listen` 的位址和 port**：寫了明確 IP 的（例如 `listen 10.0.0.20:443`）比 `listen 443` 優先
2. **再比對 `server_name`**：看請求的 Host 是哪個網域
3. **都對不到**：交給 `default_server`，沒設的話就是第一個載入的區塊

這就是為什麼「用不同 IP 測同一個網域，可能跑到別的網站」。

## 七、在伺服器上測試（還沒設 DNS 也能測）

```bash
# 假裝 app.example.com 指向伺服器 IP，直接測 nginx
curl -k --resolve app.example.com:443:10.0.0.20 https://app.example.com/

# 只看回應標頭
curl -kI --resolve app.example.com:443:10.0.0.20 https://app.example.com/

# 跳過 nginx，直接測後端應用程式
curl -s http://127.0.0.1:18000/
```

- `--resolve 網域:port:IP`：不查 DNS，直接把這個網域當成那個 IP
- `-k`：不驗證憑證（測試用）

::: tip 測試順序
先測後端（`127.0.0.1:18000`）→ 再測 nginx（`--resolve` 伺服器 IP）→ 最後才用瀏覽器開網域。
哪一層失敗就知道問題在哪。
:::

## 八、常見錯誤碼

| 錯誤 | 通常是 |
|---|---|
| **502** Bad Gateway | 後端沒起來，或 `proxy_pass` 的 port 寫錯；nginx 也在容器裡時，可能是後端容器重建後 IP 變了（見 [Docker 網路](/devops/docker-networking)） |
| **504** Gateway Timeout | 後端處理太久，調大 `proxy_read_timeout` |
| **413** Request Entity Too Large | 上傳超過 `client_max_body_size` |
| **404**（nginx 樣式的頁面） | 請求被別的 server 區塊處理了，檢查 `server_name` |
| 憑證錯誤 | `ssl_certificate` 指到別的憑證，或網域不在憑證範圍內 |

## 九、常用指令

```bash
sudo nginx -t                              # 檢查設定
sudo systemctl reload nginx                # 套用設定
sudo nginx -T | less                       # 印出「實際生效」的完整設定
ls -l /etc/nginx/sites-enabled/            # 看哪些網站有啟用
sudo tail -f /var/log/nginx/error.log      # 即時看錯誤
sudo tail -f /var/log/nginx/access.log     # 即時看請求
```

後端拿到的網域、https 判斷不對，產生的網址就會錯，見[用 Request.Host 組對外網址，換個環境就錯](/pitfalls/request-host-public-url)。

## 參考資料

- [nginx 官方文件：Beginner's Guide](https://nginx.org/en/docs/beginners_guide.html)
- [nginx：How nginx processes a request](https://nginx.org/en/docs/http/request_processing.html)
- [nginx：proxy 模組](https://nginx.org/en/docs/http/ngx_http_proxy_module.html)
- [Docker Compose 部署流程](/devops/docker-compose-deploy)
- [nginx 設定檔指令速查](/devops/nginx-directives)
- [nginx 測試時跑到別的網站、上傳 413、DNS 查不到](/pitfalls/nginx-test-wrong-site)
- [curl 速查](/tools/curl)（`--resolve`、看標頭、量時間）

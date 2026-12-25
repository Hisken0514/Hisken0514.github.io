---
title: nginx 測試時跑到別的網站、上傳 413、DNS 查不到
date: 2026-12-15
tags: [nginx, curl, dns, 413, server-name, deploy]
summary: 一台 nginx 多個網站時，用 127.0.0.1 測可能落到別的 server 區塊，改用伺服器 IP 測；上傳 413 要調 client_max_body_size；內網網域要加在內部 DNS，不是公開的 DNS 服務。
---

# nginx 測試時跑到別的網站、上傳 413、DNS 查不到

::: danger 問題
在一台已經有很多網站的 nginx 上新增一個網站，遇到：

1. 用 `curl --resolve app.example.com:443:127.0.0.1 ...` 測，回來的是**另一個網站**的頁面，以為設定寫錯
2. 複製範例設定後 `nginx -t` 失敗，或網站顯示的是錯的憑證
3. 上傳檔案時回 **413 Request Entity Too Large**
4. 一切設定好，`nslookup app.example.com` 卻查不到
:::

## 環境

- Ubuntu + nginx，同一台機器上有多個子網域網站，共用萬用憑證
- 內網使用公司自己的 DNS 伺服器
- 新網站要能上傳大檔案（批次匯入）

## 原因與解法

### 1. 用 127.0.0.1 測，跑到別的網站

**原因**：nginx 選 server 區塊時，**先比對 `listen` 的位址，再比對 `server_name`**。
最常見的情況是別的網站寫了 `listen 127.0.0.1:443` 這種明確位址，從 `127.0.0.1` 進來的請求就會優先交給它，根本輪不到比對網域。
（實際是哪個區塊接走的，可以用下面的 `nginx -T` 確認。）

**解法**：用伺服器對外的 IP 測，和使用者真正連進來的路徑一樣：

```bash
curl -k --resolve app.example.com:443:10.0.0.20 https://app.example.com/
```

想知道到底有哪些 server 區塊在聽什麼：

```bash
sudo nginx -T | grep -E "listen|server_name"
```

### 2. 範例設定沒改乾淨

**原因**：設定檔裡還留著範例的 `server_name app.example.com`、範例憑證路徑。

**解法**：複製範例後，搜尋所有 `example` 換掉，再 `nginx -t`：

```bash
grep -n "example" /etc/nginx/sites-available/myapp
sudo nginx -t
```

### 3. 上傳 413

**原因**：nginx 的 `client_max_body_size` 預設只有 **1MB**，超過就直接回 413，請求根本沒送到後端。

**解法**：在 server 區塊裡調大，處理時間長的話一起調逾時：

```nginx
server {
    client_max_body_size 200m;
    location / {
        proxy_pass http://127.0.0.1:18000;
        proxy_read_timeout 300s;
    }
}
```

### 4. DNS 查不到

**原因**：網域記錄加錯地方。公司內網的網域是由**內部 DNS 伺服器**（例如 Windows AD DNS）解析，不是在 Cloudflare 這類公開 DNS 服務上設定。

**解法**：到內部 DNS 伺服器新增 A 記錄。Windows AD DNS 可以用 PowerShell：

```powershell
Add-DnsServerResourceRecordA -ComputerName <DNS伺服器> -ZoneName "example.com" -Name "app" -IPv4Address "10.0.0.20"
```

確認：

```powershell
nslookup app.example.com
```

::: tip 下次怎麼避免
- 測 nginx 一律用**伺服器 IP** 搭配 `--resolve`，不要用 `127.0.0.1`
- 複製範例設定後，`grep example` 確認都換掉了
- 有上傳功能的網站，一開始就設 `client_max_body_size`
- 新網域先問清楚由哪一台 DNS 管
- 多網站共用的 nginx：**`nginx -t` 沒過絕對不 reload**，不要刪別人的設定檔
:::

## 參考資料

- [nginx：How nginx processes a request](https://nginx.org/en/docs/http/request_processing.html)
- [nginx：client_max_body_size](https://nginx.org/en/docs/http/ngx_http_core_module.html#client_max_body_size)
- [nginx 安裝與反向代理基礎](/devops/nginx-basics)
- [DNS 與 dig 指令](/devops/dns-dig)
- [curl 速查](/tools/curl)（`--resolve` 的用法）

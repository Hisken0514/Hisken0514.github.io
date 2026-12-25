---
title: SSL / TLS 與憑證
order: 7
date: 2026-12-15
tags: [ssl, tls, https, certificate, openssl, sni, lets-encrypt]
summary: SSL 是 TLS 的舊名，現在實際用的都是 TLS 1.2 / 1.3。憑證證明「這個網域真的是你的」，瀏覽器靠憑證鏈一路驗到信任的根憑證；憑證有效期越來越短（2026 年起最長 200 天），一定要自動續期。
decideTitle: 決策速查：我要做什麼？
decide:
  - { q: "看網站用的憑證", a: "openssl s_client -connect 網域:443" }
  - { q: "看憑證檔內容、到期日", a: "openssl x509 -in 檔案 -noout -dates" }
  - { q: "確認私鑰和憑證是一對", a: "比對兩者公鑰的雜湊" }
  - { q: "免費憑證＋自動續期", a: "Let's Encrypt + certbot" }
  - { q: "要允許哪些 TLS 版本", a: "只開 TLSv1.2 TLSv1.3" }
---

# SSL / TLS 與憑證

## 一、SSL 和 TLS 是什麼關係

TLS（Transport Layer Security）是讓網路連線**加密**、並**確認對方身分**的協定。HTTPS = HTTP + TLS。

| 版本 | 年份 | 狀態 |
|---|---|---|
| SSL 2.0 / 3.0 | 1995 / 1996 | ❌ 已淘汰，有嚴重漏洞 |
| TLS 1.0 / 1.1 | 1999 / 2006 | ❌ 已淘汰，主流瀏覽器不再支援 |
| TLS 1.2 | 2008 | ✅ 仍廣泛使用 |
| TLS 1.3 | 2018 | ✅ 最新，更快、更安全 |

> 重點：大家口中的「SSL 憑證」，實際上用的都是 **TLS**。SSL 只是習慣叫法沿用下來。

### TLS 做了三件事

| 功能 | 防什麼 |
|---|---|
| **加密** | 別人攔截也看不懂內容（防竊聽） |
| **身分驗證** | 確認連到的真的是 `example.com`，不是假冒的（防中間人攻擊） |
| **完整性** | 傳輸內容被竄改會被發現 |

## 二、TLS 交握（handshake）

連線一開始，瀏覽器和伺服器要先「交握」，協商加密方式、驗證憑證、產生這次連線用的金鑰。

```mermaid
sequenceDiagram
  participant B as 瀏覽器
  participant S as 伺服器
  B->>S: ClientHello（支援的 TLS 版本、加密套件、網域名稱 SNI、金鑰交換參數）
  S->>B: ServerHello（選定的版本和套件、金鑰交換參數）
  S->>B: 憑證 + 簽章（證明自己擁有私鑰）
  S->>B: Finished
  B->>B: 驗證憑證鏈、網域、有效期
  B->>S: Finished
  Note over B,S: 雙方算出相同的連線金鑰，之後全部加密傳輸
```

- **TLS 1.3 只要一個來回（1-RTT）**就完成交握，TLS 1.2 要兩個來回
- 憑證裡的**公鑰**用來驗證身分；真正加密資料的是交握時協商出來的**對稱金鑰**（比較快）
- 每次連線的金鑰都不同（前向保密）：就算私鑰日後外洩，以前錄下來的流量也解不開

### SNI：一個 IP 放很多網站

ClientHello 裡會帶上要連的網域（**SNI**，Server Name Indication），伺服器才知道要拿哪一張憑證出來。
一台 nginx 掛很多 HTTPS 網站就是靠它。

## 三、憑證是什麼

憑證 = **網域 + 公鑰 + 有效期 + 發行者的簽章**。由憑證機構（CA）簽發，證明「這把公鑰屬於這個網域」。

```
Subject:  CN = app.example.com          ← 這張憑證是給誰的
SAN:      app.example.com, www.example.com   ← 實際有效的網域清單
Issuer:   Let's Encrypt R11             ← 誰簽發的
Valid:    2026-12-01 ~ 2027-03-01       ← 有效期
Public Key: (RSA 2048 / ECDSA P-256)
Signature: (CA 用私鑰簽的)
```

::: tip 網域要看 SAN，不是 CN
現代瀏覽器只看 **SAN**（Subject Alternative Name）欄位判斷憑證適用哪些網域。CN 只是習慣保留。
:::

### 憑證鏈（chain of trust）

```mermaid
%%{init: {"htmlLabels": false, "flowchart": {"wrappingWidth": 400}}}%%
flowchart TD
  R[根憑證 Root CA<br/>內建在作業系統、瀏覽器] -- 簽發 --> I[中繼憑證 Intermediate CA]
  I -- 簽發 --> L[你的網站憑證 Leaf]
```

- 瀏覽器內建一份**信任的根憑證清單**
- 根憑證不直接簽網站憑證，而是透過**中繼憑證**
- 伺服器要送出「網站憑證 + 中繼憑證」，瀏覽器才能一路驗證到根憑證

::: warning 少了中繼憑證
nginx 的 `ssl_certificate` 要放**完整鏈**（網站憑證在前、中繼憑證接在後面，常見檔名 `fullchain.pem`）。
只放網站憑證的話，有些瀏覽器會自己補，但手機 App、curl、其他伺服器常常會報「無法驗證憑證」。
:::

### 憑證種類

| 依驗證程度 | 驗證什麼 | 常見用途 |
|---|---|---|
| **DV**（Domain Validation） | 只驗證你控制這個網域 | 一般網站（Let's Encrypt 都是 DV） |
| **OV**（Organization Validation） | 另外驗證公司真實存在 | 企業網站 |
| **EV**（Extended Validation） | 更嚴格的公司審查 | 金融業（瀏覽器已不再特別顯示） |

| 依涵蓋範圍 | 範例 | 說明 |
|---|---|---|
| 單一網域 | `app.example.com` | 只有這個網域 |
| 多網域（SAN） | `a.com`、`b.com` | 一張憑證列多個網域 |
| 萬用（Wildcard） | `*.example.com` | 所有**一層**子網域；不包含 `example.com` 本身，也不包含 `a.b.example.com` |

### 檔案格式

| 副檔名 | 內容 |
|---|---|
| `.crt` / `.pem` / `.cer` | 憑證（PEM 格式是 `-----BEGIN CERTIFICATE-----` 開頭的文字） |
| `.key` | 私鑰，**絕對不能外流**，權限設成 `600` |
| `fullchain.pem` | 網站憑證 + 中繼憑證 |
| `.csr` | 憑證簽署請求，向 CA 申請時送出 |
| `.pfx` / `.p12` | 憑證 + 私鑰打包在一起（Windows / IIS 常用，有密碼保護） |

## 四、憑證有效期越來越短

CA/Browser Forum 通過 SC-081v3 提案，公開憑證的最長有效期分階段縮短：

| 簽發日期 | 最長有效期 |
|---|---|
| 2026 年 3 月 15 日以前 | 398 天 |
| **2026 年 3 月 15 日起** | **200 天** |
| 2027 年 3 月 15 日起 | 100 天 |
| 2029 年 3 月 15 日起 | 47 天 |

> 結論：**手動換憑證會越來越不實際，一定要自動續期**。

## 五、Let's Encrypt + certbot（免費、自動續期）

```bash
sudo apt install -y certbot python3-certbot-nginx

# 申請並自動改 nginx 設定
sudo certbot --nginx -d app.example.com

# 測試自動續期
sudo certbot renew --dry-run

# 看已申請的憑證
sudo certbot certificates
```

- 憑證放在 `/etc/letsencrypt/live/網域/`，`fullchain.pem` 和 `privkey.pem`
- 安裝後會自動建立排程（systemd timer），快到期時自動續期
- 用 `--nginx` 申請的，續期後會自動 reload nginx；用 `certonly` 申請的要自己加 `--deploy-hook "systemctl reload nginx"`，不然檔案換了，nginx 還在用舊憑證
- 要申請**萬用憑證**必須用 **DNS 驗證**（在 DNS 加一筆 TXT 記錄）

::: warning Let's Encrypt 的憑證會越來越短
| 簽發日期 | 有效期 |
|---|---|
| 2027 年 2 月 10 日以前 | 90 天 |
| 2027 年 2 月 10 日起 | 64 天 |
| 2028 年 | 45 天 |

自己寫的排程不要寫死「申請後第 60 天續期」，改成剩下三分之一效期時續期，或用支援 ARI（由 CA 告訴你什麼時候該續）的工具。新版 certbot 兩種都會自動處理。
:::

::: tip 內網網站怎麼辦
Let's Encrypt 要能從外部驗證網域。內網網站常見做法：
- 公司已有的萬用憑證（例如 `*.example.com`）共用
- 用 DNS 驗證申請（不需要從外部連到伺服器）
- 公司自建內部 CA，但每台電腦都要安裝內部根憑證
:::

## 六、openssl 常用指令

### 看網站實際送出的憑證

```bash
# 連線並顯示憑證鏈
openssl s_client -connect app.example.com:443 -servername app.example.com

# 只看到期日和發行者
echo | openssl s_client -connect app.example.com:443 -servername app.example.com 2>/dev/null \
  | openssl x509 -noout -subject -issuer -dates

# 看憑證適用哪些網域（SAN）
echo | openssl s_client -connect app.example.com:443 -servername app.example.com 2>/dev/null \
  | openssl x509 -noout -ext subjectAltName

# 測試是否支援某個 TLS 版本
openssl s_client -connect app.example.com:443 -tls1_3 </dev/null
openssl s_client -connect app.example.com:443 -tls1_1 </dev/null   # 應該失敗
```

- `-servername`：送出 SNI。**不加的話，一個 IP 多個網站時可能拿到別的網站的憑證**
- 輸出裡 `Verify return code: 0 (ok)` 代表憑證鏈驗證成功

### 看憑證檔案

```bash
openssl x509 -in site.crt -noout -text        # 完整內容
openssl x509 -in site.crt -noout -dates       # 有效期
openssl x509 -in site.crt -noout -subject -issuer
openssl x509 -in site.crt -noout -checkend 2592000 && echo "30 天內不會過期"
```

### 確認私鑰和憑證是一對

```bash
openssl x509 -in site.crt -noout -pubkey | openssl sha256
openssl pkey -in site.key -pubout        | openssl sha256
# 兩個雜湊值一樣才是一對
```

nginx 報 `key values mismatch` 就是這兩個對不上。

### 產生私鑰和 CSR、自簽憑證

```bash
# 產生私鑰 + CSR（向 CA 申請用）
openssl req -new -newkey rsa:2048 -nodes \
  -keyout site.key -out site.csr -subj "/CN=app.example.com"

# 自簽憑證（只適合測試，瀏覽器會警告）
openssl req -x509 -newkey rsa:2048 -nodes -days 365 \
  -keyout dev.key -out dev.crt -subj "/CN=localhost"
```

### 格式轉換

```bash
# PFX → PEM（拆出憑證和私鑰）
openssl pkcs12 -in site.pfx -clcerts -nokeys -out site.crt
openssl pkcs12 -in site.pfx -nocerts -nodes -out site.key

# PEM → PFX
openssl pkcs12 -export -in site.crt -inkey site.key -certfile chain.crt -out site.pfx
```

## 七、nginx 的 TLS 設定

```nginx
server {
    listen 443 ssl;
    server_name app.example.com;

    ssl_certificate     /etc/nginx/ssl/fullchain.pem;   # 完整鏈
    ssl_certificate_key /etc/nginx/ssl/privkey.pem;

    ssl_protocols TLSv1.2 TLSv1.3;                      # 不開舊版本
    ssl_prefer_server_ciphers off;                      # TLS 1.3 交給用戶端選
    ssl_session_cache shared:SSL:10m;
    ssl_session_timeout 1d;

    add_header Strict-Transport-Security "max-age=31536000" always;   # HSTS
}
```

想要經過驗證的完整設定，可以用 [Mozilla SSL Configuration Generator](https://ssl-config.mozilla.org/) 產生。

## 八、常見錯誤

| 瀏覽器 / 工具顯示 | 原因 | 解法 |
|---|---|---|
| `NET::ERR_CERT_DATE_INVALID` | 憑證過期，或電腦時間錯 | 續期；檢查伺服器時間 |
| `NET::ERR_CERT_COMMON_NAME_INVALID` | 網域不在憑證的 SAN 裡 | 換對的憑證；萬用憑證只涵蓋一層子網域 |
| `unable to get local issuer certificate` | 少了中繼憑證 | `ssl_certificate` 改用 fullchain |
| `NET::ERR_CERT_AUTHORITY_INVALID` | 自簽或內部 CA 簽的，不被信任 | 換公開 CA 的憑證，或在電腦上安裝內部根憑證 |
| nginx：`key values mismatch` | 私鑰和憑證不是一對 | 用上面的指令比對 |
| `ERR_SSL_VERSION_OR_CIPHER_MISMATCH` | 雙方沒有共同支援的版本或加密套件 | 檢查 `ssl_protocols` |
| 拿到別的網站的憑證 | 沒送 SNI，或 server_name 對不到 | openssl 加 `-servername`；curl 用 `--resolve`，不要直接連 `https://IP`；檢查 nginx 設定 |

## 參考資料

- [MDN：Transport Layer Security](https://developer.mozilla.org/en-US/docs/Web/Security/Transport_Layer_Security)
- [CA/Browser Forum：Ballot SC081v3](https://cabforum.org/2025/04/11/ballot-sc081v3-introduce-schedule-of-reducing-validity-and-data-reuse-periods/)
- [Let's Encrypt：Getting Started](https://letsencrypt.org/getting-started/)
- [Mozilla SSL Configuration Generator](https://ssl-config.mozilla.org/)
- [Let's Encrypt：64-Day Certificate Lifetimes Coming Feb 2027](https://letsencrypt.org/2026/10/07/64-day-certs)
- [DNS 與 dig 指令](/devops/dns-dig)
- [curl 速查](/tools/curl)
- [GitHub Pages 部署](/tools/github-pages)（自訂網域的憑證由 GitHub 處理）

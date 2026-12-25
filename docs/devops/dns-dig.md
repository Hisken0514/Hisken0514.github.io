---
title: DNS 與 dig 指令
order: 8
date: 2026-12-15
tags: [dns, dig, nslookup, a-record, cname, ttl, network]
summary: DNS 把網域翻譯成 IP，查詢會經過快取、遞迴解析器、根伺服器、TLD、權威伺服器。改了 DNS 沒生效，通常是 TTL 快取還沒過期，或是改錯了 DNS 伺服器（內網和公網各一套）。用 dig 可以指定伺服器、看 TTL、追查整條路徑。
decideTitle: 決策速查：dig 怎麼下？
decide:
  - { q: "網域指到哪個 IP", a: "dig 網域 +short" }
  - { q: "問指定的 DNS 伺服器", a: "dig @伺服器 網域" }
  - { q: "查其他記錄類型", a: "dig 網域 MX / TXT / CNAME" }
  - { q: "IP 反查網域", a: "dig -x IP" }
  - { q: "從根開始追整條路徑", a: "dig 網域 +trace" }
---

# DNS 與 dig 指令

## 一、DNS 在做什麼

DNS（Domain Name System）就是網路的電話簿：把 `app.example.com` 翻譯成 `203.0.113.10` 這種 IP。

```mermaid
sequenceDiagram
  participant B as 瀏覽器 / 作業系統
  participant R as 遞迴解析器（ISP、公司 DNS、8.8.8.8）
  participant Root as 根伺服器
  participant TLD as .com 伺服器
  participant A as 權威伺服器（example.com）
  B->>R: app.example.com 的 IP？
  R->>Root: 誰管 .com？
  Root->>R: 去問 .com 伺服器
  R->>TLD: 誰管 example.com？
  TLD->>R: 去問 example.com 的權威伺服器
  R->>A: app.example.com 的 IP？
  A->>R: 203.0.113.10（TTL 300）
  R->>B: 203.0.113.10（並快取 300 秒）
```

| 角色 | 做什麼 |
|---|---|
| **本機快取** | 瀏覽器、作業系統先查自己記得的 |
| **遞迴解析器**（Resolver） | 幫你一路問到答案，並快取。公司 DNS、ISP、`8.8.8.8`、`1.1.1.1` |
| **根伺服器** | 指出誰管 `.com`、`.tw` 這些頂級網域 |
| **TLD 伺服器** | 指出誰管 `example.com` |
| **權威伺服器**（Authoritative） | 真正存放 `example.com` 記錄的地方，例如 Cloudflare、Route 53、公司的 AD DNS |

> 重點：**你改記錄的地方是權威伺服器**；大家查詢時問的通常是遞迴解析器，它會依 TTL 快取舊答案。

## 二、常見記錄類型

| 類型 | 作用 | 範例 |
|---|---|---|
| **A** | 網域 → IPv4 | `app.example.com → 203.0.113.10` |
| **AAAA** | 網域 → IPv6 | `app.example.com → 2001:db8::10` |
| **CNAME** | 網域 → 另一個網域（別名） | `www.example.com → app.example.com` |
| **MX** | 收信伺服器 | `example.com → 10 mail.example.com` |
| **TXT** | 任意文字 | 網域驗證、SPF、DKIM、DMARC |
| **NS** | 這個網域由哪些權威伺服器管 | `example.com → ns1.cloudflare.com` |
| **SOA** | 這個區域的管理資訊（序號、更新間隔） | |
| **PTR** | IP → 網域（反向解析） | `10.113.0.203.in-addr.arpa → app.example.com` |
| **SRV** | 服務的主機和 port | AD、SIP、XMPP 常用 |
| **CAA** | 允許哪些 CA 為這個網域簽憑證 | `example.com CAA 0 issue "letsencrypt.org"` |

::: warning CNAME 的限制
- 有 CNAME 的名稱**不能再有其他記錄**
- 根網域（`example.com` 本身）不能設 CNAME，因為它一定有 NS、SOA。
  Cloudflare 等服務提供「CNAME 攤平」或 ALIAS 記錄來解決
:::

### TTL：快取多久

每筆記錄都有 TTL（秒），解析器會快取這麼久。

| 情況 | 建議 |
|---|---|
| 平常 | 3600（1 小時）或更長 |
| **準備搬家、換 IP 前** | 先改成 60～300，**等舊 TTL 過完**再換 IP |
| 換完確認沒問題 | 再改回長的 TTL |

## 三、dig 基本用法

```bash
# 安裝（Ubuntu / Debian）
sudo apt install -y dnsutils
# macOS 內建；Windows 可以用 nslookup 或 Resolve-DnsName
```

### 基本查詢

```bash
dig app.example.com
```

```
; <<>> DiG 9.18 <<>> app.example.com
;; ->>HEADER<<- opcode: QUERY, status: NOERROR, id: 4242
;; flags: qr rd ra; QUERY: 1, ANSWER: 1, AUTHORITY: 0, ADDITIONAL: 1

;; QUESTION SECTION:
;app.example.com.            IN    A

;; ANSWER SECTION:
app.example.com.     300     IN    A    203.0.113.10

;; Query time: 12 msec
;; SERVER: 127.0.0.53#53(127.0.0.53) (UDP)
;; WHEN: Tue Dec 15 10:00:00 CST 2026
;; MSG SIZE  rcvd: 60
```

### 輸出怎麼看

| 欄位 | 意思 |
|---|---|
| `status: NOERROR` | 查詢成功 |
| `status: NXDOMAIN` | **網域不存在** |
| `status: SERVFAIL` | DNS 伺服器出錯（常見是 DNSSEC 驗證失敗、上游掛掉） |
| `status: REFUSED` | 伺服器拒絕回答（例如不對外提供查詢） |
| `flags: aa` | 這是**權威伺服器**直接給的答案 |
| `flags: rd ra` | 有要求遞迴、伺服器也支援遞迴 |
| `ANSWER SECTION` | 答案。`300` 是剩下的 TTL 秒數 |
| `SERVER` | **是哪台 DNS 伺服器回答的**（排查內外網問題時很重要） |
| `Query time` | 花了多久，很短通常代表命中快取 |

## 四、dig 常用寫法

```bash
# 只要答案
dig app.example.com +short

# 查其他記錄類型
dig example.com MX +short
dig example.com TXT +short
dig example.com NS +short
dig www.example.com CNAME +short
dig example.com AAAA +short
dig example.com CAA +short

# 指定問哪台 DNS 伺服器
dig @8.8.8.8 app.example.com +short        # Google
dig @1.1.1.1 app.example.com +short        # Cloudflare
dig @10.0.0.10 app.example.com +short      # 公司內網 DNS

# 直接問權威伺服器（不經過任何快取）
dig example.com NS +short                  # 先找出權威伺服器
dig @ns1.cloudflare.com app.example.com    # 再直接問它

# 反向解析：IP → 網域
dig -x 203.0.113.10 +short

# 從根伺服器開始追整條路徑
dig app.example.com +trace

# 精簡輸出：只顯示答案區段
dig app.example.com +noall +answer

# 一次查很多個
dig +short app.example.com api.example.com www.example.com
```

| 參數 | 作用 |
|---|---|
| `@伺服器` | 指定問哪台 DNS |
| `+short` | 只顯示答案 |
| `+noall +answer` | 只顯示答案區段（保留 TTL、類型） |
| `+trace` | 從根伺服器一路追下去 |
| `-x` | 反向查詢 |
| `+tcp` | 用 TCP 查詢 |
| `-4` / `-6` | 只用 IPv4 / IPv6 連 DNS 伺服器 |

## 五、其他查詢工具

```bash
# nslookup（Windows、Linux 都有）
nslookup app.example.com
nslookup app.example.com 8.8.8.8           # 指定伺服器
nslookup -type=MX example.com

# host（簡單好讀）
host app.example.com
host -t TXT example.com

# 看作業系統實際怎麼解析（會讀 /etc/hosts）
getent hosts app.example.com
```

```powershell
# Windows PowerShell
Resolve-DnsName app.example.com
Resolve-DnsName app.example.com -Server 8.8.8.8 -Type MX
ipconfig /displaydns                       # 看本機快取
ipconfig /flushdns                         # 清本機快取
```

::: tip dig 不會讀 /etc/hosts
`dig`、`nslookup` 直接問 DNS 伺服器，**不看 `/etc/hosts`**（Windows 是 `C:\Windows\System32\drivers\etc\hosts`）。
`ping`、瀏覽器、`curl` 會先看 hosts 檔。所以 dig 結果和瀏覽器不一樣時，檢查一下 hosts 檔。
:::

## 六、清除 DNS 快取

| 系統 | 指令 |
|---|---|
| Windows | `ipconfig /flushdns` |
| macOS | `sudo dscacheutil -flushcache; sudo killall -HUP mDNSResponder` |
| Linux（systemd-resolved） | `sudo resolvectl flush-caches` |
| Chrome | 網址列輸入 `chrome://net-internals/#dns` → Clear host cache |

只能清**自己這端**的快取。公司 DNS、ISP 的快取要等 TTL 過期。

## 七、內網 DNS 和公開 DNS

公司常有**兩套 DNS**：

| | 內網 DNS（例如 AD DNS） | 公開 DNS（例如 Cloudflare） |
|---|---|---|
| 誰查得到 | 只有公司網路裡的電腦 | 全世界 |
| 放什麼 | 內部系統（`intranet.example.com`、內網 IP） | 對外網站 |
| 在哪裡改 | 公司 DNS 伺服器（Windows 伺服器管理員 → DNS） | DNS 服務商的後台 |

同一個網域在內外網可以解析成不同 IP（split-horizon DNS）。

```bash
# 比對內外網的答案
dig @10.0.0.10 app.example.com +short   # 內網 DNS
dig @1.1.1.1   app.example.com +short   # 公開 DNS
```

## 八、排查流程：網域連不到

```mermaid
%%{init: {"htmlLabels": false, "flowchart": {"wrappingWidth": 400}}}%%
flowchart TD
  A[網域連不到] --> B{dig +short 有回 IP 嗎？}
  B -- 沒有 NXDOMAIN --> C[記錄沒建 / 建錯 DNS 伺服器 / 拼錯]
  B -- 有 --> D{IP 對嗎？}
  D -- 不對 --> E[還是舊記錄：TTL 快取，或改錯地方]
  D -- 對 --> F{ping / curl IP 通嗎？}
  F -- 不通 --> G[防火牆、伺服器沒開、網路不通]
  F -- 通 --> H[DNS 沒問題，檢查 nginx、憑證、應用程式]
```

| 狀況 | 檢查 |
|---|---|
| 剛新增的記錄查不到 | 是不是加在對的 DNS 伺服器（內網 / 公網）；用 `dig @權威伺服器` 確認有沒有存進去 |
| 改了 IP，有人連新的有人連舊的 | TTL 快取還沒過期，等或清快取 |
| `dig` 對了但瀏覽器不對 | 瀏覽器快取、hosts 檔、公司 proxy |
| 內網查得到外網查不到 | 只加在內網 DNS |
| `SERVFAIL` | DNSSEC 設定錯誤、權威伺服器掛掉 |

## 參考資料

- [Cloudflare Learning：What is DNS?](https://www.cloudflare.com/learning/dns/what-is-dns/)
- [ISC：dig 手冊](https://bind9.readthedocs.io/en/latest/manpages.html#dig-dns-lookup-utility)
- [SSL / TLS 與憑證](/devops/ssl-tls)
- [GitHub Pages 部署](/tools/github-pages)（自訂網域要加哪些記錄）
- [curl 速查](/tools/curl)（`--resolve`：DNS 還沒設好就先測）
- [nginx 測試時跑到別的網站、上傳 413、DNS 查不到](/pitfalls/nginx-test-wrong-site)

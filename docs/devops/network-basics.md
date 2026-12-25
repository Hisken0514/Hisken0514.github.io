---
title: 網路基礎：IP、網段、port，以及連不到時是哪一層的問題
date: 2026-12-25
order: 23
tags: [network, ip, cidr, 網段, nat, port, tcp, timeout, econnrefused, econnreset, etimedout, latency, keep-alive, firewall]
summary: 連不到時，先看是馬上失敗還是等很久。馬上失敗代表對方有回應，通常是 port 錯或程式沒啟動；等很久代表封包被丟掉，去查防火牆。網段 /24 是 256 個 IP。所有對外的連線都要自己設逾時，很多函式庫預設會等好幾分鐘，甚至永遠等下去。
decideTitle: 決策速查：這個錯誤是哪裡的問題？
decide:
  - { q: "Connection refused，馬上失敗", a: "機器有到，但沒有程式在聽：port、有沒有啟動、是不是只聽 127.0.0.1" }
  - { q: "Timeout，等很久", a: "封包被丟掉：防火牆、安全群組、IP 錯" }
  - { q: "Could not resolve host", a: "DNS：名稱打錯、查詢的 DNS 不對" }
  - { q: "wrong version number", a: "用 https 去連一個 http 的 port" }
  - { q: "Connection reset", a: "對方中途切斷：程式當掉、代理伺服器逾時" }
---

# 網路基礎：IP、網段、port，以及連不到時是哪一層的問題

## 一、連線要經過五關

每一關的錯誤訊息都不一樣，看訊息就知道卡在哪裡：

| 順序 | 在做什麼 | 失敗時 |
|---|---|---|
| 1 | DNS：名稱換成 IP | `Could not resolve host`、`ENOTFOUND` |
| 2 | 封包送到那台機器 | 等很久，然後 `Timeout` |
| 3 | 那台機器上有程式在聽這個 port | `Connection refused`，**馬上**失敗 |
| 4 | TLS：確認憑證、加密 | 憑證過期、`wrong version number` |
| 5 | HTTP：程式處理請求 | `4xx`、`5xx` |

看到 `404` 或 `500`，代表前面四關都通了，不用再查網路，去看程式的 [log](/devops/logging)。

### 錯誤訊息對照

在本機一個一個重現的結果：

| 狀況 | 花多久 | `curl` | Node 的 `e.cause.code` |
|---|---|---|---|
| 名稱不存在 | 馬上 | `(6) Could not resolve host` | `ENOTFOUND` |
| port 沒有人在聽 | 馬上 | `(7) Couldn't connect to server` | `ECONNREFUSED` |
| 程式只聽 `127.0.0.1`，從別台連 | 馬上 | 同上（經過 Docker 的 `-p` 時是 `reset`） | `ECONNREFUSED` |
| 封包被防火牆丟掉 | **10 秒** | `(28) Timeout was reached` | `UND_ERR_CONNECT_TIMEOUT` |
| 同網段裡沒有這台機器 | 3 秒 | `(7)` | `EHOSTUNREACH` |
| 用 `https` 連到 `http` 的 port | 馬上 | `(35) … wrong version number` | `ERR_SSL_WRONG_VERSION_NUMBER` |
| 對方收到請求後中斷 | 馬上 | `(56) Connection reset by peer` | `ECONNRESET` |
| 對方收到請求後關閉，什麼都沒回 | 馬上 | `(52) Empty reply from server` | `UND_ERR_SOCKET` |
| 連上了，但對方一直不回應 | 看你的設定 | `(28) Operation timed out` | `TimeoutError` |

Node 的 `fetch` 一律只說 `fetch failed`，真正的原因在 `cause` 裡，log 要記這個：

```js
catch (e) { console.error(e.message, e.cause?.code) }   // fetch failed ECONNREFUSED
```

## 二、IP：公開的和私有的

| 範圍 | 用途 |
|---|---|
| `10.0.0.0` ～ `10.255.255.255` | 私有，公司、雲端的內網 |
| `172.16.0.0` ～ `172.31.255.255` | 私有，Docker 預設用這段 |
| `192.168.0.0` ～ `192.168.255.255` | 私有，家裡的路由器 |
| `127.0.0.1` | 自己這台 |
| `0.0.0.0` | 用在「聽」：所有網路介面都接受 |
| 其他大部分 | 公開，全世界唯一 |

私有 IP 可以重複使用，每個人家裡都有 `192.168.1.1`。所以從外面**不可能**直接連到 `192.168.x.x`，把它寫進給客戶的網址也沒有用。

`172.32.0.5` 不是私有 IP，172 開頭只有 16 到 31 才是。

## 三、網段：/24 是什麼意思

這種寫法叫 CIDR。`192.168.1.0/24` 的 `/24` 表示**前 24 個 bit 固定**，剩下的可以自由分配：

| 寫法 | 有幾個 IP | 範圍 |
|---|---|---|
| `10.0.0.0/8` | 1,677 萬 | `10.*.*.*` |
| `172.16.0.0/12` | 104 萬 | `172.16.*.*` ～ `172.31.*.*` |
| `10.1.0.0/16` | 65,536 | `10.1.*.*` |
| `192.168.1.0/24` | 256 | `192.168.1.*` |
| `10.1.2.0/26` | 64 | `10.1.2.0` ～ `10.1.2.63` |
| `203.0.113.5/32` | 1 | 只有這一個 |
| `0.0.0.0/0` | 全部 | 任何人 |

數字**越大，範圍越小**。每加 1，數量就少一半。

不用自己算，Python 內建就有：

```python
import ipaddress as ip

ip.ip_address("192.168.1.77") in ip.ip_network("192.168.1.0/26")
# False，只到 .63

ip.ip_network("10.0.0.0/16").overlaps(ip.ip_network("10.0.5.0/24"))
# True，重疊了

ip.ip_interface("192.168.1.10/24").network
# 192.168.1.0/24
```

會用到網段的地方：

- **防火牆、雲端的安全群組**：`203.0.113.5/32` 只允許一個 IP，`0.0.0.0/0` 是全世界。資料庫的 port 絕對不要開 `0.0.0.0/0`
- **VPN 和 Docker**：兩個網路的網段重疊時會互相連不到，見 [Docker 網路](/devops/docker-networking)

## 四、NAT：很多人共用一個公開 IP

家裡和公司的裝置都用私有 IP，出去時由路由器換成同一個公開 IP，這叫 NAT。

| 影響 | 說明 |
|---|---|
| 出去可以，進來不行 | 外面的人不知道要給裡面的哪一台，要在路由器設定轉發 |
| 伺服器看到的 IP 是路由器的 | 整間公司的人看起來都是同一個 IP |
| 太久沒有資料，路由器會忘記這條連線 | 長時間的連線要有[心跳](/frontend/websocket-practical) |

所以**用 IP 做[限流](/devops/rate-limiting)或封鎖，可能會擋到一整間公司**。手機網路更明顯，幾千個人可能共用一個 IP。

另外，經過 nginx 或 CDN 之後，程式看到的來源 IP 會變成代理伺服器的，真正的 IP 在 `X-Forwarded-For`。

## 五、port

一台機器有 65,535 個 port，一個 port 同時只能有一個程式在聽。

| 範圍 | 說明 |
|---|---|
| 1 ～ 1023 | 需要管理員權限，例如 80、443、22 |
| 1024 以上 | 一般程式可以用 |
| 32768 ～ 60999 | Linux 往外連線時隨機使用的，自己的服務不要用這段 |

```bash
ss -tlnp                       # 這台機器上，誰在聽哪個 port
nc -zv example.com 443         # 從這裡連不連得到那個 port
```

`ss` 顯示 `127.0.0.1:3000` 表示**只有自己連得到**，`0.0.0.0:3000` 才是大家都可以連。程式放進容器時最常忘記改這個。

## 六、慢在哪裡：距離和頻寬是兩件事

- **頻寬**：一秒可以送多少資料。影響大檔案
- **延遲**：送過去再回來要多久（`ping` 的數字）。影響**每一個**請求

加大頻寬不會降低延遲。新建立一條 HTTPS 連線，在收到第一個位元組之前要來回三次：

| 步驟 | 新的連線 | 重複使用的連線 |
|---|---|---|
| TCP 握手 | 1 次 | – |
| TLS 握手（TLS 1.3） | 1 次 | – |
| 送出請求、收到回應 | 1 次 | 1 次 |

如果來回一次是 200 ms，新連線要 600 ms 才有回應，伺服器完全沒有計算也一樣。所以：

- **重複使用連線**。同一個程式一直連同一個服務時，共用一個 client（C# 用 `IHttpClientFactory`，Python 用 `requests.Session()` 或 `httpx.Client()`），不要每次都建立新的。資料庫也是同樣的道理，見[連線池](/database/connection-pool)
- **減少來回次數**。100 個 id 用一個請求查，不要查 100 次
- 使用者很遠時，把東西放近一點（CDN）

用 [curl](/tools/curl) 的 `-w` 可以看到每一步各花多久。

## 七、逾時一定要自己設

對方連得上，但一直不回應時，各個函式庫預設等多久：

| 函式庫 | 預設 |
|---|---|
| Python `requests` | ❌ **永遠等下去** |
| JavaScript `axios` | ❌ **永遠等下去** |
| Node `fetch` | 5 分鐘 |
| C# `HttpClient` | 100 秒 |
| Python `httpx` | 5 秒 |

別人的服務卡住時，你的請求會一個一個卡在那裡，最後把執行緒或連線用完，**自己也跟著掛掉**。

```js
await fetch(url, { signal: AbortSignal.timeout(5000) })
```

```python
requests.get(url, timeout=(3, 10))      # 連線 3 秒、等回應 10 秒
```

```csharp
builder.Services.AddHttpClient("pay", c => c.Timeout = TimeSpan.FromSeconds(10));
```

逾時之後要不要重試，看動作能不能重複：查詢可以，付款要先有[冪等](/frontend/http-methods-status)的設計，不然可能扣兩次。

## 八、連不到時，照順序查

```bash
dig +short api.example.com             # 1. 名稱查得到嗎？IP 對嗎？
nc -zv api.example.com 443             # 2、3. port 通嗎？馬上失敗還是等很久？
curl -v https://api.example.com/       # 4、5. TLS 和 HTTP
```

| 結果 | 下一步 |
|---|---|
| `dig` 沒有結果 | 名稱、[DNS](/devops/dns-dig) |
| `nc` 等很久 | 中間有東西擋住：本機防火牆、雲端安全群組、VPN |
| `nc` 馬上 refused | 到那台機器上執行 `ss -tlnp`，看程式有沒有在聽、聽在哪個位址 |
| `nc` 通了，`curl` 失敗 | 看 `curl -v` 停在哪一步，通常是憑證或 http/https 弄錯 |

**換一個地方試**常常最快：從伺服器自己連自己、從另一台機器連、關掉 VPN 再連。哪裡通、哪裡不通，就知道問題在中間的哪一段。

`ping` 不通不代表服務有問題，很多防火牆會擋掉 `ping`，只開放需要的 port。

## 參考資料

- 本篇的錯誤訊息用 curl 8、Node 22 在容器之間重現，預設的逾時用 requests 2、httpx 0.29、axios 1、.NET 10 確認
- [DNS 與 dig 指令](/devops/dns-dig)
- [Docker 網路：容器之間、容器和主機怎麼互連](/devops/docker-networking)
- [curl 速查](/tools/curl)

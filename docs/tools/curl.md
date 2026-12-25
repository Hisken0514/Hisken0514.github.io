---
title: curl 速查：測 API、看標頭、找出慢在哪
order: 5
date: 2026-12-25
tags: [curl, http, api, debug, json, 標頭, 轉址, timeout, exit-code, resolve]
summary: 測 API 用 --json，看標頭用 -i，看完整過程用 -v。在腳本裡一定要加 --fail-with-body 和 --max-time，不然 API 回 500 時 curl 會當成功，對方沒回應時會一直等下去。
decideTitle: 決策速查：我要做什麼？
decide:
  - { q: "送 JSON", a: "curl --json 資料 網址" }
  - { q: "看回應的標頭", a: "curl -i，不要用 -I" }
  - { q: "寫在腳本裡", a: "加 -sS --fail-with-body --max-time 10" }
  - { q: "DNS 還沒切，先測新主機", a: "--resolve 網域:443:新 IP" }
  - { q: "網站很慢，想知道慢在哪", a: "-w 印出每一段的時間" }
---

# curl 速查：測 API、看標頭、找出慢在哪

> 瀏覽器會加上 Cookie、快取、CORS 檢查，curl 都不會。先用 curl 測，就能分出是「後端的問題」還是「瀏覽器的問題」。

## 一、最常用的

```bash
curl https://api.example.com/orders            # GET，印出內容
curl -i https://api.example.com/orders         # 連標頭一起印
curl -v https://api.example.com/orders         # 連線、TLS、標頭全部印出來
curl -sS https://api.example.com/orders | jq   # 不顯示進度，排版 JSON
```

`-s` 會連錯誤訊息一起藏起來，所以習慣寫 `-sS`：不要進度，但錯誤還是要印。

::: warning 看標頭用 -i，不要用 -I
`-I` 送的是 **HEAD** 請求，不是 GET。有些後端沒有處理 HEAD，會回 405 或不一樣的標頭：

```bash
curl -sI  https://api.example.com/orders    # HTTP/1.1 405 Method Not Allowed
curl -s -o /dev/null -D - https://api.example.com/orders   # HTTP/1.1 200 OK
```

第二種是送 GET、丟掉內容、只印標頭。
:::

## 二、送資料

```bash
# JSON
curl --json '{"name":"小明","qty":2}' https://api.example.com/orders

# 資料比較長，放在檔案裡
curl --json @body.json https://api.example.com/orders

# 上傳檔案
curl -F file=@photo.jpg -F note=測試 https://api.example.com/upload

# 查詢參數裡有中文或符號，讓 curl 編碼
curl -G https://api.example.com/search \
  --data-urlencode 'q=台北 & 美食' -d page=2

# 帶 token，用變數，不要直接打在指令裡（會留在歷史紀錄）
curl -H "Authorization: Bearer $TOKEN" https://api.example.com/me
```

後端說「收不到 JSON」時，常常是用了 `-d`。看伺服器實際收到的 `Content-Type`：

| 寫法 | 方法 | Content-Type |
|---|---|---|
| `--json '{…}'` | POST | `application/json` ✅ |
| `-d '{…}'` | POST | `application/x-www-form-urlencoded` ❌ |
| `-F a=1` | POST | `multipart/form-data` |

有資料就會自動用 POST，不用再寫 `-X POST`。`-X` 只在 `PUT`、`PATCH`、`DELETE` 時需要。

## 三、轉址

curl 預設**不會跟著轉址**。拿到空的內容時，先看是不是 301 / 302：

```bash
curl -s -o /dev/null -w '%{http_code} → %{redirect_url}\n' http://example.com/old
# 302 → http://example.com/new

curl -L http://example.com/old      # 加 -L 才會跟著走
```

POST 遇到轉址時要小心，302 會讓資料不見：

| 指令 | 轉址後變成 |
|---|---|
| `curl -L -d x=1`，遇到 302 | **GET**，沒有資料 |
| `curl -L -X POST -d x=1`，遇到 302 | POST，但**資料是空的** |
| `curl -L -d x=1`，遇到 307 | POST，資料還在 |

所以 API 的網址要直接寫對，不要靠轉址。最常見的是少寫 `https` 或結尾的 `/`。狀態碼的差別見 [HTTP 方法與狀態碼](/frontend/http-methods-status)。

## 四、寫在腳本裡

curl 認為「有收到回應」就是成功，就算是 500：

```bash
curl -s https://api.example.com/err ; echo "exit $?"
# {"error":"email 格式不對"}
# exit 0          ← 422 也是 0
```

在 CI 或排程裡要這樣寫：

```bash
curl -sS --fail-with-body --max-time 10 --retry 3 \
  https://api.example.com/health
```

| 參數 | 作用 |
|---|---|
| `--fail-with-body` | 4xx、5xx 時 exit code 是 22，而且照樣印出錯誤內容 |
| `-f` | 一樣會失敗，但**不印內容**，比較難查 |
| `--max-time 10` | 全部加起來最多 10 秒。不寫的話可能永遠卡住 |
| `--connect-timeout 3` | 只限制「連上」的時間 |
| `--retry 3` | 逾時和 5xx 時重試。連線被中斷也要重試的話，加 `--retry-all-errors` |

重試只適合 GET 這種重複做也沒關係的請求。POST 重試可能會建立兩筆訂單。

### exit code 告訴你壞在哪一步

| 代碼 | 意思 | 先查什麼 |
|---|---|---|
| 6 | 查不到網域 | DNS、網址打錯 |
| 7 | 連不上 | 程式沒在執行、port 錯、防火牆 |
| 22 | 狀態碼是 4xx / 5xx（有加 `-f` 時） | 看回應內容 |
| 28 | 逾時 | 對方太慢，或防火牆默默丟掉封包 |
| 35、60 | TLS 或憑證有問題 | [SSL / TLS 與憑證](/devops/ssl-tls) |
| 52 | 連上了，但對方沒回任何東西就斷線 | 後端當掉、`http` 連到 `https` 的 port |
| 56 | 傳到一半斷線 | 容器裡的程式只聽 `127.0.0.1`，見 [Docker 網路](/devops/docker-networking) |

## 五、慢在哪一段

存成 `~/curl-time.txt`：

```
DNS         %{time_namelookup}s\n
TCP 連線    %{time_connect}s\n
TLS         %{time_appconnect}s\n
首位元組    %{time_starttransfer}s\n
全部        %{time_total}s\n
```

```bash
curl -s -o /dev/null -w "@$HOME/curl-time.txt" https://app.example.com/
```

數字是**從頭開始累計**的，要看相差多少：

| 哪一段特別久 | 可能的原因 |
|---|---|
| DNS | DNS 伺服器慢 |
| TCP − DNS | 距離遠、網路不好 |
| 首位元組 − TLS | **後端在算**：查詢慢、沒有索引 |
| 全部 − 首位元組 | 內容太大、沒有壓縮 |

## 六、測還沒上線的主機

DNS 還指著舊主機，想先確認新主機正不正常。用 `--resolve` 指定這個網域要連到哪個 IP：

```bash
curl -v --resolve app.example.com:443:203.0.113.20 https://app.example.com/
```

| 做法 | HTTPS 憑證 | nginx 選到的網站 |
|---|---|---|
| `--resolve` | ✅ 正確檢查 | ✅ 正確 |
| `-H 'Host: app.example.com' https://203.0.113.20/` | ❌ 名稱不符 | 可能選錯 |

第二種在 `http` 可以用，`https` 不行，因為 TLS 在送標頭之前就要決定用哪張憑證了。見 [nginx 測試時跑到別的網站](/pitfalls/nginx-test-wrong-site)。

## 七、Cookie 和登入

```bash
curl -c jar.txt --json '{"user":"amy","password":"test"}' \
  https://app.example.com/api/login      # 登入，把 Cookie 存起來
curl -b jar.txt https://app.example.com/api/me     # 帶著 Cookie
```

### 從瀏覽器複製

開發者工具 → Network → 對請求按右鍵 → **Copy as cURL**，會拿到和瀏覽器一模一樣的請求。用來重現問題最快。

::: danger 不要把它直接貼給別人
裡面有你的 Cookie 和 token，拿到的人可以直接登入成你。分享之前先刪掉 `-b`、`Cookie` 和 `Authorization`。
:::

## 八、常見的坑

- **Windows PowerShell 的 `curl` 不是 curl**，是 `Invoke-WebRequest` 的別名。寫 `curl.exe`
- 網址有 `&` 要加引號，不然 shell 會把它當成「放到背景執行」
- `-k` 會跳過憑證檢查。測試時可以，**寫進腳本就等於沒有 HTTPS**
- 看串流（SSE）要加 `-N`，不然會等一批才顯示
- 連本機的服務卻跑去走代理伺服器，加 `--noproxy '*'`

## 參考資料

- 本機說明：`man curl`、`curl --help all`（curl 8.5）
- [jq：查詢和修改 JSON](/tools/jq)
- [HTTP 方法與狀態碼](/frontend/http-methods-status)
- [DNS 與 dig 指令](/devops/dns-dig)

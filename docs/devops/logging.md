---
title: Log 管理：寫什麼、存多久、怎麼找
order: 17
date: 2026-12-25
tags: [log, docker, json-file, logrotate, pino, nginx, jq, request-id, 硬碟滿了, asp.net core]
summary: 程式只管把 log 印到 stdout，一行一筆 JSON，每一筆都帶 requestId。Docker 預設的 json-file 不會清舊檔，不設上限遲早會把硬碟塞滿。密碼、token、個資不能寫進去。
decideTitle: 決策速查：log 的設定
decide:
  - { q: "程式要把 log 寫到哪", a: "stdout，不要自己開檔案" }
  - { q: "格式", a: "一行一筆 JSON" }
  - { q: "Docker 的 log 上限", a: "daemon.json 設 local driver，或 max-size + max-file" }
  - { q: "一個請求經過好幾個服務", a: "nginx 產生 requestId，一路傳下去" }
  - { q: "log 把硬碟塞滿了", a: "truncate 清空，不要用 rm" }
---

# Log 管理：寫什麼、存多久、怎麼找

> `journalctl` 的用法見 [Linux 伺服器管理指令](/devops/linux-server)。容器起不來時怎麼看 log，見 [容器除錯](/devops/container-debugging)。

## 一、先防止硬碟被塞滿

Docker 預設用 `json-file` 存 log，而且**完全不會清理**，容器跑多久就累積多久。實際印出 4 萬行：

| 設定 | 占用的空間 | 保留的行數 |
|---|---|---|
| 預設 | 12 MB，會一直長大 | 全部 |
| `json-file`，`1m` × 3 個檔 | 2.2 MB | 最後 7,090 行 |
| `local`，`1m` × 3 個檔 | **0.2 MB**（舊檔會壓縮） | 最後 8,496 行 |

（測試的內容重複性很高，實際的壓縮率會差一些。）

在 `/etc/docker/daemon.json` 設定整台機器的預設值。官方建議用 `local`：

```json
{
  "log-driver": "local",
  "log-opts": { "max-size": "20m", "max-file": "5" }
}
```

```bash
sudo systemctl restart docker
docker compose up -d --force-recreate     # 舊的容器要重建才會套用
docker inspect myapp-api-1 --format '{{json .HostConfig.LogConfig}}'
```

- 數字要加引號，`"5"` 不能寫成 `5`
- **只對之後新建的容器有效**，`restart` 沒有用
- 只想設定某個服務，就寫在 compose 的 `logging`，見 [docker-compose.yml 寫法速查](/devops/docker-compose-yaml)

### 已經滿了怎麼辦

```bash
# 找出最大的 log
sudo sh -c 'du -h /var/lib/docker/containers/*/*.log' | sort -h | tail -5

# 清空，但不刪除檔案
sudo truncate -s 0 /var/lib/docker/containers/<id>/<id>-json.log
```

::: danger 不要用 rm 刪正在寫的 log
程式還開著那個檔案，`rm` 只是讓你看不到，**空間不會釋放**，還會繼續長大，直到程式重新啟動。
`df` 說滿了，`du` 卻找不到大檔案，就是這個狀況。用 `sudo lsof +L1` 可以找出來。
:::

其他地方也要設上限：

| 哪裡的 log | 設定 |
|---|---|
| systemd | `/etc/systemd/journald.conf` 的 `SystemMaxUse=1G` |
| 裝在主機的 nginx | 套件附的 `/etc/logrotate.d/nginx`，預設每天換檔、留 14 份 |
| 自己寫的排程腳本 | 自己加一個 logrotate 設定 |

```
# /etc/logrotate.d/myapp
/var/log/myapp/*.log {
    daily
    rotate 14
    compress
    delaycompress
    missingok
    notifempty
    copytruncate
}
```

`copytruncate` 是複製一份再清空，程式不用重新開檔。寫好先用 `sudo logrotate -d /etc/logrotate.d/myapp` 試跑，不會真的動到檔案。

## 二、程式怎麼寫 log

三個原則：

1. **印到 stdout**，不要自己開檔案、換檔案。收集和清理是 Docker 或 systemd 的工作
2. **一行一筆 JSON**，之後才能用欄位來找，不用寫正規表示式
3. **變動的值放在欄位裡**，不要拼進句子

```ts
// ❌ 想找訂單 42 的全部紀錄，只能用文字比對
console.log(`使用者 ${userId} 查詢訂單 ${orderId} 花了 ${ms}ms`)

// ✅
log.info({ userId, orderId, ms }, '查詢訂單')
```

### Node.js（pino）

```ts
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import type { RequestHandler } from 'express'
import pino from 'pino'

const store = new AsyncLocalStorage<{ requestId: string }>()

export const log = pino({
  level: process.env.LOG_LEVEL ?? 'info',
  redact: [                                  // 這些欄位一律遮掉
    'req.headers.authorization',
    'req.headers.cookie',
    '*.password',
  ],
  mixin: () => ({ ...store.getStore() }),    // 每一行都帶上 requestId
  timestamp: pino.stdTimeFunctions.isoTime,
})

export const requestLog: RequestHandler = (req, res, next) => {
  const requestId = req.get('x-request-id') ?? randomUUID()
  const start = performance.now()
  res.set('x-request-id', requestId)
  store.run({ requestId }, () => {
    res.on('finish', () => {
      const ms = Math.round(performance.now() - start)
      log.info(
        { method: req.method, path: req.path, status: res.statusCode, ms },
        'request',
      )
    })
    next()
  })
}
```

之後在任何一個函式裡呼叫 `log.info()`，都會自動帶上這次請求的編號，不用一路把參數傳下去：

```json
{"level":30,"time":"…T00:06:45.655Z","requestId":"req-a","orderId":"42","msg":"查詢訂單"}
{"level":30,"time":"…T00:06:45.657Z","requestId":"req-a","method":"GET","path":"/orders/42","status":200,"ms":25,"msg":"request"}
```

::: warning mixin 一定要回傳新的物件
寫成 `mixin: () => store.getStore()` 看起來一樣，但 pino 會把這次的欄位**寫進那個物件**，
於是同一個請求後面的每一行，都會帶著前面出現過的所有欄位。用 `{ ...物件 }` 複製一份就沒事。
:::

### ASP.NET Core

內建就支援，不用裝套件：

```csharp
builder.Logging.ClearProviders();
builder.Logging.AddJsonConsole(o =>
{
    o.IncludeScopes = true;        // 帶上 TraceId、RequestPath
    o.UseUtcTimestamp = true;
    o.TimestampFormat = "yyyy-MM-ddTHH:mm:ss.fffZ";
});
```

```csharp
logger.LogInformation("查詢訂單 {OrderId}", id);   // ✅ 有 OrderId 欄位
logger.LogInformation($"查詢訂單 {id}");           // ❌ 只有一句文字
```

兩種寫法印出來的句子一樣，但第一種的 JSON 裡多一個 `"OrderId":"42"`，可以直接查。中文會顯示成 `\u67E5` 這樣的編碼，用 `jq` 看就會正常。

## 三、requestId：把一次請求串起來

使用者說「剛剛按送出失敗」，要從 nginx、API、背景工作的 log 裡找到同一次請求，就靠一個共同的編號。讓最外層的 nginx 產生：

```nginx
log_format json_log escape=json
  '{"time":"$time_iso8601","requestId":"$request_id",'
  '"ip":"$remote_addr","method":"$request_method",'
  '"uri":"$request_uri","status":$status,'
  '"sec":$request_time,"upstreamSec":"$upstream_response_time"}';

server {
  access_log /var/log/nginx/access.log json_log;
  location / {
    proxy_set_header X-Request-ID $request_id;          # 傳給後端
    add_header       X-Request-ID $request_id always;   # 回給瀏覽器
    proxy_pass http://127.0.0.1:18000;
  }
}
```

- 瀏覽器也拿得到編號，錯誤畫面可以顯示「錯誤代碼 dcd34fd3」，使用者回報時直接貼過來
- `escape=json` 不能省，不然使用者的瀏覽器名稱裡有引號，JSON 就壞了
- `sec` 很大、`upstreamSec` 很小，代表慢在網路或使用者那端，不是後端

## 四、查 log

```bash
docker compose logs -f --tail=100 api          # 即時看
docker compose logs --since 30m api            # 最近 30 分鐘
docker compose logs --no-log-prefix api > api.log   # 存下來慢慢看
```

`--no-log-prefix` 會拿掉每行前面的 `api-1  |`，剩下的才是完整的 JSON，可以交給 `jq`：

```bash
# 某一次請求的全部紀錄
jq -c 'select(.requestId == "req-a")' api.log

# 所有錯誤，只看時間和訊息（pino 的 error 是 50）
jq -c 'select(.level >= 50) | {time, msg, err: .err.message}' api.log

# 超過 1 秒的請求，慢的排前面
jq -s 'map(select(.ms > 1000)) | sort_by(-.ms) | .[:10]' api.log

# 每種狀態碼有幾筆
jq -r 'select(.status) | .status' api.log | sort | uniq -c
```

如果有幾行不是 JSON（例如啟動時的警告），`jq` 會停在那裡。先用 `grep '^{'` 濾掉，或改用 `jq -R 'fromjson? | …'` 自動跳過（更多用法見 [jq](/tools/jq)）。

## 五、等級怎麼選

| 等級 | 什麼時候用 | 正式環境 |
|---|---|---|
| `error` | 有人要去處理：連不到資料庫、沒預期的例外 | 開 |
| `warn` | 還能運作，但不正常：重試後才成功、快取壞了 | 開 |
| `info` | 重要的事件：請求、登入、訂單成立 | 開 |
| `debug` | 查問題時才需要的細節 | 關，需要時用環境變數打開 |

使用者打錯密碼、查了不存在的訂單，是**正常會發生的事**，用 `info` 就好。什麼都記成 `error`，真的出事時就沒有人會看了。

## 六、什麼不能寫進 log

看得到 log 的人通常比看得到資料庫的人多，而且會被複製到很多地方。

| 不要寫 | 改成 |
|---|---|
| 密碼、token、Cookie、API key | 完全不寫，用 `redact` 遮掉 |
| 整個 request body | 只寫需要的欄位 |
| 身分證號、信用卡號、病歷 | 不寫 |
| 姓名、信箱、電話 | 寫使用者的 id |
| 網址裡的 `?token=…` | 只記路徑，或先移除參數 |

`redact` 只遮得到你列出的欄位，拼在句子裡的它抓不到。這也是要把值放在欄位裡的另一個理由。

## 七、要不要架 log 系統

| 規模 | 建議 |
|---|---|
| 一台機器、幾個容器 | `docker compose logs` + `jq` 就夠 |
| 好幾台機器、要查幾週前的 | Grafana Loki，或雲端平台內建的 |
| 要做全文搜尋、稽核 | Elasticsearch / OpenSearch，維護成本高 |

不管用哪一種，前面的格式和 requestId 都用得到，先把這兩件事做好再說。

## 參考資料

- [Docker：Configure logging drivers](https://docs.docker.com/engine/logging/configure/)
- [容器起不來怎麼查](/devops/container-debugging)
- [Linux 伺服器管理指令](/devops/linux-server)

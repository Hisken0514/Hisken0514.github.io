---
title: WebSocket 實作：心跳、重連、登入驗證、多台伺服器
date: 2026-12-25
tags: [websocket, ws, heartbeat, 心跳, reconnect, 重連, backpressure, bufferedamount, redis, pub/sub, origin, cswsh, nginx, realtime]
summary: 網路突然消失時，瀏覽器不會知道，readyState 還是 OPEN，send 也不會報錯，所以一定要有心跳。前端要能分辨斷線和登入過期，伺服器要檢查 Origin、踢掉沒回應的連線、不要對慢的使用者一直塞資料。有兩台以上的伺服器時，用 Redis 轉送訊息。
decideTitle: 決策速查：WebSocket 常見的問題
decide:
  - { q: "只有伺服器推給瀏覽器", a: "用 SSE，簡單很多" }
  - { q: "過一陣子沒動作就斷線", a: "nginx 的 60 秒逾時，要有心跳" }
  - { q: "登入過期怎麼告訴前端", a: "先接受連線，再用 4401 關閉" }
  - { q: "有些人收不到訊息", a: "有好幾台伺服器，要用 Redis 轉送" }
  - { q: "伺服器記憶體一直長大", a: "檢查 bufferedAmount，慢的人就跳過" }
---

# WebSocket 實作：心跳、重連、登入驗證、多台伺服器

先確認真的需要：**只有伺服器推給瀏覽器**的話，SSE 會自動重連、不用另外設定 nginx 的升級標頭，比較省事。比較見[即時通訊](/frontend/realtime-sse-websocket-mqtt-grpc)。聊天、多人協作、遊戲這種兩邊都一直送的才用 WebSocket。

## 一、教學裡的寫法少了什麼

```ts
const ws = new WebSocket('wss://example.com/ws')
ws.onmessage = (e) => show(JSON.parse(e.data))
```

這樣可以動，但實際上線會遇到：

| 狀況 | 測試結果 |
|---|---|
| 伺服器或網路突然消失（沒有正常關閉） | 8 秒後 `readyState` 還是 `OPEN`，沒有 `close` 事件，`send()` 也**不會報錯** |
| 經過 nginx，一段時間沒有訊息 | 被 nginx 切斷，代碼 `1006`。預設是 60 秒 |
| 登入過期，伺服器在連線時回 `401` | 前端只拿到 `1006`，**看不到狀態碼**，分不出是沒登入還是網路壞了 |
| 別的網站的網頁來連你的伺服器 | **連得上**，WebSocket 沒有 CORS 檢查 |

第一種最常見：手機從 Wi-Fi 換到行動網路、筆電闔上再打開。畫面顯示「已連線」，其實什麼都收不到。

## 二、前端

用伺服器定時送的 `ping` 訊息當心跳。太久沒收到任何訊息，就當作斷線，自己重連：

```ts
// src/socket.ts
export type Status = 'connecting' | 'open' | 'unauthorized'
export type Message = { type: string; [key: string]: unknown }

type Options = {
  url: () => string
  onMessage: (msg: Message) => void
  onStatus: (status: Status) => void
  timeout?: number
}

export function createSocket({ url, onMessage, onStatus, timeout = 45_000 }: Options) {
  let ws: WebSocket
  let retry = 0
  let stopped = false
  let watchdog: ReturnType<typeof setTimeout>
  let timer: ReturnType<typeof setTimeout>

  function connect() {
    onStatus('connecting')
    const current = (ws = new WebSocket(url()))

    const lost = (code: number) => {
      if (current !== ws) return
      clearTimeout(watchdog)
      current.onopen = current.onmessage = current.onclose = null
      current.close()
      if (stopped) return
      if (code === 4401) return onStatus('unauthorized')      // 重連也沒用，請使用者登入

      onStatus('connecting')
      const wait = Math.min(30_000, 1000 * 2 ** retry++) * (0.5 + Math.random() / 2)
      timer = setTimeout(connect, wait)
    }
    const alive = () => {
      clearTimeout(watchdog)
      watchdog = setTimeout(() => lost(0), timeout)
    }

    current.onopen = () => { retry = 0; alive(); onStatus('open') }
    current.onmessage = (e) => {
      alive()
      const msg = JSON.parse(e.data) as Message
      if (msg.type !== 'ping') onMessage(msg)
    }
    current.onclose = (e) => lost(e.code)
    alive()
  }

  connect()
  return {
    send(msg: Message) {
      if (ws.readyState !== WebSocket.OPEN) return false
      ws.send(JSON.stringify(msg))
      return true
    },
    close() {
      stopped = true
      clearTimeout(timer)
      clearTimeout(watchdog)
      ws.close(1000)
    },
  }
}
```

- **心跳逾時後不等 `onclose`，直接重連**。網路已經不通了，正常的關閉流程也走不完
- 每次失敗等待時間加倍，再乘上隨機值，伺服器重啟時大家才不會同一秒一起連回來
- `send()` 回傳 `false` 時，畫面要告訴使用者沒送出去，不要默默丟掉

瀏覽器的 JS 沒有 `ping()` 方法。WebSocket 協定本身有 ping，瀏覽器收到會自動回應，但是**不會通知 JS**，所以要另外送一則一般的訊息給前端看。

放進 React 專案時，在元件外面建立一次，收到訊息就讓 [TanStack Query](/frontend/tanstack-query) 重新抓資料：

```ts
createSocket({
  url: () => `wss://${location.host}/ws`,
  onMessage: (m) => {
    if (m.type === 'order.updated') queryClient.invalidateQueries({ queryKey: ['orders'] })
  },
  onStatus: (status) => {
    useConnection.setState({ status })
    if (status === 'open') queryClient.invalidateQueries()    // 斷線時可能漏了訊息，重抓一次
  },
})
```

## 三、伺服器

```ts
import { WebSocket, WebSocketServer } from 'ws'

const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 })
const alive = new WeakSet<WebSocket>()

server.on('upgrade', async (req, socket, head) => {
  if (!ALLOWED_ORIGINS.has(req.headers.origin ?? '')) return void socket.destroy()
  socket.on('error', () => socket.destroy())

  // 先查好是誰，再接受連線
  const user = await getUserFromCookie(req.headers.cookie)

  wss.handleUpgrade(req, socket, head, (ws) => {
    ws.on('error', (e) => log.warn(e.message))
    if (!user) return ws.close(4401, '請重新登入')

    alive.add(ws)
    ws.on('pong', () => alive.add(ws))
    ws.on('message', (data) => handle(user, data))
  })
})

setInterval(() => {
  for (const ws of wss.clients) {
    if (!alive.has(ws)) { ws.terminate(); continue }  // 上一輪沒有回應
    alive.delete(ws)
    ws.ping()                                         // 確認對方還在
    ws.send('{"type":"ping"}')                        // 給前端的 JS 看
  }
}, 30_000)
```

::: danger 少了 ws.on('error')，一個使用者就能讓整台伺服器掛掉
有人送出超過 `maxPayload` 的訊息時，`ws` 會發出 `error` 事件。沒有人處理的話，**整個 Node 程序直接結束**，所有人一起斷線：

```
throw er; // Unhandled 'error' event
RangeError: Max payload size exceeded
```
:::

查登入要放在 `handleUpgrade` **之前**。先接受再查的話，前端一連上就送出的第一則訊息，會在查資料庫的那段時間裡不見。

伺服器也要踢掉沒回應的連線。不然那些早就離線的人會一直留在記憶體裡，每次廣播都還要送給他們。

### 驗證

- **登入狀態**用 Cookie 最簡單，連線時瀏覽器會自動帶上
- **一定要檢查 `Origin`**。沒有 CORS 保護，別的網站可以用使用者的 Cookie 連進來（Cookie 是 `SameSite=None` 時）
- 不要把 token 放在網址 `?token=…`，會留在 nginx 和各種 log 裡。只能用 token 時，連上之後當成**第一則訊息**送，5 秒內沒送就關閉
- 連線可能維持好幾天。權限被取消、使用者登出時，要主動關閉他的連線

關閉代碼 4000～4999 可以自己定義，前端讀得到代碼和原因。

收到的訊息都要驗證格式（例如用 [Zod](/languages/typescript/practical)），它和 API 的請求內容一樣，是使用者可以隨便改的。

## 四、斷線期間漏掉的訊息

重連之後，中間的訊息就沒了。依照資料的性質選：

| 做法 | 適合 |
|---|---|
| 重連後重新抓一次目前的狀態 | 訂單、儀表板。**最簡單，先用這個** |
| 每則訊息有編號，重連時告訴伺服器「我收到 102」 | 聊天，不能漏 |
| 什麼都不做 | 滑鼠位置、即時溫度，下一筆馬上就來 |

## 五、慢的使用者會拖垮伺服器

`ws.send()` 不會等對方收到。對方網路很慢時，資料會堆在伺服器的記憶體裡。模擬每秒 60 張、每張 20 KB 的畫面，對方完全不收，一分鐘後：

| | 堆在記憶體裡 |
|---|---|
| 一直 `send()` | **73 MB**，而且只是一個使用者 |
| 先檢查 `bufferedAmount` | 1 MB |

```ts
if (ws.bufferedAmount > 1_000_000) return    // 他還沒收完，這一張就跳過
ws.send(frame)
```

畫面、位置這類「只有最新的才有用」的資料，跳過就好。不能漏的資料堆太多時，直接斷線讓他重連。

## 六、兩台以上的伺服器

A 連到 1 號、B 連到 2 號，A 送的訊息只有 1 號的人收得到。中間加一個 [Redis](/database/redis) 的 Pub/Sub，每一台收到後再轉給自己的使用者：

```mermaid
%%{init: {"htmlLabels": false, "flowchart": {"wrappingWidth": 400}}}%%
flowchart TB
  A[使用者 A] --> S1[1 號伺服器]
  S1 -- publish --> R[(Redis)]
  R -- subscribe --> S1
  R -- subscribe --> S2[2 號伺服器]
  S2 --> B[使用者 B]
```

```ts
const pub = createClient({ url: process.env.REDIS_URL })
// 訂閱用的連線不能做別的事，要另外開一條
const sub = pub.duplicate()
await Promise.all([pub.connect(), sub.connect()])

await sub.subscribe('chat', (text) => {
  for (const ws of wss.clients) {
    if (ws.readyState === WebSocket.OPEN) ws.send(text)
  }
})

// 收到使用者的訊息時，不要直接廣播，先送到 Redis
ws.on('message', (data) => pub.publish('chat', data.toString()))
```

Pub/Sub 不會保存訊息，伺服器剛好重啟時就會漏掉，所以第四節的「重連後重抓」還是需要。

## 七、部署

```nginx
map $http_upgrade $connection_upgrade { default upgrade; '' close; }

location /ws {
    proxy_pass http://app;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;
}
```

- 心跳的間隔（30 秒）要比 nginx 的 `proxy_read_timeout`（預設 60 秒）短，就不用調大逾時
- 更新版本時所有連線都會斷，前端會自動重連。先停止接受新連線，再分批關閉，不要讓幾千人同一秒連回來，見[不中斷部署](/devops/zero-downtime-deploy)
- 監控目前的連線數。突然掉到 0 或一直往上長都有問題

## 檢查清單

- [ ] 關掉 Wi-Fi 30 秒再打開，會自動恢復
- [ ] 重啟伺服器，前端會自動連回來，資料是最新的
- [ ] 登入過期時顯示「請重新登入」，不是一直重連
- [ ] 有檢查 `Origin`、限制訊息大小（`maxPayload`）
- [ ] 開兩台伺服器測試過

## 參考資料

- 本篇的程式和數字用 `ws` 8.23、redis 6、nginx 1.24、Chromium 159 在本機測試，「網路消失」是用凍結伺服器程序模擬的
- [即時通訊協定比較與 SSE 在 React 的用法](/frontend/realtime-sse-websocket-mqtt-grpc)
- [Redis 用法與功能介紹](/database/redis)
- [不中斷部署](/devops/zero-downtime-deploy)

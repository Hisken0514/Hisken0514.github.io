---
title: WebRTC 基礎：瀏覽器之間直接傳影像和資料
order: 4
date: 2026-12-25
tags: [webrtc, webtransport, websocket, stun, turn, ice, datachannel, streaming, latency, coturn]
summary: WebRTC 讓兩端用 UDP 直接傳影音，掉了封包不會卡住後面的畫面，適合即時互動。它不負責「怎麼找到對方」，所以還需要自己寫一個信令伺服器交換連線資訊，以及一台 TURN 伺服器幫連不通的人轉送。
decideTitle: 決策速查：該用哪一種傳輸？
decide:
  - { q: "視訊通話、遠端桌面、雲端遊戲", a: "WebRTC" }
  - { q: "區域網路內、想完全控制編解碼", a: "WebSocket + WebCodecs" }
  - { q: "自己的伺服器推資料，又不想被掉包卡住", a: "WebTransport" }
  - { q: "頭部姿勢這種只要最新值的資料", a: "DataChannel，不排序、不重送" }
  - { q: "同一個網路可以，換網路就連不上", a: "缺 TURN 伺服器" }
---

# WebRTC 基礎：瀏覽器之間直接傳影像和資料

## 一、和 WebSocket、WebTransport 差在哪

| | WebSocket | WebTransport | WebRTC |
|---|---|---|---|
| 底層 | TCP | QUIC（UDP） | UDP |
| 掉一個封包 | **後面全部停下來等重送** | 只影響那一條串流 | 影像自動處理，資料可以選擇不重送 |
| 連到誰 | 伺服器 | 伺服器 | 伺服器，或**另一個瀏覽器** |
| 影音編解碼 | 自己用 WebCodecs | 自己用 WebCodecs | **內建**，連網路變慢時降畫質都會自己做 |
| 難度 | 低 | 中，伺服器要支援 HTTP/3 | 高，概念多 |
| 瀏覽器 | 全部 | 全部（Safari 26.4 起） | 全部 |

[VR 網頁串流](/xr/vr-web-streaming)在區域網路用 WebSocket 就很順，因為幾乎不掉封包。一走到網際網路、行動網路，TCP 的「等重送」會變成明顯的一頓一頓，這就是要換成 UDP 類傳輸的原因。

## 二、連線是怎麼建立的

兩個瀏覽器一開始不知道對方在哪，所以要先透過**你自己的伺服器**交換資訊，這一步叫**信令**（signaling）。WebRTC 沒有規定信令怎麼做，用 WebSocket 最方便。

```mermaid
sequenceDiagram
  participant A as 瀏覽器 A
  participant S as 信令伺服器<br/>（WebSocket）
  participant B as 瀏覽器 B
  A->>S: offer：我能傳這些格式
  S->>B: 轉送 offer
  B->>S: answer：那就用這個格式
  S->>A: 轉送 answer
  A->>B: 雙方各自試著連對方的幾個位址（ICE）
  Note over A,B: 有一組連通就固定使用
  A->>B: 影音、資料直接傳，不再經過伺服器
```

| 名詞 | 白話 |
|---|---|
| **SDP**（offer / answer） | 一份文字，寫「我支援哪些編碼、要傳幾路影像」 |
| **ICE candidate** | 一個可能連得到我的位址。每找到一個就送給對方試 |
| **STUN** 伺服器 | 告訴你「從外面看，你的位址是什麼」。很輕，流量很小 |
| **TURN** 伺服器 | 直接連不通時，**所有影音都由它轉送**。很吃頻寬 |

candidate 有三種，看 `type` 就知道現在走哪條路：

| type | 意思 |
|---|---|
| `host` | 本機的區域網路位址，同一個網路時會用這個 |
| `srflx` | STUN 問到的對外位址 |
| `relay` | 經過 TURN 轉送 |

## 三、最小可以動的範例

信令伺服器只負責把訊息轉給房間裡的另一個人：

```js
// server.js：npm install ws
import { WebSocketServer } from 'ws'

const wss = new WebSocketServer({ port: 8080 })
const rooms = new Map()

wss.on('connection', (ws, req) => {
  const id = new URL(req.url, 'http://x').searchParams.get('room') ?? 'default'
  const peers = rooms.get(id) ?? new Set()
  rooms.set(id, peers)
  if (peers.size >= 2) return ws.close(4000, 'room full')
  peers.add(ws)

  // 兩個人都到了才開始，並指定誰要「讓步」
  if (peers.size === 2) {
    [...peers].forEach((p, i) => p.send(JSON.stringify({ type: 'ready', polite: i === 0 })))
  }
  ws.on('message', (m) => { for (const p of peers) if (p !== ws) p.send(m.toString()) })
  ws.on('close', () => { peers.delete(ws) })
})
```

瀏覽器端，兩邊執行**完全一樣**的程式：

```js
const ws = new WebSocket('ws://localhost:8080/?room=demo')
const send = (msg) => ws.send(JSON.stringify(msg))
const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.example.com:3478' }] })

let polite = false
let makingOffer = false
let ignoreOffer = false

// 1. 我這邊有東西要傳（加了軌道、開了資料通道）→ 發 offer
pc.onnegotiationneeded = async () => {
  try {
    makingOffer = true
    await pc.setLocalDescription()
    send({ description: pc.localDescription })
  } finally {
    makingOffer = false
  }
}

// 2. 找到一個可能連得到的位址，就告訴對方
pc.onicecandidate = ({ candidate }) => candidate && send({ candidate })

// 3. 收到對方的影像
pc.ontrack = ({ streams, track }) => {
  remoteVideo.srcObject = streams[0] ?? new MediaStream([track])
}

// 4. 處理對方送來的訊息
ws.onmessage = async ({ data }) => {
  const { type, polite: p, description, candidate } = JSON.parse(data)
  if (type === 'ready') {
    polite = p
    await startSending()
  } else if (description) {
    // 兩邊剛好同時發 offer：一邊讓步，另一邊不理對方的
    const collision = description.type === 'offer'
      && (makingOffer || pc.signalingState !== 'stable')
    ignoreOffer = !polite && collision
    if (ignoreOffer) return
    await pc.setRemoteDescription(description)
    if (description.type === 'offer') {
      await pc.setLocalDescription()
      send({ description: pc.localDescription })
    }
  } else if (candidate) {
    try { await pc.addIceCandidate(candidate) } catch (e) { if (!ignoreOffer) throw e }
  }
}

async function startSending() {
  const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true })
  for (const track of stream.getTracks()) pc.addTrack(track, stream)
}
```

`<video id="remoteVideo" autoplay playsinline>` 要有 `playsinline`，不然 iPhone 會自動變全螢幕。

::: tip 為什麼要有「讓步」那幾行
兩邊同時打開鏡頭，就會同時發 offer，結果兩邊都在等對方回答而卡住。網路上很多範例只寫「A 發、B 收」，之後想在通話中加開螢幕分享就會遇到這個問題。上面的寫法（perfect negotiation）從一開始就處理好。
:::

要傳的不一定是鏡頭：螢幕用 `getDisplayMedia()`，canvas 或 WebGL 的畫面用 `canvas.captureStream(30)`。

## 四、傳資料：DataChannel

```js
// 頭部姿勢：只要最新的，掉了就算了
const pose = pc.createDataChannel('pose', { ordered: false, maxRetransmits: 0 })
pose.onopen = () => setInterval(() => pose.send(JSON.stringify(getPose())), 1000 / 72)

// 聊天、按鈕事件：一筆都不能少（預設就是這樣）
const chat = pc.createDataChannel('chat')

// 另一端
pc.ondatachannel = ({ channel }) => {
  channel.onmessage = ({ data }) => handle(channel.label, data)
}
```

姿勢資料用預設的「照順序、會重送」反而糟糕：掉了一筆，後面新的都得等舊的補到，而舊的早就沒用了。

## 五、TURN：不能省的那台伺服器

同一個 Wi-Fi 測試都正常，上線後有一部分人「連線中」轉很久然後失敗，幾乎都是**沒有 TURN**。公司防火牆、部分行動網路只能靠轉送。

自己架可以用 coturn：

```ini
# /etc/turnserver.conf
listening-port=3478
realm=turn.example.com
use-auth-secret
static-auth-secret=換成夠長的隨機值
min-port=49160
max-port=49200
no-cli
# 不准拿它當跳板連進內部網路
no-multicast-peers
denied-peer-ip=10.0.0.0-10.255.255.255
denied-peer-ip=172.16.0.0-172.31.255.255
denied-peer-ip=192.168.0.0-192.168.255.255
```

防火牆要開 `3478`（UDP 和 TCP）以及 `49160–49200/udp`。

帳號密碼會出現在前端，寫死的話別人可以拿你的伺服器轉送自己的流量。改由後端發**限時的帳號**：

```js
import { createHmac } from 'node:crypto'

function turnCredential(userId) {
  const username = `${Math.floor(Date.now() / 1000) + 3600}:${userId}`   // 1 小時後失效
  const credential = createHmac('sha1', process.env.TURN_SECRET).update(username).digest('base64')
  return { urls: 'turn:turn.example.com:3478', username, credential }
}
```

確認 TURN 真的有用：設 `iceTransportPolicy: 'relay'` 強迫只走轉送。這時 candidate 應該只有 `relay`，而且連得上；帳號過期或密碼錯的話，**一個 candidate 都不會有**，畫面上不會有任何錯誤。

```js
new RTCPeerConnection({ iceServers: [turn], iceTransportPolicy: 'relay' })   // 測試用
```

## 六、延遲和畫質怎麼調

```js
// 發送端：預設的位元率上限偏保守
const sender = pc.getSenders().find((s) => s.track?.kind === 'video')
const params = sender.getParameters()
params.encodings[0].maxBitrate = 8_000_000
params.degradationPreference = 'maintain-resolution'     // 頻寬不夠時降 fps，不降解析度
await sender.setParameters(params)

// 接收端：緩衝越小延遲越低，但網路不穩時比較容易頓
const receiver = pc.getReceivers().find((r) => r.track.kind === 'video')
receiver.jitterBufferTarget = 0
```

| 內容 | `degradationPreference` |
|---|---|
| 人臉、遊戲、動態畫面 | `maintain-framerate` |
| 投影片、程式碼、文字 | `maintain-resolution` |

和自己用 [WebCodecs](/xr/webcodecs-basics) 相比，WebRTC 會自動調整位元率、處理掉包，代價是你不能精確控制每一幀，也不容易把自訂資料（例如[算圖時的姿勢編號](/pitfalls/vr-stream-head-jitter)）綁在某一張畫面上。

## 七、超過兩個人

| 架構 | 每個人上傳幾份 | 適合 |
|---|---|---|
| 兩兩直連（mesh） | 其他人有幾個就幾份 | 3、4 個人以內 |
| **SFU**：伺服器收一份，轉給其他人 | 1 份 | 大部分的視訊會議、直播 |
| MCU：伺服器合成一個畫面 | 1 份 | 很少用，伺服器要一直編碼 |

SFU 不用自己寫，mediasoup、LiveKit、Janus 都是現成的。

## 八、連不上、畫面黑的時候怎麼查

先打開 `chrome://webrtc-internals`，所有連線的狀態、candidate、位元率都在那裡。

```js
pc.onconnectionstatechange = () => console.log(pc.connectionState)

const stats = await pc.getStats()
stats.forEach((s) => {
  if (s.type === 'candidate-pair' && s.nominated) {
    console.log('來回', s.currentRoundTripTime, '走', stats.get(s.localCandidateId).candidateType)
  }
  if (s.type === 'inbound-rtp' && s.kind === 'video') {
    console.log('fps', s.framesPerSecond, '掉包', s.packetsLost, '掉幀', s.framesDropped)
  }
})
```

| 狀況 | 可能的原因 |
|---|---|
| 一直 `new`，沒有變成 `connecting` | 信令沒送到，檢查兩邊有沒有收到對方的 offer / answer |
| `connecting` 很久後 `failed` | 缺 TURN，或防火牆沒開 relay 的 UDP port |
| `connected` 但畫面黑 | 沒呼叫 `play()` 或少了 `autoplay`；有聲音的影片要使用者先點過頁面 |
| `getUserMedia` 是 `undefined` | 不是 HTTPS（`localhost` 除外），見[安全環境](/pitfalls/crypto-subtle-http-login) |
| 過一陣子就斷 | 網路切換（Wi-Fi 換行動網路），呼叫 `pc.restartIce()` 重新協商 |

## 參考資料

- 本篇的範例在 Chromium 159 實際連線測試過，TURN 用 coturn 4.6 在本機測試；沒有在真實的跨網路環境驗證
- 瀏覽器支援版本來自 MDN 的 browser-compat-data
- [VR 網頁串流開發筆記](/xr/vr-web-streaming)
- [WebCodecs 基礎](/xr/webcodecs-basics)
- [即時通訊協定比較](/frontend/realtime-sse-websocket-mqtt-grpc)

---
title: WebCodecs 基礎：自己控制每一張畫面的編碼與解碼
order: 3
date: 2026-12-25
tags: [webcodecs, videodecoder, videoencoder, h264, av1, vp9, 低延遲, 串流, 關鍵幀, videoframe]
summary: WebCodecs 讓網頁直接用裝置的硬體編解碼器，一張一張處理，沒有緩衝。代價是什麼都要自己管：每張畫面用完要 close，掉了資料要等下一個關鍵幀，出錯要重新建立。
decideTitle: 決策速查：播影片該用哪個？
decide:
  - { q: "放一支影片", a: "<video>，不要用 WebCodecs" }
  - { q: "視訊通話", a: "WebRTC" }
  - { q: "遊戲串流、遠端桌面、VR，要最低延遲", a: "WebCodecs + WebSocket 或 WebTransport" }
  - { q: "在瀏覽器裡剪片、轉檔", a: "WebCodecs，另外用套件包成 mp4" }
  - { q: "畫面突然花掉", a: "丟到下一個關鍵幀，不要硬解" }
---

# WebCodecs 基礎：自己控制每一張畫面的編碼與解碼

> 實際用在 VR 串流的經驗見 [VR 網頁串流開發筆記](/xr/vr-web-streaming)，畫面破圖的排查見 [串流畫面閃爍、花屏](/pitfalls/video-stream-artifacts)。

## 一、為什麼不用 video 標籤

| | `<video>` | WebRTC | WebCodecs |
|---|---|---|---|
| 緩衝 | 自動，幾百毫秒到幾秒 | 自動，約幾十到幾百毫秒 | **沒有，自己決定** |
| 網路傳輸 | HTTP | 內建 | 自己處理 |
| 掉封包、斷線 | 自動處理 | 自動處理 | **自己處理** |
| 拿到每一張畫面 | 不方便 | 不方便 | ✅ |

所以只有在「一定要控制每一張」的時候才值得用：最低延遲的串流、剪片、轉檔、把影片接到 WebGL 或 AI 模型。

支援：Chrome 94、Safari 16.4、Firefox 130（電腦版）起。音訊的部分 Safari 要 26。

## 二、先懂兩種幀

| | 內容 | 大小（720p 測試影片） |
|---|---|---|
| **關鍵幀**（key） | 完整的一張圖，自己就能解 | 12 KB |
| 其他幀（delta） | 和前一張的**差異** | 7 KB |

真實的影片差距會更大，常常是 5～20 倍。

- 解碼一定要**從關鍵幀開始**
- 中間掉了一張 delta，後面全部都是根據錯的畫面在算，畫面就花掉，直到下一個關鍵幀
- 關鍵幀太常出現，流量變大；太少，出錯後要等很久

即時串流的做法是：平常很少送關鍵幀，**接收端需要時再跟伺服器要**。

## 三、先問支不支援

```js
const { supported } = await VideoDecoder.isConfigSupported({
  codec: 'av01.0.08M.08',
  codedWidth: 1920, codedHeight: 1080,
  hardwareAcceleration: 'prefer-hardware',
})
```

| 格式 | codec 字串 | 說明 |
|---|---|---|
| H.264 | `avc1.42E01F`（Baseline 3.1）、`avc1.640033`（High 5.1） | 最通用 |
| H.265 | `hvc1.1.6.L153.B0` | 要有硬體，常常不支援 |
| VP9 | `vp09.00.40.08` | |
| AV1 | `av01.0.08M.08` | 同畫質流量最小，新裝置才有硬體解碼 |

字串裡包含等級（level），代表最大的解析度和幀率。**等級寫太低**，高解析度會直接失敗。

## 四、編碼

```js
const encoder = new VideoEncoder({
  output(chunk, meta) {
    const data = new Uint8Array(chunk.byteLength)
    chunk.copyTo(data)
    send({ key: chunk.type === 'key', timestamp: chunk.timestamp, data })
  },
  error: (e) => console.error(e),
})

encoder.configure({
  codec: 'avc1.42E01F',
  width: 1280, height: 720,
  bitrate: 4_000_000, framerate: 60,
  latencyMode: 'realtime',             // 不要為了畫質多等幾張
  avc: { format: 'annexb' },           // 參數放在關鍵幀裡，中途加入也能解
})

function onFrame(source, i) {
  if (encoder.encodeQueueSize > 2) return           // 來不及就跳過這一張
  const frame = new VideoFrame(source, { timestamp: i * 1_000_000 / 60 })
  encoder.encode(frame, { keyFrame: needKey })
  frame.close()
}
```

- `timestamp` 的單位是**微秒**，不是毫秒
- 編碼器可以自己決定多插關鍵幀，不能假設它完全照你說的間隔

## 五、解碼：一個低延遲的播放器

只畫最新的一張，解不完就丟，出錯自己重來：

```js
export function createPlayer(canvas, config, requestKeyFrame) {
  const ctx = canvas.getContext('2d')
  let decoder, latest = null, waitingKey = true

  function start() {
    decoder = new VideoDecoder({
      output(frame) {
        latest?.close()                 // 舊的還沒畫就被取代了
        latest = frame
      },
      error(e) {                        // 發生錯誤後 decoder 就不能用了
        console.warn('解碼錯誤，重新開始', e.message)
        start()
      },
    })
    decoder.configure({ ...config, optimizeForLatency: true })
    waitingKey = true
    requestKeyFrame()                   // 請伺服器送一個關鍵幀
  }

  function push(data, timestamp, isKey) {
    if (waitingKey && !isKey) return    // 還沒等到關鍵幀
    if (decoder.decodeQueueSize > 3) {  // 解不完，丟到下一個關鍵幀
      if (!waitingKey) { waitingKey = true; requestKeyFrame() }
      if (!isKey) return
    }
    waitingKey = false
    decoder.decode(new EncodedVideoChunk({
      type: isKey ? 'key' : 'delta', timestamp, data,
    }))
  }

  function draw() {
    requestAnimationFrame(draw)
    if (!latest) return
    if (canvas.width !== latest.displayWidth) {
      canvas.width = latest.displayWidth
      canvas.height = latest.displayHeight
    }
    ctx.drawImage(latest, 0, 0)
    latest.close()                      // 一定要還
    latest = null
  }

  start()
  draw()
  return { push }
}
```

測試時故意把第 40 張的資料弄壞，它會印出 `Decoding error.`，要求新的關鍵幀，然後繼續播，120 張裡只少畫一張。

::: danger 每個 VideoFrame 都要 close()
一張 720p 的畫面是 3.5 MB，60 fps 一秒就是 210 MB。它放在 GPU 記憶體，**垃圾回收來不及處理**。
硬體解碼器能同時借出去的畫面只有幾張，沒還的話，解碼會**直接停住，而且沒有錯誤訊息**。
:::

## 六、常見的錯誤

| 訊息 | 原因 |
|---|---|
| `A key frame is required after configure() or flush()` | 第一個不是關鍵幀 |
| `Cannot call 'decode' on an unconfigured codec` | 忘了 `configure()`，或前面出錯已經關閉了 |
| `marked as type 'key' but wasn't a key frame` | 標記和實際內容不符，通常是傳輸時資料錯位 |
| `The VideoFrame has been closed` | 已經 `close()` 又拿來畫 |
| 沒有錯誤，但一直沒有輸出 | 忘了 `close()`，或編碼時用了 B 幀，要等後面的才能解 |
| 有畫面，但延遲越來越長 | 沒有檢查 `decodeQueueSize`，一直排隊 |

::: warning 不要每一張都 flush()
`flush()` 是「全部做完」的意思。做完之後，下一個一定要是關鍵幀。每張都呼叫的話，等於每張都要是關鍵幀。只在結束時用一次。
:::

## 七、延遲花在哪裡

一張畫面從產生到顯示，要經過好幾段。720p 在一般電腦上用軟體編解碼測試：

| 階段 | H.264 | VP9 | AV1 |
|---|---|---|---|
| 編碼 | 7 ms | 9 ms | 11 ms |
| 解碼 | 1 ms | 2 ms | 3 ms |

編碼比解碼慢很多，所以伺服器端通常用顯示卡的硬體編碼（NVENC）。剩下最大的往往是**網路**和**排隊**，不是編解碼本身。

每一段都用 `timestamp` 對應起來分開量，才知道該改哪裡。完整的拆解見 [延遲：從 194 ms 降到約 50 ms](/xr/vr-web-streaming)。

## 八、放在 Worker 裡

`VideoDecoder`、`VideoEncoder`、`OffscreenCanvas` 都可以在 Worker 裡用。主執行緒忙著處理介面時，影片才不會跟著卡：

```js
const offscreen = canvas.transferControlToOffscreen()
worker.postMessage({ canvas: offscreen }, [offscreen])
```

`VideoFrame` 可以轉移給 Worker：`postMessage(frame, [frame])`，不會複製，原本的那邊就不能再用。

要從相機一張一張拿畫面，用 `MediaStreamTrackProcessor`（Chrome、Safari 18 有，Firefox 沒有）；其他瀏覽器用 `requestVideoFrameCallback` 加 `new VideoFrame(video)`。

## 參考資料

- 範例和錯誤訊息用 Chromium 159 執行；瀏覽器支援：MDN browser-compat-data 8.1.14
- [影片編碼參數](/xr/video-encoding)（位元率、關鍵幀間隔、延遲從哪裡來）
- [VR 網頁串流開發筆記](/xr/vr-web-streaming)
- [即時通訊協定比較與 SSE 在 React 的用法](/frontend/realtime-sse-websocket-mqtt-grpc)

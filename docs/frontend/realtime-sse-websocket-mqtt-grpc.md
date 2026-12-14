---
title: 即時通訊協定比較與 SSE 在 React 的用法
date: 2026-12-14
tags: [sse, websocket, mqtt, rpc, grpc, react, realtime]
summary: 伺服器主動推資料給前端時，單向通知選 SSE、雙向互動選 WebSocket、IoT 與裝置選 MQTT；React 用 SSE 要注意共用連線、批次更新、重連退避與去重。
decideTitle: 決策速查：該用哪種協定？
decide:
  - { q: 伺服器單向推通知或進度, a: SSE }
  - { q: 聊天、協作等雙向即時互動, a: WebSocket }
  - { q: IoT 裝置、列印機、感測器, a: MQTT }
  - { q: 一般的呼叫遠端函式, a: RPC（JSON-RPC） }
  - { q: 微服務之間、要效能, a: gRPC }
---

# 即時通訊協定比較與 SSE 在 React 的用法

> 內容：SSE、WebSocket、MQTT、RPC、gRPC 五種協定的回傳方式與格式比較，以及 SSE 搭配 React 的實作與效能技巧

---

## 一、五種協定總覽

> 重點：**傳統 HTTP 是「問一次答一次」，這五種是讓資料能「持續送、主動送」或「用更有效率的格式送」。**

| | SSE | WebSocket | MQTT | RPC | gRPC |
|---|---|---|---|---|---|
| 方向 | 伺服器 → 前端（單向） | 雙向 | 發布／訂閱 | 前端 → 伺服器 → 回應 | 前端 → 伺服器，也支援串流 |
| 底層 | HTTP | TCP（先用 HTTP 升級） | TCP | HTTP POST | HTTP/2 |
| 連線 | 長連線 | 長連線 | 長連線 | 一次性 | 長連線，可多工 |
| 格式 | 文字 | 文字或二進位 | 小型二進位標頭加 Payload | JSON | 二進位（Protocol Buffers） |
| 人看得懂 | ✅ | ✅（JSON） | 部分 | ✅ | ❌ |
| 典型用途 | 通知、進度條、即時看盤 | 聊天室、線上協作 | IoT、裝置控制 | 一般 API 呼叫 | 微服務之間的通訊 |

---

## 二、SSE

**回傳方式**：以文字流（Text Stream）持續追加內容，連線不會關閉。

**回傳格式**：每筆訊息必須以 `data:` 開頭，並以兩個換行 `\n\n` 結束。

```http
HTTP/1.1 200 OK
Content-Type: text/event-stream
Cache-Control: no-cache
Connection: keep-alive

data: {"id": 101, "status": "processing"}

data: {"id": 101, "status": "completed"}

```

::: tip 為什麼一定要有 Content-Type
`text/event-stream` 這個 MIME 類型至關重要。沒有它，瀏覽器無法判斷回應是否與 `EventSource` 相容，連線會直接失敗。
:::

---

## 三、WebSocket

**回傳方式**：直接在 TCP 通道上傳輸資料訊框（Data Frames），沒有 HTTP 標頭。

**回傳格式**：可以是純文字（通常是 JSON），也可以是純二進位（Binary / Blob）。

```json
{
  "event": "chat_message",
  "sender": "UserA",
  "content": "哈囉！你好嗎？",
  "timestamp": 1785934800
}
```

---

## 四、MQTT

**回傳方式**：客戶端先訂閱某個主題（Topic），之後由代理伺服器（Broker）主動推播。

**回傳格式**：一組很小的二進位標頭（僅 2–4 bytes），後面接自訂的 Payload（通常是 JSON 或字串）。

```text
[MQTT Packet Header: Topic="home/livingroom/temp", QoS=1, Retain=0]
Payload: {"celsius": 24.5, "humidity": 60}
```

### 範例流程：POS 發送列印工作給貼紙機

貼紙機是訂閱者（Subscriber），POS 是發布者（Publisher），兩者都先和 Broker 建立 TLS 連線（Port 8883）。mTLS 時 Broker 也會驗證裝置憑證。

```mermaid
sequenceDiagram
    autonumber
    participant P as 貼紙機 (Subscriber)
    participant B as Broker
    participant A as 認證 / ACL<br/>(帳密檔 / DB / LDAP / HTTP)
    participant S as POS (Publisher)

    Note over P,B: 先建立 TLS (8883)，驗證 Broker 身份<br/>(mTLS 時 Broker 也驗證裝置憑證)

    P->>B: CONNECT (clientId, username, password)
    B->>A: 驗證帳密 / 憑證
    alt 認證成功
        A-->>B: OK
        B-->>P: CONNACK (0x00 成功)
    else 認證失敗
        A-->>B: Deny
        B-->>P: CONNACK (失敗碼) 並斷線
    end

    P->>B: SUBSCRIBE store1/printer01/jobs
    B->>A: 檢查 ACL：此帳號可否訂閱該 topic？
    alt 有權限
        A-->>B: Allow
        B-->>P: SUBACK (QoS granted)
    else 無權限
        A-->>B: Deny
        B-->>P: SUBACK (0x80 / MQTT5 原因碼)
    end

    S->>B: CONNECT + 認證 (略)
    S->>B: PUBLISH store1/printer01/jobs (QoS 1)
    B->>A: 檢查 ACL：POS 可否發布？
    A-->>B: Allow
    B-->>P: PUBLISH 轉送給有權限的訂閱者
    P-->>B: PUBACK
    B-->>S: PUBACK
```

下面用表格逐步說明同一個流程：

| 步驟 | 動作 | 說明 |
|---|---|---|
| 1 | 貼紙機送出 `CONNECT` | 帶 clientId、帳號與密碼 |
| 2 | Broker 向認證服務驗證 | 認證來源可以是帳密檔、資料庫、LDAP 或 HTTP |
| 3 | 成功回 `CONNACK (0x00)` | 失敗則回失敗碼並斷線 |
| 4 | 貼紙機送出 `SUBSCRIBE store1/printer01/jobs` | 要訂閱這個主題 |
| 5 | Broker 檢查 ACL | 此帳號可不可以訂閱這個 Topic |
| 6 | 有權限回 `SUBACK` | 沒權限回 `0x80`（MQTT 5 有原因碼） |
| 7 | POS 連線並認證 | 流程同 1～3 |
| 8 | POS 送出 `PUBLISH store1/printer01/jobs`（QoS 1） | 發布列印工作 |
| 9 | Broker 檢查 POS 有沒有發布權限 | 一樣查 ACL |
| 10 | Broker 轉送給有權限的訂閱者 | 貼紙機收到工作 |
| 11 | 貼紙機回 `PUBACK`，Broker 再回 POS `PUBACK` | QoS 1 的確認 |

::: tip QoS 等級
QoS 0 最多送一次（不保證）、QoS 1 至少送一次（可能重複）、QoS 2 剛好送一次（最慢）。QoS 1 可能重複，所以接收端也要考慮[去重](#訊息去重)。
:::

---

## 五、RPC 與 gRPC

### RPC

**回傳方式**：通常透過 HTTP POST 發送，回傳也是一次性的 HTTP Response。特色是結構中明確包含呼叫 ID，用來對應請求與回應。

**回傳格式**：長得就像現在的 RESTful API。

```json
{
  "jsonrpc": "2.0",
  "result": {
    "user_id": 9527,
    "name": "王小明",
    "email": "xiaoming@example.com"
  },
  "id": "request_cmd_001"
}
```

### gRPC

**回傳方式**：基於 HTTP/2。客戶端與伺服器之間傳輸的是二進位資料流，透過 Protocol Buffers 壓縮。

**線路上的格式**：用 Wireshark 抓包，只會看到一串十六進位或二進位碼。

```text
\x0a\x03\x08\x97\x4a\x12\x09\x4e\x61\x6d\x65
```

**程式碼中的格式**：開發時先在 `.proto` 檔定義結構，gRPC 會自動打包成上面那串很小的二進位資料。

```proto
message UserResponse {
  int32 user_id = 1;
  string name = 2;
  string email = 3;
}
```

---

## 六、SSE 在 React 的使用

### 最小的 Hook

```ts
import { useCallback, useEffect, useRef, useState } from 'react'

export function useSSE<T>(url: string) {
  const sourceRef = useRef<EventSource | null>(null)
  const [data, setData] = useState<T | null>(null)
  const [isConnected, setIsConnected] = useState(false)

  const connect = useCallback(() => {
    const es = new EventSource(url)
    sourceRef.current = es
    es.onopen = () => setIsConnected(true)
    es.onmessage = (e) => setData(JSON.parse(e.data))
    es.onerror = () => {
      setIsConnected(false)
      // CLOSED 才代表真的斷線；CONNECTING 是瀏覽器正在自動重連
      if (es.readyState === EventSource.CLOSED) { /* 在這裡自己重連 */ }
    }
  }, [url])

  const disconnect = useCallback(() => {
    sourceRef.current?.close()
    sourceRef.current = null
    setIsConnected(false)
  }, [])

  useEffect(() => {
    connect()
    return disconnect
  }, [connect, disconnect])

  return { data, isConnected, disconnect }
}
```

::: tip 三個設計重點
- **用 `useRef` 存 `EventSource`**：改變 ref 不會觸發重新渲染。但每次 `setState` 都會，所以訊息很多時要批次更新（見下方）。
- **用 `useCallback` 包 `connect` 和 `disconnect`**：它們在 `useEffect` 的依賴陣列裡，沒有記憶化的話每次渲染都是新函式，會造成重複連線。
- **看 `readyState` 決定要不要重連**：暫時性網路問題瀏覽器會自動重連，只有狀態是 `CLOSED`（完全斷線）才需要自己處理，避免重複連線。
:::

### 連線共用（連接池）

多個功能共用同一條 SSE 連線，不要每個功能各開一條。瀏覽器對同一網域的 HTTP/1.1 連線數有限制，而且每條連線都佔伺服器資源。

```tsx
const SSEContext = createContext<ReturnType<typeof useSSE> | null>(null)

export function SSEProvider({ children }: { children: React.ReactNode }) {
  const sse = useSSE('/api/events')
  return <SSEContext.Provider value={sse}>{children}</SSEContext.Provider>
}

export function useSSEContext() {
  const ctx = useContext(SSEContext)
  if (!ctx) throw new Error('useSSEContext 必須在 SSEProvider 中使用')
  return ctx
}
```

---

## 七、效能與穩定性技巧

### 訊息壓縮

資料量大時在伺服器端壓縮後再送，例如用 Node.js 內建的 `zlib`。SSE 只能傳文字，所以壓縮後要轉成 Base64。

```ts
// 伺服器端
import zlib from 'node:zlib'

const compressed = zlib.gzipSync(JSON.stringify(largeData))
res.write(`data: ${compressed.toString('base64')}\n\n`)

// 客戶端（解壓需要 pako 之類的函式庫，或瀏覽器的 DecompressionStream）
```

- ✅ 優點：省頻寬、傳輸快。10MB 的 JSON 壓縮後可能只剩 1～2MB。
- ❌ 缺點：伺服器要花 CPU 壓縮，前端要花 CPU 解壓；Base64 會讓體積膨脹約 33%，稍微抵消壓縮效果（整體仍比沒壓縮小很多）。

::: warning 先確認有沒有更簡單的做法
如果只是想壓縮 SSE 的傳輸，可以直接讓 Nginx 或伺服器對 `text/event-stream` 開啟 gzip（`Content-Encoding`），瀏覽器會自動解壓，不用自己轉 Base64。
:::

### 客戶端緩衝（批次更新）

不要每收到一則訊息就更新一次畫面。先收進緩衝區，每隔一段時間一次更新，可以大幅減少重新渲染。

```tsx
const bufferRef = useRef<Notification[]>([])
const [notifications, setNotifications] = useState<Notification[]>([])

// 收到訊息時只放進緩衝區，不觸發渲染
const addToBuffer = (n: Notification) => {
  bufferRef.current.push(n)
}

// 每 100 毫秒批次更新一次
useEffect(() => {
  const timer = setInterval(() => {
    if (bufferRef.current.length === 0) return
    const batch = bufferRef.current
    bufferRef.current = []
    setNotifications((prev) => [...prev, ...batch])
  }, 100)
  return () => clearInterval(timer)
}, [])
```

### 指數退避重連

斷線後不要立刻重連，也不要固定間隔重連。每失敗一次，等待時間加倍，並設上限，避免伺服器恢復的瞬間被大量客戶端同時打爆。

```ts
const MAX_ATTEMPTS = 5

function reconnectWithBackoff(attempt: number) {
  if (attempt > MAX_ATTEMPTS) {
    setError('無法恢復連線。請重新整理頁面。')
    return
  }
  const delay = Math.min(1000 * 2 ** attempt, 30000) // 2s、4s、8s…最長 30 秒
  setError(`連線遺失。正在重新連線…（第 ${attempt} 次）`)
  reconnectTimeoutRef.current = setTimeout(() => connect(attempt), delay)
}

es.onerror = () => {
  if (es.readyState === EventSource.CLOSED) {
    reconnectWithBackoff(attemptRef.current++)
  }
}
```

### 訊息去重

伺服器端與客戶端都要做。重連時為了不漏訊息，後端可能把剛才送過的資料再送一次。

```ts
const processedIdsRef = useRef(new Set<string>())

function processMessage(msg: { id: string }) {
  if (processedIdsRef.current.has(msg.id)) return // 已處理過，跳過
  processedIdsRef.current.add(msg.id)
  // ……處理訊息

  // 只保留最近 500 個 ID
  if (processedIdsRef.current.size > 500) {
    const recent = [...processedIdsRef.current].slice(-500)
    processedIdsRef.current = new Set(recent)
  }
}
```

**為什麼要去重**：網路瞬間斷線又重連時，後端的重試機制會把訊息再發一次。前端不防禦，畫面就會出現兩條一模一樣的訊息，例如同一句聊天或同一個通知跳兩次。

**為什麼只保留 500 個**：即時看盤這類應用一天可能進來幾十萬筆資料，不設上限，ID 集合會一直長大，瀏覽器分頁最後因記憶體耗盡（OOM）而崩潰。500 個既能擋住短時間內的重複，又不會拖垮效能。

### 資源清理

元件卸載時一定要關閉連線、移除監聽器、清除計時器，否則在頻繁掛載與卸載的單頁應用程式裡會造成記憶體洩漏。

```ts
useEffect(() => {
  const es = new EventSource(url)

  const listeners: Record<string, EventListener> = {
    open: () => setIsConnected(true),
    message: handleMessage as EventListener,
    error: handleError as EventListener,
  }
  Object.entries(listeners).forEach(([event, handler]) => {
    es.addEventListener(event, handler)
  })

  return () => {
    Object.entries(listeners).forEach(([event, handler]) => {
      es.removeEventListener(event, handler)
    })
    es.close()
    if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current)
  }
}, [url])
```

---
title: 背景工作與佇列：BullMQ、Redis Stream 與「做兩次」的問題
date: 2026-12-25
order: 9
tags: [queue, bullmq, redis, redis-stream, worker, background-job, idempotent, outbox, retry, cron]
summary: 寄信、產報表、轉檔這類慢工作丟進佇列，由另一支 worker 程式慢慢做，API 才能立刻回應。用佇列要接受一件事：同一個工作有可能被做兩次，所以每個工作都要寫成重複執行也沒關係。
decideTitle: 決策速查：該用哪一種？
decide:
  - { q: "已經有 PostgreSQL，量不大", a: "資料表 + FOR UPDATE SKIP LOCKED" }
  - { q: "Node.js，要重試、延遲、排程", a: "BullMQ（底層是 Redis）" }
  - { q: "不同語言的程式要共用", a: "Redis Stream 或 RabbitMQ" }
  - { q: "工作可能重複執行", a: "一定會發生，用唯一的 key 擋掉第二次" }
  - { q: "寫完資料庫要接著寄信", a: "outbox：待辦和資料寫在同一個交易" }
---

# 背景工作與佇列：BullMQ、Redis Stream 與「做兩次」的問題

## 一、什麼時候需要

使用者按下「匯出報表」，後端要跑 40 秒。直接在 API 裡做會遇到：連線逾時、使用者重按好幾次、尖峰時間所有請求一起變慢、程式一重啟就做到一半消失。

```mermaid
%%{init: {"htmlLabels": false, "flowchart": {"wrappingWidth": 400}}}%%
flowchart TB
  U[使用者按匯出] --> A[API<br/>把工作放進佇列，立刻回 202 和工作編號]
  A --> Q[(佇列)]
  Q --> W[worker<br/>另一支程式，一次拿一個來做]
  W --> D[(存結果、更新進度)]
```

前端拿著工作編號查進度，或用 [SSE](/frontend/realtime-sse-websocket-mqtt-grpc) 等通知。適合放進佇列的有：寄信、產報表、圖片和影片轉檔、呼叫不穩定的外部 API、每天固定要跑的整理工作。

> 重點：會超過一兩秒、失敗了要能重試、使用者不必當場看到結果的，就放進佇列。

## 二、選哪一種

| | 適合 | 重試、延遲、排程 | 要多架一套嗎 |
|---|---|---|---|
| 資料表 + `SKIP LOCKED` | 量不大、已經有 PostgreSQL | 自己寫 | ❌（做法見[交易與鎖](/database/postgresql-transactions-locks)） |
| Redis List（`RPUSH` / `BLPOP`） | 掉了也沒關係的工作 | ❌ | Redis |
| Redis Stream | 不同語言共用、想自己控制 | 只有「沒做完可以接手」 | Redis |
| **BullMQ** | Node.js 專案 | ✅ 都有 | Redis |
| RabbitMQ、雲端的佇列服務 | 多個系統之間、量大 | ✅ | 另外架或用雲端 |

Redis List 最簡單，但有個洞：`BLPOP` 一拿出來，佇列裡就沒了。worker 拿到之後當掉，這個工作**永遠消失**。

.NET 對應 BullMQ 的常見選擇是 Hangfire，Python 是 Celery，觀念都一樣。

## 三、BullMQ 的基本用法

```bash
npm install bullmq ioredis
```

```ts
// queue.ts：API 和 worker 共用
import { Queue } from 'bullmq'

export const connection = {
  host: process.env.REDIS_HOST,
  password: process.env.REDIS_PASSWORD,
}

export const emailQueue = new Queue('email', {
  connection,
  defaultJobOptions: {
    attempts: 3,                                        // 最多試 3 次
    backoff: { type: 'exponential', delay: 1000 },      // 失敗後等 1 秒、2 秒…
    removeOnComplete: { count: 1000 },                  // 完成的只留最近 1000 筆
    removeOnFail: { age: 7 * 24 * 3600 },               // 失敗的留 7 天
  },
})
```

```ts
// API：只負責放進去
await emailQueue.add('welcome', { userId: 42 })
await emailQueue.add('reminder', { userId: 42 }, { delay: 60 * 60 * 1000 })   // 1 小時後
```

```ts
// worker.ts：另外一支程式，用 node worker.js 執行
import { Worker } from 'bullmq'
import { connection } from './queue'

const worker = new Worker(
  'email',
  async (job) => {
    await sendMail(job.name, job.data.userId)          // 丟出錯誤就會自動重試
    return { sent: true }
  },
  { connection, concurrency: 5 },                      // 同時做 5 個
)

worker.on('failed', (job, err) => {
  console.error(job?.id, `第 ${job?.attemptsMade} 次失敗`, err.message)
})
```

故意讓前兩次失敗，退避時間設 200 毫秒：

```
   18ms  處理 flaky 第 1 次 → 失敗：SMTP 逾時
  294ms  處理 flaky 第 2 次 → 失敗：SMTP 逾時
  796ms  處理 flaky 第 3 次 → 完成
```

| 想做的事 | 寫法 |
|---|---|
| 同一件事只放一次 | `add('sync', data, { jobId: 'order-42' })`，同樣的 `jobId` 還在的時候，第二次會被忽略 |
| 每天早上 8:30 執行 | `queue.upsertJobScheduler('daily', { pattern: '0 30 8 * * *', tz: 'Asia/Taipei' })` |
| 回報進度 | worker 裡 `await job.updateProgress(50)` |
| 查狀態 | `const job = await queue.getJob(id); await job.getState()` |

::: warning 三個一定要設的地方
- **`removeOnComplete`、`removeOnFail`**：預設**永遠保留**，Redis 的記憶體會一直長大
- **Redis 的 `maxmemory-policy` 要是 `noeviction`**：不然記憶體滿了，工作會被默默刪掉。BullMQ 啟動時也會提醒 `Eviction policy is volatile-lru. It should be "noeviction"`
- **排程要設時區 `tz`**：伺服器多半是 UTC，沒設就會在台灣時間下午 4:30 執行
:::

工作的內容只放**編號**（`userId: 42`），不要把整筆資料塞進去。worker 執行時再查最新的，才不會寄出過期的內容。

## 四、同一個工作會被做兩次

這不是 bug，是佇列的保證方式：「**至少**做一次」。兩個實際重現的情況：

**1. worker 做到一半被強制結束**

```
A 開始 job1
（A 被 kill -9）
B 發現卡住的工作 job1
B 開始 job1        ← 從頭再做一次
B 做完 job1
```

**2. worker 沒死，只是太忙**

worker 拿到工作後，每隔一段時間要告訴 Redis「我還在做」。用 `while` 迴圈算東西把[事件迴圈](/frontend/event-loop-async)卡住，就報不了，別人會以為它死了：

```
C 開始 job2        （同步計算 5 秒）
D 發現卡住的工作 job2
D 開始 job2
D 做完 job2
C 做完 job2        ← 兩個都做完了
```

預設 30 秒沒回報就算卡住。大量計算要放到 [Web Worker](/frontend/event-loop-async) 或獨立的程序。

所以每個工作都要寫成**重複執行也沒關係**（冪等）：

| 工作 | 怎麼避免做兩次 |
|---|---|
| 改狀態 | `UPDATE … SET status = 'paid' WHERE id = 42 AND status = 'pending'`，看影響幾筆 |
| 只碰自己的資料庫 | 把「做過了」的紀錄和修改**寫在同一個交易**，紀錄的 key 設唯一 |
| 呼叫金流、寄信 API | 帶對方支援的 idempotency key，同一個 key 對方只會處理一次 |
| 產生檔案 | 檔名用工作編號，重做就是覆蓋同一個檔 |

```sql
-- 同一個 job_key 第二次會插入 0 筆，看到 0 就跳過
INSERT INTO done_jobs (job_key) VALUES ('email-42') ON CONFLICT DO NOTHING;
```

::: danger 寄信、扣款這種「收不回來」的動作
先記錄再寄：記完就當機，這封**永遠不會寄**。先寄再記錄：寄完就當機，會**寄兩次**。沒有對方的 idempotency key 幫忙，就只能選一種。扣款選前者並人工對帳，通知信選後者。
:::

## 五、寫資料庫和放進佇列，中間會斷掉

```ts
await db.insertOrder(order)        // ① 成功
                                   //    ← 這時候當機，信永遠不會寄
await emailQueue.add('order', …)   // ②
```

把順序反過來也不行：信寄出去了，訂單卻因為庫存不足而取消。解法叫 **outbox**：把「要做的事」當成一筆資料，和訂單寫在**同一個交易**裡，另外一支程式再把它搬到佇列。

```ts
// 1. 下單：兩筆資料一起成功或一起失敗
await tx(async (c) => {
  const { rows } = await c.query('INSERT INTO orders (email) VALUES ($1) RETURNING id', [email])
  await c.query('INSERT INTO outbox (kind, payload) VALUES ($1, $2)',
    ['order-email', { orderId: rows[0].id }])
})

// 2. 每秒搬一次
await tx(async (c) => {
  const { rows } = await c.query(`
    SELECT id, kind, payload FROM outbox
    WHERE sent_at IS NULL ORDER BY id LIMIT 100
    FOR UPDATE SKIP LOCKED`)
  for (const r of rows) {
    await emailQueue.add(r.kind, r.payload, { jobId: `outbox-${r.id}` })
  }
  await c.query('UPDATE outbox SET sent_at = now() WHERE id = ANY($1)', [rows.map((r) => r.id)])
})
```

測試時故意讓它「搬到一半當機」再重跑：2 筆成功的訂單寄出 2 封，下單失敗的那筆沒有寄。`jobId` 用 outbox 的編號，重搬也不會放進兩次。

不是每個功能都需要這麼嚴謹。「歡迎信偶爾漏寄」可以接受的話，直接放進佇列就好。

## 六、更新程式時不要砍掉做到一半的工作

`docker stop` 會先送 SIGTERM。收到後**停止拿新工作、把手上的做完**再結束：

```ts
process.on('SIGTERM', async () => {
  await worker.close()             // 等手上的工作做完
  process.exit(0)
})
```

Docker 只等 10 秒，工作比較久的要在 compose 裡加 `stop_grace_period: 2m`。原理見[容器起不來怎麼查](/devops/container-debugging)。

## 七、不用套件：Redis Stream

跨語言、或想知道底層怎麼運作時用。和 List 最大的差別是**拿走之後還會記著，直到你說做完了**：

```bash
# 建立一組 worker，名稱是 mailer
XGROUP CREATE orders mailer 0 MKSTREAM

# 放工作（* 是自動產生編號），順便限制長度
XADD orders MAXLEN ~ 10000 * orderId 101 email a@example.com

# worker w1 拿一個來做，沒有就等 5 秒
XREADGROUP GROUP mailer w1 COUNT 1 BLOCK 5000 STREAMS orders >

# 做完要確認
XACK orders mailer 1798164419685-0

# 看誰拿走了還沒做完
XPENDING orders mailer

# w1 掛了：w2 接手閒置超過 60 秒的工作
XAUTOCLAIM orders mailer w2 60000 0
```

重試次數、延遲、排程都要自己處理，這就是 BullMQ 幫你做掉的部分。

## 八、上線後要看什麼

| 指標 | 代表 |
|---|---|
| 等待中的數量一直增加 | worker 不夠，或卡住了 |
| 最舊的工作等了多久 | 比數量更準，使用者感受到的就是這個 |
| 失敗的數量 | 外部服務有問題，或程式有錯 |
| worker 有沒有在跑 | 網站正常、信卻都沒寄，常常是 worker 沒啟動 |

worker 是**另一支程式**，部署時要記得跟著啟動和更新。用 compose 的話，同一個映像開兩個服務，只換 `command` 就好（見 [docker-compose.yml 寫法速查](/devops/docker-compose-yaml)）。

## 參考資料

- 本篇的輸出是用 BullMQ 6.9、Redis 7.0、PostgreSQL 16 實際跑出來的
- [Redis 用法與功能介紹](/database/redis)
- [PostgreSQL 交易與鎖](/database/postgresql-transactions-locks)（用資料表當佇列）
- [HTTP 方法與狀態碼](/frontend/http-methods-status)（202、冪等）
- [Log 管理](/devops/logging)

---
title: Redis 用法與功能介紹
order: 1
date: 2026-12-15
tags: [redis, cache, session, key-value, ttl, pubsub, valkey, database]
summary: Redis 是把資料放在記憶體裡的 key-value 資料庫，讀寫非常快，最常拿來當快取、存 Session、計數限流、排行榜和簡單的佇列。每個 key 都可以設過期時間；資料預設在記憶體，要靠 RDB / AOF 才能存到硬碟。
decideTitle: 決策速查：這個需求用哪種資料型別？
decide:
  - { q: "快取、計數器、單一值", a: "String（SET / GET / INCR）" }
  - { q: "一個物件的多個欄位", a: "Hash（HSET / HGETALL）" }
  - { q: "佇列、最新 N 筆", a: "List（LPUSH / RPOP / LTRIM）" }
  - { q: "不重複的集合、標籤", a: "Set（SADD / SISMEMBER）" }
  - { q: "排行榜、依時間排序", a: "Sorted Set（ZADD / ZRANGE）" }
  - { q: "可靠的訊息佇列", a: "Stream（XADD / XREADGROUP）" }
---

# Redis 用法與功能介紹

## 一、Redis 是什麼

Redis（REmote DIctionary Server）是一個**把資料放在記憶體裡**的 key-value 資料庫。

| | Redis | 關聯式資料庫（PostgreSQL、MySQL） |
|---|---|---|
| 資料放哪裡 | **記憶體**（可選擇存到硬碟） | 硬碟 |
| 速度 | 非常快，常見操作在毫秒以下 | 較慢，但有索引、交易、複雜查詢 |
| 資料結構 | key → 字串、Hash、List、Set… | 資料表、欄位、關聯 |
| 查詢 | 依 key 存取，沒有 SQL JOIN | SQL，可以任意組合查詢 |
| 容量 | 受記憶體大小限制 | 受硬碟大小限制 |
| 適合 | 快取、暫存、計數、即時資料 | 主要的正式資料 |

> 重點：Redis 通常**不是主資料庫**，而是放在主資料庫前面，存「快、暫時、可以重建」的資料。

### 授權與分支（Valkey）

Redis 的授權這幾年改過幾次：
- 2024 年從 BSD 改成非開源授權，社群因此分出 **Valkey**（BSD 授權，由 Linux Foundation 維護）
- Redis 8 加回 OSI 認可的 **AGPLv3** 開源授權選項，並把 JSON、時間序列等原本 Redis Stack 的功能整合進核心
- Redis 7.2 已在 2026 年 2 月底停止支援

Valkey 的指令和 Redis 相容，下面的用法兩者都適用。雲端服務（例如 AWS ElastiCache）兩種都有提供。

## 二、安裝與連線

### Docker Compose

```yaml
services:
  redis:
    image: redis:8-alpine          # 或 valkey/valkey:8-alpine
    restart: unless-stopped
    command: ["redis-server", "--requirepass", "${REDIS_PASSWORD}", "--appendonly", "yes"]
    ports:
      - "127.0.0.1:6379:6379"      # 只給本機連
    volumes:
      - redis-data:/data

volumes:
  redis-data:
```

### redis-cli

```bash
docker compose exec redis redis-cli --raw -a "$REDIS_PASSWORD"   # --raw：中文才會正常顯示
# 或本機安裝：sudo apt install redis-tools

127.0.0.1:6379> PING
PONG
```

## 三、資料型別與指令

### String：最基本的值

```bash
SET user:1:name "小明"
GET user:1:name                  # "小明"

SET page:home "<html>..." EX 60  # 60 秒後自動刪除
SET lock:order:42 "worker-1" NX EX 10   # 不存在才設定（做鎖用）

INCR page:views                  # 原子性 +1，回傳新的值
INCRBY page:views 10
DECR stock:item:5

MSET a 1 b 2                     # 一次設多個
MGET a b
```

| 選項 | 意思 |
|---|---|
| `EX 秒` / `PX 毫秒` | 設定過期時間 |
| `NX` | key **不存在**才設定 |
| `XX` | key **已存在**才設定 |

> `INCR` 是**原子操作**：多個程式同時 +1 也不會算錯，計數器、限流都靠它。

### Hash：一個 key 底下多個欄位

```bash
HSET user:1 name "小明" email "a@example.com" role "admin"
HGET user:1 name                 # "小明"
HGETALL user:1                   # 全部欄位
HINCRBY user:1 loginCount 1
HDEL user:1 role
HEXISTS user:1 email
```

適合存一個物件，只改其中一個欄位時不用整個重寫。

### List：有順序的清單

```bash
LPUSH notifications:1 "新留言"     # 從左邊（頭）加入
RPUSH queue:email "job-1"          # 從右邊（尾）加入
LPOP queue:email                   # 從左邊取出
BLPOP queue:email 30               # 沒資料就等，最多 30 秒（阻塞式，做佇列用）
LRANGE notifications:1 0 9         # 取前 10 筆
LTRIM notifications:1 0 99         # 只保留最新 100 筆
LLEN queue:email                   # 長度
```

### Set：不重複的集合

```bash
SADD post:1:tags "redis" "cache" "db"
SMEMBERS post:1:tags
SISMEMBER post:1:tags "redis"      # 是否存在
SCARD post:1:tags                  # 數量
SINTER user:1:follows user:2:follows   # 交集（共同追蹤）
SUNION / SDIFF                     # 聯集 / 差集
```

### Sorted Set：每個成員都有分數，依分數排序

```bash
ZADD leaderboard 1500 "小明" 1200 "小華" 1800 "小美"
ZINCRBY leaderboard 50 "小華"
ZRANGE leaderboard 0 9 REV WITHSCORES   # 分數由高到低前 10 名
ZRANK leaderboard "小明"                # 排名（由低到高，從 0 開始）
ZREVRANK leaderboard "小明"             # 排名（由高到低）
ZRANGE events 1765800000 +inf BYSCORE   # 依分數範圍（例如時間戳）
ZREM leaderboard "小明"
```

舊文章常見的 `ZREVRANGE`、`ZRANGEBYSCORE` 還能用，但從 6.2 開始都可以用 `ZRANGE` 加參數代替，新程式用上面的寫法就好。

### 其他型別

| 型別 | 用途 | 指令範例 |
|---|---|---|
| **Stream** | 可靠的訊息佇列，支援消費者群組、訊息確認 | `XADD`、`XREADGROUP`、`XACK` |
| **Bitmap** | 用 bit 記錄是非，非常省空間（每日簽到） | `SETBIT`、`BITCOUNT` |
| **HyperLogLog** | 估算不重複數量（UV），誤差約 1%，固定很小的記憶體 | `PFADD`、`PFCOUNT` |
| **Geo** | 經緯度、距離查詢 | `GEOADD`、`GEOSEARCH` |
| **JSON** | 存 JSON 並查詢內部欄位（Redis 8 已內建） | `JSON.SET`、`JSON.GET` |

## 四、key 的管理

```bash
EXISTS user:1                # 存不存在
DEL user:1                   # 刪除
UNLINK big:key               # 背景刪除（大 key 用這個，不會卡住）
TYPE user:1                  # 型別
RENAME old new

EXPIRE session:abc 1800      # 1800 秒後過期
TTL session:abc              # 剩幾秒；-1 沒設過期，-2 不存在
PERSIST session:abc          # 取消過期

SCAN 0 MATCH user:* COUNT 100   # 分批找 key
```

### key 的命名慣例

用冒號分層：`物件類型:ID:欄位`

```
user:1001
user:1001:sessions
session:3f2a9c...
cache:api:/products?page=1
rate:login:203.0.113.5
lock:order:42
```

::: danger 正式環境不要用 KEYS *
`KEYS pattern` 會**一次掃過所有 key**，Redis 是單執行緒處理指令，掃描期間其他請求全部卡住。
要找 key 用 `SCAN`，它會分批回傳。同理 `FLUSHALL`（清空全部資料）也要非常小心。
:::

## 五、常見應用

### 1. 快取（Cache-Aside）

```mermaid
%%{init: {"htmlLabels": false, "flowchart": {"wrappingWidth": 400}}}%%
flowchart LR
  A[API 收到請求] --> B{Redis 有嗎？}
  B -- 有 --> C[直接回傳]
  B -- 沒有 --> D[查資料庫]
  D --> E[存進 Redis 並設 TTL]
  E --> C
```

```ts
import { createClient } from 'redis'

const redis = createClient({ url: process.env.REDIS_URL })
await redis.connect()

async function getProduct(id: string) {
  const key = `cache:product:${id}`
  const cached = await redis.get(key)
  if (cached) return JSON.parse(cached)

  const product = await db.product.findUnique({ where: { id } })
  await redis.set(key, JSON.stringify(product), { EX: 300 })   // 快取 5 分鐘
  return product
}

// 資料更新時，刪掉快取
async function updateProduct(id: string, data: unknown) {
  await db.product.update({ where: { id }, data })
  await redis.del(`cache:product:${id}`)
}
```

::: tip 快取三大問題
| 問題 | 情況 | 解法 |
|---|---|---|
| **快取穿透** | 一直查不存在的資料，每次都打到資料庫 | 不存在也快取一個空值（短 TTL） |
| **快取擊穿** | 熱門 key 過期的瞬間，大量請求同時打到資料庫 | 用鎖讓只有一個請求去重建 |
| **快取雪崩** | 大量 key 同時過期 | TTL 加上隨機秒數，錯開過期時間 |

更新的順序、程式怎麼寫、Redis 掛掉時怎麼辦，見[快取策略](/database/caching)。
:::

### 2. 存 Session

```ts
// 登入後
const sid = crypto.randomUUID()
await redis.set(`session:${sid}`, JSON.stringify({ userId: 1 }), { EX: 1800 })
// Set-Cookie: __Host-sid=...; HttpOnly; Secure; SameSite=Lax

// 每次請求
const data = await redis.get(`session:${sid}`)
await redis.expire(`session:${sid}`, 1800)   // 有活動就延長（閒置逾時）

// 登出：真的刪掉，Session 立即失效
await redis.del(`session:${sid}`)
```

多台伺服器共用同一個 Redis，使用者連到哪一台都認得。

### 3. 限流（Rate Limit）

```ts
// 每個 IP 每分鐘最多 10 次登入
async function checkLoginLimit(ip: string) {
  const key = `rate:login:${ip}`
  const [, count] = await redis
    .multi()
    .set(key, 0, { EX: 60, NX: true })   // 還沒有計數器才建立，並設 60 秒過期
    .incr(key)
    .exec()
  return Number(count) <= 10
}
```

::: warning 不要寫成「先 INCR，等於 1 再 EXPIRE」
兩個指令之間程式剛好掛掉的話，計數器就永遠沒有過期時間，那個 IP 會一直被擋。放進同一個 `multi()`，要嘛都執行、要嘛都不執行。
:::

nginx 那一層怎麼擋、令牌桶的寫法、IP 要怎麼拿才不會被繞過，見[限流](/devops/rate-limiting)。

### 4. 排行榜

```ts
await redis.zIncrBy('leaderboard:2026-12', 50, 'user:1')
const top10 = await redis.zRangeWithScores('leaderboard:2026-12', 0, 9, { REV: true })
```

### 5. 分散式鎖

```ts
// 取得鎖：不存在才設定，10 秒自動過期（避免程式掛掉鎖永遠不放）
const token = crypto.randomUUID()
const ok = await redis.set('lock:order:42', token, { NX: true, EX: 10 })
if (!ok) throw new Error('有人正在處理')

try {
  // 處理訂單…
} finally {
  // 只刪自己的鎖：比對 token 再刪，要用 Lua 確保原子性
  await redis.eval(
    `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end`,
    { keys: ['lock:order:42'], arguments: [token] }
  )
}
```

### 6. Pub/Sub：即時廣播

```bash
# 視窗 A：訂閱
SUBSCRIBE chat:room1

# 視窗 B：發布
PUBLISH chat:room1 "大家好"
```

::: warning Pub/Sub 不保存訊息
訂閱者不在線時發的訊息就**直接丟失**。需要「離線後補收」或「確認處理完成」，改用 **Stream** 或專門的訊息佇列。
:::

### 7. 工作佇列

```bash
# 生產者
RPUSH queue:email '{"to":"a@example.com"}'

# 消費者（阻塞等待）
BLPOP queue:email 0
```

`BLPOP` 一拿出來，佇列裡就沒了，worker 拿到之後當掉，這個工作就消失。要能重試、延遲、排程，Node.js 常用 [BullMQ](https://docs.bullmq.io/)，底層就是 Redis，用法見[背景工作與佇列](/database/job-queue)。

## 六、交易與批次

```bash
MULTI                      # 開始交易
INCR stock:5
LPUSH orders:5 "order-1"
EXEC                       # 一起執行（中間不會插入其他人的指令）
```

```ts
// 交易：一次送出，中間不會插入其他人的指令
const results = await redis.multi().incr('a').incr('b').exec()

// 管線（pipeline）：只是為了少跑幾趟網路，不保證中間沒有別人
await redis.multi().incr('a').incr('b').execAsPipeline()

// 更簡單的寫法：同時發出的指令，node-redis 會自動合併成一次送出
const [a, b] = await Promise.all([redis.get('a'), redis.get('b')])
```

> Redis 的 `MULTI` 不會因為其中一個指令失敗就回滾其他指令，和 SQL 的交易不同。需要「檢查後再修改」的原子操作，用 Lua 腳本。

## 七、持久化：資料怎麼存到硬碟

| 方式 | 怎麼運作 | 優點 | 缺點 |
|---|---|---|---|
| **RDB** | 每隔一段時間存一份完整快照（`dump.rdb`） | 檔案小、重啟快 | 兩次快照之間的資料可能遺失 |
| **AOF** | 記錄每個寫入指令（`appendonly.aof`） | 最多遺失約 1 秒的資料（`everysec`） | 檔案較大 |
| 兩者都開 | | 兼顧 | |
| 都不開 | 純記憶體 | 最快 | 重啟資料全部消失（純快取可以接受） |

```bash
# redis.conf 或啟動參數
appendonly yes
appendfsync everysec
save 900 1        # 900 秒內至少 1 次寫入就存 RDB
```

## 八、記憶體滿了怎麼辦

```bash
maxmemory 512mb
maxmemory-policy allkeys-lru
```

| 策略 | 行為 |
|---|---|
| `noeviction` | 不刪，寫入直接報錯（預設） |
| `allkeys-lru` | 刪最久沒用到的 key（**純快取推薦**） |
| `volatile-lru` | 只在有設過期時間的 key 裡刪最久沒用的 |
| `allkeys-lfu` | 刪使用頻率最低的 |
| `volatile-ttl` | 刪最快要過期的 |

::: warning Session 和快取不要放在同一個 Redis
Session 也有設 TTL，所以 `volatile-lru` 一樣會刪到它：記憶體一滿，使用者就被登出。
拿 100 個 Session 加上大量快取來測，寫滿之後 Session 只剩 3 個。

`maxmemory-policy` 是整個 Redis 共用一個設定，換資料庫編號（`SELECT 1`）沒有用。要各開一個 Redis：放快取的用 `allkeys-lru`，放 Session 和佇列的用 `noeviction`，並監控記憶體用量。
:::

## 九、安全

- **不要對外開放 6379**：compose 寫 `127.0.0.1:6379:6379`，或乾脆不開 ports，只讓同網路的容器連
- **設定密碼**：`requirepass`，或用 ACL 建立不同權限的使用者
- **應用程式的帳號不給危險指令**：用 ACL 拿掉 `KEYS`、`FLUSHALL`、`CONFIG` 這一類
- 跨網路連線用 TLS

```bash
# 建立給應用程式用的帳號：能讀寫資料，不能用危險指令
# （+info 是加回來的，很多套件連線時會用到）
ACL SETUSER app on >換成夠長的密碼 ~* &* +@all -@dangerous +info

# 確認過 app 帳號連得上，再關掉預設帳號
ACL SETUSER default off
```

用 app 帳號執行 `KEYS *` 會得到 `NOPERM this user has no permissions to run the 'keys' command`。
`ACL SETUSER` 只改執行中的設定，重啟就不見；要寫進 `redis.conf`（`user app on ...`）或用 `aclfile`。
舊文章教的 `rename-command` 在 `redis.conf` 裡已經標示為棄用。

::: danger 沒有密碼又對外開放的 Redis
網路上一直有機器人在掃 6379 port。沒設密碼又對外開放，資料會被讀走、刪掉，甚至被利用來入侵主機。
:::

## 十、監控與除錯

```bash
INFO                       # 所有狀態
INFO memory                # 記憶體用量
INFO stats                 # 命中率（keyspace_hits / misses）
DBSIZE                     # key 數量
MEMORY USAGE user:1        # 某個 key 占多少記憶體
redis-cli --bigkeys        # 找出大 key
SLOWLOG GET 10             # 最近 10 個慢查詢
MONITOR                    # 即時看所有指令（⚠️ 很耗效能，只在測試時用）
CLIENT LIST                # 目前的連線
```

## 參考資料

- [Redis 官方文件](https://redis.io/docs/latest/)
- [Redis 指令總覽](https://redis.io/docs/latest/commands/)
- [Valkey 官方網站](https://valkey.io/)
- [node-redis](https://github.com/redis/node-redis)
- [前端儲存與 Cookie 安全 Header（Session 比較）](/frontend/storage-and-cookie-security)
- [PostgreSQL 入門：用 Docker 執行與 psql 常用指令](/database/postgresql-docker-psql)（主要資料放這裡）
- [TanStack Query](/frontend/tanstack-query)（前端這一層的快取）

---
title: 資料庫連線池：開幾條、為什麼會用完
date: 2026-12-25
order: 12
tags: [connection pool, 連線池, postgresql, pgbouncer, max_connections, too many clients, node, pg, sqlalchemy, npgsql, performance]
summary: 建立連線很貴，所以要重複使用；但開越多不會越快，超過 CPU 能同時處理的數量只會變慢。連線用完通常不是開太少，而是借了沒還，或拿著連線去等外部 API。取得連線一定要設逾時，總數要用「每個程序的上限 × 程序數 × 副本數」去算。
decideTitle: 決策速查：連線池怎麼設？
decide:
  - { q: "每個程序要開幾條", a: "先從 10 開始，量過再調" }
  - { q: "總共會有幾條", a: "上限 × 程序數 × 副本數，部署時再 × 2" }
  - { q: "拿不到連線時一直卡著", a: "設取得連線的逾時，例如 5 秒" }
  - { q: "程式要呼叫外部 API", a: "先把連線還回去再呼叫" }
  - { q: "副本很多，總數一定會超過", a: "中間放 PgBouncer" }
---

# 資料庫連線池：開幾條、為什麼會用完

PostgreSQL 的每一條連線都是伺服器上的**一個程序**，建立時要握手、驗證密碼。連線池就是先開好幾條，用的時候借、用完還，不要每次重新建立。

## 一、差多少

在本機執行同一個簡單的查詢，8 個用戶端：

| 做法 | 每秒查詢數 |
|---|---|
| 重複使用連線 | 82,700 |
| 每次都重新連線 | **283** |

重新連線的話，光是建立連線平均就要 6.8 ms，查詢本身只要 0.1 ms。資料庫在另一台機器時差距更大。

## 二、開越多不會越快

同樣的寫入交易，慢慢增加連線數（2 核心的機器）：

| 連線數 | 每秒交易數 | 平均等待 |
|---|---|---|
| 1 | 2,413 | 0.4 ms |
| 2 | **7,263** | 0.3 ms |
| 8 | 6,553 | 1.2 ms |
| 16 | 7,013 | 2.3 ms |
| 32 | 6,335 | 5.1 ms |
| 64 | 5,694 | 11.2 ms |
| 95 | **4,984** | 19.1 ms |

2 條之後就到頂了，再加只是讓大家一起排隊。CPU 只有 2 核，95 條連線同時做事，多出來的時間都花在切換和搶鎖。

所以**排隊要排在連線池裡，不要排在資料庫裡**。每個程序先給 10 條，看監控再調整。

## 三、總數要自己算

PostgreSQL 預設最多 100 條，其中 3 條保留給管理員。你的程式會用掉：

> 每個程序的上限 × 每台的程序數 × 副本數

例如 `max: 10`、每個容器 2 個 worker、4 個容器，就是 80 條。看起來沒超過，但[滾動更新](/devops/zero-downtime-deploy)時新舊版本同時存在，會變成 160 條：

```
FATAL:  remaining connection slots are reserved for roles with the SUPERUSER attribute
FATAL:  sorry, too many clients already
```

各個函式庫的預設值差很多，用之前先查：

| 函式庫 | 預設上限 | 拿不到連線時 |
|---|---|---|
| Node `pg` | 10 | ❌ **永遠等下去** |
| Python SQLAlchemy | 5，忙的時候最多到 15 | 30 秒後報錯 |
| Python psycopg_pool | 4 | 30 秒後報錯 |
| C# Npgsql（EF Core 用的） | **100** | 15 秒後報錯 |

Npgsql 的 100 剛好等於 PostgreSQL 的預設上限，跑兩個副本就有機會用完，記得在連線字串加 `Maximum Pool Size=20`。

::: warning 不要在處理請求的函式裡建立連線池
`new Pool()` 要放在模組最外層，整個程序共用一個。寫在函式裡，等於每個請求都開一個新的池，比沒有連線池還糟。
:::

## 四、為什麼會用完

「連線池滿了」的第一個反應常常是把上限調大，但大部分是下面三種原因，調大只是晚一點才發生。

### 1. 借了沒還

```ts
const client = await pool.connect()
const { rows } = await client.query('SELECT …')   // 這裡丟出例外，release 就不會執行
client.release()
```

漏掉幾次，池子就空了。沒設逾時的話，後面的請求**不會報錯，只會一直轉圈圈**。

```ts
// ✅ 一定要用 finally
const client = await pool.connect()
try {
  const { rows } = await client.query('SELECT …')
  return rows
} finally {
  client.release()
}
```

只有[交易](/database/postgresql-transactions-locks)才需要自己借。單一查詢用 `pool.query()`，它會自己還。

其他語言用 `using`（C#）或 `with`（Python），離開區塊時自動歸還。

### 2. 拿著連線等別的事情

```ts
const client = await pool.connect()
try {
  const order = await client.query('SELECT …')
  await callPaymentApi(order)                     // ❌ 等外部 API 的 200 ms，連線一直被佔著
  await client.query('UPDATE …')
} finally {
  client.release()
}
```

10 條連線、同時 200 個請求、外部 API 要 200 ms：

| | 全部完成 |
|---|---|
| 拿著連線等 API | **4,030 ms** |
| 先還回去，回來再借 | 231 ms |

資料庫從頭到尾都很閒，請求卻在排隊。寄信、上傳檔案、呼叫 LLM 也一樣，後面這種可能要等好幾十秒。

### 3. 查詢太慢，或交易沒有結束

一個 5 秒的查詢會佔住連線 5 秒，10 個就滿了。先用 [EXPLAIN](/database/postgresql-index-explain) 找出原因，並設定時間上限，讓卡住的查詢自己結束：

```sql
ALTER ROLE app SET statement_timeout = '10s';
ALTER ROLE app SET idle_in_transaction_session_timeout = '30s';
```

## 五、Node 的建議設定

```ts
import pg from 'pg'

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  max: 10,
  connectionTimeoutMillis: 5_000,        // 等不到連線就報錯，不要永遠等
  application_name: 'api',               // 在 pg_stat_activity 看得出是誰
})

pool.on('error', (err) => {
  console.error('閒置的連線斷了', err.message)
})
```

::: danger 沒有寫 pool.on('error')，資料庫重啟時你的程式也會死
閒置中的連線被中斷時，`pg` 會發出 `error` 事件。沒有人處理的話，Node 會直接結束程序：

```
      throw er; // Unhandled 'error' event
      ^

error: terminating connection due to administrator command
Emitted 'error' event on BoundPool instance at:
```

加上那三行，程式會繼續執行，下一次查詢自動建立新的連線。
:::

## 六、總數真的不夠：PgBouncer

副本很多，或是 serverless（每個執行個體都有自己的池）時，在中間放一個 PgBouncer，讓很多用戶端共用少數幾條真正的連線：

```ini
[databases]
app = host=db port=5432 dbname=app

[pgbouncer]
listen_addr = 0.0.0.0
listen_port = 6432
auth_type = scram-sha-256
auth_file = /etc/pgbouncer/userlist.txt
pool_mode = transaction
default_pool_size = 20
max_client_conn = 1000
max_prepared_statements = 100
```

測試 500 個用戶端同時寫入：直接連會被拒絕，經過 PgBouncer 全部成功，PostgreSQL 上只有 20 條連線。

### 代價：不能假設下一句還是同一條連線

`pool_mode = transaction` 是每個交易借一次，交易結束就還。所以**記在連線上的東西都會出問題**：

| 用法 | 測試結果 | 改成 |
|---|---|---|
| `SET search_path = …` | **別的用戶端也被改到** | 在交易裡用 `SET LOCAL` |
| `LISTEN` / `NOTIFY` | 送 3 則，收到 0 則 | 另外開一條直接連資料庫的連線 |
| 具名的 prepared statement | `prepared statement "q1" already exists` | 設 `max_prepared_statements`（1.22 版預設是 0，等於關閉） |
| `pg_advisory_lock` | 鎖和解鎖可能在不同連線 | `pg_advisory_xact_lock`，交易結束自動釋放 |

第一列最危險：多租戶系統用 `SET` 切換租戶的話，會讀到別人的資料。[migration](/database/online-schema-change) 也建議直接連資料庫，不要經過 PgBouncer。

## 七、出事的時候怎麼查

**先看資料庫**，誰佔了連線、在做什麼：

```sql
SELECT application_name, state, count(*), max(now() - state_change) AS longest
FROM pg_stat_activity
WHERE backend_type = 'client backend'
GROUP BY 1, 2
ORDER BY 3 DESC;
```

| 看到 | 代表 |
|---|---|
| 大部分是 `idle` | 連線開太多，或某個程式的池太大 |
| 很多 `active` | 查詢太慢或真的很忙 |
| 很多 `idle in transaction` | 開了交易沒結束，或交易裡在等別的事 |

**再看程式**，把這三個數字放進[監控](/devops/monitoring)：

```ts
pool.totalCount     // 目前開了幾條
pool.idleCount      // 幾條閒著
pool.waitingCount   // 幾個請求在排隊，長時間大於 0 就要處理
```

## 參考資料

- 本篇的數字用 PostgreSQL 16、pgbench、PgBouncer 1.22、Node `pg` 8 在 2 核心的機器上測量；Npgsql 的預設值沒有實際執行，以它的文件為準
- [PostgreSQL 交易與鎖](/database/postgresql-transactions-locks)
- [PostgreSQL 索引與 EXPLAIN](/database/postgresql-index-explain)
- [不中斷部署](/devops/zero-downtime-deploy)

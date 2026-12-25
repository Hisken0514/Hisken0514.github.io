---
title: PostgreSQL 交易與鎖：同時修改同一筆資料會怎樣
order: 6
date: 2026-12-25
tags: [postgresql, transaction, isolation, lock, deadlock, for-update, concurrency]
summary: 交易保證「全部成功或全部不算」，但不會自動處理兩個人同時修改的問題。能用一句 UPDATE 算完就不要先讀再寫；一定要先讀就用 FOR UPDATE 鎖住；要鎖好幾筆時，所有程式都照同樣的順序鎖，才不會死結。
decideTitle: 決策速查：這種情況怎麼寫？
decide:
  - { q: "扣庫存、加點數", a: "UPDATE … SET stock = stock - 1 WHERE stock >= 1" }
  - { q: "要先讀出來判斷，再決定怎麼改", a: "SELECT … FOR UPDATE" }
  - { q: "使用者打開表單編輯很久才存檔", a: "樂觀鎖：version 欄位" }
  - { q: "好幾個 worker 搶工作", a: "FOR UPDATE SKIP LOCKED" }
  - { q: "報表要看到同一時間點的資料", a: "REPEATABLE READ" }
  - { q: "遇到 40001 / 40P01 錯誤", a: "整個交易重跑" }
---

# PostgreSQL 交易與鎖：同時修改同一筆資料會怎樣

下面的情境都是開兩條連線（A、B）實際操作的結果，PostgreSQL 16。

## 一、交易：全部成功，或全部不算

轉帳要改兩筆資料，只成功一半就是憑空多出或少掉錢。包在交易裡，中間任何一步失敗都會整個還原：

```sql
CREATE TABLE accounts (
  id      int PRIMARY KEY,
  name    text,
  balance int NOT NULL CHECK (balance >= 0)   -- 餘額不能是負的
);
INSERT INTO accounts VALUES (1, '小明', 1000), (2, '小華', 1000);

BEGIN;
UPDATE accounts SET balance = balance + 5000 WHERE id = 2;   -- 成功
UPDATE accounts SET balance = balance - 5000 WHERE id = 1;   -- ❌ 違反 CHECK
COMMIT;
-- 結果：兩個人都還是 1000
```

::: warning 交易裡只要有一句失敗，後面全部不算
錯誤之後再下任何指令，都會得到：

```
ERROR:  current transaction is aborted, commands ignored until end of transaction block
```

這時候就算執行 `COMMIT`，PostgreSQL 做的其實是 `ROLLBACK`，**而且不會報錯**。
看到這個訊息，要往前找**第一個**錯誤，那才是真正的原因。
:::

沒有寫 `BEGIN` 時，每一句 SQL 自己就是一個交易。

## 二、兩個人同時改，數字就錯了

交易**不會**自動防止這種情況。小明有 1000 元，同時扣 100 和扣 200，正確結果應該是 700：

| 步驟 | A | B |
|---|---|---|
| 1 | `SELECT balance` → 1000 | |
| 2 | | `SELECT balance` → 1000 |
| 3 | 程式算出 900，`UPDATE … SET balance = 900` | |
| 4 | `COMMIT` | |
| 5 | | 程式算出 800，`UPDATE … SET balance = 800` |
| 6 | | `COMMIT` → 最後是 **800**，A 的扣款不見了 |

問題出在「讀出來、在程式裡算、再寫回去」，中間的空檔被別人改掉了。有三種解法：

### 解法 1：在 SQL 裡算（優先用這個）

```sql
UPDATE accounts
SET balance = balance - 200
WHERE id = 1 AND balance >= 200;
```

B 會先等 A 結束，再用**最新的餘額**重新計算，結果是正確的 700。
程式檢查「影響了幾筆」：1 筆代表成功，0 筆代表餘額不足。

### 解法 2：先鎖住再讀（悲觀鎖）

判斷邏輯太複雜、沒辦法寫成一句 SQL 時：

```sql
BEGIN;
SELECT balance FROM accounts WHERE id = 1 FOR UPDATE;   -- 鎖住這一筆
-- …程式判斷…
UPDATE accounts SET balance = 800 WHERE id = 1;
COMMIT;                                                  -- 結束才放開
```

別人也用 `FOR UPDATE` 讀同一筆時會排隊等。**一般的 `SELECT` 不會被擋**，讀到的是修改前的值。

### 解法 3：存檔時檢查版本（樂觀鎖）

使用者打開編輯畫面 10 分鐘才按儲存，不可能鎖 10 分鐘。改成存檔時確認「我讀到的版本還是最新的」：

```sql
UPDATE articles
SET title = '新標題', version = version + 1
WHERE id = 1 AND version = 3;   -- 我打開時是第 3 版
```

影響 0 筆，代表有人先改過了，提示使用者重新載入。

| | SQL 裡算 | `FOR UPDATE` | 樂觀鎖 |
|---|---|---|---|
| 適合 | 加減、狀態轉換 | 判斷邏輯複雜，但很快就結束 | 中間要等人操作 |
| 衝突時 | 自動排隊 | 自動排隊 | 後存的人失敗，由程式處理 |
| 風險 | 幾乎沒有 | 忘了提交會卡住別人 | 要記得檢查影響筆數 |

## 三、隔離等級：交易中途看不看得到別人的修改

| 等級 | 行為 | 用在哪 |
|---|---|---|
| `READ COMMITTED`（**預設**） | 每一句 SQL 都看到當下最新、已提交的資料 | 大部分情況 |
| `REPEATABLE READ` | 整個交易都看到同一份快照 | 報表、匯出 |
| `SERIALIZABLE` | 保證結果和「一個一個排隊執行」一樣 | 規則牽涉好幾筆資料、又不想自己加鎖 |

```sql
BEGIN;                                        -- READ COMMITTED
SELECT balance FROM accounts WHERE id = 1;    -- 1000
-- （這時 B 把它改成 500 並提交）
SELECT balance FROM accounts WHERE id = 1;    -- 500，同一個交易裡讀到不同的值
COMMIT;

BEGIN ISOLATION LEVEL REPEATABLE READ;
SELECT balance FROM accounts WHERE id = 1;    -- 1000
-- （B 改成 500 並提交）
SELECT balance FROM accounts WHERE id = 1;    -- 還是 1000
UPDATE accounts SET balance = balance - 100 WHERE id = 1;
-- ❌ ERROR: could not serialize access due to concurrent update
ROLLBACK;
```

後兩個等級不會幫你排隊，而是在發現衝突時**直接報錯**，程式要負責重跑整個交易。

## 四、死結：互相等對方

| 步驟 | A（小明轉給小華） | B（小華轉給小明） |
|---|---|---|
| 1 | 鎖住 `id = 1` | |
| 2 | | 鎖住 `id = 2` |
| 3 | 要改 `id = 2`，等 B | |
| 4 | | 要改 `id = 1`，等 A |

兩邊永遠等不到。PostgreSQL 等 1 秒（`deadlock_timeout`）後會檢查，挑一個交易取消：

```
ERROR:  deadlock detected
```

解法是**所有程式都照同樣的順序加鎖**。先依 `id` 排序，一次把會用到的都鎖住：

```sql
SELECT 1 FROM accounts WHERE id IN (1, 2) ORDER BY id FOR UPDATE;
```

實際測試，兩個方向的轉帳同時執行：

| 寫法 | 結果 |
|---|---|
| 不排序，8 筆同時執行，失敗就重跑、最多 3 次 | 每次死結都要等 1 秒，**還是有 1 筆最後失敗** |
| 先依 `id` 排序加鎖，200 筆同時執行 | 沒有任何死結，總共不到 1 秒 |

> 重跑是最後一道防線，不是解法。排好加鎖順序才是。

## 五、程式怎麼寫

```ts
import pg from 'pg'

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })

// 40001 = 序列化衝突、40P01 = 死結：整個交易重跑
const RETRYABLE = new Set(['40001', '40P01'])

async function withTx<T>(
  fn: (tx: pg.PoolClient) => Promise<T>,
  maxRetry = 3,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const tx = await pool.connect()   // 整個交易要用同一條連線
    try {
      await tx.query('BEGIN')
      const result = await fn(tx)
      await tx.query('COMMIT')
      return result
    } catch (e) {
      await tx.query('ROLLBACK')
      const code = (e as { code?: string }).code ?? ''
      if (!RETRYABLE.has(code) || attempt >= maxRetry) throw e
    } finally {
      tx.release()                    // 一定要還給連線池
    }
  }
}

function transfer(from: number, to: number, amount: number) {
  return withTx(async (tx) => {
    await tx.query(
      'SELECT 1 FROM accounts WHERE id = ANY($1) ORDER BY id FOR UPDATE',
      [[from, to]],
    )
    const r = await tx.query(
      `UPDATE accounts SET balance = balance - $1
       WHERE id = $2 AND balance >= $1`,
      [amount, from],
    )
    if (r.rowCount === 0) throw new Error('餘額不足')
    await tx.query(
      'UPDATE accounts SET balance = balance + $1 WHERE id = $2',
      [amount, to],
    )
  })
}
```

::: danger 交易裡不要用 pool.query
`pool.query('BEGIN')`、`pool.query('UPDATE …')` 每次可能拿到**不同的連線**，看起來有交易，其實沒有。
要先 `pool.connect()` 拿到一條連線，整個交易都用它。
:::

::: warning 交易裡不要呼叫外部服務
等待寄信、打第三方 API 的時候，鎖一直握在手上，別人全部排隊。
而且資料庫能還原，**寄出去的信不能**。先提交，再做這些事。
:::

## 六、用資料庫當工作佇列

好幾個 worker 同時抓工作，用 `SKIP LOCKED` 跳過別人已經鎖住的，不用排隊、也不會拿到同一筆：

```sql
BEGIN;
SELECT id, payload FROM jobs
WHERE status = 'pending'
ORDER BY id
LIMIT 1
FOR UPDATE SKIP LOCKED;
-- …執行工作…
UPDATE jobs SET status = 'done' WHERE id = 42;
COMMIT;   -- worker 中途掛掉，鎖會自動放開，別的 worker 可以接手
```

工作量不大時很好用，不必為了佇列多架一套服務。量大或需要延遲、重試，再考慮 BullMQ 這類專門的佇列，見[背景工作與佇列](/database/job-queue)。

## 七、整張表被卡住：ALTER TABLE

很多 `ALTER TABLE` 以及 `TRUNCATE` 需要最強的鎖（`ACCESS EXCLUSIVE`），連一般的 `SELECT` 都會擋。更麻煩的是**它在排隊時，後面的人也要跟著排**：

| 連線 | 狀態 |
|---|---|
| A | `BEGIN; SELECT …;` 之後忘了提交 |
| B | `ALTER TABLE accounts ADD note text;` 在等 A |
| C | 一般的 `SELECT`，排在 B 後面，**一起卡住** |

一個忘記提交的查詢，加上一個 migration，整個網站就停住了。

```sql
-- migration 前先設定：等不到鎖就放棄，之後再試，不要拖累別人
SET lock_timeout = '3s';
ALTER TABLE accounts ADD note text;

-- 自動中斷「開了交易卻放著不管」的連線
ALTER DATABASE app SET idle_in_transaction_session_timeout = '60s';
```

### 找出誰擋住誰

```sql
SELECT pid, state, wait_event_type,
       pg_blocking_pids(pid) AS blocked_by,
       now() - xact_start    AS tx_age,
       left(query, 60)       AS query
FROM pg_stat_activity
WHERE datname = current_database()
ORDER BY xact_start;

SELECT pg_cancel_backend(12345);      -- 先取消它正在執行的查詢
SELECT pg_terminate_backend(12345);   -- 不行再切斷連線
```

`state` 是 `idle in transaction` 而且 `tx_age` 很久的，通常就是兇手。

哪些 `ALTER TABLE` 是瞬間完成、哪些會重寫整張表，大表要怎麼拆步驟改，見[不停機改資料表](/database/online-schema-change)。

## 八、檢查清單

- [ ] 有「先讀、再算、再寫」嗎？能不能改成一句 `UPDATE`？
- [ ] `UPDATE` 之後有檢查影響幾筆嗎？
- [ ] 要鎖好幾筆時，順序固定嗎？
- [ ] 交易裡有沒有等待外部服務？
- [ ] 每條路徑都會 `COMMIT` 或 `ROLLBACK`，並把連線還回去嗎？
- [ ] 正式環境跑 migration 前有設 `lock_timeout` 嗎？

## 參考資料

- [PostgreSQL：Transaction Isolation](https://www.postgresql.org/docs/current/transaction-iso.html)
- [PostgreSQL：Explicit Locking](https://www.postgresql.org/docs/current/explicit-locking.html)
- [PostgreSQL 索引與 EXPLAIN：查詢為什麼慢](/database/postgresql-index-explain)（在正式環境建索引用 `CONCURRENTLY`）

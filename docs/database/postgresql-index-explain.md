---
title: PostgreSQL 索引與 EXPLAIN：查詢為什麼慢
order: 5
date: 2026-12-25
tags: [postgresql, index, explain, performance, btree, gin, slow-query]
summary: 查詢慢就先用 EXPLAIN ANALYZE 看它實際怎麼找資料，再決定要不要建索引。複合索引把「等於」的欄位放前面、排序或範圍的放後面；在欄位外面包函式、轉型、LIKE '%x%' 都會讓一般索引失效。
decideTitle: 決策速查：這種查詢建哪種索引？
decide:
  - { q: "WHERE user_id = ?", a: "一般索引（B-tree）" }
  - { q: "WHERE user_id = ? ORDER BY created_at DESC", a: "複合索引 (user_id, created_at DESC)" }
  - { q: "WHERE lower(email) = ?", a: "函式索引 (lower(email))" }
  - { q: "只查少數狀態，例如未處理", a: "部分索引，加 WHERE 條件" }
  - { q: "LIKE '%關鍵字%'", a: "pg_trgm + GIN" }
  - { q: "jsonb 的 @>、陣列包含", a: "GIN" }
  - { q: "在正式環境建索引", a: "CREATE INDEX CONCURRENTLY" }
---

# PostgreSQL 索引與 EXPLAIN：查詢為什麼慢

下面的執行計畫都是在 PostgreSQL 16、一張 100 萬筆的 `events` 表（121 MB）上實際跑出來的。數字會因機器而異，重點是「差幾個數量級」。

## 一、索引在做什麼

沒有索引，資料庫只能把整張表從頭讀到尾；有索引，就像翻書後面的索引頁，直接跳到那幾頁。

```mermaid
%%{init: {"htmlLabels": false, "flowchart": {"wrappingWidth": 400}}}%%
flowchart LR
  Q["WHERE user_id = 12345"] --> S["沒有索引：讀完 100 萬筆，留下 19 筆"]
  Q --> I["有索引：先查索引，只讀那 19 筆"]
```

代價是**寫入變慢、多占空間**，因為每次新增、修改都要一起更新索引：

| | 沒有任何索引 | 同一張表、10 個索引 |
|---|---|---|
| 新增 20 萬筆 | 0.12 秒 | 3.4 秒 |

> 索引不是越多越好。先找到慢的查詢，再為它建索引。

## 二、用 EXPLAIN ANALYZE 看它怎麼找資料

```sql
EXPLAIN (ANALYZE, BUFFERS)
SELECT * FROM events WHERE user_id = 12345;
```

**建索引前**（節錄）：

```
Gather  (cost=1000.00..21699.43 rows=21 width=94) (actual time=8.496..40.713 rows=19 loops=1)
  Workers Planned: 2
  ->  Parallel Seq Scan on events  (actual time=3.951..32.008 rows=6 loops=3)
        Filter: (user_id = 12345)
        Rows Removed by Filter: 333327
        Buffers: shared hit=13961 read=1528
Execution Time: 40.738 ms
```

**建索引後**：

```
Bitmap Heap Scan on events  (cost=4.59..86.53 rows=21 width=94) (actual time=0.030..0.062 rows=19 loops=1)
  Recheck Cond: (user_id = 12345)
  Buffers: shared hit=18 read=4
  ->  Bitmap Index Scan on events_user_id_idx  (actual time=0.020..0.020 rows=19 loops=1)
        Index Cond: (user_id = 12345)
Execution Time: 0.083 ms
```

從 40 ms 變成 0.08 ms，讀的區塊從 15489 個變成 22 個。

### 怎麼讀

從**縮排最深**的那一行往外看，每個 `->` 是一個步驟，裡層做完交給外層。

| 看什麼 | 意思 | 什麼時候有問題 |
|---|---|---|
| `Seq Scan` | 整張表讀一遍 | 大表只取幾筆時 |
| `Rows Removed by Filter` | 讀了又丟掉的列數 | 數字很大：做了一堆白工 |
| `rows=21`（估計）和 `actual … rows=19`（實際） | 規劃器猜得準不準 | 差 10 倍以上，先跑 `ANALYZE` |
| `loops=3` | 這個步驟執行幾次 | 時間和列數是**每次的平均**，要乘上 `loops` |
| `Buffers: shared hit / read` | 讀了幾個 8 KB 的區塊（`read` 是不在快取裡的） | 比毫秒穩定，適合比較前後差異 |
| `cost=…` | 規劃器估的成本，**不是毫秒** | 只能拿來和同一份計畫裡的其他步驟比 |

### 常見的步驟名稱

| 步驟 | 白話 |
|---|---|
| `Seq Scan` | 整張表掃過去 |
| `Index Scan` | 查索引，再回表格拿資料 |
| `Bitmap Index Scan` + `Bitmap Heap Scan` | 先從索引收集位置，排好順序再一次去拿，適合中等數量 |
| `Index Only Scan` | 要的欄位索引裡都有，不用回表格（最快） |
| `Sort` | 排序，資料多又沒索引時很花時間 |
| `Nested Loop` / `Hash Join` / `Merge Join` | 三種 JOIN 的做法，由規劃器決定 |

::: warning EXPLAIN ANALYZE 會真的執行
`EXPLAIN` 只估算，`EXPLAIN ANALYZE` 會**真的跑一次**。要看 `UPDATE`、`DELETE` 的計畫，包在交易裡再還原：

```sql
BEGIN;
EXPLAIN ANALYZE DELETE FROM events WHERE id = 1;
ROLLBACK;
```
:::

PostgreSQL 18 開始，`EXPLAIN ANALYZE` 預設就會顯示 `Buffers`，不用另外寫。

## 三、索引的種類和寫法

```sql
CREATE INDEX ON events (user_id);                          -- 一般（B-tree）
CREATE INDEX ON events (user_id, created_at DESC);         -- 複合
CREATE UNIQUE INDEX ON users (email);                      -- 唯一
CREATE INDEX ON events (lower(email));                     -- 函式
CREATE INDEX ON events (created_at) WHERE kind = 'error';  -- 部分
CREATE INDEX ON events (user_id) INCLUDE (kind);           -- 多帶一個欄位，湊成 Index Only Scan
CREATE INDEX ON events USING gin (payload jsonb_path_ops); -- jsonb 的 @>
```

主鍵和 `UNIQUE` 會**自動**建索引。

::: danger 外鍵不會自動建索引
`user_id int REFERENCES users (id)` 只檢查資料對不對，**不會**幫 `user_id` 建索引。
外鍵幾乎一定會拿來 JOIN；刪除 `users` 時也要反查有沒有人在用，沒有索引就是整張表掃一次。外鍵欄位請自己建索引。
:::

### 部分索引：只索引你會查的那些

`events` 有 100 萬筆，其中約 10% 是 `error`，而後台只查錯誤：

| 索引 | 大小 |
|---|---|
| 整張表的 `(created_at)` | 21 MB |
| `(created_at) WHERE kind = 'error'` | 2.2 MB |

查詢的條件要包含 `kind = 'error'`，才用得到這個索引。

## 四、複合索引：欄位順序很重要

複合索引像電話簿：先依姓排，同姓的再依名排。知道姓就能很快找到，只知道名就沒有用。

```sql
CREATE INDEX ON events (user_id, created_at DESC);
```

| 查詢條件 | 用得到嗎 |
|---|---|
| `user_id = 1` | ✅ |
| `user_id = 1 AND created_at > …` | ✅ |
| `user_id = 1 ORDER BY created_at DESC LIMIT 5` | ✅ 而且**不用排序**，讀 5 筆就停 |
| 只有 `created_at > …` | ❌ 跳過了第一個欄位 |

原則：**「等於」的欄位放前面，排序或範圍的放後面。**

有了 `(user_id, created_at)`，就不用再單獨建 `(user_id)`，前面的欄位已經涵蓋到了。

::: info PostgreSQL 18 的 skip scan
18 開始，就算沒有給第一個欄位的條件，B-tree 也有機會跳著查（skip scan）。
第一個欄位的種類越少越有效；像 `user_id` 這種有好幾萬種值的欄位，還是要照上面的原則設計。
:::

## 五、有索引卻沒用到

| 原因 | 例子 | 解法 |
|---|---|---|
| 欄位外面包了函式 | `lower(email) = 'a@example.com'` | 建函式索引 `(lower(email))` |
| 欄位被轉型 | `user_id::text = '12345'` | 轉另一邊的值，不要轉欄位 |
| 用日期函式比對 | `created_at::date = '2026-06-01'` | 改成範圍（見下方） |
| 開頭是萬用字元 | `email LIKE '%r99977%'` | `pg_trgm` 的 GIN 索引 |
| `LIKE '開頭%'` 也沒用到 | 資料庫的定序不是 `C` | 索引加 `text_pattern_ops` |
| 要拿的列太多 | `user_id > 100`（幾乎全部） | 正常，整張表讀反而快 |
| 表很小 | 幾百筆 | 正常 |
| 統計資料過期 | 剛匯入大量資料 | `ANALYZE events;` |

```sql
-- ❌ 每一列都要先算一次日期，用不到 (created_at) 的索引
WHERE (created_at AT TIME ZONE 'Asia/Taipei')::date = '2026-06-01'

-- ✅ 欄位保持原樣，用「大於等於開始、小於隔天」
WHERE created_at >= '2026-06-01 00:00+08'
  AND created_at <  '2026-06-02 00:00+08'
```

```sql
-- 關鍵字搜尋：把字串切成三個字一組來索引
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX ON events USING gin (email gin_trgm_ops);
```

關鍵字少於三個字時用不到這個索引，中文的詞大多是兩個字，做法見[中文搜尋](/database/chinese-search)。

> 建完函式索引要跑一次 `ANALYZE`，規劃器才有「`lower(email)` 的分布」可以參考。實測同一句查詢，跑之前估 5000 筆，跑之後估 1 筆。

## 六、在正式環境建索引

一般的 `CREATE INDEX` 執行期間，這張表**不能寫入**。正式環境加上 `CONCURRENTLY`，比較慢，但不會擋住寫入：

```sql
CREATE INDEX CONCURRENTLY events_user_created_idx
  ON events (user_id, created_at DESC);
```

兩個限制：

1. **不能放在交易裡**，會得到 `CREATE INDEX CONCURRENTLY cannot run inside a transaction block`。migration 工具通常預設用交易包起來，要對這一步關掉
2. **中途失敗會留下一個壞掉的索引**：查詢不會用它，但每次寫入照樣要更新

```sql
-- 找出壞掉的索引，刪掉再重建
SELECT indexrelid::regclass FROM pg_index WHERE NOT indisvalid;
DROP INDEX CONCURRENTLY events_kind_uq;
```

在 `\d events` 裡，這種索引後面會標示 `INVALID`。

## 七、找出慢查詢和沒用的索引

### 慢查詢：pg_stat_statements

內建的擴充，會把「長得一樣、只有參數不同」的查詢合併統計。要在啟動時載入：

```yaml
services:
  db:
    image: postgres:18
    command:
      - postgres
      - -c
      - shared_preload_libraries=pg_stat_statements
      - -c
      - log_min_duration_statement=500ms   # 超過 500 ms 的查詢寫進 log
```

```sql
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;

SELECT calls,
       round(mean_exec_time::numeric, 1)  AS avg_ms,
       round(total_exec_time::numeric, 1) AS total_ms,
       left(query, 80) AS query
FROM pg_stat_statements
ORDER BY total_exec_time DESC
LIMIT 10;
```

先看 `total_ms`：每次 5 ms 但一天跑幾十萬次的查詢，比一天跑一次、花 3 秒的更值得處理。

### 沒人用的索引

```sql
SELECT indexrelname, idx_scan,
       pg_size_pretty(pg_relation_size(indexrelid)) AS size
FROM pg_stat_user_indexes
WHERE idx_scan = 0
ORDER BY pg_relation_size(indexrelid) DESC;
```

刪之前先確認：統計從什麼時候開始累積、是不是只有月底報表才用到、是不是 `UNIQUE` 或主鍵（它們負責保證不重複，不能刪）。

::: tip 順序：量 → 改 → 再量
1. 從 `pg_stat_statements` 或 log 找到最花時間的查詢
2. `EXPLAIN (ANALYZE, BUFFERS)` 看卡在哪一步
3. 改查詢或建索引
4. 再跑一次同樣的 `EXPLAIN`，確認真的有用；沒用就刪掉索引

開發機只有幾百筆資料時，永遠會是 `Seq Scan`，看不出問題，要用接近正式環境的資料量測。
:::

## 參考資料

- [PostgreSQL：Using EXPLAIN](https://www.postgresql.org/docs/current/using-explain.html)
- [PostgreSQL 18 發布說明](https://www.postgresql.org/about/news/postgresql-18-released-3142/)（skip scan、`EXPLAIN ANALYZE` 預設顯示 `Buffers`）
- [SQL 基礎：JOIN、GROUP BY、子查詢、window function](/database/sql-basics)
- [PostgreSQL 資料型別怎麼選](/database/postgresql-data-types)

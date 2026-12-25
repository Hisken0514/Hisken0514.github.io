---
title: 不停機改資料表：哪些 ALTER 會卡住、怎麼拆開做
date: 2026-12-25
order: 8
tags: [postgresql, migration, alter-table, schema, zero-downtime, lock-timeout, backfill, expand-contract, ef-core]
summary: 加欄位、改名、刪欄位都是一瞬間的事；改型別、直接加 NOT NULL 或外鍵會掃過甚至重寫整張表，期間網站會卡住。大表的改法是拆成幾步：先加新的、分批補資料、程式切過去，最後才刪舊的。
decideTitle: 決策速查：這個修改能直接做嗎？
decide:
  - { q: "加一個欄位（可 NULL 或固定預設值）", a: "可以，資料再多都是瞬間完成" }
  - { q: "int 改成 bigint、縮短 varchar", a: "不要直接改，加新欄位再切換" }
  - { q: "加 NOT NULL、CHECK、外鍵", a: "先 NOT VALID，再 VALIDATE" }
  - { q: "改欄位名稱、刪欄位", a: "SQL 很快，但舊版程式會壞，要分兩次上線" }
  - { q: "補幾百萬筆舊資料", a: "分批 UPDATE，每批 COMMIT" }
---

# 不停機改資料表：哪些 ALTER 會卡住、怎麼拆開做

開發環境的表只有幾百筆，任何 migration 都是一瞬間。上了正式環境、表裡有幾百萬筆，同一行 `ALTER TABLE` 可能讓網站停好幾秒到幾十分鐘。這篇用 PostgreSQL 16 實際量。

## 一、哪些快、哪些慢

拿一張 **300 萬筆**（172 MB）的表量出來的結果：

| 修改 | 時間 | PostgreSQL 做了什麼 |
|---|---|---|
| 加欄位，可以是 NULL | 0.6 ms | 只改定義 |
| 加欄位，`DEFAULT 'x'` 或 `now()` | 0.8 ms | 只改定義 |
| 加欄位，`DEFAULT gen_random_uuid()` | **5,435 ms** | 每一列的值不同，**重寫整張表** |
| 刪欄位、改欄位名稱 | 0.7 ms | 只改定義 |
| `varchar(20)` → `varchar(50)` 或 `text` | 0.8 ms | 放寬，只改定義 |
| `text` → `varchar(20)` | **2,926 ms** | **重寫整張表** |
| `int` → `bigint` | **2,830 ms** | **重寫整張表** |
| `SET NOT NULL` | 331 ms | 掃過整張表檢查 |
| 加 `CHECK` | 322 ms | 掃過整張表檢查 |
| 加外鍵 | 600 ms | 每一列都去對另一張表 |
| `CREATE INDEX` | 1,041 ms | 期間不能寫入 |

時間會跟著資料量長，1 億筆就是幾分鐘以上。執行期間拿的都是最強的鎖（外鍵和建索引只擋寫入），連 `SELECT` 都要等。

> 重點：先分清楚是「只改定義」「掃過整張表」還是「重寫整張表」。後兩種在大表上都不能直接下。

不確定的時候，在測試環境用一樣大小的資料跑一次，看檔案有沒有換掉：

```sql
SELECT pg_relation_filenode('orders');   -- 執行前後不同，就是重寫了整張表
```

## 二、很快的修改也可能卡住：先設 lock_timeout

`ALTER TABLE` 只要 0.6 ms，但它得先**等前面的查詢結束**才拿得到鎖；它在排隊時，後面所有查詢都會跟著排（原理見 [PostgreSQL 交易與鎖](/database/postgresql-transactions-locks)）。

所以 migration 一律設等待上限，拿不到就放棄、等一下再試：

```bash
for i in $(seq 1 10); do
  if PGOPTIONS='-c lock_timeout=1s' psql -v ON_ERROR_STOP=1 -1 -f migration.sql; then
    echo "第 $i 次成功"; exit 0
  fi
  sleep 1
done
echo "一直拿不到鎖，先找出是誰占著"; exit 1
```

有人占著鎖時，跑起來像這樣：

```
psql:migration.sql:1: ERROR:  canceling statement due to lock timeout
ALTER TABLE
第 2 次成功
```

`-1` 是把整個檔案放進同一個交易，失敗就全部不算，重跑才安全。

## 三、NOT NULL、CHECK、外鍵：分兩步

「檢查舊資料」很慢，「從現在開始檢查新資料」是瞬間的。用 `NOT VALID` 把兩件事拆開：

```sql
-- 1. 只檢查之後新增、修改的資料（0.9 ms）
ALTER TABLE orders ADD CONSTRAINT orders_total_nn
  CHECK (total IS NOT NULL) NOT VALID;

-- 2. 檢查舊資料。會花時間，但期間可以正常讀寫
ALTER TABLE orders VALIDATE CONSTRAINT orders_total_nn;

-- 3. 已經證明沒有 NULL，這一步不用再掃（331 ms → 1.5 ms）
ALTER TABLE orders ALTER COLUMN total SET NOT NULL;
ALTER TABLE orders DROP CONSTRAINT orders_total_nn;
```

外鍵也一樣：

```sql
ALTER TABLE orders ADD CONSTRAINT orders_customer_fk
  FOREIGN KEY (customer_id) REFERENCES customers(id) NOT VALID;
ALTER TABLE orders VALIDATE CONSTRAINT orders_customer_fk;
```

| | 直接加 | `NOT VALID` + `VALIDATE` |
|---|---|---|
| 檢查舊資料時，別人能不能寫入 | ❌ | ✅ |
| 舊資料有問題時 | 整個失敗 | 新資料已經受到保護，慢慢修舊的 |

兩步要**分成兩個交易**，寫在同一個 migration 裡、又被包成一個交易的話，鎖會一直拿到最後，等於白拆。索引則是用 `CREATE INDEX CONCURRENTLY`，見[索引與 EXPLAIN](/database/postgresql-index-explain)。

## 四、改名、改型別、拆欄位：先擴充，再收縮

更新程式的時候，**新舊兩版會同時在跑**一小段時間（滾動更新、或舊的分頁還開著）。資料表直接改名，舊版立刻壞掉；就算停機更新，出問題時也退不回去。

做法叫 expand / contract：先讓新舊欄位並存，全部切過去之後才刪舊的。以「`status` 改名成 `state`」為例：

| 步驟 | 資料庫 | 程式 | 這時退回上一版 |
|---|---|---|---|
| 1. 擴充 | 加 `state`（可 NULL） | 不變 | ✅ |
| 2. 雙寫 | | 兩個欄位都寫，還是讀 `status` | ✅ |
| 3. 補資料 | 分批把 `status` 抄到 `state` | | ✅ |
| 4. 切換 | | 改成讀 `state`，**繼續雙寫** | ✅ |
| 5. 停止雙寫 | | 只用 `state` | ⚠️ 只能退到第 4 步 |
| 6. 收縮 | 刪掉 `status` | | ❌ |

- 每一步**各自上線、確認沒問題**才做下一步。第 6 步可以隔幾天再做，留著舊欄位不花什麼成本
- `int` 改 `bigint`、一個欄位拆成兩個，步驟完全一樣
- 刪欄位也要先讓程式不再使用它：ORM 會把每個欄位都寫進 `SELECT`，欄位先不見，舊版所有查詢都會出錯

::: tip 先問真的需要改名嗎
如果只是程式裡的名稱不好看，在 ORM 設定對應就好，資料庫不用動。例如 EF Core 的 `.HasColumnName("status")`。
:::

## 五、補舊資料要分批

同一張 300 萬筆的表，把 `status` 抄到 `state`：

| | 一次 `UPDATE` 全部 | 每批 1 萬筆 |
|---|---|---|
| 總時間 | 8.0 秒 | 11.9 秒 |
| 別人要改其中一筆，等多久 | **7.0 秒** | 不到 0.05 秒 |
| 中途失敗 | 全部重來 | 從沒補到的地方繼續 |

一次更新全部比較快，但**每一筆都被鎖住，直到整個做完**。

```sql
DO $$
DECLARE
  step   constant int := 10000;
  cur    int := 0;
  max_id int;
BEGIN
  SELECT max(id) INTO max_id FROM orders;
  WHILE cur < max_id LOOP
    UPDATE orders SET state = status
    WHERE id > cur AND id <= cur + step AND state IS NULL;
    COMMIT;                         -- 每批都放開鎖
    cur := cur + step;
    PERFORM pg_sleep(0.01);         -- 讓資料庫喘口氣
  END LOOP;
END $$;
```

- 用**主鍵範圍**切，不要用 `LIMIT … OFFSET`，越後面會越慢
- `AND state IS NULL` 讓它可以重複執行：中斷了再跑一次就好，也不會蓋掉程式剛寫進去的新值
- 不能包在 `BEGIN … COMMIT` 裡執行，裡面的 `COMMIT` 會出錯

::: warning 表會暫時變成兩倍大
PostgreSQL 的 `UPDATE` 是寫一筆新的、把舊的標記成作廢。這次測試從 185 MB 變成 382 MB，分不分批都一樣。硬碟空間先確認夠用；作廢的空間之後會被重複使用，不會自己還給作業系統。
:::

## 六、用 migration 工具時要注意的事

EF Core 這類工具只負責產生 SQL，**不會幫你判斷哪一行危險**。上線前先把 SQL 印出來看：

```bash
dotnet ef migrations script --idempotent -o migration.sql
```

其他工具也都有「只產生、不執行」的選項，先找到它再開始用。

| 常見的坑 | 怎麼處理 |
|---|---|
| 在程式裡改屬性名稱，EF Core 可能產生「刪欄位＋加欄位」，**資料直接消失** | 看到 `DropColumn` 就停下來，改成 `RenameColumn`，或用上面的步驟 |
| migration 預設包在交易裡，`CONCURRENTLY` 會失敗 | EF Core：`migrationBuilder.Sql("…", suppressTransaction: true)`，單獨放一個 migration |
| 程式啟動時自動執行 migration，開三台就三台一起跑，失敗時程式也起不來 | 改成部署流程裡**單獨的一步**，跑成功才更新程式 |
| 沒有設 `lock_timeout` | 連線字串加上 `Options=-c lock_timeout=3s`（Npgsql） |

在全新資料庫上失敗的另一種情況，見 [EF Core 改主鍵型別](/pitfalls/efcore-alter-primary-key)。

## 七、上線前的檢查清單

- [ ] 看過實際的 SQL 了嗎？有沒有 `DROP`、改型別、直接加限制？
- [ ] 這張表有幾筆？在一樣大小的資料上跑過、記下時間了嗎？
- [ ] 有設 `lock_timeout` 嗎？
- [ ] 舊版程式遇到新的資料表，還能正常運作嗎？
- [ ] 這一步做完，還退得回去嗎？
- [ ] [備份](/database/postgresql-backup-restore)是新的，而且試著還原過嗎？

## 參考資料

- 本篇的時間都是在 PostgreSQL 16.16 上量的，會因機器而不同，看相對差距就好
- [PostgreSQL 交易與鎖](/database/postgresql-transactions-locks)
- [PostgreSQL 索引與 EXPLAIN](/database/postgresql-index-explain)
- [EF Core 改主鍵型別，migration 在全新資料庫上失敗](/pitfalls/efcore-alter-primary-key)
- [Docker Compose 部署流程](/devops/docker-compose-deploy)

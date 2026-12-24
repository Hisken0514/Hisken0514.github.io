---
title: PostgreSQL 資料型別怎麼選
order: 4
date: 2026-12-25
tags: [postgresql, data-type, numeric, timestamptz, jsonb, uuid, identity, enum]
summary: 大部分欄位只會用到幾種型別：ID 用 bigint 或 uuid、金額用 numeric、文字用 text、時間用 timestamptz、是非用 boolean、結構不固定的才用 jsonb。最常出事的是用 float 存金額，以及用 timestamp 存「時間點」。
decideTitle: 決策速查：這個欄位用哪個型別？
decide:
  - { q: "主鍵", a: "bigint GENERATED ALWAYS AS IDENTITY，或 uuid" }
  - { q: "金額、需要精準的小數", a: "numeric(12,2)" }
  - { q: "測量值、座標、分數", a: "double precision" }
  - { q: "文字（不管長短）", a: "text，要限制長度再加 CHECK" }
  - { q: "某件事發生的時間點", a: "timestamptz" }
  - { q: "生日、到期日（只有日期）", a: "date" }
  - { q: "固定幾種狀態", a: "text + CHECK，或 enum" }
  - { q: "每筆欄位都不一樣的附加資料", a: "jsonb" }
---

# PostgreSQL 資料型別怎麼選

範例在 PostgreSQL 16 實際跑過，新版本才有的功能會特別標註。

## 一、數字

| 型別 | 大小 | 範圍 / 特性 | 適合 |
|---|---|---|---|
| `integer` | 4 bytes | 約 ±21 億 | 數量、年齡 |
| `bigint` | 8 bytes | 約 ±922 京 | **主鍵**、流量、毫秒時間戳 |
| `numeric(p,s)` | 不固定 | 完全精準，計算較慢 | **金額**、稅率 |
| `double precision`（`float8`） | 8 bytes | 有誤差，計算快 | 測量值、座標、機率 |

```sql
SELECT 0.1::float8  + 0.2::float8;    -- 0.30000000000000004
SELECT 0.1::numeric + 0.2::numeric;   -- 0.3
```

::: danger 金額不要用 float
把 `0.1` 加 10 次，`float8` 得到 `0.9999999999999999`，`numeric` 得到 `1.0`。
加總的筆數越多，誤差越明顯，帳就對不起來。用 `numeric(12,2)`，或用 `bigint` 存最小單位（例如「分」）。
:::

兩個容易忽略的行為：

```sql
SELECT 5 / 2;            -- 2，整數相除會直接捨去小數
SELECT 5 / 2.0;          -- 2.5000000000000000

-- 存進 numeric(10,2) 時會四捨五入，不會報錯
-- 1.005 → 1.01、1.004 → 1.00；整數位數超過才會 numeric field overflow
```

::: info 不要用 money 型別
它的顯示格式跟著資料庫的語系設定走，換一台設定不同的機器，同一筆資料會用不同的貨幣符號顯示。幣別不該由系統設定決定。
:::

## 二、主鍵：bigint identity 還是 uuid

```sql
-- 自動編號（建議）
CREATE TABLE orders (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY
);

-- UUID
CREATE TABLE files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid()   -- 13 以後內建，不用裝擴充
);
```

| | `bigint` identity | `uuid`（v4 隨機） | `uuid`（v7 依時間） |
|---|---|---|---|
| 大小 | 8 bytes | 16 bytes | 16 bytes |
| 看得出數量、能猜下一個 | ✅ 會（`/orders/1001` 的下一個是 1002） | ❌ 不會 | ❌ 不會，但看得出建立時間 |
| 寫入大量資料時的索引 | 依序，效率好 | 位置隨機，效率較差 | 依序，效率好 |
| 前端 / 離線先產生 ID | ❌ | ✅ | ✅ |
| 產生方式 | 資料庫自動 | `gen_random_uuid()` | `uuidv7()`（**18 以後**） |

> ID 難猜不等於安全。就算用 UUID，後端還是要檢查「這個人能不能看這筆資料」。

::: tip identity 比 serial 好
舊教學常用 `bigserial`。差別在手動塞 ID 的時候：

- `bigserial`：允許手動寫入 `id = 1`，但計數器不知道，下一次自動編號就撞到 `duplicate key value violates unique constraint`
- `GENERATED ALWAYS AS IDENTITY`：直接拒絕手動指定，錯誤當場就發現。真的要塞（搬資料）再加 `OVERRIDING SYSTEM VALUE`
:::

UUID 欄位要用 `uuid` 型別（16 bytes），不要用 `text` 存 36 個字的字串，大小差兩倍以上，而且不會檢查格式。

## 三、文字：直接用 text

| 型別 | 行為 |
|---|---|
| `text` | 不限長度 |
| `varchar(n)` | 超過 n 個**字**（不是 bytes）就報錯 |
| `char(n)` | 不足會補空白，**不要用** |

在 PostgreSQL 裡 `text` 和 `varchar` 速度一樣，不需要為了效能寫 `varchar(255)`。需要限制長度時用 `CHECK`，之後要改規則也比較有彈性：

```sql
title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 100)
```

::: warning 空字串不是 NULL
`''` 是「有值，但內容是空的」，`NULL` 是「沒有值」。同一個欄位兩種都出現，查詢就要寫兩個條件。
欄位設 `NOT NULL`，加上 `CHECK (title <> '')`，讓資料只有一種狀態。
:::

## 四、時間：用 timestamptz

| 型別 | 存的是什麼 | 適合 |
|---|---|---|
| `timestamptz` | **一個確定的時間點**，顯示時換算成連線的時區 | 建立時間、登入時間、到期時間 |
| `timestamp` | 牆上時鐘的數字，**不知道是哪個時區** | 很少用到 |
| `date` | 日期 | 生日、假日、報表日期 |
| `interval` | 一段時間 | `now() - interval '7 days'` |

```sql
SET timezone = 'Asia/Taipei';
CREATE TABLE ts (a timestamp, b timestamptz);
INSERT INTO ts VALUES ('2026-12-25 09:00', '2026-12-25 09:00');

SET timezone = 'UTC';          -- 換一個時區設定的連線來讀
SELECT * FROM ts;
```

| a（`timestamp`） | b（`timestamptz`） |
|---|---|
| 2026-12-25 09:00:00 | 2026-12-25 01:00:00+00 |

`b` 還是同一個時間點，只是用 UTC 顯示；`a` 仍然寫著 9 點，已經沒人知道是哪裡的 9 點。

`timestamptz` 這個名字容易誤會：它**不會**記住原本的時區，只是把輸入換算成 UTC 存起來，讀的時候再換回來。兩種型別都是 8 bytes，沒有省空間的問題。

::: warning 依日期統計時，先換成當地時間
伺服器通常設定成 UTC。台灣早上 8 點以前的資料，直接轉 `date` 會算到前一天：

```sql
-- ❌ 台灣 12/25 早上 7:30 的訂單，被算成 12/24
SELECT created_at::date, count(*) FROM orders GROUP BY 1;

-- ✅ 先換成台灣時間，再取日期
SELECT (created_at AT TIME ZONE 'Asia/Taipei')::date AS day, count(*)
FROM orders GROUP BY 1;
```
:::

## 五、固定幾種狀態：CHECK 還是 enum

```sql
-- 寫法一：text + CHECK
status text NOT NULL CHECK (status IN ('pending', 'paid', 'shipped'))

-- 寫法二：enum
CREATE TYPE order_status AS ENUM ('pending', 'paid', 'shipped');
status order_status NOT NULL
```

| | `text` + `CHECK` | `enum` |
|---|---|---|
| 新增一個值 | 刪掉舊的 `CHECK` 再加新的 | `ALTER TYPE … ADD VALUE` |
| **刪除**一個值 | 一樣改 `CHECK` | ❌ 不支援，要重建型別 |
| 排序 | 依字母 | 依定義的順序 |
| 適合 | 狀態還會調整 | 幾乎不會變的清單 |

狀態如果還有「顯示名稱、顏色、能不能編輯」這些屬性，就另外開一張表，用外鍵連過去。

## 六、jsonb：結構不固定的資料

適合：第三方回傳的原始資料、每種商品都不同的規格、使用者自訂欄位。
不適合：每一筆都有、會拿來 JOIN 或排序的欄位，那些應該是正常的欄位。

```sql
CREATE TABLE products (id int, attrs jsonb);
INSERT INTO products VALUES
  (1, '{"color": "red", "size": {"w": 10, "h": 20}, "tags": ["new"]}'),
  (2, '{"color": "blue", "stock": 0}');
```

| 寫法 | 結果 | 說明 |
|---|---|---|
| `attrs->'color'` | `"red"` | 取出來還是 `jsonb` |
| `attrs->>'color'` | `red` | 取出來是 `text`，比對、顯示用這個 |
| `attrs#>>'{size,w}'` | `10` | 一次走好幾層 |
| `attrs @> '{"color": "red"}'` | `true` / `false` | 有沒有包含這段內容 |
| `attrs ? 'stock'` | `true` / `false` | 有沒有這個 key |

```sql
-- 取出來是 text，要比數字得先轉型
SELECT id FROM products WHERE (attrs->>'stock')::int = 0;

-- 合併、移除、改內層
UPDATE products SET attrs = attrs || '{"color": "green"}' WHERE id = 2;
UPDATE products SET attrs = attrs - 'stock'               WHERE id = 2;
UPDATE products SET attrs = jsonb_set(attrs, '{size,w}', '99') WHERE id = 1;

-- 讓 @> 和 ? 查得快
CREATE INDEX ON products USING gin (attrs);
```

- `jsonb` 會重新整理內容：key 的順序不保留，重複的 key 只留最後一個。要保留原文才用 `json`
- 查不存在的 key 得到 `NULL`，**不會報錯**，key 打錯字很難發現

## 七、從 Node.js 讀出來會變成什麼

用 `pg`（node-postgres 8）實際查出來的型別：

| PostgreSQL | JavaScript | 要注意 |
|---|---|---|
| `integer`、`float8` | `number` | |
| `bigint`、**`count(*)`** | **`string`** | JS 的 `number` 放不下所有 `bigint` |
| `numeric` | **`string`**（`'19.90'`） | 避免轉成浮點數失去精準度 |
| `timestamptz` | `Date` | |
| `date` | `Date`（**本地時間的午夜**） | 轉 JSON 會變成前一天 |
| `jsonb`、`text[]` | 物件、陣列 | |

::: danger count(*) 是字串
```js
const { rows } = await client.query('SELECT count(*) AS count FROM notes')
rows[0].count + 1   // '11'，不是 2（字串相加）
```
在 SQL 裡寫 `count(*)::int`，或在 JS 用 `Number()` 轉換。
:::

`date` 的問題在台灣一定會遇到：`2026-12-25` 讀出來是台灣時間的午夜，`JSON.stringify` 換成 UTC 就變成 `"2026-12-24T16:00:00.000Z"`。最簡單的解法是在 SQL 裡轉成文字：`due_date::text`。

## 八、之後要改型別

```sql
ALTER TABLE t ALTER COLUMN n TYPE int;
-- ERROR:  column "n" cannot be cast automatically to type integer
-- HINT:  You might need to specify "USING n::integer".

ALTER TABLE t ALTER COLUMN n TYPE int USING n::int;
```

資料多的表改型別通常要整張重寫，期間會鎖住整張表。正式環境先在備份上跑一次，看要花多久。

## 參考資料

- [PostgreSQL：Data Types](https://www.postgresql.org/docs/current/datatype.html)
- [PostgreSQL 18 發布說明](https://www.postgresql.org/about/news/postgresql-18-released-3142/)（`uuidv7()`）
- [PostgreSQL 入門：用 Docker 執行與 psql 常用指令](/database/postgresql-docker-psql)

---
title: SQL 基礎：JOIN、GROUP BY、子查詢、window function
order: 2
date: 2026-12-25
tags: [sql, postgresql, join, group-by, having, subquery, cte, window-function, "null"]
summary: 先記住執行順序（FROM → WHERE → GROUP BY → HAVING → SELECT → ORDER BY），大部分的錯誤都能自己推理出來。JOIN 把表接起來，GROUP BY 把多列壓成一列，window function 則是保留每一列、多算一欄；NULL 是最常見的陷阱。
decideTitle: 決策速查：這個需求用哪個寫法？
decide:
  - { q: "只要兩邊都有對應的資料", a: "JOIN（INNER JOIN）" }
  - { q: "左邊全部保留，沒對應的補 NULL", a: "LEFT JOIN，右表條件寫在 ON" }
  - { q: "找出「沒有」訂單的客戶", a: "NOT EXISTS（不要用 NOT IN）" }
  - { q: "每組算一個總計", a: "GROUP BY，分組後的條件用 HAVING" }
  - { q: "保留明細，同時顯示總計、排名、累計", a: "window function（OVER）" }
  - { q: "每組取最新一筆", a: "ROW_NUMBER() OVER (PARTITION BY …) 再篩 rn = 1" }
---

# SQL 基礎：JOIN、GROUP BY、子查詢、window function

範例都在 PostgreSQL 16 實際跑過，除了特別標註的地方，其他資料庫的寫法也一樣。

## 一、範例資料

下面的結果都用這三張表，可以直接貼進 `psql` 跟著做：

```sql
CREATE TABLE customers (
  id   int PRIMARY KEY,
  name text NOT NULL,
  city text
);
CREATE TABLE orders (
  id          int PRIMARY KEY,
  customer_id int REFERENCES customers (id),   -- 可以是 NULL：訪客結帳
  status      text NOT NULL,
  amount      int  NOT NULL,
  created_on  date NOT NULL
);
CREATE TABLE order_items (
  order_id int REFERENCES orders (id),
  product  text NOT NULL,
  qty      int  NOT NULL
);

INSERT INTO customers VALUES
  (1, '小明', '台北'), (2, '小華', '台中'), (3, '小美', '台北'), (4, '阿志', NULL);
INSERT INTO orders VALUES
  (101, 1,    'paid',      1200, '2026-12-01'),
  (102, 1,    'paid',       300, '2026-12-05'),
  (103, 2,    'paid',       800, '2026-12-03'),
  (104, 2,    'cancelled',  500, '2026-12-08'),
  (105, 3,    'paid',       800, '2026-12-08'),
  (106, NULL, 'paid',       150, '2026-12-09');
INSERT INTO order_items VALUES
  (101, '鍵盤', 1), (101, '滑鼠', 2), (102, '滑鼠墊', 1), (103, '耳機', 1);
```

刻意放了兩筆「不完整」的資料：阿志沒有訂單、106 號訂單沒有客戶。大部分的陷阱都是它們造成的。

## 二、執行順序：先搞懂這個

SQL 寫的順序和執行的順序不一樣。資料庫是照這個順序理解一段查詢的：

| 順序 | 子句 | 做什麼 |
|---|---|---|
| 1 | `FROM`、`JOIN` | 把表接起來 |
| 2 | `WHERE` | 篩掉不要的**列** |
| 3 | `GROUP BY` | 分組 |
| 4 | `HAVING` | 篩掉不要的**組** |
| 5 | `SELECT` | 算出要顯示的欄位、window function |
| 6 | `DISTINCT` | 去除重複 |
| 7 | `ORDER BY` | 排序 |
| 8 | `LIMIT` | 只取前幾筆 |

很多錯誤訊息用這張表就能解釋：

| 寫法 | 結果 | 原因 |
|---|---|---|
| `SELECT amount * 2 AS d … WHERE d > 1000` | `column "d" does not exist` | `WHERE` 執行時，`SELECT` 的別名還不存在 |
| `… WHERE SUM(amount) > 1000` | `aggregate functions are not allowed in WHERE` | `WHERE` 時還沒分組，要改用 `HAVING` |
| `… WHERE ROW_NUMBER() OVER (…) = 1` | `window functions are not allowed in WHERE` | window function 在 `SELECT` 階段才算 |
| `ORDER BY d` | ✅ 可以用別名 | `ORDER BY` 在 `SELECT` 之後 |

> 重點：能寫在 `WHERE` 的條件就不要放到 `HAVING`，先丟掉不要的列，後面要處理的資料就少。

## 三、JOIN：把表接起來

| 種類 | 保留哪些列 | 範例資料的結果 |
|---|---|---|
| `JOIN`（`INNER JOIN`） | 兩邊都有對應的 | 5 列，沒有阿志、也沒有 106 |
| `LEFT JOIN` | 左表全部，右表沒有就補 `NULL` | 6 列，多了阿志 |
| `RIGHT JOIN` | 右表全部（少用，左右對調寫成 `LEFT JOIN` 比較好讀） | 6 列，多了 106 |
| `FULL JOIN` | 兩邊全部 | 7 列，兩個都在 |
| `CROSS JOIN` | 兩邊全部兩兩配對 | 4 × 6 = 24 列 |

```sql
SELECT c.name, o.id, o.amount
FROM customers c
LEFT JOIN orders o ON o.customer_id = c.id
ORDER BY c.id, o.id;
```

| name | id | amount |
|---|---|---|
| 小明 | 101 | 1200 |
| 小明 | 102 | 300 |
| 小華 | 103 | 800 |
| 小華 | 104 | 500 |
| 小美 | 105 | 800 |
| 阿志 | NULL | NULL |

### 陷阱 1：LEFT JOIN 之後，把右表的條件寫在 WHERE

想列出「所有客戶，以及他們已付款的訂單」：

```sql
-- ❌ 阿志消失了：他的 o.status 是 NULL，被 WHERE 篩掉，LEFT JOIN 等於白寫
SELECT c.name, o.id FROM customers c
LEFT JOIN orders o ON o.customer_id = c.id
WHERE o.status = 'paid';

-- ✅ 條件寫在 ON：先決定「哪些訂單能接上來」，左表一定保留
SELECT c.name, o.id FROM customers c
LEFT JOIN orders o ON o.customer_id = c.id AND o.status = 'paid';
```

### 陷阱 2：一對多 JOIN 之後再加總，金額變多

101 號訂單有兩個品項，接上 `order_items` 後變成兩列，金額被加了兩次：

```sql
SELECT SUM(amount) FROM orders WHERE id IN (101, 102, 103);
-- ✅ 2300

SELECT SUM(o.amount)
FROM orders o
JOIN order_items i ON i.order_id = o.id;
-- ❌ 3500
```

::: tip 接完表先看列數
JOIN 之後先跑一次 `SELECT COUNT(*)`，列數比預期多，就是接到「一對多」的那一邊。
要加總就先在子查詢裡把「多」的那邊壓成一列，再接起來。
:::

## 四、GROUP BY：把多列壓成一列

```sql
SELECT customer_id, SUM(amount) AS total
FROM orders
WHERE status = 'paid'          -- 先丟掉取消的訂單
GROUP BY customer_id
HAVING SUM(amount) >= 800      -- 再篩選分組後的結果
ORDER BY total DESC;
```

`SELECT` 裡只能放「分組的欄位」或「聚合函式」，不然會得到：

```
ERROR:  column "c.name" must appear in the GROUP BY clause or be used in an aggregate function
```

::: info PostgreSQL 的例外
如果 `GROUP BY` 的是主鍵（例如 `GROUP BY c.id`），同一張表的其他欄位就可以直接選，因為主鍵已經決定了唯一一列。
:::

### COUNT(*) 和 COUNT(欄位) 不一樣

```sql
SELECT c.name,
       COUNT(*)    AS wrong,      -- 算「列數」
       COUNT(o.id) AS orders,     -- 算「o.id 不是 NULL 的列數」
       COALESCE(SUM(o.amount), 0) AS total
FROM customers c
LEFT JOIN orders o ON o.customer_id = c.id
GROUP BY c.id
ORDER BY c.id;
```

| name | wrong | orders | total |
|---|---|---|---|
| 小明 | 2 | 2 | 1500 |
| 小華 | 2 | 2 | 1300 |
| 小美 | 1 | 1 | 800 |
| 阿志 | **1** | **0** | 0 |

阿志沒有訂單，但 `LEFT JOIN` 還是給他一列 `NULL`，所以 `COUNT(*)` 算成 1。
`SUM` 對一整組 `NULL` 的結果是 `NULL`，用 `COALESCE` 換成 0。

### 一次算好幾種條件：FILTER

```sql
SELECT customer_id,
       COUNT(*)                                     AS all_orders,
       COUNT(*) FILTER (WHERE status = 'paid')      AS paid,
       COUNT(*) FILTER (WHERE status = 'cancelled') AS cancelled
FROM orders
WHERE customer_id IS NOT NULL
GROUP BY customer_id;
```

`FILTER` 不是每個資料庫都支援，通用的寫法是 `SUM(CASE WHEN status = 'paid' THEN 1 ELSE 0 END)`。

## 五、子查詢與 CTE

| 寫法 | 用途 | 範例 |
|---|---|---|
| 純量子查詢 | 只回傳一個值 | `amount - (SELECT AVG(amount) FROM orders)` |
| `IN (SELECT …)` | 值在不在清單裡 | `WHERE id IN (SELECT customer_id FROM orders)` |
| `EXISTS (SELECT …)` | 有沒有對應的資料 | `WHERE EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = c.id)` |
| CTE（`WITH`） | 把步驟拆開命名，由上往下讀 | 見下方 |

```sql
-- 消費高於平均的客戶
WITH paid AS (
  SELECT customer_id, SUM(amount) AS total
  FROM orders
  WHERE status = 'paid'
  GROUP BY customer_id
)
SELECT c.name, p.total
FROM paid p
JOIN customers c ON c.id = p.customer_id
WHERE p.total > (SELECT AVG(total) FROM paid);   -- 小明 1500
```

::: danger NOT IN 遇到 NULL，會一筆都查不到
想找「沒下過訂單的客戶」：

```sql
-- ❌ 0 筆，也不會報錯
SELECT name FROM customers WHERE id NOT IN (SELECT customer_id FROM orders);

-- ✅ 阿志
SELECT name FROM customers c
WHERE NOT EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = c.id);
```

106 號訂單的 `customer_id` 是 `NULL`。`4 NOT IN (1, 2, NULL)` 等於 `4 <> 1 AND 4 <> 2 AND 4 <> NULL`，
最後一項是「不知道」，整個條件就不會是 `TRUE`，所以每一列都被篩掉。
:::

## 六、window function：保留每一列，多算一欄

`GROUP BY` 會把多列壓成一列；window function 用 `OVER (…)` 指定「看哪些列」來計算，原本的列都還在。

```sql
SELECT id, customer_id, amount,
       SUM(amount) OVER (
         PARTITION BY customer_id ORDER BY created_on
       ) AS running,
       SUM(amount) OVER (PARTITION BY customer_id) AS total
FROM orders
WHERE customer_id IS NOT NULL
ORDER BY customer_id, created_on;
```

| id | customer_id | amount | running（累計） | total（該客戶總計） |
|---|---|---|---|---|
| 101 | 1 | 1200 | 1200 | 1500 |
| 102 | 1 | 300 | 1500 | 1500 |
| 103 | 2 | 800 | 800 | 1300 |
| 104 | 2 | 500 | 1300 | 1300 |
| 105 | 3 | 800 | 800 | 800 |

- `PARTITION BY`：分組，但不壓縮
- `ORDER BY`（在 `OVER` 裡）：組內的順序，有寫就變成「累計到這一列」

### 三種排名

```sql
SELECT id, amount,
       ROW_NUMBER() OVER (ORDER BY amount DESC) AS row_number,
       RANK()       OVER (ORDER BY amount DESC) AS rank,
       DENSE_RANK() OVER (ORDER BY amount DESC) AS dense_rank
FROM orders;
```

| amount | `ROW_NUMBER` | `RANK` | `DENSE_RANK` |
|---|---|---|---|
| 1200 | 1 | 1 | 1 |
| 800 | 2 | 2 | 2 |
| 800 | 3 | 2 | 2 |
| 500 | 4 | **4**（跳號） | **3**（不跳號） |

### 每組取最新一筆

最常見的需求。window function 不能直接寫在 `WHERE`，所以要包一層：

```sql
SELECT customer_id, id, amount, created_on
FROM (
  SELECT *,
         ROW_NUMBER() OVER (
           PARTITION BY customer_id ORDER BY created_on DESC, id DESC
         ) AS rn
  FROM orders
  WHERE customer_id IS NOT NULL
) t
WHERE rn = 1;
```

改成 `rn <= 3` 就是每組取前 3 筆。PostgreSQL 只取一筆時還有更短的寫法：

```sql
SELECT DISTINCT ON (customer_id) customer_id, id, amount, created_on
FROM orders
WHERE customer_id IS NOT NULL
ORDER BY customer_id, created_on DESC, id DESC;
-- ORDER BY 的開頭要和 DISTINCT ON 的欄位一致
```

### 和前一列比較

```sql
SELECT created_on, amount,
       amount - LAG(amount) OVER (ORDER BY created_on, id) AS diff
FROM orders;   -- 第一列沒有前一列，diff 是 NULL
```

`LEAD` 是下一列，`FIRST_VALUE` / `LAST_VALUE` 是範圍內的第一個 / 最後一個。

::: warning 累計時的隱藏規則
`OVER` 裡有寫 `ORDER BY`、但沒指定範圍時，預設是 `RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`，**排序值相同的列會被當成同一批**。
12/08 有兩筆訂單，兩列的累計都會直接跳到加完兩筆的 3600，而不是一筆一筆加。

- 要一列一列累計：排序加上唯一的欄位（`ORDER BY created_on, id`），或寫 `ROWS UNBOUNDED PRECEDING`
- `LAST_VALUE` 看起來沒作用，也是同一個原因：範圍只到目前這一列。改成 `ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING`
:::

## 七、NULL 的規則

`NULL` 是「不知道」，不是空字串、也不是 0。和它比較的結果也是「不知道」。

| 寫法 | 結果 |
|---|---|
| `city = NULL` | 永遠不成立，要寫 `city IS NULL` |
| `city <> '台北'` | **不包含** `city` 是 `NULL` 的列（範例只剩小華 1 筆） |
| `city IS DISTINCT FROM '台北'` | 把 `NULL` 當成一個值來比，包含阿志，共 2 筆 |
| `COUNT(city)`、`SUM`、`AVG` | 跳過 `NULL` |
| `ORDER BY city DESC` | PostgreSQL 把 `NULL` 排最前面，要放最後就加 `NULLS LAST` |
| `COALESCE(city, '未填')` | 取第一個不是 `NULL` 的值 |

## 八、寫完檢查一下

- [ ] JOIN 後的列數和預期一樣嗎？（一對多會變多）
- [ ] `LEFT JOIN` 的右表條件寫在 `ON`，不是 `WHERE`？
- [ ] 用了 `NOT IN (SELECT …)`？改成 `NOT EXISTS`
- [ ] `<>` 有沒有漏掉 `NULL` 的列？
- [ ] 有 `LIMIT` 就要有 `ORDER BY`，不然每次拿到的列可能不同（分頁還有其他陷阱，見[分頁](/database/pagination)）

## 參考資料

- [PostgreSQL：SELECT](https://www.postgresql.org/docs/current/sql-select.html)（執行順序、`GROUP BY`、`DISTINCT ON`、`WITH`）
- [PostgreSQL：Value Expressions](https://www.postgresql.org/docs/current/sql-expressions.html)（聚合的 `FILTER`、window function 的範圍）

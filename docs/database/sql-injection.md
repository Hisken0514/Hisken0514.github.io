---
title: SQL injection：參數化查詢，和它擋不到的地方
date: 2026-12-25
order: 10
tags: [sql injection, security, parameterized query, prepared statement, postgresql, ef core, drizzle, kysely, psycopg, orm, allowlist, 資安]
summary: 使用者輸入的值一律用參數傳，不要拼進 SQL 字串。參數只能代表「值」，排序欄位和資料表名稱放不進去，要用對照表。ORM 也會中，問題出在 raw、unsafe 這類直接寫 SQL 的方法。最後再用權限小的資料庫帳號擋一層。
decideTitle: 決策速查：這個輸入該怎麼放進 SQL？
decide:
  - { q: "值（關鍵字、id、日期）", a: "參數：$1、%s、@name" }
  - { q: "排序欄位、升降冪、資料表名稱", a: "參數沒有用，用對照表" }
  - { q: "IN 一串 id", a: "= ANY($1)，傳陣列" }
  - { q: "LIKE 搜尋", a: "參數，再跳脫 % 和 _" }
  - { q: "EF Core 要寫 SQL", a: "FromSql，不要用 FromSqlRaw 接 $ 字串" }
---

# SQL injection：參數化查詢，和它擋不到的地方

SQL injection（SQL 注入）是把使用者輸入的文字**拼進 SQL 字串**，結果那段文字被資料庫當成指令執行。

## 一、攻擊長什麼樣

一個很普通的商品搜尋：

```ts
// ❌ 不要這樣寫
app.get('/products', async (req, res) => {
  const { rows } = await db.query(
    `SELECT id, name, price FROM products WHERE name LIKE '%${req.query.q}%'`,
  )
  res.json(rows)
})
```

在本機的測試資料庫上，輸入不同的 `q`：

| 輸入的 `q` | 結果 |
|---|---|
| `滑鼠` | 正常，1 筆 |
| `'` | 錯誤：`unterminated quoted string`。攻擊者看到這個就知道有洞 |
| `' OR 1=1 --` | 所有商品 |
| `' UNION SELECT id, email \|\| ' / ' \|\| password_hash, 0 FROM users --` | 商品清單裡混著**所有人的 email 和密碼雜湊** |
| `'; UPDATE users SET role = 'admin' WHERE email = '…' --` | 那個帳號**真的變成 admin** |

原理都一樣：第一個 `'` 提早結束字串，後面的文字變成 SQL，`--` 把剩下的部分變成註解。

## 二、解法：參數化

SQL 和值**分開送**給資料庫：

```ts
// ✅
const { rows } = await db.query(
  `SELECT id, name, price FROM products WHERE name LIKE '%' || $1 || '%'`,
  [req.query.q],
)
```

資料庫先把 SQL 解析完，確定要做什麼，才把值填進去。值裡面有引號、有 `UNION` 都只是文字，上面的攻擊字串全部查到 0 筆。

它**不是把危險字元刪掉**，所以姓名是 `O'Brien` 的人也能正常使用。

| 語言 | 寫法 |
|---|---|
| Node（pg） | `db.query('… WHERE name = $1', [name])` |
| Python（psycopg） | `conn.execute("… WHERE name = %s", (name,))` |
| C#（Dapper） | `conn.Query("… WHERE name = @name", new { name })` |
| C#（EF Core） | `db.Products.FromSql($"… WHERE name = {name}")` |

佔位符外面**不要加引號**：`'%s'`、`'$1'` 會變成普通文字，查詢會失敗。

### 陷阱：C# 和 JS 長得一樣，安全性不一樣

::: danger 同一個 `$"…"`，放進不同的方法
```csharp
db.Products.FromSql($"SELECT * FROM products WHERE name = {name}");        // ✅ 變成參數
db.Products.FromSqlRaw($"SELECT * FROM products WHERE name = '{name}'");   // ❌ 直接拼字串
```
:::

`FromSql` 收的型別是 `FormattableString`，拿得到「樣板」和「值」，會自動變成參數。`FromSqlRaw` 收的是 `string`，C# 早就先把字串拼好了。

先存成變數再傳給 `FromSql` 會編譯失敗，這是好事：

```csharp
var sql = $"SELECT * FROM products WHERE name = '{name}'";
db.Products.FromSql(sql);
// error CS1503: Argument 1: cannot convert from 'string' to 'System.FormattableString'
```

`SqlQuery` / `SqlQueryRaw`、`ExecuteSql` / `ExecuteSqlRaw` 也是同樣的分別。

JavaScript 的標籤樣板（tagged template）是同一個道理，差別只在有沒有括號：

```ts
sql`SELECT * FROM products WHERE name = ${name}`          // ✅ sql 收到樣板和值
db.query(`SELECT * FROM products WHERE name = '${name}'`) // ❌ 先拼成字串才傳進去
```

## 三、參數放不進去的地方

參數只能代表一個**值**。欄位名稱、資料表名稱、`ASC` / `DESC` 是 SQL 的結構，不能用參數。

### 排序欄位

```ts
db.query('SELECT name, price FROM products ORDER BY $1', ['price'])
```

這行**不會報錯，但也不會排序**。它的意思是「依照 `'price'` 這個固定的文字排序」，每一列都一樣。

發現沒效就改回拼字串，洞就回來了。正確做法是**對照表**：

```ts
const SORT = {
  price: 'price ASC',
  '-price': 'price DESC',
  name: 'name ASC',
} as const

const key = String(req.query.sort)
const orderBy = Object.hasOwn(SORT, key) ? SORT[key as keyof typeof SORT] : 'id ASC'

db.query(`SELECT id, name, price FROM products ORDER BY ${orderBy} LIMIT $1`, [20])
```

拼進 SQL 的永遠是程式裡寫死的字串，使用者的輸入只用來**選**。

### 資料表、欄位名稱真的是動態的

例如自己寫的資料匯出工具。用函式庫的跳脫功能，不要自己加引號：

```ts
pg.escapeIdentifier(tableName)          // Node：products → "products"
```

```python
sql.SQL("SELECT * FROM {}").format(sql.Identifier(table))   # Python：from psycopg import sql
```

```sql
EXECUTE format('SELECT count(*) FROM %I WHERE name = $1', tbl) INTO n USING kw;  -- PL/pgSQL 函式裡
```

這只能避免注入，**不能**避免使用者選到不該看的表，還是要檢查名稱在不在允許的清單裡。

### 一串 id

```ts
db.query('SELECT * FROM products WHERE id IN ($1)', ['1,2'])     // ❌ invalid input syntax for type integer: "1,2"
db.query('SELECT * FROM products WHERE id = ANY($1)', [[1, 2]])  // ✅ 傳陣列，空陣列也可以
```

### LIKE 的萬用字元

這不是注入，但結果會不對：使用者搜尋 `100%`，會連「100 元禮券」都找到，因為 `%` 是萬用字元。搜尋 `%` 會撈出整張表。

```ts
const escapeLike = (s: string) => s.replace(/[\\%_]/g, '\\$&')
db.query(`… WHERE name LIKE '%' || $1 || '%'`, [escapeLike(q)])
```

## 四、用了 ORM 還是會中

平常的 `where()`、`find()` 都會自動參數化。出事的是**直接寫 SQL** 的那幾個方法，拿同一段攻擊字串測試：

| 函式庫 | ✅ 安全 | ❌ 查出了所有人的密碼雜湊 |
|---|---|---|
| Drizzle | `` sql`… ${name}` `` | `sql.raw(…)` |
| Kysely | `` sql`… ${name}` `` | `sql.raw(…)` |
| postgres.js | `` sql`… ${name}` `` | `sql.unsafe(…)` |
| Knex | `raw('… = ?', [name])` | `` raw(`… ${name}`) ``、`` whereRaw(`… ${name}`) `` |
| psycopg | `execute("… %s", (name,))` | `execute(f"… {name}")` |
| EF Core | `FromSql($"… {name}")` | `FromSqlRaw($"… {name}")` |

看到名稱有 `raw`、`unsafe`，就停下來確認裡面沒有使用者的輸入。

## 五、第二道防線：帳號的權限

總有一天會有人寫錯。讓應用程式用**權限小的帳號**連線，就算被注入，能做的事也有限：

```sql
CREATE ROLE app LOGIN PASSWORD '…';
GRANT SELECT ON products TO app;
GRANT SELECT, INSERT ON orders TO app;
```

用這個帳號重跑前面的攻擊：

```
permission denied for table users
must be owner of table products
```

- 建表、改結構用另一個帳號，只有 [migration](/database/online-schema-change) 的時候用
- 報表、AI 查資料庫的工具，用只能 `SELECT` 的帳號
- 權限的設定方式見 [PostgreSQL 的帳號與權限](/database/postgresql-docker-psql)

另外，資料庫的錯誤訊息只寫進 [log](/devops/logging)，不要回傳給使用者。

## 六、常見的誤會

| 以為 | 實際上 |
|---|---|
| 前端有檢查格式就好 | 攻擊者不用你的前端，直接送請求 |
| 把 `'` 換成 `''` 就好 | `WHERE id = ${id}` 沒有引號，輸入 `1 OR 1=1` 就中了 |
| TypeScript 標了 `id: number` | 型別在執行時不存在，`req.query.id` 是使用者送來的字串 |
| 值是從資料庫讀出來的，很安全 | 那個值當初可能就是使用者輸入的，拼進下一句 SQL 一樣會中 |
| 內部系統沒有人會攻擊 | 同樣的寫法，姓名有單引號的同事就會讓它壞掉 |
| 有 WAF（網頁防火牆） | 只能擋常見的寫法，不能取代參數化 |

## 七、檢查自己的專案

先用文字搜尋找出可疑的地方，再一個一個看：

```bash
# JS / TS：樣板字串直接放進查詢
grep -rnE '(query|raw|Raw|unsafe|execute)\(\s*`[^`]*\$\{' src

# C#：$ 字串放進 Raw 方法
grep -rnE '(FromSqlRaw|SqlQueryRaw|ExecuteSqlRaw(Async)?)\(\s*\$"' --include='*.cs' .

# Python：f-string 放進 execute
grep -rnE "execute\(\s*f[\"']" --include='*.py' .
```

換行的寫法、先存成變數的寫法會漏掉，所以找不到不代表沒有。最簡單的手動測試是在每個搜尋框輸入一個 `'`：回傳 500 就要去看程式。

LLM 的輸出也是「外面來的資料」，讓模型產生 SQL 時同樣要限制權限，見[提示注入](/ai/prompt-injection)。

## 參考資料

- 本篇的攻擊和各函式庫的行為，用 PostgreSQL 16、pg 8、Drizzle 0.45、Kysely 0.29、postgres.js 4、Knex 3、psycopg 3 在本機測試
- [SQL queries — EF Core](https://learn.microsoft.com/en-us/ef/core/querying/sql-queries)（EF Core 的部分依照文件，沒有實際執行）
- [SQL 基礎](/database/sql-basics)
- [XSS 與 CSRF](/frontend/xss-csrf)（同一類問題：資料被當成程式碼）

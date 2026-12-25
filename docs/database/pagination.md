---
title: 分頁：OFFSET 為什麼越後面越慢，游標怎麼寫
date: 2026-12-25
order: 11
tags: [pagination, 分頁, offset, cursor, keyset, limit, postgresql, 無限捲動, infinite scroll, index, count]
summary: OFFSET 會把前面跳過的每一筆都讀過，越後面越慢，而且翻頁途中資料有變動就會重複或漏掉。無限捲動、API、匯出用游標分頁，記住上一頁最後一筆的位置，從那裡接著讀。不管用哪一種，排序條件最後都要加上 id。
decideTitle: 決策速查：該用哪一種分頁？
decide:
  - { q: "無限捲動、載入更多、對外 API", a: "游標" }
  - { q: "匯出、批次處理整張表", a: "游標" }
  - { q: "後台表格，要能跳到第 N 頁", a: "OFFSET，限制最多翻到哪裡" }
  - { q: "只要新的排前面", a: "直接用 id 當游標，最簡單" }
  - { q: "排序欄位可能一樣", a: "ORDER BY 最後加上 id" }
---

# 分頁：OFFSET 為什麼越後面越慢，游標怎麼寫

| | OFFSET 分頁 | 游標（cursor、keyset）分頁 |
|---|---|---|
| 意思 | 跳過前 N 筆 | 從**上一頁最後一筆**接著讀 |
| SQL | `LIMIT 20 OFFSET 40` | `WHERE id < 上一頁最後的 id LIMIT 20` |
| 很後面的頁 | ❌ 越來越慢 | ✅ 一樣快 |
| 翻頁途中資料有新增、刪除 | ❌ 重複或漏掉 | ✅ 不受影響 |
| 跳到第 N 頁 | ✅ | ❌ 只能一頁一頁翻 |

游標分頁也叫 keyset pagination，兩個名稱指的是同一件事。

## 一、OFFSET 的兩個問題

### 越後面越慢

`OFFSET 900000` 不會直接跳到第 90 萬筆。資料庫要**一筆一筆讀過前面 90 萬筆，再丟掉**。

100 萬筆的文章，每頁 20 筆，排序欄位有索引：

| 位置 | 讀了幾筆 | 時間 |
|---|---|---|
| `OFFSET 0` | 20 | 0.02 ms |
| `OFFSET 10000` | 10,020 | 1.5 ms |
| `OFFSET 100000` | 100,020 | 13 ms |
| `OFFSET 900000` | 900,020 | **196 ms** |
| 游標，同樣在第 90 萬筆 | 20 | **0.02 ms** |

這張表剛好照時間順序寫入，是最好的情況。換成和寫入順序無關的排序（依作者），`OFFSET 100000` 就要 135 ms，`OFFSET 900000` 要 548 ms。

很少人會手動翻到那麼後面，但**爬蟲和匯出程式會**。

### 資料一變動就錯位

每頁 3 筆，新的在前面：

| 狀況 | 第一頁 | 第二頁（OFFSET） | 第二頁（游標） |
|---|---|---|---|
| 中間有人發了新文章 | 9 8 7 | **7** 6 5（7 又出現一次） | 6 5 4 |
| 中間刪掉了 8 | 9 8 7 | 5 4 3（**6 不見了**） | 6 5 4 |

## 二、不管用哪一種，排序都要唯一

`ORDER BY price` 時，價格一樣的商品誰先誰後，資料庫**不保證**，每次查詢可能不一樣。

300 個商品只有三種價格，每頁 10 筆，從第一頁翻到最後：

| 排序 | 總共看到 | 從來沒出現的商品 |
|---|---|---|
| `ORDER BY price` | 300 筆 | **70 個**（其他的重複出現） |
| `ORDER BY price, id` | 300 筆 | 0 個 |

這種錯誤不會有任何訊息，通常是使用者說「某個商品怎麼找都找不到」才發現。**排序條件最後加上主鍵**就好。

## 三、游標怎麼寫

### 最簡單：用 id

新的排前面，而且 `id` 是遞增的，就只要這樣：

```sql
SELECT id, title FROM posts ORDER BY id DESC LIMIT 20;                    -- 第一頁
SELECT id, title FROM posts WHERE id < 981 ORDER BY id DESC LIMIT 20;     -- 上一頁最後一筆是 981
```

### 依其他欄位排序：欄位 + id

```sql
CREATE INDEX posts_created_id ON posts (created_at DESC, id DESC);

SELECT id, title
FROM posts
WHERE (created_at, id) < ('2026-12-25 10:00:00+08', 981)
ORDER BY created_at DESC, id DESC
LIMIT 20;
```

`(a, b) < (x, y)` 的意思是「先比 a，a 一樣才比 b」。索引的欄位和順序要跟 `ORDER BY` 一致。有篩選條件時，篩選的欄位放在索引最前面，例如 `(author_id, created_at DESC, id DESC)`（為什麼見[複合索引](/database/postgresql-index-explain)）。

### 包成 API

游標對前端來說是一串看不懂的文字，拿到什麼就送回什麼，以後要改排序方式也不用改前端：

```ts
type Row = { id: string; title: string; cursor_at: string }

const encode = (row: Row) => Buffer.from(`${row.cursor_at}|${row.id}`).toString('base64url')

function decode(cursor: string): [at: string, id: string] | null {
  const [at, id] = Buffer.from(cursor, 'base64url').toString().split('|')
  if (!at || !id || !/^\d{4}-\d\d-\d\d /.test(at) || Number.isNaN(Date.parse(at)) || !/^\d{1,18}$/.test(id)) return null
  return [at, id]
}

export async function listPosts(cursor?: string, limit = 20) {
  const from = cursor ? decode(cursor) : ['infinity', '0']      // 第一頁：從無限遠的未來開始
  if (!from) throw new BadRequest('cursor 格式錯誤')

  const { rows } = await db.query<Row>(
    `SELECT id, title, created_at::text AS cursor_at
       FROM posts
      WHERE (created_at, id) < ($1, $2)
      ORDER BY created_at DESC, id DESC
      LIMIT $3`,
    [...from, limit + 1],                                       // 多拿一筆，才知道還有沒有下一頁
  )
  const items = rows.slice(0, limit)
  const last = items.at(-1)
  return { items, nextCursor: last && rows.length > limit ? encode(last) : null }
}
```

base64 只是編碼，不是加密，使用者解得開也改得動，所以要檢查格式，而且一樣用[參數](/database/sql-injection)傳。

用這段程式每頁 1000 筆，把 100 萬筆全部翻完花 1.2 秒，沒有重複也沒有遺漏。

## 四、游標的四個陷阱

### 1. JavaScript 的 Date 只有毫秒

PostgreSQL 的時間精確到**微秒**，`Date` 只到**毫秒**，後面的位數會被丟掉：

```
資料庫：2026-12-25 10:00:00.00015
Date  ：2026-12-25T10:00:00.000Z
```

拿 `Date` 當游標，同一毫秒內的其他資料就被跳過。測試每 0.15 毫秒寫入一筆，1000 筆**漏掉 250 筆**。所以上面用 `created_at::text`，直接拿資料庫的文字當游標。

### 2. 轉型之後沒有取別名

上面的 `AS cursor_at` 不是多餘的。少了它：

```sql
SELECT id, title, created_at::text        -- 輸出欄位的名字還是 created_at
FROM posts WHERE … ORDER BY created_at DESC, id DESC
```

`ORDER BY` 會優先用**輸出欄位**，變成照「文字」排序，索引用不上。同一頁從 0.3 ms 變成 243 ms，結果卻一模一樣，不看 `EXPLAIN` 不會發現。

### 3. 排序欄位有 NULL

任何東西和 `NULL` 比大小，結果都不是「成立」，所以翻到 `NULL` 就斷了。測試 20 筆裡有 5 筆是 `NULL`，只翻得到 15 筆。

```sql
WHERE (coalesce(score, -1), id) < ($1, $2)
ORDER BY coalesce(score, -1) DESC, id DESC
```

索引也要建在同一個算式 `coalesce(score, -1)` 上。更好的做法是讓排序欄位 `NOT NULL`。

### 4. 兩個欄位的方向不同

`ORDER BY author_id ASC, id DESC` 不能用 `(a, b) < (x, y)`，要拆開寫：

```sql
WHERE author_id >= $1                 -- 讓索引直接跳到起點
  AND (author_id > $1 OR id < $2)
ORDER BY author_id, id DESC
```

網路上常見的寫法是 `author_id > $1 OR (author_id = $1 AND id < $2)`，結果一樣，但索引要從頭掃，測試要 55 ms；上面的寫法是 0.08 ms。

## 五、前端：載入更多

```tsx
const { data, fetchNextPage, hasNextPage, isFetchingNextPage } = useInfiniteQuery({
  queryKey: ['posts'],
  queryFn: ({ pageParam }) => fetchPosts(pageParam),
  initialPageParam: null as string | null,
  getNextPageParam: (last) => last.nextCursor,
})

const items = data?.pages.flatMap((p) => p.items) ?? []
```

::: warning 捲了 10 頁，重新抓取就是 10 個請求
資料過期、切回視窗時，`useInfiniteQuery` 會把**已經載入的每一頁**依序重抓。頁數可能很多時，設 `maxPages` 限制留在記憶體裡的頁數（要能往回捲，還要提供 `getPreviousPageParam`）。
:::

其他設定見 [TanStack Query](/frontend/tanstack-query)。列表很長時，畫面的效能見 [React 渲染效能](/frontend/react-rendering-performance)。

需要「上一頁」按鈕時，最簡單的做法是把用過的游標存成陣列，按上一頁就拿前一個。

## 六、總共幾筆

`count(*)` 要把符合條件的每一筆都數過，常常比查那 20 筆還慢。先問畫面真的需要精確的數字嗎：

| 需要 | 做法 |
|---|---|
| 只要知道有沒有下一頁 | 多拿一筆，不用 `count` |
| 顯示「1000+ 筆」 | 數到 1001 就停：`SELECT count(*) FROM (SELECT 1 FROM posts WHERE … LIMIT 1001) t` |
| 整張表大概有幾筆 | `SELECT reltuples::bigint FROM pg_class WHERE relname = 'posts'`，是估計值 |
| 一定要精確 | `count(*)`，和列表分成兩個請求，不要讓列表等它 |

## 七、一定要用頁碼的時候

後台表格常常需要「跳到第 5 頁」，資料也不多，用 `OFFSET` 沒有問題，但要設上限：

- 每頁最多 100 筆，最多翻到第 100 頁，後面請使用者加篩選條件
- 給日期、分類的篩選，通常比翻頁更快找到
- 要跳到某個時間點，用游標就能做到：`WHERE created_at < '2026-06-01'`

真的需要很深的 `OFFSET`，可以先只從索引找出 `id`，再去拿內容。`OFFSET 900000` 從 196 ms 變成 69 ms：

```sql
SELECT p.id, p.title
FROM posts p
JOIN (SELECT id FROM posts ORDER BY created_at DESC, id DESC LIMIT 20 OFFSET 900000) t USING (id)
ORDER BY p.created_at DESC, p.id DESC;
```

## 參考資料

- 本篇的數字用 PostgreSQL 16、100 萬筆測試資料、TanStack Query 5 在本機測量；時間會隨機器和資料不同，要看的是差幾倍
- [EXPLAIN 與索引](/database/postgresql-index-explain)
- [SQL injection](/database/sql-injection)
- [TanStack Query](/frontend/tanstack-query)

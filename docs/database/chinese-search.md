---
title: PostgreSQL 的中文搜尋：為什麼「快取」用不到索引
date: 2026-12-25
order: 13
tags: [中文搜尋, 全文搜尋, full text search, postgresql, pg_trgm, bigram, tsvector, like, ilike, intl.segmenter, 斷詞, gin]
summary: 中文沒有空格，內建的全文搜尋切不出詞；pg_trgm 以三個字為單位，兩個字的詞完全用不到索引。資料幾萬筆以內直接用 ILIKE 就好；變慢之後，要「一定找得到」就建兩個字一組的索引，要「依相關度排序」就在程式裡斷詞。
decideTitle: 決策速查：中文搜尋用哪一種？
decide:
  - { q: "資料幾萬筆以內", a: "ILIKE，不用索引" }
  - { q: "一定要找得到，例如名稱、編號", a: "兩個字一組的索引（bigram）" }
  - { q: "長文章，要把最相關的排前面", a: "程式裡斷詞 + tsvector" }
  - { q: "要能容忍錯字、同義詞", a: "搜尋引擎，例如 Meilisearch、Elasticsearch" }
  - { q: "用意思找，不是用字找", a: "embedding" }
---

# PostgreSQL 的中文搜尋：為什麼「快取」用不到索引

## 一、先問：需要索引嗎

```sql
SELECT id, title FROM docs WHERE body ILIKE '%快取%' ORDER BY id DESC LIMIT 20;
```

20 萬筆、每筆約 150 個字，整張表掃過一遍是 0.5 秒。`ILIKE` 要處理大小寫，內容只有中文的話改用 `LIKE`，只要 0.15 秒。

**幾萬筆以內，這樣寫就夠了**：不會漏、沒有額外的索引要維護。等到真的變慢，再往下看。使用者的輸入要先跳脫 `%` 和 `_`，見 [SQL injection](/database/sql-injection)。

## 二、中文會遇到的三個坑

英文教學都說「建 `pg_trgm` 索引」或「用全文搜尋」，套在中文上會發現沒有效果。

### 1. 內建的全文搜尋切不出中文詞

它靠空格和標點斷詞，一整句中文會變成一個「詞」：

```sql
SELECT to_tsvector('simple', '用 PostgreSQL 做中文全文搜尋，速度很快');
-- 'postgresql':2 '做中文全文搜尋':3 '用':1 '速度很快':4
```

搜尋「中文」找不到，因為索引裡只有「做中文全文搜尋」這個詞。

### 2. pg_trgm 對兩個字的詞沒有用

[`pg_trgm`](/database/postgresql-index-explain) 把文字切成**三個字一組**來建索引。關鍵字只有兩個字時，湊不出一組，只能整張表掃：

| `LIKE` 的關鍵字 | 沒有索引 | 有 pg_trgm 索引 |
|---|---|---|
| 連線池 | 120 ms | ✅ 4 ms |
| 四元數 | 148 ms | ✅ 2 ms |
| **快取** | 151 ms | ❌ **151 ms，完全沒用到** |

偏偏中文大部分的詞就是兩個字。用三個字的關鍵字測試會以為一切正常。

### 3. 資料庫的 locale 是 C，pg_trgm 認不得中文

```sql
SELECT show_trgm('中文搜尋');
-- LC_CTYPE 是 en_US.utf8、C.UTF-8 時：有五組
-- LC_CTYPE 是 C 時：{}，一組都沒有
```

索引建得起來、不會報錯，只是裡面沒有中文。有些效能教學會建議用 `--locale=C` 建立資料庫，用 `SELECT datname, datctype FROM pg_database;` 檢查。

## 三、做法一：兩個字一組（bigram）

自己寫一個函式，把文字切成兩個字一組。不用安裝任何擴充套件：

```sql
CREATE FUNCTION bigrams(s text) RETURNS text[]
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT coalesce(array_agg(DISTINCT a || b), '{}')
  FROM (SELECT string_to_array(lower(s), NULL) AS c) x, unnest(c, c[2:]) AS t(a, b)
  WHERE b IS NOT NULL
$$;

SELECT bigrams('中文搜尋');   -- {中文,搜尋,文搜}

CREATE INDEX docs_bigram ON docs USING gin (bigrams(title || ' ' || body));
ANALYZE docs;
```

`unnest(c, c[2:])` 是把陣列和「往後移一格的自己」並排，得到每個字和它的下一個字。網路上常見的 `substr(s, i, 2)` 寫法結果一樣，但是每次都要從頭數到第 i 個字，一萬字的文章要 1.5 秒，上面的寫法是 0.01 秒。

查詢分成兩步：

```sql
SELECT id, title FROM docs
WHERE bigrams(title || ' ' || body) @> bigrams('資料庫連線')   -- 1. 用索引縮小範圍
  AND title || ' ' || body ILIKE '%資料庫連線%'               -- 2. 確認這些字真的連在一起
ORDER BY id DESC LIMIT 20;
```

第二步不能省。「資料」、「料庫」、「庫連」、「連線」可能分散在文章的不同地方。

### 包成函式

```ts
const escapeLike = (s: string) => s.replace(/[\\%_]/g, '\\$&')

export async function search(input: string) {
  const q = input.normalize('NFKC').trim()         // 全形的「ＳＱＬ」變成「SQL」
  if ([...q].length < 2) return []                 // 只有一個字：請使用者再多打一個字

  const { rows } = await db.query<{ id: number; title: string }>(
    `SELECT id, title
       FROM docs
      WHERE bigrams(title || ' ' || body) @> bigrams($1)
        AND title || ' ' || body ILIKE '%' || $2 || '%'
      ORDER BY title ILIKE '%' || $2 || '%' DESC, id DESC
      LIMIT 20`,
    [q, escapeLike(q)],
  )
  return rows
}
```

`ORDER BY title ILIKE …` 讓標題有符合的排前面，這樣就有基本的相關度了。

::: danger 一個字的關鍵字一定要擋掉
一個字切不出任何一組，條件變成「包含空的集合」，每一筆都符合，而且每一筆都要重新執行一次函式。測試花了 **3.6 秒**，直接用 `ILIKE` 掃整張表只要 0.5 秒。
:::

::: warning 同一個欄位不要同時留著 pg_trgm 索引
兩個索引都在時，PostgreSQL 可能把它們合併使用，結果每一筆都要重新計算。測試「連線池」從 12 ms 變成 235 ms。
:::

## 四、做法二：在程式裡斷詞

`Intl.Segmenter` 是瀏覽器和 Node 內建的斷詞功能，不用安裝套件：

```ts
const segmenter = new Intl.Segmenter('zh-TW', { granularity: 'word' })

export const toWords = (s: string) =>
  [...segmenter.segment(s.normalize('NFKC'))].filter((x) => x.isWordLike).map((x) => x.segment).join(' ')

toWords('反向代理伺服器的網頁快取')   // 反向 代理 伺服器 的 網頁 快取
```

存檔時先斷好詞，用空格隔開，PostgreSQL 的全文搜尋就看得懂了：

```ts
await db.query(
  `INSERT INTO articles (title, body, tsv) VALUES ($1, $2, to_tsvector('simple', $3))`,
  [title, body, toWords(`${title} ${body}`)],
)

await db.query(
  `SELECT title, ts_rank(tsv, q) AS score
     FROM articles, phraseto_tsquery('simple', $1) AS q
    WHERE tsv @@ q
    ORDER BY score DESC
    LIMIT 20`,
  [toWords(keyword)],                              // 關鍵字要用同一個函式斷詞
)
```

```sql
CREATE INDEX articles_tsv ON articles USING gin (tsv);
```

好處是索引小、可以依相關度排序。壞處是**斷詞不一定每次都一樣**，會漏：

| 原文 | 切出來 | 搜尋「連線池」（連線 / 池） |
|---|---|---|
| 連線池用完了 | 連線 / 池 / 用 / 完了 | ✅ 找到 |
| 排在連線池裡 | 排在 / 連線 / **池裡** | ❌ 找不到 |

測試的 1,906 筆只找到 1,524 筆。使用者明明看得到那幾個字，卻搜尋不到，會覺得是壞掉。

## 五、比較

20 萬筆測試資料：

| | 沒有索引（LIKE） | pg_trgm | bigram | 斷詞 + tsvector |
|---|---|---|---|---|
| 「快取」（13,399 筆符合） | 151 ms | 151 ms | 46 ms | 16 ms |
| 「連線池」（1,906 筆符合） | 120 ms | 4 ms | 9 ms | 5 ms |
| 會不會漏 | ✅ 不會 | ✅ 不會 | ✅ 不會 | ❌ 會 |
| 相關度排序 | ❌ | ❌ | ❌ | ✅ |
| 索引大小（資料 85 MB） | 0 | 93 MB | 86 MB | 33 MB |
| 建索引 | 0 | 11 秒 | 32 秒 | 2 秒，另外要先斷詞 |

索引不是免費的：有 bigram 索引時，寫入 5,000 筆從 7 ms 變成 1.4 秒，等於每一筆多花 0.3 ms。一般網站感覺不出來，大量匯入時先不要建索引，匯完再建。

## 六、搜尋前先整理文字

使用者打的字和資料裡的字，看起來一樣但編碼不同，就會找不到：

| 狀況 | 做法 |
|---|---|
| 全形、半形：`ＳＱＬ` 和 `SQL` | `normalize('NFKC')`，SQL 裡是 `normalize(s, NFKC)` |
| 大小寫 | `ILIKE`，或兩邊都 `lower()` |
| 台 / 臺、裡 / 裏 | 自己列對照表，存檔和搜尋時都換成同一個 |
| 前後空白 | `trim()` |

資料和關鍵字要用**同一套規則**，只處理其中一邊等於沒做。

## 七、什麼時候換工具

- **搜尋引擎**（Meilisearch、Elasticsearch）：要容忍錯字、同義詞、依多個條件算分數，或資料有幾百萬筆以上。代價是多一個服務要維護，資料也要同步過去
- **embedding**：使用者打「網站很慢」，想找到「效能調整」。這種用意思找的做法見 [Embedding 與 RAG](/ai/embedding-rag)，可以和這篇的關鍵字搜尋一起用
- **PostgreSQL 的中文擴充套件**（`pg_bigm`、`pgroonga`、`zhparser`）：效果比自己寫的函式好，但官方的 Docker image 沒有內建，要自己建 image；雲端代管的資料庫不一定能裝

## 參考資料

- 本篇的數字用 PostgreSQL 16、`pg_trgm` 1.6、Node 22 的 `Intl.Segmenter` 在本機測量，單一程序、資料都在記憶體裡；第七節的工具沒有實際測試
- [PostgreSQL 索引與 EXPLAIN](/database/postgresql-index-explain)
- [SQL injection](/database/sql-injection)
- [Embedding 與 RAG](/ai/embedding-rag)

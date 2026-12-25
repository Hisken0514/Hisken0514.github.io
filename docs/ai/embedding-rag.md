---
title: Embedding 與 RAG：讓 LLM 根據你的文件回答
order: 3
date: 2026-12-25
tags: [rag, embedding, 向量資料庫, pgvector, postgresql, chunk, 混合搜尋, hybrid-search, hnsw, llm]
summary: RAG 就是「先搜尋，再把找到的內容放進提示」。回答得好不好，八成取決於有沒有找對資料。向量搜尋懂意思但認不出型號，關鍵字搜尋剛好相反，兩個一起用效果最好。
decideTitle: 決策速查：這個情況怎麼做？
decide:
  - { q: "文件總共不到幾十頁", a: "全部放進提示，不用做 RAG" }
  - { q: "已經有 PostgreSQL", a: "pgvector，不用另外架向量資料庫" }
  - { q: "會搜型號、人名、錯誤代碼", a: "混合搜尋：向量 + 關鍵字" }
  - { q: "回答錯了，先查哪裡", a: "先看有沒有找到對的段落" }
  - { q: "加了 where 條件之後結果變少", a: "索引是先找再過濾，打開 iterative_scan" }
---

# Embedding 與 RAG：讓 LLM 根據你的文件回答

> LLM 的基本觀念見 [LLM 基礎](/ai/llm-basics)，索引和 `EXPLAIN` 見 [PostgreSQL 索引](/database/postgresql-index-explain)。

## 一、RAG 在做什麼

模型沒看過你公司的文件。與其重新訓練，不如在提問時**把相關的段落一起給它**：

```mermaid
%%{init: {"htmlLabels": false, "flowchart": {"wrappingWidth": 400}}}%%
flowchart LR
  Q["使用者的問題"] --> S["搜尋文件"]
  S --> P["問題 + 找到的段落"]
  P --> L["LLM"]
  L --> A["答案 + 出處"]
```

事前要先準備：把文件切成小段，每段算出 embedding，存進資料庫。

## 二、先問：需要 RAG 嗎

| 狀況 | 做法 |
|---|---|
| 文件少，整份放得進上下文 | **直接全部放進去**，加上 prompt caching。更準，也不用維護 |
| 文件很多，或一直在更新 | RAG |
| 問的是資料庫裡的數字：「上個月賣多少」 | [工具呼叫](/ai/tool-use-agent)，去查資料庫，不是搜文件 |
| 想改變說話的風格 | 改提示、給範例 |

## 三、embedding：把意思變成座標

把一段文字變成幾百到幾千個數字。**意思相近的文字，座標就靠近**，就算用的字完全不同。

用一個 512 維的英文模型實際測試，分數越接近 1 越像：

| 問題 | 找到的段落 | 分數 |
|---|---|---|
| How do I get my **money back**? | **Refunds** are issued within 7 days… | 0.45 |
| When will my **package arrive**? | Standard **shipping** takes 3 to 5 days | 0.49 |
| I forgot my **login credentials** | You can change your **password** in Settings | 0.43 |

沒有一個關鍵字相同，還是都找對了。

### 但它認不出型號

| 搜尋 `max weight of A1234` | 分數 |
|---|---|
| Model **A1234** supports a maximum load of 20 kg | 0.67 |
| Model **A1243** supports a maximum load of 35 kg | 0.66 |

只差 0.01。對它來說這兩句話的「意思」一樣。型號、訂單編號、人名、錯誤代碼，都有這個問題。

::: warning 分數沒有絕對的標準
不同模型的分數範圍不一樣，不能說「0.7 以上才算相關」。只能拿來**排順序**。
查詢和文件一定要用**同一個模型**算。換模型就要全部重算。
:::

## 四、切段落

一整份文件算成一個 embedding，意思會被平均掉。切太短，又看不出在講什麼。

| 原則 | 做法 |
|---|---|
| 照文件本來的結構切 | 用標題、段落，不要固定每 500 字切一刀 |
| 長度 | 先從 300～800 字開始試 |
| **每段都要看得出出處** | 把「文件名稱 > 章節」一起放進去 |
| 表格、程式碼 | 不要從中間切開 |

第三點最常被忽略。「保留 14 天」這句話單獨拿出來，沒有人知道在講什麼：

```ts
interface Chunk { path: string; content: string }

/** 依標題切開，每段都帶上「文件 > 章節」，太長的再依段落切 */
export function chunkMarkdown(title: string, md: string, max = 800): Chunk[] {
  const out: Chunk[] = []
  let path = [title], buf: string[] = [], fence = false

  const flush = () => {
    const text = buf.join('\n').trim()
    buf = []
    if (!text) return
    let part = ''
    for (const p of text.split(/\n{2,}/)) {          // 以段落為單位
      if (part && part.length + p.length > max) {
        out.push({ path: path.join(' > '), content: part })
        part = ''
      }
      part += (part ? '\n\n' : '') + p
    }
    if (part) out.push({ path: path.join(' > '), content: part })
  }

  for (const line of md.split('\n')) {
    if (line.startsWith('```')) fence = !fence       // 程式碼裡的 # 不是標題
    const h = !fence && line.match(/^(#{2,3})\s+(.+)/)
    if (h) {
      flush()
      path = [...path.slice(0, h[1]!.length - 1), h[2]!]
    } else buf.push(line)
  }
  flush()
  return out
}
```

拿這個網站的一篇筆記測試，切成 13 段，長度 82～733 字，每段的 `path` 像這樣：`Docker volume 的備份 > 三、還原`。算 embedding 時把 `path` 和 `content` 接在一起。

## 五、存進 PostgreSQL

`pgvector` 是 PostgreSQL 的擴充功能，不用另外架資料庫，權限、備份、交易都用原本的：

```sql
create extension vector;

create table chunks (
  id        bigint generated always as identity primary key,
  doc_id    text not null,
  content   text not null,
  embedding vector(512) not null,        -- 維度要和模型一樣
  tsv       tsvector generated always as
              (to_tsvector('english', content)) stored
);
create index on chunks using hnsw (embedding vector_cosine_ops);
create index on chunks using gin (tsv);

-- 最像的 5 段（<=> 是距離，越小越像）
select content, 1 - (embedding <=> $1) as score
from chunks order by embedding <=> $1 limit 5;
```

- 資料先全部匯入，**最後才建 HNSW 索引**，會快很多
- `vector` 的索引最多 2000 維，更大的改用 `halfvec`（最多 4000 維）
- 內建的 `to_tsvector` 不會切中文，`pg_trgm` 對兩個字的詞沒有作用，做法見 [PostgreSQL 的中文搜尋](/database/chinese-search)

### 索引是「大概最像」，不是「一定最像」

10 萬筆、64 維的測試：

| | 時間 | 找回真正前 10 名的 |
|---|---|---|
| 沒有索引，全部比一次 | 24.5 ms | 10 / 10 |
| HNSW 索引 | **0.7 ms** | 8 / 10 |

一萬筆以下可以先不要建，又準又夠快。

::: danger 加了 where，結果突然變成 0 筆
`where tenant = 77 order by embedding <=> $1 limit 10`，資料裡明明有 1000 筆符合，卻**一筆都沒有**。
索引會先找出最像的 40 筆（`hnsw.ef_search`），**再**過濾條件，剛好都不符合就沒了。

pgvector 0.8 以後打開這個設定，它會繼續往下找，直到湊滿：

```sql
set hnsw.iterative_scan = relaxed_order;
```

多租戶系統一定要測這個情況。資料很少的客戶最容易遇到。
:::

## 六、混合搜尋

向量搜尋懂意思，關鍵字搜尋認得型號，兩邊各找 20 筆，再依照**名次**合併（RRF）。用名次，就不用管兩邊的分數單位不同：

```sql
with v as (
  select id, row_number() over (order by embedding <=> $1) as r
  from chunks order by embedding <=> $1 limit 20
), k as (
  select id, row_number() over (order by ts_rank(tsv, q) desc) as r
  from chunks, websearch_to_tsquery('english', $2) q
  where tsv @@ q limit 20
)
select c.content,
       coalesce(1.0 / (60 + v.r), 0) + coalesce(1.0 / (60 + k.r), 0) as score
from chunks c
left join v using (id)
left join k using (id)
where v.id is not null or k.id is not null
order by score desc limit 5;
```

搜尋 `A1243`，原本兩個型號分不出來，現在正確的那個分數是另一個的兩倍（0.033 和 0.016）。

還要更準的話，先找 50 筆，再用 reranker 模型重新排序，取前 5 筆。效果通常比換 embedding 模型明顯。

## 七、組成提示

```ts
const docs = chunks
  .map((c, i) => `<doc id="${i + 1}" source="${c.path}">\n${c.content}\n</doc>`)
  .join('\n')

const prompt = `${docs}

根據上面的文件回答問題。
- 每個論點後面標出處，例如 [1]
- 文件裡沒有答案，就說「文件裡沒有提到」，不要用自己的知識補充

問題：${question}`
```

- 文件放前面、問題放最後，長內容的效果比較好
- 出處要能點回原文，使用者才能確認
- 有權限的文件，要在**搜尋的時候**就用 `where` 濾掉使用者看不到的，不能交給模型判斷

文件的內容也可能藏著指令，不能完全信任，見 [提示注入](/ai/prompt-injection)。

## 八、答錯了，先看找對了沒

RAG 有兩個地方會出錯，修法完全不同：

| 找到的段落裡有答案嗎 | 問題在哪 | 怎麼改 |
|---|---|---|
| 沒有 | **搜尋** | 改切法、加關鍵字搜尋、加 reranker |
| 有，但回答錯 | **生成** | 改提示、減少無關的段落、換模型 |

大部分是前者。所以先單獨量搜尋的品質：準備 30 個問題，標好答案在哪一段，算「前 5 名裡有沒有包含正確的段落」。

```ts
let hit = 0
for (const { question, answerId } of cases) {
  const top5 = await search(question, 5)
  if (top5.some((c) => c.id === answerId)) hit++
}
console.log(`recall@5 = ${hit / cases.length}`)
```

這個數字不用呼叫 LLM，又快又便宜，每次改切法或模型都跑一次。

## 參考資料

- [pgvector](https://github.com/pgvector/pgvector)
- 測試環境：PostgreSQL 16、pgvector 0.6、Universal Sentence Encoder（512 維，英文）
- [工具呼叫與 Agent](/ai/tool-use-agent)

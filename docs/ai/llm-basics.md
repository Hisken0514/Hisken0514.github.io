---
title: LLM 基礎：token、上下文、結構化輸出
order: 1
date: 2026-12-25
tags: [llm, ai, token, context-window, prompt, temperature, 幻覺, 結構化輸出, claude, json-schema, 評估]
summary: LLM 每次只做一件事：看著前面全部的文字，猜下一個 token。它沒有記憶、不會查資料、也不知道自己不知道。需要的資訊要放進提示裡，要給程式用的結果就用結構化輸出，而且一定要再驗證。
decideTitle: 決策速查：遇到這個問題怎麼辦？
decide:
  - { q: "回答裡有編造的內容", a: "把資料放進提示，並允許它說不知道" }
  - { q: "結果要給程式用", a: "結構化輸出，不要自己解析文字" }
  - { q: "它忘了前面說過的話", a: "每次都要把對話紀錄一起送" }
  - { q: "要最新的、公司內部的資料", a: "RAG 或工具呼叫" }
  - { q: "精確的計算、固定的規則", a: "寫程式，不要用 LLM" }
  - { q: "改了提示，不知道有沒有變好", a: "先準備 20 個測試案例" }
---

# LLM 基礎：token、上下文、結構化輸出

## 一、它到底在做什麼

給它一段文字，它算出「下一個最可能接什麼」，選一個，接上去，再猜下一個，直到結束。

從這件事可以推出它所有的特性：

| 特性 | 原因 |
|---|---|
| 會很有自信地說錯，稱為**幻覺** | 它選的是「最像會出現的字」，不是「查證過的事實」 |
| 沒有記憶 | 每次呼叫都是從頭看一遍你給的文字 |
| 不知道今天的日期、最新的新聞 | 只看過訓練時的資料 |
| 同樣的問題，答案不完全一樣 | 選字時有隨機成分 |
| 先想再答會比較準 | 寫出來的推理，也會變成它猜下一個字的依據 |

## 二、token：它看到的不是字

文字會先切成 token，計費和長度限制都用它算。用一個公開的 tokenizer 實際切切看：

| 文字 | 字數 | token 數 |
|---|---|---|
| `The weather is nice today.` | 26 | 6 |
| `今天天氣很好。` | 7 | 5 |
| `strawberry` | 10 | 3（`st`、`raw`、`berry`） |
| `12345678901234567890` | 20 | 7（`123`、`456`…） |

- 不同模型的切法不同，**同一段文字的 token 數可能差三成**。要準確就用該模型的計算 API
- 它看到的是 `st`+`raw`+`berry`，所以數 `strawberry` 有幾個 r、反轉字串、算很長的數字，都不是它擅長的

### 資料格式也影響費用

同樣的 20 筆商品資料：

| 格式 | token 數 |
|---|---|
| JSON，有縮排 | 662 |
| JSON，沒有縮排 | 342 |
| CSV | **186** |

大量資料放進提示時，用 CSV 或精簡的格式，便宜又快。

## 三、上下文視窗

一次呼叫能看到的全部內容，包含系統提示、對話紀錄、附上的文件，**還有它要輸出的部分**，加起來有上限。

**它沒有記憶**。聊天時看起來記得，是因為程式每次都把整段對話重新送一次：

```ts
messages: [
  { role: 'user', content: '我叫小明' },
  { role: 'assistant', content: '你好，小明' },
  { role: 'user', content: '我叫什麼？' },     // 沒有前兩則，它就不知道
]
```

所以對話越長，每次越貴、越慢。常見的處理方式：

- 舊的對話先摘要成一段，只保留最近幾輪
- 固定不變的內容（系統提示、文件）放最前面，使用 **prompt caching**，重複的部分會便宜很多
- 只放和這次問題有關的資料，不是全部塞進去。無關的內容越多，越容易忽略重點

## 四、溫度：隨機的程度

選下一個 token 時，溫度決定要不要冒險。同樣的四個候選：

| 溫度 | 晴 | 陰 | 雨 | 雪 |
|---|---|---|---|---|
| 0.2 | 99.6% | 0.4% | 0% | 0% |
| 1.0 | 66.1% | 22.0% | 10.9% | 1.0% |
| 1.5 | 54.3% | 26.1% | 16.3% | 3.3% |

低溫度比較穩定，**但不代表比較正確**，也不保證每次完全一樣。
有些新模型已經不開放調整（Claude 目前的 SDK 就沒有這個參數），要用提示來控制風格。

## 五、提示怎麼寫

把它當成**第一天上班、很聰明、但完全不了解狀況的同事**：

| 不好 | 比較好 |
|---|---|
| 幫我寫得好一點 | 改成給客戶看的語氣，三句話以內，保留交期和金額 |
| 不要太長 | 最多 100 字 |
| 分析這份資料 | 找出退貨率最高的三個商品，各用一句話說明可能的原因 |

幾個有效的做法：

- **說明原因**：「這會用語音念出來，所以不要用條列」比「不要用條列」更有效，它能自己推到其他情況
- **給範例**：兩三個輸入和輸出的例子，比一大段說明清楚
- **把資料和指令分開**：用標籤包起來，`<receipt>…</receipt>`，它才不會把資料當成指令
- **說要做什麼**，而不是一直說不要做什麼

### 減少編造

```
只根據 <docs> 的內容回答，並引用原文。
如果文件裡沒有答案，就回答「文件裡沒有提到」，不要猜。
```

最重要的是**給它一條「不知道」的退路**。沒有的話，它會努力生出一個看起來合理的答案。

重要的事實（金額、法規、藥物）一定要有人或程式再確認一次。

## 六、結構化輸出：結果要給程式用

不要在提示裡寫「請用 JSON 回答」，再自己用正規表示式抓。現在的 API 可以指定格式，保證輸出符合你的 schema：

```ts
import Anthropic from '@anthropic-ai/sdk'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { z } from 'zod'

const client = new Anthropic()          // 讀環境變數 ANTHROPIC_API_KEY

const Receipt = z.object({
  shop: z.string(),
  date: z.string().describe('YYYY-MM-DD，看不出來就填空字串'),
  total: z.number(),
  items: z.array(z.object({ name: z.string(), price: z.number() })),
})

export async function readReceipt(text: string) {
  const res = await client.messages.parse({
    model: 'claude-sonnet-5-6',
    max_tokens: 1024,
    system: '你負責從收據文字取出資料。只根據內容回答，不要猜。',
    messages: [{ role: 'user', content: `<receipt>\n${text}\n</receipt>` }],
    output_config: { format: zodOutputFormat(Receipt) },
  })
  if (res.stop_reason !== 'end_turn' || !res.parsed_output) {
    throw new Error(`沒有完成：${res.stop_reason}`)
  }
  const data = res.parsed_output
  const sum = data.items.reduce((s, i) => s + i.price, 0)
  return { ...data, needsReview: Math.abs(sum - data.total) > 0.5 }
}
```

::: warning 格式正確，不代表內容正確
schema 只保證 `total` 是數字，不保證是**對的**數字。所以最後那行自己加總再比對一次，對不上就交給人看。
:::

- `max_tokens` 太小，JSON 會被從中間切斷，`parse` 會直接丟例外
- 欄位的 `describe` 也會送給模型，用來說明格式和「看不出來時怎麼辦」
- API key 只能放在**後端**。放在前端，任何人都能拿去用你的額度

## 七、省錢和加速

| 做法 | 效果 |
|---|---|
| 用小一點的模型 | 分類、抽取資料這類工作通常就夠用 |
| prompt caching | 固定的長提示重複使用，便宜很多 |
| 串流輸出 | 總時間一樣，但使用者馬上看到字在跑 |
| 不急的工作用批次處理 | 價格比較低 |
| 限制輸出長度 | 輸出比輸入貴，也比較慢 |

## 八、怎麼知道有沒有變好

「感覺變好了」不算。改一個提示，常常修好 A 卻弄壞 B，自己看不出來：

1. 收集 20～50 個**真實的**輸入，包含奇怪的、之前出錯的
2. 寫下每個應該得到什麼
3. 每次改提示或換模型，全部跑一遍，算對了幾個

能用程式判斷的（數字對不對、有沒有包含某個欄位）就用程式。模型會更新，有這份清單才敢換。

## 九、什麼時候不要用

- 有固定規則的：折扣計算、權限判斷。寫 `if` 又快又便宜又不會錯
- 錯一次後果很嚴重，又沒有人檢查的
- 需要每次結果完全一樣的

適合的是：輸入很亂、規則說不清楚、錯了也容易發現的工作，例如分類客訴、摘要、草稿、從文字取出資料。

## 參考資料

- [Claude Docs：Structured outputs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs)
- [Claude Docs：Token counting](https://platform.claude.com/docs/en/build-with-claude/token-counting)
- token 數用 `gpt-tokenizer` 4.1 的 `o200k_base` 計算，其他模型會不同

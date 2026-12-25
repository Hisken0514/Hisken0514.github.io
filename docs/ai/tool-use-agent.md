---
title: 工具呼叫與 Agent：讓 LLM 真的去做事
order: 2
date: 2026-12-25
tags: [llm, agent, tool-use, function-calling, claude, 權限, 工作流程]
summary: 模型自己不會執行任何東西，它只會說「我想用這個工具、參數是這些」，真正執行的是你的程式。所以權限、檢查、上限都要寫在程式裡，不能只寫在提示裡。
decideTitle: 決策速查：需要做到哪一步？
decide:
  - { q: "步驟固定", a: "一般程式，中間呼叫幾次 LLM" }
  - { q: "步驟要看情況決定", a: "Agent：在迴圈裡讓它自己選工具" }
  - { q: "會花錢、刪資料、寄信", a: "執行前先問人" }
  - { q: "使用者只能看自己的資料", a: "在工具的程式裡檢查，不要相信模型給的參數" }
  - { q: "模型常常選錯工具", a: "把工具的說明寫清楚，減少工具數量" }
---

# 工具呼叫與 Agent：讓 LLM 真的去做事

> 基本觀念見 [LLM 基礎](/ai/llm-basics)。

## 一、流程

```mermaid
sequenceDiagram
  participant A as 你的程式
  participant M as 模型
  participant D as 資料庫、API
  A->>M: 問題 + 可以用的工具清單
  M-->>A: 我想用 get_order，參數 A1234
  Note over A: 檢查權限、參數
  A->>D: 真正執行
  D-->>A: 結果
  A->>M: 把結果接在對話後面，再送一次
  M-->>A: 訂單已經出貨了
```

中間那段可以重複很多次。「在迴圈裡，讓模型自己決定下一步要用什麼工具」，就叫做 **agent**。

## 二、先問：真的需要 agent 嗎

| | 固定流程 | Agent |
|---|---|---|
| 誰決定步驟 | 你的程式 | 模型 |
| 結果穩定嗎 | 穩定，好測試 | 每次可能不同 |
| 費用和時間 | 可以預估 | 不一定，可能繞很久 |
| 適合 | 分類後轉給對應的處理、翻譯加校對 | 查問題原因、寫程式、要看上一步結果才知道下一步 |

步驟寫得出來，就用固定流程。只有寫不出來的時候才用 agent。

## 三、定義工具

工具的說明就是給模型看的使用手冊，**影響比提示還大**：

```ts
const getOrder: Anthropic.Tool = {
  name: 'get_order',
  description: [
    '用訂單編號查詢一筆訂單的狀態、金額、預計到貨日。',
    '編號是 A 開頭加 4 位數字，例如 A1234。',
    '使用者沒有提供編號時，先用 list_orders 找，不要自己猜。',
    '不會回傳付款資訊。',
  ].join('\n'),
  input_schema: {
    type: 'object',
    properties: { id: { type: 'string', description: '例如 A1234' } },
    required: ['id'],
  },
}
```

| 原則 | 說明 |
|---|---|
| 寫清楚什麼時候用、什麼時候**不要**用 | 尤其是兩個功能很像的工具 |
| 工具少一點 | 相關的合併成一個，用參數區分。工具越多越容易選錯 |
| 名稱加上服務 | `github_list_prs`、`slack_send_message` |
| 只回傳需要的欄位 | 整包 JSON 丟回去，又貴又容易看錯 |
| 錯誤訊息寫給模型看 | 「編號格式不對，應該是 A 加 4 位數字」，它會自己修正再試 |

## 四、完整的迴圈

```ts
import Anthropic from '@anthropic-ai/sdk'

interface Tool {
  def: Anthropic.Tool
  /** 會改變資料、花錢、寄出東西的，要先問過人 */
  needsApproval?: boolean
  run: (input: any, user: { id: string }) => Promise<string>
}

export async function agent(
  question: string, user: { id: string }, tools: Record<string, Tool>,
  approve: (name: string, input: unknown) => Promise<boolean>,
  { maxSteps = 8, maxTokens = 60_000 } = {},
) {
  const client = new Anthropic()
  const messages: Anthropic.MessageParam[] = [{ role: 'user', content: question }]
  let used = 0

  for (let step = 0; step < maxSteps; step++) {
    const res = await client.messages.create({
      model: 'claude-sonnet-5-6', max_tokens: 2048,
      tools: Object.values(tools).map((t) => t.def), messages,
    })
    used += res.usage.input_tokens + res.usage.output_tokens
    if (used > maxTokens) throw new Error('超過用量上限')
    messages.push({ role: 'assistant', content: res.content })
    if (res.stop_reason !== 'tool_use') {
      return res.content
        .flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('')
    }

    // 可能一次要求好幾個，結果要放在同一則訊息裡
    const results = await Promise.all(res.content
      .filter((b) => b.type === 'tool_use')
      .map(async (b): Promise<Anthropic.ToolResultBlockParam> => {
        const base = { type: 'tool_result' as const, tool_use_id: b.id }
        const tool = tools[b.name]
        if (!tool) return { ...base, content: '沒有這個工具', is_error: true }
        if (tool.needsApproval && !(await approve(b.name, b.input))) {
          return { ...base, content: '使用者不同意執行', is_error: true }
        }
        try {
          return { ...base, content: await tool.run(b.input, user) }
        } catch (e) {                       // 讓模型知道哪裡錯，它會修正
          return { ...base, content: String(e), is_error: true }
        }
      }))
    messages.push({ role: 'user', content: results })
  }
  throw new Error('超過步數上限')
}
```

幾個不能省的地方：

- **步數和用量上限**。沒有的話，它可能一直重複同一個動作，直到帳單爆掉
- 每個 `tool_use` 都要有對應的 `tool_result`，少一個，下一次呼叫就會失敗
- 工具出錯時不要讓整個程式停掉，把錯誤交回去，它通常會換一種方式

SDK 也有內建的 tool runner 幫你跑這個迴圈。需要自己控制同意、上限、紀錄時，才像上面這樣自己寫。

## 五、權限：寫在程式裡，不是提示裡

::: danger 提示不是安全機制
在提示寫「只能查詢目前使用者的訂單」，**擋不住任何人**。使用者換個說法，或讀到的文件裡藏了指令，模型就可能照做。
模型給的參數，要當成**使用者自己打的**來檢查。
:::

```ts
run: async ({ id }, user) => {
  // 使用者是誰，由登入狀態決定，不是模型告訴你的
  const order = await db.order.findFirst({ where: { id, userId: user.id } })
  if (!order) throw new Error('找不到這筆訂單')
  return JSON.stringify({ id: order.id, status: order.status, eta: order.eta })
}
```

依照後果，決定要不要先問人：

| 動作 | 做法 |
|---|---|
| 讀取自己的資料 | 直接執行 |
| 可以復原的修改：加標籤、存草稿 | 直接執行，但要留紀錄 |
| 寄信、付款、刪除、對外發布 | **先給人看完整的內容，按同意才執行** |
| 執行任意指令、任意 SQL | 放進隔離的環境，用唯讀帳號 |

問人的時候要顯示**實際的參數**（「退款 500 元給訂單 A1234」），不是只問「要繼續嗎？」。

外部內容（網頁、信件、文件）裡面也可能藏著指令，不能只防使用者，見 [提示注入](/ai/prompt-injection)。

## 六、除錯

出錯時不要猜，把整個過程記下來看：每一步用了什麼工具、參數是什麼、回傳了什麼、花了多少 token。

| 狀況 | 通常的原因 |
|---|---|
| 該用工具卻直接回答 | 說明裡沒寫「什麼時候用」 |
| 參數亂填 | 沒有說明格式，或必要的資訊它根本不知道 |
| 一直重複同一個工具 | 回傳的結果看不出有沒有成功 |
| 前面很好，後面變笨 | 對話太長。把中間的結果摘要，或拆成好幾個小任務 |
| 說做完了，其實沒有 | 讓程式去檢查結果，不要相信它的說法 |

最後一項最重要：**用程式驗證**。寫程式的 agent 就跑測試，填表的就檢查欄位，查資料的就要求附上來源。

::: tip 強制使用某個工具
有些 API 可以用 `tool_choice` 強制它一定要用某個工具，但部分新模型已經不支援，會回 400。只是想要固定格式的輸出，用[結構化輸出](/ai/llm-basics)就好。
:::

## 參考資料

- [Claude Docs：How to implement tool use](https://platform.claude.com/docs/en/agents-and-tools/tool-use/implement-tool-use)
- [LLM 基礎：token、上下文、結構化輸出](/ai/llm-basics)

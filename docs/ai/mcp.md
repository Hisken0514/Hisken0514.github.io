---
title: MCP：讓 AI 助手使用你的工具
order: 4
date: 2026-12-25
tags: [mcp, model-context-protocol, llm, agent, claude, typescript, stdio, http, oauth, dns-rebinding]
summary: MCP 是 AI 助手和外部工具之間的共通規格。寫一次伺服器，Claude、VS Code、Cursor 等支援 MCP 的程式都能用。自己用就走 stdio，多人用才架 HTTP，而且要加上驗證。
decideTitle: 決策速查：該怎麼做？
decide:
  - { q: "工具只給自己的程式用", a: "直接寫工具呼叫，不需要 MCP" }
  - { q: "想在 Claude Code、VS Code 裡用", a: "MCP 伺服器，用 stdio" }
  - { q: "給整個團隊、放在伺服器上", a: "Streamable HTTP + OAuth" }
  - { q: "新專案用哪個套件", a: "@modelcontextprotocol/server（v2）" }
  - { q: "要不要裝別人寫的 MCP 伺服器", a: "當成執行陌生程式來評估" }
---

# MCP：讓 AI 助手使用你的工具

> 工具呼叫的原理見 [工具呼叫與 Agent](/ai/tool-use-agent)。範例用 TypeScript SDK v2（2.6）執行過，協定版本是 2026-07-28。

## 一、它解決什麼問題

以前每個 AI 程式接每個工具都要各寫一次：3 個程式 × 5 個工具 = 15 種接法。有了共通的規格，各自只要做一次：3 + 5。

| 角色 | 是什麼 | 例子 |
|---|---|---|
| Host | 使用者操作的 AI 程式 | Claude、VS Code、Cursor |
| Client | Host 裡面負責連線的部分 | 每個伺服器一個 |
| **Server** | **你要寫的**：把工具提供出去 | 查筆記、查資料庫、開工單 |

伺服器可以提供三種東西：

| | 誰決定要用 | 用途 |
|---|---|---|
| **Tools** | 模型 | 做事、查資料。最常用，先做這個就好 |
| Resources | 程式或使用者 | 附上來的檔案、資料 |
| Prompts | 使用者 | 準備好的提示範本，像斜線指令 |

::: tip 不是每個專案都需要 MCP
工具只給你自己的程式用，直接寫[工具呼叫](/ai/tool-use-agent)就好，少一層比較簡單。想讓**別的** AI 程式也能用，才需要 MCP。
:::

## 二、寫一個：搜尋自己的筆記

```bash
npm install @modelcontextprotocol/server zod
```

```ts
// server.ts
import fs from 'node:fs/promises'
import path from 'node:path'
import { McpServer } from '@modelcontextprotocol/server'
import { serveStdio } from '@modelcontextprotocol/server/stdio'
import { z } from 'zod'

const ROOT = path.resolve(process.env.NOTES_DIR ?? './docs')

const text = (s: string) => ({ content: [{ type: 'text' as const, text: s }] })
const fail = (s: string) => ({ ...text(s), isError: true })

export function createServer() {
  const server = new McpServer({ name: 'notes', version: '1.0.0' })

  server.registerTool('search_notes', {
    description: '用關鍵字搜尋我的筆記，回傳檔案路徑和符合的那一行。最多 10 筆。',
    inputSchema: z.object({ query: z.string().min(2).describe('要找的文字') }),
    annotations: { readOnlyHint: true },
  }, async ({ query }) => {
    const hits: string[] = []
    for (const file of await fs.readdir(ROOT, { recursive: true })) {
      if (!file.endsWith('.md') || hits.length >= 10) continue
      const lines = (await fs.readFile(path.join(ROOT, file), 'utf8')).split('\n')
      const line = lines.find((l) => l.toLowerCase().includes(query.toLowerCase()))
      if (line) hits.push(`${file}: ${line.trim().slice(0, 120)}`)
    }
    return text(hits.join('\n') || '沒有找到，換一個關鍵字試試')
  })

  server.registerTool('read_note', {
    description: '讀取一篇筆記的全文。path 用 search_notes 回傳的路徑。',
    inputSchema: z.object({ path: z.string() }),
    annotations: { readOnlyHint: true },
  }, async ({ path: p }) => {
    const file = path.resolve(ROOT, p)
    // 模型給的路徑不能相信，只能讀這個資料夾裡的 .md
    if (!file.startsWith(ROOT + path.sep) || !file.endsWith('.md')) {
      return fail('只能讀取筆記資料夾裡的 .md 檔')
    }
    return fs.readFile(file, 'utf8')
      .then(text, () => fail(`沒有這個檔案：${p}`))
  })

  return server
}

if (import.meta.main) {
  serveStdio(createServer)
  console.error('notes MCP server 已啟動')      // 不能用 console.log
}
```

- 輸入會先照 `inputSchema` 檢查，不對的話不會執行到你的程式
- 錯誤用 `isError: true` 回傳，模型看得到內容，會自己修正
- `read_note` 的路徑檢查不能省。不然模型（或騙它的人）給 `../../.ssh/id_rsa` 就讀得到了

::: warning stdio 模式不能用 console.log
標準輸出是拿來傳協定訊息的，印別的東西進去，有些程式會直接斷線。要印 log 一律用 `console.error`。
:::

## 三、測試和連接

```bash
# 用網頁介面測試，不用真的接 AI
npx @modelcontextprotocol/inspector npx tsx server.ts

# 加到 Claude Code
claude mcp add notes -e NOTES_DIR=/home/me/notes/docs -- npx tsx /home/me/mcp/server.ts
```

路徑一律寫**絕對路徑**。AI 程式啟動它時，工作目錄通常不是你以為的那個。

接上之後沒有反應，先用 inspector 確認伺服器本身正常，再看 Host 的設定和 log。

## 四、放到伺服器上給大家用

| | stdio | Streamable HTTP |
|---|---|---|
| 在哪裡執行 | 使用者自己的電腦 | 伺服器 |
| 誰能用 | 只有自己 | 任何連得到的人 |
| 需要驗證嗎 | 不用 | **一定要** |
| 安裝 | 每個人都要裝 | 填一個網址 |

同一個 `createServer`，換一種方式啟動就好：

```ts
import { createMcpExpressApp } from '@modelcontextprotocol/express'
import { createMcpHandler } from '@modelcontextprotocol/server'
import { toNodeHandler } from '@modelcontextprotocol/node'
import { createServer } from './server.ts'

const app = createMcpExpressApp()                        // 會檢查 Host 和 Origin
const mcp = toNodeHandler(createMcpHandler(createServer))
app.all('/mcp', (req, res) => mcp(req, res, req.body))   // body 已經解析過了
app.listen(3939, '127.0.0.1')
```

### 只在本機聽，也要檢查來源

::: danger 你打開的網頁，可以連到你電腦上的服務
只聽 `127.0.0.1` 不代表安全。惡意網站可以用 **DNS rebinding**，讓瀏覽器以為 `evil.example.com` 就是你的電腦，然後叫你的 MCP 伺服器做事。
:::

用一般的 `express()` 實測，帶著 `Origin: https://evil.example.com` 的請求回 **200**，照樣執行。換成 `createMcpExpressApp()` 就會擋下來：

```
403 Invalid Origin: evil.example.com
403 Invalid Host: evil.example.com
```

### 驗證

對外的伺服器用 OAuth。沒帶 token 時回 401，並告訴用戶端去哪裡登入，程式會自動帶使用者完成。流程和一般的登入一樣，見 [OAuth、OIDC 與 PKCE](/devops/oauth-oidc-pkce)。

前面有登入檢查的 middleware 時，要放行 `/.well-known/`，見 [登入驗證擋掉 OAuth discovery](/pitfalls/auth-middleware-blocks-oauth-discovery)。

拿到 token 之後，每個工具都要用**那個使用者的權限**去查資料，不要用一個什麼都能看的共用帳號。

## 五、2026-07-28 版改了什麼

網路上的教學很多還是舊版。看到這些要注意：

| | 以前 | 2026-07-28 |
|---|---|---|
| 套件 | `@modelcontextprotocol/sdk` | 拆成 `/server`、`/client`，HTTP 另外裝 |
| 連線 | 先 `initialize`，伺服器記住 session | 每個請求獨立，**不用記狀態** |
| 工具中途問使用者 | 伺服器主動發請求 | 回傳「還需要這些資料」，用戶端補上再送一次 |
| 啟動 | `new StdioServerTransport()` 再 `connect` | `serveStdio(createServer)` |

不用記狀態，代表可以直接放在好幾台機器後面，也能用 serverless，不必綁定同一台。

`createMcpHandler` 預設兩種版本都支援。實測同一個伺服器，舊的用戶端用 `2025-11-25`、新的用 `2026-07-28`，都能正常呼叫。

## 六、安裝別人的伺服器之前

MCP 伺服器是**在你電腦上執行的程式**，有你全部的權限，而且它的說明文字會直接進到模型的提示裡。

- 看原始碼、看是誰發布的。名字像官方，不代表是官方
- 固定版本，不要用 `@latest`。今天沒問題，不代表明天更新後還是
- 給它的 token 權限越小越好，能唯讀就唯讀
- 不要同時接上「讀得到私人資料」「會讀外部內容」「能對外傳送」這三種。三個湊在一起，就能把你的資料偷運出去，見 [提示注入](/ai/prompt-injection)

## 參考資料

- [MCP TypeScript SDK：Build your first server](https://ts.sdk.modelcontextprotocol.io/v2/get-started/first-server)
- [MCP TypeScript SDK：Supporting protocol revision 2026-07-28](https://ts.sdk.modelcontextprotocol.io/v2/migration/support-2026-07-28.html)
- [工具呼叫與 Agent](/ai/tool-use-agent)

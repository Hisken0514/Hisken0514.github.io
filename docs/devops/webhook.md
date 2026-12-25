---
title: Webhook：驗證簽章、重複收到、防止被拿來打內網
date: 2026-12-25
order: 25
tags: [webhook, hmac, 簽章, signature, replay, idempotency, ssrf, express, asp.net core, queue, security]
summary: 收 webhook 時，用「原始的內容」驗證簽章，先存起來馬上回 200，再慢慢處理。同一個事件一定會重複送來，要用事件 id 去除重複。自己發送 webhook 時，網址是使用者填的，要擋掉指向內部網路的位址。
decideTitle: 決策速查：Webhook 要注意什麼？
decide:
  - { q: "簽章明明對，驗證卻失敗", a: "用了解析後的 JSON 重新組字串，要用原始 bytes" }
  - { q: "處理要花 10 秒", a: "先存進資料庫回 200，再用佇列處理" }
  - { q: "同一筆付款收到兩次", a: "事件 id 設主鍵，重複的直接回 200" }
  - { q: "讓使用者填網址，由伺服器去呼叫", a: "檢查解析後的 IP，擋掉內部網路" }
---

# Webhook：驗證簽章、重複收到、防止被拿來打內網

Webhook 是「有事情發生時，對方主動呼叫你的網址」。付款完成、GitHub 有人推程式、有新訂單，都用這種方式通知，不用一直去問「好了沒」。

你的網址是公開的，**任何人都可以呼叫**，所以一定要確認真的是對方送的。

## 一、驗證簽章

對方和你有一把共同的金鑰。他用金鑰和內容算出簽章，放在標頭；你用同樣的方法算一次，比對一不一樣。

```ts
import { createHmac, timingSafeEqual } from 'node:crypto'
import express from 'express'

export function verify(rawBody: Buffer, timestamp: string, signature: string, secret: string) {
  // 5 分鐘以內才接受
  if (!(Math.abs(Date.now() / 1000 - Number(timestamp)) <= 300)) return false

  const expected = createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest()
  const actual = Buffer.from(signature, 'hex')
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

app.post('/webhooks/pay', express.raw({ type: 'application/json', limit: '1mb' }), async (req, res) => {
  const ok = verify(req.body, req.get('x-timestamp') ?? '', req.get('x-signature') ?? '', SECRET)
  if (!ok) return void res.sendStatus(401)

  const event = JSON.parse(req.body.toString())
  await saveEvent(event)
  res.sendStatus(200)
})
```

標頭的名稱、簽章的格式每一家都不同（例如 GitHub 是 `X-Hub-Signature-256: sha256=…`），以對方的文件為準。有官方的 SDK 就用它的驗證函式。

### 最常見的錯誤：用解析後的 JSON 去算

```ts
app.post('/webhooks/pay', express.json(), (req, res) => {
  const body = JSON.stringify(req.body)      // ❌ 和原本的內容不一定一樣
```

| | 內容 |
|---|---|
| 對方送的 | `{"name": "\u5c0f\u7f8e", "amount": 10.0}` |
| 解析再組回去 | `{"name":"小美","amount":10}` |

空白、中文的寫法、`10.0` 都變了，簽章就對不上。**用簡單的英文資料測試會通過**，上線後有中文或小數才失敗，所以很難查。要用 `express.raw()` 拿到原始的 bytes。

如果全站已經有 `app.use(express.json())`，這條路由要放在它**前面**，不然內容已經被讀走了。

### 另外兩個細節

- **比對用 `timingSafeEqual`**，不要用 `===`。`===` 遇到第一個不同的字就停下來，理論上可以從時間差一個字一個字猜出來。長度不同時它會丟出例外，所以要先比長度
- **時間的判斷要寫成「在範圍內才通過」**。寫成 `if (差距 > 300) return false` 的話，標頭是 `abc` 時 `Number('abc')` 是 `NaN`，`NaN > 300` 是 `false`，檢查就被跳過了

### C#

```csharp
app.MapPost("/webhooks/pay", async (HttpRequest req) =>
{
    using var ms = new MemoryStream();
    await req.Body.CopyToAsync(ms);
    var body = ms.ToArray();                                     // 先拿原始的 bytes

    if (!Verify(body, req.Headers["x-timestamp"], req.Headers["x-signature"], secret))
        return Results.Unauthorized();

    var e = JsonSerializer.Deserialize<PayEvent>(body, JsonSerializerOptions.Web)!;
    // …
    return Results.Ok();
});

static bool Verify(byte[] body, string? timestamp, string? signature, byte[] secret)
{
    if (!long.TryParse(timestamp, out var ts)) return false;
    if (Math.Abs(DateTimeOffset.UtcNow.ToUnixTimeSeconds() - ts) > 300) return false;

    byte[] signed = [.. Encoding.UTF8.GetBytes($"{timestamp}."), .. body];
    var expected = Convert.ToHexStringLower(HMACSHA256.HashData(secret, signed));
    return CryptographicOperations.FixedTimeEquals(
        Encoding.ASCII.GetBytes(expected), Encoding.ASCII.GetBytes(signature ?? ""));
}
```

參數直接寫 `PayEvent e` 的話，ASP.NET Core 會自動解析，就拿不到原始內容了。

## 二、一定會重複收到

你處理完了，但回應在路上不見了，對方就會再送一次。這是正常的行為，**不是對方的錯**。用事件的 id 當主鍵：

```sql
CREATE TABLE webhook_events (
  id           text PRIMARY KEY,
  type         text NOT NULL,
  payload      jsonb NOT NULL,
  received_at  timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);
```

```ts
const { rowCount } = await db.query(
  `INSERT INTO webhook_events (id, type, payload) VALUES ($1, $2, $3)
   ON CONFLICT (id) DO NOTHING`,
  [event.id, event.type, event],
)
if (rowCount === 1) await queue.add(event.type, { id: event.id })
res.sendStatus(200)                          // 重複的也回 200，不然他會一直送
```

同時送三次同一個事件測試，只有一次會真的處理。

不要寫成「先 `SELECT` 看有沒有，沒有再 `INSERT`」，兩個同時進來時都會查到「沒有」。

## 三、先回 200，再處理

對方通常只等幾秒，超過就當作失敗，再送一次。收到之後只做三件事：**驗證、存起來、回 200**。寄信、開發票、更新庫存這些，交給[背景工作](/database/job-queue)。

| 回應 | 對方會怎麼做 |
|---|---|
| `2xx` | 完成，不再送 |
| `4xx`、`5xx`、逾時 | 過一陣子再送，次數和間隔看對方 |

先存起來還有一個好處：處理的程式有錯時，修好之後可以拿存下來的事件**重新跑一次**，不用拜託對方重送。

另外兩件容易忘記的事：

- **順序不保證**。「已付款」可能比「訂單建立」先到。不要依賴順序，收到之後用 id 去問對方的 API「現在的狀態是什麼」最可靠
- **會漏**。你的伺服器停機太久，對方會放棄。每天用排程比對一次有沒有少

## 四、自己發送 webhook

讓使用者填一個網址，你的伺服器去呼叫。危險在於**你的伺服器在內部網路裡**，使用者可以叫它去連外面連不到的東西，這叫 SSRF。

### 檢查字串擋不住

伺服器上有一個只給內部用的管理頁面，程式檢查網址裡有沒有 `localhost` 或 `127.0.0.1`：

| 使用者填的網址 | 字串檢查 | 實際連到 |
|---|---|---|
| `http://127.0.0.1:19920` | 擋下 | – |
| `http://127.1:19920` | **通過** | 內部的管理頁面 |
| `http://2130706433:19920` | **通過** | 內部的管理頁面 |
| `http://0:19920` | **通過** | 內部的管理頁面 |

IP 有很多種寫法。而且使用者也可以用自己的網域，把 DNS 指到 `10.0.0.5`，從網址完全看不出來。

### 檢查真正要連的 IP

```ts
import dns from 'node:dns'
import { BlockList, isIP } from 'node:net'
import { Agent, fetch } from 'undici'

const blocked = new BlockList()
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16],
] as const) blocked.addSubnet(net, bits, 'ipv4')
for (const [net, bits] of [['::', 127], ['fc00::', 7], ['fe80::', 10]] as const) {
  blocked.addSubnet(net, bits, 'ipv6')
}
const isBlocked = (ip: string) => blocked.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4')

// 在 DNS 查完、連線之前檢查，網域指到內部 IP 也擋得到
const safeAgent = new Agent({
  connect: {
    lookup(hostname, options, callback) {
      dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
        if (err) return callback(err, [])
        if (addresses.some((a) => isBlocked(a.address))) {
          return callback(new Error('不允許連到內部網路'), [])
        }
        callback(null, addresses)
      })
    },
  },
})

export async function safeFetch(url: string, init: Parameters<typeof fetch>[1] = {}) {
  const u = new URL(url)
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('只接受 http 和 https')

  const host = u.hostname.replace(/^\[|\]$/g, '')
  if (isIP(host) && isBlocked(host)) throw new Error('不允許連到內部網路')

  return fetch(u, {
    ...init,
    dispatcher: safeAgent,
    redirect: 'manual',                      // 不要跟著轉址，不然可以轉到內部
    signal: AbortSignal.timeout(10_000),
  })
}
```

`169.254.169.254` 是雲端主機的中繼資料服務，可能拿得到整台機器的權限，是最常被攻擊的目標。

更保險的做法是把發送 webhook 的程式放在**連不到內部網路**的地方，程式寫錯了也不會出事。同樣的檢查也適用於「輸入網址產生預覽圖」、「從網址匯入檔案」這些功能。

### 發送的其他規則

- 一樣要簽章、附上時間和唯一的事件 id，讓對方可以驗證和去除重複
- 失敗要重試，間隔越來越長，例如 1 分鐘、5 分鐘、30 分鐘、2 小時
- 連續失敗好幾天就停用，並寄信通知，不要永遠試下去
- 提供畫面讓使用者看到最近的發送紀錄、狀態碼，並可以手動重送

## 五、在本機測試

對方連不到你的 `localhost`。先自己產生簽章，用 [curl](/tools/curl) 送：

```bash
BODY='{"id":"evt_1","type":"order.paid"}'
TS=$(date +%s)
SIG=$(printf '%s.%s' "$TS" "$BODY" | openssl dgst -sha256 -hmac "$SECRET" | awk '{print $NF}')

curl -i http://localhost:3000/webhooks/pay \
  -H 'Content-Type: application/json' \
  -H "x-timestamp: $TS" -H "x-signature: $SIG" \
  --data-raw "$BODY"
```

用 `printf '%s'`，不要用 `echo`，`echo` 會在最後多加一個換行，簽章就不一樣。

要接真的服務時，用對方提供的 CLI（很多付款服務都有），或 `cloudflared`、`ngrok` 這類工具把本機暫時開放出去。

## 檢查清單

- [ ] 用原始的 bytes 驗證，測試資料裡有中文和小數
- [ ] 有檢查時間，錯誤的時間格式不會通過
- [ ] 同一個事件送兩次，結果只有一次
- [ ] 幾秒內就回應，重的工作放到背景
- [ ] 金鑰放在環境變數，可以更換（換的時候新舊兩把同時接受一段時間）
- [ ] 會去連使用者給的網址時，有擋內部網路

## 參考資料

- 本篇的程式用 Node 22、Express 5、undici、PostgreSQL 16、.NET 10 在本機測試
- [背景工作與佇列：BullMQ、Redis Stream](/database/job-queue)
- [網路基礎](/devops/network-basics)（私有 IP 的範圍）
- [HTTP 方法與狀態碼](/frontend/http-methods-status)（冪等）

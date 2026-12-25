---
title: 快取策略：什麼時候更新、怎麼不讓快取拖垮服務
date: 2026-12-25
order: 14
tags: [cache, 快取, redis, cache-aside, stampede, 快取擊穿, stale-while-revalidate, ttl, invalidation, single flight, 一致性]
summary: 資料改了就先寫資料庫、再刪快取，而且一定要設過期時間當保險。熱門的資料過期時，要讓同一時間只有一個請求去查資料庫。快取壞掉時服務要能繼續運作，所以讀快取要設很短的逾時，失敗就直接查資料庫。
decideTitle: 決策速查：快取怎麼做？
decide:
  - { q: "資料更新時", a: "先改資料庫，再刪快取" }
  - { q: "熱門資料過期的瞬間", a: "同一個 key 共用一次查詢" }
  - { q: "可以接受舊幾秒", a: "先回舊的，背景更新" }
  - { q: "Redis 掛了", a: "當作沒有快取，直接查資料庫" }
  - { q: "內容會因人而異", a: "key 要包含使用者，或不要快取" }
---

# 快取策略：什麼時候更新、怎麼不讓快取拖垮服務

Redis 的基本用法見 [Redis](/database/redis)，這篇講快取**設計**上的問題。

## 一、先問：需要快取嗎

快取多了一份資料，就多了「兩份不一樣」的問題。先試更簡單的：

1. 查詢很慢 → 先加[索引](/database/postgresql-index-explain)。很多時候從 500 ms 變成 1 ms，就不用快取了
2. 同一個使用者一直重複抓 → 瀏覽器快取，見 [HTTP 快取](/frontend/http-caching)
3. 真的是大家都在讀、算很久、不常改的資料 → 才放進 Redis

## 二、更新：先改資料庫，再刪快取

```ts
await db.query('UPDATE products SET price = $1 WHERE id = $2', [200, id])
await redis.del(`product:${id}`)
```

順序反過來會出事。測試價格從 100 改成 200，同時有人在讀：

| 順序 | 資料庫 | 快取 |
|---|---|---|
| 先刪快取，再改資料庫 | 200 | **100**，錯的，而且會一直錯到過期 |
| 先改資料庫，再刪快取 | 200 | 200 |

第一種的過程：快取刪掉了 → 有人來讀，查到資料庫裡**還沒改**的 100，存進快取 → 資料庫才改成 200。

- **用刪除，不要用寫入**。兩個人同時更新時，寫入的順序可能相反，舊的蓋掉新的
- **一定要設過期時間**。就算順序正確，還是有非常少見的時機會存到舊資料：讀的人在更新前查完資料庫，卻在刪除之後才寫進快取。過期時間保證最久錯多久

## 三、熱門資料過期的瞬間

首頁的商品快取過期了，剛好有 200 個請求同時進來，每一個都發現沒有快取：

| 做法 | 資料庫被查幾次 |
|---|---|
| 沒有保護 | **200 次** |
| 同一個程序裡共用一次查詢 | 1 次 |
| 用 Redis 的鎖 | 1 次，所有伺服器加起來 |

平常資料庫只有很少的流量，過期的那一秒突然 200 倍，可能就這樣倒了。這種狀況叫快取擊穿（cache stampede）。

**先用第二種就好**，很簡單，而且不用處理鎖的各種狀況。有 5 台伺服器的話最多查 5 次，通常沒有問題：

```ts
const inflight = new Map<string, Promise<unknown>>()

function once<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const running = inflight.get(key) as Promise<T> | undefined
  if (running) return running                          // 已經有人在查，等他的結果
  const p = fn().finally(() => inflight.delete(key))
  inflight.set(key, p)
  return p
}
```

很多 key 在同一時間建立，也會同時過期。過期時間加一點隨機值，把它們錯開。

## 四、先回舊的，背景更新

大部分的資料晚個幾秒更新沒有關係。那就不要讓任何人等：過了「新鮮期」還是先回舊的，同時在背景重新查一次。

```ts
import { setTimeout as sleep } from 'node:timers/promises'

type Entry<T> = { v: T; freshUntil: number }

const timeout = (ms: number) => sleep(ms).then(() => { throw new Error('快取逾時') })

export async function cached<T>(
  key: string,
  freshSec: number,
  load: () => Promise<T>,
): Promise<T> {
  // Redis 太慢或壞掉，就當作沒有快取
  const raw = await Promise.race([redis.get(key), timeout(200)]).catch(() => null)
  const entry = raw ? (JSON.parse(raw) as Entry<T>) : null

  const refresh = () => once(key, async () => {
    const v = await load()
    const jitter = 1 + Math.random() * 0.2             // 錯開過期時間
    const body = { v, freshUntil: Date.now() + freshSec * 1000 * jitter }
    redis
      .set(key, JSON.stringify(body), { expiration: { type: 'EX', value: freshSec * 10 } })
      .catch(() => {})
    return v
  })

  if (!entry) return refresh()
  if (entry.freshUntil < Date.now()) {
    refresh().catch((e) => console.error('背景更新失敗', e))
  }
  return entry.v
}
```

```ts
const product = await cached(`product:${id}`, 60, () => findProduct(id))
```

| 時間點 | 回應時間 | 拿到的資料 |
|---|---|---|
| 第一次，沒有快取 | 201 ms | 新的 |
| 新鮮期內 | 1 ms | 新的 |
| 過期後的第一個人 | **1 ms** | 舊的，背景開始更新 |
| 背景更新完 | 0 ms | 新的 |

還有一個好處：資料庫暫時掛掉時，`freshSec * 10` 這段時間內大家還是看得到舊的內容。

庫存、餘額、權限這類**不能舊**的資料，不要用這種方式，也不要快取。

## 五、快取壞掉，服務不能跟著壞

快取是為了變快，不是必要的。但是預設的設定下，Redis 一掛，整個網站就會跟著卡住：

| Redis 的狀況 | 預設 | 改過之後 |
|---|---|---|
| 程序死掉、連不到 | 每個請求等 **5 秒**才報錯 | 馬上報錯（`disableOfflineQueue: true`） |
| 卡住、沒有回應 | **一直等下去** | 自己加逾時，200 ms 後放棄 |

```ts
const redis = createClient({
  url: process.env.REDIS_URL,
  disableOfflineQueue: true,                           // 斷線時不要排隊等
})
redis.on('error', (e) => console.error('redis', e.message))   // 沒有這行，斷線時程式會結束
```

然後要想清楚：**Redis 掛掉時，資料庫撐得住全部的流量嗎？** 撐不住的話，快取其實已經變成必要的服務，要另外準備備援，或在這時候[限流](/devops/rate-limiting)。

## 六、常見的錯誤

| 錯誤 | 結果 | 做法 |
|---|---|---|
| key 沒有包含使用者、語言、權限 | **A 看到 B 的資料** | 會影響結果的東西都要放進 key |
| 查不到的資料沒有快取 | 有人一直查不存在的 id，每次都打到資料庫 | `null` 也存起來，時間短一點 |
| 資料結構改了，快取還是舊格式 | 部署後讀到舊格式，程式出錯 | key 加上版本，例如 `v2:product:1` |
| 存進去是 `Date`，拿出來是字串 | `getTime is not a function` | JSON 沒有日期，讀出來要自己轉換 |
| `Map`、`Set` 變成 `{}`，`NaN` 變成 `null` | 資料默默不見 | 存之前先轉成一般的物件和陣列 |
| 有 `BigInt` | `Do not know how to serialize a BigInt` | 轉成字串 |

第一項最嚴重。快取整個 API 回應時尤其要小心，登入後的內容預設不要快取。

## 七、放在哪一層

| 位置 | 速度 | 要注意 |
|---|---|---|
| 瀏覽器、CDN | 最快，不用到伺服器 | 放出去就收不回來，要用檔名雜湊 |
| 程式的記憶體 | 很快 | 每一台伺服器各有一份，內容可能不同；重啟就沒了 |
| Redis | 約 1 ms，大家共用 | 多一個服務要維護 |
| 資料庫的 materialized view | 看查詢 | 適合報表，定時重新計算 |

程式記憶體的快取一定要設**數量上限**，不然會一直長到當掉。適合很少改變的東西，例如設定、匯率，並接受每台伺服器有幾秒的差異。

## 檢查清單

- [ ] 每個 key 都有過期時間
- [ ] 更新資料的**每一個地方**都有刪快取（包含後台、排程、直接改資料庫）
- [ ] 關掉 Redis，網站還能用，只是比較慢
- [ ] 熱門的 key 過期時，資料庫沒有突然暴增
- [ ] [監控](/devops/monitoring)命中率。低於一半的話，這個快取可能不值得

## 參考資料

- 本篇的程式和數字用 Redis 7.0、`redis` 套件 6.4、Node 22 在本機測試
- [Redis 用法與功能介紹](/database/redis)
- [HTTP 快取：Cache-Control、ETag 與檔名雜湊](/frontend/http-caching)
- [限流](/devops/rate-limiting)

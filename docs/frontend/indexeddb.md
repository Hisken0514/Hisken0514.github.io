---
title: IndexedDB 實務：用 Dexie 存草稿和離線資料
date: 2026-12-25
tags: [indexeddb, dexie, idb, 離線, offline, 草稿, uselivequery, storage, quota, persist, localstorage, transaction]
summary: 資料超過幾 MB、要查詢、或要存檔案時用 IndexedDB，搭配 Dexie 寫起來像一般的資料庫。交易裡不要等 fetch，布林值不能當索引，改結構時要考慮使用者還開著舊的分頁。瀏覽器可能清掉這些資料，所以不能當成唯一的一份。
decideTitle: 決策速查：要存在哪裡？
decide:
  - { q: "主題、語言等小設定", a: "localStorage" }
  - { q: "幾百筆以上的清單、離線資料", a: "IndexedDB" }
  - { q: "圖片、檔案", a: "IndexedDB，可以直接存 File、Blob" }
  - { q: "JS、CSS、模型檔這類有網址的檔案", a: "Service Worker 的 Cache Storage" }
  - { q: "登入 token", a: "都不要，用 HttpOnly Cookie" }
---

# IndexedDB 實務：用 Dexie 存草稿和離線資料

各種儲存方式的完整比較見[前端儲存與 Cookie 安全](/frontend/storage-and-cookie-security)，這篇只講 IndexedDB 怎麼用。

| | localStorage | IndexedDB |
|---|---|---|
| 容量 | 測試到約 5 MB 就 `QuotaExceededError` | 依硬碟空間，測試環境可用 10 GB |
| 能存什麼 | 只有字串 | 物件、`Date`、`Map`、`File`、`Blob`、`ArrayBuffer` |
| 查詢 | ❌ 全部讀出來自己找 | ✅ 索引、範圍、排序 |
| 會不會卡住畫面 | 會，同步執行 | 不會，非同步 |

## 一、用 Dexie

原生的 API 是舊式的事件寫法，查一筆資料要十幾行。用 Dexie 包起來：

```bash
npm install dexie dexie-react-hooks
```

```ts
// src/db.ts
import Dexie, { type EntityTable } from 'dexie'

export type Draft = {
  id: string
  title: string
  body: string
  updatedAt: Date
  synced: 0 | 1
}

export const db = new Dexie('notes') as Dexie & { drafts: EntityTable<Draft, 'id'> }

db.version(1).stores({
  drafts: 'id, updatedAt, synced',     // 第一個是主鍵，後面是要用來查詢的欄位
})
```

`stores` 只列主鍵和索引，**不是列出所有欄位**。`title`、`body` 照樣會存，只是不能用它們查詢：

```
SchemaError: KeyPath title on object store drafts is not indexed
```

```tsx
import { useLiveQuery } from 'dexie-react-hooks'

function Drafts() {
  const drafts = useLiveQuery(() => db.drafts.orderBy('updatedAt').reverse().limit(20).toArray())
  if (!drafts) return <p>讀取中…</p>
  return <ul>{drafts.map((d) => <li key={d.id}>{d.title}</li>)}</ul>
}
```

`useLiveQuery` 會在資料改變時自動更新畫面，**連另一個分頁新增的也會**。不用自己把資料再存一份到 `useState`。

## 二、離線草稿：先存本機，有網路再送

```ts
export const saveDraft = (title: string, body: string) =>
  db.drafts.add({
    id: crypto.randomUUID(),
    title,
    body,
    updatedAt: new Date(),
    synced: 0,
  })

export async function syncDrafts() {
  const pending = await db.drafts.where('synced').equals(0).toArray()
  for (const d of pending) {
    const res = await fetch(`/api/drafts/${d.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(d),
    })
    if (!res.ok) continue

    // 送出途中又改過的，不要標成已同步
    await db.drafts
      .where('id').equals(d.id)
      .and((x) => +x.updatedAt === +d.updatedAt)
      .modify({ synced: 1 })
  }
}

window.addEventListener('online', syncDrafts)
```

`id` 用 UUID，不要用 Dexie 的自動編號（`++id`）。離線時每台裝置都會從 1 開始編，同步到伺服器就會互相覆蓋。

最後那個 `.and()` 也很重要：請求還在路上時，使用者可能又改了內容。少了它，新的修改會被標成「已同步」，永遠不會送出去。

`online` 事件不一定可靠（連上 Wi-Fi 但沒有網路也會觸發），打開網頁時、每隔一段時間也要試一次。

## 三、交易裡不要等別的東西

好幾個動作要「一起成功、一起失敗」時，包在交易裡。中途丟出例外就全部取消：

```ts
await db.transaction('rw', db.drafts, async () => {
  await db.drafts.add(a)
  await db.drafts.add(b)      // 這裡失敗的話，a 也不會存進去
})
```

::: danger 交易裡 await fetch，交易就提早結束了
```ts
await db.transaction('rw', db.drafts, async () => {
  await db.drafts.add(a)
  await fetch('/api/log')     // ❌
  await db.drafts.add(b)
})
// PrematureCommitError: Transaction committed too early.
```

IndexedDB 的交易**一沒有事情做就自動送出**，不會等你的網路請求。測試的結果是：程式收到錯誤，但 `a` 和 `b` **都已經存進去了**。看到錯誤就重試，可能會存成兩份。
:::

先把需要的資料抓好，再開始交易。`setTimeout`、讀檔、加密也都不能放在裡面。

## 四、索引的坑

### 布林值不能當索引

`true` 和 `false` 不是合法的索引值。**存得進去，但索引裡沒有它**：

```ts
await db.todos.bulkAdd([
  { title: 'a', done: true },
  { title: 'b', done: false },
  { title: 'c', done: 1 },
  { title: 'd', done: 0 },
])
await db.todos.count()                    // 4
await db.todos.orderBy('done').toArray()  // 只有 c 和 d，a 和 b 不見了
```

沒有任何錯誤，只是資料變少。所以上面的 `synced` 型別是 `0 | 1`。`null` 和 `undefined` 也一樣不會進索引。

### 用索引排序，不要全部讀出來

一萬筆裡找最新的 20 筆：

| 做法 | 時間 |
|---|---|
| `orderBy('updatedAt').reverse().limit(20)` | 0.7 ms |
| `toArray()` 全部讀出來，再用 JS 排序 | 223 ms |

## 五、改結構：使用者可能還開著舊的分頁

加索引、加資料表都要升版本。**舊的版本留著不要刪**，這樣從任何一版都能升上來：

```ts
db.version(1).stores({ drafts: 'id, updatedAt, synced' })
db.version(2)
  .stores({ drafts: 'id, updatedAt, synced, tag' })
  .upgrade((tx) =>
    tx.table('drafts').toCollection().modify((d) => { d.tag = '未分類' }),
  )
```

同一個網站的所有分頁共用一個資料庫。使用者在新分頁打開新版網站，**舊分頁還連著舊版的資料庫**：

| | 會發生什麼 |
|---|---|
| 原生 API、`idb` | 新分頁一直等，畫面停在載入中，直到舊分頁關閉 |
| Dexie | 舊分頁自動斷開，新分頁正常升級 |

用原生 API 的話，要監聽 `versionchange` 事件，收到就關閉連線。

反過來，網站**退回舊版**時，瀏覽器裡的資料庫已經是新版：

```
VersionError: The requested version (1) is less than the existing version (2).
```

這是原生 API 的行為。所以改結構時只加東西、不要刪東西，舊版的程式也要能讀新版的資料，道理和[資料庫的 migration](/database/online-schema-change) 一樣。

## 六、一次寫很多筆

| 寫入一萬筆 | 時間 |
|---|---|
| 一筆一筆 `add` | 6,151 ms |
| `bulkAdd` | **436 ms** |

每次 `add` 都是一個獨立的交易，花的時間大部分在開關交易。

## 七、資料會不見

瀏覽器把這些資料當成「盡量保留」，硬碟空間不足時會整個網站一起清掉。使用者清除瀏覽紀錄、用無痕視窗、換一台裝置，資料也都不在。Safari 還會清掉一段時間沒有互動的網站資料。

```ts
const { usage, quota } = await navigator.storage.estimate()   // 用了多少、還能用多少
const ok = await navigator.storage.persist()                  // 請求不要自動清除，不一定會答應
```

所以 IndexedDB 適合放：

- ✅ 伺服器上還有一份的資料（快取、離線瀏覽）
- ✅ 還沒送出的草稿，但要盡快同步
- ❌ 只存在這裡的重要資料。真的沒有伺服器的話，要提供匯出的功能

## 八、安全

- IndexedDB 沒有加密，網頁上的任何 JS 都讀得到。有 [XSS](/frontend/xss-csrf) 就會全部被拿走，所以不要放 token、密碼、身分證字號
- **登出時要清掉**，不然同一台電腦的下一個人看得到：`await db.delete()`
- 用使用者 ID 當資料庫名稱（例如 `notes-123`），避免兩個帳號的資料混在一起

## 檢查清單

- [ ] 交易裡沒有 `fetch`、`setTimeout`
- [ ] 索引欄位沒有布林值
- [ ] 開著舊分頁時，測試過新版本能不能打開
- [ ] 清掉資料後，網站還能正常使用
- [ ] 登出時有刪除

在 DevTools 的 Application → IndexedDB 可以直接看內容，改了資料要按重新整理才會更新。

## 參考資料

- 本篇的行為和數字用 Chromium 159、Dexie 4.4、idb 8 測試；Safari 的清除規則沒有實際測試
- [前端儲存與 Cookie 安全 Header](/frontend/storage-and-cookie-security)
- [Service Worker 與 PWA](/frontend/service-worker-pwa)（離線時頁面本身怎麼載入）

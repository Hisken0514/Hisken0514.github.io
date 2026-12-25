---
title: JavaScript 資料處理：陣列、數字、日期、文字
order: 2
date: 2026-12-25
tags: [javascript, 陣列, map, set, groupby, reduce, 日期, 時區, temporal, intl, 浮點數, emoji]
summary: 重複查找用 Map 或 Set，不要在迴圈裡 includes。金額用整數（分）計算。日期最容易錯的是時區：只有日期的字串會被當成 UTC，沒寫時區的日期時間才是當地時間。
decideTitle: 決策速查：這個要怎麼寫？
decide:
  - { q: "用 id 找資料，要找很多次", a: "先轉成 Map" }
  - { q: "依欄位分組", a: "Object.groupBy" }
  - { q: "金額計算", a: "用整數，最後才除以 100" }
  - { q: "很大的 id（超過 16 位）", a: "用字串，不要用 number" }
  - { q: "只有日期，沒有時間", a: "存字串 2026-12-25，不要轉成 Date" }
  - { q: "顯示金額、日期、相對時間", a: "Intl，不用裝套件" }
---

# JavaScript 資料處理：陣列、數字、日期、文字

> 參照、複製、`toSorted` 這些觀念見 [JavaScript 核心觀念](/languages/javascript/core-concepts)。

## 一、陣列和物件

```js
const orders = [
  { id: 1, user: 'amy', total: 100 },
  { id: 2, user: 'bob', total: 50 },
  { id: 3, user: 'amy', total: 30 },
]
```

| 想做什麼 | 寫法 |
|---|---|
| 分組 | `Object.groupBy(orders, (o) => o.user)` |
| 加總 | `orders.reduce((sum, o) => sum + o.total, 0)` |
| 去重複 | `[...new Set([3, 1, 3])]` → `[3, 1]` |
| 最後一筆 | `orders.at(-1)` |
| 從後面找第一個符合的 | `orders.findLast((o) => o.user === 'amy')` |
| 物件的每個值都處理 | `Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, v * 2]))` |
| 兩個集合的交集、差集 | `a.intersection(b)`、`a.difference(b)`（`Set` 的方法） |

`reduce` 只用在真的要「累積成一個值」時。用它來組物件通常比較難讀，而且很容易寫得很慢。

### 查很多次，先建一份索引

```js
// ❌ 每次都從頭找
for (const line of lines) {
  const product = products.find((p) => p.id === line.productId)
}

// ✅ 先建好 Map，之後每次都是直接拿
const byId = new Map(products.map((p) => [p.id, p]))
for (const line of lines) {
  const product = byId.get(line.productId)
}
```

兩萬筆資料互相比對，實測差很多：

| 寫法 | 時間 |
|---|---|
| 迴圈裡 `arr.includes(id)` | 187 ms |
| `set.has(id)` | **2.3 ms** |
| `reduce((o, [k, v]) => ({ ...o, [k]: v }), {})` | 423 ms |
| `Object.fromEntries(entries)` | **1.3 ms** |

最後兩個的差別在於，展開運算子每一圈都把前面所有的欄位再複製一次。

### Map 還是物件

| | 物件 `{}` | `Map` |
|---|---|---|
| key 的型別 | 只能是字串 | 什麼都可以 |
| 有幾個 | `Object.keys(o).length` | `m.size` |
| 能直接轉 JSON | ✅ | ❌ 會變成 `{}` |
| 適合 | 欄位固定的一筆資料 | 用 id 查找、一直增減的資料 |

## 二、數字

### 小數不準

```js
0.1 + 0.2                 // 0.30000000000000004
0.1 + 0.2 === 0.3         // false
(1.005).toFixed(2)        // '1.00'，不是 1.01
```

所有用二進位浮點數的語言都這樣。**金額用整數**：存「分」或「元」，全部算完才換算顯示。

### 很大的整數也不準

超過 `9007199254740991`（約 16 位數）就會變成別的數字，而且**沒有任何錯誤**：

```js
JSON.parse('{"id":12345678901234567890}').id
// 12345678901234567000   ← 後面幾位不見了
```

資料庫的 `bigint`、雪花演算法的 id 都可能中招。讓後端用**字串**回傳，見 [PostgreSQL 資料型別](/database/postgresql-data-types)。

### 字串轉數字

```js
Number('12px')     // NaN，有問題會被發現
parseInt('12px')   // 12，默默接受
Number('')         // 0 ⚠️ 空的輸入框變成 0
```

用 `Number()`，但空字串要自己先擋。

另一個經典：`['1','2','3'].map(parseInt)` 得到 `[1, NaN, NaN]`。因為 `map` 會多傳索引，被 `parseInt` 當成幾進位。改用 `.map(Number)`。

## 三、日期和時區

`Date` 記的是**一個時間點**，本身沒有時區。出錯都發生在「文字」和「時間點」互相轉換時：

| 寫法（電腦在台灣） | 得到 |
|---|---|
| `new Date('2026-12-25')` | 當成 **UTC**，也就是台灣 12/25 **08:00** |
| `new Date('2026-12-25T00:00')` | 當成當地時間，12/25 00:00 |
| `new Date(2026, 12, 25)` | **2027 年 1 月** 25 日，月份從 0 開始 |

第一個在美洲會變成前一天晚上，畫面顯示 12/24。

反過來，把日期轉成文字也會少一天：

```js
const d = new Date('2026-12-25T00:00+08:00')
d.toISOString().slice(0, 10)     // '2026-12-24' ❌ 變成 UTC 了

// ✅ 指定時區。瑞典的格式剛好是 YYYY-MM-DD
new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Taipei' }).format(d)
// '2026-12-25'
```

### 怎麼存、怎麼傳

| 資料 | 格式 | 例子 |
|---|---|---|
| 某個時間點（建立時間、log） | UTC 的 ISO 字串 | `2026-12-24T16:00:00Z` |
| 只有日期（生日、到期日） | `YYYY-MM-DD` 字串，**不要轉成 Date** | `2026-12-25` |
| 未來的當地時間（會議） | 當地時間 + 時區名稱 | `2027-03-01T09:00` + `Asia/Taipei` |

### Temporal：新的日期 API

`Date` 的設計問題太多，現在有取代它的 `Temporal`，把「日期」「時間」「時區」分成不同的型別：

```js
const d = Temporal.PlainDate.from('2026-01-31')
d.add({ months: 1 }).toString()        // '2026-02-28'（Date 會變成 3/3）

Temporal.PlainDate.from('2026-12-25').until('2027-01-01').days   // 7

Temporal.Instant.from('2026-12-24T18:00Z')
  .toZonedDateTimeISO('Asia/Taipei')
  .toPlainDate().toString()            // '2026-12-25'
```

Chrome 144、Firefox 139、Safari 27.3 起支援。Safari 才剛加入，Node.js 22 也還沒有，正式網站目前要搭配 polyfill（`temporal-polyfill`）。

## 四、顯示格式：Intl

不用裝套件，瀏覽器和 Node.js 都內建：

```js
new Intl.NumberFormat('zh-TW', {
  style: 'currency', currency: 'TWD', maximumFractionDigits: 0,
}).format(1234567)                      // '$1,234,567'

new Intl.DateTimeFormat('zh-TW', {
  dateStyle: 'full', timeStyle: 'short', timeZone: 'Asia/Taipei',
}).format(new Date('2026-12-24T18:00Z'))
// '2026年12月25日 星期五 凌晨2:00'

new Intl.RelativeTimeFormat('zh-TW', { numeric: 'auto' }).format(-1, 'day')
// '昨天'
```

伺服器和使用者的時區不同，所以 `timeZone` 要明確寫出來。

### 排序

```js
[10, 2, 1].sort()                       // [1, 10, 2] ❌ 當成文字比較
[10, 2, 1].toSorted((a, b) => a - b)    // [1, 2, 10] ✅

const collator = new Intl.Collator('zh-TW', { numeric: true })
['item10', 'item2', 'item1'].toSorted(collator.compare)
// ['item1', 'item2', 'item10']
```

中文用 `Intl.Collator('zh-TW')` 會照筆畫排：丁、王、李、陳。

## 五、文字

```js
'😀'.length                    // 2，不是 1
[...'😀'].length               // 1
[...'👨‍👩‍👧'].length               // 5，一個家庭 emoji 是好幾個字組成的
```

`length` 算的不是「看到幾個字」。要限制使用者輸入的字數、或從中間截斷時，用 `Intl.Segmenter`：

```js
const seg = new Intl.Segmenter('zh-TW', { granularity: 'grapheme' })
const chars = [...seg.segment('👨‍👩‍👧好')].map((s) => s.segment)
chars.length                   // 2
chars.slice(0, 1).join('')     // 截斷也不會變成亂碼
```

`'a-b-c'.replace('-', '+')` 只換**第一個**，全部要換用 `replaceAll`。

## 參考資料

- 瀏覽器支援：MDN browser-compat-data 8.1.14
- 以上結果在 Node.js 22 執行，`Temporal` 在 Chromium 159 執行
- [JavaScript 核心觀念](/languages/javascript/core-concepts)

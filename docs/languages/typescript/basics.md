---
title: TypeScript 基本語法
order: 1
date: 2026-12-15
tags: [typescript, ts, type, interface, generics, union, narrowing]
summary: TypeScript 就是在 JavaScript 上加「型別標註」，讓編輯器在寫的時候就抓出錯誤。核心只有幾件事：基本型別、物件型別（type / interface）、聯合型別加型別縮小、泛型，以及內建的工具型別。
decideTitle: 決策速查：這種情況用什麼？
decide:
  - { q: "描述物件的形狀", a: "interface 或 type" }
  - { q: "值只能是幾個固定字串", a: "聯合型別 'a' | 'b'" }
  - { q: "不知道是什麼型別", a: "unknown（不要用 any）" }
  - { q: "同一段邏輯適用多種型別", a: "泛型 <T>" }
  - { q: "某個型別的欄位全部變選填", a: "Partial<T>" }
---

# TypeScript 基本語法

## 一、TypeScript 是什麼

```ts
// JavaScript：執行時才發現錯
function getLength(text) {
  return text.length
}
getLength(123) // undefined，不會報錯

// TypeScript：寫的時候就紅線
function getLength(text: string) {
  return text.length
}
getLength(123) // ❌ 類型 'number' 的引數不可指派給類型 'string' 的參數
```

| | JavaScript | TypeScript |
|---|---|---|
| 型別 | 執行時才知道 | 寫的時候就檢查 |
| 執行 | 瀏覽器、Node 直接跑 | 先編譯成 JavaScript（或由 Vite 等工具處理）；Node.js 22.18 以後可以直接 `node app.ts` |
| 錯誤 | 使用者遇到才發現 | 編輯器紅線、建置失敗 |
| 補全 | 有限 | 完整的自動補全和重構 |

參照、閉包、`this` 這些 JavaScript 本身的觀念，見 [JavaScript 核心觀念](/languages/javascript/core-concepts)。

> 重點：型別只存在於開發階段，**編譯後全部消失**。TypeScript 不會在執行時幫你檢查 API 回來的資料。

```bash
npm install -D typescript
npx tsc --init          # 產生 tsconfig.json
npx tsc                 # 編譯
npx tsc --noEmit        # 只檢查型別，不產生檔案（CI 常用）
```

## 二、基本型別

```ts
let name: string = '小明'
let age: number = 30           // 整數、小數都是 number
let isAdmin: boolean = false
let nothing: null = null
let notSet: undefined = undefined
let big: bigint = 100n
let id: symbol = Symbol('id')
```

### 型別推論：大部分時候不用自己寫

```ts
let name = '小明'      // 自動推論成 string
name = 123             // ❌ 不能把 number 指派給 string

const role = 'admin'   // const 會推論成字面值型別 'admin'
```

::: tip 什麼時候要自己寫型別
- 函式的**參數**（推論不出來）
- 函式的**回傳值**（建議寫，避免不小心改變回傳型別）
- 變數一開始沒有值，或值的型別比初始值更廣時
- 其他交給推論就好
:::

### 陣列和元組

```ts
let tags: string[] = ['ts', 'react']
let scores: Array<number> = [90, 85]      // 和 number[] 一樣

// 元組（tuple）：固定長度、每個位置型別固定
let point: [number, number] = [10, 20]
let entry: [string, number] = ['age', 30]

// React 的 useState 回傳的就是元組
const [count, setCount] = useState(0)
```

### 特殊型別

| 型別 | 意思 | 什麼時候用 |
|---|---|---|
| `any` | 關掉型別檢查，什麼都可以 | **盡量不要用**，等於放棄 TypeScript |
| `unknown` | 不知道是什麼，用之前**必須先檢查** | 外部資料、`catch` 的錯誤、JSON.parse 的結果 |
| `void` | 沒有回傳值 | 函式不回傳東西 |
| `never` | 不可能發生 | 一定會丟錯的函式、窮舉檢查 |

```ts
let a: any = 'hello'
a.foo.bar()            // ✅ 編譯通過，執行時爆炸

let u: unknown = 'hello'
u.toUpperCase()        // ❌ 要先確認型別
if (typeof u === 'string') {
  u.toUpperCase()      // ✅
}
```

## 三、物件型別：type 和 interface

```ts
// interface
interface User {
  id: number
  name: string
  email?: string            // ? = 選填
  readonly createdAt: Date  // 唯讀，建立後不能改
}

// type（型別別名）
type Product = {
  id: number
  title: string
  price: number
}

const user: User = { id: 1, name: '小明', createdAt: new Date() }
user.createdAt = new Date()   // ❌ 唯讀屬性
```

### type 和 interface 怎麼選

| | `interface` | `type` |
|---|---|---|
| 描述物件 | ✅ | ✅ |
| 聯合型別 `'a' \| 'b'` | ❌ | ✅ |
| 元組、函式型別 | 可以但不直覺 | ✅ |
| 擴充 | `extends` | `&`（交集） |
| 同名自動合併 | ✅（可以擴充第三方型別） | ❌ 會報錯 |

> 實務上：**物件用哪個都可以，團隊統一就好**；需要聯合型別、元組時用 `type`。

```ts
// 擴充
interface Admin extends User {
  permissions: string[]
}

type AdminT = User & { permissions: string[] }
```

### 索引簽章：key 不固定的物件

```ts
const scores: Record<string, number> = { 小明: 90, 小華: 85 }

// 等同於
const scores2: { [name: string]: number } = { 小明: 90 }
```

## 四、聯合型別與字面值型別

```ts
// 值只能是這幾個
type Status = 'idle' | 'loading' | 'success' | 'error'

let s: Status = 'loading'
s = 'done'             // ❌ 不在清單裡

// 多種型別擇一
function format(id: string | number) {
  return `#${id}`
}
```

### 型別縮小（narrowing）

聯合型別要先「縮小」到確定是哪一種，才能用那個型別的方法：

```ts
function printId(id: string | number) {
  if (typeof id === 'string') {
    console.log(id.toUpperCase())   // 這裡 id 是 string
  } else {
    console.log(id.toFixed(2))      // 這裡 id 是 number
  }
}
```

| 縮小方式 | 範例 | 適合 |
|---|---|---|
| `typeof` | `typeof x === 'string'` | 基本型別 |
| `instanceof` | `err instanceof Error` | 類別實例 |
| `in` | `'email' in user` | 判斷物件有沒有某個屬性 |
| 等號比較 | `x === null` | 排除 null / undefined |
| 判別欄位 | `res.status === 'success'` | 判別聯合（見下面） |
| 自訂型別守衛 | `function isUser(x): x is User` | 複雜的判斷 |

### 判別聯合（discriminated union）

每種狀態都有一個共同欄位（例如 `status`）當作標籤，TypeScript 依標籤自動縮小：

```ts
type Result =
  | { status: 'loading' }
  | { status: 'success'; data: string[] }
  | { status: 'error'; message: string }

function render(r: Result) {
  switch (r.status) {
    case 'loading':
      return '載入中…'
    case 'success':
      return r.data.join(', ')     // ✅ 這裡才有 data
    case 'error':
      return r.message             // ✅ 這裡才有 message
  }
}
```

::: tip 用 never 做窮舉檢查
在 `switch` 最後加 `default`，以後新增狀態卻忘了處理時，編譯就會報錯：

```ts
default: {
  const _exhaustive: never = r
  return _exhaustive
}
```
:::

## 五、函式

```ts
// 參數和回傳值
function add(a: number, b: number): number {
  return a + b
}

// 箭頭函式
const multiply = (a: number, b: number): number => a * b

// 選填參數、預設值
function greet(name: string, greeting = '你好', suffix?: string) {
  return `${greeting}，${name}${suffix ?? ''}`
}

// 其餘參數
function sum(...nums: number[]) {
  return nums.reduce((a, b) => a + b, 0)
}

// 沒有回傳值
function log(msg: string): void {
  console.log(msg)
}

// 非同步函式回傳 Promise
async function fetchUser(id: number): Promise<User> {
  const res = await fetch(`/api/users/${id}`)
  return res.json()
}
```

### 函式型別

```ts
type Handler = (event: MouseEvent) => void

const onClick: Handler = (e) => {
  console.log(e.clientX)   // e 自動推論成 MouseEvent
}
```

## 六、泛型（Generics）

讓同一段程式適用多種型別，又不失去型別資訊：

```ts
// ❌ 用 any：回傳值的型別資訊不見了
function first(arr: any[]): any {
  return arr[0]
}

// ✅ 用泛型：傳什麼型別進來，就回傳什麼型別
function first<T>(arr: T[]): T | undefined {
  return arr[0]
}

const n = first([1, 2, 3])        // number | undefined
const s = first(['a', 'b'])       // string | undefined
```

### 泛型型別

```ts
// API 回應格式共用，data 的型別依情況不同
type ApiResponse<T> = {
  success: boolean
  data: T
  message?: string
}

type UserRes = ApiResponse<User>
type ListRes = ApiResponse<Product[]>
```

### 泛型限制（extends）

```ts
// T 至少要有 id 屬性
function findById<T extends { id: number }>(items: T[], id: number): T | undefined {
  return items.find((item) => item.id === id)
}

// keyof：K 只能是 T 的 key
function getValue<T, K extends keyof T>(obj: T, key: K): T[K] {
  return obj[key]
}
getValue(user, 'name')    // ✅ string
getValue(user, 'age')     // ❌ User 沒有 age
```

## 七、工具型別（Utility Types）

TypeScript 內建，從現有型別產生新型別，不用重寫：

```ts
interface User {
  id: number
  name: string
  email: string
  password: string
}
```

| 工具型別 | 作用 | 結果 |
|---|---|---|
| `Partial<User>` | 全部變**選填** | `{ id?: number; name?: string; ... }` |
| `Required<User>` | 全部變**必填** | 去掉所有 `?` |
| `Readonly<User>` | 全部變**唯讀** | 加上 `readonly` |
| `Pick<User, 'id' \| 'name'>` | **只留**指定欄位 | `{ id: number; name: string }` |
| `Omit<User, 'password'>` | **拿掉**指定欄位 | 沒有 `password` 的 User |
| `Record<K, V>` | key 是 K、值是 V 的物件 | `Record<string, number>` |
| `Exclude<A, B>` | 從聯合型別 A 拿掉 B | `Exclude<Status, 'idle'>` |
| `Extract<A, B>` | 從 A 只留符合 B 的 | |
| `NonNullable<T>` | 拿掉 `null` 和 `undefined` | |
| `ReturnType<typeof fn>` | 函式的回傳型別 | |
| `Parameters<typeof fn>` | 函式的參數型別（元組） | |
| `Awaited<T>` | 解開 Promise | `Awaited<Promise<User>>` → `User` |

```ts
// 更新使用者：只能改部分欄位
function updateUser(id: number, changes: Partial<Omit<User, 'id'>>) {}

// 回傳給前端：拿掉密碼
type PublicUser = Omit<User, 'password'>
```

## 八、其他常用語法

### 型別斷言（as）

「我比 TypeScript 更清楚這是什麼型別」。**只是告訴編譯器，不會真的轉換或檢查**：

```ts
const input = document.getElementById('email') as HTMLInputElement
input.value

const data = JSON.parse(text) as User   // ⚠️ 不會驗證內容，資料不對執行時才爆
```

### 非 null 斷言（!）

```ts
const el = document.getElementById('app')!   // 確定不是 null
```

::: warning as 和 ! 要少用
它們都是「叫 TypeScript 不要檢查」。用多了等於回到 JavaScript。
能用型別縮小（`if (el)`）就不要用斷言。
:::

### 可選串連與空值合併

```ts
const city = user.address?.city          // address 是 undefined 就回 undefined，不會報錯
const name = user.nickname ?? '匿名'     // 只有 null / undefined 才用預設值
const count = input || 0                 // ⚠️ 0、''、false 也會被換掉
```

### as const

```ts
const ROLES = ['admin', 'editor', 'viewer'] as const
type Role = (typeof ROLES)[number]       // 'admin' | 'editor' | 'viewer'

const config = { mode: 'dark', size: 14 } as const
config.mode = 'light'                    // ❌ 唯讀
```

### satisfies

檢查值符合某個型別，但**保留更精確的推論**：

```ts
type Theme = Record<string, string>

const colors = {
  primary: '#c2410c',
  text: '#2b2620',
} satisfies Theme

colors.primary        // ✅ 推論保留，打錯 key 會報錯
colors.foo            // ❌ 不存在
```

### enum 和聯合型別

```ts
// enum：會產生額外的 JavaScript 程式碼
enum Direction {
  Up = 'UP',
  Down = 'DOWN',
}

// 聯合型別：編譯後完全消失（較推薦）
type Direction2 = 'UP' | 'DOWN'
```

> 現在多數專案偏好**字串聯合型別**或 `as const` 物件，比 enum 輕量、行為更好預測。

::: warning 用 Node.js 直接執行 .ts 時不能有 enum
Node.js 只是把型別拿掉，不會真的編譯。`enum` 和下面的「參數屬性」會產生程式碼，就會出現：

```
SyntaxError [ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX]:
TypeScript enum is not supported in strip-only mode
```

在 `tsconfig.json` 加上 `"erasableSyntaxOnly": true`，寫的時候就會提醒。
:::

### 類別

```ts
class Counter {
  private count = 0                 // 只有類別內部能用
  constructor(public readonly name: string) {}   // 參數屬性：直接變成欄位

  increment(): number {
    return ++this.count
  }
}

const c = new Counter('clicks')
c.name          // ✅
c.count         // ❌ private
```

## 九、常見錯誤訊息

| 錯誤訊息（節錄） | 意思 | 常見解法 |
|---|---|---|
| 類型 'X' 不可指派給類型 'Y' | 型別不符 | 檢查值，或修正型別定義 |
| 物件可能為 'undefined' | 可能沒有值 | 用 `?.`、`if` 檢查、給預設值 |
| 類型 'X' 上不存在屬性 'Y' | 這個型別沒有這個欄位 | 型別定義漏了，或要先縮小型別 |
| 隱含具有 'any' 類型 | 參數沒寫型別 | 補上型別 |
| 找不到模組 'X' 的宣告檔 | 套件沒有型別 | 裝 `@types/X`，或自己寫 `.d.ts` |

## 參考資料

- [TypeScript 官方手冊（Handbook）](https://www.typescriptlang.org/docs/handbook/intro.html)
- [TypeScript：Utility Types](https://www.typescriptlang.org/docs/handbook/utility-types.html)
- [TypeScript Playground（線上試寫）](https://www.typescriptlang.org/play)
- [TypeScript 實務應用](/languages/typescript/practical)
- [TypeScript 進階型別](/languages/typescript/advanced-types)

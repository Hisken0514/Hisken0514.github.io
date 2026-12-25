---
title: TypeScript 進階型別：讓錯誤在編譯時就出現
date: 2026-12-25
order: 3
tags: [typescript, mapped-types, conditional-types, infer, branded-types, template-literal-types, generics, noinfer, omit]
summary: 進階型別的目的只有一個：把「執行時才會壞」變成「打字時就有紅線」。最實用的是品牌型別（不同的 ID 不能混用）、mapped type（從一個型別產生另一個）、樣板字串型別。寫給很多人用的共用函式才值得，一般的程式碼不要用。
decideTitle: 決策速查：該用哪一招？
decide:
  - { q: "userId 和 orderId 都是 string，怕傳錯", a: "品牌型別（branded type）" }
  - { q: "從資料型別產生表單錯誤、setter 的型別", a: "mapped type" }
  - { q: "Omit 之後聯合型別的欄位不見了", a: "改用會分配的 DistributiveOmit" }
  - { q: "事件名稱和內容要對得上", a: "一張事件對應表 + 泛型" }
  - { q: "自己都要想很久才看得懂", a: "不要用，寫簡單一點或直接用套件" }
---

# TypeScript 進階型別：讓錯誤在編譯時就出現

先看過 [TypeScript 基本語法](/languages/typescript/basics)的泛型、`keyof`、工具型別再看這篇。範例都用 TypeScript 7.1 檢查過。

## 一、品牌型別：都是 string，但不能混用

```ts
function getOrders(userId: string) { … }

getOrders(orderId)        // 傳錯了，但兩個都是 string，完全沒有提醒
```

在型別上貼一個標籤，執行時什麼都不會多出來：

```ts
declare const brand: unique symbol
type Brand<T, B extends string> = T & { readonly [brand]: B }

type UserId = Brand<string, 'UserId'>
type OrderId = Brand<string, 'OrderId'>

function getOrders(id: UserId) { … }

getOrders(orderId)
// 錯誤：Argument of type 'OrderId' is not assignable to parameter of type 'UserId'.
getOrders('u_1')          // 一般字串也不行
```

一般字串要變成 `UserId`，只能經過你指定的入口，剛好可以順便檢查：

```ts
function toUserId(s: string): UserId {
  if (!/^u_/.test(s)) throw new Error('不是使用者編號')
  return s as UserId
}
```

很適合用在：各種 ID、金額的單位（元、分）、已經檢查過的 email、已經[清理過的 HTML](/frontend/xss-csrf)。`Zod` 有內建：`z.string().brand<'UserId'>()`。

## 二、mapped type：從一個型別產生另一個

```ts
type User = { id: number; name: string; email: string }

// 每個欄位都可以有一個錯誤訊息
type FormErrors<T> = { [K in keyof T]?: string }

// 用 as 改名字：name → setName
type Setters<T> = {
  [K in keyof T as `set${Capitalize<string & K>}`]: (value: T[K]) => void
}
// Setters<{ name: string }> = { setName: (value: string) => void }

// 用 as + never 篩選：只留下字串欄位
type OnlyStrings<T> = {
  [K in keyof T as T[K] extends string ? K : never]: T[K]
}
// OnlyStrings<User> = { name: string; email: string }
```

原本的型別加了欄位，產生出來的會跟著變，**不用維護兩份**。

其他小工具：

```ts
type Mutable<T> = { -readonly [K in keyof T]: T[K] }              // 拿掉 readonly
type RequireKeys<T, K extends keyof T> = T & Required<Pick<T, K>> // 某幾個欄位改成必填
```

## 三、最常踩到的坑：Omit 遇到聯合型別

```ts
type Shape =
  | { kind: 'circle'; r: number; id: string }
  | { kind: 'rect'; w: number; h: number; id: string }

type NewShape = Omit<Shape, 'id'>
// 你以為：兩種形狀各自少了 id
// 實際上：{ kind: 'circle' | 'rect' }   ← r、w、h 全部不見了

const s: NewShape = { kind: 'circle', r: 1 }
// 錯誤：'r' does not exist in type 'Omit<Shape, "id">'.
```

`Omit`、`Pick` 會先把聯合型別當成**一個整體**，只看大家都有的欄位。要讓它一個一個處理，包一層條件型別：

```ts
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never

const s: DistributiveOmit<Shape, 'id'> = { kind: 'circle', r: 1 }     // ✅
```

React 元件的 props 是[判別聯合](/languages/typescript/basics)、又想拿掉其中一個 prop 時，一定會遇到。

## 四、條件型別和 infer

`T extends X ? A : B` 是型別的三元運算子，`infer` 是「把中間那塊抓出來」：

```ts
type ItemOf<T> = T extends readonly (infer U)[] ? U : never

const ROLES = ['admin', 'editor'] as const
type Role = ItemOf<typeof ROLES>          // 'admin' | 'editor'
```

常用的都有內建了，不用自己寫：`Awaited<T>`、`ReturnType<T>`、`Parameters<T>`。

上一節的 `T extends unknown ? …` 能拆開聯合型別，是因為條件型別遇到聯合會**一個一個代進去**再合起來。不想要這個行為時，兩邊都包一層 `[ ]`：

```ts
type IsString<T> = T extends string ? 'yes' : 'no'
type A = IsString<string | number>          // 'yes' | 'no'   ← 各算一次

type IsStringStrict<T> = [T] extends [string] ? 'yes' : 'no'
type B = IsStringStrict<string | number>    // 'no'
```

## 五、樣板字串型別：檢查網址參數

型別也可以拆字串。讓「網址裡有哪些參數」和「你有沒有給」對得起來：

```ts
type Params<P extends string> =
  P extends `${string}:${infer Name}/${infer Rest}`
    ? { [K in Name]: string } & Params<`/${Rest}`>
    : P extends `${string}:${infer Name}`
      ? { [K in Name]: string }
      : unknown

function buildPath<P extends string>(path: P, params: Params<P>): string {
  return path.replace(/:(\w+)/g, (_, key) =>
    encodeURIComponent((params as Record<string, string>)[key]))
}

buildPath('/orders/:orderId/items/:itemId', { orderId: '42', itemId: 'a b' })
// → /orders/42/items/a%20b

buildPath('/orders/:orderId/items/:itemId', { orderId: '42' })
// 錯誤：少了 itemId
```

React Router、tRPC、Hono 的路由提示都是這樣做出來的。知道原理就好，自己的專案直接用它們。

## 六、事件對應表：名稱和內容一定對得上

```ts
type Events = {
  login: { userId: string }
  logout: undefined
  'order:paid': { orderId: string; amount: number }
}

class Bus<E extends object> {
  private handlers = new Map<keyof E, Set<(payload: never) => void>>()

  on<K extends keyof E>(type: K, fn: (payload: E[K]) => void) {
    const set = this.handlers.get(type) ?? new Set()
    set.add(fn as (payload: never) => void)
    this.handlers.set(type, set)
    return () => { set.delete(fn as (payload: never) => void) }     // 取消訂閱
  }

  // 內容是 undefined 的事件，不用傳第二個參數
  emit<K extends keyof E>(type: K, ...args: E[K] extends undefined ? [] : [payload: E[K]]) {
    this.handlers.get(type)?.forEach((fn) => (fn as (p: unknown) => void)(args[0]))
  }
}

const bus = new Bus<Events>()
bus.on('order:paid', (p) => p.amount.toFixed(2))      // p 的型別自動推出來
bus.emit('logout')                                     // ✅
bus.emit('login')                                      // 錯誤：少了內容
bus.on('order:pay', () => {})                          // 錯誤：打錯名稱
```

WebSocket 訊息、`postMessage`、Worker 之間的溝通都適合這樣定義一份共用的對應表。但要記得**型別只管自己寫的程式**，從網路收進來的資料還是要用 [Zod](/languages/typescript/practical) 檢查。

## 七、讓泛型推得更準

```ts
// NoInfer：這個參數不參與推論，只拿來檢查
function select<T extends string>(options: T[], initial: NoInfer<T>) { … }
select(['a', 'b'], 'c')          // 錯誤 ✅。不加 NoInfer 的話，T 會變成 'a' | 'b' | 'c' 而放行

// const 型別參數：呼叫的人不用寫 as const
function tuple<const T extends readonly unknown[]>(x: T) { return x }
tuple(['a', 1])                  // readonly ['a', 1]，而不是 (string | number)[]
```

斷言函式可以把「檢查完就一定有值」告訴 TypeScript：

```ts
function assertDefined<T>(value: T, message: string): asserts value is NonNullable<T> {
  if (value == null) throw new Error(message)
}

assertDefined(token, '沒有登入')
token.toUpperCase()              // 這行之後 token 就不是 undefined 了
```

## 八、TypeScript 擋不住的

| 情況 | 會怎樣 |
|---|---|
| 先存成變數再傳，多了欄位 | 不會報錯。只有**直接寫物件字面值**時才檢查多餘的欄位 |
| `Object.keys(user)` | 回傳 `string[]`，不是 `('id' \| 'name')[]`。因為執行時物件可能真的有更多欄位 |
| `as` 斷言 | 你說了算，錯了執行時才爆 |
| API、`JSON.parse` 的資料 | 型別是你宣告的，不是真的檢查過 |
| `arr[5]` 超出範圍 | 預設不提醒，要開 `noUncheckedIndexedAccess` |

## 九、什麼時候不該用

這些技巧寫起來有成就感，但維護的人（包括半年後的自己）要付出代價：

- **共用的函式庫、很多人呼叫的函式** ✅ 寫的人辛苦一次，用的人輕鬆很多次
- **只有一個地方會用** ❌ 直接寫清楚的型別
- **錯誤訊息變得看不懂** ❌ 使用者打錯一個字，卻看到二十行的型別展開
- **編輯器變慢** ❌ 遞迴型別層數太多，提示會卡

寫了複雜的型別，就要像程式一樣有測試。Vitest 可以測型別：

```ts
import { expectTypeOf, test } from 'vitest'

test('Setters 產生正確的名稱', () => {
  expectTypeOf<Setters<{ name: string }>>()
    .toEqualTypeOf<{ setName: (value: string) => void }>()
})
```

「應該要報錯」的情況用 `// @ts-expect-error`：下一行**沒有**報錯的話，它自己會報錯。

## 參考資料

- 本篇的範例和錯誤訊息都用 TypeScript 7.1.2（`strict`）檢查過
- [TypeScript 基本語法](/languages/typescript/basics)
- [TypeScript 實務應用](/languages/typescript/practical)
- [前端測試](/frontend/testing)

---
title: JavaScript 核心觀念：參照、相等、閉包、this
order: 1
date: 2026-12-25
tags: [javascript, 參照, 淺複製, 深複製, structuredclone, 閉包, closure, this, 相等, 空值合併, hoisting]
summary: 大部分奇怪的 bug 來自四件事：物件是用參照傳的、|| 會把 0 當成沒有值、函式會記住外面的變數、this 要看怎麼呼叫。
decideTitle: 決策速查：這時候用哪個？
decide:
  - { q: "比較兩個值", a: "===，不要用 ==" }
  - { q: "沒有值時用預設值", a: "??，不要用 ||" }
  - { q: "改物件的其中一個欄位", a: "{ ...obj, name: 新值 }" }
  - { q: "整個複製，包含裡面的物件", a: "structuredClone(obj)" }
  - { q: "把方法當成 callback 傳出去", a: "包一層箭頭函式" }
---

# JavaScript 核心觀念：參照、相等、閉包、this

## 一、物件是用參照傳的

數字、字串、布林值會**複製一份**。物件和陣列不會，變數裡存的是「它在哪裡」：

```js
let a = 1
let b = a
b++                     // a 還是 1

const user = { name: 'amy' }
const same = user
same.name = 'bob'       // user.name 也變成 'bob'
```

比較也是一樣，比的是「是不是同一個」，不是內容：

```js
{ n: 1 } === { n: 1 }   // false，兩個不同的物件
```

React 就是靠這點判斷「有沒有變」。直接改原本的物件，參照沒變，畫面就不會更新，見 [Zustand 的 selector](/frontend/zustand-selectors)。

`const` 只是說「這個變數不能再指向別的東西」，物件的內容還是可以改。

### 複製：淺的和深的

展開運算子只複製**第一層**，裡面的物件還是同一個：

```js
const user = { name: 'amy', addr: { city: '台北' } }
const copy = { ...user }

copy.name = 'bob'            // ✅ user 不受影響
copy.addr.city = '高雄'      // ❌ user.addr.city 也變成高雄了
```

| 做法 | 複製到哪裡 | 限制 |
|---|---|---|
| `{ ...obj }`、`[...arr]` | 第一層 | 裡面的物件是共用的 |
| `structuredClone(obj)` | **全部** | 有函式會丟 `DataCloneError` |
| `JSON.parse(JSON.stringify(obj))` | 全部 | `Date` 變字串、`undefined` 消失、`NaN` 變 `null`、`Map` 變空物件 |

要改很深的欄位時，一路展開下去：

```js
const next = { ...user, addr: { ...user.addr, city: '高雄' } }
```

## 二、相等和「有沒有值」

### 一律用 ===

`==` 會先偷偷轉型再比較，規則沒有人記得住：

```js
0 == ''        // true
0 == '0'       // true
'' == '0'      // false
```

唯一的例外是 `value == null`，可以同時檢查 `null` 和 `undefined`，很多人刻意這樣寫。

`NaN` 不等於任何東西，包括自己，要用 `Number.isNaN(x)`。

### 用 ??，不要用 ||

`||` 會把所有「假值」都換掉，包含 `0` 和空字串：

```js
const qty = 0

qty || 10      // 10 ❌ 使用者明明填了 0
qty ?? 10      // 0  ✅ 只有 null、undefined 才用預設值
```

| 算是假值的只有這些 | 看起來像，其實是真值 |
|---|---|
| `false`、`0`、`0n`、`''`、`null`、`undefined`、`NaN` | `[]`、`{}`、`'0'`、`'false'` |

所以檢查陣列有沒有東西要寫 `arr.length > 0`，不能寫 `if (arr)`。

### 可選串連

```js
user.addr.city       // 沒有 addr 就丟 TypeError
user.addr?.city      // 沒有就是 undefined
user.onSave?.()      // 有這個函式才呼叫
```

只在「真的可能沒有」的地方用。到處都加 `?.`，該出錯的時候不會出錯，反而更難找。

::: tip 函式的預設參數只對 undefined 有效
`function f(size = 10)`，呼叫 `f(null)` 得到的是 `null`，不是 10。後端回傳的 JSON 用的是 `null`，常常在這裡出錯。
:::

## 三、閉包：函式會記住外面的變數

函式會記住它**被建立的地方**看得到的變數，就算外層已經執行完：

```js
function createCounter() {
  let n = 0                       // 外面碰不到
  return { inc: () => ++n, get: () => n }
}

const a = createCounter()
const b = createCounter()
a.inc(); a.inc(); b.inc()
a.get()   // 2
b.get()   // 1，各自有自己的 n
```

記住的是**變數本身**，不是當時的值。這是最有名的例子：

```js
const fns = []
for (var i = 0; i < 3; i++) fns.push(() => i)
fns.map((f) => f())     // [3, 3, 3]，三個共用同一個 i

for (let i = 0; i < 3; i++) …
                        // [0, 1, 2]，let 每一圈都是新的 i
```

React 裡「`setInterval` 看到的 state 永遠是舊的」也是閉包：那個函式記住的是**那一次渲染**的變數。解法見 [useEffect](/frontend/react-hooks-useeffect)。

## 四、this：看怎麼呼叫，不是看寫在哪裡

```js
class Cart {
  items = []
  add(x) { this.items.push(x) }
}

const cart = new Cart()
cart.add(1)              // ✅ 點前面是 cart，this 就是 cart

const { add } = cart
add(2)
// TypeError: Cannot read properties of undefined (reading 'items')
```

單獨拿出來呼叫，點前面沒有東西，`this` 就不見了。把方法當成 callback 傳出去也是同一件事：

```js
button.addEventListener('click', cart.add)              // ❌
button.addEventListener('click', () => cart.add(1))     // ✅ 包一層
```

**箭頭函式沒有自己的 `this`**，用的是外面那一層的。所以：

| 情況 | 用哪一種 |
|---|---|
| callback、陣列方法裡的函式 | 箭頭函式 |
| 物件或類別的方法 | 一般寫法 `add() {}` |
| 一定要拿出去單獨用的方法 | 類別裡寫成 `add = (x) => { … }` |

不用類別、只寫函式和物件的話，幾乎不會碰到 `this`。

## 五、變數和函式的宣告

- 預設用 `const`，需要重新指定才用 `let`，**不要用 `var`**（它的範圍是整個函式，不是大括號）
- `let`、`const` 在宣告那一行之前不能用：`ReferenceError: Cannot access 'x' before initialization`
- `function` 宣告的函式可以在前面就呼叫，箭頭函式不行

### 迴圈

```js
for (const item of list) { … }        // ✅ 陣列用 of
for (const [key, value] of Object.entries(obj)) { … }   // 物件
```

不要對陣列用 `for…in`。它拿到的是**字串**的索引 `'0'`、`'1'`，還會把額外加上去的屬性也列出來。

要在迴圈裡 `await`，用 `for…of`。`forEach` 不會等，見 [事件迴圈與 async](/frontend/event-loop-async)。

## 六、會改到原本陣列的方法

```js
const a = [3, 1, 2]
const b = a.sort()
a            // [1, 2, 3]，a 也被改了
a === b      // true，是同一個陣列
```

| 會改原本的 | 不會改的版本 |
|---|---|
| `sort()` | `toSorted()` |
| `reverse()` | `toReversed()` |
| `splice()` | `toSpliced()` |
| `arr[0] = x` | `arr.with(0, x)` |
| `push()` | `[...arr, x]` |

React 的 state、Zustand 的 store、傳進函式的參數，都要用右邊的。這幾個方法 2023 年起主要瀏覽器都支援。

資料處理的寫法見 [JavaScript 資料處理](/languages/javascript/data-processing)。

## 參考資料

- 瀏覽器支援：MDN browser-compat-data 8.1.14
- [TypeScript 基本語法](/languages/typescript/basics)
- [事件迴圈與 async](/frontend/event-loop-async)

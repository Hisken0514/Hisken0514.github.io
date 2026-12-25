---
title: React hooks：useEffect 的相依、清除與什麼時候不要用
date: 2026-12-25
tags: [react, hooks, useeffect, usestate, cleanup, stale-closure, race-condition, useeffectevent, strictmode]
summary: useEffect 是用來和 React 外面的東西同步（連線、計時器、訂閱），不是「某個值變了就做某件事」。用到的值全部寫進相依陣列、開了什麼就在清除函式關掉什麼；能在渲染時算出來的、能在事件裡做的，都不要放進 effect。
decideTitle: 決策速查：這段程式該放哪裡？
decide:
  - { q: "可以從 props / state 算出來", a: "渲染時直接算，不要存成 state" }
  - { q: "使用者按了按鈕才要做的事", a: "放在事件處理函式" }
  - { q: "從 API 抓資料顯示", a: "TanStack Query，不要自己寫 effect" }
  - { q: "WebSocket、計時器、監聽視窗事件", a: "useEffect + 清除函式" }
  - { q: "換一筆資料，表單要重設", a: "加上 key={id}" }
  - { q: "effect 裡要讀最新的值，但不想因它重跑", a: "useEffectEvent" }
---

# React hooks：useEffect 的相依、清除與什麼時候不要用

> 內容：React 19.3。文中的執行順序和次數都是實際跑出來的。

## 一、useState：更新是「排隊」的

```tsx
const [count, setCount] = useState(0)

// ❌ 三次都是 setCount(0 + 1)，結果是 1
setCount(count + 1); setCount(count + 1); setCount(count + 1)

// ✅ 用函式，拿到的是排隊中最新的值，結果是 3
setCount((c) => c + 1); setCount((c) => c + 1); setCount((c) => c + 1)
```

`count` 在這一次渲染裡是**固定的值**，`setCount` 不會改變它，而是安排下一次渲染。這個觀念是後面所有問題的根源。

> 新的值需要從舊的值算出來，就用函式寫法。

## 二、useEffect 的執行順序

```tsx
useEffect(() => {
  console.log('effect', n)               // 畫面更新之後
  return () => console.log('cleanup', n) // 下一次 effect 之前、元件移除時
}, [n])
```

`n` 從 0 變成 1、最後元件移除，實際順序：

```
render 0 → effect 0 → render 1 → cleanup 0 → effect 1 → cleanup 1
```

清除函式看到的是**舊的那次**的值，所以「連線 A → 換成 B」時，會先斷開 A 再連 B，不會搞混。

| 相依陣列 | 什麼時候執行 |
|---|---|
| `[a, b]` | 第一次，以及 `a` 或 `b` 改變時 |
| `[]` | 只有第一次 |
| 不寫 | **每次渲染都執行**，通常是忘了寫 |

### 開發時為什麼執行兩次

```
連線 → 斷線 → 連線
```

`<StrictMode>` 在**開發模式**會故意多做一次「執行 → 清除」，幫你檢查清除有沒有寫好。正式環境只會執行一次。

::: tip 不要想辦法讓它只跑一次
用 `useRef` 記住「已經執行過」來擋掉第二次，只是把問題藏起來。真正要做的是補上清除函式，讓「開 → 關 → 開」和「只開一次」的結果一樣。
:::

## 三、相依陣列的三個陷阱

### 1. 漏寫相依，拿到過期的值

```tsx
// ❌ 不管 count 變成多少，永遠印出 0
useEffect(() => {
  const t = setInterval(() => console.log(count), 1000)
  return () => clearInterval(t)
}, [])
```

effect 只在第一次執行，裡面的 `count` 就停在第一次渲染的 0。這叫 stale closure（過期的閉包）。

**用到的值都要寫進去。** 開啟 `eslint-plugin-react-hooks`（或 [oxlint](/tools/lint-format) 的 `react/exhaustive-deps`），它會告訴你漏了哪個。不要用註解關掉這條規則。

### 2. 相依是物件，每次都重跑

```tsx
const options = { page }                 // 每次渲染都是新的物件
useEffect(() => { load(options) }, [options])   // ❌ 渲染 3 次就執行 3 次

useEffect(() => { load({ page }) }, [page])     // ✅ 渲染 3 次只執行 1 次
```

相依用 `Object.is` 比較，內容相同但不是同一個物件，就算「不同」。把物件搬進 effect 裡面建立，相依只放基本型別。

### 3. 需要最新的值，但不想因為它重跑

聊天室換房間要重新連線，但切換「靜音」不應該斷線重連：

```tsx
import { useEffect, useEffectEvent } from 'react'

function Chat({ room, muted }: { room: string; muted: boolean }) {
  const onMessage = useEffectEvent((text: string) => {
    if (!muted) playSound()              // 永遠讀到最新的 muted
    addMessage(text)
  })

  useEffect(() => {
    const conn = connect(room, onMessage)
    return () => conn.close()
  }, [room])                             // muted 不用寫，onMessage 也不用
}
```

`useEffectEvent` 是 React 19.2 之後的正式 API。它建立的函式只能在 effect 裡呼叫，不要傳給子元件。

## 四、清除函式：開了什麼就關掉什麼

| 做了什麼 | 清除時 |
|---|---|
| `setInterval`、`setTimeout` | `clearInterval`、`clearTimeout` |
| `addEventListener` | `removeEventListener`，或用 `AbortController` 一次全部移除 |
| `new WebSocket()`、`new EventSource()` | `close()` |
| `fetch` | `controller.abort()` |
| `new IntersectionObserver()` | `disconnect()` |
| `URL.createObjectURL()` | `URL.revokeObjectURL()` |

```tsx
useEffect(() => {
  const ac = new AbortController()
  window.addEventListener('resize', onResize, { signal: ac.signal })
  window.addEventListener('keydown', onKey, { signal: ac.signal })
  return () => ac.abort()                // 兩個監聽一起移除
}, [])
```

### 先發的請求比較晚回來

搜尋框打了 `a`，接著變成 `ab`。如果 `a` 的回應比較慢，就會蓋掉正確的結果：

| 寫法 | 最後的畫面 |
|---|---|
| 沒有清除 | 輸入 `ab`，顯示 **`a` 的結果** ❌ |
| 清除時 `abort()` | 輸入 `ab`，顯示 `ab` 的結果 ✅ |

```tsx
useEffect(() => {
  const ac = new AbortController()
  fetch(`/api/search?q=${encodeURIComponent(q)}`, { signal: ac.signal })
    .then((r) => r.json())
    .then(setResult)
    .catch((e) => { if (e.name !== 'AbortError') setError(e) })
  return () => ac.abort()
}, [q])
```

實務上直接用 [TanStack Query](/frontend/tanstack-query)，這件事它已經處理好了。

## 五、大部分的 effect 其實不需要

判斷方法：**這段程式是要和「React 外面的東西」同步嗎？** 不是的話，就不該用 effect。

### 可以算出來的，不要存

```tsx
// ❌ 多一個 state、多渲染一次，還可能忘了更新
const [fullName, setFullName] = useState('')
useEffect(() => setFullName(`${first} ${last}`), [first, last])

// ✅
const fullName = `${first} ${last}`
```

實測同樣改一次值：用 effect 總共渲染 4 次，直接算只有 2 次。

### 使用者操作引發的，放在事件裡

```tsx
// ❌ 重新整理頁面時 submitted 如果還是 true，就會再送一次
useEffect(() => { if (submitted) post('/api/register', form) }, [submitted])

// ✅ 是「按下按鈕」造成的，就寫在按鈕的處理函式
const handleSubmit = () => post('/api/register', form)
```

### 換一筆資料要重設，用 key

```tsx
<ProfileForm key={userId} userId={userId} />
```

`key` 變了，React 就當成全新的元件，裡面的 state 全部重來。沒有加的話，從使用者 1 切到使用者 2，輸入框還留著使用者 1 打到一半的內容。

### 總表

| 想做的事 | 不要用 effect，改用 |
|---|---|
| 篩選、排序、加總 | 渲染時直接算；很慢才用 `useMemo` |
| 送出表單、記錄點擊 | 事件處理函式 |
| 重設子元件的狀態 | `key` |
| 通知父元件 | 在同一個事件裡呼叫 `onChange` |
| 訂閱外部的 store | `useSyncExternalStore`，或 [Zustand](/frontend/zustand-selectors) |
| 抓資料 | TanStack Query、框架提供的方式 |

## 六、自訂 hook：把 effect 包起來

同樣的 effect 出現第二次，就包成 hook，元件裡看到的是「要做什麼」而不是「怎麼做」：

```tsx
function useInterval(callback: () => void, delay: number | null) {
  const onTick = useEffectEvent(callback)
  useEffect(() => {
    if (delay === null) return
    const t = setInterval(() => onTick(), delay)
    return () => clearInterval(t)
  }, [delay])
}

// 使用：callback 永遠是最新的，傳 null 就暫停
useInterval(() => setSeconds((s) => s + 1), running ? 1000 : null)
```

## 七、檢查清單

- [ ] 這個 effect 是在和 React 外面的東西同步嗎？
- [ ] lint 沒有相依的警告，也沒有用註解關掉？
- [ ] 有開連線、計時器、監聽的，都有清除？
- [ ] 相依裡有物件或函式嗎？能不能換成基本型別？
- [ ] 快速切換條件時，舊的回應會不會蓋掉新的？

## 參考資料

- [React：useEffect](https://react.dev/reference/react/useEffect)
- [TanStack Query：管理從 API 來的資料](/frontend/tanstack-query)
- [TypeScript 實務應用](/languages/typescript/practical)（hooks 的型別寫法）

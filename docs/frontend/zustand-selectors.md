---
title: Zustand：用 selector 避免多餘的重新渲染
date: 2026-12-25
tags: [zustand, react, state, selector, useshallow, performance, rerender]
summary: 元件用 selector 只拿自己需要的欄位，store 其他部分怎麼變都不會重新渲染。selector 不能每次回傳新的物件或陣列，否則 v5 會直接噴 Maximum update depth exceeded，要用 useShallow 包起來。
decideTitle: 決策速查：這個狀態放哪、怎麼拿？
decide:
  - { q: "只有一個元件用到", a: "useState，不用放 store" }
  - { q: "好幾個元件共用的 UI 狀態", a: "Zustand" }
  - { q: "從 API 來的資料", a: "TanStack Query，不要放 Zustand" }
  - { q: "重新整理、分享網址要保留", a: "放在網址的 query string" }
  - { q: "一次拿一個欄位", a: "useStore((s) => s.name)" }
  - { q: "一次拿好幾個欄位", a: "useStore(useShallow((s) => ({ … })))" }
  - { q: "只在點擊時才需要的值", a: "useStore.getState()，不要訂閱" }
---

# Zustand：用 selector 避免多餘的重新渲染

> 內容：Zustand 5、React 19。persist 和瀏覽器儲存的部分在[前端儲存與 Cookie 安全 Header](/frontend/storage-and-cookie-security)。

## 一、selector 決定元件什麼時候重新渲染

每次 store 有變動，Zustand 會重新執行每個元件的 selector，**結果和上一次不同（用 `Object.is` 比較）才重新渲染**。

```tsx
type UserState = {
  count: number
  name: string
  inc: () => void
}

const useStore = create<UserState>()((set) => ({
  count: 0,
  name: '小明',
  inc: () => set((s) => ({ count: s.count + 1 })),
}))

// ❌ 沒有 selector：訂閱整個 store
const { name } = useStore()

// ✅ 只訂閱 name
const name = useStore((s) => s.name)
```

兩個元件都只顯示 `name`，把 `count` 改 5 次，實際數渲染次數：

| 寫法 | 初次 | `count` 改 5 次之後 |
|---|---|---|
| `const { name } = useStore()` | 1 | **6** |
| `useStore((s) => s.name)` | 1 | **1** |

解構只是「拿出來的時候只取一個」，訂閱的還是整個 store。

## 二、selector 不能每次回傳新物件

想一次拿兩個欄位，很自然會這樣寫，但 v5 會直接壞掉：

```tsx
// ❌ 每次執行都是新的物件，永遠和上一次「不同」
const { name, inc } = useStore((s) => ({ name: s.name, inc: s.inc }))
```

```
The result of getSnapshot should be cached to avoid an infinite loop
Error: Maximum update depth exceeded
```

兩種改法：

```tsx
import { useShallow } from 'zustand/react/shallow'

// ✅ 改法一：用 useShallow，改成逐欄比較
const { name, inc } = useStore(
  useShallow((s) => ({ name: s.name, inc: s.inc })),
)

// ✅ 改法二：分開拿（最單純，效能也最好）
const name = useStore((s) => s.name)
const inc = useStore((s) => s.inc)
```

`filter`、`map`、`Object.keys` 都會產生新陣列，是同一個問題：

```tsx
// ❌ 每次都是新陣列
const left = useStore((s) => s.todos.filter((t) => !t.done))

// ✅ 算出「基本型別」就沒事：數字、字串、布林值直接比較值
const leftCount = useStore((s) => s.todos.filter((t) => !t.done).length)

// ✅ 真的需要陣列：useShallow 會逐個元素比較
const leftIds = useStore(
  useShallow((s) => s.todos.filter((t) => !t.done).map((t) => t.id)),
)
```

::: warning useShallow 只比較第一層
`s.todos.map((t) => ({ id: t.id }))` 裡面每個元素都是新物件，逐個比較還是全部不同，`useShallow` 也救不了。
改成回傳 id 陣列，或在元件裡用 `useMemo` 計算。
:::

## 三、清單：讓每一列自己訂閱

100 筆的清單，勾選其中一筆：

```tsx
type Item = { id: number; text: string; done: boolean }
type TodoState = {
  byId: Record<number, Item>
  ids: number[]
  toggle: (id: number) => void
}

// 父層只拿 id 清單，內容變了也不會重新渲染
function TodoList() {
  const ids = useTodos((s) => s.ids)
  return <ul>{ids.map((id) => <TodoRow key={id} id={id} />)}</ul>
}

// 每一列只訂閱自己那一筆
function TodoRow({ id }: { id: number }) {
  const item = useTodos((s) => s.byId[id])
  const toggle = useTodos((s) => s.toggle)
  return <li onClick={() => toggle(id)}>{item.text}</li>
}
```

| 寫法 | 勾選 1 筆時，重新渲染幾列 |
|---|---|
| 父層拿整份資料，往下傳給每一列 | 100 |
| 每一列用 `id` 自己訂閱 | **1** |

把陣列改成「`id` 對應到資料」的物件（`byId`）加上一個順序陣列（`ids`），更新單筆和查單筆都比較容易。

## 四、更新時要產生新的值

```tsx
// ❌ 直接改原本的陣列：參考沒變，selector 覺得「沒有不同」，畫面不更新
set((s) => {
  s.todos.push(todo)
  return { todos: s.todos }
})

// ✅ 產生新的陣列
set((s) => ({ todos: [...s.todos, todo] }))

// ✅ 改其中一筆：其他筆維持原本的參考，不會連帶重新渲染
set((s) => ({
  byId: { ...s.byId, [id]: { ...s.byId[id], done: true } },
}))
```

`set` 會把你回傳的物件**合併進第一層**，所以不用寫 `...s`；更深的層級不會幫你合併，要自己展開。
巢狀很深、展開寫到眼花時，可以用 `zustand/middleware/immer`。

## 五、動作（action）放哪裡

動作在建立 store 時就固定了，參考不會變，所以 `useStore((s) => s.inc)` 不會造成重新渲染。

也可以完全放在 store 外面，元件用起來更簡單，非 React 的程式也能呼叫：

```ts
type UiState = { dialog: string | null; filter: string }

export const useUi = create<UiState>()(() => ({ dialog: null, filter: '' }))

export const openDialog = (id: string) => useUi.setState({ dialog: id })
export const closeDialog = () => useUi.setState({ dialog: null })
```

```tsx
<button onClick={() => openDialog('edit')}>編輯</button>
```

### 只在事件裡用到的值，不要訂閱

```tsx
// ❌ filter 每打一個字，這個按鈕就重新渲染一次，但它根本不顯示 filter
const filter = useUi((s) => s.filter)
return <button onClick={() => exportCsv(filter)}>匯出</button>

// ✅ 按下去的那一刻再讀
return <button onClick={() => exportCsv(useUi.getState().filter)}>匯出</button>
```

反過來也要小心：在**渲染時**用 `getState()` 不會訂閱，值變了畫面不會跟著更新。渲染用 hook，事件用 `getState()`。

## 六、什麼不該放進 Zustand

| 資料 | 放哪裡 | 原因 |
|---|---|---|
| API 回來的清單、使用者資料 | [TanStack Query](/frontend/tanstack-query) | 需要快取、重新抓取、過期判斷，自己寫很容易漏 |
| 篩選條件、分頁、目前分頁標籤 | 網址的 query string | 重新整理還在、可以分享、上一頁能用 |
| 輸入框打到一半的內容 | `useState` 或表單套件 | 只有這個表單用 |
| 登入 token | HttpOnly Cookie | JS 讀得到就偷得走 |
| 可以算出來的值（總數、是否全選） | 不要存，用 selector 算 | 存兩份就會不同步 |

剩下的才適合：側欄開關、彈窗、目前選取的項目、播放狀態、編輯器的工具狀態。

::: danger 伺服器端渲染不要共用全域 store
store 是模組層級的變數，在 Next.js 這類框架的伺服器上，**所有使用者的請求共用同一份**。
在伺服器端寫入使用者資料，下一個人可能就看到了。伺服器端不要寫入，或每個請求各建一個 store。
:::

## 七、怎麼確認有沒有多餘的渲染

1. React DevTools → 設定 → 勾選 **Highlight updates when components render**，操作時會閃的就是有重新渲染的元件
2. 用 Profiler 錄一段操作，看每個元件渲染幾次、花多久
3. 不是每次多餘的渲染都要處理。**先量，真的卡再改**；但「沒寫 selector」是零成本就能避免的，養成習慣就好

::: tip 專案裡統一一條規則
禁止不帶 selector 的 `useStore()`。Code review 只要看到括號裡是空的就退回，不用每次都討論效能。
:::

## 參考資料

- [Zustand：Prevent re-renders with useShallow](https://zustand.docs.pmnd.rs/learn/guides/prevent-rerenders-with-use-shallow)
- [TanStack Query：管理從 API 來的資料](/frontend/tanstack-query)
- [TypeScript 實務應用](/languages/typescript/practical)（store 的型別寫法）

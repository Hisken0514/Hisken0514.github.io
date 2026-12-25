---
title: TanStack Query：管理從 API 來的資料
date: 2026-12-25
tags: [tanstack-query, react-query, react, cache, fetch, stale-time, optimistic-update, zustand]
summary: API 資料是「伺服器資料的一份快取」，交給 TanStack Query 管：同一個 queryKey 只抓一次、過期自動重抓、失敗自動重試。最重要的三件事是 queryKey 要包含所有參數、設定合理的 staleTime、修改後用 invalidateQueries 讓畫面更新。
decideTitle: 決策速查：這種情況怎麼寫？
decide:
  - { q: "抓資料顯示", a: "useQuery({ queryKey, queryFn })" }
  - { q: "條件改變要重抓", a: "把條件放進 queryKey" }
  - { q: "切換畫面一直重抓，太頻繁", a: "調長 staleTime" }
  - { q: "新增、修改、刪除", a: "useMutation，成功後 invalidateQueries" }
  - { q: "換頁時不要閃回載入中", a: "placeholderData: keepPreviousData" }
  - { q: "按下去要立刻有反應", a: "樂觀更新（onMutate）" }
---

# TanStack Query：管理從 API 來的資料

> 內容：`@tanstack/react-query` v5、React 19。文中的請求次數都是實際跑出來的。

## 一、為什麼不用 useEffect 自己抓

```tsx
// 看起來很簡單…
useEffect(() => {
  fetch(`/api/todos?status=${status}`).then((r) => r.json()).then(setTodos)
}, [status])
```

少了很多東西：載入中、錯誤處理、失敗重試、切換條件時舊的回應比新的晚到、兩個元件要同一份資料時抓兩次、回到這頁時要重新抓。每一個都要自己寫。

關鍵的觀念是：**API 資料不是你的狀態，是伺服器資料的一份快取。** 快取就有「要存多久、什麼時候過期、怎麼更新」的問題，這正是 TanStack Query 負責的。

| | 伺服器資料 | 前端狀態 |
|---|---|---|
| 例子 | 訂單清單、使用者資料 | 彈窗開關、選取的項目 |
| 真正的資料在哪 | 伺服器，別人也會改 | 只在這個瀏覽器 |
| 問題 | 會過期、要重抓、會失敗 | 元件之間怎麼共用 |
| 用什麼 | **TanStack Query** | `useState`、[Zustand](/frontend/zustand-selectors) |

## 二、基本用法

```tsx
import {
  QueryClient, QueryClientProvider, useQuery,
} from '@tanstack/react-query'

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000 } },   // 見第四章
})

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TodoList />
    </QueryClientProvider>
  )
}
```

```tsx
type Todo = { id: number; title: string; done: boolean }

async function fetchTodos(status: string): Promise<Todo[]> {
  const res = await fetch(`/api/todos?status=${status}`)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)   // 一定要自己丟
  return res.json()
}

function TodoList({ status = 'open' }) {
  const { data, isPending, isError, error } = useQuery({
    queryKey: ['todos', status],
    queryFn: () => fetchTodos(status),
  })

  if (isPending) return <p>載入中…</p>
  if (isError) return <p>發生錯誤：{error.message}</p>
  return <ul>{data.map((t) => <li key={t.id}>{t.title}</li>)}</ul>
}
```

兩個元件同時掛載、用同一個 `queryKey`，**只會發出一次請求**。所以不用把資料抓在父層再一路往下傳，哪個元件需要就直接在那裡呼叫。

::: warning fetch 遇到 404、500 不會丟錯
`fetch` 只有「連不上」才會失敗，伺服器回 500 對它來說也算成功。
沒有檢查 `res.ok`，TanStack Query 就會把錯誤訊息當成正常資料存起來，也不會重試。
:::

## 三、queryKey：快取的鑰匙

`queryKey` 相同就共用同一份快取。**`queryFn` 用到的每一個變數，都要放進 `queryKey`。**

```tsx
// ❌ 漏了 status：從「未完成」切到「已完成」，畫面還是未完成的資料
useQuery({ queryKey: ['todos'], queryFn: () => fetchTodos(status) })

// ✅ status 一變，key 就變，自動抓新的
useQuery({ queryKey: ['todos', status], queryFn: () => fetchTodos(status) })
```

把 key 想成 `useEffect` 的相依陣列，但它同時也是快取的名字。習慣由大到小排列，之後才能一次讓一整組失效：

```ts
['todos']                       // 所有 todo 相關
['todos', 'list', { status }]   // 某個條件的清單
['todos', 'detail', 5]          // 第 5 筆
```

同一組 key 和 `queryFn` 要用在好幾個地方時，用 `queryOptions` 包起來，型別也會跟著走：

```ts
import { queryOptions } from '@tanstack/react-query'

export const todosQuery = (status: string) =>
  queryOptions({
    queryKey: ['todos', 'list', { status }],
    queryFn: () => fetchTodos(status),
  })

useQuery(todosQuery('open'))
queryClient.getQueryData(todosQuery('open').queryKey)   // 型別是 Todo[] | undefined
```

## 四、staleTime 和 gcTime：最容易搞混的兩個設定

| | `staleTime` | `gcTime` |
|---|---|---|
| 意思 | 資料多久之內算「新鮮」 | 沒有元件在用之後，多久清掉快取 |
| 預設 | **0**（一抓到就算過期） | 5 分鐘 |
| 影響 | 要不要**重新抓** | 回來時有沒有舊資料可以先顯示 |

「過期」不代表會被刪掉，而是**下次有機會時會在背景重抓**。這些時機是：

- 有新的元件用到這個 key
- 使用者切回這個分頁
- 網路斷線後恢復

重抓時畫面會先顯示舊資料，抓完再換成新的，所以不會閃「載入中」。

同一個元件重複掛載 3 次，實際的請求數：

| 設定 | 請求數 |
|---|---|
| 預設（`staleTime: 0`） | 每次掛載都抓 |
| `staleTime: 60_000` | **1** |

`staleTime` 沒有標準答案，用「這份資料多久沒更新，使用者會覺得不對」來決定：

| 資料 | 建議 |
|---|---|
| 國家清單、分類選單 | `Infinity`（整個 session 不重抓） |
| 文章、商品 | 1～5 分鐘 |
| 庫存、訂單狀態 | 0～10 秒，或用 `refetchInterval` 定時抓 |

::: tip 開發時一直看到重複的請求
切換視窗就重抓，是預設行為，不是 bug。先設一個全域的 `staleTime`（例如 30 秒），需要更即時的再個別調短。
:::

## 五、修改資料：useMutation

```tsx
const queryClient = useQueryClient()

const addTodo = useMutation({
  mutationFn: (title: string) => api.post('/api/todos', { title }),
  onSuccess: () => {
    // 所有以 ['todos'] 開頭的查詢都標成過期，畫面上正在用的立刻重抓
    return queryClient.invalidateQueries({ queryKey: ['todos'] })
  },
})

<button
  disabled={addTodo.isPending}            // 避免連點送出兩次
  onClick={() => addTodo.mutate('買牛奶')}
>
  新增
</button>
```

在 `onSuccess` 把 `invalidateQueries` 的結果 `return` 出去，按鈕會一直維持 `isPending`，直到清單更新完才恢復。

::: warning mutation 預設不會重試
查詢失敗會自動重試 3 次（加上第一次，總共 4 次請求），`useMutation` 則是 0 次，因為「新增」重送可能會產生兩筆。
:::

### 樂觀更新：先改畫面，失敗再還原

按讚、勾選這種操作，等伺服器回應才變會覺得很鈍：

```tsx
const toggle = useMutation({
  mutationFn: (id: number) => api.post(`/api/todos/${id}/toggle`),

  onMutate: async (id) => {
    // 1. 取消進行中的重抓，不然舊資料回來會蓋掉
    await queryClient.cancelQueries({ queryKey: ['todos'] })
    // 2. 留下目前的資料，失敗時還原用
    const key = todosQuery('open').queryKey
    const previous = queryClient.getQueryData(key)
    // 3. 直接改快取，畫面立刻變
    queryClient.setQueryData(key, (old) =>
      old?.map((t) => (t.id === id ? { ...t, done: !t.done } : t)),
    )
    return { key, previous }
  },
  onError: (_err, _id, context) => {
    if (context) queryClient.setQueryData(context.key, context.previous)
  },
  // 4. 不管成功失敗，最後都和伺服器對一次
  onSettled: () => queryClient.invalidateQueries({ queryKey: ['todos'] }),
})
```

實測：伺服器回錯誤時，畫面會先出現新的內容，接著自動退回原本的樣子。
金流、刪除帳號這類操作**不要**用樂觀更新，讓使用者等真正的結果。

## 六、其他常用選項

| 選項 | 用途 |
|---|---|
| `enabled: !!userId` | 條件成立才抓（例如要先有 `userId`） |
| `placeholderData: keepPreviousData` | 換頁、換條件時先留著上一份，不閃回「載入中」 |
| `select: (data) => data.length` | 只取一部分，其他欄位變了不會重新渲染 |
| `refetchInterval: 5000` | 每 5 秒抓一次 |
| `retry: false` | 不要重試（例如 404 重試也沒用） |
| `useInfiniteQuery` | 無限捲動（後端怎麼寫見[分頁](/database/pagination)） |

`isPending` 和 `isFetching` 的差別：

| | 意思 | 畫面 |
|---|---|---|
| `isPending` | 還沒有任何資料 | 顯示骨架、載入中 |
| `isFetching` | 正在抓，可能是背景重抓 | 角落放一個小圖示就好，不要遮住內容 |

## 七、和 Zustand 怎麼分工

```tsx
// Zustand 管「選了什麼」，TanStack Query 管「那個東西的資料」
const selectedId = useUi((s) => s.selectedId)
const { data } = useQuery({
  queryKey: ['orders', 'detail', selectedId],
  queryFn: () => fetchOrder(selectedId!),
  enabled: selectedId !== null,
})
```

::: danger 不要把 API 資料複製到 Zustand
```tsx
// ❌ 抓到之後再存一份
const { data } = useQuery(ordersQuery)
useEffect(() => { if (data) setOrders(data) }, [data])
```

從此有兩份資料：一份會自動更新，一份不會。之後一定會遇到「明明改了，畫面卻是舊的」。
需要篩選、排序，就在渲染時從 `data` 算出來；別的元件需要，就用同一個 `queryKey` 再呼叫一次 `useQuery`。
:::

唯一合理的複製是**編輯表單**：把資料當成表單的初始值，之後就是使用者的草稿，和伺服器資料本來就是兩回事。

## 八、除錯

- 裝 `@tanstack/react-query-devtools`，可以看到每個 key 的狀態（fresh、stale、inactive）和內容
- 資料不更新 → 看 `invalidateQueries` 的 key 開頭對不對得上
- 資料錯亂 → 看 `queryKey` 有沒有漏掉參數
- 請求太多 → 看 `staleTime` 是不是還是 0
- 登出時 → `queryClient.clear()`，不然下一個登入的人可能看到上一個人的資料

## 參考資料

- [TanStack Query：Important Defaults](https://tanstack.com/query/latest/docs/framework/react/guides/important-defaults)
- [Zustand：用 selector 避免多餘的重新渲染](/frontend/zustand-selectors)
- [前端儲存與 Cookie 安全 Header](/frontend/storage-and-cookie-security)

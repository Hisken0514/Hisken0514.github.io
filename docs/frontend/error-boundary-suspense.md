---
title: 錯誤邊界與 Suspense：一個元件壞掉，不要整頁空白
date: 2026-12-25
tags: [react, error-boundary, suspense, lazy, usetransition, usedeferredvalue, tanstack-query, loading, error-handling]
summary: React 元件渲染時丟出的錯誤，沒有人接住就會把整個畫面清空。用錯誤邊界把頁面切成幾塊，壞掉只影響那一塊；Suspense 則負責「還沒好」時要顯示什麼。兩個都是包在外面，元件本身不用寫一堆 if。
decideTitle: 決策速查：這個情況怎麼處理？
decide:
  - { q: "某個區塊可能會壞", a: "外面包 ErrorBoundary" }
  - { q: "按鈕事件、setTimeout 裡的錯誤", a: "邊界接不到，要自己 try / catch" }
  - { q: "第一次載入的骨架畫面", a: "外面包 Suspense" }
  - { q: "切換分頁、搜尋時不想閃一下", a: "useTransition 或 useDeferredValue" }
  - { q: "按了重試還是一樣的錯誤", a: "連同快取一起重設（QueryErrorResetBoundary）" }
---

# 錯誤邊界與 Suspense：一個元件壞掉，不要整頁空白

範例用 React 19.3、react-error-boundary 6.1、TanStack Query 5 執行過。

## 一、沒接住的錯誤會清空整個畫面

```tsx
<>
  <h1>標題</h1>
  <Chart data={data} />     {/* data 是 undefined，讀 data.length 時出錯 */}
</>
```

| | 使用者看到 |
|---|---|
| 沒有錯誤邊界 | **整頁空白**，連標題都不見 |
| `<Chart>` 外面有錯誤邊界 | 標題還在，圖表的位置顯示「載入失敗」 |

這是 React 刻意的設計：與其顯示錯的畫面，不如不顯示。所以正式的網站**至少要有一個**錯誤邊界。

## 二、怎麼寫

目前只有 class 元件能當錯誤邊界，所以幾乎都直接用套件：

```bash
npm install react-error-boundary
```

```tsx
import { ErrorBoundary, type FallbackProps } from 'react-error-boundary'

function ErrorPanel({ resetErrorBoundary }: FallbackProps) {
  return (
    <div role="alert">
      <p>這個區塊載入失敗</p>
      <button onClick={resetErrorBoundary}>重試</button>
    </div>
  )
}

<ErrorBoundary FallbackComponent={ErrorPanel} resetKeys={[pathname]}>
  <Outlet />
</ErrorBoundary>
```

`resetKeys` 裡的值改變時會自動恢復。放網址路徑的話，使用者點到別頁就不會一直卡在錯誤畫面。

不想裝套件，自己寫也只有幾行：

```tsx
class SimpleBoundary extends Component<
  { children: ReactNode; fallback: ReactNode },
  { failed: boolean }
> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}
```

### 放在哪裡

| 位置 | 作用 |
|---|---|
| 整個 App 最外層 | 最後一道防線，顯示「請重新整理」 |
| 每一頁的內容外面 | 選單還在，使用者可以去別頁 |
| 圖表、地圖、第三方元件外面 | 最容易壞、壞了又不影響主要功能的部分 |

不用每個元件都包。問自己：「這塊壞了，其他部分還有用嗎？」有用就包。

## 三、哪些錯誤接不到

錯誤邊界只管**渲染過程**。實際測試，把同樣的錯誤丟在不同地方：

| 錯誤發生在 | 邊界接得到嗎 | 畫面 |
|---|---|---|
| 渲染、`useEffect` 裡 | ✅ | 顯示錯誤區塊 |
| `onClick` 等事件處理函式 | ❌ | 沒有任何反應 |
| `setTimeout`、`async` 函式 | ❌ | 沒有任何反應 |
| `startTransition(async () => …)`、`useActionState` 的函式 | ✅（React 19） | 顯示錯誤區塊 |

第二、三列對使用者來說就是「按了沒反應」，只有 Console 有紅字。要自己接住，顯示在該顯示的地方：

```tsx
async function handleSave() {
  try {
    await save(draft)
  } catch {
    setError('儲存失敗，請再試一次')     // 可以預期的失敗：在按鈕旁邊告訴使用者
  }
}
```

真的想交給外面的邊界處理，用 `useErrorBoundary`：

```tsx
const { showBoundary } = useErrorBoundary()
// catch (e) { showBoundary(e) }
```

> 重點：**可以預期的失敗**（驗證沒過、網路斷線、沒有權限）當成一般的狀態處理；**不該發生的**（程式寫錯、資料格式不對）才交給錯誤邊界。

## 四、錯誤要送回來，不然你不會知道

使用者看到錯誤畫面通常直接關掉。在建立 root 的地方統一回報：

```tsx
createRoot(document.getElementById('root')!, {
  onCaughtError: (error, info) => report('caught', error, info.componentStack),     // 邊界有接住
  onUncaughtError: (error, info) => report('uncaught', error, info.componentStack), // 整頁空白了
}).render(<App />)

// 事件處理函式、async 裡沒接住的
window.addEventListener('unhandledrejection', (e) => report('promise', e.reason))
window.addEventListener('error', (e) => report('error', e.error))
```

`report` 用 `navigator.sendBeacon('/api/client-errors', …)` 送回後端記下來，或接 Sentry 這類服務。要記什麼欄位見 [Log 管理](/devops/logging)。

## 五、Suspense：還沒好的時候顯示什麼

```tsx
<ErrorBoundary FallbackComponent={ErrorPanel}>
  <Suspense fallback={<OrderSkeleton />}>
    <OrderList />              {/* 裡面不用再寫 if (isLoading)、if (error) */}
  </Suspense>
</ErrorBoundary>
```

順序是 ErrorBoundary 在外、Suspense 在內，抓資料失敗時才接得到。

會讓 Suspense 起作用的只有這幾種，**在 `useEffect` 裡抓資料不會**：

| 用法 | 例子 |
|---|---|
| 延後載入的元件 | `lazy(() => import('./Report'))`，見 [Vite](/tools/vite) |
| 支援 Suspense 的資料套件 | TanStack Query 的 `useSuspenseQuery` |
| `use(promise)` | Next.js 從 Server Component 傳下來的 promise |

## 六、三個常見的陷阱

### 1. 在元件裡建立 promise → 永遠載入中

```tsx
function User({ id }: { id: number }) {
  const user = use(fetchUser(id))     // ❌ 每次渲染都建立新的 promise
```

等到了、重新渲染、又建立一個新的、再等……。測試 3 秒內重新渲染了 66 次，畫面一直是「載入中」，而且**沒有任何錯誤訊息**，伺服器則一直收到請求。`use` 要搭配有快取的來源，自己抓資料就用 TanStack Query。

### 2. 一個接一個抓

同一個元件裡連續等兩份資料，每份 0.3 秒：

```
    3ms  開始抓 A
  304ms  抓到 A
  304ms  開始抓 B      ← A 好了才開始
  604ms  抓到 B
```

兩份資料沒有先後關係的話，改用 `useSuspenseQueries` 一次發出，或拆成兩個元件。拆開之後兩個請求幾乎同時送出，0.3 秒就全部好了。

想讓先好的先出現，就各自包一個 `<Suspense>`；想要一起出現，就包在同一個裡。

### 3. 切換分頁時整塊閃一下

換了查詢條件，資料要重抓，Suspense 會把**已經有的內容換成載入中**，好了再換回來。

| | 0.08 秒時 | 新內容出現 |
|---|---|---|
| 直接 `setTab('t2')` | 「載入中」 | 301 ms 後 |
| `startTransition(() => setTab('t2'))` | **舊的內容**，`isPending` 是 `true` | 201 ms 後 |

資料只要 0.2 秒就好了，直接切換卻要 0.3 秒，因為 React 一旦顯示了「載入中」，**至少會停留約 0.3 秒**，避免畫面快速閃爍。

```tsx
const [isPending, startTransition] = useTransition()

<button onClick={() => startTransition(() => setTab('t2'))}>第二頁</button>
<div style={{ opacity: isPending ? 0.5 : 1 }}>
  <Suspense fallback={<Skeleton />}><TabContent tab={tab} /></Suspense>
</div>
```

搜尋框的值是自己打的，不能延後，改用 `useDeferredValue`，輸入框立刻更新、結果慢一步：

```tsx
const [query, setQuery] = useState('')
const deferred = useDeferredValue(query)

<input value={query} onChange={(e) => setQuery(e.target.value)} />
<div style={{ opacity: query !== deferred ? 0.5 : 1 }}>
  <Suspense fallback={<Skeleton />}><Results query={deferred} /></Suspense>
</div>
```

原則：**第一次載入用骨架畫面，之後的更新用半透明的舊內容**。

## 七、按了重試，還是一樣的錯誤

`resetErrorBoundary` 只是讓元件重新渲染一次。資料套件如果還記得「上次失敗了」，就會立刻再丟出同一個錯誤。TanStack Query 要連它一起重設：

```tsx
import { QueryErrorResetBoundary } from '@tanstack/react-query'

<QueryErrorResetBoundary>
  {({ reset }) => (
    <ErrorBoundary FallbackComponent={ErrorPanel} onReset={reset}>
      <Suspense fallback={<OrderSkeleton />}>
        <OrderList />
      </Suspense>
    </ErrorBoundary>
  )}
</QueryErrorResetBoundary>
```

## 八、Next.js 的對應

| 檔案 | 等於 |
|---|---|
| `loading.tsx` | 幫這一層的頁面包 `<Suspense>` |
| `error.tsx` | 幫這一層的頁面包錯誤邊界（必須是 `'use client'`） |
| `global-error.tsx` | 最外層的防線，連 `layout` 壞掉都接得到 |

`error.tsx` 接不到**同一層** `layout.tsx` 的錯誤，要由上一層的 `error.tsx` 處理。其他重點見 [Next.js App Router 重點](/frontend/nextjs-app-router)。

## 九、檢查清單

- [ ] 在某個元件裡暫時寫 `throw new Error('test')`，其他部分還能用嗎？
- [ ] 錯誤畫面有「重試」，而且真的會重抓嗎？
- [ ] 把 API 關掉，看到的是錯誤畫面，還是永遠載入中？
- [ ] 按鈕失敗時，使用者看得到訊息嗎？
- [ ] 錯誤有送回伺服器嗎？

## 參考資料

- 本篇的時間和結果都是在 Chromium 實際測試
- [React 渲染效能](/frontend/react-rendering-performance)
- [TanStack Query](/frontend/tanstack-query)
- [SSR 與 hydration](/frontend/ssr-hydration)
- [Vite](/tools/vite)（更新網站後，延後載入的檔案不見了）

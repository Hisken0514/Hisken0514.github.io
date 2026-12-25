---
title: React 渲染效能：誰會重新渲染、怎麼改善
date: 2026-12-25
tags: [react, performance, rerender, memo, usememo, usecallback, react-compiler, context, virtual-list]
summary: 父元件重新渲染，底下所有子元件預設都會跟著跑一次，props 沒變也一樣。先調整結構（把 state 往下放、用 children）就能解決大半，其餘交給 React Compiler 自動處理；手寫 memo 是最後手段。清單太長則要用虛擬捲動。
decideTitle: 決策速查：慢在哪裡就改哪裡
decide:
  - { q: "還不知道慢在哪", a: "先用 React DevTools Profiler 錄一段" }
  - { q: "改一個小狀態，整頁都在渲染", a: "把 state 移到用得到它的元件裡" }
  - { q: "新專案不想手寫 memo", a: "打開 React Compiler" }
  - { q: "Context 一變，全部元件都動", a: "拆成多個 Context，或改用 Zustand" }
  - { q: "清單有幾千筆", a: "虛擬捲動，只畫看得到的" }
  - { q: "打字時畫面卡住", a: "useDeferredValue 延後重的部分" }
---

# React 渲染效能：誰會重新渲染、怎麼改善

> 內容：React 19.3、React Compiler 1.0。表格裡的次數都是實際跑出來的：初次渲染 1 次，再觸發 5 次更新。

## 一、「重新渲染」不等於「更新畫面」

| 階段 | 做什麼 | 花時間嗎 |
|---|---|---|
| 渲染（render） | 執行元件函式，算出新的 JSX | 看元件寫了什麼 |
| 比對 | 和上一次的結果比較 | 通常很快 |
| 提交（commit） | **只把不同的地方**改到 DOM | 改得少就很快 |

所以重新渲染幾次不一定有問題，一個簡單的元件跑一次只要幾微秒。真正要處理的是「很慢的元件」或「幾千個元件」被不必要地重跑。

> 先量，再改。沒有感覺到卡，就不用為了次數漂亮而改寫。

## 二、什麼會觸發重新渲染

1. 自己的 state 改變
2. **父元件重新渲染**（不管 props 有沒有變）
3. 用到的 Context 改變
4. 訂閱的外部 store 改變（[Zustand 的 selector](/frontend/zustand-selectors) 就是在控制這件事）

第 2 點最容易誤會。`<Child label="固定" />` 的 props 從來沒變過，父元件更新 5 次，它也跟著跑 5 次：

| 寫法 | 沒有 Compiler | 有 Compiler |
|---|---|---|
| 一般子元件，props 沒變 | 6 | **1** |
| `memo()` 包起來 | 1 | 1 |
| `memo()`，但傳了行內函式 `onPick={() => …}` | **6** | **1** |
| `memo()` + `useCallback` | 1 | 1 |
| 慢的元件寫在有 state 的元件裡面 | 6 | **1** |
| 慢的元件當成 `children` 傳進去 | 1 | 1 |
| 用 Context，只取沒變的那個欄位 | 6 | **6** ⚠️ |

## 三、先調整結構，不用任何 API

### 把 state 往下放

```tsx
// ❌ 輸入框每打一個字，整個頁面都重新渲染
function Page() {
  const [text, setText] = useState('')
  return (
    <>
      <input value={text} onChange={(e) => setText(e.target.value)} />
      <HugeChart />
    </>
  )
}

// ✅ 只有搜尋框自己會動
function Page() {
  return <><SearchBox /><HugeChart /></>
}
```

### 把不相關的內容當 children 傳進來

state 一定要放在外層時：

```tsx
function Collapsible({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(true)
  return (
    <section>
      <button onClick={() => setOpen(!open)}>切換</button>
      {open && children}
    </section>
  )
}

<Collapsible><HugeChart /></Collapsible>
```

`<HugeChart />` 是在**外面**建立的，`Collapsible` 自己更新時，拿到的 `children` 還是同一個物件，React 就會跳過它。

## 四、React Compiler：自動加上 memo

Compiler 在建置時分析程式，自動做到 `memo`、`useMemo`、`useCallback` 的效果。從上面的表可以看到，一般寫法就能得到手動最佳化的結果。

Vite 專案：

```bash
npm i -D babel-plugin-react-compiler
```

設定方式依打包工具和版本不同，照[官方說明](https://react.dev/learn/react-compiler/introduction)裡對應的工具設定。Next.js 從 15.3.1 起有內建的選項。

前提是遵守 React 的規則：**渲染時不能修改外部變數、不能改 props**。違反規則的元件，Compiler 會直接跳過不處理，不會報錯，只是沒有效果。
在 DevTools 裡，有被處理到的元件名稱旁邊會有 `Memo ✨` 標記。

| | 開了 Compiler 之後 |
|---|---|
| 新的程式 | 不用寫 `memo`、`useMemo`、`useCallback` |
| 舊的程式 | 原本寫的先留著，不用急著刪 |
| Context 造成的渲染 | **不會幫你解決** |
| 演算法本身很慢 | 不會變快 |

## 五、Context：欄位分開放

Context 只要 `value` 變了，**所有**用到它的元件都會重新渲染，就算只用其中一個沒變的欄位：

```tsx
// ❌ theme 變了，只用 user 的元件也跟著動
<AppContext.Provider value={{ user, theme }}>

// ✅ 拆開
<UserContext.Provider value={user}>
  <ThemeContext.Provider value={theme}>
```

Context 適合放「很少變動」的東西：主題、語系、目前使用者。常常變動的共用狀態用 Zustand。

## 六、長清單：只畫看得到的

一萬筆資料就是一萬組 DOM，光是建立和排版就很慢，`memo` 救不了。虛擬捲動只建立畫面上看得到的幾十筆：

```tsx
import { useVirtualizer } from '@tanstack/react-virtual'

function BigList({ items }: { items: Item[] }) {
  const parentRef = useRef<HTMLDivElement>(null)
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 40,             // 每列大約的高度
    overscan: 5,                        // 上下多畫幾列，捲動時不會閃
  })

  return (
    <div ref={parentRef} style={{ height: 600, overflow: 'auto' }}>
      <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
        {virtualizer.getVirtualItems().map((v) => (
          <div
            key={v.key}
            style={{
              position: 'absolute', top: 0, width: '100%',
              height: v.size, transform: `translateY(${v.start}px)`,
            }}
          >
            {items[v.index].name}
          </div>
        ))}
      </div>
    </div>
  )
}
```

先想一下需不需要：分頁、搜尋通常比讓人捲一萬筆更好用。虛擬捲動也會讓瀏覽器的 `Ctrl + F` 找不到沒畫出來的內容。

::: warning key 不要用索引
清單會新增、刪除、排序時，`key={index}` 會讓 React 把資料配到錯的元件上，輸入框的內容、勾選狀態就跟著錯位。用資料自己的 `id`。
:::

## 七、打字時卡住：把重的部分延後

```tsx
const [query, setQuery] = useState('')
const deferredQuery = useDeferredValue(query)
const isStale = query !== deferredQuery

return (
  <>
    <input value={query} onChange={(e) => setQuery(e.target.value)} />
    <div style={{ opacity: isStale ? 0.5 : 1 }}>
      <SlowResults query={deferredQuery} />
    </div>
  </>
)
```

輸入框立刻更新，`SlowResults` 用舊的值先頂著，等有空再算新的；期間又打了字，就放棄舊的重算。
`SlowResults` 要有 `memo` 或 Compiler，否則 `query` 一變它還是會跟著重跑。

這和「等使用者停止打字 300 ms 再做」（debounce）不同：debounce 適合用來**減少 API 請求**，`useDeferredValue` 適合**本地端的重計算**。

## 八、怎麼量

1. React DevTools → **Profiler** → 錄一段操作
2. 看火焰圖：哪些元件有顏色（有渲染）、哪個最寬（最花時間）
3. 設定裡打開「Record why each component rendered」，會寫出原因：state 變了、props 變了、父元件渲染
4. 用**正式版的建置**確認。開發模式慢很多，不能拿來判斷

Chrome 的 Performance 面板可以把 CPU 調慢 4～6 倍，模擬一般手機的速度。

## 參考資料

- [React Compiler：Introduction](https://react.dev/learn/react-compiler/introduction)
- [Zustand：用 selector 避免多餘的重新渲染](/frontend/zustand-selectors)
- [React hooks：useEffect](/frontend/react-hooks-useeffect)
- [網頁效能：LCP、INP、CLS](/frontend/web-vitals)

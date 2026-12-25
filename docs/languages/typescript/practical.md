---
title: TypeScript 實務應用
order: 2
date: 2026-12-15
tags: [typescript, react, zustand, api, tsconfig, zod]
summary: 實務上最常用到 TypeScript 的地方是 React 元件的 props 和事件、API 回應的型別、狀態管理 store；記得型別只在編譯時存在，外部資料要用 Zod 這類工具在執行時驗證。
decideTitle: 決策速查：這裡的型別怎麼寫？
decide:
  - { q: "元件的 props", a: "type Props = {...}" }
  - { q: "input onChange 的事件", a: "React.ChangeEvent<HTMLInputElement>" }
  - { q: "useState 初始是 null", a: "useState<User | null>(null)" }
  - { q: "API 回來的資料", a: "泛型 fetch + Zod 驗證" }
  - { q: "新專案的 tsconfig", a: "開 strict: true" }
---

# TypeScript 實務應用

## 一、React 元件

### Props

```tsx
type ButtonProps = {
  label: string
  variant?: 'primary' | 'secondary'      // 選填，限定幾種值
  disabled?: boolean
  onClick: () => void
}

function Button({ label, variant = 'primary', disabled = false, onClick }: ButtonProps) {
  return (
    <button className={variant} disabled={disabled} onClick={onClick}>
      {label}
    </button>
  )
}

<Button label="送出" onClick={() => {}} />
<Button label="送出" variant="danger" onClick={() => {}} />   // ❌ 不在選項裡
```

### children

```tsx
type CardProps = {
  title: string
  children: React.ReactNode       // 任何可以渲染的東西
}

function Card({ title, children }: CardProps) {
  return (
    <section>
      <h2>{title}</h2>
      {children}
    </section>
  )
}
```

### 繼承原生元素的屬性

```tsx
// 自訂按鈕，也能接收所有原生 <button> 的屬性（type、aria-*…）
type MyButtonProps = React.ComponentProps<'button'> & {
  loading?: boolean
}

function MyButton({ loading, children, ...rest }: MyButtonProps) {
  return <button {...rest} disabled={loading || rest.disabled}>{children}</button>
}
```

### 事件

```tsx
function Form() {
  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    console.log(e.target.value)
  }

  const handleSubmit = (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault()
  }

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {}
  const handleKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {}
  }

  return (
    <form onSubmit={handleSubmit}>
      <input onChange={handleChange} onKeyDown={handleKey} />
    </form>
  )
}
```

::: tip 不知道事件型別怎麼寫
直接寫成行內函式 `onChange={(e) => ...}`，把滑鼠移到 `e` 上，編輯器會顯示型別，再複製出來。
舊文章常見的 `React.FormEvent` 已經標示為棄用，表單送出改用 `React.SubmitEvent`。
:::

### Hooks

```tsx
// 推論得出來就不用寫
const [count, setCount] = useState(0)                    // number

// 初始值是 null 或空陣列時要寫
const [user, setUser] = useState<User | null>(null)
const [items, setItems] = useState<Product[]>([])

// useRef 拿 DOM 元素
const inputRef = useRef<HTMLInputElement>(null)
inputRef.current?.focus()

// 自訂 hook 回傳元組要加 as const，不然會變成陣列
function useToggle(initial = false) {
  const [on, setOn] = useState(initial)
  const toggle = () => setOn((v) => !v)
  return [on, toggle] as const          // readonly [boolean, () => void]
}
```

## 二、API 資料

### 定義回應型別

```ts
// 後端共用的回應格式
type ApiResponse<T> = {
  success: boolean
  data: T
  message?: string
}

type User = {
  id: number
  name: string
  email: string
  role: 'admin' | 'editor' | 'viewer'
}
```

### 泛型 fetch 包裝

```ts
async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    ...init,
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json() as Promise<T>
}

const res = await api<ApiResponse<User[]>>('/api/users')
res.data[0].name       // ✅ 有補全
```

### ⚠️ 型別不會驗證真正的資料

```ts
const res = await api<ApiResponse<User[]>>('/api/users')
// 後端如果回 { data: null }，TypeScript 不知道，執行時才爆
```

`as` 和泛型只是「宣稱」資料長這樣。**外部資料（API、localStorage、表單、URL 參數）要在執行時驗證**，常用 [Zod](https://zod.dev)：

```ts
import { z } from 'zod'

const UserSchema = z.object({
  id: z.number(),
  name: z.string(),
  email: z.email(),                 // Zod 3 的寫法是 z.string().email()
  role: z.enum(['admin', 'editor', 'viewer']),
})

type User = z.infer<typeof UserSchema>   // 型別直接從 schema 產生，不用寫兩次

const json = await fetch('/api/users/1').then((r) => r.json())
const user = UserSchema.parse(json)      // 格式不對會丟錯；通過的話 user 就是 User
```

### try / catch 的錯誤

```ts
try {
  await api('/api/save', { method: 'POST' })
} catch (err) {
  // err 的型別是 unknown（strict 模式）
  if (err instanceof Error) {
    console.error(err.message)
  } else {
    console.error('未知錯誤', err)
  }
}
```

## 三、Zustand store

```ts
import { create } from 'zustand'
import { persist } from 'zustand/middleware'

type Theme = 'light' | 'dark'

type SettingsState = {
  theme: Theme
  fontSize: number
  setTheme: (t: Theme) => void
  increaseFont: () => void
}

export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      theme: 'light',
      fontSize: 16,
      setTheme: (theme) => set({ theme }),
      increaseFont: () => set((s) => ({ fontSize: s.fontSize + 1 })),
    }),
    { name: 'settings' }
  )
)

// 使用
const theme = useSettings((s) => s.theme)     // Theme
```

> 注意 `create<State>()(...)` 有**兩組括號**。這是 Zustand 為了讓型別推論和 middleware 正常運作的寫法。

## 四、物件與資料處理

### 從常數產生型別，只維護一份

```ts
const STATUS_LABEL = {
  draft: '草稿',
  published: '已發布',
  archived: '已封存',
} as const

type Status = keyof typeof STATUS_LABEL     // 'draft' | 'published' | 'archived'

function label(s: Status) {
  return STATUS_LABEL[s]
}
```

### 陣列的 filter 去掉 null

```ts
const list = [1, null, 2, undefined, 3]

const nums = list.filter((x) => x != null)   // number[]
```

TypeScript 5.5 起會自動推論。更舊的版本要自己寫明：`list.filter((x): x is number => x != null)`。

### 表單狀態

```ts
type FormValues = {
  title: string
  tags: string[]
  publishAt: string
}

type FormErrors = Partial<Record<keyof FormValues, string>>
// { title?: string; tags?: string; publishAt?: string }

const errors: FormErrors = { title: '標題必填' }
```

### 從函式推出型別

```ts
async function getProfile() {
  return { id: 1, name: '小明', tags: ['ts'] }
}

type Profile = Awaited<ReturnType<typeof getProfile>>
// { id: number; name: string; tags: string[] }
```

## 五、型別宣告檔（.d.ts）

### 環境變數（Vite）

哪些變數會公開、`.env` 檔的優先順序，見 [Vite 的環境變數](/tools/vite)。這裡是幫它加上型別：

```ts
// src/vite-env.d.ts
/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL: string
  readonly VITE_SSO_URL: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

// 使用時就有補全
import.meta.env.VITE_API_URL
```

### 擴充全域物件

```ts
// global.d.ts
declare global {
  interface Window {
    __APP_VERSION__: string
  }
}
export {}
```

### 套件沒有型別時

```bash
npm install -D @types/lodash     # 先找社群維護的型別
```

```ts
// 找不到的話，先宣告成 any 讓它能編譯
declare module 'some-old-lib'
```

## 六、tsconfig.json 重要設定

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "jsx": "react-jsx",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "skipLibCheck": true,
    "noEmit": true,
    "types": ["vite/client"],
    "paths": { "@/*": ["./src/*"] }
  },
  "include": ["src"]
}
```

| 設定 | 作用 |
|---|---|
| `strict` | 開啟所有嚴格檢查。TypeScript 6 起預設就是開的，寫出來比較清楚 |
| `noUncheckedIndexedAccess` | `arr[0]` 的型別會帶上 `undefined`，避免取到不存在的元素 |
| `target` | 編譯成哪個版本的 JavaScript |
| `module` / `moduleResolution` | 模組系統；用 Vite 等打包工具時用 `bundler` |
| `jsx` | React 17+ 用 `react-jsx` |
| `noEmit` | 只檢查不輸出（交給 Vite / esbuild 編譯時用） |
| `skipLibCheck` | 不檢查 `node_modules` 裡的型別，加快速度 |
| `types` | 要載入哪些全域型別。用到 Node.js 的 `process` 就加 `"node"` |
| `paths` | 路徑別名，`import x from '@/utils'`（打包工具也要設定） |

::: warning 從舊專案升級到 TypeScript 6、7
這些設定的行為變了，照舊文章設定會出錯：

| 舊的設定 | 現在 |
|---|---|
| `"baseUrl": "."` | 7 已移除，出現 `TS5102`。刪掉它，`paths` 的值改成 `./` 開頭 |
| `"moduleResolution": "node"` | 7 已移除，改用 `bundler` 或 `nodenext` |
| `"target": "ES5"` | 7 已移除 |
| 沒寫 `types` | 以前會自動載入全部的 `@types/*`，現在預設是空的，出現 `Cannot find name 'process'` |
:::

### strict 開了哪些檢查

| 子選項 | 抓什麼 |
|---|---|
| `strictNullChecks` | 可能是 null / undefined 卻直接用 |
| `noImplicitAny` | 沒寫型別、推論成 any |
| `strictFunctionTypes` | 函式參數型別不相容 |
| `useUnknownInCatchVariables` | `catch (err)` 的 err 是 unknown |

## 七、實務上的好習慣

- **開 `strict`**，不要為了消除紅線關掉它
- **不用 `any`**，不確定就用 `unknown` 再縮小
- **少用 `as` 和 `!`**，能用 `if` 縮小就用 `if`
- **型別從單一來源產生**：從常數用 `as const`、從 schema 用 `z.infer`、從函式用 `ReturnType`
- **外部資料要驗證**：TypeScript 管不到執行時
- **CI 加上型別檢查**：`tsc --noEmit`，型別錯就不讓合併

## 參考資料

- [React TypeScript Cheatsheet](https://react-typescript-cheatsheet.netlify.app/)
- [Zustand：TypeScript 指南](https://zustand.docs.pmnd.rs/guides/typescript)
- [Zod 官方文件](https://zod.dev)
- [TypeScript：tsconfig 參考](https://www.typescriptlang.org/tsconfig)
- [TypeScript 基本語法](/languages/typescript/basics)
- [TypeScript 進階型別](/languages/typescript/advanced-types)（品牌型別、mapped type、Omit 的坑）

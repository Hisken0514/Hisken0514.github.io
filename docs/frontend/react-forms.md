---
title: React 表單：保留輸入、錯誤訊息、中文輸入法
date: 2026-12-25
tags: [react, form, useactionstate, zod, formdata, react-hook-form, validation, ime, accessibility, react19]
summary: 大部分的表單不用替每個欄位寫 useState，送出時用 FormData 一次拿就好。React 19 的 form action 會在送出後自動清空欄位，驗證失敗時使用者打的字會不見；用 onSubmit 搭配 useActionState 就沒有這個問題。
decideTitle: 決策速查：該用哪種寫法？
decide:
  - { q: "登入、新增、編輯這類一般表單", a: "不受控欄位 + FormData + useActionState" }
  - { q: "邊打字邊要有反應（搜尋、試算）", a: "受控，用 useState" }
  - { q: "欄位很多、可以動態增減", a: "React Hook Form" }
  - { q: "按 Enter 就送出的輸入框", a: "先檢查 isComposing，不然選字時就送出" }
  - { q: "防止重複送出", a: "按鈕 disabled，後端再用唯一的 key 擋一次" }
---

# React 表單：保留輸入、錯誤訊息、中文輸入法

範例用 React 19.3、Zod 4.6 執行過。

## 一、受控和不受控

| | 受控 | 不受控 |
|---|---|---|
| 值存在哪裡 | React 的 state | 瀏覽器的輸入框自己存 |
| 寫法 | `value={x} onChange={…}` | `defaultValue={x}`，送出時讀 |
| 每打一個字 | 元件重新渲染 | 不渲染 |
| 適合 | 即時搜尋、試算、欄位互相影響 | 送出時才處理的表單 |

大部分的表單只在**送出的那一刻**需要值，用不受控就夠了，不用每個欄位各寫一個 `useState`。

## 二、一個完整的表單

包含驗證、錯誤訊息、送出中狀態、成功後清空：

```tsx
import { startTransition, useActionState, useEffect, useRef } from 'react'
import { z } from 'zod'

const OrderSchema = z.object({
  name: z.string().trim().min(1, '請填姓名'),
  email: z.email('Email 格式不對'),
  qty: z.string().min(1, '請填數量')
    .pipe(z.coerce.number<string>('請填數字').int('要是整數').min(1, '至少 1 個')),
})

type State = {
  status: 'idle' | 'saved' | 'error'
  errors: Partial<Record<keyof z.infer<typeof OrderSchema>, string[]>>
}

async function saveOrder(_prev: State, formData: FormData): Promise<State> {
  const result = OrderSchema.safeParse(Object.fromEntries(formData))
  if (!result.success) {
    return { status: 'error', errors: z.flattenError(result.error).fieldErrors }
  }
  await postOrder(result.data)          // 呼叫 API，後端要再驗證一次
  return { status: 'saved', errors: {} }
}

export function OrderForm() {
  const [state, submit, pending] = useActionState(saveOrder, { status: 'idle', errors: {} })
  const formRef = useRef<HTMLFormElement>(null)

  useEffect(() => {
    const form = formRef.current
    if (state.status === 'error') {
      form?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()   // 跳到第一個錯誤
    }
    if (state.status === 'saved') form?.reset()
  }, [state])

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        const formData = new FormData(e.currentTarget)
        startTransition(() => submit(formData))
      }}
    >
      <Field label="姓名" name="name" error={state.errors.name} autoComplete="name" />
      <Field label="Email" name="email" error={state.errors.email} type="email" autoComplete="email" />
      <Field label="數量" name="qty" error={state.errors.qty} inputMode="numeric" />
      <button disabled={pending}>{pending ? '儲存中…' : '儲存'}</button>
      {state.status === 'saved' && <p role="status">已儲存</p>}
    </form>
  )
}
```

欄位抽成一個元件，把標籤、輸入框、錯誤訊息接在一起：

```tsx
import { useId, type ComponentProps } from 'react'

function Field({ label, error, ...input }: { label: string; error?: string[] } & ComponentProps<'input'>) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        aria-invalid={!!error}
        aria-describedby={error ? `${id}-error` : undefined}
        {...input}
      />
      {error && <p id={`${id}-error`} role="alert">{error[0]}</p>}
    </div>
  )
}
```

- `htmlFor` 接好之後，點標籤文字就會選到輸入框，手機上特別有感
- `aria-describedby` 讓螢幕報讀軟體在輸入框被選到時，把錯誤一起唸出來
- `noValidate` 關掉瀏覽器內建的提示框，改用自己的樣式。不需要自訂樣式的話，`required`、`type="email"` 就夠用，連 Zod 都不必

::: danger 前端驗證只是為了好用
攻擊者不會用你的表單，會直接呼叫 API。**後端一定要自己驗證一次**。前後端都是 TypeScript 時，同一份 Zod schema 可以共用。
:::

## 三、為什麼不直接寫 form action

React 19 可以把函式直接交給 `<form action={…}>`，寫起來更短，但有一個行為要先知道：**函式執行完，不受控的欄位會自動清空，不管成功還是失敗**。

填了五個欄位，只有 Email 格式錯，送出之後：

| 寫法 | 姓名 | Email | 數量 | 縣市（select） |
|---|---|---|---|---|
| 送出前 | 小明 | abc | 5 | 台中 |
| `<form action={submit}>` | **空白** | **空白** | **1** | **台北** |
| 同上，把值放進 state 再給 `defaultValue` | 小明 | abc | 5 | **台北** |
| 上一節的 `onSubmit` 寫法 | 小明 | abc | 5 | 台中 |

第三列的 `<select>` 就算給了 `defaultValue` 還是會跳回第一次的值，要另外加 `key` 逼它重建：

```tsx
<select key={state.values?.city} name="city" defaultValue={state.values?.city ?? 'tp'}>
```

什麼時候才用 `action`：搭配 Next.js 的 Server Actions，而且想讓表單在 [JS 還沒載入完](/frontend/ssr-hydration)時就能送出。這種情況要把使用者填的值一起回傳，填回 `defaultValue`。

## 四、FormData 和 Zod 的轉型陷阱

`FormData` 拿到的**全部是字串**（檔案除外），轉型時有幾個安靜的陷阱：

| 輸入 | `z.coerce.number()` | 問題 |
|---|---|---|
| `''`（沒填） | `0` | **沒填變成 0，驗證還通過** |
| `' '` | `0` | 同上 |
| `'abc'` | 錯誤 | 正常 |

所以上面的 `qty` 先用 `z.string().min(1)` 檢查有沒有填，再轉成數字。

| 情況 | 會發生什麼 | 怎麼處理 |
|---|---|---|
| `z.coerce.boolean()` 收到 `'false'` | 變成 `true`（非空字串都是 true） | 用 `z.stringbool()`，或比對 `=== 'true'` |
| checkbox 沒勾 | **整個欄位不存在**，不是 `false` | `formData.get('agree') === 'on'` |
| 好幾個同名的 checkbox | `Object.fromEntries` 只留最後一個 | `formData.getAll('tag')` |
| 欄位沒寫 `name` | 不會出現在 FormData | 補上 `name` |
| 欄位是 `disabled` | 不會出現在 FormData | 改用 `readOnly` |

## 五、中文輸入法：按 Enter 選字就被送出

聊天室、搜尋框常寫「按 Enter 送出」。用注音、拼音輸入時，Enter 也是**確認選字**，結果字還沒選完就送出去了。

組字中和組完字，按下 Enter 得到的事件不一樣：

```
組字中：   key=Enter  isComposing=true   keyCode=229
組完字：   key=Enter  isComposing=false  keyCode=13
```

```tsx
<input
  onKeyDown={(e) => {
    if (e.key !== 'Enter') return
    if (e.nativeEvent.isComposing || e.keyCode === 229) return   // 還在選字
    send(e.currentTarget.value)
  }}
/>
```

`keyCode` 雖然標示為棄用，這裡還是需要：Safari 在選字結束的那一下，`isComposing` 已經是 `false`，只剩 `229` 可以判斷。

`<form>` 裡單一輸入框按 Enter 自動送出，是瀏覽器自己處理的，不會有這個問題。能用表單就不要自己接 `keydown`。

## 六、重複送出

`disabled={pending}` 擋得住一般人連點兩下，但不是百分之百：

```
連按兩下                   → 送出 1 次
程式在同一瞬間觸發兩次      → 送出 2 次
```

網路逾時後使用者重按、或重新整理再送一次，前端也管不到。會扣款、下單的動作，**後端要能認出同一次操作**：

```tsx
const [key] = useState(() => crypto.randomUUID())   // 打開表單時產生一次
// 送出時放在標頭 Idempotency-Key，後端把它存成唯一值，第二次就回傳第一次的結果
```

後端的做法見 [HTTP 方法與狀態碼](/frontend/http-methods-status)。

## 七、讓手機好填一點

| 屬性 | 效果 |
|---|---|
| `inputMode="numeric"` | 跳出數字鍵盤 |
| `type="tel"`、`type="email"` | 對應的鍵盤 |
| `autoComplete="name"`、`"email"`、`"street-address"` | 瀏覽器自動帶入 |
| `autoComplete="current-password"`、`"new-password"` | 密碼管理工具才知道要填舊的還是產生新的 |
| `autoComplete="one-time-code"` | 簡訊驗證碼自動帶入 |
| `enterKeyHint="next"`、`"send"` | 改鍵盤右下角按鈕的文字 |

- 數量、身分證、信用卡號不要用 `type="number"`：滑鼠滾輪會改到值，前面的 0 也會不見。用 `inputMode="numeric"` 就好
- iPhone 上字級小於 16px 的輸入框，點下去整個畫面會放大。輸入框的字設成 16px 以上

## 八、欄位很多時：React Hook Form

欄位幾十個、可以新增刪除列、要邊填邊驗證，就交給套件：

```tsx
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'

function OrderForm() {
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm({
    resolver: zodResolver(OrderSchema),               // 同一份 schema
    defaultValues: { name: '', email: '', qty: '1' },
  })

  return (
    <form noValidate onSubmit={handleSubmit(async (data) => { await postOrder(data) })}>
      <input {...register('name')} />
      <input {...register('email')} />
      {errors.email && <p role="alert">{errors.email.message}</p>}
      <input {...register('qty')} inputMode="numeric" />
      <button disabled={isSubmitting}>儲存</button>
    </form>
  )
}
```

它底層也是不受控欄位，在姓名打 10 個字，元件重新渲染 **0 次**。驗證失敗時會自動跳到第一個錯誤的欄位。

## 九、檢查清單

- [ ] 驗證失敗後，使用者打的字還在嗎？
- [ ] 每個欄位都有 `label`，點文字會選到輸入框嗎？
- [ ] 用注音選字時按 Enter，會不會誤送？
- [ ] 數字欄位不填，會不會變成 0？
- [ ] 連點、重新整理再送，後端會不會建立兩筆？
- [ ] 只用鍵盤（Tab、Enter）填得完嗎？
- [ ] 後端有自己驗證嗎？

## 參考資料

- 本篇的結果用 React 19.3、React Hook Form 7.94、Zod 4.6、Chromium 實際測試；Safari 的 `keyCode 229` 沒有實機驗證
- [React hooks：useEffect](/frontend/react-hooks-useeffect)
- [TypeScript 實務應用](/languages/typescript/practical)（Zod、事件型別）
- [TanStack Query](/frontend/tanstack-query)（送出後更新列表、樂觀更新）
- [XSS 與 CSRF](/frontend/xss-csrf)

---
title: 前端測試：Vitest、Testing Library 與 Playwright 各測什麼
date: 2026-12-25
tags: [testing, vitest, testing-library, playwright, msw, e2e, unit-test, react, ci, jsdom]
summary: 計算邏輯用 Vitest 測，數量最多、最快；畫面互動用 Testing Library，用「使用者看得到的東西」去找元素；最重要的幾條流程才用 Playwright 開真的瀏覽器跑。測行為，不要測元件內部怎麼寫。
decideTitle: 決策速查：這個該用哪一種測？
decide:
  - { q: "算金額、轉換資料的函式", a: "Vitest，直接呼叫函式" }
  - { q: "按了按鈕，畫面有沒有變", a: "Testing Library + user-event" }
  - { q: "元件會呼叫 API", a: "用 MSW 攔下請求，回傳假資料" }
  - { q: "登入、下單這類關鍵流程", a: "Playwright，數量控制在個位數" }
  - { q: "排版、拖曳、canvas", a: "jsdom 測不到，用 Playwright" }
---

# 前端測試：Vitest、Testing Library 與 Playwright 各測什麼

範例用 Vitest 5.1、Testing Library 16、MSW 3、Playwright 1.63 執行過。

## 一、三種測試怎麼分工

| | 單元測試 | 元件測試 | 端對端（E2E） |
|---|---|---|---|
| 工具 | Vitest | Vitest + Testing Library | Playwright |
| 在哪裡跑 | Node | Node，用 jsdom 模擬瀏覽器 | 真的瀏覽器 |
| 測什麼 | 函式的輸入和輸出 | 使用者操作後，畫面對不對 | 從頭到尾走完一個流程 |
| 速度 | 一個幾毫秒 | 一個幾十毫秒 | 一個幾百毫秒到幾秒 |
| 數量 | 最多 | 中等 | 只測最重要的幾條 |
| 壞掉時 | 一眼就知道哪裡錯 | 大概知道 | 要花時間找 |

> 重點：把**計算邏輯從元件裡抽出來**變成一般的函式，最難測的部分就變成最好測的。

## 二、設定

```bash
npm install -D vitest jsdom msw \
  @testing-library/react @testing-library/user-event @testing-library/jest-dom
```

```ts
// vite.config.ts
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],      // 不要去抓 e2e/ 裡 Playwright 的測試
    setupFiles: './src/test/setup.ts',
  },
})
```

```ts
// src/test/setup.ts
import '@testing-library/jest-dom/vitest'
import { afterAll, afterEach, beforeAll } from 'vitest'
import { cleanup } from '@testing-library/react'
import { server } from './server'

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))   // 沒準備到的請求直接失敗
afterEach(() => {
  cleanup()                 // 清掉畫面
  server.resetHandlers()    // 還原個別測試改過的假 API
})
afterAll(() => server.close())
```

```bash
npx vitest          # 監看模式，存檔就重跑相關的測試
npx vitest run      # 跑一次就結束，給 CI 用
```

## 三、單元測試

```ts
// total.ts
export type Line = { price: number; qty: number }

export function orderTotal(lines: Line[], coupon = 0) {
  const sum = lines.reduce((s, l) => s + l.price * l.qty, 0)
  const shipping = sum === 0 || sum >= 1000 ? 0 : 60
  return Math.max(0, sum - coupon) + shipping
}
```

```ts
// total.test.ts
import { describe, expect, test } from 'vitest'
import { orderTotal } from './total'

describe('orderTotal', () => {
  test.each([
    { sum: 999, expected: 1059 },     // 差一元，要運費
    { sum: 1000, expected: 1000 },    // 剛好
    { sum: 0, expected: 0 },          // 空的購物車不收運費
  ])('小計 $sum → 應付 $expected', ({ sum, expected }) => {
    expect(orderTotal([{ price: sum, qty: 1 }])).toBe(expected)
  })

  test('折扣超過金額時，不會變成負的', () => {
    expect(orderTotal([{ price: 100, qty: 1 }], 500)).toBe(60)
  })
})
```

錯誤最常藏在**邊界**：剛好等於、差一個、空的、負的、超大的。與其寫很多普通的例子，不如把邊界各寫一個。

## 四、元件測試：像使用者一樣操作

用 MSW 在網路層攔下請求，元件的程式碼完全不用改：

```ts
// src/test/server.ts
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'

export const server = setupServer(
  http.get('/api/orders', () => HttpResponse.json([{ id: 1, title: '筆電' }])),
  http.post('/api/orders', async ({ request }) => {
    const body = (await request.json()) as { title: string }
    return HttpResponse.json({ id: 2, title: body.title }, { status: 201 })
  }),
)
```

```tsx
import { expect, test } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { server } from '../test/server'
import { OrderPage } from './OrderPage'

test('新增訂單後出現在清單', async () => {
  const user = userEvent.setup()
  render(<OrderPage />)

  expect(await screen.findByText('筆電')).toBeVisible()          // 等 API 回來

  await user.type(screen.getByLabelText('品名'), '螢幕')
  await user.click(screen.getByRole('button', { name: '新增' }))

  expect(await screen.findByText('螢幕')).toBeVisible()
  expect(screen.getByLabelText('品名')).toHaveValue('')
})

test('API 失敗時顯示錯誤', async () => {
  server.use(http.get('/api/orders', () => new HttpResponse(null, { status: 500 })))
  render(<OrderPage />)
  expect(await screen.findByRole('alert')).toHaveTextContent('訂單載入失敗')
})
```

**失敗的情況一定要測**，這是手動測試最常漏掉的。

### 找元素：用使用者看得到的東西

| 優先順序 | 方法 | 找什麼 |
|---|---|---|
| 1 | `getByRole('button', { name: '新增' })` | 按鈕、連結、標題、輸入框 |
| 2 | `getByLabelText('品名')` | 表單欄位 |
| 3 | `getByText('筆電')` | 一般文字 |
| 4 | `getByTestId('chart')` | 真的沒別的辦法時 |

不要用 class 名稱或 DOM 結構找，改個樣式測試就全壞。`getByRole` 找不到按鈕的時候，通常是因為你用了 `<div onClick>`，那**也是螢幕報讀軟體和鍵盤使用者找不到它的原因**，該改的是元件（見[無障礙](/frontend/accessibility)）。

### get、find、query 的差別

| | 找不到時 | 用在 |
|---|---|---|
| `getBy…` | 立刻報錯 | 現在就應該在畫面上 |
| `await findBy…` | 等一下再試，預設最多 1 秒 | 等 API、等動畫 |
| `queryBy…` | 回傳 `null` | 確認**不存在**：`expect(queryByText('x')).not.toBeInTheDocument()` |

最常見的錯誤是該用 `findBy` 卻用了 `getBy`。訊息會把當時的畫面印出來，看到「載入中…」就知道是太早找了：

```
TestingLibraryElementError: Unable to find an element with the text: 筆電.
<p>
  載入中…
</p>
```

## 五、時間：不要真的等

「3 秒後提示消失」不用真的等 3 秒：

```tsx
beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }) })
afterEach(() => { vi.useRealTimers() })

test('提示 3 秒後消失', async () => {
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
  render(<Toast />)
  await user.click(screen.getByRole('button', { name: '存' }))
  expect(screen.getByRole('status')).toBeVisible()

  act(() => { vi.advanceTimersByTime(3000) })          // 直接快轉 3 秒
  expect(screen.queryByRole('status')).not.toBeInTheDocument()
})
```

- `userEvent` 內部也有等待，一定要把 `advanceTimers` 交給它，不然會卡住
- 快轉會改到 React 的 state，要包在 `act` 裡，不然畫面還沒更新就檢查了
- 日期相關的測試用 `vi.setSystemTime(new Date('2026-02-28'))` 固定今天，不然月底才會壞

## 六、jsdom 測不到什麼

jsdom 只有 DOM，**沒有真的排版和繪圖**：

| 東西 | 在 jsdom 裡 |
|---|---|
| `getBoundingClientRect()` 的寬高 | 永遠是 `0`，就算有寫 `width: 200px` |
| `IntersectionObserver`、`ResizeObserver` | 沒有，要自己補假的 |
| `scrollIntoView` | 沒有 |
| `<canvas>` 的 `getContext()` | `null` |
| 手機版的排版、RWD | 測不出來 |

拖曳、虛擬捲動、圖表、3D 這類依賴尺寸的功能，直接用 Playwright。WebXR 的互動可以用模擬器跑，見 [WebXR 基礎](/xr/webxr-basics)。

## 七、端對端測試

```bash
npm init playwright@latest
```

```ts
// playwright.config.ts
import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  retries: process.env.CI ? 2 : 0,
  use: {
    baseURL: 'http://localhost:4173',
    trace: 'on-first-retry',           // 失敗重跑時錄下每一步
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: 'npm run build && npm run preview',    // 測打包後的結果，不是開發模式
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
  },
})
```

```ts
// e2e/order.spec.ts
import { expect, test } from '@playwright/test'

test('可以新增訂單', async ({ page }) => {
  await page.route('/api/orders', async (route) => {
    if (route.request().method() === 'POST') {
      const { title } = route.request().postDataJSON()
      await route.fulfill({ status: 201, json: { id: 2, title } })
    } else {
      await route.fulfill({ json: [{ id: 1, title: '筆電' }] })
    }
  })

  await page.goto('/')
  await page.getByLabel('品名').fill('螢幕')
  await page.getByRole('button', { name: '新增' }).click()
  await expect(page.getByRole('listitem')).toHaveText(['筆電', '螢幕'])
})
```

```
✓  1 [desktop] › e2e/order.spec.ts:3:1 › 可以新增訂單 (296ms)
✓  2 [mobile] › e2e/order.spec.ts:3:1 › 可以新增訂單 (304ms)
```

| 指令 | 做什麼 |
|---|---|
| `npx playwright test --ui` | 看著瀏覽器一步一步跑 |
| `npx playwright codegen 網址` | 錄下你的操作，產生測試碼 |
| `npx playwright show-trace trace.zip` | 打開 CI 上失敗的錄影，每一步的畫面、請求都在 |

::: warning 不要用固定秒數等待
`waitForTimeout(2000)` 在自己電腦會過，在 CI 上偶爾失敗。`await expect(…).toBeVisible()` 會自動重試到出現為止，又快又穩。測試「有時過、有時不過」，九成是這個原因。
:::

## 八、放進 CI

```yaml
- run: npm ci
- run: npx tsc -b
- run: npx vitest run
- run: npx playwright install --with-deps chromium
- run: npx playwright test
- uses: actions/upload-artifact@v4
  if: failure()
  with:
    name: playwright-trace
    path: test-results/
```

完整的 workflow 寫法見 [GitHub Actions](/devops/github-actions)。

## 九、該測什麼、不該測什麼

| ✅ 值得測 | ❌ 不用測 |
|---|---|
| 金額、權限、日期的計算 | 套件本身的功能（React 會不會渲染） |
| 出過的 bug：先寫一個會失敗的測試，再修 | 畫面上的每一段文字、每一個 class |
| API 失敗、空資料、沒有權限的畫面 | 元件的 state 叫什麼名字、呼叫了幾次 |
| 登入、付款這類壞掉就很嚴重的流程 | 為了讓覆蓋率好看而寫的測試 |

判斷標準：**重構程式、行為沒變的時候，測試不應該壞**。會壞就代表測到了內部寫法。

## 參考資料

- 本篇的測試都實際執行通過；MSW 的選項名稱（3.0 改成 `onUnhandledFrame`）以套件的型別說明為準
- [GitHub Actions](/devops/github-actions)
- [Python 專案環境](/languages/python/project-uv)（pytest）
- [React 表單](/frontend/react-forms)
- [Vite](/tools/vite)

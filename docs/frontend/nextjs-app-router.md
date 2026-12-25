---
title: Next.js App Router 重點：元件分工、快取、proxy 與 rewrites
date: 2026-12-25
tags: [nextjs, react, app-router, server-component, proxy, middleware, rewrites, cache, docker]
summary: App Router 的元件預設在伺服器執行，需要互動的才加 'use client'。最容易踩到的是快取：舊模式的頁面可能在建置時就固定住資料，新模式（Cache Components）則要自己標示哪些要快取。Next.js 16 把 middleware 改名成 proxy。
decideTitle: 決策速查：該用哪一個？
decide:
  - { q: "抓資料、讀資料庫、用到金鑰", a: "Server Component（預設）" }
  - { q: "useState、onClick、瀏覽器 API", a: "'use client'" }
  - { q: "沒登入就導去登入頁", a: "proxy.ts，但頁面和 API 仍要再驗一次" }
  - { q: "/api 轉給另一個後端", a: "next.config 的 rewrites" }
  - { q: "資料一直是舊的", a: "先看 build 輸出，那一頁是 ○ 還是 ƒ" }
  - { q: "自己的伺服器用 Docker 部署", a: "output: 'standalone'" }
---

# Next.js App Router 重點：元件分工、快取、proxy 與 rewrites

> 內容：Next.js 16.5、React 19.3。文中的建置輸出和狀態碼都是用一個小專案實際跑出來的。

## 一、檔案就是路由

```
app/
├── layout.tsx            共用外框，切換頁面時不會重新建立
├── page.tsx              /
├── loading.tsx           這一層載入中的畫面
├── error.tsx             這一層出錯的畫面（必須是 'use client'）
├── not-found.tsx         404
├── orders/
│   ├── page.tsx          /orders
│   └── [id]/page.tsx     /orders/5
└── api/hello/route.ts    /api/hello（後端端點）
```

只有 `page.tsx` 和 `route.ts` 會變成網址，其他檔案放在旁邊不會被公開，元件可以直接和頁面放一起。

動態路由的 `params`、`searchParams` 是 **Promise**，要 `await`（舊教學沒有）：

```tsx
export default async function Order(
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  return <h1>訂單 {id}</h1>
}
```

## 二、Server Component 和 Client Component

| | Server Component（預設） | Client Component（`'use client'`） |
|---|---|---|
| 在哪執行 | 只在伺服器 | 伺服器先產生 HTML，再到瀏覽器執行 |
| 可以 `async` / `await` | ✅ | ❌ |
| 讀資料庫、用金鑰 | ✅ | ❌ 程式碼會送到瀏覽器 |
| `useState`、`onClick`、`window` | ❌ | ✅ |
| 送到瀏覽器的 JS | 沒有 | 有 |

原則：**外層盡量是 Server Component，只把需要互動的小塊標成 `'use client'`。**

```tsx
// app/page.tsx（伺服器）
import LikeButton from './like-button'

export default async function Page() {
  const post = await db.post.findFirst()
  return (
    <article>
      <h1>{post.title}</h1>
      <LikeButton postId={post.id} />
    </article>
  )
}
```

```tsx
// app/like-button.tsx（瀏覽器）
'use client'
import { useState } from 'react'

export default function LikeButton({ postId }: { postId: number }) {
  const [liked, setLiked] = useState(false)
  return <button onClick={() => setLiked(!liked)}>{liked ? '♥' : '♡'}</button>
}
```

- `'use client'` 是一條**界線**：它 import 進來的檔案也都會變成瀏覽器端的程式
- 從伺服器傳給 Client Component 的 props 會寫進 HTML，**使用者看得到**。不要把整筆使用者資料傳過去，只傳需要的欄位

::: danger 'use client' 的元件一樣會在伺服器跑一次
第一次載入時，伺服器會先執行它來產生 HTML。直接寫 `window`、`localStorage` 會出錯，要放進 `useEffect` 或事件處理函式。
兩邊畫出來不一樣時會發生什麼、時間和深色模式怎麼處理，見 [SSR 與 hydration](/frontend/ssr-hydration)。
:::

## 三、快取：先搞清楚是哪一種模式

建置時會列出每一頁的狀態，**這是查快取問題的第一步**：

```
┌ ○ /                 ○ Static：建置時就產生好，所有人看到同一份
├ ƒ /orders/[id]      ƒ Dynamic：每次請求都重新執行
└ ◐ /products         ◐ Partial Prerender：外框固定，裡面有一部分即時
```

### 舊的模式（沒有開 cacheComponents）

一個頁面只要沒用到 `cookies()`、`params` 這類「請求才知道」的東西，就會在**建置時**執行一次，然後固定住：

```tsx
// 每次重新整理，看到的都是「建置當時」的資料
export default async function Page() {
  const res = await fetch('https://api.example.com/news')
  return <News items={await res.json()} />
}
```

實測後端回傳遞增的編號，不管重新整理幾次都是 `#1`。改變行為的方法：

| 寫在 `page.tsx` 最上面 | 效果 |
|---|---|
| `export const dynamic = 'force-dynamic'` | 每次請求都重新抓 |
| `export const revalidate = 60` | 最多 60 秒更新一次。過期後的**第一個人仍看到舊的**，同時在背景更新 |

### 新的模式（Cache Components）

用 `create-next-app` 建立的新專案預設開啟，舊專案要自己在設定打開：

```ts
// next.config.ts
const config: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
}
```

規則反過來了：**預設不快取，要快取的自己標**，即時的部分要包在 `<Suspense>` 裡：

```tsx
import { Suspense } from 'react'
import { cacheLife } from 'next/cache'

async function getNews() {
  'use cache'
  cacheLife('hours')
  return (await fetch('https://api.example.com/news')).json()
}

export default async function Page() {
  return (
    <>
      <News items={await getNews()} />            {/* 快取，直接在 HTML 裡 */}
      <Suspense fallback={<p>載入中…</p>}>
        <LiveStock />                             {/* 每次請求都是新的 */}
      </Suspense>
    </>
  )
}
```

沒有標示又沒包 `<Suspense>`，**建置會直接失敗**：

```
Error: Route "/": Next.js encountered uncached or runtime data during prerendering.
```

好處是不會再「不知不覺被快取」，每一塊資料的行為都寫在程式裡。

### 資料改了，要馬上更新

用 `cacheTag('posts')` 替快取貼標籤，修改資料之後呼叫 `revalidateTag` 或 `updateTag` 讓它失效。詳細用法看官方的 Revalidating 頁面。

## 四、proxy.ts（以前叫 middleware.ts）

在頁面執行**之前**先跑的一段程式。Next.js 16 把 `middleware` 改名成 `proxy`，舊檔名還能用，但會出現警告：

```bash
npx @next/codemod@canary middleware-to-proxy .   # 自動改檔名和函式名
```

```ts
// proxy.ts，和 app/ 同一層
import { NextResponse, type NextRequest } from 'next/server'

export function proxy(request: NextRequest) {
  if (!request.cookies.has('sid')) {
    const url = new URL('/login', request.url)
    url.searchParams.set('next', request.nextUrl.pathname)
    return NextResponse.redirect(url)
  }
  return NextResponse.next()
}

export const config = {
  matcher: ['/orders/:path*', '/admin/:path*'],
}
```

::: warning 沒寫 matcher，連 CSS、JS 都會被攔下來
預設**每一個請求**都會執行，包含 `/_next/static`。沒登入就導頁的邏輯，會讓登入頁的樣式和腳本也載入失敗。
用「列出要保護的路徑」比「排除不用保護的」安全。如果真的要用排除法，記得把 `/.well-known` 也排除，見 [登入檢查擋掉 /.well-known](/pitfalls/auth-middleware-blocks-oauth-discovery)。
:::

::: danger 不能只靠 proxy 保護資料
它適合做「快速導頁」：只檢查有沒有 Cookie。真正的登入驗證和權限檢查，要在頁面、Route Handler、Server Action **裡面再做一次**。
matcher 改一個字、頁面搬個位置，就可能漏掉保護，而且不會有任何錯誤。
:::

## 五、rewrites：把 /api 轉給後端

後端是另一個服務（.NET、Go）時，讓瀏覽器只跟 Next.js 說話，就沒有 [CORS](/frontend/cors) 問題，Cookie 也能正常運作：

```ts
// next.config.ts
async rewrites() {
  return [
    { source: '/api/:path*', destination: 'http://backend:8080/api/:path*' },
  ]
}
```

| | `rewrites` | `redirects` |
|---|---|---|
| 網址列 | **不變**，使用者不知道 | 變成新的網址 |
| 狀態碼 | 沿用後端回的 | `permanent: true` 是 308，否則 307 |
| 用在 | 代理後端、隱藏內部服務 | 網址改版 |

注意：

- 後端收到的 `Host` 會是 `backend:8080`，不是使用者看到的網域。需要組完整網址時，見 [用 Request.Host 組對外網址](/pitfalls/request-host-public-url)
- `destination` 在**建置時**就決定了，用環境變數的話，建映像時就要給正確的值

## 六、Route Handler 和 Server Action

| | Route Handler（`route.ts`） | Server Action（`'use server'`） |
|---|---|---|
| 形式 | 一般的 HTTP API | 從元件直接呼叫的函式 |
| 適合 | 給手機 App、其他系統、webhook 呼叫 | 自己網頁上的表單、按鈕 |

```ts
// app/api/orders/route.ts
export async function POST(request: Request) {
  const body = await request.json()
  // …驗證身分、驗證輸入…
  return Response.json({ id: 1 }, { status: 201 })
}
```

::: danger Server Action 是公開的端點
雖然寫起來像一般函式，但它會變成一個可以被任何人 `POST` 的網址。參數可以被竄改，也不需要先打開你的頁面。
每一個 Server Action 都要自己檢查登入、權限和輸入內容。
:::

## 七、環境變數

| 名稱 | 誰看得到 | 什麼時候決定 |
|---|---|---|
| `DB_PASSWORD` | 只有伺服器 | 執行時 |
| `NEXT_PUBLIC_API_URL` | **會送到瀏覽器** | **建置時**就寫死在 JS 裡 |

同一個映像要部署到測試和正式環境時，`NEXT_PUBLIC_` 的值已經固定在裡面，改 `.env` 沒有用。解法是前端一律用相對路徑（`/api/…`），或由伺服器端在執行時傳給元件。

## 八、用 Docker 部署

```ts
// next.config.ts
const config: NextConfig = { output: 'standalone' }
```

這會把需要的檔案集中到 `.next/standalone`，不用帶整個 `node_modules`：

```dockerfile
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production HOSTNAME=0.0.0.0
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
USER node
EXPOSE 3000
CMD ["node", "server.js"]
```

`.next/static` 和 `public` **不會**自動放進 `standalone`，漏掉的話頁面出得來，但樣式和腳本全部 404。

::: tip 建置時連得到資料來源嗎？
靜態頁面會在 `npm run build` 時去抓資料。在 Docker 或 CI 裡建置時，如果連不到資料庫或 API 就會失敗。把那一頁改成動態，或讓建置環境連得到。
:::

## 參考資料

- [Next.js：Caching](https://nextjs.org/docs/app/getting-started/caching)
- [Next.js：proxy.js](https://nextjs.org/docs/app/api-reference/file-conventions/proxy)
- [Dockerfile 指令速查](/devops/dockerfile)

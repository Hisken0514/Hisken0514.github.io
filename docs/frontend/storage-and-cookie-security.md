---
title: 前端儲存與 Cookie 安全 Header
date: 2026-12-13
tags: [zustand, localstorage, sessionstorage, indexeddb, cookie, session, jwt, csp, cors, security]
summary: token 放 HttpOnly Cookie，用 SameSite 加 CSRF Token 防 CSRF，用 CSP 讓 XSS 無法發動，用 HSTS 確保全程加密。
decideTitle: 決策速查：資料該放哪？
decide:
  - { q: 登入狀態, a: HttpOnly Cookie }
  - { q: UI 暫時狀態, a: Zustand }
  - { q: 只有這個分頁要用, a: sessionStorage }
  - { q: 長期保留、資料量小, a: localStorage }
  - { q: 資料量大、要離線, a: IndexedDB }
---

# 前端儲存與 Cookie 安全 Header

> 內容：Zustand / sessionStorage / localStorage / IndexedDB / Cookie / Server Session 的差別與設計方法、Zustand persist，以及 Cookie 安全屬性和各種安全 HTTP Header 的完整說明

---

## 一、儲存方式總覽

> 重點：**Zustand 把資料放在記憶體，其他的把資料存在瀏覽器或伺服器（持久化）。**

| | Zustand | sessionStorage | localStorage | IndexedDB | Cookie | Server Session |
|---|---|---|---|---|---|---|
| 存放位置 | JS 記憶體 | 瀏覽器 | 瀏覽器 | 瀏覽器 | 瀏覽器＋隨請求送往伺服器 | 伺服器（Redis／資料庫） |
| 重新整理後 | ❌ 消失（可搭配 persist） | ✅ 保留 | ✅ 保留 | ✅ 保留 | ✅ 保留到過期 | ✅ 保留到過期 |
| 關掉分頁後 | ❌ 消失 | ❌ **消失** | ✅ 保留 | ✅ 保留 | 看有效期 | 看有效期 |
| 多個分頁之間 | 不共用 | **不共用** | 共用 | 共用 | 共用 | 共用 |
| 容量 | 受記憶體限制 | 約 5MB | 約 5–10MB | 數百 MB 以上 | 約 4KB／個 | 不限（伺服器端） |
| 資料型別 | 任何 JS 值 | 字串 | 字串 | 物件、Blob、File | 字串 | 任意 |
| API | 同步、響應式 | 同步 | 同步 | 非同步 | 同步（`document.cookie`），新的 `cookieStore` 是非同步 | 後端程式 |
| JS 讀得到 | 是 | 是 | 是 | 是 | `HttpOnly` 時讀不到 | 讀不到 |
| 伺服器讀得到 | 否 | 否 | 否 | 否 | **是（自動帶上）** | 是 |
| 可以放 token | ❌ | ❌ | ❌ | ❌ | ✅（HttpOnly） | ✅ 最安全 |
| 主要用途 | UI 狀態 | 單一分頁暫存 | 偏好設定 | 離線資料、大量快取 | 登入驗證 | 登入狀態 |

---

## 二、各自的優缺點

### Zustand
- ✅ API 很精簡、沒有 boilerplate、不需要 Provider
- ✅ 可以用 selector 只讓相關元件重新渲染，TypeScript 支援良好
- ❌ 只在記憶體裡，關掉頁面資料就沒了
- 💡 `persist` middleware 可以把狀態同步到瀏覽器儲存（見第四章）

### sessionStorage
- ✅ API 跟 localStorage 一樣簡單
- ✅ 關掉分頁就自動清除，不會留下垃圾資料
- ✅ 每個分頁各自獨立，同時開兩個分頁不會互相干擾
- ❌ 只能存字串，同步操作
- ❌ **XSS 一樣讀得到，不能放 token**

### localStorage
- ✅ 最簡單，`setItem` / `getItem` 就能用
- ✅ 同源的分頁之間共用，有 `storage` 事件可以跨分頁同步
- ❌ 同步操作會阻塞主執行緒，而且只能存字串
- ❌ **XSS 攻擊時 JS 可以直接讀取，不能放 token 或敏感資料**
- ❌ 無痕模式或容量滿時可能會丟錯，要包 try/catch

### IndexedDB
- ✅ 容量大、可以建索引查詢、支援交易、能存二進位檔案
- ✅ 非同步，不會阻塞 UI，Worker 裡也能用
- ❌ 原生 API 很繁瑣，建議搭配 **Dexie.js** 或 **idb**（用法和常見的坑見 [IndexedDB 實務](/frontend/indexeddb)）
- ❌ 要處理資料庫版本遷移

### Cookie
- ✅ 伺服器讀得到；設成 `HttpOnly` 時 JS 讀不到
- ✅ 可以設定過期時間、Domain、Path
- ❌ 容量很小（約 4KB），每個請求都會帶上它
- ❌ 會有 CSRF 風險，原生 API 很難用

---

## 三、設計方法：怎麼選

### 決策流程

1. **是登入狀態嗎？** → **Server Session（或 JWT）放在 HttpOnly Cookie**
2. **只是 UI 的暫時狀態嗎？**（彈窗、目前選取的項目）→ **Zustand**
3. **只有這個分頁要用，關掉就可以丟嗎？**（多步驟表單、OAuth state）→ **sessionStorage**
4. **需要長期保留，而且資料量小嗎？**（主題、語系）→ **localStorage**，或 Zustand 的 `persist`
5. **資料量大、需要查詢，或要支援離線？**（草稿、離線清單、圖片）→ **IndexedDB**

### 分層架構

```
[伺服器 Session / Redis]
        ↑
        │ Cookie (__Host-sid; HttpOnly; Secure; SameSite)
        ↓
[瀏覽器]
   Zustand（記憶體，UI 狀態，元件直接訂閱）
      │ persist middleware
      ├── sessionStorage：單一分頁暫存（表單進度）
      ├── localStorage：使用者偏好（小）
      └── IndexedDB：離線資料、快取（大）

伺服器資料 → TanStack Query（快取、重新抓取）
```

### 設計原則

- **單一真實來源**：伺服器資料用 TanStack Query 管理，UI 狀態用 Zustand，不要混在一起
- **敏感資料不放 JS 讀得到的地方**：token 放 HttpOnly Cookie
- **存進去的資料要有版本號**：資料結構改變時才能遷移（`version` + `migrate`）
- **讀取要有容錯**：JSON 解析和 storage 存取都要包 try/catch
- **只持久化必要的欄位**：用 `partialize` 篩選

---

## 四、Zustand persist 詳解

`persist` 是 Zustand 內建的 **middleware**。它會把 store 的狀態自動存進瀏覽器（預設是 localStorage），重新整理頁面後再自動讀回來。

### 為什麼需要它

```ts
// ❌ 沒有 persist：使用者切成 dark → 重新整理 → 又變回 light
const useStore = create((set) => ({
  theme: 'light',
  setTheme: (t) => set({ theme: t }),
}))
```

```ts
// ✅ 有 persist：切成 dark → 重新整理 → 還是 dark
import { create } from 'zustand'
import { persist } from 'zustand/middleware'

const useStore = create(
  persist(
    (set) => ({
      theme: 'light',
      setTheme: (t) => set({ theme: t }),
    }),
    { name: 'app-settings' } // 儲存用的 key
  )
)
```

### 它在背後做了什麼

1. **寫入**：每次 `set()` 之後，自動執行 `localStorage.setItem('app-settings', JSON.stringify(state))`
2. **讀取**：頁面載入時，自動從 localStorage 取出資料，合併回 store（這個步驟叫 **hydration**）

存進去的資料長這樣：

```json
{ "state": { "theme": "dark" }, "version": 0 }
```

### 常用的設定選項

```ts
import { persist, createJSONStorage } from 'zustand/middleware'

persist(storeFn, {
  name: 'app-settings',                               // 儲存用的 key（必填）
  storage: createJSONStorage(() => sessionStorage),   // 換成其他儲存方式
  partialize: (s) => ({ theme: s.theme }),            // 只存指定的欄位
  version: 1,                                         // 資料結構的版本號
  migrate: (old, ver) => { /* 舊版資料轉新版 */ return old },
  onRehydrateStorage: () => (state) => { /* 讀回完成後執行 */ },
  skipHydration: true,                                // 自己控制讀回時機（SSR 用）
})
```

| 選項 | 用途 |
|---|---|
| `name` | 儲存用的 key |
| `storage` | 預設是 localStorage，可以換成 sessionStorage，或自己接 IndexedDB |
| `partialize` | **只持久化必要的欄位**。函式和暫時狀態（像彈窗開關）不要存 |
| `version` + `migrate` | 資料結構改版時，用來把舊資料轉成新格式 |
| `onRehydrateStorage` | 資料讀回完成後的 callback |
| `skipHydration` | 不自動讀回，改成手動呼叫 `useStore.persist.rehydrate()` |

### 接 IndexedDB 的範例（使用 idb-keyval）

```ts
import { get, set, del } from 'idb-keyval'
import { createJSONStorage } from 'zustand/middleware'

const idbStorage = createJSONStorage(() => ({
  getItem: async (name) => (await get(name)) ?? null,
  setItem: async (name, value) => { await set(name, value) },
  removeItem: async (name) => { await del(name) },
}))

persist(storeFn, { name: 'offline-drafts', storage: idbStorage })
```

### 要注意的地方

- **不要存敏感資料**：預設存在 localStorage，遇到 XSS 會被直接讀走，所以 token 不要放這裡
- **SSR 時會先看到預設值**：伺服器端沒有 localStorage，在 Next.js 裡，畫面第一次渲染一定是預設值，讀回後才跳成存的值（原因見 [SSR 與 hydration](/frontend/ssr-hydration)）。可以用 `skipHydration: true` 搭配 `useStore.persist.rehydrate()` 自己控制讀回時機，或在讀回完成前先不顯示相關 UI
- **IndexedDB 是非同步的**：讀回會有延遲，可以用 `useStore.persist.hasHydrated()` 判斷資料是否已經讀回

> 💡 簡單說，`persist` 就是 Zustand 和瀏覽器儲存之間的橋樑。你寫程式時照常使用 Zustand，存檔和讀檔都由它自動處理。

---

## 五、Session 比較：sessionStorage 與伺服器端 Session

「Session」常指兩種不同的東西：
- **sessionStorage**：瀏覽器的儲存方式
- **伺服器端 Session**：保存登入狀態的機制

### 5-1. sessionStorage 和 localStorage 的比較

API 完全一樣，差別在**生命週期和共用範圍**：

```ts
sessionStorage.setItem('step', '2')
sessionStorage.getItem('step')
```

| | localStorage | sessionStorage |
|---|---|---|
| 什麼時候消失 | 永久保留，直到手動清除 | **關掉分頁就消失** |
| 重新整理後 | ✅ 保留 | ✅ 保留 |
| 多個分頁之間 | **共用**（同源的所有分頁） | **不共用**，每個分頁各自一份 |
| 複製分頁時 | — | 會複製一份當下的資料，之後各自獨立 |
| 容量 | 約 5–10MB | 約 5MB |
| 跨分頁同步事件 | 有 `storage` 事件 | 沒有 |
| XSS 風險 | JS 讀得到 | **一樣讀得到**，同樣不能放 token |

**適合 sessionStorage 的情境**：
- 多步驟表單的進度（關掉就重來也沒關係）
- 每個分頁各自獨立的狀態，例如同時開兩個分頁編輯不同的訂單
- 一次性的暫存，例如 OAuth 流程的 `state` 或 PKCE 的 `code_verifier`、登入後要跳回的網址

搭配 Zustand 使用：

```ts
persist(storeFn, {
  name: 'checkout-form',
  storage: createJSONStorage(() => sessionStorage),
})
```

### 5-2. 伺服器端 Session 和 Token（JWT）的比較

**伺服器端 Session（有狀態）**
```
登入 → 伺服器在 Redis 或資料庫存 { sid: 'abc', userId: 1 }
     → Set-Cookie: __Host-sid=abc; HttpOnly; Secure; SameSite=Lax
之後的請求 → 瀏覽器自動帶上 sid → 伺服器查出是誰
```

**JWT（無狀態）**
```
登入 → 伺服器簽發 token，把使用者資料編碼在 token 裡
之後的請求 → 帶上 token → 伺服器驗證簽章就知道是誰，不用查資料庫
```

| | Server Session | JWT |
|---|---|---|
| 狀態存在哪裡 | 伺服器（Redis、資料庫） | token 本身 |
| Cookie 裡放什麼 | 只有一個隨機 ID | 整個 token（比較大） |
| **強制登出、撤銷權限** | ✅ 刪掉 session 就失效 | ❌ 過期之前都有效，要撤銷得另外做黑名單 |
| 水平擴展 | 需要共用的 Session 儲存 | 容易，各台伺服器各自驗證即可 |
| 每次請求查資料庫 | 要（Redis 很快） | 不用 |
| 資料能不能被看到 | 只有 ID，看不到內容 | payload 只是 Base64，**任何人都能解開來看**，不要放敏感資料 |
| 適合 | 一般網站、後台管理系統 | 微服務、第三方 API、行動 App |

> 💡 **重點觀念**：Session 和 JWT 是「登入狀態的格式」，Cookie 和 localStorage 是「放在哪裡」，這是兩個不同層次的問題。JWT 也可以放進 HttpOnly Cookie，而且這是比較安全的放法。

### 5-3. Session 的安全要點

- 登入成功後**重新產生 Session ID**，防 Session Fixation
- Session ID 要用密碼學安全的亂數產生，長度足夠（至少 128 bit）
- 設定**閒置逾時**（例如 30 分鐘沒動作就失效）和**絕對逾時**（例如最長 8 小時）
- 登出時伺服器端要**真的刪除 Session**，不能只清掉 Cookie
- 修改密碼或權限時，讓該使用者其他裝置的 Session 全部失效

---

## 六、Cookie 會遇到的攻擊

| 攻擊 | 怎麼發生 | 後果 | 主要防禦 |
|---|---|---|---|
| **XSS**（跨站腳本） | 攻擊者注入惡意 JS，讀取 `document.cookie` | token 被偷走 | `HttpOnly`、CSP |
| **CSRF**（跨站請求偽造） | 惡意網站對你的 API 發請求，瀏覽器自動帶上 Cookie | 被轉帳、改密碼 | `SameSite`、CSRF Token、檢查 Origin |
| **竊聽 / 中間人攻擊** | HTTP 明文傳輸被攔截 | Session 被劫持 | `Secure`、HSTS |
| **Session Fixation** | 攻擊者先塞一個已知的 Session ID 給受害者 | 受害者登入後被接管 | 登入後重新產生 Session ID |
| **Cookie Tossing** | 子網域或 HTTP 頁面覆寫 Cookie | Session 被替換 | `__Host-` 前綴 |
| **Clickjacking** | 網站被嵌入 iframe，誘導使用者點擊 | 使用者在不知情下操作 | `frame-ancestors`、`X-Frame-Options` |

---

## 七、Set-Cookie 安全屬性

### 推薦寫法

```http
Set-Cookie: __Host-session=abc123; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=3600
```

### 屬性說明

| 屬性 | 防什麼 | 說明 |
|---|---|---|
| `HttpOnly` | XSS 偷取 | JS 讀不到這個 Cookie。⚠️ 防不了 XSS 本身，攻擊者還是能在頁面上直接發請求，要搭配 CSP |
| `Secure` | 竊聽 | 只在 HTTPS 連線時傳送 |
| `SameSite` | CSRF | 控制跨站請求時要不要帶 Cookie（見下表） |
| `Max-Age` / `Expires` | 降低被盜用後的影響 | 有效期越短越好。常見做法是短效 access token 加長效 refresh token |
| `Domain` | 範圍外洩 | **不設比較安全**，不設就只有目前主機能收到；設了以後所有子網域都收得到 |
| `Path` | 範圍限制 | 限制路徑（注意：這不是安全邊界） |
| `Partitioned`（CHIPS） | 第三方追蹤 | 第三方 Cookie 依頂層網站分區儲存，搭配 `SameSite=None; Secure` 使用 |

### SameSite 三種值

| 值 | 跨站請求會帶 Cookie 嗎 | 適用情境 |
|---|---|---|
| `Strict` | 完全不帶，連從外部點連結進來也不帶 | 銀行、後台管理系統 |
| `Lax` | 只有頂層導航的 GET 會帶；跨站的 POST、fetch、iframe 都不帶 | **一般網站的首選** |
| `None` | 都帶，**必須同時加上 `Secure`** | 第三方嵌入、跨網域 SSO |

> ⚠️ **一定要自己寫出來**：沒寫 `SameSite` 時，Chrome 和 Edge 會當成 `Lax`，但 Firefox 和 Safari 不會，等於沒有防護。

> ⚠️ **Same-site 不等於 same-origin**：`a.example.com` 和 `b.example.com` 屬於同一個 site，所以 SameSite 擋不住從子網域發出的攻擊，仍然需要 CSRF Token。

### Cookie 前綴

| 前綴 | 瀏覽器強制要求 |
|---|---|
| `__Secure-` | 必須設 `Secure`，且只能從 HTTPS 頁面設定 |
| `__Host-` | 必須設 `Secure`、`Path=/`，而且**不能設 `Domain`**（最嚴格，推薦用於 Session） |

---

## 八、安全 HTTP Header 大全

### 1. `Strict-Transport-Security`（HSTS）：強制 HTTPS

```http
Strict-Transport-Security: max-age=31536000; includeSubDomains; preload
```

- `max-age`：瀏覽器記住「只能用 HTTPS」的秒數（這裡是一年）
- `includeSubDomains`：子網域也套用
- `preload`：申請加入瀏覽器內建的 HSTS 清單，連第一次連線也受保護
- 防的是 SSL Stripping，讓 `Secure` 屬性真正發揮作用
- ⚠️ 先用短的 max-age 測試，確定所有子網域都支援 HTTPS 後再加長

---

### 2. `Content-Security-Policy`（CSP）：從源頭防 XSS

```http
Content-Security-Policy:
  default-src 'self';
  script-src 'self' 'nonce-{隨機值}' 'strict-dynamic';
  style-src 'self' 'nonce-{隨機值}';
  img-src 'self' data: https:;
  connect-src 'self' https://api.example.com;
  font-src 'self';
  object-src 'none';
  base-uri 'self';
  form-action 'self';
  frame-ancestors 'none';
  upgrade-insecure-requests;
```

| 指令 | 作用 |
|---|---|
| `default-src` | 其他指令沒設定時的預設值 |
| `script-src` | 允許執行的腳本來源。**避免使用 `'unsafe-inline'` 和 `'unsafe-eval'`** |
| `'nonce-xxx'` | 每次請求產生一組隨機值，只有帶這個 nonce 的 `<script>` 才能執行 |
| `'strict-dynamic'` | 信任的腳本可以再載入其他腳本 |
| `connect-src` | 限制 fetch / XHR / WebSocket 能連到哪裡，避免資料被送到外部 |
| `object-src 'none'` | 禁止 Flash 等外掛 |
| `base-uri` | 防止 `<base>` 標籤被竄改 |
| `form-action` | 限制表單能送往哪裡 |
| `frame-ancestors` | 誰能用 iframe 嵌入你（取代 X-Frame-Options） |
| `upgrade-insecure-requests` | 自動把 http 資源升級成 https |
| `require-trusted-types-for 'script'` | 啟用 Trusted Types，防 DOM XSS |
| `report-to` | 違規時回報到指定端點 |

> 💡 **導入技巧**：先用 `Content-Security-Policy-Report-Only` 只回報不阻擋，觀察一段時間再正式啟用。

---

### 3. `X-Frame-Options`：防 Clickjacking（舊版）

```http
X-Frame-Options: DENY
```

- `DENY`：完全禁止被嵌入
- `SAMEORIGIN`：只允許同源嵌入
- 現代瀏覽器建議改用 CSP 的 `frame-ancestors`，但兩個都設可以相容舊瀏覽器

---

### 4. `X-Content-Type-Options`：禁止 MIME 嗅探

```http
X-Content-Type-Options: nosniff
```

- 禁止瀏覽器「猜測」檔案類型，避免上傳的圖片或文字檔被當成 JS 執行

---

### 5. `Referrer-Policy`：控制 Referer 洩漏

```http
Referrer-Policy: strict-origin-when-cross-origin
```

| 值 | 行為 |
|---|---|
| `no-referrer` | 完全不送 |
| `same-origin` | 只有同源請求才送 |
| `strict-origin-when-cross-origin` | 同源送完整網址，跨站只送 origin，HTTPS 降級到 HTTP 時不送（**推薦**） |

- 避免網址裡的 token、ID 等資訊透過 Referer 洩漏給第三方

---

### 6. `Permissions-Policy`：限制瀏覽器功能

```http
Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()
```

- `()` 表示完全禁用，`(self)` 表示只允許自己使用
- 就算被注入惡意腳本，攻擊者也無法開啟相機、麥克風等功能
- 目前只有 Chromium 系的瀏覽器支援，Firefox、Safari 會忽略
- 舊範例常見的 `interest-cohort=()` 已經沒有作用，Chrome 還會在 Console 警告 `Unrecognized feature`，刪掉就好

---

### 7. 跨來源隔離三件組：COOP / COEP / CORP

```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
Cross-Origin-Resource-Policy: same-origin
```

| Header | 作用 |
|---|---|
| `Cross-Origin-Opener-Policy`（COOP） | 讓你的視窗和用 `window.open` 開啟的跨站視窗互相隔離，防 XS-Leaks、Tabnabbing |
| `Cross-Origin-Embedder-Policy`（COEP） | 只載入明確允許跨站嵌入的資源 |
| `Cross-Origin-Resource-Policy`（CORP） | 宣告「我的資源誰能載入」（`same-origin` / `same-site` / `cross-origin`），防 Spectre 類旁路攻擊 |

- COOP + COEP 同時啟用時，頁面會進入 cross-origin isolated 狀態，`SharedArrayBuffer` 才能使用（不能設標頭的靜態主機怎麼辦，見 [GitHub Pages 不能設標頭](/pitfalls/github-pages-coop-coep)）
- ⚠️ COEP 可能讓第三方資源（廣告、CDN 圖片）載入失敗，要先測試；COOP 用 `same-origin-allow-popups` 可以保留 OAuth 彈窗

---

### 8. CORS Header：控制誰能帶 Cookie 呼叫 API

```http
Access-Control-Allow-Origin: https://app.example.com
Access-Control-Allow-Credentials: true
Access-Control-Allow-Methods: GET, POST, PUT, DELETE
Access-Control-Allow-Headers: Content-Type, X-CSRF-Token
Access-Control-Max-Age: 600
Vary: Origin
```

| Header | 說明 |
|---|---|
| `Access-Control-Allow-Origin` | 允許的來源。**搭配 credentials 時絕對不能用 `*`** |
| `Access-Control-Allow-Credentials` | 是否允許帶 Cookie |
| `Access-Control-Allow-Methods` | 允許的 HTTP 方法 |
| `Access-Control-Allow-Headers` | 允許的自訂 Header |
| `Access-Control-Expose-Headers` | 前端 JS 可以讀到哪些回應 Header |
| `Access-Control-Max-Age` | 預檢（preflight）結果的快取秒數 |
| `Vary: Origin` | 依 Origin 動態回應時必加，避免 CDN 快取到錯誤的版本 |

> ⚠️ 常見漏洞：直接把請求的 `Origin` 原樣回傳。一定要比對白名單。

預檢、錯誤訊息怎麼看、nginx 怎麼設，見 [CORS 完整說明](/frontend/cors)。

---

### 9. `Cache-Control`：敏感頁面不要快取

```http
Cache-Control: no-store
Pragma: no-cache
```

- 有個人資料、帳務資訊的頁面和 API 要設 `no-store`
- 避免共用電腦的瀏覽器快取或 CDN 留下敏感資料
- 帶有 `Set-Cookie` 的回應也不應該被共用快取存起來
- 其他頁面和靜態檔該怎麼設，見 [HTTP 快取](/frontend/http-caching)

---

### 10. `Clear-Site-Data`：登出時清乾淨

```http
Clear-Site-Data: "cookies", "storage", "cache"
```

- 在登出 API 的回應加上這個 Header，瀏覽器會清除該網站的 Cookie、localStorage、IndexedDB、快取
- 確保登出後不會留下 token 或個人資料

---

### 11. 請求端 Header：伺服器用來判斷 CSRF

這些是**瀏覽器自動送出**的請求 Header，伺服器端可以用來驗證：

| Header | 用途 |
|---|---|
| `Origin` | 請求來源，跨站的 POST 一定會帶。**檢查是否在白名單內** |
| `Referer` | 來源頁面的網址，可以當作 Origin 的備援 |
| `Sec-Fetch-Site` | `same-origin` / `same-site` / `cross-site` / `none` |
| `Sec-Fetch-Mode` | `navigate` / `cors` / `no-cors` 等 |
| `Sec-Fetch-Dest` | `document` / `script` / `image` / `iframe` 等 |
| `Sec-Fetch-User` | 是否由使用者操作觸發 |

**Fetch Metadata 防禦範例（Resource Isolation Policy）**：

```js
// 拒絕 cross-site 的非導航請求
app.use((req, res, next) => {
  const site = req.get('Sec-Fetch-Site')
  if (!site) return next() // 舊瀏覽器不支援，改由其他機制處理
  if (['same-origin', 'same-site', 'none'].includes(site)) return next()
  if (req.get('Sec-Fetch-Mode') === 'navigate' && req.method === 'GET') return next()
  return res.status(403).send('Cross-site request blocked')
})
```

---

### 12. 已淘汰或不建議使用的 Header

| Header | 狀態 | 建議 |
|---|---|---|
| `X-XSS-Protection` | 已淘汰，舊版的過濾機制本身就有漏洞 | 設成 `0` 或不要設，改用 CSP |
| `Expect-CT` | 已淘汰 | 不需要設 |
| `Public-Key-Pins`（HPKP） | 已淘汰，設錯可能讓網站整個無法連線 | 不要使用 |
| `X-Powered-By` | 會洩漏後端技術 | **移除** |
| `Server` | 會洩漏伺服器版本 | 隱藏版本號 |
| `X-Permitted-Cross-Domain-Policies` | 舊的 Flash / PDF 用 | 可以設成 `none` |

---

### Header 總覽表

| Header | 防禦目標 | 建議值 |
|---|---|---|
| `Strict-Transport-Security` | 中間人、SSL Stripping | `max-age=31536000; includeSubDomains; preload` |
| `Content-Security-Policy` | XSS、資料外洩、Clickjacking | 依網站設計，使用 nonce |
| `X-Frame-Options` | Clickjacking | `DENY` |
| `X-Content-Type-Options` | MIME 嗅探 | `nosniff` |
| `Referrer-Policy` | 網址資訊外洩 | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | 瀏覽器功能濫用 | `camera=(), microphone=(), geolocation=()` |
| `Cross-Origin-Opener-Policy` | XS-Leaks、Tabnabbing | `same-origin` |
| `Cross-Origin-Embedder-Policy` | Spectre | `require-corp`（需測試） |
| `Cross-Origin-Resource-Policy` | 資源被跨站讀取 | `same-origin` |
| `Access-Control-Allow-*` | 跨站 API 濫用 | 白名單，不用 `*` |
| `Cache-Control` | 敏感資料被快取 | `no-store` |
| `Clear-Site-Data` | 登出後殘留資料 | `"cookies", "storage", "cache"` |
| `X-XSS-Protection` | （已淘汰） | `0` |

---

## 九、實作範例

### Express + Helmet

```js
import express from 'express'
import helmet from 'helmet'
import cors from 'cors'
import crypto from 'crypto'

const app = express()
app.disable('x-powered-by')

// 每個請求產生 CSP nonce
app.use((req, res, next) => {
  res.locals.nonce = crypto.randomBytes(16).toString('base64')
  next()
})

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", (req, res) => `'nonce-${res.locals.nonce}'`, "'strict-dynamic'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: [],
      },
    },
    strictTransportSecurity: { maxAge: 31536000, includeSubDomains: true, preload: true },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    crossOriginOpenerPolicy: { policy: 'same-origin' },
    crossOriginResourcePolicy: { policy: 'same-origin' },
    xFrameOptions: { action: 'deny' },
  })
)

app.use((req, res, next) => {
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()')
  next()
})

// CORS 白名單
const allowList = ['https://app.example.com']
app.use(
  cors({
    origin: (origin, cb) => cb(null, !origin || allowList.includes(origin)),
    credentials: true,
  })
)

// 登入：設定安全的 Cookie
app.post('/login', (req, res) => {
  // ...驗證帳密，並「重新產生」Session ID
  res.cookie('__Host-session', sessionId, {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 1000, // 1 小時
  })
  res.setHeader('Cache-Control', 'no-store')
  res.json({ ok: true })
})

// 登出：清除所有資料
app.post('/logout', (req, res) => {
  res.clearCookie('__Host-session', { path: '/', secure: true })
  res.setHeader('Clear-Site-Data', '"cookies", "storage", "cache"')
  res.json({ ok: true })
})
```

### Next.js（`next.config.js`）

```js
const securityHeaders = [
  { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains; preload' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
]

module.exports = {
  poweredByHeader: false,
  async headers() {
    return [{ source: '/(.*)', headers: securityHeaders }]
  },
}
// CSP 的 nonce 需要每個請求不同，要在 proxy.ts 裡產生並設定（Next.js 15 以前叫 middleware.ts）
```

`proxy.ts` 的寫法見 [Next.js App Router 重點](/frontend/nextjs-app-router)。

### Nginx

```nginx
server_tokens off;

add_header Strict-Transport-Security "max-age=31536000; includeSubDomains; preload" always;
add_header X-Frame-Options "DENY" always;
add_header X-Content-Type-Options "nosniff" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
add_header Cross-Origin-Opener-Policy "same-origin" always;
add_header Cross-Origin-Resource-Policy "same-origin" always;
add_header Content-Security-Policy "default-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'" always;
```

⚠️ 只要某個 `location` 裡也寫了 `add_header`，這裡設的就全部不會繼承，見 [add_header 的繼承陷阱](/devops/nginx-directives)。

### 前端 fetch 帶 Cookie 和 CSRF Token

```ts
await fetch('https://api.example.com/transfer', {
  method: 'POST',
  credentials: 'include', // 跨網域時需要，才會帶上 Cookie
  headers: {
    'Content-Type': 'application/json',
    'X-CSRF-Token': csrfToken, // 從 meta 標籤或 API 取得
  },
  body: JSON.stringify({ amount: 100 }),
})
```

---

## 十、總檢查清單

### Cookie
- [ ] Session Cookie 使用 `__Host-` 前綴
- [ ] 設定 `HttpOnly`
- [ ] 設定 `Secure`
- [ ] 設定 `SameSite=Lax`（或 `Strict`）
- [ ] 有效期越短越好（access token 短效、refresh token 長效）
- [ ] 不設 `Domain`，除非真的需要跨子網域共用
- [ ] 登入後重新產生 Session ID
- [ ] Session 設定閒置逾時和絕對逾時；登出時伺服器端刪除 Session
- [ ] 登出時清除 Cookie，並送出 `Clear-Site-Data`

### Header
- [ ] HSTS
- [ ] CSP（先用 Report-Only 測試，使用 nonce，不用 `unsafe-inline`）
- [ ] `X-Frame-Options: DENY` 和 `frame-ancestors 'none'`
- [ ] `X-Content-Type-Options: nosniff`
- [ ] `Referrer-Policy: strict-origin-when-cross-origin`
- [ ] `Permissions-Policy`
- [ ] COOP / CORP（COEP 需要先評估影響）
- [ ] CORS 使用白名單，搭配 credentials 時不用 `*`，並加上 `Vary: Origin`
- [ ] 敏感頁面設 `Cache-Control: no-store`
- [ ] 移除 `X-Powered-By`，隱藏 `Server` 的版本號

### CSRF
- [ ] SameSite Cookie
- [ ] 檢查 `Origin` / `Referer`
- [ ] CSRF Token（會改變狀態的請求都要有）
- [ ] 檢查 Fetch Metadata（`Sec-Fetch-Site`）
- [ ] GET 請求不能改變狀態

### 前端儲存
- [ ] ❌ token 不放 localStorage、sessionStorage 或 IndexedDB
- [ ] 單一分頁的暫存用 sessionStorage，長期偏好用 localStorage
- [ ] persist 用 `partialize` 只存必要欄位；SSR 專案處理 hydration
- [ ] UI 狀態放 Zustand，伺服器資料放 TanStack Query
- [ ] 持久化的資料要有版本號和 migrate
- [ ] storage 的存取都要包 try/catch

### 驗證工具
- [Mozilla HTTP Observatory](https://developer.mozilla.org/en-US/observatory)：掃描網站 Header 並評分
- [securityheaders.com](https://securityheaders.com)：快速檢查 Header
- [CSP Evaluator](https://csp-evaluator.withgoogle.com)：檢查 CSP 有沒有漏洞
- 瀏覽器 DevTools → Application → Cookies：檢查每個 Cookie 的屬性

---

## 參考資料

- [XSS 與 CSRF：程式要怎麼寫](/frontend/xss-csrf)（實際示範攻擊、React 擋了什麼、伺服器怎麼檢查來源）
- [JWT 驗證](/devops/jwt-validation)（後端收到 token 要檢查什麼）
- [OAuth 2.0、OIDC 與 PKCE](/devops/oauth-oidc-pkce)（SPA 的 token 該放哪、BFF 是什麼）
- [Zustand：用 selector 避免多餘的重新渲染](/frontend/zustand-selectors)
- [TanStack Query](/frontend/tanstack-query)

---

## 一句話總結

> **token 放 HttpOnly Cookie（防 XSS 偷取），用 SameSite 加 CSRF Token 防 CSRF，用 CSP 讓 XSS 根本無法發動，用 HSTS 確保全程加密，其他 Header 負責補上點擊劫持、資訊洩漏、跨來源攻擊這些缺口。**

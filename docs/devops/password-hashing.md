---
title: 密碼怎麼存：Argon2id、bcrypt 和登入時的坑
date: 2026-12-25
order: 22
tags: [password, 密碼, argon2, argon2id, bcrypt, pbkdf2, scrypt, hash, salt, asp.net core identity, owasp, 登入, security]
summary: 能不存密碼就不要存，交給 SSO。一定要存的話用 Argon2id，不要用 SHA-256；salt 會自動處理。bcrypt 只看前 72 bytes，中文密碼 24 個字之後打什麼都會過。帳號不存在時也要做一次驗證，不然從回應時間就看得出誰有註冊。
decideTitle: 決策速查：登入功能怎麼做？
decide:
  - { q: "公司內部系統、已經有 SSO", a: "用 OIDC，不要存密碼" }
  - { q: "新專案要自己存密碼", a: "Argon2id，19 MiB、2 次、1 個執行緒" }
  - { q: "ASP.NET Core Identity", a: "可以用，把次數調到 220,000" }
  - { q: "已經在用 bcrypt", a: "成本至少 10，擋掉超過 72 bytes 的密碼" }
  - { q: "重設密碼的連結、API token", a: "隨機 32 bytes，存 SHA-256 就好" }
---

# 密碼怎麼存：Argon2id、bcrypt 和登入時的坑

先問一次：**一定要自己存密碼嗎？** 內部系統用公司的 SSO，對外網站用 Google 等第三方登入，密碼外洩的風險就不在你身上。做法見 [OAuth 2.0 與 OIDC](/devops/oauth-oidc-pkce)。

真的要自己存，目標是：**資料庫整個被偷走，攻擊者也很難知道原本的密碼**。

## 一、為什麼不能用 SHA-256

SHA-256 的設計目標是**快**，而破解密碼就是一個一個猜，越快越好猜：

| 演算法 | 算一次 | 用 1000 萬個常見密碼去試 |
|---|---|---|
| SHA-256 | 0.0011 ms | **11 秒** |
| Argon2id | 7 ms | **20.7 小時** |

這只是一個 CPU 執行緒的速度，攻擊者用的是顯示卡。

密碼要用專門設計的**慢**演算法。登入多花 7 ms，使用者感覺不到，攻擊者要花的時間卻變成 6,800 倍。

而且每個密碼都要加上不同的隨機值（salt）再計算。沒有 salt 的話，同樣的密碼會得到同樣的結果，攻擊者猜一次就能比對所有使用者。

## 二、選哪一個

| | 建議 | 最低設定（OWASP） |
|---|---|---|
| **Argon2id** | 新專案用這個 | 記憶體 19 MiB、2 次、1 個執行緒 |
| scrypt | 環境裡沒有 Argon2 時 | N=2^17、r=8、p=1 |
| bcrypt | 舊系統繼續用 | 成本 10 以上 |
| PBKDF2 | 有 FIPS 規定、ASP.NET Core Identity | SHA-256 要 600,000 次，SHA-512 要 220,000 次 |

Argon2id 除了慢，還會**佔用記憶體**。顯示卡有很多核心但每個核心分到的記憶體很少，所以特別不擅長破解它。

```ts
import { hash, verify } from '@node-rs/argon2'

const stored = await hash(password, { memoryCost: 19456, timeCost: 2, parallelism: 1 })
// $argon2id$v=19$m=19456,t=2,p=1$X6/hmaTyv8c4Fsw2mwaFXw$jDozHHZTUoaq4kQp2XudjtEUVzaU8v2e80pNfzxlVII
//  演算法         參數               salt                   結果

await verify(stored, password)   // true / false
```

演算法、參數、salt 都寫在同一個字串裡，**資料庫只要一個 `text` 欄位**，不用另外存 salt。同一個密碼算兩次結果不同是正常的，所以不能用 `===` 比對，要用 `verify`。

Python 用 `argon2-cffi`，注意它的 `verify` 在密碼錯誤時是**丟出例外**，不是回傳 `False`。

## 三、bcrypt 只看前 72 bytes

```ts
const h = await bcrypt.hash('a'.repeat(72) + 'SECRET', 10)
await bcrypt.compare('a'.repeat(72) + '隨便打', h)   // true ！
```

超過的部分直接被忽略，沒有任何提示。一個中文字佔 3 bytes，所以**中文密碼第 25 個字開始打什麼都會過**。

| 函式庫 | 超過 72 bytes |
|---|---|
| Node 的 `bcrypt` 6、`bcryptjs` 3 | 默默忽略 |
| Python 的 `bcrypt` 5 | 丟出 `ValueError` |

繼續用 bcrypt 的話，設定密碼時就要檢查長度：

```ts
if (Buffer.byteLength(password) > 72) throw new BadRequest('密碼太長')
```

不要自己先用 SHA-256 縮短再丟給 bcrypt，那會引進別的問題，OWASP 直接說這樣做很危險。

## 四、ASP.NET Core Identity

`PasswordHasher` 用的是 PBKDF2，.NET 10 的預設是 SHA-512、**100,000 次**，低於 OWASP 建議的 220,000 次。加一行就好：

```csharp
builder.Services.Configure<PasswordHasherOptions>(o => o.IterationCount = 220_000);
```

次數也寫在存下來的字串裡，舊的密碼仍然可以驗證，結果會是 `SuccessRehashNeeded`，意思是「密碼正確，但該用新的設定重算了」。用 `UserManager` 登入時會自動更新。

測試的機器上，一次從 53 ms 變成 112 ms。

## 五、登入的完整寫法

```ts
const OPTIONS = { memoryCost: 19456, timeCost: 2, parallelism: 1 }
const CURRENT = '$argon2id$v=19$m=19456,t=2,p=1$'
const DUMMY = await hash(randomBytes(32).toString('hex'), OPTIONS)

export const hashPassword = (password: string) =>
  hash(password.normalize('NFKC'), OPTIONS)

// $2 開頭的是舊系統留下來的 bcrypt
const check = (stored: string, password: string) =>
  stored.startsWith('$2')
    ? bcrypt.compare(password, stored)
    : verify(stored, password.normalize('NFKC'))

export async function login(email: string, password: string) {
  const user = await findUserByEmail(email.trim().toLowerCase())

  // 沒有這個人也要驗證一次
  const ok = await check(user?.password_hash ?? DUMMY, password)
  if (!user || !ok) return null

  // 趁現在有明文，換成新的設定
  if (!user.password_hash.startsWith(CURRENT)) {
    await savePasswordHash(user.id, await hashPassword(password))
  }
  return user
}
```

### 為什麼要有 DUMMY

直覺的寫法是「找不到這個人就直接回錯誤」。訊息就算都寫「帳號或密碼錯誤」，**時間還是洩漏了答案**：

| | 帳號存在 | 帳號不存在 |
|---|---|---|
| 找不到就直接回傳 | 8.3 ms | **0.7 ms** |
| 一律驗證一次 | 8.0 ms | 8.0 ms |

攻擊者拿一份 email 清單來試，就知道誰有註冊。註冊頁的「這個 email 已經有人使用」、忘記密碼的「找不到這個帳號」也會洩漏一樣的事，改成「如果這個信箱有註冊，我們已經寄出信件」。

### 舊密碼怎麼升級

雜湊**不能反推**，所以沒辦法批次把 bcrypt 轉成 Argon2id。只有使用者登入的那一刻才拿得到明文，在那時候換掉。很久沒登入的帳號就請他重設密碼。

### 登入要限制次數

驗證密碼故意做得很慢，也表示**很容易被拿來拖垮伺服器**。2 核心的機器同時處理 200 個登入要 0.8 秒，正在計算的每一個還要佔 19 MiB 記憶體。登入 API 一定要加[限流](/devops/rate-limiting)，依帳號和 IP 分別計算。

## 六、密碼的規則：越少越好

現在的建議（NIST SP 800-63B-4、OWASP）和很多人習慣的不一樣：

| 規則 | 建議 |
|---|---|
| 最短長度 | 只靠密碼登入：15 個字元。有兩步驟驗證：8 個 |
| 最長長度 | 至少允許 64 個字元 |
| 一定要有大小寫、數字、符號 | ❌ 不要。大家只會打 `Password1!` |
| 每 90 天強迫更換 | ❌ 不要，外洩時才換 |
| 擋掉常見的、外洩過的密碼 | ✅ 要 |
| 允許貼上，讓密碼管理員能用 | ✅ 要 |

比規則更有效的是**兩步驟驗證**。

## 七、token 不需要慢演算法

重設密碼的連結、API key、「記住我」的 token，是程式產生的隨機值，不是人想出來的：

```ts
// 放進信裡的連結
const token = randomBytes(32).toString('base64url')

// 存進資料庫的
const tokenHash = createHash('sha256').update(token).digest('hex')
```

32 bytes 的隨機值不可能用猜的，所以用快的 SHA-256 就夠了，還可以直接用 `WHERE token_hash = $1` 查。重點是**資料庫不要存原本的 token**，被偷走也不能直接使用。另外要設過期時間，用過一次就作廢。

## 檢查清單

- [ ] 真的需要自己存密碼嗎？
- [ ] 用 Argon2id，參數不低於 19 MiB、2 次
- [ ] 沒有把密碼寫進 [log](/devops/logging)（請求的 body、錯誤訊息都要檢查）
- [ ] 帳號不存在和密碼錯誤，訊息和時間都一樣
- [ ] 登入、忘記密碼都有限流
- [ ] 改密碼之後，其他裝置的 [Session](/frontend/storage-and-cookie-security) 要失效

## 參考資料

- [OWASP：Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)
- [OWASP：Authentication Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html)（長度、組合規則、NIST SP 800-63B-4 的建議）
- 本篇的時間用 Node 22、`@node-rs/argon2` 2.2、.NET 10 在 2 核心的機器上測量
- [限流](/devops/rate-limiting)
- [OAuth 2.0、OIDC 與 PKCE](/devops/oauth-oidc-pkce)
- [Session 與 Cookie 安全](/frontend/storage-and-cookie-security)

---
title: 限流：擋住暴力登入和失控的程式
date: 2026-12-25
order: 18
tags: [rate-limit, nginx, limit_req, redis, token-bucket, "429", security, aspnet-core, x-forwarded-for, retry-after]
summary: 在 nginx 依 IP 擋掉大量請求，在程式裡依帳號限制重要操作，兩層一起用。最常犯的錯是拿 X-Forwarded-For 當判斷依據，攻擊者每次換一個假的就繞過了；另外 burst 要配 nodelay，不然正常使用者會變慢。
decideTitle: 決策速查：在哪裡擋、怎麼算？
decide:
  - { q: "擋掉瞬間大量的請求", a: "nginx limit_req，burst + nodelay" }
  - { q: "限制同一個帳號試密碼", a: "程式裡做，用帳號當 key，存在 Redis" }
  - { q: "可以偶爾衝一下，但長期要平均", a: "令牌桶（token bucket）" }
  - { q: "前面有 CDN 或另一層代理", a: "先用 real_ip 還原真正的 IP" }
  - { q: "被擋下來時要回什麼", a: "429，加上 Retry-After" }
---

# 限流：擋住暴力登入和失控的程式

## 一、為什麼需要

限流不只是防攻擊。更常見的是自己人：前端 `useEffect` 寫錯不斷重抓、合作廠商的程式沒有間隔地重試、有人用腳本一次匯出全部資料。沒有上限的話，一個人就能拖垮所有人。

| 放在哪一層 | 依什麼判斷 | 擋什麼 |
|---|---|---|
| **nginx** | IP | 大量請求，在進到程式之前就擋掉，成本最低 |
| **程式** | 帳號、API key | 「每個帳號每小時匯出 5 次」這種業務規則 |
| CDN、WAF | IP、行為特徵 | 真正的大規模攻擊，自己的機器擋不住 |

> 重點：登入要**兩種都限制**。只限制 IP，攻擊者可以換很多 IP 試同一個帳號；只限制帳號，攻擊者可以用同一組密碼試很多帳號。

## 二、nginx：limit_req

```nginx
# http 區塊：每個 IP 每秒 5 次，10m 的記憶體大約可以記 8 萬個 IP
limit_req_zone $binary_remote_addr zone=api:10m rate=5r/s;
limit_req_status 429;                 # 預設是 503，改成正確的 429

server {
    location /api/ {
        limit_req zone=api burst=10 nodelay;
        proxy_pass http://127.0.0.1:3000;
        error_page 429 = @busy;
    }

    location @busy {
        add_header Retry-After 1 always;
        default_type application/json;
        return 429 '{"error":"too_many_requests"}';
    }
}
```

`burst` 和 `nodelay` 是最容易誤會的地方。同一瞬間送 20 個請求，速率都是每秒 5 次：

| 設定 | 通過 | 429 | 通過的最慢等多久 |
|---|---|---|---|
| 沒有 `burst` | **1** | 19 | 0.02 秒 |
| `burst=10` | 11 | 9 | **1.98 秒** |
| `burst=10 nodelay` | 11 | 9 | 0.02 秒 |

- 沒有 `burst`：「每秒 5 次」其實是「每 200 毫秒 1 次」。一個網頁同時發 6 支 API，**正常使用者就會被擋**
- 只有 `burst`：超過的請求排隊慢慢放行，使用者會覺得網站很慢
- `burst` + `nodelay`：先放行，但額度用掉了，之後要等它慢慢補回來。**一般用這個**

::: warning 用 return 測試會以為沒效
`location /test { limit_req …; return 200 "ok"; }` 送 20 次會**全部通過**。`return` 在限流之前就執行完了。測試時要用真的檔案或 `proxy_pass`。
:::

登入另外設嚴一點，換一個 zone：

```nginx
limit_req_zone $binary_remote_addr zone=login:10m rate=10r/m;   # 每分鐘 10 次

location = /api/login {
    limit_req zone=login burst=5 nodelay;
    proxy_pass http://127.0.0.1:3000;
}
```

## 三、IP 要怎麼拿才對

`$binary_remote_addr` 是「直接連到 nginx 的那一端」。前面有 CDN 或另一台代理時，看到的全是代理的 IP，等於**所有人共用一個額度**。

網路上常見的解法是改用 `X-Forwarded-For`，這是錯的，那個標頭誰都可以自己填：

| 用什麼當 key | 測試方式（各 30 次） | 結果 |
|---|---|---|
| `$http_x_forwarded_for` | 每次換一個假 IP | **30 次全部通過** |
| `$http_x_forwarded_for` | 不帶這個標頭 | **30 次全部通過**（key 是空的，nginx 不限制） |
| `$binary_remote_addr` | 每次換一個假 IP | 通過 6 次，擋下 24 次 |

正確做法是告訴 nginx「只有這些代理說的話可以信」，讓它自己還原：

```nginx
set_real_ip_from 10.0.0.0/8;          # 只信任自己的代理、CDN 的網段
real_ip_header   X-Forwarded-For;
real_ip_recursive on;                 # 從右邊開始找，跳過信任的，第一個不信任的就是使用者
```

設好之後 `$binary_remote_addr` 就是真正的使用者 IP。攻擊者在前面塞假的 `1.2.3.4, 真正的IP` 也沒用，一樣只通過 6 次。

程式裡讀 IP 也是同樣的道理：Express 用 `trust proxy`，ASP.NET Core 用 `ForwardedHeaders`，都要**指定信任哪些代理**，不要全開。

## 四、程式裡：依帳號限制

### 固定視窗：簡單，但交界處會漏

「每秒最多 10 次」最直覺的做法是每一秒一個計數器。問題在兩格的交界：上一秒的最後和這一秒的開頭各用滿一次，測試結果是 **0.14 秒內放行了 20 次**。

對「每分鐘 10 次登入」這種用途其實無所謂，寫法見 [Redis 用法與功能介紹](/database/redis)。要嚴格一點就用令牌桶。

### 令牌桶：可以衝一下，長期會平均

想像一個桶子，每秒補 10 個代幣，最多裝 10 個，每個請求拿走一個，沒有就擋。同樣的測試，0.14 秒內放行 **11 次**。

「讀出來、計算、寫回去」要一次做完，不然同時進來的請求會讀到一樣的數字，所以寫成 Lua 腳本交給 Redis 執行：

```js
const LUA = `
local rate, cap = tonumber(ARGV[1]), tonumber(ARGV[2])
local t = redis.call('TIME')
local now = t[1] + t[2] / 1000000
local saved = redis.call('HMGET', KEYS[1], 'tokens', 'at')
local tokens = tonumber(saved[1]) or cap
local at = tonumber(saved[2]) or now
tokens = math.min(cap, tokens + (now - at) * rate)      -- 補上這段時間該有的
local ok = tokens >= 1
if ok then tokens = tokens - 1 end
redis.call('HSET', KEYS[1], 'tokens', tostring(tokens), 'at', tostring(now))
redis.call('EXPIRE', KEYS[1], math.ceil(cap / rate) + 1)
return { ok and 1 or 0, ok and 0 or math.ceil((1 - tokens) / rate) }`

async function take(id, rate, capacity) {
  const [ok, retryAfter] = await redis.eval(LUA, {
    keys: [`bucket:${id}`],
    arguments: [String(rate), String(capacity)],
  })
  return { ok: ok === 1, retryAfter }
}

// 登入：每個帳號每分鐘補 5 次，最多累積 10 次
const { ok, retryAfter } = await take(`login:${email.toLowerCase()}`, 5 / 60, 10)
if (!ok) return res.status(429).set('Retry-After', String(retryAfter)).json({ error: 'too_many_requests' })
```

50 個請求同時進來、容量 5，剛好放行 5 個，沒有多放。

### ASP.NET Core：內建的

```csharp
builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;   // 預設是 503
    options.OnRejected = (context, _) =>
    {
        if (context.Lease.TryGetMetadata(MetadataName.RetryAfter, out var wait))
        {
            context.HttpContext.Response.Headers.RetryAfter =
                ((int)Math.Ceiling(wait.TotalSeconds)).ToString(CultureInfo.InvariantCulture);
        }
        return ValueTask.CompletedTask;
    };

    options.AddPolicy("login", http => RateLimitPartition.GetTokenBucketLimiter(
        http.Connection.RemoteIpAddress?.ToString() ?? "unknown",
        _ => new TokenBucketRateLimiterOptions
        {
            TokenLimit = 10,                                  // 最多一次 10 個
            TokensPerPeriod = 5,                              // 每 60 秒補 5 個
            ReplenishmentPeriod = TimeSpan.FromSeconds(60),
        }));
});

app.UseRateLimiter();
app.MapPost("/login", Login).RequireRateLimiting("login");
```

連送 15 次：10 次 `200`、5 次 `429`，`Retry-After: 60`。

額度存在**這個程式的記憶體**裡，開三台就是三倍的額度，重啟就歸零。要跨機器共用，用上面的 Redis 做法。

## 五、被擋的那一邊該怎麼做

```js
async function fetchWithRetry(url, init, max = 5) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, init)
    if ((res.status !== 429 && res.status !== 503) || attempt >= max) return res
    const after = Number(res.headers.get('Retry-After'))      // 伺服器說等多久就等多久
    const wait = after > 0 ? after * 1000 : Math.min(1000 * 2 ** attempt, 30_000)
    await new Promise((r) => setTimeout(r, wait + Math.random() * 1000))
  }
}
```

最後加的隨機時間不能省，不然所有被擋的人會在同一秒一起重試。

## 六、設計時容易漏掉的

| 情況 | 建議 |
|---|---|
| 整間公司、學校共用一個對外 IP | IP 的額度放寬，嚴格的限制用帳號 |
| 帳號被人惡意鎖住 | 不要「錯 5 次就鎖帳號」，改成越來越慢，或要求多一道驗證 |
| Redis 掛掉 | 先決定好：放行（不影響使用者）還是全擋（安全優先）。登入以外通常選放行 |
| 監控、健康檢查被擋 | 用 `geo` + `map` 把內部 IP 的 key 設成空字串，nginx 就不會限制 |
| 不知道該設多少 | 先看 [log](/devops/logging) 裡正常使用者的最高值，再設成它的 3～5 倍 |

nginx 可以先試跑：加上 `limit_req_dry_run on;`，只記錄、不真的擋，確認不會誤傷再打開。

## 參考資料

- 本篇的數字用 nginx 1.24、Redis 7.0、.NET 10 實際測試
- [HTTP 方法與狀態碼](/frontend/http-methods-status)（429 和 503 的差別）
- [nginx 設定檔指令速查](/devops/nginx-directives)
- [Redis 用法與功能介紹](/database/redis)
- [ASP.NET Core 基礎](/languages/csharp/aspnet-core)

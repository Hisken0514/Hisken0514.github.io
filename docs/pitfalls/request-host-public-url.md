---
title: 用 Request.Host 組對外網址，換個環境就錯
date: 2026-12-25
tags: [aspnetcore, dotnet, nginx, reverse-proxy, host-header, forwarded-headers, oauth, base-url]
summary: 程式放在反向代理後面時，Request.Scheme 和 Request.Host 看到的是「代理連進來的樣子」，組出來的網址常常是 http、內部 IP，甚至是攻擊者指定的網域。對外網址要用設定檔明確指定，沒設定就讓程式啟動失敗。
decideTitle: 快速判斷：網址哪裡不對？
decide:
  - { q: "網址是 http://127.0.0.1:5000/…", a: "nginx 沒有傳 Host" }
  - { q: "網域對了，但是 http 不是 https", a: "後端不知道外面是 https（X-Forwarded-Proto）" }
  - { q: "寄出去的信、OAuth 網址", a: "一律用設定好的 PublicBaseUrl" }
  - { q: "頁面裡的連結、轉址", a: "用相對路徑 /login，不需要知道網域" }
---

# 用 Request.Host 組對外網址，換個環境就錯

::: danger 問題
程式需要產生完整的網址（OAuth 的 `issuer` 和 `redirect_uri`、信裡的重設密碼連結），用請求的資訊組出來：

```csharp
var baseUrl = $"{Request.Scheme}://{Request.Host}";
```

本機測試正常，部署到伺服器後變成 `http://127.0.0.1:5089/…` 或 `http://app.example.com/…`（少了 s），OAuth 用戶端因為網址對不上而拒絕。
:::

## 環境

- ASP.NET Core 10，前面有 nginx 負責 HTTPS，用 `http://127.0.0.1:5089` 轉給後端
- 其他框架也一樣：Express 的 `req.protocol` / `req.get('host')`、Django 的 `build_absolute_uri()`

## 原因

後端看到的不是使用者的請求，而是 **nginx 轉過來的那個請求**。使用者打開的都是 `https://app.example.com`，實測後端組出來的結果：

| nginx 的設定 | 後端組出來的網址 |
|---|---|
| 只有 `proxy_pass` | `http://127.0.0.1:5089/…` |
| 加上 `proxy_set_header Host $host` | `http://app.example.com/…`（還是 http） |
| 再加上 `X-Forwarded-Proto` | `http://app.example.com/…`（後端**預設不理會**這個標頭） |
| 後端再啟用 Forwarded Headers | `https://app.example.com/…` ✅ |

看起來最後一種就對了，但還有兩個問題：

**1. 代理不在本機時，標頭會被忽略**

ASP.NET Core 預設只相信從 loopback（`127.0.0.1`）來的代理。nginx 和後端在不同容器時，IP 是 `172.x.x.x`，要自己加進信任清單，漏了就默默退回 `http`，不會報錯。

**2. Host 是使用者可以控制的**

```bash
curl -H 'Host: evil.example.net' http://伺服器/guess
# https://evil.example.net/oauth/callback
```

如果重設密碼的信用這個方式組網址，攻擊者對「忘記密碼」送出別人的信箱、加上自己的 `Host`，受害者收到的就是**真的由你寄出、連結卻指向攻擊者網站**的信。一點下去，重設用的 token 就被拿走了。

## 解法

### 對外網址當成設定，不要用猜的

```csharp
builder.Services.AddOptions<AppOptions>()
    .BindConfiguration("App")
    .ValidateDataAnnotations()
    .ValidateOnStart();          // 沒設定就不讓程式啟動

sealed class AppOptions
{
    [Required] public Uri? PublicBaseUrl { get; init; }
}
```

```csharp
app.MapGet("/links", (IOptions<AppOptions> options) =>
    new Uri(options.Value.PublicBaseUrl!, "/oauth/callback").ToString());
// 不管請求的 Host 是什麼，都是 https://app.example.com/oauth/callback
```

每個環境各自設定，環境變數用兩個底線代表階層：

```bash
# .env
App__PublicBaseUrl=https://app.example.com
```

忘記設定時，程式一啟動就會停下來，而不是上線後才被使用者發現：

```
OptionsValidationException: DataAnnotation validation failed for 'AppOptions' members:
'PublicBaseUrl' with the error: 'The PublicBaseUrl field is required.'.
```

### 哪些地方需要完整網址

| 用途 | 怎麼寫 |
|---|---|
| 頁面連結、登入後轉址、靜態檔 | **相對路徑** `/orders/5`，完全不用管網域 |
| 信件、簡訊、QR code | `PublicBaseUrl` |
| OAuth / OIDC 的 `issuer`、`redirect_uri`、`/.well-known` 的內容 | `PublicBaseUrl`，要和登記的**一字不差** |
| 給第三方的 webhook 網址 | `PublicBaseUrl` |

`issuer` 特別嚴格：用戶端會比對它和自己連線的網址是不是完全相同，不同就必須拒絕。`http` / `https`、結尾多一個斜線都算不同。

### Forwarded Headers 還是要設定

就算不拿來組網址，也需要它來判斷「外面是不是 https」（Cookie 的 `Secure`、HTTPS 轉址）和取得使用者的 IP。代理不在本機時，要指定信任的網段：

```csharp
builder.Services.Configure<ForwardedHeadersOptions>(o =>
{
    o.ForwardedHeaders =
        ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    // 只信任 Docker 網路裡的 nginx（.NET 10 的寫法）
    o.KnownIPNetworks.Add(System.Net.IPNetwork.Parse("172.16.0.0/12"));
});

var app = builder.Build();
app.UseForwardedHeaders();      // 放在其他 middleware 前面
```

::: warning 不要把信任清單清空
網路上很多解法是把 `KnownProxies` 和信任網段都 `Clear()`，這等於相信**任何人**送來的 `X-Forwarded-For`，IP 就可以隨便偽造。
:::

### nginx 只接受自己的網域

讓不認識的 `Host` 根本進不到後端：

```nginx
server {
    listen 443 ssl default_server;
    server_name _;
    ssl_reject_handshake on;     # SNI 不是自己的網域，直接拒絕交握
    return 444;                  # SNI 對、Host 不對，直接斷線
}
server {
    listen 443 ssl;
    server_name app.example.com;
    # …
}
```

::: tip 下次怎麼避免
- 看到 `Request.Host`、`req.get('host')` 出現在「會被存起來或寄出去的網址」，就要改掉
- 部署後跑一次：`curl https://app.example.com/.well-known/openid-configuration`，確認裡面每個網址都是 `https` 開頭、網域正確
- 必填的設定用 `ValidateOnStart()`，少設定就起不來，比執行到一半才錯好
:::

## 參考資料

- [ASP.NET Core：設定 proxy 與 load balancer](https://learn.microsoft.com/en-us/aspnet/core/host-and-deploy/proxy-load-balancer?view=aspnetcore-10.0)
- [登入檢查擋掉 /.well-known](/pitfalls/auth-middleware-blocks-oauth-discovery)
- [nginx 安裝與反向代理基礎](/devops/nginx-basics)

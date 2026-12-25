---
title: HTTP/2 與 HTTP/3：快在哪裡、怎麼開
date: 2026-12-25
order: 24
tags: [http2, http3, quic, nginx, caddy, alt-svc, sse, performance, multiplexing, udp, modulepreload]
summary: HTTP/2 一定要開，檔案多、距離遠時可以快好幾倍，nginx 只要加一行。HTTP/3 用 UDP，在會掉封包的手機網路上比較有感，nginx 的支援還是實驗性質，用 CDN 開比較省事。兩個都不能解決「下載完 A 才發現需要 B」的問題，打包還是要做。
decideTitle: 決策速查：要開哪一個？
decide:
  - { q: "自己架的 nginx", a: "開 HTTP/2" }
  - { q: "前面有 CDN", a: "在 CDN 開 HTTP/2 和 HTTP/3，後面不用改" }
  - { q: "開了 6 個 SSE 之後 API 全部卡住", a: "還在用 HTTP/1.1，開 HTTP/2 就好" }
  - { q: "開了 HTTP/2，還要打包嗎", a: "要" }
---

# HTTP/2 與 HTTP/3：快在哪裡、怎麼開

HTTP/1.1、2、3 傳的內容完全一樣，方法、標頭、狀態碼都不變，**你的程式不用改**。差別在怎麼送。

| | HTTP/1.1 | HTTP/2 | HTTP/3 |
|---|---|---|---|
| 底層 | TCP | TCP | QUIC（UDP） |
| 一條連線同時幾個請求 | 1 個 | 很多個 | 很多個 |
| 瀏覽器對同一個網站開幾條連線 | 6 條 | 1 條 | 1 條 |
| 掉一個封包時 | 那條連線卡住 | **所有**請求一起卡住 | 只有那個請求卡住 |
| 需要 HTTPS | 不用 | 瀏覽器規定要 | 一定要 |

## 一、HTTP/2 快在哪裡

一個頁面載入 100 個小檔案：

| | 本機（沒有延遲） | 來回一次 100 ms |
|---|---|---|
| HTTP/1.1 | 107 ms | **2,251 ms** |
| HTTP/2 | 83 ms | **463 ms** |

HTTP/1.1 一次最多 6 個檔案，其他的在排隊，100 個檔案要排十幾輪，每一輪都要等一次來回。HTTP/2 可以一次把 100 個請求全部送出去。

**在自己電腦上測不出差別**，因為沒有距離。使用者離伺服器越遠，差越多（延遲的概念見[網路基礎](/devops/network-basics)）。

### 還有一個好處：不會被長連線卡死

SSE 會一直佔著連線。同一個網站開了 6 條 SSE（例如開 6 個分頁），再呼叫 API：

| | 結果 |
|---|---|
| HTTP/1.1 | API 請求**一直等不到**，6 條連線都被佔住了 |
| HTTP/2 | 3 ms，正常 |

這種問題很難查：伺服器完全正常，log 裡也沒有那個請求，因為它還在瀏覽器裡排隊。用 [SSE](/frontend/realtime-sse-websocket-mqtt-grpc) 的網站一定要開 HTTP/2。

## 二、HTTP/2 沒有解決的事

`m0.js` 裡面 import `m1.js`，`m1.js` 再 import `m2.js`……一共 10 層，每次來回 100 ms：

| | HTTP/1.1 | HTTP/2 |
|---|---|---|
| 10 層 import | 1,348 ms | **1,342 ms，一樣慢** |
| 加上 `<link rel="modulepreload">` 先說好需要哪些 | 732 ms | 426 ms |
| 100 個檔案打包成一個 | 421 ms | 422 ms |

瀏覽器要下載並看過 `m0.js`，才知道需要 `m1.js`。一次能送再多請求也沒用，因為它**還不知道要送什麼**。

所以[打包](/tools/vite)還是要做。合理的方向是打包成十幾個檔案：不會有好幾層的等待，改一個地方也不用整包重新下載。

以前為了 HTTP/1.1 做的這些事，現在不要做了：

| 舊技巧 | 現在 |
|---|---|
| 把圖片分散到 `img1.example.com`、`img2.example.com` | 每個網域都要重新建立連線，反而變慢 |
| 所有 JS 打包成一個大檔案 | 改一行就整包重新下載 |
| Server Push | 主要的瀏覽器已經移除支援，用 `preload` |

## 三、怎麼開 HTTP/2

nginx：

```nginx
server {
    listen 443 ssl;
    http2 on;                       # 1.25.1 以後的寫法
    # listen 443 ssl http2;         # 比較舊的版本，例如 Ubuntu 24.04 內建的 1.24
}
```

Caddy 預設就有，不用設定。CDN 也幾乎都是預設開啟。

nginx 到你的程式中間還是 HTTP/1.1，這**沒有關係**。它們在同一台或同一個機房，延遲很低，瀏覽器到 nginx 那一段才是重點。

確認有沒有成功：

```bash
curl -s -o /dev/null -w '%{http_version}\n' https://example.com/     # 2
```

或在 DevTools 的 Network 面板，對欄位標題按右鍵，打開 **Protocol**，會顯示 `h2`、`h3` 或 `http/1.1`。

## 四、HTTP/3：網路不穩時才有感

HTTP/2 把所有請求放在一條 TCP 連線裡。TCP 規定資料要照順序，掉了一個封包，**後面全部都要等它補回來**，不管是不是同一個檔案。

HTTP/3 改用 QUIC（建立在 UDP 上），每個請求各自獨立，掉封包只影響那一個。另外還有兩個好處：

- 建立連線時，TCP 和 TLS 的握手合併成一次，少一次來回
- 手機從 Wi-Fi 換到行動網路時，連線不會斷

網路品質好的時候，和 HTTP/2 差不多。使用者大多用手機、或距離很遠，才比較有感。

### 怎麼開

最簡單的方法是用 CDN，通常只是一個開關。Caddy 2.6 以後預設就有。

nginx 1.25 開始支援，但官方文件仍然標示為**實驗性質**，而且要編譯時有加進去：

```bash
nginx -V 2>&1 | grep -o http_v3_module      # 有印出來才能用
```

```nginx
server {
    listen 443 quic reuseport;              # UDP，給 HTTP/3
    listen 443 ssl;                         # TCP，給 HTTP/1.1 和 HTTP/2
    http2 on;

    location / {
        add_header Alt-Svc 'h3=":443"; ma=86400';   # 告訴瀏覽器這裡有 HTTP/3
    }
}
```

最常忘記的是 **UDP**：

- 防火牆、雲端安全群組要開 **UDP 443**，不是只有 TCP
- Docker 要多寫一行 `"443:443/udp"`

### 為什麼一直看到 h2

這通常是正常的：

- 瀏覽器**第一次**一定先用 HTTP/2，看到回應裡的 `Alt-Svc` 標頭，之後才改用 HTTP/3
- 有些公司的網路會擋掉 UDP 443，瀏覽器會自動退回 HTTP/2，使用者不會有感覺
- 自己簽的測試憑證，Chrome 不接受用在 HTTP/3。要在正式的網域上測試

也因為會自動退回，HTTP/2 一定要先開好，HTTP/3 是額外加上去的。

## 參考資料

- [nginx：ngx_http_v3_module](https://nginx.org/en/docs/http/ngx_http_v3_module.html)
- 本篇的數字用 nginx 1.24、Chromium 159，中間用自己寫的代理程式加上 100 ms 的來回延遲測量。HTTP/3 只用 Caddy 2.6 和 Python 的 aioquic 確認可以連線，沒有測量掉封包時的差別；nginx 的 HTTP/3 設定依照官方文件，沒有實際執行
- [nginx 設定檔指令速查](/devops/nginx-directives)
- [網路基礎](/devops/network-basics)
- [網頁效能：LCP、INP、CLS](/frontend/web-vitals)

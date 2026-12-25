---
title: 不中斷部署：更新時不要讓使用者看到 502
date: 2026-12-25
order: 21
tags: [deploy, zero-downtime, blue-green, docker-compose, nginx, graceful-shutdown, sigterm, rollback, healthcheck]
summary: docker compose up -d 會先停舊的再開新的，中間這幾秒全部是 502。要不中斷，就讓新舊兩版同時存在：新版健康檢查通過後，nginx 才切過去，等舊的請求做完再關掉舊版。
decideTitle: 決策速查：需要做到什麼程度？
decide:
  - { q: "內部系統，半夜更新停幾秒沒關係", a: "docker compose up -d 就好" }
  - { q: "單機、不能中斷", a: "藍綠部署：兩個服務 + nginx 切換" }
  - { q: "新版壞掉時不要影響使用者", a: "up -d --wait，沒通過健康檢查就停住" }
  - { q: "切換時有請求斷掉", a: "先等舊請求做完，再停舊版" }
  - { q: "要退回上一版", a: "用舊的標籤再部署一次，或直接把 nginx 切回去" }
---

# 不中斷部署：更新時不要讓使用者看到 502

## 一、直接 up -d 會發生什麼

`docker compose up -d` 發現映像變了，會**先停掉舊容器，再啟動新的**。用一個啟動要 3 秒的程式測，更新期間每 10 毫秒送一個請求：

| 做法 | 失敗的請求 | 中斷多久 |
|---|---|---|
| `docker compose up -d` | 581 個 502 | **5.8 秒** |
| 藍綠部署（這篇的做法） | **0** | 0 |

程式啟動越慢，中斷越久。.NET、Java 第一次啟動加上跑 migration，十幾秒很常見。

使用者不多、可以挑時間更新的系統，停幾秒真的沒關係，**不用為了這個把部署變複雜**。

## 二、不中斷需要哪些條件

1. **新舊兩版同時存在**一小段時間
2. 有辦法知道新版**準備好了**（健康檢查）
3. 切換之後，舊版要把**手上的請求做完**才能關
4. 新舊兩版能**共用同一個資料庫**，改資料表的方式見[不停機改資料表](/database/online-schema-change)

```mermaid
%%{init: {"htmlLabels": false, "flowchart": {"wrappingWidth": 400}}}%%
flowchart TB
  A[舊版 blue 正在服務] --> B[啟動新版 green]
  B --> C{健康檢查通過嗎？}
  C -- 沒有 --> D[停在這裡<br/>使用者完全沒感覺]
  C -- 通過 --> E[nginx 改指到 green]
  E --> F[等 blue 手上的請求做完]
  F --> G[關掉 blue]
```

## 三、單機的藍綠部署

`compose.yaml`：同一個程式定義兩次，一個叫 blue、一個叫 green，平常只有一個在跑。

```yaml
x-api: &api
  restart: unless-stopped
  env_file: app.env
  profiles: [api]                      # 平常的 docker compose up 不會動到它們
  stop_grace_period: 30s
  healthcheck:
    test: ["CMD", "wget", "-qO-", "http://127.0.0.1:3000/readyz"]
    interval: 2s
    timeout: 2s
    retries: 30                        # 最多等 60 秒

services:
  api-blue:
    <<: *api
    image: ghcr.io/myname/myapp:${BLUE_TAG:-latest}
  api-green:
    <<: *api
    image: ghcr.io/myname/myapp:${GREEN_TAG:-latest}
  nginx:
    image: nginx:1.30-alpine
    restart: unless-stopped
    ports: ["80:80"]
    volumes: ["./nginx:/etc/nginx/conf.d:ro"]     # 掛整個資料夾，不要只掛一個檔案
```

`nginx.template`：

```nginx
upstream api {
    server api-@COLOR@:3000;
}
server {
    listen 80;
    location / {
        proxy_pass http://api;
        proxy_set_header Host $host;
    }
}
```

`deploy.sh`：

```bash
#!/usr/bin/env bash
# 用法：./deploy.sh v1.2.3
set -euo pipefail
cd "$(dirname "$0")"

tag="$1"
current=$(cat .active 2>/dev/null || echo blue)
next=$([ "$current" = blue ] && echo green || echo blue)

# 1. 記下新版的標籤，啟動它，等健康檢查通過。沒通過就停在這裡，舊版不受影響
touch .env
{ grep -v "^${next^^}_TAG=" .env || true; echo "${next^^}_TAG=$tag"; } > .env.new && mv .env.new .env
docker compose --profile api pull "api-$next"
docker compose --profile api up -d --wait --no-deps "api-$next"

# 2. nginx 改指到新版
sed "s/@COLOR@/$next/" nginx.template > nginx/api.conf.new && mv nginx/api.conf.new nginx/api.conf
docker compose exec -T nginx nginx -t
docker compose exec -T nginx nginx -s reload
echo "$next" > .active

# 3. 等舊的請求做完，再關掉舊版
sleep "${DRAIN:-10}"
docker compose --profile api stop "api-$current"
echo "已切換到 $next（$tag）"
```

- **`up -d --wait`** 是關鍵：等到狀態變成 `healthy` 才往下走，失敗會回傳錯誤，`set -e` 就讓整個腳本停住
- `nginx -s reload` 不會中斷連線：舊的 worker 會把手上的請求做完才結束，新的請求走新設定
- 標籤寫進 `.env`，之後不管誰執行 `docker compose` 都會是正確的版本

測試結果：

| 情況 | 結果 |
|---|---|
| 正常更新（同時有每個要 3 秒的慢請求） | 2,009 個請求，**0 個失敗** |
| 新版永遠不健康 | 腳本停在第 1 步，舊版繼續服務，**0 個失敗** |
| 切換後**馬上**砍掉舊版，不等待 | 14 個請求失敗（6 個慢請求、8 個剛好在處理的一般請求） |

最後一列說明第 3 步的 `sleep` 不能省。它要比最慢的正常請求長一點。

## 四、程式要配合的部分

`docker compose stop` 會先送 SIGTERM。收到之後：不再接新的、把手上的做完、再結束。

```js
const server = app.listen(3000)
let closing = false

app.get('/readyz', (req, res) => res.status(closing ? 503 : 200).end())

process.on('SIGTERM', () => {
  closing = true
  server.close(() => process.exit(0))     // 等手上的請求做完
  server.closeIdleConnections()           // 關掉沒在用的連線，不然會一直等
})
```

ASP.NET Core 內建就會這樣做，只要注意 `stop_grace_period` 給夠時間（見 [ASP.NET Core 基礎](/languages/csharp/aspnet-core)）。

`/readyz` 要等**真的準備好**才回 200：連上資料庫、載入完設定。程式一啟動就回 200，健康檢查就沒有意義了。和 `/healthz` 的差別見[監控與告警](/devops/monitoring)。

## 五、怎麼退版

```bash
./deploy.sh v1.2.2            # 用舊的標籤再部署一次，一樣不中斷
```

舊容器剛停掉、還沒被清掉的時候，更快的做法是直接把它開回來，再把 nginx 指回去。所以不要在部署完就順手 `docker image prune -a`。

退版能成功的前提是**資料庫還認得舊版**。同一次部署裡刪了欄位，程式就退不回去了。

## 六、容易踩到的地方

| 狀況 | 原因和做法 |
|---|---|
| 改了 nginx 設定檔，容器裡看到的還是舊的 | 只掛**一個檔案**時，`mv`、`sed -i`、編輯器存檔都是換成新檔案，容器還抓著舊的。改掛**資料夾** |
| 記憶體不夠 | 更新期間會有兩份程式同時在跑，要預留空間 |
| 使用者全部被登出 | Session 存在程式的記憶體裡。改放 [Redis](/database/redis) |
| WebSocket、SSE 斷線 | 長連線一定會斷，前端要會[自動重連](/frontend/realtime-sse-websocket-mqtt-grpc) |
| 排程跑了兩次 | 兩版同時在跑時，兩邊的排程都會觸發。把排程拆成單獨的服務 |
| 更新後有人點按鈕整頁空白 | 前端的舊檔案不見了，見 [Vite](/tools/vite) |

## 七、其他做法

| | 怎麼做 | 適合 |
|---|---|---|
| **藍綠** | 兩套完整的環境，一次切過去 | 單機、想要能立刻退回 |
| **滾動更新** | 很多份，一份一份換 | Kubernetes、Swarm 的預設 |
| **金絲雀** | 先讓 5% 的人用新版，沒問題再放大 | 使用者很多，有[監控](/devops/monitoring)可以看差異 |

機器有兩台以上、服務越來越多時，就該考慮用現成的平台處理（Kubernetes、雲端的容器服務），不要繼續擴充自己的腳本。

## 參考資料

- 本篇的腳本和數字用 Docker Compose 5.8、nginx 1.24 實際測試（測試時用本機映像，沒有 `pull` 那一行）
- [Docker Compose 部署流程](/devops/docker-compose-deploy)
- [容器起不來怎麼查](/devops/container-debugging)（SIGTERM、exit code）
- [GitHub Actions](/devops/github-actions)

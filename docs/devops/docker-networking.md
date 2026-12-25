---
title: Docker 網路：容器之間、容器和主機怎麼互連
order: 14
date: 2026-12-25
tags: [docker, network, bridge, dns, localhost, host.docker.internal, nginx, "502", "504", 網段衝突]
summary: 在容器裡，localhost 是容器自己，不是主機，也不是別的容器。同一個網路裡用「服務名稱:容器 port」互連；要連主機上的程式，用 host.docker.internal，而且那個程式不能只聽 127.0.0.1。
decideTitle: 決策速查：要連到哪裡？
decide:
  - { q: "同一個 compose 裡的另一個容器", a: "服務名稱 + 容器 port，例如 db:5432" }
  - { q: "主機上的程式", a: "host.docker.internal（Linux 要加 extra_hosts）" }
  - { q: "另一個 compose 專案的容器", a: "兩邊都加入同一個 external 網路" }
  - { q: "從主機連進容器", a: "ports，前面有 nginx 就綁 127.0.0.1" }
  - { q: "資料庫不想讓它連外網", a: "放進 internal: true 的網路" }
  - { q: "啟動 Docker 後連不到公司內網", a: "網段撞到了，改 default-address-pools" }
---

# Docker 網路：容器之間、容器和主機怎麼互連

> `ports` 和 `networks` 的基本寫法見 [docker-compose.yml 寫法速查](/devops/docker-compose-yaml)。這篇講背後的原理，和連不到時怎麼查。

## 一、localhost 是誰

每個容器都有**自己的**網路：自己的 IP、自己的 port、自己的 `localhost`。

| 程式在哪裡執行 | `localhost:5432` 指的是 |
|---|---|
| 主機上 | 主機的 5432 |
| api 容器裡 | **api 容器自己**的 5432（沒有東西在聽） |
| db 容器裡 | 資料庫 |

所以本機開發時連 `localhost:5432` 沒問題，放進容器就變成 `ECONNREFUSED 127.0.0.1:5432`。要改成 `db:5432`。

主機名稱要從環境變數讀，同一份程式兩邊都能用：

```ts
const host = process.env.DB_HOST ?? 'localhost'
```

## 二、各種方向怎麼連

| 從 → 到 | 位址 | 需要的設定 |
|---|---|---|
| 容器 → 同網路的容器 | `db:5432` | 不用，compose 自動有 |
| 主機 → 容器 | `127.0.0.1:18000` | `ports: "127.0.0.1:18000:3000"` |
| 外面的人 → 容器 | `https://app.example.com` | 經過 nginx |
| 容器 → 主機的程式 | `host.docker.internal:9000` | Linux 要加 `extra_hosts` |
| 容器 → 別的 compose 專案 | `app1-api:3000` | 共用一個 external 網路 |
| 容器 → 網際網路 | 正常連 | 不用 |

容器互連用的是**容器的 port**（冒號右邊），和 `ports` 寫了什麼無關。

## 三、用名稱互連，要在自訂網路

Docker 有一個內建的 DNS（`127.0.0.11`），會把容器名稱換成 IP。但**只有自訂網路才有**：

```bash
# 預設網路：找不到
docker run -d --name w1 myimage
docker run -d --name w2 myimage
docker exec w1 ping -c1 w2
# ping: w2: Name or service not known

# 自訂網路：可以
docker network create mynet
docker run -d --name n1 --network mynet myimage
docker run -d --name n2 --network mynet myimage
docker exec n1 getent hosts n2
# 172.18.0.3      n2
```

Compose 會自動幫每個專案建一個自訂網路（`專案名稱_default`），所以平常不會遇到。
只有手動 `docker run` 時會踩到，這也是手動啟動的容器連不到 compose 裡的 `db` 的原因：

```bash
docker run --rm --network myapp_default myimage   # 加入 compose 的網路
```

::: warning 不要寫死容器的 IP
容器重建之後 IP 會變，永遠用名稱。
:::

## 四、port 有開，卻連不進去

```bash
curl http://127.0.0.1:18081/
# curl: (56) Recv failure: Connection reset by peer
```

`docker ps` 看起來正常，`ports` 也沒寫錯。原因是**程式只聽容器裡的 `127.0.0.1`**，從容器外面來的連線都進不去。

```js
server.listen(3000, '127.0.0.1')   // ❌ 只有容器自己連得到
server.listen(3000, '0.0.0.0')     // ✅
```

開發伺服器常常預設只聽 localhost，要另外指定：

| 工具 | 做法 |
|---|---|
| Vite | `vite --host` |
| ASP.NET Core | `ASPNETCORE_HTTP_PORTS=8080`（官方映像已經設好） |
| Python | `uvicorn main:app --host 0.0.0.0` |
| PostgreSQL | 官方映像已經設好 |

「容器裡聽 `0.0.0.0`」和「主機上綁 `127.0.0.1`」不衝突：前者讓 Docker 轉得進去，後者限制誰能從主機外面連。

## 五、容器連到主機上的程式

```yaml
services:
  api:
    extra_hosts:
      - "host.docker.internal:host-gateway"
```

Docker Desktop（Windows、Mac）內建這個名稱，Linux 要自己加。加了還是連不到，通常是這兩個原因：

1. **主機的程式只聽 `127.0.0.1`**。從容器來的連線，走的是 `172.17.0.1` 這類位址，不是 loopback

   ```
   curl: (7) Failed to connect to host.docker.internal port 19001
   ```

   把程式改成聽 `0.0.0.0`，或只聽 Docker 的位址 `172.17.0.1`
2. **防火牆擋住**。ufw 會擋「進到主機」的連線，要放行 Docker 的網段

另一個做法是 `network_mode: host`：容器直接用主機的網路，`localhost` 就是主機。代價是沒有隔離、`ports` 失效，而且不能再用服務名稱找別的容器，除非必要不要用。

## 六、兩個 compose 專案互連

一台主機常有「共用的 nginx」加上好幾個專案。每個專案有自己的網路，預設互相看不到。先建一個共用的網路：

```bash
docker network create web
```

```yaml
# app1/compose.yml
services:
  api:
    networks:
      default:                # 保留原本的網路，才連得到自己的 db
      web:
        aliases: [app1-api]   # 在共用網路上的名字
  db:
    image: postgres:18        # 沒加入 web，外面看不到

networks:
  web:
    external: true            # 已經存在，compose 不要幫我建或刪
```

nginx 那邊的 compose 也加入 `web`，就能用 `http://app1-api:3000` 連到。

- 寫了 `networks:` 之後就**不會自動加入** `default`，忘了寫會連不到自己的 `db`
- 每個專案都有叫 `api` 的服務，共用網路上會撞名，所以用 `aliases` 取不同的名字
- 網路沒先建會出現 `network web declared as external, but could not be found`

## 七、重新部署後，nginx 連到舊的 IP

nginx 啟動時查一次 `api` 的 IP，之後**一直用同一個**。`api` 重建後 IP 變了，nginx 還是送到舊位址。

實際測試：把 `api` 停掉，讓別的服務先啟動，拿走原本的 IP，再啟動新版的 `api`：

| | nginx 收到請求後 |
|---|---|
| 舊 IP 被別的服務拿走 | 回 200，但**回應來自別的服務** |
| 舊 IP 沒人用 | 等到逾時，504（有些環境是 502） |
| `nginx -s reload` 之後 | 正常 |

三種解法：

```bash
# 1. 部署完重新載入 nginx（最簡單）
docker compose exec nginx nginx -s reload
```

```nginx
# 2. 讓 nginx 定期重新查
server {
  resolver 127.0.0.11 valid=10s;    # Docker 的 DNS
  location /api/ {
    set $api http://api:3000;       # 用變數才會重新查
    proxy_pass $api;                # 這裡不要再接路徑
  }
}
```

第 3 種是 nginx 裝在主機上，連固定的 `127.0.0.1:18000`，就完全沒有這個問題。

第 2 種還有一個好處：`api` 還沒啟動時 nginx 也能先啟動。用一般寫法，nginx 會直接結束：

```
[emerg] host not found in upstream "api" in /etc/nginx/conf.d/default.conf:3
```

## 八、不讓容器連外網

資料庫不需要連網際網路。放進 `internal` 的網路，被入侵時資料也傳不出去：

```yaml
services:
  api:
    networks: [default, backend]
  db:
    networks: [backend]

networks:
  backend:
    internal: true      # 這個網路沒有對外的出口
```

::: warning internal 的容器開 ports 沒有用
只在 `internal` 網路裡的容器，就算寫了 `ports`，主機也連不到，而且不會有錯誤訊息。
要從主機連資料庫，用 `docker compose exec db psql`。
:::

## 九、啟動 Docker 之後，連不到公司內網

Docker 每建一個網路就用掉一段 IP，預設依序是：

```
172.17.0.0/16、172.18.0.0/16 …… 172.31.0.0/16、192.168.0.0/20 ……
```

公司內網或 VPN 如果剛好用到 `172.20.x.x`，主機就會把封包送進 Docker 的網路，**伺服器突然連不到內網的某些機器**。常見的線索是「本來好好的，多部署一個專案就壞了」。

```bash
ip route                          # 看有沒有重疊的 172.x
docker network ls -q | xargs docker network inspect \
  --format '{{.Name}} {{range .IPAM.Config}}{{.Subnet}}{{end}}'
```

改 `/etc/docker/daemon.json`，換一段公司沒在用的網段：

```json
{
  "bip": "10.200.0.1/24",
  "default-address-pools": [
    { "base": "10.201.0.0/16", "size": 24 }
  ]
}
```

- `bip` 是預設網路，`default-address-pools` 是之後新建的網路，這樣設每個網路只用 256 個 IP
- 重新啟動 Docker 之後，**已經存在的網路不會變**，要 `docker compose down` 再 `up`

## 十、連不到時怎麼查

由內往外一步一步試，在哪一步斷掉，問題就在那裡：

```bash
# 1. 程式有沒有在聽？聽哪個位址？
docker compose exec api ss -tln

# 2. 名稱查得到嗎？
docker compose exec api getent hosts db

# 3. port 通嗎？看到 Connected 就是通的
docker compose exec api curl -v telnet://db:5432 --max-time 3

# 4. 兩個容器在同一個網路嗎？
docker inspect myapp-api-1 --format '{{json .NetworkSettings.Networks}}'
```

正式環境的映像常常沒有 `ss`、`curl`。可以另外開一個有工具的容器，**借用**它的網路：

```bash
docker run --rm -it --network container:myapp-api-1 nicolaka/netshoot
```

進去之後，`localhost` 就是 api 容器的 `localhost`，不用改動原本的映像。

| 錯誤 | 意思 |
|---|---|
| `Name or service not known`、`ENOTFOUND` | 名稱查不到：不在同一個網路，或名字打錯 |
| `Connection refused` | 找得到機器，但沒有程式在聽這個 port |
| `Connection reset by peer` | port 有對應，但程式只聽 `127.0.0.1` |
| 一直等到逾時 | 防火牆擋住，或 IP 已經不存在 |

## 參考資料

- [Docker：Bridge network driver](https://docs.docker.com/engine/network/drivers/bridge/)
- [Docker：Port publishing and mapping](https://docs.docker.com/engine/network/port-publishing/)
- [網路基礎：IP、網段、port，以及連不到時是哪一層的問題](/devops/network-basics)
- [Docker Compose 部署流程](/devops/docker-compose-deploy)
- [nginx 設定檔指令速查](/devops/nginx-directives)

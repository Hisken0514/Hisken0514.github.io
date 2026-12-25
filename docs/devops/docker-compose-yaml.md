---
title: docker-compose.yml 寫法速查
date: 2026-12-15
tags: [docker, docker-compose, yaml, volume, network, env]
order: 4
summary: Dockerfile 定義「一個映像怎麼做」，docker-compose.yml 定義「多個容器怎麼一起跑」：用哪個映像、開哪個 port、吃哪些環境變數、資料存哪裡、誰先啟動。
decideTitle: 決策速查：我要設定什麼？
decide:
  - { q: 用現成映像, a: image }
  - { q: 從 Dockerfile 建, a: build }
  - { q: 對外開 port, a: ports }
  - { q: 環境變數, a: environment / env_file }
  - { q: 資料要保留, a: volumes }
  - { q: 等資料庫好了再啟動, a: depends_on + healthcheck }
---

# docker-compose.yml 寫法速查

## 一、Dockerfile 和 docker-compose.yml 的差別

| | Dockerfile | docker-compose.yml |
|---|---|---|
| 描述什麼 | **一個映像**怎麼做出來 | **多個容器**怎麼一起跑 |
| 格式 | Docker 自己的指令格式 | YAML |
| 指令 | `docker build` | `docker compose up` |
| 例子 | 「這個 API 要裝 Node、複製程式碼」 | 「API 開 3000 port、連到 db、db 資料存在 volume」 |

compose 可以直接用現成映像（`image`），也可以指向 Dockerfile 現場建（`build`）。

## 二、完整範例

```yaml
name: myapp                          # 專案名稱（容器名稱的前綴）

services:                            # 所有容器
  api:                               # 服務名稱，也是內部網路的主機名稱
    image: ghcr.io/myname/myapp:${TAG:-latest}
    restart: unless-stopped
    ports:
      - "127.0.0.1:18000:8080"       # 本機:容器
    env_file: .env
    environment:
      DB_HOST: db                    # 直接用服務名稱連資料庫
      DB_PASSWORD: ${DB_PASSWORD}
    volumes:
      - uploads:/app/uploads
    depends_on:
      db:
        condition: service_healthy
    healthcheck:
      test: ["CMD", "wget", "-qO-", "http://localhost:8080/health"]
      interval: 30s
      timeout: 3s
      retries: 3

  db:
    image: postgres:16
    restart: unless-stopped
    environment:
      POSTGRES_USER: myapp
      POSTGRES_PASSWORD: ${DB_PASSWORD}
      POSTGRES_DB: myapp
    volumes:
      - db-data:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U myapp"]
      interval: 5s
      retries: 10

volumes:                             # 宣告具名 volume
  db-data:
  uploads:
```

## 三、最上層的欄位

| 欄位 | 作用 |
|---|---|
| `name` | 專案名稱，預設是資料夾名稱。容器會叫 `myapp-api-1` |
| `services` | 所有容器的設定（**必填**） |
| `volumes` | 宣告具名 volume |
| `networks` | 自訂網路（不寫就用預設網路） |
| `version` | **已淘汰**，新版 Compose 不需要，寫了只會出現警告 |

## 四、service 常用欄位

### 映像來源：image / build

```yaml
services:
  api:
    image: ghcr.io/myname/myapp:1.2.0   # 用現成映像（伺服器部署常用）

  web:
    build: .                            # 用目前資料夾的 Dockerfile 建（本機開發常用）

  worker:
    build:
      context: ./worker                 # 建置的資料夾
      dockerfile: Dockerfile.prod       # 指定 Dockerfile 檔名
      args:
        APP_VERSION: 1.2.0              # 對應 Dockerfile 的 ARG
    image: myapp-worker:1.2.0           # 建好之後取這個名字
```

### ports：對外開 port

```yaml
ports:
  - "8080:80"              # 主機 8080 → 容器 80，所有網路介面都能連
  - "127.0.0.1:18000:8080" # 只有本機能連（前面有 nginx 時用這個）
  - "5432"                 # 只寫容器 port，主機隨機分配
```

格式是 **`主機:容器`**。

::: warning 0.0.0.0 會繞過防火牆
只寫 `"8080:80"` 等於綁在所有網路介面上。而且 Docker 會直接改 iptables，**ufw 的規則擋不住**。
前面有 nginx 的話，一律寫 `127.0.0.1:` 開頭。
:::

| | `ports` | `expose` |
|---|---|---|
| 主機能連 | ✅ | ❌ |
| 其他容器能連 | ✅ | ✅（同一個網路本來就能連） |
| 用途 | 對外提供服務 | 只是標註，很少需要 |

### 環境變數：environment / env_file

```yaml
environment:              # 直接寫（map 寫法）
  NODE_ENV: production
  DB_HOST: db
  DB_PASSWORD: ${DB_PASSWORD}   # 從 .env 或 shell 取值

environment:              # list 寫法，效果一樣
  - NODE_ENV=production

env_file:                 # 整個檔案的變數都傳進容器
  - .env
```

| 寫法 | 作用 |
|---|---|
| `${VAR}` | 取 `.env` 或 shell 的變數 |
| `${VAR:-預設值}` | 沒設定或空的時候用預設值 |
| `${VAR:?錯誤訊息}` | 沒設定就直接報錯、停止啟動 |

::: tip .env 有兩個用途，容易搞混
1. **Compose 自己讀**：和 `docker-compose.yml` 同資料夾的 `.env`，用來替換 YAML 裡的 `${VAR}`
2. **傳進容器**：寫了 `env_file: .env`，裡面的變數才會變成容器裡的環境變數

沒寫 `env_file`，`.env` 只會用來替換 `${}`，容器本身看不到。
:::

### volumes：保存資料

```yaml
services:
  db:
    volumes:
      - db-data:/var/lib/postgresql/data   # 具名 volume（Docker 管理）
      - ./init.sql:/docker-entrypoint-initdb.d/init.sql:ro   # 綁定本機檔案，ro = 唯讀
      - ./src:/app/src                     # 綁定本機資料夾（開發時即時同步程式碼）

volumes:
  db-data:                                 # 具名 volume 要在這裡宣告
```

| 類型 | 寫法 | 資料在哪 | 適合 |
|---|---|---|---|
| 具名 volume | `db-data:/路徑` | Docker 管理的位置 | 資料庫、上傳檔案（**正式環境**） |
| bind mount | `./本機路徑:/路徑` | 本機指定的資料夾 | 設定檔、開發時掛原始碼 |

容器刪掉資料還在；**`docker compose down -v` 會連具名 volume 一起刪**。備份、搬移、清理的做法見 [Docker volume 的備份、還原與搬家](/devops/docker-volume-backup)。

::: warning 資料庫的掛載路徑要照映像的說明
`postgres` 映像 17 以前掛 `/var/lib/postgresql/data`，**18 以後改成 `/var/lib/postgresql`**。升級時映像標籤和這一行要一起改，見[PostgreSQL 入門](/database/postgresql-docker-psql)。
:::

### depends_on：啟動順序

```yaml
depends_on:
  - db                         # 只保證 db「先啟動」，不保證 db 已經可以連線

depends_on:
  db:
    condition: service_healthy # 等 db 的 healthcheck 通過才啟動（建議）
```

| condition | 意思 |
|---|---|
| `service_started` | 對方容器啟動了就好（預設） |
| `service_healthy` | 對方的 healthcheck 通過 |
| `service_completed_successfully` | 對方執行完並正常結束（例如 migration 容器） |

### restart：掛掉要不要重啟

| 值 | 行為 |
|---|---|
| `no` | 不重啟（預設） |
| `always` | 一定重啟，手動停掉後 Docker 重開也會再啟動 |
| `unless-stopped` | 一定重啟，但**手動停掉的不會**（正式環境最常用） |
| `on-failure` | 只有異常結束才重啟 |

::: warning 一直 Restarting
程式一啟動就掛，配上 `restart` 就會無限重啟。`docker compose ps` 看到 `Restarting` 時，先看 `docker compose logs`。
:::

### 其他常用欄位

| 欄位 | 範例 | 作用 |
|---|---|---|
| `container_name` | `container_name: myapp-api` | 固定容器名稱（之後就不能 scale 成多個） |
| `command` | `command: ["npm", "run", "worker"]` | 覆蓋映像的 `CMD` |
| `entrypoint` | `entrypoint: ["/start.sh"]` | 覆蓋映像的 `ENTRYPOINT` |
| `working_dir` | `working_dir: /app` | 覆蓋 `WORKDIR` |
| `user` | `user: "1000:1000"` | 用哪個使用者執行 |
| `healthcheck` | 見完整範例 | 健康檢查 |
| `networks` | `networks: [backend]` | 加入哪些網路 |
| `extra_hosts` | `- "host.docker.internal:host-gateway"` | 讓容器連到主機上的服務 |
| `logging` | `options: { max-size: "10m", max-file: "3" }` | 限制 log 檔大小，避免塞爆硬碟 |
| `profiles` | `profiles: [dev]` | 只有指定 profile 時才啟動（例如開發用工具） |
| `deploy.resources.limits` | `memory: 512M` | 限制 CPU、記憶體 |

## 五、容器之間怎麼連線

同一個 compose 檔裡的服務會在同一個網路，**用服務名稱當主機名稱**就能互連：

```yaml
services:
  api:
    environment:
      DB_HOST: db          # ✅ 用服務名稱
      DB_PORT: 5432        # ✅ 用容器內部的 port
  db:
    image: postgres:16
    # 不用寫 ports，api 一樣連得到
```

- ❌ 不要用 `localhost`：在容器裡 `localhost` 是容器自己
- ❌ 不用為了容器互連開 `ports`：`ports` 是給主機和外部用的

名稱怎麼解析、連不到時怎麼查，見 [Docker 網路](/devops/docker-networking)。

### 自訂網路：隔離前後端

```yaml
services:
  nginx:
    networks: [frontend]
  api:
    networks: [frontend, backend]
  db:
    networks: [backend]        # nginx 連不到 db

networks:
  frontend:
  backend:
```

## 六、多個 compose 檔：開發和正式分開

```bash
# compose.yaml：共用設定
# compose.override.yaml：本機開發（docker compose up 時自動合併）
# compose.prod.yaml：正式環境

docker compose up -d                                         # 自動合併 override
docker compose -f compose.yaml -f compose.prod.yaml up -d    # 指定正式設定
```

## 七、常用指令

```bash
docker compose config            # 印出合併、替換變數後的最終設定（檢查用）
docker compose up -d             # 背景啟動
docker compose up -d --build     # 重新建置再啟動
docker compose pull              # 拉最新映像
docker compose ps                # 狀態
docker compose logs -f api       # 即時看 log
docker compose exec api sh       # 進到執行中的容器
docker compose restart api       # 重啟同一個容器（改過 .env 或 compose 檔不會生效）
docker compose stop              # 停止（容器保留）
docker compose down              # 停止並刪除容器、網路（volume 保留）
docker compose down -v           # ⚠️ 連 volume 一起刪，資料會消失
```

::: tip 改了設定要用 up -d，不是 restart
環境變數、port、volume 都是**建立容器時**決定的。`docker compose up -d` 會比對設定，只重建有變動的服務；`restart` 只是把舊容器關掉再打開。
:::

## 參考資料

- [Docker：Compose file reference](https://docs.docker.com/reference/compose-file/)
- [Docker：Compose 環境變數](https://docs.docker.com/compose/how-tos/environment-variables/)
- [Dockerfile 指令速查](/devops/dockerfile)
- [Docker Compose 部署流程](/devops/docker-compose-deploy)
- [容器起不來怎麼查](/devops/container-debugging)
- [Log 管理](/devops/logging)

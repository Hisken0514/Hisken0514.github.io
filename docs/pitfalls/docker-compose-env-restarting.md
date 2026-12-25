---
title: 容器一直 Restarting，原來是 .env 的問題
date: 2026-12-15
tags: [docker, docker-compose, env, restarting, exit-code]
summary: .env 要放在 docker-compose.yml 旁邊，必填的金鑰空著會讓 app 啟動就崩潰而無限重啟；資料庫密碼第一次建立後就固定；換過 compose 檔要加 --remove-orphans 清掉舊容器。
---

# 容器一直 Restarting，原來是 .env 的問題

::: danger 問題
`docker compose up -d` 之後：

```
$ docker compose ps
NAME          STATUS
myapp-api-1   Restarting (139) 5 seconds ago
myapp-db-1    Up 30 seconds
```

啟動時還有一堆警告：

```
WARN[0000] The "APP_SECRET_KEY" variable is not set. Defaulting to a blank string.
```

另外 `ps` 裡還看得到一個早就不用的 keycloak 容器。
:::

## 環境

- Docker Compose v2
- 應用程式啟動時會檢查必填設定（金鑰沒設就無法啟動）
- 之前用過另一版 compose 檔（裡面有 keycloak 服務）

## 原因

**1. `.env` 不在對的位置，或根本沒建**

Docker Compose 預設只讀**和 `docker-compose.yml` 同一個資料夾**的 `.env`。
找不到就把變數當成空字串，並印出 `variable is not set` 警告。

**2. 必填的金鑰是空的 → app 一啟動就崩潰 → 無限重啟**

設了 `restart: unless-stopped`，容器掛掉就自動重啟，重啟又掛掉，於是一直顯示 `Restarting`。
`139` 是結束碼：`128 + 11`，代表程序被 `SIGSEGV` 訊號終止。這次的根本原因是設定沒填，從 log 可以看到應用程式印出「金鑰未設定」。

**3. 舊容器沒被清掉**

compose 檔裡拿掉某個服務後，原本跑著的容器不會自動消失，會變成「孤兒」容器。

## 解法

```bash
# 1. 在 compose 檔旁邊建 .env
cd ~/myapp
ls                          # 要同時看到 docker-compose.yml 和 .env
nano .env

# 2. 必填的金鑰填好
openssl rand -base64 32     # 產生隨機值

# 3. 檢查變數有沒有讀到
docker compose config | grep APP_SECRET_KEY

# 4. 重新啟動，順便清掉孤兒容器
docker compose up -d --remove-orphans

# 5. 等 20 秒再看一次狀態
sleep 20 && docker compose ps

# 看 log 時過濾掉 stack trace
docker compose logs --tail=30 api | grep -v "   at "
```

### 結束碼速查

| 結束碼 | 意思 |
|---|---|
| `0` | 正常結束 |
| `1` | 一般錯誤（通常看 log 就知道） |
| `137` | `128 + 9`，被 `SIGKILL` 砍掉，常見是**記憶體不足**（OOM） |
| `139` | `128 + 11`，`SIGSEGV`，程序崩潰 |
| `143` | `128 + 15`，`SIGTERM`，被正常要求停止 |

::: warning 資料庫密碼不能事後改
PostgreSQL、MySQL 的官方映像只在**第一次初始化資料庫**時套用密碼環境變數。
之後改 `.env` 的密碼，資料庫裡的密碼不會變，app 反而連不上。真的要改：進資料庫用 SQL 改，或備份後重建 volume。
:::

::: tip 下次怎麼避免
- 啟動前先跑 `docker compose config -q && echo OK`，有 `variable is not set` 警告就不要往下
- `ps` 看到 `Up` 之後**等 20 秒再看一次**，`Restarting` 有時要過幾秒才會出現
- 換過 compose 檔就加 `--remove-orphans`
- 金鑰、資料庫密碼設定後另外備份，之後不要改
:::

## 參考資料

- [Docker Compose：環境變數](https://docs.docker.com/compose/how-tos/environment-variables/)
- [Docker：docker compose up](https://docs.docker.com/reference/cli/docker/compose/up/)
- [Docker Compose 部署流程](/devops/docker-compose-deploy)
- [容器起不來怎麼查：狀態、log、exit code](/devops/container-debugging)

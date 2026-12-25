---
title: Docker Compose 部署流程
order: 5
date: 2026-12-15
tags: [docker, docker-compose, ghcr, deploy, env]
summary: 伺服器上只放 compose 檔和 .env，映像從 GHCR 拉；每一步都先確認再往下，更新版本就是 pull + up -d，千萬不要在正式站下 down -v。
decideTitle: 決策速查：我要做什麼？
decide:
  - { q: 第一次上線, a: login → pull → up -d }
  - { q: 更新到最新版, a: pull → up -d --remove-orphans }
  - { q: 固定某個版本, a: .env 加 TAG=sha-xxxxxxx }
  - { q: 容器起不來, a: docker compose logs --tail=50 }
  - { q: 想清掉重來（正式站）, a: 不要用 down -v，會刪資料 }
---

# Docker Compose 部署流程

## 一、整體架構

```mermaid
%%{init: {"htmlLabels": false, "flowchart": {"wrappingWidth": 400}}}%%
flowchart LR
  GH[GitHub repo] -- push main --> GA[GitHub Actions]
  GA -- 建映像 --> R[(GHCR 映像倉庫)]
  S[伺服器] -- docker compose pull --> R
  S --> C1[api 容器]
  S --> C2[db 容器]
```

- 程式碼合併到 `main` → GitHub Actions 自動建映像、推到 GHCR（workflow 寫法見 [GitHub Actions](/devops/github-actions)）
- 伺服器**不放原始碼**，只放 `docker-compose.yml` 和 `.env`，從 GHCR 拉映像來跑

> 重點：伺服器上的資料夾只需要兩個檔案。原始碼、建置都在 CI 做完。

## 二、本機開發用 vs 伺服器用的 compose 檔

很多專案會有兩份 compose 檔，**不能拿錯**：

| | 本機開發用（根目錄） | 伺服器用（例如 `deploy/server/`） |
|---|---|---|
| 映像來源 | `build: .`（現場建置） | `image: ghcr.io/...`（拉現成的） |
| 原始碼 | 掛載進容器，改了即時生效 | 不需要 |
| 附帶服務 | 可能內建 Keycloak、測試工具 | 只有正式需要的（例如 api + db） |
| port | 對外開放方便測試 | 只聽 `127.0.0.1`，由 nginx 對外 |

伺服器用的 compose 檔大致長這樣：

```yaml
services:
  api:
    image: ghcr.io/myname/myapp:${TAG:-latest}
    restart: unless-stopped
    ports:
      - "127.0.0.1:18000:8080"     # 只給本機的 nginx 連
    env_file: .env
    depends_on: [db]
  db:
    image: postgres:16
    restart: unless-stopped
    environment:
      POSTGRES_PASSWORD: ${DB_PASSWORD}
    volumes:
      - db-data:/var/lib/postgresql/data

volumes:
  db-data:
```

## 三、事前準備

### 3-1. 登入 GHCR（私有映像才需要）

GitHub → Settings → Developer settings → Personal access tokens (classic)，勾 **`read:packages`**。

```bash
echo '<token>' | docker login ghcr.io -u <GitHub帳號> --password-stdin
# 看到 Login Succeeded 才往下
```

::: warning 映像名稱一定要小寫
`ghcr.io/MyName/MyApp` 會失敗，要寫成 `ghcr.io/myname/myapp`。
:::

### 3-2. 確認伺服器環境

```bash
docker compose version     # 有印出版本就好（中間是空格，不是舊版的 docker-compose）
uname -m                   # x86_64 或 aarch64，要和映像的架構一致
```

如果應用程式要連外部服務（例如 SSO），先在伺服器上 `curl` 一次，確認網路通：

```bash
curl -s https://sso.example.com/realms/myrealm/.well-known/openid-configuration | head -c 200
```

## 四、上線步驟

### 4-1. 建資料夾、放 compose 檔

```bash
mkdir -p ~/myapp && cd ~/myapp
nano docker-compose.yml     # 貼上伺服器用的那份
cat docker-compose.yml      # 確認內容正確（不是 404 之類的錯誤頁）
```

### 4-2. 建 `.env`

```bash
openssl rand -base64 32     # 產生隨機金鑰
nano .env
```

```bash
DB_PASSWORD=<自訂>
APP_SECRET_KEY=<剛剛產生的值>
OIDC_ISSUER=https://sso.example.com/realms/myrealm
OIDC_CLIENT_ID=myapp
```

| 注意事項 | 原因 |
|---|---|
| `.env` 要和 `docker-compose.yml` **放在同一個資料夾** | Compose 預設只讀同資料夾的 `.env` |
| 資料庫密碼**第一次建立後就固定** | 資料庫初始化時才會套用，之後改 `.env` 只會讓 app 連不上 |
| 簽章、加密用的金鑰**設定後不要改**，另外備份 | 改了舊資料就驗不過、解不開 |
| `.env` 不要 commit 到 git | 裡面都是密碼 |

### 4-3. 啟動

```bash
docker compose config -q && echo OK   # 檢查 compose 和 .env 格式
docker compose pull                   # 拉映像
docker compose up -d --remove-orphans # 背景啟動，順便清掉不在設定裡的舊容器
docker compose ps                     # 看狀態
```

✅ 確認：
- 狀態是 `Up`，**等 20 秒再看一次**，不能是 `Restarting`
- `curl http://127.0.0.1:18000/` 有正常回應

起不來時看 log：

```bash
docker compose logs --tail=50 api
docker compose logs --tail=50 api | grep -v "   at "   # 過濾掉 .NET / Java 的 stack trace
```

log 看不出原因時，照[容器起不來怎麼查](/devops/container-debugging)，從 exit code 往下找。

## 五、之後更新版本

```bash
cd ~/myapp
docker compose pull
docker compose up -d --remove-orphans
docker compose ps
```

- 資料庫 migration 如果設計成「啟動時自動執行」，就不用另外跑
- 要固定版本：`.env` 加 `TAG=sha-xxxxxxx`，對應 compose 裡的 `${TAG:-latest}`
- 想退版：把 `TAG` 改回上一版，再 `up -d`
- 更新時會中斷幾秒（先停舊的才開新的）。不能中斷的話，見[不中斷部署](/devops/zero-downtime-deploy)

::: warning 退版不會把資料庫一起退回去
新版如果已經跑過 migration，舊版程式可能讀不懂新的資料表。更新前先[備份資料庫](/database/postgresql-backup-restore)，破壞性的修改（刪欄位、改型別）和程式分兩次上線。
:::

## 六、常用指令

```bash
docker compose ps                                  # 狀態
docker compose logs -f api                         # 即時看 log
docker compose restart api                         # 重啟某個服務（改過 .env 要用 up -d）
docker compose exec db psql -U postgres            # 進資料庫
docker compose exec api sh                         # 進容器裡面
docker compose down                                # 停掉並移除容器（資料還在）
```

::: danger 不要在正式站用 down -v
`docker compose down -v` 會連 **volume 一起刪掉**，資料庫和上傳的檔案全部消失。
平常就要有備份，見 [Docker volume 的備份、還原與搬家](/devops/docker-volume-backup)。
:::

## 七、每一步都要有「確認」

這次部署最大的心得：**每做一步就驗證一次，沒通過就不要往下**。問題卡在哪一層一目了然。

| 步驟 | 確認方式 |
|---|---|
| 登入 GHCR | `Login Succeeded` |
| 外部服務連線 | `curl` 得到預期回應 |
| compose 檔 | `cat` 看內容、`docker compose config -q` |
| 容器啟動 | `ps` 是 `Up`，等一下再看一次 |
| 應用程式 | `curl 127.0.0.1:port` |
| nginx | `nginx -t` 通過、`curl --resolve` |
| DNS | `nslookup 網域` 回伺服器 IP |
| 登入 | 瀏覽器實際走一次 |

## 參考資料

- [Docker Compose 官方文件](https://docs.docker.com/compose/)
- [GitHub：使用 Container registry](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry)
- [nginx 安裝與反向代理基礎](/devops/nginx-basics)
- [Keycloak 建立 OIDC client](/devops/keycloak-oidc-client)

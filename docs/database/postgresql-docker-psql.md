---
title: PostgreSQL 入門：用 Docker 執行與 psql 常用指令
order: 3
date: 2026-12-25
tags: [postgresql, postgres, psql, docker, docker-compose, role, permission]
summary: 映像要固定大版本號，PostgreSQL 18 之後 volume 改掛 /var/lib/postgresql；環境變數和初始化腳本只在資料夾是空的時候生效。日常操作記住 \l、\c、\dt、\d、\x 就夠用；app 用自己的帳號連，不要用 postgres 超級使用者。
decideTitle: 決策速查：我要做什麼？
decide:
  - { q: "進資料庫下指令", a: "docker compose exec db psql -U app -d app" }
  - { q: "看有哪些資料表 / 欄位", a: "\\dt、\\d 表名" }
  - { q: "欄位太多，一列塞不下", a: "\\x 切換直式顯示" }
  - { q: "執行一個 .sql 檔", a: "psql -v ON_ERROR_STOP=1 -1 -f 檔案" }
  - { q: "確認資料庫起來了沒", a: "pg_isready" }
  - { q: "忘記語法", a: "\\h CREATE INDEX" }
---

# PostgreSQL 入門：用 Docker 執行與 psql 常用指令

## 一、選哪個版本

PostgreSQL 每年出一個大版本，每個大版本支援 5 年。2026 年 12 月的狀況：

| 版本 | 發布 | 支援到 |
|---|---|---|
| 19 | 2026-11 | 2031-11 |
| 18 | 2025-09 | 2030-11 |
| 17 | 2024-09 | 2029-11 |
| 16 | 2023-09 | 2028-11 |
| 15 | 2022-10 | 2027-11 |
| 14 以前 | — | ❌ 已停止支援（14 在 2026-11 結束） |

- **小版本**（18.6 → 18.7）：修 bug 和漏洞，資料格式不變，換映像重啟就好，要跟著更新
- **大版本**（17 → 18）：資料格式會變，**不能直接換映像**，要用 `pg_dump` 匯出再匯入，或用 `pg_upgrade`

::: danger 映像標籤一定要寫大版本
寫 `postgres:latest`，哪天重新 `pull` 就跳到下一個大版本，舊資料開不起來：

```
FATAL:  database files are incompatible with server
DETAIL:  The data directory was initialized by PostgreSQL version 15,
         which is not compatible with this version 16.16.
```

資料沒有壞，把標籤改回原本的大版本就能啟動。
:::

## 二、用 Docker Compose 執行

```yaml
services:
  db:
    image: postgres:18
    restart: unless-stopped
    environment:
      POSTGRES_USER: app
      POSTGRES_PASSWORD: ${DB_PASSWORD:?請在 .env 設定 DB_PASSWORD}
      POSTGRES_DB: app
    volumes:
      - db-data:/var/lib/postgresql          # 18 以後掛這裡
      - ./initdb:/docker-entrypoint-initdb.d:ro
    ports:
      - "127.0.0.1:5432:5432"                # 只給本機工具連，不需要就拿掉
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U app -d app"]
      interval: 5s
      retries: 10

volumes:
  db-data:
```

各欄位的意思見 [docker-compose.yml 寫法速查](/devops/docker-compose-yaml)，這裡只講 PostgreSQL 特有的地方。

### volume 掛載點：17 和 18 不一樣

| 映像版本 | 掛載點 | 實際資料位置（`PGDATA`） |
|---|---|---|
| 17 以前 | `/var/lib/postgresql/data` | `/var/lib/postgresql/data` |
| 18 以後 | `/var/lib/postgresql` | `/var/lib/postgresql/18/docker` |

17 以前如果掛成 `/var/lib/postgresql`，資料**不會**存進你的 volume，容器一重建就不見。
升到 18 時，這一行和映像標籤要一起改。

### 環境變數和初始化腳本只跑一次

`POSTGRES_USER`、`POSTGRES_PASSWORD`、`POSTGRES_DB`，以及 `/docker-entrypoint-initdb.d` 裡的 `*.sql`、`*.sh`，都**只在資料夾是空的時候**執行。

所以下面這些「改了沒反應」都是正常的：

| 狀況 | 正確做法 |
|---|---|
| 改了 `.env` 的密碼，還是只能用舊密碼連 | 進資料庫執行 `ALTER ROLE app PASSWORD '新密碼';`，再改 `.env` |
| 新增了 `initdb/02-xxx.sql`，沒有執行 | 自己用 `psql -f` 跑一次，或交給 migration 工具 |
| 開發環境想整個重來 | `docker compose down -v`（**會刪掉所有資料**，正式環境不要用） |

## 三、連線

```bash
# 從容器裡面連（最簡單，不用開 port）
docker compose exec db psql -U app -d app

# 從本機連：分開寫，或用一條連線字串
psql -h 127.0.0.1 -p 5432 -U app -d app
psql "postgresql://app:密碼@127.0.0.1:5432/app"

# 只執行一句就離開；-A 不對齊、-t 不要標題，適合寫在 script
psql -U app -d app -Atc "SELECT count(*) FROM notes"
```

腳本裡不想每次輸入密碼，可以寫在 `~/.pgpass`（格式 `主機:port:資料庫:帳號:密碼`）。
權限要 `chmod 600`，其他人讀得到的話 psql 會直接忽略這個檔案。

### 連不上時看訊息

| 訊息 | 意思 | 檢查什麼 |
|---|---|---|
| `could not translate host name "db"` | 找不到主機 | 服務名稱打錯，或在容器外面用了 compose 的服務名稱 |
| `Connection refused` | 主機在，但那個 port 沒人聽 | 資料庫還沒起來、port 沒開、在容器裡寫了 `localhost` |
| `password authentication failed for user "app"` | 密碼錯，**或帳號根本不存在** | 真正原因只寫在伺服器的 log，看 `docker compose logs db` |
| `database "xxx" does not exist` | 帳密對了，資料庫名稱不對 | 沒寫 `-d` 時，預設會連和帳號同名的資料庫 |
| `too many clients already` | 連線數用完（預設上限 100） | app 有沒有用[連線池](/database/connection-pool)、有沒有忘記關連線 |

::: tip pg_isready 通過，不代表 app 連得進去
`pg_isready` 只檢查伺服器有沒有在接受連線，**不會**驗證帳號、密碼、資料庫名稱。
拿不存在的帳號去測，一樣回 `accepting connections`。
:::

## 四、psql 常用指令

反斜線開頭的是 psql 自己的指令，不用分號結尾：

| 指令 | 作用 |
|---|---|
| `\l` | 列出所有資料庫 |
| `\c app` | 切換資料庫（`\c app readonly` 連帳號一起換） |
| `\dt` | 列出資料表 |
| `\d notes` | 看資料表的欄位、索引、外鍵 |
| `\di`、`\dv`、`\df` | 索引、view、函式 |
| `\du`、`\dn` | 使用者（角色）、schema |
| `\dp notes` | 看資料表的權限 |
| `\x` | 切換直式顯示，欄位多的時候用 |
| `\timing` | 顯示每句 SQL 花多久 |
| `\e` | 用編輯器改上一句 SQL |
| `\i file.sql` | 執行檔案 |
| `\watch 2` | 每 2 秒重跑上一句，拿來盯狀態很好用 |
| `\h CREATE INDEX` | 查 SQL 語法 |
| `\?`、`\q` | 所有指令、離開 |

指令後面加 `+`（例如 `\dt+`、`\l+`）會多顯示大小等資訊。

`\x` 的效果：

```
app=> \x
Expanded display is on.
app=> SELECT * FROM notes LIMIT 1;
-[ RECORD 1 ]-----------------------------
id         | 1
title      | 第一篇
created_at | 2026-12-24 22:19:07.283282+00
```

### 匯出、匯入 CSV

```bash
psql -U app -d app --csv -c "SELECT id, title FROM notes" > notes.csv
```

```sql
\copy notes (title) FROM 'notes.csv' WITH (FORMAT csv, HEADER)
```

`\copy` 讀寫的是**執行 psql 那台電腦**的檔案；沒有反斜線的 `COPY` 讀寫的是**資料庫伺服器**上的檔案，需要額外權限。

::: warning 用 -f 執行檔案，出錯不會停
psql 預設遇到錯誤會繼續往下跑，而且**結束碼還是 0**，CI 會以為成功了。

```bash
psql -U app -d app -v ON_ERROR_STOP=1 -1 -f migration.sql
```

- `ON_ERROR_STOP=1`：出錯就停，結束碼變成 3
- `-1`：整個檔案包成一個交易，失敗就全部還原，不會只改一半
:::

## 五、帳號與權限

官方映像用 `POSTGRES_USER` 建出來的是**超級使用者**。自己開發沒關係，正式環境建議 app 用另外的一般帳號：

```sql
-- 用超級使用者執行
CREATE ROLE app LOGIN PASSWORD 'change-me';
CREATE DATABASE app OWNER app;

-- 報表、除錯用的唯讀帳號
CREATE ROLE readonly LOGIN PASSWORD 'change-me';
```

```sql
-- 連到 app 資料庫，用 app 帳號執行
GRANT USAGE ON SCHEMA public TO readonly;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO readonly;

-- 上一行只管「現在已經有的表」，以後新建的表要靠這行
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT ON TABLES TO readonly;
```

漏掉最後一行，過幾天加了新的資料表，唯讀帳號就會得到 `permission denied for table …`。

::: info permission denied for schema public
PostgreSQL 15 開始，一般使用者預設不能在 `public` schema 建表，舊教學的寫法會遇到這個錯誤。
讓 app 帳號當資料庫的擁有者（`CREATE DATABASE app OWNER app`）就不會有這個問題。
:::

## 六、安全

- `ports` 綁 `127.0.0.1`，或乾脆不開。原因見 [docker-compose.yml 寫法速查](/devops/docker-compose-yaml)
- 不要設 `POSTGRES_HOST_AUTH_METHOD: trust`，那等於任何人都不用密碼就能連
- 密碼放 `.env`，不要寫在 compose 檔裡
- 定期備份，並且**真的還原過一次**才算數

## 參考資料

- [Docker Hub：postgres 官方映像](https://hub.docker.com/_/postgres?tag=18)（`PGDATA`、環境變數、初始化腳本）
- [PostgreSQL：Versioning Policy](https://www.postgresql.org/support/versioning/)
- [SQL 基礎：JOIN、GROUP BY、子查詢、window function](/database/sql-basics)

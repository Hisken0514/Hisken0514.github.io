---
title: Docker volume 的備份、還原與搬家
order: 15
date: 2026-12-25
tags: [docker, volume, backup, restore, tar, sqlite, 權限, "permission denied", compose]
summary: 上傳的檔案用一個暫時的容器打包成 tar；資料庫不能這樣做，要用它自己的匯出工具。最容易出事的是名稱：volume 名稱打錯會得到「成功」的空備份，專案資料夾改名會看起來像資料全部消失。
decideTitle: 決策速查：這個資料怎麼備份？
decide:
  - { q: "使用者上傳的檔案", a: "暫時的容器 + tar" }
  - { q: "PostgreSQL、MySQL", a: "pg_dump、mysqldump，不要打包資料夾" }
  - { q: "SQLite", a: "VACUUM INTO，不要直接複製檔案" }
  - { q: "映像、容器", a: "不用備份，重新 pull 就好" }
  - { q: "資料突然不見了", a: "先 docker volume ls，多半是換了專案名稱" }
---

# Docker volume 的備份、還原與搬家

> volume 的寫法見 [docker-compose.yml 寫法速查](/devops/docker-compose-yaml)；資料庫的備份見 [PostgreSQL 備份與還原](/database/postgresql-backup-restore)。

## 一、哪些東西要備份

| 東西 | 要備份嗎 | 怎麼做 |
|---|---|---|
| 具名 volume（上傳的檔案） | ✅ | 這篇 |
| 資料庫的 volume | ✅ | 用資料庫的匯出工具 |
| `.env`、`docker-compose.yml`、nginx 設定 | ✅ | `.env` 有密碼，要加密保存，不能放 Git |
| 映像 | 不用 | registry 上有 |
| 容器 | 不用 | 用映像和設定檔就能重建 |

`docker commit`、`docker export` 看起來像備份，但它們**不包含 volume 的內容**。

## 二、備份：借一個暫時的容器

volume 是 Docker 管理的，不要直接進 `/var/lib/docker/volumes` 裡複製。開一個暫時的容器，同時掛上 volume 和目前的資料夾，打包完就刪掉：

```bash
docker run --rm \
  -v myapp_uploads:/data:ro \
  -v "$PWD":/backup \
  ubuntu:24.04 \
  tar czf /backup/uploads-2026-12-25.tar.gz --numeric-owner -C /data .
```

| 參數 | 為什麼 |
|---|---|
| `:ro` | 只能讀，避免手滑改到正式資料 |
| `-C /data .` | 檔案路徑從資料夾裡面開始算，還原到哪裡都可以 |
| `--numeric-owner` | 擁有者記數字，不記名稱。不同映像裡的 `www-data` 可能是不同的編號 |

::: danger 名稱打錯，會得到一個「成功」的空備份
`-v` 後面的 volume 不存在時，Docker 不會報錯，而是**自動建一個空的**。
`tar` 照樣成功、exit code 是 0，你會得到一個 105 bytes 的檔案，直到要還原時才發現。
:::

### 可以排程的腳本

先確認 volume 存在、備份完再檢查內容，檢查通過才改成正式檔名：

```bash
#!/usr/bin/env bash
set -euo pipefail

VOLUME=myapp_uploads
DEST=/var/backups/myapp
KEEP_DAYS=14
FILE="uploads-$(date +%F-%H%M).tar.gz"

# 名稱打錯時 docker 會自動建一個空的 volume，先確認它存在
docker volume inspect "$VOLUME" > /dev/null

mkdir -p "$DEST"
docker run --rm -v "$VOLUME":/data:ro -v "$DEST":/backup \
  ubuntu:24.04 \
  tar czf "/backup/$FILE.part" --numeric-owner -C /data .

# 確認檔案完整，而且裡面真的有東西
COUNT=$(tar tzf "$DEST/$FILE.part" | wc -l)
if [ "$COUNT" -lt 2 ]; then
  echo "備份是空的：$VOLUME" >&2
  exit 1
fi
mv "$DEST/$FILE.part" "$DEST/$FILE"    # 檢查通過才改成正式檔名

find "$DEST" -name 'uploads-*.tar.gz' -mtime +"$KEEP_DAYS" -delete
echo "完成：$FILE（$COUNT 個項目）"
```

備份還在同一台機器上，硬碟壞了就一起不見。最後要再傳到別的地方：

```bash
rsync -a /var/backups/myapp/ backup@backup.example.com:/backups/myapp/
```

## 三、還原

不要直接蓋掉正式的 volume。先倒進一個新的，看過內容再決定：

```bash
docker volume create uploads-restore

docker run --rm \
  -v uploads-restore:/data \
  -v "$PWD":/backup:ro \
  ubuntu:24.04 \
  tar xzf /backup/uploads-2026-12-25.tar.gz --numeric-owner -C /data

# 看一下內容和擁有者
docker run --rm -v uploads-restore:/data:ro ubuntu:24.04 ls -lan /data
```

確認沒問題，停掉服務，再複製過去：

```bash
docker compose stop api
docker run --rm -v uploads-restore:/from:ro -v myapp_uploads:/to \
  ubuntu:24.04 cp -a /from/. /to/
docker compose start api
```

`cp` 只會覆蓋和新增，原本多出來的檔案會留著。要變得和備份一模一樣，就要先清空目標，清空之前**先把目前的狀態也備份一份**。

## 四、資料庫不能這樣備份

資料庫執行中，檔案一直在變。`tar` 或 `cp` 讀到一半時檔案被改了，複製出來的就是壞的。

用 SQLite 實際測試：一邊大量更新，一邊直接複製資料庫檔案 20 次，**有 13 次打不開或內容損壞**。改用 SQLite 自己的匯出指令，5 次都正常：

```bash
sqlite3 app.db "VACUUM INTO '/backup/app-2026-12-25.db'"
```

| 資料庫 | 正確的做法 |
|---|---|
| PostgreSQL | `pg_dump -Fc` |
| MySQL、MariaDB | `mysqldump --single-transaction` |
| SQLite | `VACUUM INTO`，或 `.backup` |
| Redis | `BGSAVE` 完成後，複製 `dump.rdb` |

真的只能打包資料夾的話，要**先停掉資料庫的容器**，而且還原時要用同一個大版本。

## 五、搬到新主機

volume 可以不落地，直接用 SSH 傳過去：

```bash
# 新主機：先建好容器和 volume，但不要啟動
docker compose create

# 舊主機：先停止寫入，再打包傳過去
docker compose stop
docker run --rm -v myapp_uploads:/data:ro ubuntu:24.04 \
  tar czf - --numeric-owner -C /data . \
| ssh deploy@new.example.com \
  "docker run --rm -i -v myapp_uploads:/data ubuntu:24.04 \
   tar xzf - --numeric-owner -C /data"

# 新主機
docker compose up -d
```

先執行 `docker compose create`，volume 就由 Compose 建立。自己用 `docker volume create` 先建的話也能用，但每次啟動都會看到這個警告：

```
volume "myapp_uploads" already exists but was not created by Docker Compose.
```

## 六、「資料不見了」多半是名稱變了

Compose 建的 volume 名稱是 **`專案名稱_volume 名稱`**，而專案名稱預設就是**資料夾名稱**。

```bash
mv myapp myapp-v2 && cd myapp-v2
docker compose up -d
docker volume ls
# myapp_uploads       ← 資料還在這裡
# myapp-v2_uploads    ← 現在用的是這個空的
```

網站打開變成全新的樣子，看起來像資料全部消失，其實還在舊的 volume 裡。先不要急著還原備份，把名稱改回來就好。

在檔案最上面寫死專案名稱，就不會受資料夾影響：

```yaml
name: myapp        # 專案名稱

services:
  api:
    # ...
```

反過來也能利用這一點。用不同的專案名稱啟動，會得到一組全新的 volume，適合拿來**演練還原**：

```bash
docker compose -p drill up -d      # volume 是 drill_uploads
docker compose -p drill down -v    # 演練完全部刪掉
```

（`ports` 會和正式的撞到，要先改成別的 port。）

## 七、寫入時 Permission denied

程式用一般使用者執行，volume 裡的資料夾卻屬於 root：

```
touch: cannot touch '/app/uploads/a': Permission denied
```

volume **第一次使用、而且是空的**時候，Docker 會照映像裡那個資料夾的擁有者來設定。所以在 Dockerfile 先建好：

```dockerfile
RUN mkdir -p /app/uploads && chown node:node /app/uploads
USER node
```

已經有檔案的 volume 不會再改，要手動修一次：

```bash
docker run --rm -v myapp_uploads:/data ubuntu:24.04 \
  chown -R 1000:1000 /data
```

`1000` 要換成程式實際的使用者編號，用 `docker compose exec api id` 查。

## 八、會刪掉資料的指令

| 指令 | 具名 volume | 匿名 volume |
|---|---|---|
| `docker compose down` | 保留 | 保留（但再也用不到） |
| `docker compose down -v` | ❌ **刪除** | ❌ 刪除 |
| `docker volume prune` | 保留 | ❌ 刪除 |
| `docker volume prune -a` | ❌ **刪除沒在用的** | ❌ 刪除 |
| `docker system prune --volumes` | 保留 | ❌ 刪除 |

::: warning 「沒在用」是指沒有容器
服務剛好 `down` 的時候，它的 volume 也算「沒在用」。這時執行 `docker volume prune -a`，資料就沒了。
:::

匿名 volume 是沒有取名的 volume，名稱是一長串亂碼，通常來自映像裡的 `VOLUME` 或忘了寫名稱的 `- /data`。重建容器就會換一個新的，所以**要保留的資料一定要用具名 volume**。

## 九、檢查清單

- [ ] 備份檔的大小合理，不是幾百 bytes
- [ ] 有一份不在這台機器上
- [ ] `.env` 和設定檔也有備份
- [ ] 失敗時會有人知道（排程的 exit code 不是 0 就通知）
- [ ] **最近三個月內實際還原過一次**

## 參考資料

- [Docker：Volumes](https://docs.docker.com/engine/storage/volumes/)
- [PostgreSQL 備份與還原](/database/postgresql-backup-restore)
- [Docker Compose 部署流程](/devops/docker-compose-deploy)

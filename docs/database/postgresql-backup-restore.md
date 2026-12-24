---
title: PostgreSQL 備份與還原：pg_dump 實務
order: 7
date: 2026-12-25
tags: [postgresql, backup, restore, pg-dump, pg-restore, docker, cron]
summary: 平常用 pg_dump -Fc 備份，還原時先倒進「另一個新資料庫」，確認沒問題再改名換上去。帳號不在備份裡，要另外匯出。沒有實際還原過的備份不算備份。
decideTitle: 決策速查：我要做什麼？
decide:
  - { q: "備份一個資料庫", a: "pg_dump -Fc" }
  - { q: "還原 -Fc 的檔案", a: "pg_restore（不是 psql）" }
  - { q: "還原 .sql 檔", a: "psql -v ON_ERROR_STOP=1" }
  - { q: "備份帳號與權限", a: "pg_dumpall --globals-only" }
  - { q: "誤刪一張表，只救那張", a: "pg_restore -t 表名，倒進新資料庫再搬" }
  - { q: "最多只能丟幾分鐘的資料", a: "pg_dump 不夠，要做連續歸檔（PITR）" }
---

# PostgreSQL 備份與還原：pg_dump 實務

## 一、為什麼不能直接複製資料夾

資料庫執行中，檔案一直在變，直接複製 `data` 資料夾會拿到寫到一半的狀態。
`pg_dump` 透過資料庫匯出，得到的是**開始那一刻的完整快照**，執行期間網站照常讀寫，不用停機。

| 方式 | 優點 | 缺點 |
|---|---|---|
| `pg_dump` | 簡單、可以跨大版本還原、可以只還原一張表 | 只能回到備份那一刻；資料很大時很慢 |
| 連續歸檔（PITR） | 能還原到任意時間點，最多只丟幾秒到幾分鐘 | 設定複雜，通常用 pgBackRest、WAL-G 這類工具 |
| 雲端資料庫的自動備份 | 開關打開就好 | 換平台時帶不走，仍建議自己留一份 `pg_dump` |

每天一次 `pg_dump`，代表最壞情況會**丟掉一天的資料**。這個可以接受嗎？不行的話就要做 PITR。

## 二、備份格式：用 -Fc

同一個 100 萬筆的資料庫實測：

| 格式 | 指令 | 大小 | 還原工具 | 特色 |
|---|---|---|---|---|
| 純文字 SQL | `pg_dump` | 96 MB | `psql` | 可以用編輯器打開看 |
| **自訂格式** | `pg_dump -Fc` | 17 MB | `pg_restore` | 自動壓縮、可以只還原一部分，**平常用這個** |
| 資料夾格式 | `pg_dump -Fd -j 4` | 17 MB | `pg_restore` | 可以多執行緒同時匯出，資料庫很大時用 |

拿錯工具時，訊息會直接告訴你：

```
$ psql -d app -f app.dump
The input is a PostgreSQL custom-format dump.
Use the pg_restore command-line client to restore this dump to a database.

$ pg_restore -d app app.sql
pg_restore: error: input file appears to be a text format dump. Please use psql.
```

## 三、在 Docker 裡備份

```bash
docker compose exec -T db pg_dump -U app -Fc app > app.dump
```

用容器裡的 `pg_dump`，版本一定和資料庫相同。從外面連的話要注意：`pg_dump` 的大版本**不能比伺服器舊**，會直接拒絕執行。

::: danger 一定要加 -T
`docker compose exec` 預設會模擬終端機，把換行符號改掉，二進位的備份檔就**壞了**，而且備份當下不會報錯，還原時才發現：

```
pg_restore: error: input file does not appear to be a valid archive
```

`-T` 是關掉終端機模擬。放進 cron 時也需要它，因為 cron 本來就沒有終端機。
:::

### 每天自動備份的腳本

```bash
#!/usr/bin/env bash
# backup.sh，放在 docker-compose.yml 旁邊
set -euo pipefail
cd "$(dirname "$0")"
DIR=./backups
KEEP_DAYS=14
FILE="$DIR/app-$(date +%F-%H%M%S).dump"

mkdir -p "$DIR"
trap 'rm -f "$FILE.part"' EXIT      # 失敗時清掉半成品

# 先寫到 .part，成功才改名，避免留下「看起來正常」的壞檔
docker compose exec -T db pg_dump -U app -Fc app > "$FILE.part"
# 讀得出目錄，代表檔案格式正確
docker compose exec -T db pg_restore -l < "$FILE.part" > /dev/null
mv "$FILE.part" "$FILE"

find "$DIR" -name 'app-*.dump' -mtime +"$KEEP_DAYS" -delete
echo "OK $FILE $(du -h "$FILE" | cut -f1)"
```

```bash
chmod +x backup.sh
crontab -e
# 每天凌晨 3 點
0 3 * * * /home/deploy/myapp/backup.sh >> /home/deploy/myapp/backup.log 2>&1
```

| 寫法 | 為什麼 |
|---|---|
| `set -euo pipefail` | 任何一步失敗就停，不會拿著壞檔繼續往下刪舊備份 |
| 先寫 `.part` 再改名 | 資料庫沒啟動時，`>` 還是會產生一個 0 byte 的檔案 |
| 最後才刪舊檔 | 新的備份確定成功了，才清掉過期的 |

::: warning 備份不要只放在同一台機器
硬碟壞掉、主機被刪、被勒索軟體加密，備份會跟著一起消失。至少複製一份到別的地方（另一台主機、物件儲存）。
備份檔裡是**全部的使用者資料**，權限設 `600`，傳到外部前先加密。
:::

## 四、還原：先倒進新的資料庫

不要直接對正式資料庫還原。先倒進一個新的，看過沒問題再換上去：

```bash
# 1. 建一個空的資料庫
docker compose exec -T db createdb -U app app_restore

# 2. 倒進去，--exit-on-error：出錯就停
docker compose exec -T db pg_restore -U app -d app_restore \
  --no-owner --exit-on-error < app.dump

# 3. 更新統計資料，不然一開始查詢會很慢
docker compose exec -T db psql -U app -d app_restore -c "ANALYZE"

# 4. 檢查：筆數、最新一筆的時間對不對
docker compose exec -T db psql -U app -d app_restore \
  -c "SELECT count(*), max(created_at) FROM notes"
```

確認沒問題，停掉 app 再改名：

```bash
docker compose stop api
docker compose exec -T db psql -U app -d postgres \
  -c "ALTER DATABASE app RENAME TO app_old" \
  -c "ALTER DATABASE app_restore RENAME TO app"
docker compose start api
```

舊的 `app_old` 先留著，過幾天確定沒問題再刪。

::: tip 為什麼要停掉 app
還有連線的時候不能改名、也不能刪除，會得到 `database "app" is being accessed by other users`。
刪除時可以用 `dropdb --force` 強制切斷連線，改名沒有這個選項。
:::

### 只還原一張表

誤刪或改壞一張表時，不用整個退回去：

```bash
pg_restore -l app.dump                                   # 看裡面有什麼
pg_restore -U app -d app_restore --no-owner -t notes app.dump   # 只倒這張表
```

倒進 `app_restore` 之後，再用 SQL 把需要的幾筆搬回正式的表，比直接覆蓋安全。
`-t` 只包含表和資料，**不含主鍵、索引、外鍵和自動編號**，所以只適合拿來撈資料。

### 其他選項

| 選項 | 作用 |
|---|---|
| `--no-owner` | 不還原「誰是擁有者」，全部歸給目前的帳號 |
| `--no-acl` | 不還原權限設定（`GRANT`） |
| `-j 4` | 多工還原，資料多時快很多。只能給**檔案路徑**，不能用 `<` 導入（在 Docker 裡要先把檔案掛載或 `docker compose cp` 進容器） |
| `--clean --if-exists` | 先刪掉同名的物件再建。**會刪資料**，只對測試環境用 |
| `--schema-only` / `--data-only` | 只要結構 / 只要資料 |

::: warning pg_restore 預設遇到錯誤會繼續
倒進「已經有資料」的資料庫，每張表都會報 `already exists`，最後只給一句
`warning: errors ignored on restore: 16`。一定要看最後這行，或加 `--exit-on-error`。
:::

## 五、帳號不在備份裡

`pg_dump` 只備份**一個資料庫**的內容。帳號（role）是整台伺服器共用的，不包含在內，所以還原到新主機會看到：

```
ERROR:  role "reporter" does not exist
Command was: GRANT SELECT ON TABLE public.notes TO reporter;
```

另外匯出帳號，還原時先執行它：

```bash
docker compose exec -T db pg_dumpall -U app --globals-only > globals.sql
```

這個檔案裡有密碼的雜湊值，一樣要保護好。

## 六、升級大版本

大版本不能直接換映像（原因見 [PostgreSQL 入門](/database/postgresql-docker-psql)），用匯出再匯入最單純：

1. 停掉 app，做最後一次 `pg_dump -Fc` 和 `pg_dumpall --globals-only`
2. 換上新版映像，搭配**新的 volume**（18 以後記得改掛載點），舊的 volume 先不要刪
3. 啟動新的資料庫，先執行 `globals.sql`，再 `pg_restore`
4. `ANALYZE`，確認 app 正常，過幾天再刪掉舊的 volume

資料很大、不能停太久時，才需要研究 `pg_upgrade` 或邏輯複寫。

## 七、檢查清單

- [ ] 自動備份失敗時，有人會收到通知嗎？（最常見的災難：備份早就壞了好幾個月，沒人發現）
- [ ] 備份有放一份在別台機器嗎？
- [ ] **最近三個月有實際還原過一次嗎？** 花了多久？
- [ ] 使用者上傳的檔案也有備份嗎？`pg_dump` 不包含它們
- [ ] `.env`、簽章金鑰有另外保存嗎？資料救回來了，沒有金鑰一樣打不開

## 參考資料

- [PostgreSQL：SQL Dump](https://www.postgresql.org/docs/current/backup-dump.html)
- [PostgreSQL 入門：用 Docker 執行與 psql 常用指令](/database/postgresql-docker-psql)
- [Linux 伺服器管理指令](/devops/linux-server)（cron 的寫法）

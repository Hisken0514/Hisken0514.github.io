---
title: 容器起不來怎麼查：狀態、log、exit code
order: 16
date: 2026-12-25
tags: [docker, docker-compose, debug, exit-code, "137", "127", oom, restarting, unhealthy, crlf, sigterm]
summary: 依序看三樣東西：docker compose ps -a 的狀態、docker compose logs 的最後幾行、docker inspect 的 exit code。137 不一定是記憶體不足，要看 OOMKilled 才知道。
decideTitle: 決策速查：看到這個，先查什麼？
decide:
  - { q: "Restarting (1)", a: "程式一啟動就出錯，看 logs" }
  - { q: "Exited (0)", a: "主程式正常做完就結束了" }
  - { q: "Exited (127)", a: "找不到指令，打錯字或沒安裝" }
  - { q: "Exited (137)", a: "先看 OOMKilled，再看是不是被 docker stop 強制結束" }
  - { q: "Up (unhealthy)", a: "程式活著，健康檢查失敗，看 State.Health" }
  - { q: "檔案明明存在，卻說 no such file", a: "腳本是 Windows 換行（CRLF）" }
---

# 容器起不來怎麼查：狀態、log、exit code

> 下面的錯誤訊息和 exit code，都是在 Docker 29.10 上實際重現的。連線問題見 [Docker 網路](/devops/docker-networking)。

## 一、固定的順序

```bash
# 1. 現在是什麼狀態？（-a 才看得到已經停掉的）
docker compose ps -a

# 2. 最後說了什麼？
docker compose logs --tail=50 api

# 3. 怎麼結束的？
docker inspect myapp-api-1 --format \
  'exit={{.State.ExitCode}} oom={{.State.OOMKilled}} 重啟={{.RestartCount}} {{.State.Error}}'
```

九成的問題看完這三個就知道原因了。先不要急著改設定、重新建映像，**改之前要先知道它說了什麼**。

## 二、看狀態

| STATUS | 意思 | 下一步 |
|---|---|---|
| `Up 2 minutes` | 正常執行 | 連不到的話是網路問題 |
| `Up 2 minutes (unhealthy)` | 程式活著，健康檢查沒過 | 看第五節 |
| `Restarting (1) 5 seconds ago` | 一直啟動、失敗、再啟動 | 看 log，括號裡是 exit code |
| `Exited (0)` | 主程式做完、正常結束 | 是不是該跑的程式跑到背景去了 |
| `Exited (非 0)` | 出錯結束 | 查下面的表 |
| `Created` | 建好了，但沒有啟動成功 | `State.Error` 有原因，常見是 port 被占用 |

容器的壽命就是**主程式的壽命**。主程式結束，容器就停。所以 `docker run -d ubuntu` 會馬上結束：它沒有事情要做。

## 三、看 exit code

| 代碼 | 意思 | 常見原因 |
|---|---|---|
| `0` | 正常結束 | 主程式不是一直執行的那種 |
| `1` | 程式自己報錯 | 少了環境變數、連不到資料庫 |
| `126` | 找到了，但不能執行 | 腳本沒有執行權限 |
| `127` | 找不到指令 | 打錯字、映像裡沒安裝 |
| `128` | 還沒啟動就失敗 | port 被占用 |
| `137` | 被強制結束（SIGKILL） | 記憶體超過限制，或 `docker stop` 等太久 |
| `139` | 記憶體存取錯誤（SIGSEGV） | 原生程式的 bug |
| `143` | 收到結束通知（SIGTERM） | `docker stop`，正常 |
| `255` | 執行檔的格式不對 | CRLF、架構不同 |

規則是：超過 128 的，減掉 128 就是訊號的編號。137 − 128 = 9，也就是 `kill -9`。

### 137：先看 OOMKilled

```bash
docker inspect myapp-api-1 --format '{{.State.OOMKilled}}'
```

| `OOMKilled` | 意思 | 怎麼辦 |
|---|---|---|
| `true` | 用超過記憶體上限，被系統殺掉 | 調高限制，或找出為什麼用這麼多 |
| `false` | 被 `docker stop` 強制結束 | 程式沒有處理結束通知，見第六節 |

被 OOM 殺掉的程式**來不及寫任何 log**，畫面上就是突然停掉。log 停在很普通的一行，就要想到這個可能。

Node.js 還有自己的上限。如果 log 最後有 `JavaScript heap out of memory`，那是 Node 自己放棄的，`OOMKilled` 會是 `false`，要調的是 `--max-old-space-size`。

## 四、常見的錯誤訊息

### no such file or directory，但檔案明明在

```
exec /entrypoint.sh: no such file or directory
```

腳本在 Windows 存成 CRLF 換行。第一行變成 `#!/bin/sh\r`，系統去找一個叫 `sh\r` 的程式，當然找不到。

```bash
file entrypoint.sh          # 會顯示 with CRLF line terminators
sed -i 's/\r$//' entrypoint.sh
```

在專案加 `.gitattributes`，以後就不會再變回去：

```
*.sh text eol=lf
```

### exec format error

```
exec /app/server: exec format error
```

- **CPU 架構不同**：在 Apple 晶片的 Mac（arm64）建的映像，放到一般伺服器（amd64）。建的時候指定 `docker build --platform linux/amd64`
- **腳本沒有第一行**：補上 `#!/bin/sh`

檢查映像是哪一種架構：

```bash
docker image inspect myapp:latest --format '{{.Os}}/{{.Architecture}}'
```

### permission denied

```
exec: "/entrypoint.sh": permission denied
```

腳本沒有執行權限。在 Dockerfile 寫 `COPY --chmod=755 entrypoint.sh /`，或在 Git 裡加上權限：`git update-index --chmod=+x entrypoint.sh`。

如果是**寫檔案**時出現 permission denied，見 [volume 的權限](/devops/docker-volume-backup)。

### port is already allocated

```
Bind for 127.0.0.1:18200 failed: port is already allocated
```

`docker ps` 找是哪個容器，或 `sudo ss -tlnp | grep 18200` 找是哪個程式。

## 五、unhealthy：健康檢查沒過

程式還活著，但 `healthcheck` 的指令失敗。它的輸出不在 `logs` 裡，要另外看：

```bash
docker inspect myapp-web-1 --format '{{json .State.Health}}'
```

```json
{
  "Status": "unhealthy",
  "FailingStreak": 5,
  "Log": [{ "ExitCode": 1, "Output": "status 500\n" }]
}
```

`Output` 就是檢查指令印出來的東西。常見原因：

- 映像裡**沒有 `curl`**，檢查指令本身就執行失敗
- 程式啟動比較慢，還沒好就開始檢查。加上 `start_period: 30s`
- 檢查的 port 是主機的，不是容器裡的

## 六、docker stop 要等 10 秒

`docker stop` 會先送 SIGTERM 請程式收尾，**10 秒**後還沒結束就強制殺掉。每次部署都要等，而且處理到一半的請求會斷掉。實測：

| 情況 | 花的時間 | exit code |
|---|---|---|
| 直接執行 `node`，沒有處理 SIGTERM | 10.1 秒 | 137 |
| 有處理 SIGTERM | 0.1 秒 | 0 |
| 沒處理，但加了 `init: true` | 0.1 秒 | 143 |
| 有處理，但 `CMD` 用 shell 寫法 | **10.1 秒** | 137 |

最好的做法是程式自己收尾：

```js
process.on('SIGTERM', () => {
  server.close(() => process.exit(0))   // 處理完手上的請求再結束
})
```

最後一列是陷阱：`CMD node server.js && echo done` 這種寫法，容器的主程式是 `sh`，`sh` 不會把通知轉給 `node`。要用陣列寫法 `CMD ["node", "server.js"]`。

不方便改程式的話，在 compose 加一行：

```yaml
services:
  api:
    init: true
```

## 七、進去看

| 狀況 | 做法 |
|---|---|
| 容器還在執行 | `docker compose exec api sh` |
| 一啟動就掛，進不去 | `docker compose run --rm --entrypoint sh api` |
| 已經停掉，想拿裡面的檔案 | `docker cp myapp-api-1:/app/error.log .` |
| 想知道執行時改了哪些檔案 | `docker diff myapp-api-1` |
| 映像裡沒有 shell | 借一個有工具的容器，見下面 |

一直重啟的容器用 `exec` 會被拒絕（`is restarting, wait until the container is running`）。
改用 `run --entrypoint sh`，它用**同樣的映像、環境變數、volume**開一個新容器，但不執行原本的程式，讓你手動一步一步試：

```bash
docker compose run --rm --entrypoint sh api
# 進去之後
env | sort              # 環境變數有進來嗎？
ls -la /app             # 檔案都在嗎？擁有者是誰？
node server.js          # 手動執行，看完整的錯誤
```

精簡的映像（distroless）沒有 shell。開一個工具容器，共用它的網路和程序：

```bash
docker run --rm -it \
  --network container:myapp-api-1 \
  --pid container:myapp-api-1 \
  nicolaka/netshoot
```

## 八、設定到底是什麼

「我明明改了」的問題，直接看 Docker 實際收到的是什麼：

```bash
docker compose config              # 變數代換、合併之後的完整設定
docker compose exec api env        # 容器裡實際的環境變數
docker inspect myapp-api-1 --format '{{.Config.Image}} {{.Image}}'  # 映像
docker compose events              # 即時看啟動、結束、健康檢查
docker stats --no-stream           # CPU、記憶體用量和上限
```

改了 `.env` 之後 `docker compose restart` **不會生效**，要用 `docker compose up -d` 重新建立容器。見 [容器一直 Restarting，原來是 .env 的問題](/pitfalls/docker-compose-env-restarting)。

::: tip 一次只改一個地方
同時改三個設定，就算好了也不知道是哪個修好的，下次遇到還是要重查。
:::

## 參考資料

- [Dockerfile 指令速查](/devops/dockerfile)
- [Docker 網路](/devops/docker-networking)
- [Docker Compose 部署流程](/devops/docker-compose-deploy)

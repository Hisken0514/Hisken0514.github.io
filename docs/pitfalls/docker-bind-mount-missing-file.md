---
title: Docker 掛載的檔案不存在，主機上被建成資料夾
date: 2026-12-25
tags: [docker, docker-compose, bind-mount, nginx, volume, not-a-directory]
summary: 用 -v 或 compose 短寫法掛載單一檔案時，主機上如果沒有那個檔案，Docker 會自動建一個同名的「資料夾」，容器就起不來。先刪掉那個空資料夾、放上真正的檔案；compose 改用長寫法加 create_host_path false，下次就會直接報錯。
decideTitle: 快速判斷：看到哪個訊息？
decide:
  - { q: "Are you trying to mount a directory onto a file", a: "主機上是資料夾，容器裡是檔案" }
  - { q: "pread() … failed (21: Is a directory)", a: "容器裡被掛成資料夾了" }
  - { q: "bind source path does not exist", a: "檔案沒放，Docker 沒有亂建（這是好的錯誤）" }
  - { q: "改了檔案，容器裡沒變", a: "編輯器換了一個新檔案，重啟容器或改掛資料夾" }
---

# Docker 掛載的檔案不存在，主機上被建成資料夾

::: danger 問題
`docker compose up -d` 之後 nginx 容器起不來：

```
error mounting "/home/deploy/myapp/nginx.conf" to rootfs at "/etc/nginx/nginx.conf":
… not a directory: Are you trying to mount a directory onto a file (or vice-versa)?
Check if the specified host path exists and is the expected type
```

到主機上一看，`nginx.conf` 竟然是一個**資料夾**，而且是空的：

```
$ ls -ld nginx.conf
drwxr-xr-x 2 root root 4096 nginx.conf
```
:::

## 環境

- 訊息用 Docker Engine 29、Compose v5 重現
- compose 檔把主機上的單一檔案掛進容器：

```yaml
services:
  web:
    image: nginx:1.30-alpine
    volumes:
      - ./nginx.conf:/etc/nginx/nginx.conf:ro
```

- 伺服器上只放了 `docker-compose.yml`，忘了一起放 `nginx.conf`

## 原因

**`-v` 和 compose 的短寫法，發現主機路徑不存在時會自動建立，而且一律建成資料夾。**
Docker 不知道你想要的是檔案，於是：

1. 主機上沒有 `./nginx.conf` → Docker 建了一個叫 `nginx.conf` 的空資料夾（擁有者是 root）
2. 要把「資料夾」掛到容器裡的「檔案」`/etc/nginx/nginx.conf` → 型別不合，啟動失敗

如果容器裡的目標路徑原本也不存在，情況更難發現：**容器會正常啟動**，只是裡面多了一個資料夾，等程式去讀才出錯：

```
[crit] pread() "/etc/nginx/conf.d/default.conf" failed (21: Is a directory)
```

各種寫法的行為（實測）：

| 寫法 | 主機路徑不存在時 |
|---|---|
| `docker run -v 主機:容器` | 自動建立資料夾 |
| compose 短寫法 `- ./a.conf:/etc/a.conf` | 自動建立資料夾 |
| compose 長寫法 `type: bind`（沒有特別設定） | **一樣會**自動建立資料夾 |
| compose 長寫法 + `create_host_path: false` | ✅ 直接報錯，不會亂建 |
| `docker run --mount type=bind,…` | ✅ 直接報錯，不會亂建 |

## 解法

```bash
# 1. 停掉容器
docker compose down

# 2. 刪掉被誤建的空資料夾（rmdir 只能刪空的，比 rm -r 安全）
sudo rmdir nginx.conf

# 3. 放上真正的檔案，確認是檔案（開頭是 - 不是 d）
nano nginx.conf
ls -l nginx.conf

# 4. 重新啟動
docker compose up -d
```

只補檔案、沒刪資料夾是不行的：同名的資料夾還在，檔案會被放到它裡面去。

### 讓它下次直接報錯

用長寫法，加上 `create_host_path: false`：

```yaml
services:
  web:
    image: nginx:1.30-alpine
    volumes:
      - type: bind
        source: ./nginx.conf
        target: /etc/nginx/nginx.conf
        read_only: true
        bind:
          create_host_path: false
```

檔案不在時就會得到清楚的訊息，主機上也不會多出奇怪的資料夾：

```
invalid mount config for type "bind": bind source path does not exist: /home/deploy/myapp/nginx.conf
```

### 相關的坑：改了檔案，容器裡沒變

掛載單一檔案時，容器記住的是「當時那個檔案」（inode）。很多編輯器和 `sed -i` 存檔時，其實是**建一個新檔案再換掉舊的**，容器還抓著舊的那個：

| 操作 | 容器裡看到的內容 |
|---|---|
| `echo "v2" > a.conf`（寫進原本的檔案） | 新的 |
| `sed -i 's/v2/v3/' a.conf`（換成新檔案） | **還是舊的**，重啟容器才會更新 |
| 改成掛載**整個資料夾**，再 `sed -i` | 新的 |

所以設定檔會常常改的話，掛資料夾比掛單一檔案好：

```yaml
volumes:
  - ./nginx/conf.d:/etc/nginx/conf.d:ro
```

::: tip 下次怎麼避免
- 掛單一檔案一律用長寫法加 `create_host_path: false`
- 部署步驟加一條：`up -d` 之前先 `ls -l`，確認 compose 檔裡掛載的檔案都在
- 只有一兩個設定檔、又很少改，直接在 Dockerfile 用 `COPY` 放進映像，伺服器就不用另外放檔案
- 看到主機上出現「名稱像檔案的空資料夾」，擁有者又是 root，幾乎都是這個原因
:::

## 相關的另一個坑：改了檔案，容器裡沒有變

掛**單一檔案**時，用 `mv`、`sed -i` 或某些編輯器存檔，其實是「建立新檔案、取代舊的」，容器抓著的還是原本那個檔案。重啟容器才會更新，或一開始就改掛整個資料夾。[不中斷部署](/devops/zero-downtime-deploy)的腳本就是因為這樣才掛資料夾。

## 參考資料

- [Docker：Bind mounts](https://docs.docker.com/engine/storage/bind-mounts/)
- [docker-compose.yml 寫法速查](/devops/docker-compose-yaml)
- [Dockerfile 指令速查](/devops/dockerfile)

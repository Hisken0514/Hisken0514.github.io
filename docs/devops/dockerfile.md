---
title: Dockerfile 指令速查
date: 2026-12-15
tags: [docker, dockerfile, image, multi-stage, build]
order: 3
summary: Dockerfile 是「怎麼做出映像」的食譜，每一行指令會疊成一層；把不常變的放前面才能吃到快取，用多階段建置讓最後的映像只留執行需要的東西。
decideTitle: 決策速查：哪個指令做什麼？
decide:
  - { q: 從哪個映像開始, a: FROM }
  - { q: 建置時執行指令（裝套件）, a: RUN }
  - { q: 把檔案放進映像, a: COPY }
  - { q: 容器啟動時執行什麼, a: CMD / ENTRYPOINT }
  - { q: 建置時才用的變數, a: ARG }
  - { q: 執行時的環境變數, a: ENV }
---

# Dockerfile 指令速查

## 一、映像、容器、Dockerfile 的關係

```mermaid
%%{init: {"htmlLabels": false, "flowchart": {"wrappingWidth": 400}}}%%
flowchart LR
  D[Dockerfile<br/>食譜] -- docker build --> I[映像 Image<br/>做好的便當]
  I -- docker run --> C1[容器 Container<br/>正在吃的便當]
  I -- docker run --> C2[容器 Container]
```

| 名詞 | 比喻 | 說明 |
|---|---|---|
| Dockerfile | 食譜 | 文字檔，描述怎麼做出映像 |
| 映像（Image） | 做好的便當 | 唯讀的檔案系統＋設定，可以推到 GHCR、Docker Hub |
| 容器（Container） | 正在吃的便當 | 映像跑起來的實體，同一個映像可以開很多個 |

```bash
docker build -t myapp:1.0 .     # 用目前資料夾的 Dockerfile 建映像
docker run -p 8080:80 myapp:1.0  # 用映像開一個容器
```

## 二、指令總覽

| 指令 | 什麼時候執行 | 作用 |
|---|---|---|
| `FROM` | 建置 | 指定基底映像，**一定是第一個指令** |
| `WORKDIR` | 建置 | 切換工作資料夾（不存在會自動建立） |
| `COPY` | 建置 | 從本機複製檔案到映像 |
| `ADD` | 建置 | 和 COPY 類似，但會自動解壓縮、可以下載網址（一般用 COPY 就好） |
| `RUN` | 建置 | 執行指令（裝套件、編譯），結果存進映像 |
| `ARG` | 建置 | 建置時才有的變數 |
| `ENV` | 建置＋執行 | 環境變數，容器執行時也看得到 |
| `EXPOSE` | （說明用） | 標註容器會用哪個 port，**不會真的開 port** |
| `USER` | 建置＋執行 | 之後的指令和容器用哪個使用者執行 |
| `VOLUME` | 執行 | 宣告這個路徑要存放在 volume |
| `HEALTHCHECK` | 執行 | 定期檢查容器是否健康 |
| `CMD` | 執行 | 容器啟動時的預設指令，可以被 `docker run` 後面的參數覆蓋 |
| `ENTRYPOINT` | 執行 | 容器啟動時一定會跑的指令 |
| `LABEL` | （資訊） | 加上作者、版本等資訊 |

> 重點：`RUN` 是**做映像時**跑一次；`CMD` / `ENTRYPOINT` 是**每次開容器時**跑。

## 三、每個指令的寫法

### FROM：基底映像

```dockerfile
FROM node:22-alpine                    # 名稱:標籤
FROM node:22-alpine AS build           # 取名，多階段建置用
FROM --platform=linux/amd64 node:22    # 指定架構
```

| 標籤 | 特色 |
|---|---|
| `node:22` | 完整版，什麼都有，體積大 |
| `node:22-slim` | Debian 精簡版 |
| `node:22-alpine` | Alpine Linux，非常小（約 50MB），但用 musl，少數套件會有相容問題 |

::: tip 不要用 latest
寫明確版本（`node:22-alpine`），不然哪天 `latest` 換成新版，建置就可能壞掉。
:::

### WORKDIR：工作資料夾

```dockerfile
WORKDIR /app
# 之後的 COPY、RUN、CMD 都在 /app 底下執行
```

不要用 `RUN cd /app`，每個 `RUN` 都是獨立的 shell，`cd` 不會留到下一行。

### COPY：複製檔案

```dockerfile
COPY package.json package-lock.json ./   # 複製到 WORKDIR
COPY . .                                 # 整個資料夾（會排除 .dockerignore 列的檔案）
COPY --from=build /app/dist ./dist       # 從前一個建置階段複製
COPY --chown=node:node . .               # 同時設定擁有者
```

### RUN：建置時執行

```dockerfile
# shell 形式
RUN npm ci

# 多個指令串在一起，少一層、也能在同一層清掉暫存
RUN apt-get update \
 && apt-get install -y --no-install-recommends curl \
 && rm -rf /var/lib/apt/lists/*
```

### ARG 和 ENV

```dockerfile
ARG NODE_VERSION=22          # 只在建置時有效
FROM node:${NODE_VERSION}-alpine

ARG APP_VERSION              # docker build --build-arg APP_VERSION=1.2.0 .
ENV NODE_ENV=production      # 建置時和容器執行時都有效
ENV PORT=3000
```

| | ARG | ENV |
|---|---|---|
| 建置時能用 | ✅ | ✅ |
| 容器執行時能用 | ❌ | ✅ |
| 怎麼給值 | `--build-arg` | Dockerfile 預設，執行時可用 `-e` 或 compose 覆蓋 |
| 適合 | 版本號、建置選項 | 應用程式設定 |

::: danger 密碼不要寫進 ARG 或 ENV
ARG 和 ENV 的值會留在映像的紀錄裡，用 `docker history` 就看得到。
密碼、token 在**執行時**用 `.env` 或 secrets 傳進去，不要寫在 Dockerfile。
:::

### EXPOSE：標註 port

```dockerfile
EXPOSE 3000
```

只是文件說明，真正對外開 port 要靠 `docker run -p 8080:3000` 或 compose 的 `ports`。

### USER：不要用 root 執行

```dockerfile
RUN addgroup -S app && adduser -S app -G app   # Alpine 的寫法
USER app
```

容器預設用 root 跑，萬一被入侵權限太大。官方 node 映像已經內建 `node` 使用者，直接 `USER node` 即可。

### CMD 和 ENTRYPOINT

```dockerfile
# exec 形式（建議）：直接執行，程式能收到停止訊號
CMD ["node", "server.js"]

# shell 形式：透過 /bin/sh -c 執行，可以用 $變數，但程式收不到 SIGTERM
CMD node server.js

# 需要 shell 又要收得到訊號：最後一個指令前面加 exec
CMD echo "port=$PORT" && exec node server.js
```

收不到 SIGTERM 時，`docker stop` 要等 10 秒才強制結束，每次部署都會卡住，見[容器起不來怎麼查](/devops/container-debugging)。

| 情況 | 容器實際執行 |
|---|---|
| 只有 `CMD ["node","server.js"]` | `node server.js` |
| `docker run myapp node other.js` | `node other.js`（CMD 被覆蓋） |
| `ENTRYPOINT ["node"]` + `CMD ["server.js"]` | `node server.js` |
| 同上，`docker run myapp other.js` | `node other.js`（只換掉 CMD 的部分） |

> 一般應用程式只寫 `CMD` 就好；想讓映像像一個「指令」一樣使用時才用 `ENTRYPOINT`。

### HEALTHCHECK：健康檢查

```dockerfile
HEALTHCHECK --interval=30s --timeout=3s --retries=3 \
  CMD wget -qO- http://localhost:3000/health || exit 1
```

`docker ps` 會顯示 `healthy` / `unhealthy`，compose 也能用它決定啟動順序。

變成 `unhealthy` **不會**自動重啟，就算有設 `restart: always`。健康檢查該查什麼，見[監控與告警](/devops/monitoring)。

## 四、快取：順序決定建置速度

Docker 會把每一行的結果快取起來。**某一行的內容或用到的檔案變了，那一行和之後的全部重做。**

```dockerfile
# ❌ 改一行程式碼，npm ci 就要整個重跑
COPY . .
RUN npm ci

# ✅ 只有 package.json 變了才重裝套件
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
```

原則：**不常變的放前面，常變的放後面。**

用 pnpm 的專案，相依套件的 build script 預設會被擋下，要先設定允許清單，見 [pnpm 在 Docker 建置時擋下套件的 build script](/pitfalls/pnpm-ignored-build-scripts)。Python 專案的寫法見 [Python 專案環境](/languages/python/project-uv)。

## 五、.dockerignore

放在 Dockerfile 旁邊，`COPY . .` 時會排除這些檔案：

```
node_modules
dist
.git
.env
*.log
Dockerfile
docker-compose*.yml
```

- 排除 `node_modules`：避免把本機的套件複製進去（作業系統不同可能不能用），也讓建置變快
- 排除 `.env`：**避免把密碼打包進映像**

## 六、多階段建置（multi-stage）

建置需要的工具（編譯器、devDependencies）很大，但執行時用不到。多階段建置讓最後的映像只留成品。

### 前端：Node 建置 → nginx 提供

```dockerfile
# ── 第一階段：建置 ──
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build                    # 產生 /app/dist

# ── 第二階段：執行 ──
FROM nginx:1.30-alpine
COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
# nginx 映像已經有預設的 CMD，不用再寫
```

最後的映像只有 nginx 和打包好的靜態檔，沒有 Node、沒有原始碼。

### 後端：.NET

```dockerfile
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY *.csproj ./
RUN dotnet restore                   # 先還原套件（吃快取）
COPY . .
RUN dotnet publish -c Release -o /out

FROM mcr.microsoft.com/dotnet/aspnet:10.0
WORKDIR /app
COPY --from=build /out .
ENV ASPNETCORE_URLS=http://+:8080
EXPOSE 8080
USER app
ENTRYPOINT ["dotnet", "MyApp.dll"]
```

## 七、常用指令

```bash
docker build -t myapp:1.0 .                 # 建置
docker build --no-cache -t myapp:1.0 .      # 不使用快取重建
docker images                               # 列出映像
docker history myapp:1.0                    # 看每一層的大小
docker run --rm -it myapp:1.0 sh            # 進去看看映像裡有什麼
docker image prune                          # 清掉沒在用的映像
```

## 參考資料

- [Docker：Dockerfile reference](https://docs.docker.com/reference/dockerfile/)
- [Docker：Best practices](https://docs.docker.com/build/building/best-practices/)
- [Docker：Multi-stage builds](https://docs.docker.com/build/building/multi-stage/)
- [docker-compose.yml 寫法速查](/devops/docker-compose-yaml)
- [容器起不來怎麼查](/devops/container-debugging)
- [GitHub Actions](/devops/github-actions)（在 CI 建映像、推到 GHCR）

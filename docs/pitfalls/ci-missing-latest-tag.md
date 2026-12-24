---
title: CI 沒有產生 latest 標籤，部署時拉不到映像
date: 2026-12-25
tags: [github-actions, ci, docker, ghcr, tag, latest, metadata-action]
summary: 決定要不要打 latest 的條件寫錯，CI 會顯示成功但只推了 test 標籤，部署端才出現 not found。github.ref 是 refs/heads/main 不是 main；條件要用實際的事件驗證，推完再檢查一次標籤有沒有真的存在。
decideTitle: 快速判斷：條件怎麼寫？
decide:
  - { q: "推到 main 分支時", a: "github.ref == 'refs/heads/main'，或 github.ref_name == 'main'" }
  - { q: "推到預設分支，不管叫什麼名字", a: "github.ref_name == github.event.repository.default_branch" }
  - { q: "推版本標籤 v1.2.0 時", a: "startsWith(github.ref, 'refs/tags/v')" }
  - { q: "看映像有哪些標籤", a: "GitHub 的 Packages 頁面，或 docker buildx imagetools inspect" }
  - { q: "補打一個標籤，不想重新建置", a: "docker buildx imagetools create -t 新標籤 舊標籤" }
---

# CI 沒有產生 latest 標籤，部署時拉不到映像

::: danger 問題
GitHub Actions 是綠色的，映像也有推上去，但伺服器更新時失敗：

```
$ docker compose pull
Error response from daemon: failed to resolve reference "ghcr.io/myname/myapp:latest":
ghcr.io/myname/myapp:latest: not found
```

到 Packages 頁面一看，只有 `test` 這個標籤，從來沒有產生過 `latest`。
:::

## 環境

- GitHub Actions 建映像，推到 GHCR
- 伺服器的 compose 檔寫 `image: ghcr.io/myname/myapp:${TAG:-latest}`
- `not found` 的訊息是用本機 registry 重現的；條件式的結果用 GitHub 官方的 `@actions/expressions` 套件實際計算

## 原因

工作流程裡用條件決定標籤，概念上是「main 分支打 `latest`，其他打 `test`」，但條件**永遠不成立**，所以每次都走到 `test`：

```yaml
# ❌ github.ref 的值是 refs/heads/main，不會等於 main
TAG: ${{ github.ref == 'main' && 'latest' || 'test' }}
```

`github.ref` 是完整的名稱，`github.ref_name` 才是短的。三種觸發方式下，各個條件的結果：

| 條件 | 推到 `main` | 推標籤 `v1.2.0` | 在 `test` 分支手動執行 |
|---|---|---|---|
| `github.ref == 'main'` | **false** | false | false |
| `github.ref == 'refs/heads/main'` | true | false | false |
| `github.ref_name == 'main'` | true | false | false |
| `github.ref_name == 'master'` | **false** | false | false |
| `startsWith(github.ref, 'refs/tags/')` | false | true | false |
| `github.ref_name == github.event.repository.default_branch` | true | false | false |

這個錯誤特別難發現，因為：

- 條件不成立不是錯誤，**CI 照樣是綠色的**
- `docker pull ghcr.io/myname/myapp` 沒寫標籤時，Docker 會**自己補上 `:latest`**，它不會去找「最新的那一個」
- `latest` 只是一個普通的名字，沒有人推它就不存在，registry 不會自動幫你維護

## 解法

### 1. 修正條件

```yaml
name: build
on:
  push:
    branches: [main]
    tags: ['v*']
  workflow_dispatch:

permissions:
  contents: read
  packages: write

jobs:
  image:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6

      - uses: docker/login-action@v4
        with:
          registry: ghcr.io
          username: ${{ github.actor }}
          password: ${{ secrets.GITHUB_TOKEN }}

      - id: meta
        uses: docker/metadata-action@v6
        with:
          images: ghcr.io/${{ github.repository }}   # 會自動轉成小寫
          tags: |
            type=raw,value=latest,enable=${{ github.ref_name == github.event.repository.default_branch }}
            type=semver,pattern={{version}}
            type=sha

      - uses: docker/build-push-action@v7
        with:
          context: .
          push: true
          tags: ${{ steps.meta.outputs.tags }}
          labels: ${{ steps.meta.outputs.labels }}
```

- 用 `docker/metadata-action` 產生標籤，比自己用字串拼湊可靠
- 明確寫出 `latest` 什麼時候產生，不要依賴預設行為
- `type=sha` 讓每次建置都有一個**不會變的標籤**（`sha-1a2b3c4`），退版時用得到

### 2. 推完就檢查

讓 CI 自己確認標籤存在，不存在就變紅：

```yaml
      - name: 確認 latest 真的有推上去
        if: github.ref_name == github.event.repository.default_branch
        run: docker buildx imagetools inspect ghcr.io/myname/myapp:latest
```

### 3. 急著上線：不用重新建置

映像已經在 registry 上，只是少一個名字，補貼一個標籤就好：

```bash
docker buildx imagetools create \
  -t ghcr.io/myname/myapp:latest \
  ghcr.io/myname/myapp:test
```

或在伺服器先指定標籤：

```bash
TAG=test docker compose pull && TAG=test docker compose up -d
```

::: warning 正式環境不要只靠 latest
`latest` 今天和明天指向不同的映像，兩台伺服器先後部署，可能跑的是不同版本，出問題也不知道是哪一版。
`.env` 寫死 `TAG=sha-1a2b3c4`（或版本號），更新和退版都是改這一行。`latest` 留給自己快速測試用。
:::

::: tip 下次怎麼避免
- 條件式不確定時，加一步把值印出來，看一次就知道：

```yaml
      - run: |
          echo "ref=$REF ref_name=$REF_NAME event=$EVENT"
        env:
          REF: ${{ github.ref }}
          REF_NAME: ${{ github.ref_name }}
          EVENT: ${{ github.event_name }}
```

- 「CI 綠色」只代表沒有指令失敗，不代表做了你想要的事。產出物（映像標籤、檔案）要另外檢查
- 改完工作流程後，每一種觸發方式都實際跑一次：推分支、推標籤、手動執行
:::

## 參考資料

- [Docker：Manage tags and labels with GitHub Actions](https://docs.docker.com/build/ci/github-actions/manage-tags-labels/)
- [GitHub：Publishing Docker images](https://docs.github.com/en/actions/tutorials/publish-packages/publish-docker-images)
- [Docker Compose 部署流程](/devops/docker-compose-deploy)
- [私有 repo 的映像和檔案抓不下來](/pitfalls/ghcr-private-image-pull)

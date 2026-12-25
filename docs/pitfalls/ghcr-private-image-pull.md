---
title: 私有 repo 的映像和檔案抓不下來
date: 2026-12-15
tags: [ghcr, docker, github, private-repo, curl]
summary: 私有 repo 的 raw 檔案要帶 token，否則會下載到內容是「404 Not Found」的檔案；GHCR 映像名稱必須全小寫，而且要先 docker login 並有 read:packages 權限。
---

# 私有 repo 的映像和檔案抓不下來

::: danger 問題
部署時連續遇到三個錯誤：

1. 用 `curl -O` 下載 compose 檔後執行，Docker 報錯：
   ```
   non-string key at top level: 404
   ```
2. `docker pull ghcr.io/MyName/MyApp` 直接失敗
3. 改成小寫後變成 `denied` / `unauthorized`
:::

## 環境

- GitHub repo 和映像都是 **private**
- 映像放在 GHCR（`ghcr.io`）
- 在全新的 Ubuntu 伺服器上部署

## 原因

**1. 下載到的是錯誤訊息，不是檔案**

私有 repo 的 `raw.githubusercontent.com` 網址沒帶 token，GitHub 回 404。
但 `curl -O` 不管狀態碼，照樣把回應存成檔案，所以 `docker-compose.yml` 的內容變成一行 `404: Not Found`，YAML 解析失敗。

**2. 映像名稱有大寫**

Docker 映像名稱規定只能小寫。GitHub 帳號、repo 名稱有大寫沒關係，但映像路徑要全部轉小寫。

**3. 沒登入，或 token 權限不夠**

私有映像要先 `docker login ghcr.io`，而且 token 要有 `read:packages`。

## 解法

```bash
# 1. 下載私有 repo 的檔案：帶 token，並讓 curl 遇到錯誤狀態碼就失敗
curl -fL -H "Authorization: token <有 repo 權限的 token>" -o docker-compose.yml \
  https://raw.githubusercontent.com/<帳號>/<repo>/main/deploy/server/docker-compose.yml
cat docker-compose.yml   # 一定要看一下內容

# 或者乾脆用 nano 貼上內容

# 2. 映像名稱全小寫
docker pull ghcr.io/myname/myapp:latest

# 3. 先登入（token 勾 read:packages）
echo '<token>' | docker login ghcr.io -u <帳號> --password-stdin
```

::: tip 下次怎麼避免
- `curl` 下載檔案習慣加 **`-f`**（HTTP 錯誤時直接失敗，不存檔），下載完 `cat` 或 `head` 確認
- 映像名稱一律小寫
- 新伺服器第一步先 `docker login`，看到 `Login Succeeded` 再往下
- token 只給需要的權限：拉映像只要 `read:packages`，要抓 repo 檔案才加 `repo`
:::

## 參考資料

- [GitHub：使用 Container registry](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry)
- [curl：--fail](https://curl.se/docs/manpage.html#-f)
- [Docker Compose 部署流程](/devops/docker-compose-deploy)
- [GitHub Actions](/devops/github-actions)（在 CI 建映像、推到 GHCR）
- [curl 速查](/tools/curl)（`-f`、`-L`、帶標頭）

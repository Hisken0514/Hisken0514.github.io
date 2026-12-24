---
title: pnpm 在 Docker 建置時擋下套件的 build script
date: 2026-12-25
tags: [pnpm, docker, dockerfile, postinstall, build-script, onlybuiltdependencies, allowbuilds, supply-chain]
summary: pnpm 10 開始預設不執行相依套件的安裝腳本，v10 只是警告、v11 以後直接讓安裝失敗。要在設定裡列出允許的套件：v10 用 onlyBuiltDependencies，v11 以後改成 pnpm-workspace.yaml 的 allowBuilds，而且 Dockerfile 要記得把這個檔案 COPY 進去。
decideTitle: 決策速查：設定要寫在哪？
decide:
  - { q: "pnpm 9 以前", a: "不用設，全部都會執行" }
  - { q: "pnpm 10", a: "onlyBuiltDependencies 或 allowBuilds" }
  - { q: "pnpm 11 以後", a: "只認 pnpm-workspace.yaml 的 allowBuilds" }
  - { q: "本機可以，Docker 裡失敗", a: "Dockerfile 少 COPY pnpm-workspace.yaml" }
  - { q: "不知道有哪些套件被擋", a: "pnpm ignored-builds" }
---

# pnpm 在 Docker 建置時擋下套件的 build script

::: danger 問題
Docker 建置到 `pnpm install` 失敗，本機卻是好的：

```
Error: ERR_PNPM_IGNORED_BUILDS
  × installing dependencies
  ╰─▶ Ignored build scripts: core-js@3.40.0, esbuild@0.25.0
  help: Run "pnpm approve-builds" to pick which dependencies should be allowed to run scripts.
```

用 pnpm 10 時不會失敗，只印出一個警告框；但之後執行程式時，才發現某個需要編譯的套件（例如資料庫驅動、圖片處理）不能用。
:::

## 環境

- 用 pnpm 9.15、10.34、11.29、12.30 分別實測
- 專案有用到「安裝後要執行腳本」的套件，例如 `esbuild`、`better-sqlite3`、`sharp`

## 原因

npm 套件可以宣告 `postinstall` 這類腳本，**安裝時自動在你的電腦上執行任意程式**。這是供應鏈攻擊最常用的手法，所以 pnpm 改成預設不執行，要你明確同意：

| pnpm 版本 | 沒有設定時 | 結束碼 |
|---|---|---|
| 9 | 全部自動執行 | 0 |
| 10 | 不執行，印出警告 | **0**（很容易沒注意到） |
| 11、12 | 不執行，直接失敗 | **1** |

麻煩的是**設定的位置也換過**，照舊文章設定會沒有作用。實際測試哪一種寫法有效：

| 寫法 | 10 | 11 | 12 |
|---|---|---|---|
| `package.json` 的 `pnpm.onlyBuiltDependencies` | ✅ | ❌ | ❌ |
| `pnpm-workspace.yaml` 的 `onlyBuiltDependencies` | ✅ | ❌ | ❌ |
| `pnpm-workspace.yaml` 的 `allowBuilds` | ✅ | ✅ | ✅ |

::: warning v11 不再讀 package.json 的 pnpm 欄位
`overrides`、`patchedDependencies` 這些設定也一起搬到 `pnpm-workspace.yaml`。升級時會看到這個警告，不要略過：

```
[WARN] The "pnpm" field in package.json is no longer read by pnpm.
The following keys were ignored: "pnpm.onlyBuiltDependencies".
```
:::

## 解法

### 1. 列出允許的套件

在專案根目錄（不是 monorepo 也可以）建立 `pnpm-workspace.yaml`：

```yaml
allowBuilds:
  esbuild: true       # 允許執行安裝腳本
  core-js: false      # 看過了，不需要執行（它只是印贊助訊息）
```

`false` 和「沒列出來」不一樣：沒列出來代表還沒審查，v11 以後會讓安裝失敗；`false` 是明確拒絕，不會再提醒。

也可以用指令產生，會自動寫進檔案：

```bash
pnpm ignored-builds                      # 看哪些被擋了
pnpm approve-builds esbuild '!core-js'   # 允許 esbuild、拒絕 core-js
```

還在用 v10、又想沿用舊寫法的話：

```json
{
  "pnpm": { "onlyBuiltDependencies": ["esbuild"] }
}
```

### 2. Dockerfile 要 COPY 這個檔案

這是「本機可以、Docker 失敗」最常見的原因。為了吃到快取，通常只先複製套件清單，結果**漏掉了設定檔**：

```dockerfile
# ❌ 容器裡沒有 pnpm-workspace.yaml，等於沒有設定
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

# ✅
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
```

修正後的建置輸出：

```
✓ 1 dependency was built: esbuild@0.25.0
Done in 324ms using pnpm v12.30.1
```

### 3. 固定 pnpm 的版本

`RUN npm install -g pnpm` 沒寫版本，每次建置都抓最新版。本機是 10、容器裡變成 12，行為就不一樣了：

```dockerfile
FROM node:22-alpine
RUN npm install -g pnpm@12.30.1
```

`package.json` 也寫上版本，讓本機和 CI 一致：

```json
{ "packageManager": "pnpm@12.30.1" }
```

::: danger 不要用 dangerouslyAllowAllBuilds
這個設定會讓所有套件的腳本都執行，錯誤是不見了，但也等於關掉整個保護。
每個要允許的套件花一分鐘看一下它的腳本在做什麼，通常不會超過五個。
:::

::: tip 下次怎麼避免
- `pnpm install` 的警告框要看，v10 的警告就是 v11 的錯誤
- Dockerfile 裡 `COPY` 套件清單時，順手檢查還有沒有其他會影響安裝的檔案：`pnpm-workspace.yaml`、`.npmrc`、`patches/`
- CI 和 Docker 都固定 pnpm 版本，升級大版本時先看發布說明
:::

## 參考資料

- [pnpm：Build Settings](https://pnpm.io/settings/build)
- [pnpm 11.0 發布說明](https://pnpm.io/blog/releases/11.0)
- [Dockerfile 指令速查](/devops/dockerfile)

---
title: npm 與 pnpm：安裝、鎖版本、升級
order: 4
date: 2026-12-25
tags: [npm, pnpm, package.json, lockfile, semver, npm-ci, peer-dependency, eresolve, monorepo, 供應鏈安全]
summary: package.json 寫「可以接受的範圍」，lockfile 寫「實際裝了哪一版」，兩個都要進 Git。CI 和 Docker 用 npm ci 或 --frozen-lockfile，才會每次都裝到一樣的東西。
decideTitle: 決策速查：要用哪個指令？
decide:
  - { q: "剛 clone 下來、CI、Docker", a: "npm ci ／ pnpm install --frozen-lockfile" }
  - { q: "新增一個套件", a: "npm install 名稱 ／ pnpm add 名稱" }
  - { q: "為什麼會裝到這個套件", a: "npm explain ／ pnpm why" }
  - { q: "某個深層的套件有漏洞", a: "用 overrides 指定版本" }
  - { q: "新專案選哪個", a: "多個套件的 repo 選 pnpm，小專案都可以" }
---

# npm 與 pnpm：安裝、鎖版本、升級

> 下面的結果用 npm 12.2 和 pnpm 12.30 實際執行。

## 一、兩個檔案各管什麼

| | `package.json` | `package-lock.json` ／ `pnpm-lock.yaml` |
|---|---|---|
| 內容 | 我要哪些套件、可以接受的版本**範圍** | 每個套件（包含間接的）**確切**的版本 |
| 誰寫的 | 人 | 工具自動產生 |
| 進 Git | ✅ | ✅ **一定要** |

沒有 lockfile 的話，今天裝和下個月裝，得到的版本不一樣，「我這邊可以跑」就是這樣來的。

### 版本範圍

版本是 `主版本.次版本.修訂`。主版本變了代表可能不相容：

| 寫法 | 可以裝到 | 說明 |
|---|---|---|
| `^1.4.2` | 1.4.2、1.5.0、1.9.0 | 主版本不變（**預設**） |
| `~1.4.2` | 1.4.2、1.4.9 | 次版本也不變 |
| `1.4.2` | 只有 1.4.2 | 完全固定 |
| `^0.4.2` | 0.4.2、0.4.9 | 0 開頭的，**次版本**變了就當作不相容 |

### dependencies 和 devDependencies

- `dependencies`：程式**執行時**需要的，例如 `express`
- `devDependencies`：只有**開發和建置**時需要的，例如 `typescript`、`vite`、測試工具

正式環境只裝前者：`npm ci --omit=dev`。分錯的話，不是映像變大，就是上線後才發現 `Cannot find module`。

## 二、install 和 ci 不一樣

| | `npm install` | `npm ci` |
|---|---|---|
| 以誰為準 | `package.json`，需要時會**改 lockfile** | lockfile，完全照裝 |
| 兩個檔案對不上時 | 自動修正 | **直接失敗** |
| 原本的 `node_modules` | 保留，只補差異 | 整個刪掉重裝 |
| 用在 | 新增、升級套件 | CI、Docker、剛 clone |

`npm ci` 失敗會看到這個，代表有人改了 `package.json`，卻沒有把 lockfile 一起 commit：

```
npm error `npm ci` can only install packages when your package.json and
npm error package-lock.json are in sync.
```

在本機執行一次 `npm install`，再把 lockfile commit 上去就好。

## 三、npm 和 pnpm 差在哪

指令幾乎一樣：

| 做什麼 | npm | pnpm |
|---|---|---|
| 照 lockfile 安裝 | `npm ci` | `pnpm install --frozen-lockfile` |
| 新增 | `npm install zod` | `pnpm add zod` |
| 新增開發用的 | `npm install -D vitest` | `pnpm add -D vitest` |
| 移除 | `npm uninstall zod` | `pnpm remove zod` |
| 執行 script | `npm run dev` | `pnpm dev` |
| 執行一次性的工具 | `npx create-vite` | `pnpm dlx create-vite` |
| 哪些可以升級 | `npm outdated` | `pnpm outdated` |

真正的差別在 `node_modules` 裡面：

| | npm | pnpm |
|---|---|---|
| 檔案放哪 | 每個專案一份 | 整台電腦共用一份，專案裡用連結指過去 |
| 三個相同的專案占多少 | 295 MB | **103 MB** |
| 重新安裝（已有快取） | 1.1 秒 | **0.06 秒** |
| 沒寫在 `package.json` 的套件 | 可以 `import` 到 | ❌ 找不到 |

（同一台機器實測，套件是 vite、react、typescript、eslint。）

### 幽靈相依：為什麼最後一項是優點

只安裝了 `express`，它自己用到 `ms`。npm 會把所有套件攤平放在同一層，所以你的程式直接 `import 'ms'` 也能動：

```bash
# npm
node -e "require('ms')"      # 可以用，但 package.json 裡沒有它
# pnpm
node -e "require('ms')"      # Error: Cannot find module 'ms'
```

哪天 `express` 升級後不再用 `ms`，你的程式就突然壞掉。pnpm 一開始就擋下來，逼你把真正用到的套件寫清楚。
從 npm 換到 pnpm 時出現一堆 `Cannot find module`，通常就是這個原因，一個一個 `pnpm add` 補上。

### 團隊用同一個版本

在 `package.json` 寫上版本，pnpm 會自動切換成那一版來執行：

```json
{ "packageManager": "pnpm@12.30.1" }
```

一個專案只留**一種** lockfile，不要 `package-lock.json` 和 `pnpm-lock.yaml` 同時存在。

## 四、常見的錯誤

### ERESOLVE：peer dependency 衝突

```
npm error ERESOLVE unable to resolve dependency tree
npm error Found: react@19.3.1
npm error peer react@"^18.3.1" from react-test-renderer@18.3.1
```

由下往上看：`react-test-renderer` 18 要搭配 React 18，但專案裝的是 19。

| 做法 | 建議 |
|---|---|
| 找支援 React 19 的版本 | ✅ 先試這個 |
| 改用 `overrides` 指定 | 確定它其實能用時 |
| `--legacy-peer-deps`、`--force` | ❌ 只是不檢查，執行時可能才壞掉 |

pnpm 預設只警告、不會失敗，記得看輸出，或執行 `pnpm peers check`。

### 安裝成功，套件卻不能用

npm 12 和 pnpm 都**預設不執行**套件的安裝腳本，避免惡意套件在你的電腦上執行程式：

```
npm warn install-scripts 1 package had install scripts blocked
npm warn install-scripts   esbuild@0.25.0 (postinstall: node install.js)
```

需要編譯的套件（資料庫驅動、圖片處理）就會少東西。看過之後再允許：

```bash
npm approve-scripts esbuild      # 會寫進 package.json 的 allowScripts
pnpm approve-builds              # 會寫進 pnpm-workspace.yaml 的 allowBuilds
```

npm 只是警告，pnpm 11 以後會直接讓安裝失敗。在 Docker 裡的狀況見 [pnpm 擋下套件的 build script](/pitfalls/pnpm-ignored-build-scripts)。

## 五、升級套件

```bash
npm outdated
# Package  Current  Wanted  Latest
# is-odd     2.0.0   2.0.0   3.0.1
```

- **Wanted**：符合 `package.json` 範圍的最新版，`npm update` 就會升到這裡
- **Latest**：真正最新的，可能跨主版本，要先看它的升級說明

一次升一個主版本、跑一次測試，比一次全部升級再找問題快得多。

### 深層的套件有漏洞

有問題的是「套件的套件」，等作者更新又太慢，可以強制指定版本：

```json
{
  "overrides": { "ms": "2.1.3" }
}
```

pnpm 要寫在 `pnpm-workspace.yaml` 的 `overrides`。先用 `npm explain ms` 或 `pnpm why ms`，看是誰用到它。原作者更新之後，記得把這一行刪掉。

`npm audit` 列出的漏洞不一定和你有關：只在開發工具裡的、只影響某個沒用到的功能的，不用急著處理。先看 `npm audit --omit=dev`。

## 六、供應鏈安全

熱門套件被駭客盜走帳號、發布惡意版本的事一再發生，多半在**幾小時到一天內**就被發現下架。所以最有效的方法是「晚一點再裝」：

| | npm | pnpm |
|---|---|---|
| 太新的版本先不裝 | `min-release-age=3`（天），預設關閉 | `minimumReleaseAge`（分鐘），預設 `1440`，也就是一天 |
| 擋安裝腳本 | 預設開啟 | 預設開啟 |

```ini
# .npmrc（npm）
min-release-age=3
```

用 pnpm 時，剛發布的版本會裝不到，等一天就好，不是壞掉。真的急著要（例如修補漏洞），再個別排除。

## 七、一個 repo 放多個套件

前端、後端、共用的型別放在同一個 repo，用 workspace 互相引用，不用發布到 npm：

```yaml
# pnpm-workspace.yaml
packages:
  - "packages/*"
  - "apps/*"
```

```bash
pnpm --filter web add @acme/ui --workspace   # web 使用本地的 @acme/ui
pnpm --filter web dev                        # 只跑 web
pnpm -r build                                # 全部都建置，會照相依順序
```

`package.json` 會寫成 `"@acme/ui": "workspace:*"`，改了共用的程式，另一邊馬上看得到。

## 參考資料

- [pnpm：Mitigating supply chain attacks](https://pnpm.io/supply-chain-security)
- npm 12 內附的說明：`npm help approve-scripts`、`npm help config`
- [pnpm 在 Docker 建置時擋下套件的 build script](/pitfalls/pnpm-ignored-build-scripts)
- [Dockerfile 指令速查](/devops/dockerfile)

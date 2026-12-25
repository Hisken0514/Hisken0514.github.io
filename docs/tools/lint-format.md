---
title: Lint 與格式化：oxlint、ESLint、Prettier 怎麼選
date: 2026-12-25
order: 11
tags: [eslint, oxlint, oxfmt, prettier, biome, typescript-eslint, lint, format, husky, lint-staged, ci, typescript 7, tsgolint]
summary: 新的 React + TypeScript 專案用 oxlint 加 oxfmt，設定少、速度快幾十倍，而且支援 TypeScript 7。typescript-eslint 目前不支援 TypeScript 7，會直接報錯。最值得開的規則是忘了 await 的 Promise 和 useEffect 的相依。最後把關的一定是 CI，不是 commit 前的檢查。
decideTitle: 決策速查：用哪一個？
decide:
  - { q: "新的前端專案", a: "oxlint + oxfmt，Vite 範本已經內建 oxlint" }
  - { q: "已經在用 ESLint，外掛很多", a: "繼續用，但 TypeScript 要留在 6" }
  - { q: "已經在用 Prettier", a: "繼續用沒問題，覺得慢再換 oxfmt" }
  - { q: "Python", a: "ruff" }
  - { q: "C#", a: "dotnet format" }
---

# Lint 與格式化：oxlint、ESLint、Prettier 怎麼選

## 一、三種工具，各管各的

| 工具 | 管什麼 | 例子 |
|---|---|---|
| 型別檢查（`tsc`） | 型別對不對 | 把 `string` 傳給要 `number` 的函式 |
| Lint（oxlint、ESLint） | 合法但**很可能是錯的**寫法 | 忘了 `await`、`useEffect` 漏了相依 |
| 格式化（oxfmt、Prettier） | 長相 | 縮排、引號、分號 |

三個都要，互相不能取代。格式的事全部交給格式化工具，不要在 lint 規則裡再管一次引號和分號。

## 二、現在怎麼選

`npm create vite@latest` 的 React + TypeScript 範本，已經從 ESLint 換成 **oxlint**。

| | oxlint | ESLint + typescript-eslint |
|---|---|---|
| 檢查 three.js 的範例程式（同一批檔案） | **0.3 秒** | 9.2 秒 |
| 設定 | 幾乎不用 | 要自己組合外掛 |
| TypeScript 7 | ✅ | ❌ |
| 外掛 | 常用的已經內建（react、jsx-a11y、import…） | 最多，什麼都有 |

### typescript-eslint 遇到 TypeScript 7

TypeScript 7 用 Go 重寫，舊的程式介面沒有了，靠它運作的工具要重新配合。在新專案裡安裝會看到：

```
npm error ERESOLVE unable to resolve dependency tree
npm error peer typescript@">=4.8.4 <6.1.0" from typescript-eslint@8.77.0
```

用 `--legacy-peer-deps` 硬裝，執行時還是會停住：

```
typescript-eslint does not support TS 7.0.
```

兩個選擇：換成 oxlint，或把這個專案的 TypeScript 固定在 6：

```bash
npm install -D typescript@6
```

## 三、設定 oxlint

```bash
npm install -D oxlint oxlint-tsgolint
```

```json
// .oxlintrc.json
{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "plugins": ["react", "typescript", "oxc", "jsx-a11y"],
  "rules": {
    "react/rules-of-hooks": "error",
    "react/exhaustive-deps": "error",
    "typescript/no-floating-promises": "error"
  }
}
```

```bash
npx oxlint --type-aware          # 檢查
npx oxlint --type-aware --fix    # 自動修正能修的
```

`oxlint-tsgolint` 和 `--type-aware` 讓它能看型別，有些錯誤一定要知道型別才抓得到。

### 最值得開的規則

| 規則 | 抓什麼 | 不抓的後果 |
|---|---|---|
| `no-floating-promises` | `save(data)` 忘了寫 `await` | 錯誤消失、還沒存完就往下做。**一定要 `--type-aware`** |
| `exhaustive-deps` | `useEffect` 漏了相依 | 換了 id，畫面還是舊的，見 [useEffect](/frontend/react-hooks-useeffect) |
| `rules-of-hooks` | 在 `if` 裡面呼叫 hook | 狀態錯亂 |
| `jsx-a11y/*` | `<div onClick>`、圖片沒有 `alt` | 鍵盤和報讀軟體不能用，見[無障礙](/frontend/accessibility) |

規則從少的開始。一次開一百條，滿畫面都是警告，最後沒有人看。

### 真的要關掉一條

寫清楚原因，只關那一行：

```tsx
// oxlint-disable-next-line react/exhaustive-deps -- 只在第一次載入時記錄
useEffect(() => console.log(id), [])
```

## 四、格式化

同一批程式碼（820 個檔案、32 萬行），設定相同：

| | 時間 | 和 Prettier 結果不同的檔案 |
|---|---|---|
| Prettier | 15.3 秒 | – |
| Biome | 1.2 秒 | 56 個 |
| oxfmt | **0.5 秒** | 25 個 |

差異大多是註解的位置。**選哪一個不重要，重要的是整個專案只用一個**，而且不要再討論分號。

```bash
npm install -D oxfmt
npx oxfmt --migrate=prettier     # 把 .prettierrc 轉成 .oxfmtrc.json
npx oxfmt                        # 格式化
npx oxfmt --check                # 只檢查，不修改，給 CI 用
```

::: warning oxfmt 預設一行 100 個字元，Prettier 是 80
沒有先轉設定就直接執行，幾乎每個檔案都會變。
:::

**第一次在舊專案執行格式化，要單獨一個 commit**，不要和功能混在一起。然後把這個 commit 的編號寫進 `.git-blame-ignore-revs`，`git blame` 才不會每一行都顯示是你改的：

```bash
git config blame.ignoreRevsFile .git-blame-ignore-revs    # GitHub 會自動讀這個檔案
```

## 五、什麼時候執行

| 時機 | 做什麼 | 目的 |
|---|---|---|
| 存檔時（編輯器） | 格式化、顯示 lint 錯誤 | 馬上看到，最有效 |
| commit 前 | 只檢查這次改的檔案 | 提早發現，不要等 CI |
| **CI** | 全部檢查一次 | **真正的把關** |

commit 前的檢查可以用 `git commit --no-verify` 跳過，也可能沒有安裝，所以 CI 一定要有：

```json
{
  "scripts": {
    "lint": "oxlint --type-aware --deny-warnings",
    "format": "oxfmt",
    "format:check": "oxfmt --check",
    "typecheck": "tsc -b"
  }
}
```

```yaml
- run: npm ci
- run: npm run format:check
- run: npm run lint
- run: npm run typecheck
```

`--deny-warnings` 很重要：預設只有警告時，結束代碼是 0，CI 會顯示成功。

### commit 前檢查：husky + lint-staged

```bash
npm install -D husky lint-staged
npx husky init
echo 'npx lint-staged' > .husky/pre-commit
```

```json
{
  "lint-staged": {
    "*.{ts,tsx,js}": ["oxlint --fix", "oxfmt"]
  }
}
```

有錯誤時 commit 會被擋下來，沒有錯誤就自動格式化再 commit。這裡只放**很快**的檢查，跑測試、型別檢查要十幾秒的話，大家就會開始用 `--no-verify`。

## 六、其他語言

| 語言 | Lint | 格式化 | CI 檢查 |
|---|---|---|---|
| Python | `ruff check` | `ruff format` | `ruff format --check`，見 [uv、ruff](/languages/python/project-uv) |
| C# | 編譯器的分析器 | `dotnet format` | `dotnet format --verify-no-changes` |
| Rust | `cargo clippy -- -D warnings` | `cargo fmt` | `cargo fmt --check` |

不同編輯器的縮排、換行符號，用 `.editorconfig` 統一，大部分編輯器和 `dotnet format` 都認得：

```ini
root = true

[*]
charset = utf-8
end_of_line = lf
insert_final_newline = true
indent_style = space
indent_size = 2

[*.{cs,py,rs}]
indent_size = 4
```

## 參考資料

- 本篇用 oxlint 1.99、oxfmt 0.84、ESLint 10.17、typescript-eslint 8.77、Prettier 3.10、Biome 2.6、TypeScript 7.1 在本機測試；時間在 2 核心的機器上測量，這些工具更新很快，數字和支援狀況以執行時為準
- [Vite](/tools/vite)
- [GitHub Actions：從推程式到自動部署](/devops/github-actions)
- [React hooks：useEffect](/frontend/react-hooks-useeffect)

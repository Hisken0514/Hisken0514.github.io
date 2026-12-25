---
title: JavaScript 模組：import、require 和那些看不懂的錯誤
date: 2026-12-25
order: 3
tags: [javascript, esm, commonjs, import, require, module, package-json, exports, circular-dependency, tree-shaking, node]
summary: 新專案一律用 import（ESM），在 package.json 把 type 設成 module。大部分的錯誤都來自「這個檔案被當成哪一種模組」判斷錯了。舊的 CommonJS 套件用預設匯入最保險；循環匯入會在執行時才爆，要把共用的部分抽出去。
decideTitle: 決策速查：看到這個錯誤該怎麼辦？
decide:
  - { q: "Cannot use import statement outside a module", a: "package.json 加 \"type\": \"module\"" }
  - { q: "require is not defined in ES module scope", a: "改用 import，或把檔名改成 .cjs" }
  - { q: "Named export 'x' not found（CommonJS）", a: "import pkg from '…'，再解構" }
  - { q: "ERR_MODULE_NOT_FOUND，檔案明明在", a: "ESM 的相對路徑要寫副檔名" }
  - { q: "Cannot access 'x' before initialization", a: "循環匯入，把共用的抽成第三個檔案" }
---

# JavaScript 模組：import、require 和那些看不懂的錯誤

下面的錯誤訊息都是用 Node 22.24 實際跑出來的。

## 一、兩套系統

| | ES Modules（ESM） | CommonJS（CJS） |
|---|---|---|
| 寫法 | `import` / `export` | `require()` / `module.exports` |
| 哪裡能用 | 瀏覽器、Node、打包工具 | 只有 Node（和打包工具） |
| 什麼時候載入 | 執行前先把所有 `import` 找齊 | 執行到那一行才載入 |
| 最外層可以 `await` | ✅ | ❌ |
| 現況 | 標準，新套件大多只提供這種 | 舊專案、舊套件 |

### Node 怎麼決定一個檔案是哪一種

| 檔案 | 當成 |
|---|---|
| `.mjs` | ESM |
| `.cjs` | CommonJS |
| `.js` | 看**最近的** `package.json`：`"type": "module"` 是 ESM，`"commonjs"` 是 CJS |
| `.js`，沒有寫 `type` | Node 22 會看內容猜：有 `import` / `export` 就當 ESM |

新專案第一件事：

```json
{ "type": "module" }
```

用 [Vite](/tools/vite)、Next.js 開發時，前端程式碼都由打包工具處理，下面的錯誤比較少遇到。會遇到的地方是設定檔、腳本、後端。

## 二、錯誤訊息對照表

| 訊息 | 原因 | 解法 |
|---|---|---|
| `Cannot use import statement outside a module` | 檔案被當成 CommonJS | `package.json` 加 `"type": "module"`，或改副檔名 `.mjs` |
| `require is not defined in ES module scope` | 檔案被當成 ESM，裡面用了 `require` | 改成 `import`，或把這個檔案改名 `.cjs` |
| `__dirname is not defined in ES module scope` | ESM 沒有這個變數 | `import.meta.dirname`、`import.meta.filename` |
| `ERR_MODULE_NOT_FOUND`，路徑結尾沒有副檔名 | ESM **不會幫你補** `.js` | `import './util.js'` |
| `ERR_UNSUPPORTED_DIR_IMPORT` | ESM 不會自動找 `index.js` | `import './lib/index.js'` |
| `ERR_IMPORT_ATTRIBUTE_MISSING` | 匯入 JSON 要說明類型 | `import data from './a.json' with { type: 'json' }` |
| `ERR_PACKAGE_PATH_NOT_EXPORTED` | 套件沒有開放那個內部路徑 | 用套件文件寫的路徑，不要直接匯入 `dist/…` |
| `Named export 'x' not found … is a CommonJS module` | 見下一節 | 改用預設匯入 |

設定檔（`eslint.config`、`tailwind.config` 等）在 `"type": "module"` 的專案裡出錯，把它改名成 `.cjs` 通常就好了。

## 三、兩套混用

### ESM 匯入 CommonJS 套件

```js
import { a } from 'old-package'
// SyntaxError: Named export 'a' not found. The requested module is a CommonJS module…
```

Node 要在**執行之前**就知道有哪些名稱，只能用看的去猜 `module.exports` 裡有什麼。連 `module.exports = { a: 1 }` 這種看起來很明顯的，也不一定認得。**預設匯入一定可以**：

```js
import pkg from 'old-package'
const { a } = pkg
```

### CommonJS 匯入 ESM 套件

很多套件新版只提供 ESM，舊專案一升級就壞。Node 22.12 以後 `require()` 可以直接載入 ESM 了：

```js
const m = require('./esm-only.mjs')
m.default                      // 預設匯出要自己加 .default
```

例外是那個模組的最外層有 `await`，會得到 `ERR_REQUIRE_ASYNC_MODULE`。這時用 `import()`，它在兩種模組裡都能用：

```js
const m = await import('./has-top-level-await.mjs')
```

## 四、行為上的差別

### import 一定會先執行

```js
console.log('1')
import './setup.js'            // 裡面印 2
console.log('3')
```

```
2
1
3
```

所有 `import` 會在這個檔案的第一行**之前**就執行完。想要「先設定環境變數、再載入套件」，把設定寫成一個檔案、放在第一個 `import`：

```js
import './env.js'              // 先執行
import { db } from './db.js'   // 這時環境變數已經設好了
```

### ESM 匯入的是「連結」，CJS 是「複製」

```js
// counter.js
export let count = 0
export const inc = () => { count++ }
```

```js
import { count, inc } from './counter.js'
inc(); inc()
console.log(count)      // ESM：2（看得到最新的值），但不能寫 count = 5
```

同樣的程式用 CommonJS 寫，`const { count, inc } = require(…)` 印出來是 `0`，因為解構的當下就複製了一份。

## 五、循環匯入

A 匯入 B，B 又匯入 A：

```
ESM：  ReferenceError: Cannot access 'A' before initialization
CJS：  不會報錯，拿到 undefined，後面才在奇怪的地方壞掉
```

常發生在「型別、常數、工具函式」混在同一個檔案時。處理順序：

1. **把共用的東西抽到第三個檔案**，A 和 B 都匯入它。這是根本的解法
2. 只是要用型別的話，寫 `import type { User } from './a'`，編譯後會整行消失，不會造成循環
3. 只在函式裡面才用到的，不會出事，因為執行到的時候兩邊都載入完了

專案大了用 `npx madge --circular src` 找出來。

## 六、不要讓使用者下載沒用到的

打包工具看得懂 `import`，會把沒用到的匯出刪掉（tree shaking）。`require` 可以寫在任何地方，工具很難判斷，所以前端套件優先選有 ESM 的。

**barrel 檔**（一個 `index.js` 把所有東西重新匯出）很方便，但有代價：

```js
// components/index.js
export * from './Button.js'
export * from './Chart.js'        // 裡面匯入了很大的圖表套件
```

```js
import { Button } from './components/index.js'     // Chart.js 也會被載入、執行
```

在 Node、測試、開發模式裡，只要一個按鈕也會把圖表套件整個載進來。專案變大、開發伺服器變慢時，改成直接匯入：

```js
import { Button } from './components/Button.js'
```

很大、又不是一開始就需要的，用動態載入：

```js
button.onclick = async () => {
  const { exportExcel } = await import('./export-excel.js')     // 點了才下載
  exportExcel(rows)
}
```

## 七、自己發佈套件時：exports

```json
{
  "name": "my-lib",
  "type": "module",
  "exports": {
    ".": { "types": "./dist/index.d.ts", "default": "./dist/index.js" },
    "./button": { "types": "./dist/button.d.ts", "default": "./dist/button.js" }
  }
}
```

- 沒列在 `exports` 裡的檔案，外面**匯入不到**。好處是內部檔案之後可以隨便搬
- `types` 要放在最前面，TypeScript 由上往下找，第一個符合的就用
- Node 22 以後 `require()` 也能載入 ESM，新套件只提供 ESM 就好，不用再維護兩種格式

## 八、直接在瀏覽器用

```html
<script type="importmap">
  { "imports": { "three": "/vendor/three.module.js" } }
</script>
<script type="module">
  import { Scene } from 'three'            // 沒有 importmap 的話，瀏覽器看不懂 'three'
  import { init } from './app.js'
</script>
```

- `type="module"` 會等 HTML 解析完才執行，不用再包 `DOMContentLoaded`
- 用 `file://` 直接打開 HTML 不能載入模組，要開一個本機伺服器（`npx vite`）
- 伺服器回的 `Content-Type` 一定要是 JavaScript，不然會被擋下來

## 參考資料

- 本篇的行為和訊息以 Node 22.24 實際執行的結果為準
- [npm 與 pnpm](/tools/npm-pnpm)
- [Vite](/tools/vite)（打包、拆檔案）
- [JavaScript 核心觀念](/languages/javascript/core-concepts)
- [TypeScript 實務應用](/languages/typescript/practical)（`module`、`moduleResolution`）

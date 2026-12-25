---
title: jq：在終端機查詢和修改 JSON
date: 2026-12-25
order: 9
tags: [jq, json, shell, bash, cli, docker inspect, csv, api, ci, ndjson]
summary: jq 用管線一段一段處理 JSON，會用 .key、.[]、select、map 就能應付大部分的情況。shell 變數一律用 --arg 傳進去，數字用 --argjson。預設值的 // 會把 false 也當成沒有值；輸出不能直接寫回同一個檔案。
decideTitle: 決策速查：這個要怎麼寫？
decide:
  - { q: "拿掉外面的引號", a: "jq -r" }
  - { q: "只要符合條件的", a: "select(.status == \"paid\")" }
  - { q: "轉成 CSV 給 Excel", a: "jq -r '… | [.a, .b] | @csv'" }
  - { q: "條件裡要用 shell 變數", a: "--arg（文字）、--argjson（數字）" }
  - { q: "在 CI 裡判斷對不對", a: "jq -e，false 時結束代碼是 1" }
---

# jq：在終端機查詢和修改 JSON

下面的例子都用這個檔案：

```json
{
  "total": 4,
  "items": [
    { "id": 1, "customer": "小美", "amount": 1200, "status": "paid", "tags": ["vip"], "address": { "city": "台北" } },
    { "id": 2, "customer": "阿明", "amount": 300, "status": "pending", "tags": [], "address": null },
    { "id": 3, "customer": "小美", "amount": 800, "status": "paid", "tags": ["vip", "gift"], "address": { "city": "台中" } },
    { "id": 4, "customer": "Bob, Jr.", "amount": 5000, "status": "cancelled", "tags": [], "address": { "city": "高雄" } }
  ]
}
```

## 一、最常用的幾招

程式碼放在**單引號**裡，用 `|` 把一步的結果交給下一步：

```bash
jq '.' orders.json                          # 排版
jq '.items[0].customer' orders.json         # "小美"
jq -r '.items[0].customer' orders.json      # 小美（-r 拿掉引號，給 shell 用）
jq '.items | length' orders.json            # 4
jq -r '.items[].customer' orders.json       # 每一筆的 customer，一行一個
jq '[.items[].amount] | add' orders.json    # 7300
```

`.items` 是整個陣列，`.items[]` 是把陣列**拆開，一個一個送出去**。要再收集成陣列，就用 `[ ]` 包起來。

### 篩選、挑欄位

```bash
jq -c '.items[] | select(.status == "paid") | {id, amount}' orders.json
# {"id":1,"amount":1200}
# {"id":3,"amount":800}
```

`-c` 是每筆印成一行，方便再交給 `grep`、`wc -l`。

### 排序、取前幾名、分組

```bash
jq -c '.items | sort_by(-.amount) | .[:2] | map(.id)' orders.json
# [4,1]

jq -c '.items | group_by(.customer)
       | map({customer: .[0].customer, count: length, sum: (map(.amount) | add)})' orders.json
# [{"customer":"Bob, Jr.","count":1,"sum":5000},{"customer":"小美","count":2,"sum":2000},{"customer":"阿明","count":1,"sum":300}]
```

`map(…)` 處理陣列裡的每一個，結果還是陣列。

### 轉成文字或 CSV

```bash
jq -r '.items[] | "\(.id): \(.customer) \(.amount) 元"' orders.json
# 1: 小美 1200 元

jq -r '.items[] | [.id, .customer, .amount] | @csv' orders.json
# 1,"小美",1200
# 4,"Bob, Jr.",5000        ← 有逗號的名字也處理好了
```

不要自己用逗號接字串，名字裡有逗號或引號就會錯位。`@tsv` 是用 Tab 分隔，可以直接貼進試算表。

## 二、把 shell 變數傳進去

```bash
name='小美'

jq --arg name "$name" '.items[] | select(.customer == $name) | .id' orders.json   # ✅
jq ".items[] | select(.customer == \"$name\") | .id" orders.json                  # ❌
```

第二種是把變數**拼進程式碼**，和 [SQL injection](/database/sql-injection) 是同一種錯。變數的內容如果是 `x" or true or "`，就會變成全部都選到。

::: warning --arg 傳進去的一定是文字
```bash
jq --arg id 3 '.items[] | select(.id == $id)' orders.json       # 什麼都沒有，也沒有錯誤
jq --argjson id 3 '.items[] | select(.id == $id)' orders.json   # ✅
```

`3` 和 `"3"` 不相等。數字、布林值、陣列要用 `--argjson`。
:::

要產生 JSON（例如給 `curl` 送出）時也用同樣的方法，引號會自動處理：

```bash
jq -n --arg title '有 "引號" 的標題' --argjson tags '["a","b"]' '{$title, $tags}'
# {"title":"有 \"引號\" 的標題","tags":["a","b"]}
```

`-n` 是不讀輸入，從零開始產生。

## 三、四個陷阱

### 1. `//` 會把 false 也換掉

```bash
echo '{"on": false}' | jq '.on // true'      # true ！
```

`//` 的意思是「左邊是 `null` **或 `false`** 就用右邊」。設定檔裡的布林值要這樣寫：

```bash
jq 'if has("on") then .on else true end'
```

一般的文字欄位用 `//` 沒有問題，例如 `.address.city // "沒填"`。

### 2. 不能寫回同一個檔案

```bash
jq '.version = "1.2.0"' package.json > package.json      # ❌ 檔案變成 0 bytes
```

shell 會先把檔案清空，`jq` 才開始讀。先寫到別的檔案：

```bash
jq --arg v "$VERSION" '.version = $v' package.json > tmp.json && mv tmp.json package.json
```

一定要用 `&&`，`jq` 失敗時才不會拿壞掉的檔案蓋過去。

### 3. 欄位名稱有 `-`

```bash
jq '.user-name'      # jq: error: name/0 is not defined
jq '."user-name"'    # ✅
```

它把前者當成「`.user` 減掉 `name`」。

### 4. 很大的整數

超過 2⁵³ 的 id，只是印出來沒有問題，一做運算就失去精確度：

```bash
echo '{"id": 12345678901234567890}' | jq '.id'       # 12345678901234567890
echo '{"id": 12345678901234567890}' | jq '.id + 0'   # 12345678901234567000
```

這是 jq 1.7 的結果，更舊的版本連只是印出來都會變。

## 四、錯誤訊息對照

| 訊息 | 原因 | 做法 |
|---|---|---|
| `Cannot index array with string "id"` | 對陣列用了 `.id` | 少了 `[]`：`.items[].id` |
| `Cannot iterate over null` | 欄位不存在 | 檢查名稱；可以沒有的話加 `?`：`.nothing[]?` |
| `parse error: Invalid numeric literal` | 輸入不是 JSON | 先看原始內容，常常是 HTML 的錯誤頁 |
| `… is not defined` | 名稱有 `-`，或文字忘了加引號 | `."user-name"`、`"文字"` |

最後一種在 shell 裡很常見：用雙引號包程式碼時，`"paid"` 的引號會被 shell 吃掉。**程式碼一律用單引號包**。Windows 的 `cmd` 不支援單引號，在 Git Bash 或 WSL 執行。

## 五、實際會用到的例子

```bash
# 容器在每個網路的 IP
docker inspect web | jq -r '.[0].NetworkSettings.Networks | to_entries[] | "\(.key) \(.value.IPAddress)"'

# 容器的環境變數
docker inspect web | jq -r '.[0].Config.Env[]'

# 正在執行的容器，自訂格式
docker ps --format json | jq -r '"\(.Names)\t\(.Image)\t\(.Status)"'

# package.json 裡的套件
jq -r '.dependencies | to_entries[] | "\(.key)@\(.value)"' package.json

# 刪掉、加上欄位
jq 'del(.private) | .scripts.build = "vite build"' package.json
```

`to_entries` 把物件變成 `{key, value}` 的陣列，欄位名稱不固定時就用它。

### 在 CI 裡判斷

```bash
curl -fsS https://example.com/health | jq -e '.status == "ok"' > /dev/null || exit 1
```

`-e` 讓結果是 `false` 或 `null` 時，結束代碼變成 1。沒有加的話，不管結果是什麼都算成功。

### 一行一個 JSON 的 log

每行各自是一個 JSON 時，`jq` 會一行一行處理。中間混進不是 JSON 的行，`jq` 就會停在那裡，用 `-R` 和 `fromjson?` 跳過：

```bash
jq -cR 'fromjson? | select(.level >= 50)' api.log     # 不是 JSON 的行直接跳過
jq -s 'map(.ms) | add / length' api.log               # -s：先全部讀成一個陣列，才能算平均
```

`-s` 會把整個檔案放進記憶體，幾 GB 的 log 不要用。更多例子見 [Log 管理](/devops/logging)。

## 參考資料

- 本篇的例子和錯誤訊息用 jq 1.7 實際執行
- [curl](/tools/curl)
- [Log 管理](/devops/logging)

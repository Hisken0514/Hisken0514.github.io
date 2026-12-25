---
title: Python 語法重點與常見陷阱
order: 1
date: 2026-12-25
tags: [python, 可變預設參數, dataclass, 推導式, 產生器, asyncio, gil, 執行緒, datetime, 型別提示]
summary: 最常踩到的是預設參數寫 []、用 [[0] * n] * m 建二維陣列、時間沒有帶時區。要同時做很多事時，等待網路用 asyncio，大量計算用多個程序或 numpy。
decideTitle: 決策速查：這時候用哪個？
decide:
  - { q: "預設參數是清單或字典", a: "寫 None，在函式裡再建立" }
  - { q: "裝一筆資料", a: "@dataclass(frozen=True, slots=True)" }
  - { q: "字典裡可能沒有這個 key", a: "d.get(key, 預設值)" }
  - { q: "檢查有沒有在裡面，要查很多次", a: "set，不要用 list" }
  - { q: "同時等很多個網路請求", a: "asyncio 或執行緒" }
  - { q: "大量計算", a: "numpy，或多個程序；執行緒沒有用" }
---

# Python 語法重點與常見陷阱

> 範例在 Python 3.13 執行過。專案和套件怎麼管，見 [Python 專案環境](/languages/python/project-uv)。

## 一、和 JavaScript 對照

| | JavaScript | Python |
|---|---|---|
| 沒有值 | `null`、`undefined` | `None` |
| 假值 | `[]`、`{}` 是**真值** | `[]`、`{}` 是**假值** |
| 比內容 | 要自己寫 | `==`（`[1] == [1]` 是 `True`） |
| 是不是同一個 | `===` | `is`（只用在 `x is None`） |
| 篩選加轉換 | `.filter().map()` | 推導式 |
| 整數除法 | `Math.trunc(7 / 2)` | `7 // 2`（往下取，`-7 // 2` 是 `-4`） |
| 很大的整數 | 超過 16 位不準 | 沒有上限 |
| 插值 | `` `${x}` `` | `f"{x}"` |

## 二、三個最有名的陷阱

### 預設參數只建立一次

```python
def add(x, items=[]):
    items.append(x)
    return items

add(1)    # [1]
add(2)    # [1, 2] ❌ 上一次的還在
```

`[]` 在**定義函式時**就建好了，之後每次呼叫都共用同一個。

```python
def add(x, items=None):
    items = [] if items is None else items    # ✅
```

### 二維陣列

```python
grid = [[0] * 2] * 3
grid[0][0] = 1
# [[1, 0], [1, 0], [1, 0]] ❌ 三列其實是同一個

grid = [[0] * 2 for _ in range(3)]            # ✅
```

### 一邊走訪、一邊刪除

```python
items = [1, 2, 2, 3]
for v in items:
    if v == 2:
        items.remove(v)
# [1, 2, 3] ❌ 少刪一個，因為後面的往前移了

items = [v for v in items if v != 2]          # ✅ 產生新的
```

複製也和 JavaScript 一樣分淺的和深的：`a[:]` 只複製第一層，全部都要用 `copy.deepcopy(a)`。

## 三、推導式

```python
totals = [o["total"] for o in orders if o["user"] == "amy"]   # 清單
by_id  = {o["id"]: o for o in orders}                         # 字典
users  = {o["user"] for o in orders}                          # 集合，自動去重複
amount = sum(o["total"] for o in orders)                      # 不用先建清單
biggest = max(orders, key=lambda o: o["total"])
```

超過一個 `for` 加一個 `if`，就改寫成一般的迴圈，比較好讀。

常用的還有 `collections`：

```python
from collections import Counter, defaultdict

Counter(o["user"] for o in orders).most_common(1)   # [('amy', 2)]

groups = defaultdict(list)
for o in orders:
    groups[o["user"]].append(o["total"])            # 不用先檢查 key 在不在
```

## 四、dataclass：裝資料用

```python
from dataclasses import dataclass, field, replace

@dataclass(frozen=True, slots=True)
class Order:
    id: int
    user: str
    tags: list[str] = field(default_factory=list)

o = Order(1, "amy")
o == Order(1, "amy")       # True，比內容
replace(o, user="bob")     # 複製一份，改一個欄位
```

- `frozen=True`：建立之後不能改
- `slots=True`：不小心打錯欄位名稱會報錯，也比較省記憶體

::: warning 型別提示不會檢查
`def double(n: int)` 傳字串進去照樣執行，`double("ab")` 得到 `"abab"`。它只給編輯器和檢查工具看。
外部來的資料（API、檔案）要真的驗證，用 `pydantic`。
:::

## 五、產生器：一次只拿一個

`yield` 讓函式變成「要的時候才算下一個」。讀很大的檔案時，不用整個載入記憶體：

```python
def read_rows(path):
    with open(path, encoding="utf-8") as f:
        for line in f:
            yield line.rstrip("\n").split(",")

for row in read_rows("big.csv"):
    ...
```

只能走一次。`list(gen)` 之後再 `list(gen)`，第二次是空的。

`with` 會在離開時自動關檔案，就算中途出錯也一樣。

::: tip 開檔案一律寫 encoding="utf-8"
沒寫的話看作業系統決定。中文 Windows 上可能是 `cp950`，在 Linux 寫的檔案拿去讀就會 `UnicodeDecodeError`。
:::

## 六、日期一定要帶時區

```python
import datetime as dt
from zoneinfo import ZoneInfo

dt.datetime.now()                        # ❌ 沒有時區，不知道是哪裡的時間
now = dt.datetime.now(dt.timezone.utc)   # ✅
now.astimezone(ZoneInfo("Asia/Taipei"))
```

沒有時區的和有時區的不能比較：`TypeError: can't compare offset-naive and offset-aware datetimes`。看到這個錯誤，去找是哪邊忘了帶，**不要把時區拿掉**來讓它通過。

## 七、同時做很多事

| 工作的類型 | 用什麼 | 為什麼 |
|---|---|---|
| 等網路、等資料庫 | `asyncio`、執行緒 | 等待的時候可以去做別的 |
| 大量計算 | 多個程序、numpy | 同一時間只有一個執行緒能跑 Python |

實測（2 個虛擬核心）：

| | 一個接一個 | 執行緒 | 多個程序 |
|---|---|---|---|
| 5 個各等 0.2 秒 | 1.00 秒 | **0.20 秒** | — |
| 2 份計算 | 2.15 秒 | 2.21 秒 | **1.63 秒** |

執行緒對計算幾乎沒有幫助，因為 **GIL**：一次只讓一個執行緒執行 Python 程式。
（3.14 起有正式支援的「free-threaded」版本可以拿掉 GIL，但要另外安裝，套件也要支援。）

```python
import asyncio

async def main():
    # 同時進行，其中一個失敗，其他的會自動取消
    async with asyncio.TaskGroup() as tg:
        a = tg.create_task(fetch("/users"))
        b = tg.create_task(fetch("/orders"))
    print(a.result(), b.result())

    async with asyncio.timeout(3):       # 最多等 3 秒
        await fetch("/slow")

asyncio.run(main())
```

::: danger async 函式裡不能用會卡住的函式
`time.sleep()`、`requests.get()`、一般的資料庫驅動都會**卡住整個程式**，5 個各 0.2 秒就變成 1 秒。
換成 `asyncio.sleep()`、`httpx` 這類支援 async 的，或用 `await asyncio.to_thread(func)` 丟到別的執行緒。
:::

忘記寫 `await` 時，函式根本不會執行，只會有一個警告：`coroutine 'fetch' was never awaited`。

### 計算交給 numpy

三百萬個數字的平方和：一般迴圈 95 ms，`(a * a).sum()` 是 11 ms。能用整個陣列運算的，就不要自己寫迴圈。

查找也是：兩萬筆裡面查 1000 次，`list` 要 112 ms，`set` 只要 0.05 ms。

## 八、其他小地方

- `round(2.5)` 是 `2`，不是 3。它是四捨六入五取偶。金額用 `decimal.Decimal`
- `json.dumps` 預設會把中文變成 `\u4f60`，加上 `ensure_ascii=False`
- 不要寫 `except:`，連 Ctrl+C 都會被接住。至少寫 `except Exception as e`，並且把 `e` 記下來
- 迴圈裡的 `lambda: i` 記的是變數，不是當時的值。寫成 `lambda i=i: i`

## 參考資料

- 以上結果在 Python 3.13 執行
- [JavaScript 核心觀念](/languages/javascript/core-concepts)：閉包、參照的觀念相同
- [事件迴圈與 async](/frontend/event-loop-async)

---
title: FastAPI：用型別寫 API，以及 def 和 async def 的陷阱
date: 2026-12-25
order: 3
tags: [python, fastapi, pydantic, api, async, threadpool, dependency-injection, pytest, uvicorn, uv]
summary: 參數寫上型別，FastAPI 就會自動檢查、轉型、產生文件。最容易出事的是在 async def 裡呼叫同步的函式，一個慢請求就讓整個伺服器停住；不確定的時候寫一般的 def 就好。
decideTitle: 決策速查：該怎麼寫？
decide:
  - { q: "裡面用的是一般的同步套件", a: "def（FastAPI 會放到執行緒池）" }
  - { q: "裡面全部都是 await", a: "async def" }
  - { q: "async def 裡一定要叫一個同步函式", a: "await run_in_threadpool(…)" }
  - { q: "不想把內部欄位回傳出去", a: "回傳型別寫另一個 model" }
  - { q: "登入檢查、資料庫連線", a: "Depends，測試時可以換掉" }
---

# FastAPI：用型別寫 API，以及 def 和 async def 的陷阱

很多 AI 模型只有 Python 套件，要包成 API 給前端用時，FastAPI 是最省事的選擇。環境用 [uv](/languages/python/project-uv) 管理：

```bash
uv init myapi && cd myapi
uv add "fastapi[standard]" pydantic-settings
uv run fastapi dev main.py          # 開發：改了自動重啟，只聽 127.0.0.1
uv run fastapi run main.py          # 正式：聽 0.0.0.0
```

打開 `http://127.0.0.1:8000/docs` 就有可以直接測試的 API 文件。

## 一、型別就是規格

```python
from typing import Annotated

from fastapi import FastAPI, HTTPException, Query
from pydantic import BaseModel, EmailStr, Field

app = FastAPI()


class OrderIn(BaseModel):
    title: str = Field(min_length=1, max_length=50)
    qty: int = Field(ge=1, le=100)
    email: EmailStr


class OrderOut(BaseModel):
    id: int
    title: str
    qty: int


@app.post("/orders", status_code=201)
def create_order(order: OrderIn) -> OrderOut:
    row = save(order)          # 裡面有 owner、internal_note 等欄位
    return row                 # 只會回傳 OrderOut 列出來的三個


@app.get("/orders/{order_id}")
def get_order(order_id: int) -> OrderOut:
    if order_id not in DB:
        raise HTTPException(404, "找不到訂單")
    return DB[order_id]


@app.get("/search")
def search(q: str, page: Annotated[int, Query(ge=1)] = 1):
    ...
```

| 參數寫法 | 從哪裡來 |
|---|---|
| 名稱出現在路徑裡（`order_id`） | 網址 |
| 型別是 `BaseModel` | 請求的內容（JSON） |
| 其他簡單型別（`q`、`page`） | 查詢字串 `?q=…&page=…` |

資料不對時，**函式根本不會執行**，直接回 `422`，而且一次列出所有錯誤：

```json
{ "detail": [
  { "loc": ["body", "title"], "msg": "String should have at least 1 character" },
  { "loc": ["body", "qty"], "msg": "Input should be a valid integer, unable to parse string as an integer" }
] }
```

::: warning 回傳型別不要省
`-> OrderOut` 不只是給人看的，FastAPI 會照它**過濾欄位**。沒寫的話，資料庫撈出來的整筆資料（內部備註、密碼雜湊）會全部送到前端。
:::

## 二、def 和 async def：選錯會拖垮整台

三種寫法，都是「等 0.5 秒」：

```python
@app.get("/bad")
async def bad():
    time.sleep(0.5)               # ❌ async def 裡用同步的等待
    return "ok"

@app.get("/good-def")
def good_def():
    time.sleep(0.5)               # ✅ 一般的 def，放在執行緒池裡跑
    return "ok"

@app.get("/good-async")
async def good_async():
    await asyncio.sleep(0.5)      # ✅ 真的非同步
    return "ok"
```

同時送 10 個請求，再順便打一支只回 `pong` 的 `/ping`：

| | 10 個全部完成 | 期間 `/ping` 等多久 |
|---|---|---|
| `/bad` | **5.06 秒** | **5,004 ms** |
| `/good-def` | 0.52 秒 | 2 ms |
| `/good-async` | 0.51 秒 | 2 ms |

`async def` 跑在唯一的[事件迴圈](/frontend/event-loop-async)上，裡面只要有一行是同步的等待，**所有人**都要一起等，包括健康檢查。

| 會卡住的 | 換成 |
|---|---|
| `requests.get(…)` | `httpx.AsyncClient` |
| `time.sleep(…)` | `asyncio.sleep(…)` |
| `psycopg2`、同步的 SQLAlchemy | 改寫成 `def`，或用非同步版本 |
| `model.predict(…)`、影像處理 | 改寫成 `def`，或見第六節 |

> 重點：**不確定就寫 `def`**。寫成 `def` 最多慢一點，寫錯 `async def` 會整台停住。

`async def` 裡一定要呼叫某個同步函式時：

```python
from fastapi.concurrency import run_in_threadpool

result = await run_in_threadpool(slow_library_call, x)
```

執行緒池預設同時 40 個。上面的 `/good-def` 一次送 100 個，花了 1.56 秒（分三批）。

## 三、Depends：共用的前置工作

登入檢查、資料庫連線這種每支 API 都要的東西，寫成一個函式：

```python
from fastapi import Depends, Header

def current_user(authorization: Annotated[str | None, Header()] = None) -> User:
    user = verify_token(authorization)
    if user is None:
        raise HTTPException(401, "請先登入")
    return user

CurrentUser = Annotated[User, Depends(current_user)]

@app.get("/me")
def me(user: CurrentUser):
    return user
```

用 `yield` 可以在請求結束後收尾：

```python
def get_db():
    conn = pool.getconn()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise                     # 一定要再丟出去
    finally:
        pool.putconn(conn)
```

```
正常：          開連線 → commit → 關連線
丟出 400 時：   開連線 → rollback → 關連線
```

## 四、設定：啟動時就檢查

```python
from functools import lru_cache

from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env")

    database_url: str                    # 沒有預設值 = 必填
    secret_key: SecretStr                # 印出來會變成 **********
    debug: bool = False
    allowed_origins: list[str] = []      # 用 JSON 寫：["https://app.example.com"]


@lru_cache
def get_settings() -> Settings:
    return Settings()
```

少設一個環境變數，啟動時就會列出所有缺的，不會等到有人用到那個功能才壞：

```
2 validation errors for Settings
database_url   Field required
secret_key     Field required
```

## 五、測試

```python
import pytest
from fastapi.testclient import TestClient
from main import app, current_user

@pytest.fixture
def client():
    app.dependency_overrides[current_user] = lambda: "test-user"   # 跳過真的登入
    with TestClient(app) as c:                                      # with 才會執行 lifespan
        yield c
    app.dependency_overrides.clear()

def test_create_order(client):
    res = client.post("/orders", json={"title": "筆電", "qty": 1, "email": "a@example.com"})
    assert res.status_code == 201
    assert "internal_note" not in res.json()      # 內部欄位不能外流
```

不用真的開伺服器，三個測試 0.24 秒跑完。

## 六、載入模型、處理很久的工作

模型只載入一次，放在 `lifespan`，不要每個請求都載入：

```python
from contextlib import asynccontextmanager

@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.model = load_model("best.onnx")     # 啟動時
    yield
    app.state.model.close()                       # 關閉時

app = FastAPI(lifespan=lifespan)
```

| 工作 | 做法 |
|---|---|
| 推論 1 秒以內 | 寫成 `def`，直接回傳 |
| 只是寄信、寫紀錄 | `BackgroundTasks`：先回應，再執行。程式重啟就會遺失 |
| 幾十秒以上、不能掉 | 放進[佇列](/database/job-queue)，先回工作編號 |

Python 的執行緒同一時間只有一條在算（GIL），**純 Python 的大量計算**放執行緒池沒有用，要用多個 worker 或獨立的程序。NumPy、ONNX Runtime 這類底層用 C 寫的不受影響。

## 七、部署

```dockerfile
CMD ["uv", "run", "--no-sync", "fastapi", "run", "main.py", "--port", "8000", "--workers", "2"]
```

- `--workers` 是開好幾個程序，**記憶體也是好幾倍**。載入了大模型的話通常只開 1 個
- 放在 nginx 後面，要產生正確的 `https` 網址，加上 `--forwarded-allow-ips` 指定 nginx 的 IP
- 掛在子路徑（`https://example.com/api/`）時加 `--root-path /api`，`/docs` 才會正常
- 正式環境不想公開文件：`FastAPI(docs_url=None, redoc_url=None, openapi_url=None)`
- 前端可以從 `/openapi.json` 產生 TypeScript 型別，見[從 OpenAPI 產生型別](/frontend/openapi-types)

完整的 Dockerfile 見 [Python 專案環境](/languages/python/project-uv)。

## 參考資料

- 本篇的程式與數字用 Python 3.13、FastAPI 0.168、Pydantic 2 實際執行
- [Python 語法重點與常見陷阱](/languages/python/basics)
- [Python 專案環境：uv、ruff、pytest](/languages/python/project-uv)
- [HTTP 方法與狀態碼](/frontend/http-methods-status)
- [CORS 完整說明](/frontend/cors)

---
title: Python 專案環境：uv、虛擬環境、ruff、pytest
order: 2
date: 2026-12-25
tags: [python, uv, venv, pip, pyproject, requirements, ruff, pytest, docker, lockfile]
summary: 每個專案都要有自己的虛擬環境，不然不同專案的套件版本會打架。用 uv 就不用自己管：uv add 加套件、uv run 執行，環境和 lockfile 都會自動處理好。
decideTitle: 決策速查：我要做什麼？
decide:
  - { q: "開新專案", a: "uv init 名稱" }
  - { q: "加套件", a: "uv add 名稱；開發用的加 --dev" }
  - { q: "執行程式", a: "uv run python main.py" }
  - { q: "別人的專案，只有 requirements.txt", a: "uv venv，再 uv pip install -r requirements.txt" }
  - { q: "用一次就好的工具", a: "uvx 名稱" }
  - { q: "只有一個檔案的腳本", a: "把套件寫在檔案開頭，uv run 檔案.py" }
---

# Python 專案環境：uv、虛擬環境、ruff、pytest

> 用 uv 0.14 執行過。語法見 [Python 語法重點與常見陷阱](/languages/python/basics)。

## 一、為什麼需要虛擬環境

`pip install` 預設裝到**整台電腦共用**的地方。A 專案要 numpy 1、B 專案要 numpy 2，就一定有一個會壞掉。Linux 還可能弄壞系統自己在用的 Python。

虛擬環境是專案裡的一個資料夾（`.venv`），套件都裝在裡面，互不影響。相當於 Node.js 的 `node_modules`。

| Node.js | Python（uv） |
|---|---|
| `package.json` | `pyproject.toml` |
| `package-lock.json` | `uv.lock` |
| `node_modules/` | `.venv/` |
| `npm install` | `uv sync` |
| `npm ci` | `uv sync --locked` |
| `npx` | `uvx` |
| `.nvmrc` | `.python-version` |

## 二、uv：一個工具管全部

以前要分別用 `pyenv`（管 Python 版本）、`venv`（虛擬環境）、`pip`（裝套件）、`pip-tools`（鎖版本）。uv 全部包辦，而且快很多。

```bash
uv init demo && cd demo
uv add httpx                 # 加套件，自動建 .venv、更新 lockfile
uv add --dev pytest ruff     # 只有開發時需要的
uv run python -c "import httpx; print(httpx.__version__)"
```

**不需要 `activate`**。`uv run` 會先確認環境和 lockfile 一致，再用那個環境執行。

```toml
# pyproject.toml
[project]
name = "demo"
version = "0.1.0"
requires-python = ">=3.13"
dependencies = ["httpx>=0.29.0"]

[dependency-groups]
dev = ["pytest>=9.2.0", "ruff>=0.17.8"]
```

| 檔案 | 進 Git |
|---|---|
| `pyproject.toml`、`uv.lock`、`.python-version` | ✅ |
| `.venv/`、`__pycache__/` | ❌ |

常用的還有：

```bash
uv tree                          # 為什麼會裝到這個套件
uv lock --upgrade-package httpx  # 只升級這一個
uv remove httpx
uv python install 3.14           # 安裝別的 Python 版本
```

### 編輯器找不到套件

VS Code 顯示 `Import "httpx" could not be resolved`，是因為它用的是系統的 Python。
按 `Ctrl+Shift+P` → **Python: Select Interpreter** → 選專案裡的 `.venv`。

## 三、只有一個檔案的腳本

不值得開一個專案時，把需要的套件寫在檔案開頭：

```python
# /// script
# requires-python = ">=3.12"
# dependencies = ["humanize"]
# ///
import humanize

print(humanize.naturalsize(123456789))   # 123.5 MB
```

```bash
uv run size.py      # 自動建暫時的環境、裝好套件、執行
```

傳給別人只要一個檔案，對方不用問要裝什麼。

## 四、別人的專案

| 看到什麼 | 怎麼做 |
|---|---|
| `uv.lock` | `uv sync` |
| 只有 `requirements.txt` | `uv venv`，再 `uv pip install -r requirements.txt` |
| 有 `pyproject.toml`，沒有 `uv.lock` | `uv sync`，會自動產生 |
| `environment.yml` | 是 conda 的專案，用 conda 或 mamba |

沒有 uv 的電腦，用內建的也可以：

```bash
python3 -m venv .venv
source .venv/bin/activate        # Windows：.venv\Scripts\activate
pip install -r requirements.txt
```

::: warning 舊專案裝不起來
很多 AI 相關的專案只支援特定的 Python 版本。新版 Python 剛出來時，套件還沒有做好的安裝檔，就會在你的電腦上從原始碼編譯，然後失敗。
先看說明文件要求哪一版，再用 `uv venv --python 3.11` 指定。
:::

## 五、ruff：檢查加排版

一個工具取代 flake8、isort、black：

```bash
uv run ruff check --fix .     # 找問題，能修的自動修
uv run ruff format .          # 排版
```

它真的能抓到 bug。例如這段程式：

```python
def f(x, items=[]):
    items.append(x)
    try:
        return json.loads(x)
    except:
        pass
```

```
B006 Do not use mutable data structures for parameter defaults
E722 Do not use bare `except`
S110 `try`-`except`-`pass` detected, consider logging the exception
```

## 六、pytest

檔名用 `test_` 開頭，函式也是，直接用 `assert`：

```python
# tests/test_cart.py
import pytest
from demo.cart import Line, total


@pytest.fixture
def lines():                              # 共用的測試資料
    return [Line("書", 300), Line("筆", 20, 3)]


@pytest.mark.parametrize(
    ("coupon", "expected"), [(0, 360), (60, 300), (999, 0)]
)
def test_coupon(lines, coupon, expected):     # 一個函式跑三種情況
    assert total(lines, coupon) == expected


def test_negative_coupon(lines):
    with pytest.raises(ValueError, match="負數"):
        total(lines, -1)
```

```bash
uv run pytest -q                 # 全部
uv run pytest -k coupon          # 名稱裡有 coupon 的
uv run pytest -x --lf            # 只跑上次失敗的，一失敗就停
```

失敗時會把兩邊的值印出來，不用自己加 `print`：

```
>       assert total(lines) == 361
E       AssertionError: assert 360 == 361
```

## 七、放進 Docker

```dockerfile
FROM python:3.13-slim
COPY --from=ghcr.io/astral-sh/uv:0.14 /uv /bin/uv
WORKDIR /app

# 先裝套件：程式改了，這層還是吃快取
COPY pyproject.toml uv.lock ./
RUN uv sync --locked --no-dev --no-install-project

COPY . .
RUN uv sync --locked --no-dev

ENV PATH="/app/.venv/bin:$PATH"
CMD ["python", "-m", "demo"]
```

- `--locked`：`uv.lock` 和 `pyproject.toml` 對不上就失敗，和 `npm ci` 一樣
- `.dockerignore` 要寫 `.venv`，不然會把本機的環境複製進去，作業系統不同就不能用
- 用 `slim`，不要用 `alpine`。很多套件（numpy、onnxruntime）在 alpine 要重新編譯，建置變慢又容易失敗

原理見 [Dockerfile 指令速查](/devops/dockerfile)。

## 參考資料

- 內建說明：`uv help`、`ruff rule B006`
- [Python 語法重點與常見陷阱](/languages/python/basics)
- [npm 與 pnpm](/tools/npm-pnpm)

---
title: 監控與告警：比使用者早知道網站掛了
date: 2026-12-25
order: 19
tags: [monitoring, prometheus, grafana, alert, healthcheck, metrics, uptime, promql, node-exporter, prom-client]
summary: 最低限度先做三件事：從外面定期打網站、排程做完要報到、硬碟快滿要通知。之後再用 Prometheus 記錄請求數、錯誤率、延遲。告警只設「收到之後真的要馬上處理」的，不然很快就沒人看。
decideTitle: 決策速查：先做哪一個？
decide:
  - { q: "什麼監控都還沒有", a: "從外面每分鐘打一次網站（Uptime Kuma）" }
  - { q: "備份、排程有沒有真的跑", a: "做完去報到，沒報到就通知" }
  - { q: "為什麼變慢、從什麼時候開始", a: "Prometheus + Grafana 看趨勢" }
  - { q: "健康檢查要不要連資料庫", a: "活著的檢查不要，能不能接流量的才要" }
  - { q: "告警太多沒人看", a: "刪掉收到也不用處理的" }
---

# 監控與告警：比使用者早知道網站掛了

## 一、三個層次

| 層次 | 回答的問題 | 工具 |
|---|---|---|
| **外部檢查** | 網站現在打得開嗎？憑證還有幾天？ | Uptime Kuma、雲端的 uptime 服務 |
| **指標**（metrics） | 多慢？多少人失敗？從什麼時候開始？ | Prometheus + Grafana |
| **[log](/devops/logging)** | 這一次為什麼失敗？ | Loki、`docker logs` |

順序不要顛倒：先有外部檢查，再談圖表。圖表再漂亮，半夜掛掉時沒有人通知你也沒用。

> 重點：監控程式**不能放在它監控的那台機器上**。機器整台掛掉的時候，它也跟著掛了，一聲不響。

## 二、最低限度的三件事

### 1. 從外面打進來

在**另一台機器**跑 Uptime Kuma，或用現成的雲端服務，設定：

- 每 60 秒打一次首頁和一支會查資料庫的 API
- 連續失敗 2～3 次才通知，避免網路瞬斷就叫
- 檢查憑證到期日，剩 14 天就通知（憑證效期[越來越短](/devops/ssl-tls)）

從外面打，DNS、憑證、防火牆、nginx、程式任何一層壞掉都抓得到。

### 2. 排程要報到

備份的 cron 壞了三個月，等到要還原時才發現，是很典型的事故。**失敗通知**抓不到「根本沒有執行」，要反過來做：成功就去報到，時間到了沒報到就通知。

```bash
0 3 * * * /opt/scripts/backup.sh && curl -fsS --retry 3 https://hc.example.com/ping/備份的代號
```

Healthchecks.io、Uptime Kuma 的 Push 監控都是這個用法。`&&` 很重要：備份失敗就不會去報到。

### 3. 硬碟

硬碟滿了，資料庫寫不進去、log 寫不進去、連登入都可能失敗。這是最常見、也最容易提早發現的一種。

## 三、健康檢查的端點

程式要提供兩個不同的端點，不要混在一起：

| | `/healthz`（活著嗎） | `/readyz`（能接流量嗎） |
|---|---|---|
| 檢查什麼 | 程式還能回應 | 資料庫、Redis 連得上嗎 |
| 失敗時要做的 | **重啟** | **暫時不要送流量過來**，不用重啟 |
| 誰在用 | 容器平台、systemd | 負載平衡、部署流程、外部監控 |

```js
app.get('/healthz', (req, res) => res.send('ok'))

app.get('/readyz', async (req, res) => {
  try {
    await db.query('SELECT 1')
    res.send('ok')
  } catch {
    res.status(503).send('db down')
  }
})
```

把資料庫檢查放進 `/healthz`，資料庫一斷線，**所有**程式會同時被判定為死掉、一起重啟，問題只會更嚴重。

::: warning Docker 的 healthcheck 不會重啟容器
實測：設了 `restart: always`，健康檢查開始失敗之後，狀態變成 `Up 18 seconds (unhealthy)`，**重啟次數還是 0**。
`restart` 只管「程式結束」，不管「不健康」。要自動處理，得由外部監控通知，或讓程式發現自己壞掉時主動結束。
:::

## 四、指標：該記哪些

每個服務先記這四個，就能回答大部分的問題：

| | 是什麼 | 例子 |
|---|---|---|
| 流量 | 每秒幾個請求 | 突然變 0 比突然變多更可怕 |
| 錯誤 | 失敗的比例 | 5xx 占多少 |
| 延遲 | 花多久 | 看 p95，不要只看平均 |
| 飽和 | 還剩多少 | CPU、記憶體、硬碟、連線數 |

### 在程式裡加上指標

```bash
npm install prom-client
```

```js
import client from 'prom-client'

client.collectDefaultMetrics()          // 記憶體、CPU、事件迴圈延遲、GC

const duration = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP 請求花的時間',
  labelNames: ['method', 'route', 'status'],
  buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
})

app.use((req, res, next) => {
  const end = duration.startTimer()
  res.on('finish', () => {
    end({ method: req.method, route: req.route?.path ?? 'unknown', status: res.statusCode })
  })
  next()
})

app.get('/metrics', async (req, res) => {
  res.set('Content-Type', client.register.contentType)
  res.send(await client.register.metrics())
})
```

::: danger 標籤的值不能是無限多種
`route` 要記 `/orders/:id`，**不是** `/orders/12345`。每一種標籤組合都是一條獨立的資料，把使用者 ID、訂單編號、完整網址放進標籤，Prometheus 的記憶體會被吃光。那些屬於 log。
:::

`/metrics` 不要對外公開，在 nginx 擋掉，或另外開一個只有內網連得到的 port。

### 收集：Prometheus

Prometheus 會定期來抓 `/metrics`。`node-exporter` 提供整台機器的 CPU、記憶體、硬碟：

```yaml
# prometheus.yml
global:
  scrape_interval: 15s
rule_files: [alerts.yml]
scrape_configs:
  - job_name: api
    static_configs: [{ targets: ['api:3000'] }]
  - job_name: node
    static_configs: [{ targets: ['node-exporter:9100'] }]
```

常用的查詢（PromQL）：

```promql
# 每秒幾個請求
sum(rate(http_request_duration_seconds_count[5m]))

# 錯誤率
sum(rate(http_request_duration_seconds_count{status=~"5.."}[5m]))
  / sum(rate(http_request_duration_seconds_count[5m]))

# p95：95% 的請求在多久以內完成
histogram_quantile(0.95, sum by (le) (rate(http_request_duration_seconds_bucket[5m])))
```

### 為什麼不能只看平均

測試的 API 有 90% 花 0.02 秒，10% 花 0.6 秒：

| | 結果 |
|---|---|
| 平均 | 0.080 秒，看起來很快 |
| 一半的人（p50） | 0.032 秒 |
| **p95** | **0.759 秒** |

平均值把那 10% 的人藏起來了。

另外 0.759 比實際的 0.6 高，因為 histogram 只知道「落在 0.5～1 秒這一格」，中間是用猜的。**`buckets` 要在你在意的數字附近切細一點**，例如目標是 0.5 秒內，就加上 0.4、0.6。

## 五、告警規則

```yaml
# alerts.yml
groups:
  - name: basic
    rules:
      - alert: ServiceDown
        expr: up == 0
        for: 1m
        annotations:
          summary: "{{ $labels.job }}（{{ $labels.instance }}）連不上"

      - alert: HighErrorRate
        expr: |
          sum by (job) (rate(http_request_duration_seconds_count{status=~"5.."}[5m]))
            / sum by (job) (rate(http_request_duration_seconds_count[5m])) > 0.05
        for: 5m
        annotations:
          summary: "{{ $labels.job }} 有 {{ $value | humanizePercentage }} 的請求失敗"

      - alert: DiskWillFill
        expr: |
          predict_linear(node_filesystem_avail_bytes{mountpoint="/"}[6h], 4 * 3600) < 0
            and node_filesystem_avail_bytes{mountpoint="/"}
              / node_filesystem_size_bytes{mountpoint="/"} < 0.2
        for: 10m
        annotations:
          summary: "{{ $labels.instance }} 的硬碟照這個速度，4 小時內會滿"
```

- `for: 5m` 表示要**持續** 5 分鐘才通知，瞬間的波動不會吵人
- 硬碟用「照這個速度什麼時候會滿」，比「超過 80%」有用：一個每天漲 0.1% 的硬碟停在 85% 完全不用理它

規則寫錯的話，等到出事才會發現它不會叫。`promtool` 可以先測：

```bash
promtool check rules alerts.yml
promtool test rules alerts_test.yml     # 用假資料確認該叫的時候會叫、不該叫的時候不會
```

### 什麼該設告警

每一條都問：**收到之後要立刻做什麼？** 答不出來就不要設。

| ✅ 該通知 | ❌ 放在圖表就好 |
|---|---|
| 使用者受到影響：打不開、錯誤率高、很慢 | CPU 90%（但回應時間正常） |
| 快要出事：硬碟會滿、憑證快到期 | 記憶體用量偏高 |
| 備份沒有報到 | 某個請求花了 3 秒 |

訊息裡寫清楚**是哪個服務、多嚴重、第一步看哪裡**，半夜被叫起來的人不用再想。

## 六、出事時的順序

1. 先看**影響範圍**：全部都壞，還是某個功能？
2. 看圖表上**從什麼時候開始**，對照那個時間有沒有部署、改設定
3. 有部署就**先退版**，恢復了再慢慢找原因
4. 沒有的話，照[容器除錯流程](/devops/container-debugging)和 [Linux 伺服器管理指令](/devops/linux-server)往下查

## 參考資料

- 本篇的規則用 `promtool` 測過，查詢用 Prometheus 2.45、prom-client 15 實際跑過；Uptime Kuma、Grafana 沒有在這次測試中安裝
- [Log 管理](/devops/logging)
- [容器起不來怎麼查](/devops/container-debugging)
- [Docker volume 的備份、還原與搬家](/devops/docker-volume-backup)

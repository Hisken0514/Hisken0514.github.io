---
title: Linux 伺服器管理指令
order: 10
date: 2026-12-15
tags: [linux, systemd, systemctl, journalctl, ssh, ufw, network, disk]
summary: 管伺服器最常用的是：systemctl 管服務、journalctl 看 log、df / du 看硬碟、ss / curl 看網路和 port、ssh 用金鑰登入、ufw 開關防火牆。出問題時照「服務有沒有在跑 → log 說什麼 → port 有沒有開 → 資源夠不夠」的順序查。
decideTitle: 決策速查：伺服器出了什麼事？
decide:
  - { q: "服務有沒有在跑", a: "systemctl status 服務" }
  - { q: "服務的 log", a: "journalctl -u 服務 -f" }
  - { q: "硬碟滿了", a: "df -h → du -sh /* | sort -h" }
  - { q: "哪個程式占用 port", a: "sudo ss -tlnp" }
  - { q: "記憶體、CPU 吃緊", a: "free -h / top" }
  - { q: "開防火牆 port", a: "sudo ufw allow 443/tcp" }
---

# Linux 伺服器管理指令

## 一、系統資訊

```bash
hostnamectl             # 主機名稱、作業系統版本、核心
cat /etc/os-release     # 作業系統版本
uname -a                # 核心版本、架構
uname -m                # 架構：x86_64 或 aarch64
uptime                  # 開機多久、平均負載
whoami                  # 目前使用者
date                    # 目前時間
timedatectl             # 時區、是否有自動校時
```

::: tip 時間不對會出大事
憑證驗證、JWT 過期判斷、log 對時都依賴系統時間。`timedatectl` 確認 `System clock synchronized: yes`。
:::

## 二、systemd：管理服務

nginx、docker、ssh 這些都是 systemd 管的服務。

```bash
systemctl status nginx          # 狀態（有沒有在跑、最近的 log）
sudo systemctl start nginx      # 啟動
sudo systemctl stop nginx       # 停止
sudo systemctl restart nginx    # 重啟
sudo systemctl reload nginx     # 重新載入設定（不中斷，服務要支援）
sudo systemctl enable nginx     # 開機自動啟動
sudo systemctl disable nginx    # 取消開機自動啟動
sudo systemctl enable --now nginx   # 設成開機啟動，並立刻啟動

systemctl list-units --type=service --state=running   # 所有執行中的服務
systemctl --failed                                    # 啟動失敗的服務
```

### status 輸出怎麼看

```
● nginx.service - A high performance web server
     Loaded: loaded (/lib/systemd/system/nginx.service; enabled; preset: enabled)
     Active: active (running) since Tue 2026-12-15 09:00:00 CST; 1h ago
   Main PID: 1234 (nginx)
```

| 狀態 | 意思 |
|---|---|
| `active (running)` | 正常執行中 |
| `inactive (dead)` | 沒在跑 |
| `failed` | 啟動失敗或異常結束，往下看 log |
| `enabled` / `disabled` | 開機會不會自動啟動 |

### 自己寫一個服務

`/etc/systemd/system/myapp.service`：

```ini
[Unit]
Description=My Node App
After=network.target

[Service]
User=deploy
WorkingDirectory=/opt/myapp
ExecStart=/usr/bin/node server.js
EnvironmentFile=/opt/myapp/.env
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload        # 新增或修改 .service 檔後一定要做
sudo systemctl enable --now myapp
systemctl status myapp
```

## 三、journalctl：看 log

```bash
journalctl -u nginx                 # 某個服務的 log
journalctl -u nginx -f              # 即時追蹤
journalctl -u nginx -n 100          # 最後 100 行
journalctl -u nginx --since "1 hour ago"
journalctl -u nginx --since "2026-12-15 09:00" --until "2026-12-15 10:00"
journalctl -p err -b                # 這次開機以來的錯誤
journalctl --disk-usage             # log 占多少空間
sudo journalctl --vacuum-time=14d   # 只保留 14 天
```

### 傳統的 log 檔

```bash
sudo tail -f /var/log/nginx/error.log
sudo tail -f /var/log/syslog        # 系統 log（Ubuntu）
sudo tail -f /var/log/auth.log      # 登入、sudo 紀錄
dmesg -T | tail                     # 核心訊息（硬體、OOM）
```

## 四、硬碟

```bash
df -h                               # 各分割區用了多少
df -h /                             # 根目錄
du -sh /var/log                     # 某個目錄多大
du -sh /* 2>/dev/null | sort -h     # 根目錄底下各資料夾的大小，排序
du -h --max-depth=1 /var | sort -h
lsblk                               # 硬碟和分割區
```

### 硬碟滿了，常見兇手

| 位置 | 清理方式 |
|---|---|
| `/var/log` | 舊 log：`sudo journalctl --vacuum-time=14d`、刪掉舊的 `.gz` |
| Docker | `docker system df` 看用量；`docker image prune -a` 清沒在用的映像 |
| `/tmp` | 暫存檔 |
| apt 快取 | `sudo apt clean` |
| 被刪掉但還開著的檔案 | `sudo lsof +L1`，重啟持有它的程式才會真的釋放 |

::: warning docker system prune 要小心
`docker system prune -a --volumes` 會刪掉停掉的容器、所有沒在用的映像和**匿名 volume**。
新版 Docker 不會用這個指令刪具名 volume，但 `docker volume prune -a` 和 `docker compose down -v` 會，資料庫資料就跟著消失。清理前先看 [Docker volume 的備份、還原與搬家](/devops/docker-volume-backup)。
:::

## 五、記憶體與 CPU

```bash
free -h                 # 記憶體用量
top                     # 即時監控（P 依 CPU 排序、M 依記憶體排序、q 離開）
htop                    # 比較好用的 top
nproc                   # CPU 核心數
vmstat 1                # 每秒更新一次系統狀態
```

### free -h 怎麼看

```
               total        used        free      shared  buff/cache   available
Mem:           7.7Gi       2.1Gi       1.2Gi       100Mi       4.4Gi       5.3Gi
Swap:          2.0Gi          0B       2.0Gi
```

**看 `available`，不是 `free`**。Linux 會把閒置記憶體拿去當快取（buff/cache），需要時會釋放出來，所以 `free` 很低是正常的。

### uptime 的負載

```
load average: 0.52, 0.48, 0.40      # 過去 1、5、15 分鐘
```

和 CPU 核心數比較：4 核心的機器，負載長期超過 4 代表忙不過來。

## 六、網路

```bash
ip a                            # 網路介面和 IP
ip route                        # 路由，default 那行是預設閘道
hostname -I                     # 只列出本機 IP

sudo ss -tlnp                   # 正在聽的 TCP port，以及是哪個程式
sudo ss -tlnp | grep :443       # 誰占用 443
sudo lsof -i :3000              # 誰占用 3000

ping -c 4 8.8.8.8               # 網路通不通（-c 次數）
curl -I https://example.com     # 只看回應標頭
curl -v https://example.com     # 顯示完整連線過程（TLS、標頭）
curl -s http://127.0.0.1:3000/health   # 測本機服務
nc -zv db.example.com 5432      # 測某個 port 能不能連
traceroute example.com          # 封包經過哪些路由
```

### ss -tlnp 怎麼看

```
State   Local Address:Port   Process
LISTEN  0.0.0.0:22           users:(("sshd",pid=800))
LISTEN  0.0.0.0:443          users:(("nginx",pid=1234))
LISTEN  127.0.0.1:18000      users:(("docker-proxy",pid=2345))
```

| Local Address | 意思 |
|---|---|
| `0.0.0.0:443` | 所有網路介面都能連（對外開放） |
| `127.0.0.1:18000` | 只有本機能連 |
| `[::]:443` | IPv6 的所有介面 |

選項：`t` TCP、`u` UDP、`l` 只看 LISTEN、`n` 顯示數字不解析名稱、`p` 顯示程式。

## 七、防火牆（ufw）

```bash
sudo ufw status verbose             # 目前規則
sudo ufw allow 22/tcp               # 開 SSH（啟用前一定要先開）
sudo ufw allow 'Nginx Full'         # 開 80、443
sudo ufw allow from 10.0.0.0/8 to any port 5432   # 只允許內網連資料庫
sudo ufw deny 3000                  # 擋掉某個 port
sudo ufw delete allow 3000          # 刪除規則
sudo ufw enable                     # 啟用
```

::: danger 啟用前先開 SSH
遠端連線時，沒先 `ufw allow 22/tcp` 就 `ufw enable`，會把自己鎖在外面。
:::

::: warning Docker 會繞過 ufw
Docker 直接修改 iptables，compose 寫 `ports: "8080:80"` 的話，**ufw 擋不住**。
要只給本機用，寫 `"127.0.0.1:8080:80"`。
:::

## 八、SSH

```bash
ssh deploy@203.0.113.10             # 登入
ssh -p 2222 deploy@203.0.113.10     # 指定 port
ssh -i ~/.ssh/server_key deploy@203.0.113.10   # 指定金鑰
```

### 用金鑰登入（比密碼安全）

```bash
# 在自己電腦產生金鑰
ssh-keygen -t ed25519 -C "my-laptop"

# 把公鑰放到伺服器
ssh-copy-id deploy@203.0.113.10

# 之後就不用打密碼
ssh deploy@203.0.113.10
```

- 私鑰（`id_ed25519`）**留在自己電腦，不給任何人**
- 公鑰（`id_ed25519.pub`）放在伺服器的 `~/.ssh/authorized_keys`
- 權限：`~/.ssh` 是 `700`，`authorized_keys` 和私鑰是 `600`，不然 SSH 會拒絕使用

### ~/.ssh/config：取短名稱

```
Host prod
    HostName 203.0.113.10
    User deploy
    Port 22
    IdentityFile ~/.ssh/server_key
```

```bash
ssh prod                            # 等於上面那一長串
```

### 傳檔案

```bash
scp app.tar.gz prod:/tmp/           # 上傳
scp prod:/var/log/app.log ./        # 下載
scp -r dist/ prod:/var/www/app/     # 整個目錄

rsync -avz --delete dist/ prod:/var/www/app/   # 同步（只傳有變動的，大量檔案比 scp 快）
```

### 加強 SSH 安全

`/etc/ssh/sshd_config`：

```
PermitRootLogin no              # 不允許 root 直接登入
PasswordAuthentication no       # 只允許金鑰登入（確認金鑰可以登入後再關）
```

```bash
sudo sshd -t && sudo systemctl reload ssh    # 檢查設定再套用
```

跳板、通道、給 CI 用的金鑰怎麼限制權限、連不上怎麼查，見 [SSH 進階](/devops/ssh)。

::: warning 改 SSH 設定時保留一個連線
修改 `sshd_config` 後，**先開另一個視窗測試能不能登入**，確定沒問題再關掉原本的連線。
:::

## 九、使用者與群組

```bash
sudo adduser deploy                 # 新增使用者（互動式）
sudo usermod -aG sudo deploy        # 加進 sudo 群組（-a 是附加，不加會把其他群組洗掉）
sudo usermod -aG docker deploy      # 不用 sudo 就能跑 docker（重新登入後生效）
groups deploy                       # 看在哪些群組
id deploy                           # UID、GID、群組
sudo passwd deploy                  # 改密碼
su - deploy                         # 切換成 deploy
sudo deluser deploy                 # 刪除使用者
```

## 十、排程（cron）

```bash
crontab -e                          # 編輯自己的排程
crontab -l                          # 列出排程
```

```
# 分 時 日 月 星期  指令
0  3  *  *  *     /opt/scripts/backup.sh >> /var/log/backup.log 2>&1
*/5 * *  *  *     curl -fsS http://127.0.0.1:3000/health > /dev/null
0  0  *  *  0     docker image prune -f
```

| 欄位 | 範圍 | 範例 |
|---|---|---|
| 分 | 0–59 | `*/5` 每 5 分鐘 |
| 時 | 0–23 | `3` 凌晨 3 點 |
| 日 | 1–31 | `1` 每月 1 號 |
| 月 | 1–12 | `*` 每個月 |
| 星期 | 0–7（0 和 7 都是週日） | `1-5` 週一到週五 |

不確定怎麼寫可以用 [crontab.guru](https://crontab.guru/) 檢查。

::: tip cron 裡的指令要寫完整路徑
cron 執行時的 `PATH` 很短，找不到指令時改寫完整路徑（`which docker` 查詢），並把輸出導到 log 檔方便除錯。
:::

## 十一、伺服器出問題時的檢查順序

```mermaid
%%{init: {"htmlLabels": false, "flowchart": {"wrappingWidth": 400}}}%%
flowchart TD
  A[網站掛了] --> B{systemctl status / docker compose ps<br/>服務有在跑嗎？}
  B -- 沒有 --> C[journalctl -u 服務 / docker compose logs<br/>看錯誤原因]
  B -- 有 --> D{ss -tlnp<br/>port 有在聽嗎？}
  D -- 沒有 --> E[設定的 port 不對、綁錯位址]
  D -- 有 --> F{curl 127.0.0.1:port<br/>本機連得到嗎？}
  F -- 不行 --> C
  F -- 可以 --> G{df -h / free -h<br/>資源夠嗎？}
  G -- 不夠 --> H[清硬碟、加記憶體]
  G -- 夠 --> I[檢查防火牆、nginx、DNS、憑證]
```

## 參考資料

- [systemd：systemctl 手冊](https://www.freedesktop.org/software/systemd/man/latest/systemctl.html)
- [Ubuntu Server：Firewall（ufw）](https://documentation.ubuntu.com/server/how-to/security/firewalls/)
- [crontab.guru](https://crontab.guru/)
- [Linux 基本指令](/devops/linux-basics)
- [nginx 安裝與反向代理基礎](/devops/nginx-basics)
- [Log 管理](/devops/logging)
- [監控與告警](/devops/monitoring)（排程有沒有真的跑、硬碟快滿要通知）
- [curl 速查](/tools/curl)

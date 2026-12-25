---
title: SSH 進階：跳板、通道、部署金鑰，連不上怎麼查
date: 2026-12-25
order: 20
tags: [ssh, proxyjump, port-forwarding, tunnel, authorized-keys, known-hosts, ssh-agent, deploy-key, ubuntu, sshd]
summary: 把連線設定都寫進 ~/.ssh/config，之後只要打短名稱。連不到的資料庫用 -L 開通道，不要把 port 打開；給 CI 用的金鑰在伺服器上限制只能跑一支腳本。連不上時先用 ssh -v 看卡在哪一步。
decideTitle: 決策速查：我想做什麼？
decide:
  - { q: "經過跳板連到內網的機器", a: "config 裡寫 ProxyJump" }
  - { q: "用自己電腦的工具連伺服器上的資料庫", a: "ssh -L 5433:127.0.0.1:5432" }
  - { q: "CI 部署用的金鑰", a: "authorized_keys 加 restrict,command=…" }
  - { q: "Permission denied (publickey)", a: "ssh -v 看送了哪把金鑰，再查伺服器端權限" }
  - { q: "HOST IDENTIFICATION HAS CHANGED", a: "先確認是不是重灌，再 ssh-keygen -R" }
---

# SSH 進階：跳板、通道、部署金鑰，連不上怎麼查

產生金鑰、`ssh-copy-id`、`scp`、關掉密碼登入這些基本操作，見 [Linux 伺服器管理指令](/devops/linux-server)。

## 一、設定都寫進 ~/.ssh/config

```
Host jump
    HostName jump.example.com
    User deploy

Host app-1
    HostName 10.0.0.21
    User deploy
    ProxyJump jump

Host *
    IdentityFile ~/.ssh/id_ed25519
    IdentitiesOnly yes
    ServerAliveInterval 30
    ControlMaster auto
    ControlPath ~/.ssh/cm-%C
    ControlPersist 60s
```

| 設定 | 作用 |
|---|---|
| `ProxyJump` | 先連跳板，再從跳板連過去。私鑰**不用放到跳板上** |
| `IdentitiesOnly yes` | 只試指定的那把金鑰（原因見第五節） |
| `ServerAliveInterval 30` | 每 30 秒送一次訊號，避免閒置被防火牆切斷 |
| `ControlMaster` 那三行 | 重複使用同一條連線 |

最後那個很有感。連續執行三次 `ssh app-1 true`（經過跳板）：

```
第 1 次 332 ms
第 2 次   8 ms
第 3 次   8 ms
```

`scp`、`rsync`、`git` 都會一起變快。要關掉就 `ssh -O exit app-1`。

設定會不會生效，用 `ssh -G app-1` 印出最後的結果。**先寫的優先**，所以 `Host *` 要放在最後面。

## 二、通道：不開 port 就能連進去

資料庫、管理後台只聽 `127.0.0.1` 是對的，不要為了方便把 port 打開。用 SSH 開一條通道：

```bash
# 自己電腦的 5433 → app-1 上的 127.0.0.1:5432
ssh -N -L 5433:127.0.0.1:5432 app-1
```

然後用自己電腦上的工具連 `localhost:5433`，就等於在伺服器上連資料庫。

| 選項 | 方向 | 用途 |
|---|---|---|
| `-L 本機port:目標:port` | 我 → 伺服器那邊 | 連伺服器上的資料庫、內網的後台 |
| `-R 遠端port:目標:port` | 伺服器 → 我這邊 | 讓伺服器連到我電腦上正在開發的網站 |
| `-D 1080` | 當成 SOCKS 代理 | 瀏覽器透過伺服器上網，看內網的網站 |

- `-N` 是「不要開 shell，只開通道」，`-f` 是放到背景執行
- `-L` 的**目標是從伺服器的角度看的**：`127.0.0.1` 指的是伺服器自己，也可以寫 `10.0.0.50:3306` 連到內網另一台
- 常用的通道可以寫進 config：`LocalForward 5433 127.0.0.1:5432`
- 放在腳本裡時加 `-o ExitOnForwardFailure=yes`，不然 port 被占用時它只會印一行警告，還是照樣連線

`-R` 開的 port 預設只有伺服器自己連得到，要讓別人連，得在 `sshd_config` 開 `GatewayPorts`。只是要讓外面看開發中的網站，用 Cloudflare Tunnel 這類服務比較省事。

## 三、部署用的金鑰：限制它只能做一件事

CI 的私鑰要是外流，對方就能登入你的伺服器。在伺服器的 `~/.ssh/authorized_keys` 裡，每把公鑰前面都可以加限制：

```
restrict,command="/usr/local/bin/deploy.sh" ssh-ed25519 AAAA…（公鑰） ci-deploy
```

```bash
#!/bin/sh
# /usr/local/bin/deploy.sh：呼叫端想執行的指令放在 SSH_ORIGINAL_COMMAND
version="$SSH_ORIGINAL_COMMAND"
case "$version" in
  '' | *[!v0-9.]*) echo "版本格式不對" >&2; exit 1 ;;   # 只准出現 v、數字、小數點
esac
cd /opt/myapp && TAG="$version" docker compose up -d
```

不管對方下什麼指令，執行的都是這支腳本：

```
$ ssh ci@server v1.2.3              → 部署 v1.2.3
$ ssh ci@server 'cat /etc/passwd'   → 版本格式不對（指令沒有執行，只是一段文字）
$ ssh -L … ci@server                → administratively prohibited（通道也不能開）
```

`restrict` 一次關掉通道、代理、終端機，以後新增的功能也會自動關掉。CI 那邊的寫法見 [GitHub Actions](/devops/github-actions)。

::: warning 不要一把金鑰走天下
每個人、每台電腦、每個 CI 各用一把，公鑰最後的註解（`-C "alice-laptop"`）寫清楚是誰的。有人離職或筆電遺失時，刪掉那一行就好，不用全部重來。
:::

## 四、known_hosts：確認對方是真的

第一次連線問的 `Are you sure you want to continue connecting`，是在確認「這台真的是我要連的伺服器嗎」。答 `yes` 之後就記在 `~/.ssh/known_hosts`，以後不一樣就會擋下來：

```
WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!
Offending ED25519 key in /home/me/.ssh/known_hosts:1
```

| 可能的原因 | 該怎麼做 |
|---|---|
| 伺服器重灌、換了機器、IP 給了別台 | 確認後 `ssh-keygen -R 主機名稱`，再重連 |
| 沒有人動過伺服器 | **停下來**，可能真的有人在中間攔截 |

在伺服器上執行 `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` 可以看到正確的指紋，拿來比對。

CI 裡很多人直接設 `StrictHostKeyChecking=no`，等於完全不檢查。正確做法是把 `ssh-keyscan 主機` 的結果存起來，比對過指紋後放進 CI 的 secrets。

## 五、連不上怎麼查

先看是**哪一種**錯誤：

| 訊息 | 代表 | 往哪裡查 |
|---|---|---|
| `Connection timed out` | 封包沒有到 | 防火牆、雲端的安全群組、IP 錯 |
| `Connection refused` | 到了，但沒有人在聽 | sshd 沒啟動、port 錯 |
| `Permission denied (publickey)` | 連上了，金鑰不被接受 | 見下面 |
| `Too many authentication failures` | 試太多把金鑰被踢掉 | 加 `IdentitiesOnly yes` |
| `UNPROTECTED PRIVATE KEY FILE` | 私鑰權限太鬆，**被忽略** | `chmod 600 私鑰` |

### Permission denied (publickey)

用 `ssh -v` 看送了哪一把：

```
debug1: Offering public key: /home/me/.ssh/id_ed25519 ED25519 SHA256:RAR0id…
debug1: Server accepts key: …          ← 有這行代表金鑰是對的
Authenticated to 203.0.113.10 …
```

有 `Offering`、沒有 `accepts`，就是伺服器那邊的問題：

1. 使用者名稱對嗎？公鑰要放在**那個使用者**的家目錄
2. `authorized_keys` 裡的公鑰是不是完整的一行，有沒有被換行切斷
3. **權限**：家目錄、`~/.ssh`、`authorized_keys` 只要有一個別人可以寫，就會整個被忽略。家目錄是 `777` 時，使用者端只看到 `Permission denied`，伺服器的 log 才有真正的原因：

```
Authentication refused: bad ownership or modes for directory /home/deploy
```

```bash
sudo journalctl -u ssh -n 30               # 在伺服器上看（從主控台登入）
chmod 755 ~ && chmod 700 ~/.ssh && chmod 600 ~/.ssh/authorized_keys
```

### Too many authentication failures

`ssh-agent` 裡有很多把金鑰時，SSH 會一把一把試，試到第 6 次伺服器就斷線，**還沒輪到正確的那把**。就算用 `-i` 指定了也一樣。加上 `IdentitiesOnly yes` 才會只試指定的那把。

## 六、Ubuntu 改 SSH port 沒有生效

Ubuntu 24.04 的 SSH 由 systemd 的 `ssh.socket` 負責聽 port，不是 sshd 自己。改了 `sshd_config` 的 `Port`，只重啟 `ssh` 服務**不會換 port**，要讓 systemd 重新產生設定：

```bash
sudo sshd -t                          # 檢查語法
sudo systemctl daemon-reload          # 依 sshd_config 重新產生 socket 設定
sudo systemctl restart ssh.socket
sudo ss -tlnp | grep ssh              # 確認真的在聽新的 port
```

防火牆先開好新的 port，**留著原本的連線不要關**，另外開一個視窗確認連得進去再收工。

換 port 只能減少 log 裡的雜訊，擋不住真的要找你的人。真正有用的是關掉密碼登入、關掉 root 登入，管理用的機器再用 VPN 或防火牆限制來源 IP。

## 參考資料

- 本篇的訊息和時間，是在同一台機器開兩個 sshd（OpenSSH 9.6，Ubuntu 24.04）實際測試的結果
- [Linux 伺服器管理指令](/devops/linux-server)
- [GitHub Actions](/devops/github-actions)（用 SSH 部署）
- [Docker 網路](/devops/docker-networking)（為什麼只聽 127.0.0.1）

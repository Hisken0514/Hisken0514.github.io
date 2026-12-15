---
title: Linux 基本指令
order: 9
date: 2026-12-15
tags: [linux, bash, shell, command, permission, chmod, grep, ubuntu]
summary: Linux 的一切都是檔案，指令大多是「指令 選項 對象」的格式。先會移動、看檔案、改權限、找東西、看程序，再學會用管線 | 把小指令串起來，就能處理大部分的日常工作。
decideTitle: 決策速查：我想做什麼？
decide:
  - { q: "我在哪、這裡有什麼", a: "pwd / ls -la" }
  - { q: "看檔案內容", a: "cat / less / tail -f" }
  - { q: "找檔案", a: "find 路徑 -name '*.log'" }
  - { q: "在檔案裡找字", a: "grep -rn '關鍵字' 路徑" }
  - { q: "權限不夠", a: "sudo / chmod / chown" }
  - { q: "程式卡住", a: "ps aux | grep 名稱 → kill PID" }
---

# Linux 基本指令

## 一、先認識幾件事

### 指令的格式

```bash
指令   選項        對象
ls     -la         /var/log
grep   -rn         "error" ./logs
```

- 選項可以合併：`ls -l -a` = `ls -la`
- 長選項用兩個減號：`ls --all`
- 不知道怎麼用：`指令 --help` 或 `man 指令`（按 `q` 離開）

### 目錄結構

| 路徑 | 放什麼 |
|---|---|
| `/` | 根目錄，所有東西的起點 |
| `/home/使用者` | 使用者的家目錄，也寫成 `~` |
| `/root` | root 的家目錄 |
| `/etc` | 設定檔（nginx、ssh、系統設定） |
| `/var/log` | log 檔 |
| `/var/www` | 網站檔案（慣例） |
| `/usr/bin`、`/usr/local/bin` | 程式 |
| `/tmp` | 暫存檔，重開機可能被清掉 |
| `/opt` | 第三方軟體 |
| `/dev`、`/proc` | 裝置、系統資訊（虛擬檔案） |

### 路徑寫法

| 寫法 | 意思 |
|---|---|
| `/var/log` | 絕對路徑，從根目錄開始 |
| `logs/app.log` | 相對路徑，從目前位置開始 |
| `.` | 目前目錄 |
| `..` | 上一層 |
| `~` | 家目錄 |
| `-` | 上一個去過的目錄（`cd -`） |

### 好用的快捷鍵

| 按鍵 | 作用 |
|---|---|
| `Tab` | 自動補全檔名和指令（按兩下列出所有可能） |
| `↑` / `↓` | 上一個 / 下一個指令 |
| `Ctrl + R` | 搜尋之前打過的指令 |
| `Ctrl + C` | 中斷目前的程式 |
| `Ctrl + L` | 清畫面（等於 `clear`） |
| `Ctrl + A` / `Ctrl + E` | 游標跳到行首 / 行尾 |
| `Ctrl + D` | 離開 shell（登出） |

## 二、目錄與檔案

### 移動、查看

```bash
pwd                     # 我現在在哪
ls                      # 列出檔案
ls -l                   # 詳細資訊（權限、擁有者、大小、時間）
ls -la                  # 包含隱藏檔（. 開頭的檔案）
ls -lh                  # 大小用 K、M、G 顯示
ls -lt                  # 依修改時間排序（新的在前）
cd /var/log             # 切換目錄
cd ~                    # 回家目錄（只打 cd 也可以）
cd ..                   # 上一層
cd -                    # 回到上一個目錄
tree -L 2               # 樹狀顯示兩層（需要安裝 tree）
```

### 建立、複製、移動、刪除

```bash
mkdir logs              # 建立目錄
mkdir -p a/b/c          # 連中間的目錄一起建
touch app.log           # 建立空檔案（或更新修改時間）

cp a.txt b.txt          # 複製檔案
cp -r src/ backup/      # 複製整個目錄（-r 遞迴）
cp -a src/ backup/      # 複製並保留權限、時間

mv a.txt b.txt          # 改名
mv a.txt /tmp/          # 移動

rm a.txt                # 刪除檔案
rm -r logs/             # 刪除目錄
rm -rf logs/            # 強制刪除，不詢問
rmdir empty-dir         # 刪除空目錄

ln -s /etc/nginx/sites-available/app /etc/nginx/sites-enabled/app   # 建立捷徑（symlink）
```

::: danger rm -rf 沒有資源回收筒
刪了就沒了。特別小心：
- `rm -rf /`、`rm -rf ~`：整個系統或家目錄
- `rm -rf $DIR/`：變數是空的就會變成 `rm -rf /`
- 路徑有空格沒加引號

刪之前先用 `ls` 確認一次要刪的東西。
:::

### 看檔案內容

```bash
cat app.log             # 整個印出來（適合短檔案）
less app.log            # 分頁看（空白鍵下一頁、/ 搜尋、q 離開）
head -n 20 app.log      # 前 20 行
tail -n 50 app.log      # 最後 50 行
tail -f app.log         # 即時追蹤新增的內容（看 log 最常用，Ctrl+C 離開）
wc -l app.log           # 算行數
```

### 編輯檔案

```bash
nano config.yml         # 簡單好上手
vim config.yml          # 功能強大，要學一下
```

| nano | 作用 |
|---|---|
| `Ctrl + O` → `Enter` | 存檔 |
| `Ctrl + X` | 離開 |
| `Ctrl + W` | 搜尋 |
| `Ctrl + K` / `Ctrl + U` | 剪下整行 / 貼上 |

| vim | 作用 |
|---|---|
| `i` | 進入編輯模式 |
| `Esc` | 回到一般模式 |
| `:w` | 存檔 |
| `:q` | 離開；`:q!` 不存檔強制離開；`:wq` 存檔離開 |
| `/關鍵字` | 搜尋，`n` 下一個 |
| `dd` / `p` | 刪除整行 / 貼上 |
| `u` | 復原 |

## 三、權限

### 看懂 ls -l

```
-rw-r--r--  1  deploy  www-data  2048  Dec 15 10:00  app.log
│└┬┘└┬┘└┬┘     └──┬─┘  └──┬───┘
│ │  │  │        擁有者   群組
│ │  │  └ 其他人（others）
│ │  └ 群組（group）
│ └ 擁有者（user）
└ 類型：- 檔案、d 目錄、l 捷徑
```

| 字母 | 數字 | 對檔案 | 對目錄 |
|---|---|---|---|
| `r` | 4 | 讀取內容 | 列出裡面的檔案 |
| `w` | 2 | 修改內容 | 新增、刪除裡面的檔案 |
| `x` | 1 | 執行 | **進入**目錄 |

數字加起來：`rwx` = 7、`rw-` = 6、`r-x` = 5、`r--` = 4。

### chmod：改權限

```bash
chmod 644 app.log       # rw-r--r--  一般檔案
chmod 755 deploy.sh     # rwxr-xr-x  程式、目錄
chmod 600 site.key      # rw-------  私鑰、密碼檔（只有自己能讀）
chmod +x deploy.sh      # 加上執行權限
chmod u+w,g-w file      # 擁有者加寫入、群組拿掉寫入
chmod -R 755 public/    # 整個目錄遞迴套用
```

| 常用權限 | 用途 |
|---|---|
| `644` | 一般檔案 |
| `755` | 目錄、可執行檔 |
| `600` | 私鑰、`.env`、SSH 金鑰 |
| `700` | `~/.ssh` 目錄 |
| `777` | ⚠️ **所有人都能改**，幾乎不該用 |

### chown：改擁有者

```bash
sudo chown deploy app.log              # 改擁有者
sudo chown deploy:www-data app.log     # 同時改擁有者和群組
sudo chown -R www-data:www-data /var/www/app   # 整個目錄
```

### sudo：用管理員權限執行

```bash
sudo apt update          # 這一行用 root 執行
sudo -i                  # 切換成 root（小心使用）
sudo !!                  # 用 sudo 重跑上一個指令（剛剛忘了加 sudo）
```

::: tip 遇到 Permission denied
1. `ls -l` 看檔案的擁有者和權限
2. `whoami` 看自己是誰，`groups` 看自己在哪些群組
3. 需要的話用 `sudo`，或用 `chown` / `chmod` 調整
4. **不要用 `chmod 777` 解決問題**
:::

## 四、找東西

### find：找檔案

```bash
find . -name "*.log"                    # 目前目錄底下所有 .log
find /var/log -name "*.gz" -mtime +30   # 30 天前修改的 .gz
find . -type d -name node_modules       # 找目錄
find . -size +100M                      # 大於 100MB 的檔案
find . -name "*.tmp" -delete            # 找到就刪（先不加 -delete 確認一次）
```

### grep：在檔案裡找文字

```bash
grep "error" app.log                    # 有 error 的行
grep -i "error" app.log                 # 不分大小寫
grep -n "error" app.log                 # 顯示行號
grep -rn "API_URL" ./src                # 整個目錄遞迴找
grep -v "DEBUG" app.log                 # 排除包含 DEBUG 的行
grep -c "error" app.log                 # 算有幾行
grep -A 3 -B 3 "Exception" app.log      # 顯示前後各 3 行
grep -E "error|warn" app.log            # 正規表示式，error 或 warn
```

### 其他

```bash
which nginx             # 這個指令在哪裡
whereis nginx           # 程式、設定、說明文件的位置
history | grep docker   # 找之前打過的指令
```

## 五、管線與重新導向

### 管線 `|`：把前一個指令的輸出交給下一個

```bash
cat app.log | grep error | wc -l                  # error 有幾行
ps aux | grep nginx                               # 找 nginx 的程序
history | tail -20                                # 最近 20 個指令
du -sh * | sort -h                                # 依大小排序
cat access.log | awk '{print $1}' | sort | uniq -c | sort -rn | head
# 統計存取最多的 IP 前 10 名
```

### 重新導向

```bash
echo "hello" > file.txt         # 寫入（覆蓋）
echo "world" >> file.txt        # 附加到最後
command 2> error.log            # 只存錯誤訊息
command > all.log 2>&1          # 正常輸出和錯誤都存
command > /dev/null 2>&1        # 全部丟掉，不顯示
command < input.txt             # 從檔案讀入
```

| 符號 | 意思 |
|---|---|
| `>` | 輸出到檔案（覆蓋） |
| `>>` | 輸出到檔案（附加） |
| `2>` | 錯誤訊息輸出到檔案 |
| `2>&1` | 錯誤訊息跟著正常輸出走 |
| `\|` | 交給下一個指令 |
| `/dev/null` | 黑洞，丟進去就消失 |

### 串接指令

```bash
cmd1 && cmd2      # cmd1 成功才執行 cmd2
cmd1 || cmd2      # cmd1 失敗才執行 cmd2
cmd1 ; cmd2       # 不管成功失敗都依序執行

sudo nginx -t && sudo systemctl reload nginx      # 測試通過才 reload
```

## 六、文字處理

```bash
sort names.txt              # 排序
sort -n numbers.txt         # 數字排序
sort -u names.txt           # 排序並去重複
uniq -c                     # 計算連續重複的次數（通常先 sort）
cut -d ',' -f 1,3 data.csv  # 用逗號切欄位，取第 1、3 欄
awk '{print $1, $4}' access.log    # 印出第 1、4 欄（預設用空白切）
sed 's/old/new/g' file.txt         # 取代並印出（不改原檔）
sed -i 's/old/new/g' file.txt      # 直接修改原檔
tr 'a-z' 'A-Z'                     # 轉大寫
diff a.txt b.txt                   # 比較兩個檔案
```

## 七、程序（Process）

```bash
ps aux                  # 所有執行中的程序
ps aux | grep node      # 找特定程序
top                     # 即時監控（q 離開）
htop                    # 比較好看的 top（需要安裝）
pgrep -a nginx          # 用名稱找 PID

kill 1234               # 請程序結束（SIGTERM，讓它收尾）
kill -9 1234            # 強制終止（SIGKILL，最後手段）
pkill -f "node server"  # 用名稱砍
```

### 背景執行

```bash
command &               # 丟到背景執行
jobs                    # 看背景工作
fg %1                   # 拉回前景
Ctrl + Z                # 暫停目前的程式，再用 bg 讓它在背景繼續跑
nohup command > out.log 2>&1 &    # 登出後也繼續跑
```

> 正式服務不要用 `nohup` 或 `&`，用 systemd 或 Docker 管理（見 [Linux 伺服器管理指令](/devops/linux-server)）。

## 八、壓縮與解壓縮

```bash
tar -czvf backup.tar.gz folder/     # 壓縮成 .tar.gz
tar -xzvf backup.tar.gz             # 解壓縮
tar -xzvf backup.tar.gz -C /tmp/    # 解壓縮到指定目錄
tar -tzvf backup.tar.gz             # 只看裡面有什麼

zip -r backup.zip folder/
unzip backup.zip
unzip backup.zip -d /tmp/

gzip app.log                        # 變成 app.log.gz（原檔會消失）
gunzip app.log.gz
zcat app.log.gz | grep error        # 不解壓縮直接搜尋
```

| tar 選項 | 意思 |
|---|---|
| `c` | 建立（create） |
| `x` | 解開（extract） |
| `t` | 列出內容 |
| `z` | 用 gzip |
| `v` | 顯示過程 |
| `f` | 後面接檔名（一定要放最後） |

## 九、套件管理（Ubuntu / Debian）

```bash
sudo apt update                 # 更新套件清單（安裝前先做）
sudo apt upgrade                # 升級所有套件
sudo apt install -y nginx curl  # 安裝，-y 自動確認
sudo apt remove nginx           # 移除（保留設定檔）
sudo apt purge nginx            # 移除並刪除設定檔
apt search redis                # 搜尋套件
apt list --installed | grep nginx
sudo apt autoremove             # 清掉沒用到的相依套件
```

| 發行版 | 套件管理 |
|---|---|
| Ubuntu、Debian | `apt` |
| RHEL、Rocky、Fedora | `dnf`（舊版 `yum`） |
| Alpine（Docker 常見） | `apk add` |

## 十、環境變數

```bash
echo $HOME              # 印出變數
echo $PATH              # 系統去哪些目錄找指令
env                     # 所有環境變數
export API_URL=https://api.example.com    # 設定（只在這次登入有效）
unset API_URL           # 刪除

# 永久設定：寫進 ~/.bashrc，再重新載入
echo 'export API_URL=https://api.example.com' >> ~/.bashrc
source ~/.bashrc
```

### alias：自訂短指令

```bash
alias ll='ls -lah'
alias dc='docker compose'
# 寫進 ~/.bashrc 就會永久保留
```

## 參考資料

- [Ubuntu：The Linux command line for beginners](https://ubuntu.com/tutorials/command-line-for-beginners)
- [explainshell.com（貼上指令，逐段解釋）](https://explainshell.com/)
- [tldr pages（指令的精簡範例）](https://tldr.sh/)
- [Linux 伺服器管理指令](/devops/linux-server)

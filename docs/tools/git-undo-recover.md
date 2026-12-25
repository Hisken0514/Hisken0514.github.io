---
title: Git 還原與救援：改錯、刪錯、commit 錯怎麼辦
order: 3
date: 2026-12-25
tags: [git, reset, revert, restore, reflog, bisect, 還原, 救回, 誤刪, env, secret]
summary: 已經推上去的用 revert，還沒推的用 reset。只要 commit 過，90 天內幾乎都救得回來，靠的是 git reflog。真正救不回來的是「沒有 commit 也沒有 add」的修改。
decideTitle: 決策速查：我想要……
decide:
  - { q: "丟掉某個檔案的修改", a: "git restore 檔案" }
  - { q: "從暫存區拿出來，保留修改", a: "git restore --staged 檔案" }
  - { q: "改上一個 commit 的訊息或補檔案", a: "git commit --amend" }
  - { q: "取消上一個 commit，保留修改", a: "git reset --soft HEAD~1" }
  - { q: "已經推上去了，要退回", a: "git revert" }
  - { q: "commit 或分支不見了", a: "git reflog 找編號，再 git branch 名稱 編號" }
  - { q: "密碼被 commit 推上去了", a: "先換掉密碼，再處理 Git" }
---

# Git 還原與救援：改錯、刪錯、commit 錯怎麼辦

> 分支和合併見 [Git 分支、合併與 rebase](/tools/git-branch-merge-rebase)。

## 一、先判斷修改在哪裡

同一份修改，會經過三個地方。它在哪裡，決定用什麼指令：

| 在哪裡 | 怎麼進去的 | 怎麼還原 | 弄丟了救得回來嗎 |
|---|---|---|---|
| 工作目錄 | 編輯檔案 | `git restore 檔案` | ❌ **救不回來** |
| 暫存區 | `git add` | `git restore --staged 檔案` | 有機會 |
| commit | `git commit` | `reset` 或 `revert` | ✅ 幾乎都可以 |

所以最好的保險是**常常 commit**。亂七八糟也沒關係，推之前再整理。

::: tip 做危險操作之前
先貼一張便利貼，弄壞了就回到這裡：`git branch backup`。成本是零。
:::

## 二、還沒 commit

```bash
git restore app.js                  # 丟掉這個檔案的修改（不能反悔）
git restore --staged app.js         # 取消 add，修改還在
git restore --source=HEAD~3 app.js  # 換成三個 commit 之前的版本
git show HEAD~3:app.js              # 只是看看舊版，不改檔案
```

刪掉所有沒追蹤的檔案，**一定要先用 `-n` 看會刪什麼**：

```bash
git clean -nd     # 只列出來
git clean -fd     # 真的刪
```

## 三、已經 commit，還沒推

### 改上一個 commit

```bash
git commit --amend -m "新的訊息"     # 改訊息
git add 漏掉的檔案
git commit --amend --no-edit         # 補進上一個 commit
```

### 取消 commit

`reset` 是把分支移回舊的 commit。三種模式差在**修改要留在哪裡**：

| 指令 | commit | 修改 | 用在 |
|---|---|---|---|
| `git reset --soft HEAD~1` | 取消 | 留在暫存區 | 想重新 commit |
| `git reset HEAD~1` | 取消 | 留在檔案裡 | 想重新挑選要 commit 什麼 |
| `git reset --hard HEAD~1` | 取消 | ❌ **丟掉** | 整個不要了 |

### commit 到錯的分支

在 `main` 上寫完才想到忘了開分支：

```bash
git switch -c feat/right      # 1. 從現在的位置開新分支，commit 跟著過去
git branch -f main HEAD~1     # 2. 把 main 往回移一個
```

## 四、已經推上去了

別人可能已經拿到這些 commit，**不能用 reset 把它們拿掉**。用 `revert`：新增一個「內容剛好相反」的 commit。

```bash
git revert 571ec67
git push
```

| | `reset` | `revert` |
|---|---|---|
| 做法 | 把歷史拿掉 | 往前加一個相反的 commit |
| 需要強制推送 | 要 | 不用 |
| 適合 | 只有自己在用的分支 | 共用的分支、正式環境要馬上退回 |

### 退回一個合併

```
error: commit 7e01b95 is a merge but no -m option was given.
```

合併 commit 有兩個來源，要說明以哪邊為準。`-m 1` 是 main 那邊：

```bash
git revert -m 1 7e01b95
```

::: warning 修好之後再合併一次，會說 Already up to date
revert 只拿掉內容，Git 仍然記得這個分支合併過了，所以什麼都不會做，你的功能就不見了。
要先把那次 revert 也 revert 掉：`git revert <revert 的編號>`，再合併新的修改。
:::

## 五、東西不見了：reflog

`git reflog` 記著**你的分支每次移動到哪裡**，包含 commit、reset、rebase、切換分支。`reset --hard` 刪掉的 commit、刪掉的分支，都還在裡面。

```bash
git reset --hard HEAD~2      # 完了，刪錯了
git reflog
# 7078211 HEAD@{0}: reset: moving to HEAD~2
# 571ec67 HEAD@{1}: commit: 第三個          ← 要的是這個
git reset --hard 571ec67     # 回來了
```

| 弄丟了什麼 | 怎麼救 |
|---|---|
| `reset --hard` 掉的 commit | `git reflog` 找編號，`git reset --hard 編號` |
| 刪掉的分支 | `git reflog` 找最後一個 commit，`git branch feat/z 編號` |
| rebase 弄壞了 | `git reset --hard ORIG_HEAD` |
| amend 蓋掉的 commit | `git reflog`，上一筆就是 |
| `stash drop` 掉的 | `git fsck --no-reflogs`，看 dangling commit |
| `git add` 過、但被 reset 掉的檔案 | `git fsck --lost-found`，內容會放在 `.git/lost-found/other/` |
| 只編輯過，沒 add 也沒 commit | Git 救不了，看編輯器的 Local History（VS Code 的 Timeline） |

最後兩種找到的檔案**沒有檔名**，要一個一個打開看：

```bash
git fsck --lost-found
head -n 3 .git/lost-found/other/*
```

::: warning reflog 只在這台電腦上
它不會被推到遠端，重新 clone 就沒有了。預設保留 90 天，已經不屬於任何分支的只保留 **30 天**。
發現弄丟了，先救再繼續做別的事。
:::

### 以前刪掉的檔案

```bash
# 是哪個 commit 刪的？
git log --oneline --diff-filter=D -- src/gone.ts
# 828211b 刪掉

# 從它的「前一個」commit 拿回來
git restore --source=828211b~1 -- src/gone.ts
```

## 六、密碼或 .env 被 commit 了

::: danger 第一步是換掉密碼，不是處理 Git
只要推上去過，就當作已經外洩。公開的 repo 會被程式自動掃描，刪掉 commit 也來不及。
**先到服務那邊把金鑰作廢、換新的**，後面的步驟才有意義。
:::

接著讓它不要再被追蹤：

```bash
echo ".env" >> .gitignore
git rm --cached .env        # 只從 Git 移除，本機的檔案留著
git add .gitignore
git commit -m "chore: 停止追蹤 .env"
```

光是加進 `.gitignore` 沒有用，**已經被追蹤的檔案不受 `.gitignore` 影響**，一定要 `rm --cached`。

做完之後，舊的 commit 裡**還是看得到**：`git show HEAD~1:.env`。要從歷史裡完全拿掉，得用 `git filter-repo` 改寫整個歷史，所有人都要重新 clone。金鑰已經作廢的話，通常不需要做到這一步。

## 七、找出是哪個 commit 弄壞的

「上週還好好的」，中間有 100 個 commit。`bisect` 每次測一半，大約 7 次就能找到：

```bash
git bisect start
git bisect bad                # 現在是壞的
git bisect good v1.4.0        # 這個版本是好的
# Git 會切到中間的 commit，測試之後回答：
git bisect good               # 或 git bisect bad
# ……重複幾次，直到印出 xxx is the first bad commit
git bisect reset              # 結束，回到原本的分支
```

有測試指令的話可以全自動。exit code 是 0 就算好的：

```bash
git bisect start HEAD v1.4.0
git bisect run npm test
```

## 參考資料

- 本機說明：`git help reset`、`git help reflog`、`git help bisect`（Git 2.43）
- [Git 分支、合併與 rebase](/tools/git-branch-merge-rebase)

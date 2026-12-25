---
title: Git 分支、合併與 rebase
order: 2
date: 2026-12-25
tags: [git, branch, merge, rebase, conflict, 衝突, pull, push, force-with-lease, stash, worktree, squash]
summary: 自己的分支、還沒有別人在用，就用 rebase 保持一直線；別人也在用的分支只能 merge，不能 rebase。衝突時先看懂兩邊各想做什麼，再決定留什麼。
decideTitle: 決策速查：這時候用哪個？
decide:
  - { q: "把 main 的新內容拿進我的分支", a: "git rebase main（只有自己在用時）" }
  - { q: "把做好的功能放進 main", a: "開 PR，用 squash merge" }
  - { q: "拉最新的 main", a: "git pull --rebase" }
  - { q: "rebase 之後推不上去", a: "git push --force-with-lease，不要用 --force" }
  - { q: "做到一半要切去修別的", a: "git worktree 或 git stash -u" }
  - { q: "衝突解到一半想放棄", a: "git rebase --abort、git merge --abort" }
---

# Git 分支、合併與 rebase

> 改錯了要怎麼救，見 [Git 還原與救援](/tools/git-undo-recover)。

## 一、先懂一件事：分支只是一張便利貼

每個 commit 是一份完整的快照，記著自己的**上一個 commit** 是誰。分支只是貼在某個 commit 上的名字，新增 commit 時會自動往前移。

所以建立分支幾乎不用成本，刪掉分支也只是撕掉便利貼，commit 還在。

```bash
git switch -c feat/login     # 建立並切換
git switch main              # 切換
git switch -                 # 切回上一個分支
git branch -d feat/login     # 刪除（還沒合併的會擋下來）
git log --oneline --graph --all   # 看整張圖
```

`git switch` 是只負責切換分支的新指令。舊的 `git checkout` 同時管「切換分支」和「還原檔案」，容易弄錯。

## 二、三種合併方式的差別

從 main 分出 `feat/login`，做了兩個 commit，這段時間 main 也多了一個：

```
* 8ad343a feat: 登入驗證      ← feat/login
* 3d5b53a feat: 登入表單
| * bbed80a docs: 說明        ← main
|/
* a393c7b feat: 首頁
```

| 方式 | 結果 | 適合 |
|---|---|---|
| `git merge` | 多一個合併 commit，保留分支的形狀 | 多人共用的分支 |
| **squash merge** | 整個分支變成 main 上的**一個** commit | 功能分支合回 main |
| rebase 後再合併 | 每個 commit 都保留，接成一直線 | commit 整理得很乾淨時 |

```
# merge                          # squash
*   5c5f426 Merge branch …       * d62d727 feat: 登入功能 (#12)
|\                               * bbed80a docs: 說明
| * c3c930a feat: 登入驗證       * a393c7b feat: 首頁
| * 6bef171 feat: 登入表單
|/
* bbed80a docs: 說明
```

小團隊建議用 GitHub PR 的 **Squash and merge**：main 上一個 commit 就是一個功能，看紀錄很清楚，要退回也只要 revert 一個。

squash 之後，Git 看不出分支已經合併了，`git branch -d` 會說 `not fully merged`。確定合併過就用 `-D` 刪。

## 三、rebase 在做什麼

```bash
git switch feat/login
git rebase main
```

把分支上的 commit **一個一個重新套到** main 的最新位置：

```
* c3c930a feat: 登入驗證      ← 編號變了
* 6bef171 feat: 登入表單      ← 編號變了
* bbed80a docs: 說明          ← main
* a393c7b feat: 首頁
```

內容一樣，但它們是**全新的 commit**。舊的那兩個如果有別人在用，對方的紀錄就和你的對不起來了。

::: danger 不要 rebase 別人也在用的分支
`main`、`develop` 這類共用分支絕對不要 rebase。只對「自己開的、只有自己在推」的分支用。
:::

## 四、每天的流程

```bash
git switch main
git pull --rebase                  # 1. 拿到最新的 main
git switch -c feat/order-export    # 2. 開分支

# ……寫程式，commit 幾次……

git fetch origin
git rebase origin/main             # 3. 推之前接到最新的 main 後面
git push -u origin feat/order-export   # 4. 推上去，開 PR
```

### pull 說不知道怎麼合併

```
fatal: Need to specify how to reconcile divergent branches.
```

本機和遠端都有對方沒有的 commit，Git 要你決定用 merge 還是 rebase。設定一次就好：

```bash
git config --global pull.rebase true
git config --global rebase.autoStash true   # 有沒 commit 的修改也能 pull
```

### rebase 之後推不上去

rebase 換掉了 commit，遠端會拒絕，要強制推送。**用 `--force-with-lease`**：如果遠端有你沒看過的 commit，它會停下來：

```bash
git push --force-with-lease
# ! [rejected]  feat/x -> feat/x (stale info)   ← 別人推過東西，先看看
```

::: warning 剛 fetch 過，force-with-lease 就擋不住了
它比對的是「你上次 fetch 看到的狀態」。編輯器會在背景自動 fetch，這樣它就以為你看過了，照樣蓋掉別人的 commit。
多加一個參數，會再確認那些 commit 真的在你的分支裡：

```bash
git config --global push.useForceIfIncludes true
```
:::

## 五、解決衝突

兩邊改了同一個地方，Git 不知道要留哪個：

```
<<<<<<< HEAD
const title = "main 的"
=======
const title = "我的分支"
>>>>>>> d9a56c4 (feat: 我的標題)
```

1. 打開檔案，留下**正確的結果**，把三行記號刪掉。常常兩邊都要，不是二選一
2. `git add 檔案`
3. `git rebase --continue`（merge 的話是 `git commit`）
4. **執行一次測試**。沒有衝突記號，不代表程式是對的

想放棄，隨時可以回到開始前的樣子：`git rebase --abort`。

### ours 和 theirs 在 rebase 時是反過來的

整個檔案都要留某一邊時，可以用 `git checkout --ours 檔案`。但意思會變：

| | `--ours` | `--theirs` |
|---|---|---|
| `git merge` | 目前的分支 | 要合併進來的分支 |
| `git rebase main` | **main 的** | **自己分支的** |

因為 rebase 是站在 main 上，把你的 commit 一個一個拿過來，對它來說你的才是「別人的」。

### 讓衝突更好懂

```bash
git config --global merge.conflictStyle zdiff3
git config --global rerere.enabled true
```

- `zdiff3` 會多顯示**改之前**的內容，才看得出兩邊各改了什麼
- `rerere` 會記住你怎麼解的，下次遇到一樣的衝突自動套用

## 六、推之前整理 commit

「修錯字」「再試一次」這種 commit 不需要留在紀錄裡。最方便的是 `--fixup`：

```bash
git add y.js
git commit --fixup 6b3d6d1        # 這是在補 6b3d6d1 那個 commit
git rebase -i --autosquash main   # 自動排好位置、合併進去
```

也可以手動整理，`git rebase -i main` 會打開一個清單：

| 指令 | 作用 |
|---|---|
| `pick` | 保留 |
| `reword` | 改訊息 |
| `squash` / `fixup` | 併入上一個（`fixup` 會丟掉訊息） |
| `drop` | 刪掉 |
| 上下移動 | 改順序 |

如果 PR 會用 squash merge，就不用花時間整理，反正最後只剩一個。

## 七、做到一半，要先修別的

| | `git stash -u` | `git worktree` |
|---|---|---|
| 做法 | 把修改收起來，切分支 | 在另一個資料夾打開另一個分支 |
| 適合 | 幾分鐘就回來 | 兩邊要同時開著、修比較久 |
| 缺點 | 容易忘記收了什麼 | 要重新安裝套件 |

```bash
git stash -u -m "登入做到一半"    # -u：包含新增的檔案
git stash list
git stash pop
```

不加 `-u` 的話，**新增的檔案不會被收起來**，會跟著你到另一個分支。

```bash
git worktree add ../myapp-hotfix -b hotfix/price main
cd ../myapp-hotfix          # 獨立的資料夾，原本的完全不受影響
# 修好、推上去之後
git worktree remove ../myapp-hotfix
```

## 八、建議的設定

```bash
git config --global pull.rebase true
git config --global rebase.autoStash true
git config --global merge.conflictStyle zdiff3
git config --global rerere.enabled true
git config --global push.autoSetupRemote true      # 第一次 push 不用 -u
git config --global push.useForceIfIncludes true
git config --global fetch.prune true               # 清掉遠端已刪除的分支
```

## 參考資料

- 本機說明：`git help rebase`、`git help push`（Git 2.43）
- [Git 還原與救援](/tools/git-undo-recover)

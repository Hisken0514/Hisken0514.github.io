---
title: EF Core 改主鍵型別，migration 在全新資料庫上失敗
date: 2026-12-25
tags: [efcore, dotnet, csharp, migration, primary-key, sql-server, postgresql]
summary: 主鍵欄位被主鍵約束和外鍵綁住，不能只用 AlterColumn 改型別。migration 要照「拆外鍵 → 拆主鍵 → 改型別 → 裝回主鍵 → 裝回外鍵」的順序寫，而且要在 CI 用空的資料庫從頭跑一次，才會發現這種問題。
decideTitle: 快速判斷：改主鍵會卡在哪？
decide:
  - { q: "object 'PK_…' is dependent on column", a: "先 DropPrimaryKey" }
  - { q: "foreign key constraint … cannot be implemented", a: "先 DropForeignKey，兩邊型別一起改" }
  - { q: "原本是自動編號，要改成字串或 GUID", a: "不能直接改，建新欄位搬資料" }
  - { q: "本機沒事，新環境才失敗", a: "用空資料庫從第一個 migration 重跑" }
---

# EF Core 改主鍵型別，migration 在全新資料庫上失敗

::: danger 問題
把實體的主鍵換成另一種型別（例如 `int` 改成 `string`），用 `dotnet ef migrations add` 產生 migration。
自己的開發資料庫一切正常，部署到**全新的資料庫**時卻失敗。SQL Server 會說主鍵還依賴這個欄位：

```
The object 'PK_Users' is dependent on column 'Id'.
ALTER TABLE ALTER COLUMN Id failed because one or more objects access this column.
```
:::

## 環境

- EF Core，用 migration 管理資料庫結構
- 被改的欄位是主鍵，其他表有外鍵指向它
- 下方 PostgreSQL 的訊息是在 PostgreSQL 16 重現的；SQL Server 的限制依官方文件整理

## 原因

**1. 產生的 migration 只有「改欄位」這一步**

EF Core 比對前後的模型，發現型別不同，產生的主要是 `AlterColumn`：

```csharp
migrationBuilder.AlterColumn<string>(
    name: "Id",
    table: "Users",
    type: "nvarchar(64)",
    maxLength: 64,
    nullable: false,
    oldClrType: typeof(int),
    oldType: "int");
```

但主鍵欄位還被別的東西綁著。SQL Server 的文件明確列出，**用在 `PRIMARY KEY` 或外鍵參考裡的欄位不能用 `ALTER COLUMN` 修改**。

不同資料庫的反應不一樣，所以換一種資料庫測試也可能測不出來：

| 情況 | SQL Server | PostgreSQL |
|---|---|---|
| 改主鍵的型別 | ❌ 要先拆掉主鍵 | 可以直接改（索引會重建） |
| 有外鍵指向它，只改一邊 | ❌ 要先拆掉外鍵 | ❌ `foreign key constraint "FK_…" cannot be implemented` |
| 自動編號（identity）改成文字 | ❌ | ❌ `identity column type must be smallint, integer, or bigint` |

**2. 為什麼只有全新的資料庫會失敗**

全新的資料庫會把**每一個** migration 從頭跑一遍。開發用的資料庫則是一路慢慢長出來的，常見的情況：

- 當時手動改過資料庫，讓它「剛好」能過
- 這個 migration 早就記錄在 `__EFMigrationsHistory`，後來才修改檔案內容，不會再跑一次

所以「我這邊可以」只代表那個資料庫目前的狀態沒問題，不代表 migration 是對的。

## 解法

手動改寫 migration，**由外到內拆、由內到外裝**：

```csharp
protected override void Up(MigrationBuilder migrationBuilder)
{
    // 1. 拆掉所有指向它的外鍵
    migrationBuilder.DropForeignKey(
        name: "FK_Posts_Users_UserId", table: "Posts");

    // 2. 拆掉主鍵
    migrationBuilder.DropPrimaryKey(name: "PK_Users", table: "Users");

    // 3. 兩邊的型別一起改
    migrationBuilder.AlterColumn<string>(
        name: "Id", table: "Users",
        type: "nvarchar(64)", maxLength: 64, nullable: false,
        oldClrType: typeof(int), oldType: "int");
    migrationBuilder.AlterColumn<string>(
        name: "UserId", table: "Posts",
        type: "nvarchar(64)", maxLength: 64, nullable: false,
        oldClrType: typeof(int), oldType: "int");

    // 4. 裝回主鍵
    migrationBuilder.AddPrimaryKey(
        name: "PK_Users", table: "Users", column: "Id");

    // 5. 裝回外鍵
    migrationBuilder.AddForeignKey(
        name: "FK_Posts_Users_UserId",
        table: "Posts", column: "UserId",
        principalTable: "Users", principalColumn: "Id",
        onDelete: ReferentialAction.Cascade);
}
```

- 約束的名稱（`PK_Users`、`FK_Posts_Users_UserId`）要和資料庫裡**實際的名稱**一樣，到前面的 migration 或資料庫裡查，不要用猜的
- `Down` 也要照同樣的方式改寫，不然之後退不回去
- 外鍵欄位上如果有索引，也要先 `DropIndex`，最後再 `CreateIndex`

### 原本是自動編號的主鍵

自動編號的欄位不能直接改成字串或 GUID，要用「新欄位換掉舊欄位」：

1. 新增一個新型別的欄位，把舊值轉換後填進去
2. 每張參考它的表也新增對應欄位，用舊的外鍵對照填好
3. 拆掉舊的外鍵、主鍵，刪掉舊欄位
4. 把新欄位改名，加上主鍵和外鍵

資料多、又不能停機的話，值得先想一下：是不是真的需要改主鍵？保留原本的 `Id`，另外加一個有 `UNIQUE` 的 `PublicId` 給外部使用，通常就夠了。

### 已經有環境套用過，可以直接改這個 migration 嗎？

| 狀況 | 做法 |
|---|---|
| 沒有任何環境成功跑過 | 直接修正這個檔案 |
| 有些環境跑過，修正後的**最終結構相同** | 可以修正檔案：跑過的不會再跑，新環境用修正後的版本 |
| 修正後的最終結構不同 | 不要改舊的，另外新增一個 migration |

::: tip 下次怎麼避免
- 產生 migration 之後**一定要打開來看**，特別是主鍵、外鍵、改名（EF 可能把改名當成刪除加新增）
- 用 `dotnet ef migrations script` 看實際會執行的 SQL
- CI 加一步：開一個空的資料庫，從第一個 migration 跑到最新，用的資料庫種類要和正式環境一樣

```yaml
services:
  db:
    image: postgres:18
    env: { POSTGRES_PASSWORD: test }
    ports: ["5432:5432"]
    options: --health-cmd pg_isready --health-interval 5s --health-retries 10
steps:
  - run: dotnet ef database update --connection "Host=localhost;Database=ci;Username=postgres;Password=test"
  - run: dotnet ef migrations has-pending-model-changes   # 模型改了卻忘記產生 migration
```
:::

## 參考資料

- [EF Core：Managing Migrations](https://learn.microsoft.com/en-us/ef/core/managing-schemas/migrations/managing)
- [SQL Server：ALTER TABLE（不能修改的欄位）](https://learn.microsoft.com/en-us/sql/t-sql/statements/alter-table-transact-sql?view=sql-server-ver17)
- [不停機改資料表](/database/online-schema-change)（正式環境的大表怎麼改型別）
- [PostgreSQL 交易與鎖](/database/postgresql-transactions-locks)（正式環境跑 `ALTER TABLE` 前先設 `lock_timeout`）

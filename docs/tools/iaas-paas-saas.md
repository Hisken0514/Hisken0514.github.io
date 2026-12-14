---
title: IaaS、PaaS、SaaS 的差別
date: 2026-12-14
tags: [cloud, iaas, paas, saas, deploy]
summary: 三者差在「誰負責管理哪一層」：IaaS 租硬體自己管環境、PaaS 只管程式、SaaS 直接使用現成軟體。
decideTitle: 決策速查：該選哪一種？
decide:
  - { q: 要完全掌控作業系統與網路, a: IaaS }
  - { q: 只想專心寫程式與部署, a: PaaS }
  - { q: 只是要用現成的功能, a: SaaS }
  - { q: 預算少、想快速上線, a: PaaS 或 SaaS }
  - { q: 有特殊軟體或合規需求, a: IaaS }
---

# IaaS、PaaS、SaaS 的差別

> 內容：雲端服務三種模式的定義、責任分界、舉例與選擇方式

---

## 一、一句話看懂

> 重點：**差別只在「誰負責管理哪一層」。越往 SaaS 走，你管的越少，供應商管的越多，但能自訂的空間也越小。**

* **IaaS**（Infrastructure as a Service）：租硬體與虛擬主機，環境和程式自己管。像自己蓋、裝潢房子。
* **PaaS**（Platform as a Service）：供應商把開發與執行環境都準備好，你專注寫程式與部署就好。像租一間裝潢好的房子，只要搬進去擺自己的家具。
* **SaaS**（Software as a Service）：打開瀏覽器或 App 就能直接用的現成軟體，例如信箱、雲端硬碟。像住飯店，什麼都不用管。

---

## 二、責任分界

| 層級 | 自己架設 | IaaS | PaaS | SaaS |
|---|---|---|---|---|
| 應用程式與資料 | 你 | 你 | 你 | 供應商 |
| 執行環境（Runtime） | 你 | 你 | 供應商 | 供應商 |
| 作業系統 | 你 | 你 | 供應商 | 供應商 |
| 虛擬化與伺服器硬體 | 你 | 供應商 | 供應商 | 供應商 |
| 儲存、網路、機房 | 你 | 供應商 | 供應商 | 供應商 |

::: tip 怎麼記
從下往上，供應商接手的層越多，就越接近 SaaS。你負責的範圍越小，維運負擔越輕，但彈性也越低。
:::

---

## 三、各自的特色與例子

| | IaaS | PaaS | SaaS |
|---|---|---|---|
| 你拿到什麼 | 虛擬機、磁碟、網路 | 可以直接部署程式的平台 | 完成的軟體 |
| 你要做什麼 | 裝系統、設定防火牆、安裝 Nginx 與 Docker、更新修補 | 上傳程式碼或映像檔 | 註冊帳號、使用 |
| 彈性 | 最高 | 中 | 最低 |
| 維運負擔 | 最重 | 中 | 最輕 |
| 常見例子 | Google Compute Engine、AWS EC2、Azure Virtual Machines | Google Cloud Run、App Engine、Heroku、Vercel | Gmail、Google 雲端硬碟、Notion、Slack |

::: tip 本站的例子
本站部署在 GitHub Pages，這屬於 PaaS 一類的託管：你只管推程式碼，建置與伺服器由平台處理。如果改成自己在 VM 上裝 Nginx 放網站，就是 IaaS。
:::

---

## 四、怎麼選

* ✅ 選 **IaaS**：需要完全掌控作業系統、網路與安裝特殊軟體，或有特殊的合規需求。代價是要自己處理安全更新、備份與監控。
* ✅ 選 **PaaS**：想專心開發，不想花時間維運伺服器。代價是受平台限制，也可能被綁定在特定供應商。
* ✅ 選 **SaaS**：需求剛好是現成軟體能做到的，例如信箱、文件協作、客服系統。代價是只能用供應商提供的功能。
* ❌ 不要因為「IaaS 比較自由」就一律選它：多出來的維運工作，要算進人力成本。

---

## 五、延伸：其他常聽到的

* **CaaS**（Container as a Service）：直接託管容器，不用管底層主機，例如 Cloud Run、AWS Fargate。介於 IaaS 與 PaaS 之間。
* **FaaS**（Function as a Service，Serverless）：只上傳函式，有請求才執行並計費，例如 AWS Lambda、Cloud Functions。
* **公有雲／私有雲**：公有雲是向供應商租用共用的資源；私有雲是企業自己建置或專屬的雲端環境。

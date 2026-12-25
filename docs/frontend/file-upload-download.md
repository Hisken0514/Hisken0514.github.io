---
title: 檔案上傳與下載：檔名亂碼、進度條、直接傳到雲端
date: 2026-12-25
tags: [upload, download, formdata, multipart, file, blob, multer, s3, presigned url, content-disposition, 拖放, 檔案上傳, xmlhttprequest]
summary: 上傳用 FormData，不要自己設定 Content-Type。要顯示上傳進度得用 XMLHttpRequest。檔案類型、檔名、大小都是使用者給的，伺服器要重新檢查。大檔案用有時效的簽名網址直接傳到雲端儲存，不要經過自己的伺服器。
decideTitle: 決策速查：檔案怎麼傳？
decide:
  - { q: "一般的檔案上傳", a: "FormData，Content-Type 不要設" }
  - { q: "要有進度條", a: "XMLHttpRequest 的 upload.onprogress" }
  - { q: "手機拍的照片很大", a: "上傳前在瀏覽器縮小" }
  - { q: "檔案很大或很多", a: "簽名網址，直接傳到 S3 之類的儲存空間" }
  - { q: "下載要登入的檔案", a: "Cookie 登入就直接給連結，或回傳短時效的簽名網址" }
---

# 檔案上傳與下載：檔名亂碼、進度條、直接傳到雲端

## 一、上傳：用 FormData

```ts
const fd = new FormData()
fd.append('file', input.files[0])
fd.append('title', '十二月報表')

const res = await fetch('/api/upload', { method: 'POST', body: fd })
```

常見的三個錯誤：

| 寫法 | 結果 |
|---|---|
| 自己加 `'Content-Type': 'multipart/form-data'` | Express：`Multipart: Boundary not found`，FastAPI：`Missing boundary in multipart.` |
| 共用的 API 函式自動加了 `application/json` | 伺服器收不到檔案，`req.files` 是 `undefined` |
| 轉成 base64 放進 JSON | 大小變成 **1.33 倍**，而且要整個放進記憶體 |

`multipart` 需要一個分隔用的字串（boundary），瀏覽器會自動產生並寫進標頭。自己設定就把它蓋掉了，所以**什麼都不要設**。

## 二、中文檔名變成亂碼

Express 的 `multer` 收到「中文 檔名.txt」，拿到的是 `ä¸­æ æªå.txt`。因為它預設用 `latin1` 解讀檔名，加一個選項就好：

```ts
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 5 },
  defParamCharset: 'utf8',          // 檔名用 UTF-8 解讀
})
```

FastAPI 和 ASP.NET Core 沒有這個問題。

## 三、進度條：fetch 做不到

`fetch` 沒有上傳進度的事件，要用舊的 `XMLHttpRequest`：

```ts
export function upload(url: string, body: FormData, onProgress: (ratio: number) => void) {
  return new Promise<string>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.upload.onprogress = (e) => {                    // 是 xhr.upload，不是 xhr
      if (e.lengthComputable) onProgress(e.loaded / e.total)
    }
    xhr.onload = () =>
      xhr.status < 300 ? resolve(xhr.responseText) : reject(new Error(`HTTP ${xhr.status}`))
    xhr.onerror = () => reject(new Error('網路錯誤'))
    xhr.open('POST', url)
    xhr.send(body)
  })
}
```

進度到 100% 只表示**資料送完了**，伺服器可能還在處理。這時候把文字換成「處理中」，不要顯示完成。

很多檔案要一起傳時，限制同時 3 個左右，寫法見[事件迴圈與 async](/frontend/event-loop-async)。

## 四、拖放、貼上、選同一個檔案

```ts
// 少了這行，drop 不會觸發
zone.addEventListener('dragover', (e) => e.preventDefault())

zone.addEventListener('drop', (e) => {
  e.preventDefault()      // 少了這行，瀏覽器會直接打開檔案
  addFiles(e.dataTransfer?.files)
})

// 貼上截圖
document.addEventListener('paste', (e) => addFiles(e.clipboardData?.files))

input.addEventListener('change', () => {
  addFiles(input.files)
  input.value = ''        // 不清空的話，再選同一個檔案不會有反應
})
```

拖放和貼上是額外的方便，一定要保留 `<input type="file">`，鍵盤和手機使用者才能用。

預覽圖片用 `URL.createObjectURL(file)`，不用等上傳完成。換圖或離開時呼叫 `URL.revokeObjectURL(url)` 釋放記憶體。

## 五、上傳前先縮小照片

手機照片常常有好幾 MB，顯示時只需要一千多像素。在瀏覽器裡先縮小，上傳快，也省儲存空間：

```ts
export async function shrink(file: File, max = 1200, quality = 0.8) {
  const bmp = await createImageBitmap(file)
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height))
  const canvas = new OffscreenCanvas(Math.round(bmp.width * k), Math.round(bmp.height * k))
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height)
  bmp.close()
  return canvas.convertToBlob({ type: 'image/webp', quality })
}
```

測試的照片從 272 KB 變成 95 KB，花 86 ms。直拍的照片會自動轉正，照片裡的拍攝地點（EXIF 的 GPS）也會一起去掉。

瀏覽器打不開的格式（例如部分裝置的 HEIC）會在第一行丟出例外，要接住，改成上傳原檔。

## 六、伺服器不能相信的東西

**檔案的每一個資訊都是使用者給的。**

| 資訊 | 為什麼不能信 | 做法 |
|---|---|---|
| `file.type` | 瀏覽器只看**副檔名**。文字檔改名成 `fake.png`，`type` 就是 `image/png` | 檢查檔案開頭的內容 |
| 檔名 | 可能是 `../../etc/cron.d/x`，存到別的資料夾去 | 自己產生檔名（UUID），原本的檔名只存在資料庫 |
| 大小 | 前端的檢查可以繞過 | 伺服器設上限 |
| 內容 | SVG 和 HTML 裡面可以有 JavaScript | 只允許需要的格式，下載時強制另存新檔 |

```ts
import { fileTypeFromBuffer } from 'file-type'

const ALLOWED = new Set(['image/jpeg', 'image/png', 'image/webp'])

// 看內容判斷，看不出來的話是 undefined
const type = await fileTypeFromBuffer(req.file.buffer)
if (!type || !ALLOWED.has(type.mime)) {
  return res.status(415).json({ error: '只接受 JPG、PNG、WebP' })
}

const name = `${crypto.randomUUID()}.${type.ext}`
```

`accept="image/*"` 只是讓選檔視窗先過濾，方便使用者，不是安全檢查。上傳的檔案要怎麼放才不會變成 XSS，見 [XSS 與 CSRF](/frontend/xss-csrf)。

## 七、每一層都有大小上限

本機可以、上線就失敗，通常是中間某一層擋掉了：

| 哪一層 | 預設上限 | 超過時 |
|---|---|---|
| nginx | **1 MB** | `413` |
| ASP.NET Core（Kestrel） | 30 MB | `413`，用程式呼叫時可能看到連線中斷 |
| Express 的 `express.json()` | 100 KB | `413`，用 base64 上傳時會遇到 |
| `multer` | 沒有上限 | 要自己設 `limits`，不然記憶體會被塞滿 |

nginx 的設定見[常用指令](/devops/nginx-directives)。CDN 和雲端平台也有自己的上限，要查方案的說明。

前端先檢查大小，讓使用者不用等上傳完才知道太大。

## 八、大檔案：直接傳到雲端儲存

檔案經過自己的伺服器，等於傳兩次，還佔住記憶體和連線。改成伺服器只發一張有時效的通行證，也就是**簽名網址**（presigned URL），瀏覽器直接傳到 S3 之類的儲存空間：

```mermaid
sequenceDiagram
  participant B as 瀏覽器
  participant A as 你的 API
  participant S as 雲端儲存
  B->>A: 我要傳 photo.jpg，272 KB
  A->>A: 檢查登入、類型、大小
  A-->>B: 簽名網址（5 分鐘有效）
  B->>S: PUT 檔案
  S-->>B: 200
  B->>A: 傳好了，key 是 …
  A->>S: 確認檔案存在、大小正確
  A-->>B: 完成
```

```ts
import { HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'

export async function createUpload({ type, size }: { type: string; size: number }) {
  if (!ALLOWED.has(type) || size > 20_000_000) throw new BadRequest('檔案不符合規定')

  const key = `tmp/${crypto.randomUUID()}`
  const url = await getSignedUrl(
    s3,
    new PutObjectCommand({ Bucket: 'uploads', Key: key, ContentType: type, ContentLength: size }),
    { expiresIn: 300, signableHeaders: new Set(['content-type', 'content-length']) },
  )
  return { key, url }
}
```

```ts
// 直接放檔案，不用 FormData
await fetch(url, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file })
```

三個容易漏掉的地方：

- 儲存空間要設定 [CORS](/frontend/cors)，允許你的網站用 `PUT`，不然瀏覽器會擋
- 傳完要用 `HeadObjectCommand` **確認檔案真的存在、大小正確**，再把它從 `tmp/` 移到正式的位置。不要相信瀏覽器說「傳好了」
- 使用者可能傳到一半就關掉，`tmp/` 要設定自動清除的規則

幾百 MB 以上的檔案，再改用分段上傳（multipart upload 或 tus），中途斷線才能接著傳。

## 九、下載

| 做法 | 適合 | 注意 |
|---|---|---|
| `<a href="…">` + 伺服器回 `Content-Disposition` | 大部分的情況 | 邊下載邊寫進硬碟，不佔記憶體 |
| `<a href="…" download="檔名">` | 同一個來源的檔案 | **不同來源時 `download` 無效**，圖片會直接在分頁裡打開 |
| `fetch` 成 blob 再下載 | 內容是前端產生的，或 token 一定要放在標頭 | 整個檔案先放進記憶體，大檔案會當掉 |

### 中文檔名

直接把中文放進標頭，Node 會丟出 `ERR_INVALID_CHAR`。要用 `filename*` 的格式，並附一個英文檔名給舊的程式看：

```ts
res.setHeader(
  'Content-Disposition',
  `attachment; filename="report.csv"; filename*=UTF-8''${encodeURIComponent('十二月 報表.csv')}`,
)
```

Express 可以直接寫 `res.attachment('十二月 報表.csv')`，它會處理好。

給 Excel 開的 CSV，內容最前面要加 `\uFEFF`（BOM），不然中文會是亂碼。

### 前端產生的檔案

```ts
export function saveAs(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  // 馬上釋放的話，有些瀏覽器會來不及下載
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

saveAs(new Blob(['\uFEFF' + csv], { type: 'text/csv' }), '報表.csv')
```

## 檢查清單

- [ ] 沒有自己設定 `Content-Type`
- [ ] 用中文檔名、空白、`.heic`、0 bytes、超過上限的檔案各測一次
- [ ] 伺服器檢查內容、重新命名、限制大小
- [ ] nginx、應用程式、雲端的大小上限一致
- [ ] 上傳失敗可以重試，不用重新選檔案

## 參考資料

- 本篇用 Chromium 159、Express 5、multer 2.5、FastAPI 0.168、.NET 10、AWS SDK 3 在本機測試。雲端儲存用的是本機的 S3 相容伺服器，它不會檢查簽名裡的類型和大小，正式環境要自己再確認一次
- [CORS 完整說明](/frontend/cors)
- [XSS 與 CSRF](/frontend/xss-csrf)
- [Web Worker](/frontend/web-worker)（大檔案的解析放在 Worker 裡）

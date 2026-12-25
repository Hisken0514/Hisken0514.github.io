---
title: VR 網頁串流開發筆記
order: 1
date: 2026-12-17
tags: [vr, webxr, webcodecs, nvenc, av1, h265, h264, websocket, quest, unity, unreal, streaming, latency]
summary: 遊戲引擎算好的畫面在 GPU 上直接用 NVENC 編成 AV1，透過 WebSocket 送到 Quest 瀏覽器，用 WebCodecs 硬體解碼、WebXR 顯示。延遲的瓶頸不是編碼而是「搬資料」，畫面晃動要靠每幀帶時間戳精確對齊頭部姿勢，網路則要從保守的位元率開始自動往上調。
decideTitle: 決策速查：遇到什麼問題先看哪裡？
decide:
  - { q: "延遲太高", a: "畫面有沒有讀回 CPU？改成 GPU 直接編碼" }
  - { q: "要選哪種編碼", a: "Quest 3 用 AV1；Quest 2 只能 H.265" }
  - { q: "轉頭時畫面晃", a: "每幀帶時間戳，用當時的頭部姿勢擺放畫面" }
  - { q: "畫面糊", a: "每眼解析度、拍攝視角、位元率、編碼 preset" }
  - { q: "閃爍、花屏", a: "解碼跟不上時丟整段，等下一個關鍵幀" }
  - { q: "一連上就卡", a: "起始位元率太高，從保守值往上調" }
---

# VR 網頁串流開發筆記

## 一、整體架構

```mermaid
%%{init: {"htmlLabels": false, "flowchart": {"wrappingWidth": 400}}}%%
flowchart TB
  G[遊戲引擎<br/>Unity / Unreal] -- 每眼一台攝影機 --> T[GPU 貼圖]
  T -- CopyResource<br/>不讀回 CPU --> E[NVENC<br/>硬體編碼 AV1]
  E -- 一幀一個封包 --> W[WebSocket]
  W --> D[Quest 瀏覽器<br/>WebCodecs 硬體解碼]
  D --> X[WebXR 顯示]
  X -- 頭部、手把姿勢＋時間戳 --> W
```

| 環節 | 技術 | 負責什麼 |
|---|---|---|
| 算圖 | Unity / Unreal | 每位觀看者兩台攝影機（左右眼） |
| 編碼 | NVIDIA NVENC（自己寫的原生插件） | GPU 上直接把畫面壓成影片串流 |
| 傳輸 | WebSocket | 影像往頭盔送，頭部姿勢往電腦送 |
| 解碼 | WebCodecs（`VideoDecoder`） | 瀏覽器呼叫頭盔的硬體解碼器 |
| 顯示 | WebXR | 把畫面貼到 VR 裡正確的位置 |

> 重點：使用者只要用頭盔的瀏覽器開網址，**不用安裝 App**。Unity 版和 Unreal 版共用同一套網頁和通訊協定。

### 目前的設定

| 項目 | 值 | 說明 |
|---|---|---|
| 編碼 | AV1 | 見第三節 |
| 每眼解析度 | 1536（整張 3072×1536） | 見第五節 |
| 拍攝視角 | 100° | 比頭盔視野稍大一點 |
| fps | 72 | Quest 3 最低的更新率 |
| 位元率 | 起始 20 Mbps，自動 10～40 | 見第六節 |
| 最多人數 | 3 | 每人各自一路編碼 |

### 實測結果（單人、Quest 3、Wi-Fi）

| 項目 | Unity 版 | Unreal 版 |
|---|---|---|
| 丟幀 | 146 秒內 2 秒 | 150 秒內 3 秒 |
| 遊戲 fps | 72 | 72 |
| 位元率 | 20 → 自動升到上限 40 | 20 → 自動升到上限 40 |
| 畫面落後頭部 | 平均 43 ms | 平均約 56 ms |
| 頭盔掉幀 / 對齊率 | 幾乎 0 / 100% | 幾乎 0 / 100% |

延遲判斷標準：**畫面落後頭部 < 70 ms 好、70～100 ms 勉強、> 100 ms 不行**。

## 二、延遲：從 194 ms 降到約 50 ms

### 一開始的做法：用 FFmpeg

```
GPU 畫面 → AsyncGPUReadback 讀回 CPU（每幀 25 MB）
        → 管線送給 FFmpeg 程序
        → FFmpeg 再把畫面送回 GPU 給 NVENC 編碼
        → 從輸出的串流自己切出每一幀
```

量出來的延遲（每眼 1792）：

```
完整來回 194 ms
畫面延遲 166 ms = 讀回 67 + 排隊 9 + 送進編碼器 17 + 純編碼 25 + 切幀等待 28 + 網路 7 + 解碼 7 + 顯示 5
```

### 發現：瓶頸是搬資料，不是編碼

同一張畫面在 **GPU → CPU → 另一個程序 → 又回到 GPU** 之間搬了好幾次。真正在編碼的時間只有 25 ms，搬運和等待加起來卻超過 100 ms。

### 解法：自己寫 NVENC 原生插件，GPU 直接編碼

- 在 render thread 上用 `CopyResource`，把攝影機的貼圖直接複製給 NVENC 的輸入貼圖，**完全不讀回 CPU**
- NVENC 用非同步模式，背景執行緒呼叫 `nvEncLockBitstream` 取結果。**編好一幀就是一個完整封包，不用自己切幀**
- 編碼器忙不過來時**直接丟幀**，不讓延遲累積

| 編碼設定 | 值 | 為什麼 |
|---|---|---|
| Preset | P3 | P1 最快但最糊，P3 畫質好很多，只多 1～2 ms |
| Tuning | Ultra Low Latency | 犧牲一點壓縮率換延遲 |
| 位元率模式 | CBR | 頻寬穩定、好預測 |
| B 幀 | 不用 | B 幀要參考「未來」的畫面，一定會多延遲 |
| VBV 緩衝 | 約一幀 | 不讓編碼器囤積 |
| AQ（自適應量化） | 開 | 細節多的區域分配多一點位元 |

每個參數實際影響多少，見[影片編碼參數](/xr/video-encoding)。

### 改善前後

| 階段 | FFmpeg | NVENC 插件 |
|---|---|---|
| 讀回 CPU | 67 ms | 1～3 ms |
| 排隊＋送進編碼器 | 26 ms | 0 |
| 純編碼 | 25 ms | 5～10 ms |
| 切幀等待 | 28 ms | 0 |

Build 版本實測：**穩定 72 fps，完整來回約 47 ms**。

::: tip 心得
優化前先把延遲**拆成每一段量出來**。直覺會以為「編碼最慢」，量了才知道真正的瓶頸是資料在不同地方之間搬來搬去。
:::

## 三、編碼格式：AV1、H.265、H.264

### 硬體支援

| | H.264 | H.265（HEVC） | AV1 |
|---|---|---|---|
| NVIDIA 編碼 | ✅ | ✅ | ✅ RTX 40 系列以後 |
| Quest 3 / 3S 解碼 | ✅ | ✅ | ✅ |
| Quest 2 解碼 | ✅ | ✅ | ❌ |
| 壓縮效率 | 最差 | 中 | **最好**（同畫質比 H.265 約省 20～30%） |

> Quest 2 不支援 AV1 解碼，要切成 H.265 模式。

### 實測比較（每眼 1536、單人、Quest 3）

| 項目 | H.265 | **AV1** | H.264 |
|---|---|---|---|
| 完整來回延遲 | 47 → 78 → 149 ms（越來越高） | **42～54 ms**（穩定） | — |
| 畫面落後頭部 | — | **平均 43 ms** | 平均 96 ms，最高 165 |
| 位元率 | 一路被降到 20 Mbps | **升到上限並維持** | 被降到下限 10 Mbps |
| 丟幀 | 常常 | 約 1 分鐘 1 幀 | 123 秒內丟 22 秒 |
| 頭盔解碼 | 正常 | 正常 | **跟不上**，幾乎每 5 秒丟一段 |

**結論：用 AV1。**
- Quest 3 的 AV1 硬體解碼**沒有增加延遲**，畫質和頻寬效率又最好
- **H.264 不行的主因是頭盔解碼跟不上**：3072×1536@72 已經接近 H.264 Level 5.2 的上限，解碼器一直來不及，網頁只好整段丟掉等關鍵幀。再加上壓縮效率差，一開始就塞車，畫質也比較糊

::: warning 比較測試要在同一個環境
幾次測試的時間不同，Wi-Fi 狀況也不同，「網路變穩定」不能全部歸功於編碼格式。嚴謹的比較要在同一個環境下切換格式，各跑一分鐘。
不過 H.264「頭盔解碼跟不上」是頭盔端的問題，和網路無關。
:::

### 切換格式時要改的地方

| 設定 | AV1 | H.265 | H.264 |
|---|---|---|---|
| NVENC codec GUID | `NV_ENC_CODEC_AV1_GUID` | `NV_ENC_CODEC_HEVC_GUID` | `NV_ENC_CODEC_H264_GUID` |
| 每個關鍵幀帶序列標頭 | `repeatSeqHdr = 1` | 帶 VPS/SPS/PPS | `repeatSPSPPS = 1` |
| 輸出格式 | `outputAnnexBFormat = 0`（low-overhead OBU，WebCodecs 要這種） | Annex B | Annex B |
| WebCodecs codec 字串 | `av01.0.13M.08` | `hvc1...` | `avc1.640034`（High、Level 5.2） |

- **每個關鍵幀都帶序列標頭**：新加入的觀看者才能從任何一個關鍵幀開始解碼
- 網頁不用改：伺服器在 config 裡告訴網頁用哪個 codec 字串，`VideoDecoder` 依此設定

```js
const decoder = new VideoDecoder({
  output: (frame) => { drawToXR(frame); frame.close() },   // 用完一定要 close，不然會吃光記憶體
  error: (e) => console.error(e),
})
decoder.configure({ codec: config.codec, optimizeForLatency: true })

ws.onmessage = (ev) => {
  const { isKey, timestamp, data } = parsePacket(ev.data)
  decoder.decode(new EncodedVideoChunk({ type: isKey ? 'key' : 'delta', timestamp, data }))
}
```

## 四、轉頭晃動：分五層才解完

VR 串流最難的不是延遲本身，而是**延遲造成的畫面和頭部對不上**。詳細過程見 [VR 串流轉頭時畫面晃動](/pitfalls/vr-stream-head-jitter)。

| 層 | 症狀 | 解法 |
|---|---|---|
| 1 | 轉頭整個畫面晃 | **每幀帶回時間戳**，用算圖當時的頭部姿勢擺放畫面 |
| 2 | 快速轉頭邊緣黑 | **Overscan**：拍比視野稍大的角度 |
| 3 | 近處物體跟著頭飄 | **6DoF**：連頭的位置也追蹤 |
| 4 | 一頓一頓 | 遊戲 fps 固定成和串流一樣，**每個遊戲幀都編碼** |
| 5 | 還是一頓一頓 | 編輯器 fps 不夠，**改用 Build 版本測試** |

::: tip 先看數字再改
網頁每 5 秒回報「對齊診斷」：精確對齊比例、畫面落後時間、頭盔掉幀、貼圖上傳耗時。
有數字才知道改了有沒有用，不要用感覺猜。
:::

## 五、畫質

| 原因 | 解法 |
|---|---|
| 為了降延遲把每眼解析度降到 1024 / 1280 | GPU 直接編碼後延遲夠低，提高到 **1536** |
| NVENC P1（最快但最糊） | 改 **P3 + AQ**，只多 1～2 ms |
| WebXR 畫布預設比面板解析度低 | `framebufferScaleFactor` 用原生倍率、關閉 `fixedFoveation` |
| 拍攝視角太大（120° / 110°），每度分到的像素變少 | 降到 **100°**（Quest 3 實際視野約 100° 多一點；有 6DoF 和精確對齊後邊緣不會黑） |
| 位元率太低，動起來細節被壓掉 | 起始 20 Mbps，讓自動調整往上找 |
| 自動位元率太敏感，一路降到 10 Mbps | 改成「一秒丟 2 幀以上，或持續排隊到 3」才算塞車 |

> Quest 3 每眼面板約 2064×2208，WebXR 畫布每眼約 1680×1760。串流每眼 1280 時頭盔要放大約 1.4 倍，這是「糊」最大的來源。

```js
const session = await navigator.xr.requestSession('immersive-vr', {
  optionalFeatures: ['local-floor', 'hand-tracking'],   // 手部追蹤要先宣告才拿得到
})
// 優先用有地板高度的參考空間，不支援才退回 local
const refSpace = await session.requestReferenceSpace('local-floor')
  .catch(() => session.requestReferenceSpace('local'))

const layer = new XRWebGLLayer(session, gl, {
  framebufferScaleFactor: XRWebGLLayer.getNativeFramebufferScaleFactor(session),
})
layer.fixedFoveation = 0   // 關閉注視點渲染，邊緣也維持清晰
```

### 解析度不能無限往上加

每眼 1792（3584×1792@72）已經接近 Quest 的解碼上限，會開始閃爍、花屏。**每眼 1536 是目前畫質和穩定性的平衡點**。

## 六、網路與位元率

### Wi-Fi 頻寬不是固定值

同一台電腦、同一個頭盔，有時只撐得住 20～25 Mbps，有時能穩定跑 60 Mbps，會隨干擾和其他裝置變動。

每多排隊一幀，延遲就多約 14 ms（72 fps 一幀約 13.9 ms）。延遲越高，轉頭時近處物體的誤差越大。

### 起始位元率要保守

| 起始位元率 | 結果 |
|---|---|
| 25 Mbps | 一連上就塞車，被降到 10，延遲最高 291 ms，中途斷線一次 |
| 15 Mbps | 0 次丟幀，一路自動升到 24 |
| 20 Mbps | 150 秒丟 3 秒，一路升到上限 40 |

**原因**：自動調整的規則是「偵測到塞車才降、每次降一點」，往上則要「連續 15 秒順暢才加 3 Mbps」。

- 起始值**太高**：先塞車一段時間（排隊 → 延遲飆高 → 丟幀）才慢慢降下來
- 起始值**保守**：每一步都確認網路撐得住才加

```mermaid
%%{init: {"htmlLabels": false, "flowchart": {"wrappingWidth": 400}}}%%
flowchart LR
  A[起始 20 Mbps] --> B{過去 1 秒<br/>丟 2 幀以上<br/>或排隊到 3？}
  B -- 是 --> C[降一點]
  B -- 否 --> D{連續 15 秒都順？}
  D -- 是 --> E[加 3 Mbps<br/>最多 40]
  D -- 否 --> B
  C --> B
  E --> B
```

### 最有效的改善

- **電腦改用有線網路**
- **頭盔連 5 / 6 GHz Wi-Fi，和路由器在同一個房間**
- 防火牆本身不會造成卡頓；SSL 檢查、防毒軟體的網路防護才會
- 公司網路常有**多層 NAT**，連接埠轉發要每一層都設定，實際上很難做到。要對外測試，改用通道服務（Cloudflare Tunnel、Tailscale）

## 七、多人模式

- 編碼插件支援最多 8 路獨立編碼器，每位觀看者有自己的：
  - 角色（控制器、頭、身體、雙手）
  - 左右眼攝影機
  - 編碼器和位元率
- 自己的頭在算圖前隱藏、算完再恢復，所以看不到自己的頭，但看得到自己的身體和手
- 網頁每幀送一個訊息：頭、雙手姿勢、扳機、握把、按鈕、手指關節，都帶同一個時間戳

### 座標轉換：WebXR → Unity

WebXR 是右手座標系（-Z 朝前），Unity 是左手座標系：

```
位置：   (x, y, z)    → (x, y, -z)
四元數： (x, y, z, w) → (-x, -y, z, w)
```

### 房間尺度移動

每幀把角色控制器移到頭的水平位置，追蹤空間反向移動同樣距離。頭永遠在碰撞體正上方，使用者實際走動撞到牆時，畫面也不會穿牆。

### 成本

每多 1 人就要：多畫一次左右眼、多一路編碼、多 20～40 Mbps 上傳頻寬。**目前只實測過 1 人**，多人的顯卡和頻寬負擔還沒量。

## 八、對外部署

### 透過網際網路不會比區域網路更順

區域網路已經是最好的情況。走網際網路延遲會增加，頻寬受雙方網路限制。

目前用 WebSocket（TCP），**掉一個封包就要停下來重送**，後面的資料都要等，比較容易卡頓。長期要改用 UDP 類的傳輸（[WebRTC](/xr/webrtc-basics)、WebTransport）。

### 放到 nginx 後面

網頁的 WebSocket 位址寫成 `location.host + '/ws'`：
- ✅ 沒有寫死 port，可以放在 nginx 後面走 443
- ⚠️ 路徑固定是 `/ws`，放在子路徑（`https://example.com/vr/`）時會連到 `/ws` 而不是 `/vr/ws`

```nginx
location / {
    proxy_pass https://127.0.0.1:8090;
    proxy_ssl_verify off;                    # 後端是自簽憑證
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;  # WebSocket 升級
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_buffering off;                     # 給 SSE、串流 HTTP 用的，WebSocket 不受影響
    proxy_read_timeout 3600s;                # 預設 60 秒，玩一陣子就會斷
    proxy_send_timeout 3600s;
}
```

| 問題 | 症狀 |
|---|---|
| 沒設 `Upgrade` / `Connection` | 網頁打得開，但沒有畫面 |
| 改用 SSE 或串流 HTTP 時，`proxy_buffering` 沒關 | 資料積著不送，最後才一次收到 |
| 逾時用預設 60 秒 | 玩一陣子就斷線 |
| 防火牆 / WAF 擋 WebSocket、限連線時間 | 隨機斷線、被限速 |
| 主機上傳頻寬不夠 | 位元率一直被降 |
| 觀看者在公司 / 學校，proxy 擋 WebSocket | 某些地方連不上 |

其他：
- **WebXR 必須在安全連線下才能用**，正式網站要有效的 HTTPS 憑證
- 要加**登入驗證**，不然任何人拿到網址都能連進來操作

### 主機規格（推估，尚未多人實測）

| 項目 | 單人測試（筆電） | 3 人建議 |
|---|---|---|
| 顯卡 | RTX 50 系列筆電 GPU | RTX 4070 / 5070 以上的桌機卡 |
| CPU | 一般筆電 CPU | 8 核心以上 |
| 記憶體 | 16 GB | 32 GB |
| 網路 | Wi-Fi | **有線**，上傳 300 Mbps 以上 |

- 消費級顯卡有**同時編碼路數的限制**，人更多時要考慮專業卡
- 長時間當伺服器不建議用筆電，會過熱降頻
- 先讓 2～3 個裝置同時連，看遊戲能不能維持 72 fps，以及工作管理員裡 GPU 的「3D」和「Video Encode」使用率，再決定要不要升級

## 九、Unity 的 GC 卡頓

Profiler 上出現大量 33～66 ms 的尖峰，原因是**每幀都在配置新的記憶體**：
- 每幀 `new byte[]` 存編碼結果；關鍵幀超過 85 KB，進入大型物件堆積（LOH），回收時整個 Unity 停住
- OnGUI 每次 `new GUIStyle`、重組字串

解法：
- 封包改用**緩衝區池**：依 2 的次方分組，用參考計數，送完才還回池
- WebSocket 標頭用 `[ThreadStatic]` 的陣列重複使用
- OnGUI 的樣式只建立一次，文字每 0.25 秒才更新

改完後 GC 幾乎為 0，尖峰消失。

## 十、還沒做 / 可以再改善

- [ ] 同一個網路環境下嚴謹比較 AV1 / H.265
- [ ] 多人模式實測（2～3 人的顯卡負擔、每人頻寬）
- [ ] 電腦改有線網路
- [ ] 深度重投影：同時送深度圖，進一步降低轉頭時近處物體的誤差
- [ ] 網路模擬測試（用 clumsy 模擬延遲、掉封包）
- [ ] 真實網際網路測試（通道服務＋手機熱點）
- [ ] 對外公開：正式憑證、登入驗證、WebSocket 子路徑、改用 UDP 傳輸、雲端 GPU

## 參考資料

- [MDN：WebCodecs API](https://developer.mozilla.org/en-US/docs/Web/API/WebCodecs_API)
- [MDN：WebXR Device API](https://developer.mozilla.org/en-US/docs/Web/API/WebXR_Device_API)
- [NVIDIA Video Codec SDK](https://developer.nvidia.com/video-codec-sdk)
- [VR 串流轉頭時畫面晃動](/pitfalls/vr-stream-head-jitter)
- [Quest 瀏覽器的 WebXR 地雷](/pitfalls/webxr-quest-browser)
- [遊戲引擎原生插件拿不到 D3D11 裝置](/pitfalls/native-plugin-d3d11)
- [串流畫面閃爍、花屏](/pitfalls/video-stream-artifacts)
- [nginx 安裝與反向代理基礎](/devops/nginx-basics)
- [WebCodecs 基礎](/xr/webcodecs-basics)、[WebXR 基礎](/xr/webxr-basics)、[3D 數學](/wasm/3d-math)

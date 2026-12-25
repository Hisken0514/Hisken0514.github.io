---
title: 串流畫面閃爍、花屏
date: 2026-12-17
tags: [webcodecs, video, keyframe, idr, decode, av1, h264, streaming]
summary: 影片的大部分幀只記錄「和前一幀的差異」，丟掉其中一幀，後面參考它的幀都會花掉。解碼跟不上時要丟掉整段、等下一個關鍵幀（伺服器可以馬上補一個）；解析度太接近頭盔解碼上限也會閃爍。
---

# 串流畫面閃爍、花屏

::: danger 問題
用 WebCodecs 在 Quest 瀏覽器解碼串流畫面，出現：

1. 畫面偶爾**閃爍**
2. 出現一塊一塊的**馬賽克、花屏**，要等一陣子才恢復
3. 剛連線時，日誌顯示「收到 N 幀但沒有解出畫面」
:::

## 環境

- 伺服器：NVENC 編碼 AV1 / H.265 / H.264，透過 WebSocket 傳送
- 網頁：WebCodecs `VideoDecoder` 硬體解碼
- Quest 3，3072×1536 以上、72 fps

## 原因

### 影片幀是互相參考的

| 幀類型 | 內容 | 大小 |
|---|---|---|
| **關鍵幀**（I 幀 / IDR） | 完整的一張畫面，可以單獨解碼 | 大 |
| **P 幀** | 只記錄和前一幀的差異 | 小 |

```
I  P  P  P  P  P  P  I  P  P ...
│  └──┴──┴──┴──┴──┘  │
│   每一幀都依賴前一幀  │
└ 可以從這裡開始解碼    └ 下一個可以重新開始的點
```

**中間任何一幀不見了，後面的 P 幀就會參考到錯誤的畫面**，誤差一路累積成花屏，直到下一個關鍵幀才恢復。

### 原因 1：解碼跟不上時只跳過一幀

網頁發現解碼佇列太長時，為了追上進度**只丟掉一幀**。下一幀參考不到被丟掉的那幀，就花掉了。

### 原因 2：解析度太接近頭盔的解碼上限

每眼 1792（3584×1792@72）接近 Quest 的硬體解碼上限，解碼器偶爾跟不上，就閃爍。

H.264 在 3072×1536@72 也接近 Level 5.2 的上限，解碼一直跟不上。

### 原因 3：剛連線時從中間開始

新的觀看者連進來時，收到的第一幀很可能是 P 幀，前面沒有關鍵幀可以參考，解不出來。

## 解法

### 1. 要丟就丟整段，等下一個關鍵幀

```js
let waitingForKey = false

function onPacket({ isKey, timestamp, data }) {
  // 解碼器塞車：丟掉這一整段，請伺服器馬上送關鍵幀
  if (decoder.decodeQueueSize > 2 && !isKey) {
    if (!waitingForKey) ws.send(JSON.stringify({ t: 'forceIdr' }))
    waitingForKey = true
  }

  if (waitingForKey) {
    if (!isKey) return            // 不是關鍵幀就丟掉
    waitingForKey = false         // 等到了，從這裡重新開始
  }

  decoder.decode(new EncodedVideoChunk({ type: isKey ? 'key' : 'delta', timestamp, data }))
}
```

伺服器收到 `forceIdr` 後，讓編碼器**下一幀馬上產生關鍵幀**（NVENC 的 `NV_ENC_PIC_FLAG_FORCEIDR`），不用等固定的關鍵幀間隔。

### 2. 每個關鍵幀都帶序列標頭

讓新觀看者可以從任何一個關鍵幀開始解碼：

| 格式 | NVENC 設定 |
|---|---|
| AV1 | `repeatSeqHdr = 1` |
| H.264 | `repeatSPSPPS = 1` |

判斷是不是關鍵幀時，除了看 `pictureType`，AV1 也可以檢查封包裡有沒有 Sequence Header OBU（type 1）。

### 3. 解析度留餘裕

每眼從 1792 降回 **1536**，閃爍就消失了。編碼格式也改用 AV1：壓縮效率好，同樣頻寬可以給更好的畫質。

### 4. 剛連線時解碼器會自動重建

剛連線時「收到 N 幀但沒解出畫面」，網頁會自動重建解碼器、等下一個關鍵幀，屬於正常的自我修復。只要很快恢復就不用處理。

::: tip 下次怎麼避免
- **永遠不要只丟一幀**：要丟就丟到下一個關鍵幀，並請伺服器馬上補一個
- 每個關鍵幀都帶序列標頭（SPS/PPS、Sequence Header）
- 解析度和 fps 不要貼著硬體解碼上限，留一點餘裕
- `VideoFrame` 用完一定要 `close()`，不然解碼器會因為記憶體不足而卡住
:::

## 參考資料

- [MDN：VideoDecoder](https://developer.mozilla.org/en-US/docs/Web/API/VideoDecoder)
- [MDN：EncodedVideoChunk](https://developer.mozilla.org/en-US/docs/Web/API/EncodedVideoChunk)
- [NVIDIA Video Codec SDK](https://developer.nvidia.com/video-codec-sdk)
- [VR 網頁串流開發筆記](/xr/vr-web-streaming)
- [WebCodecs 基礎](/xr/webcodecs-basics)（關鍵幀、解碼佇列、`close()`）

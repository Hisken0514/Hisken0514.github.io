---
title: Quest 瀏覽器的 WebXR 地雷
date: 2026-12-17
tags: [webxr, quest, meta, vr, hand-tracking, reference-space, framerate]
summary: 在 Quest 瀏覽器寫 WebXR，updateTargetFrameRate 的 Promise 可能永遠不回來，await 它會讓後面的初始化全部卡住；地板高度要要求 local-floor、手部追蹤要先宣告，畫布要用原生解析度才不會糊。
---

# Quest 瀏覽器的 WebXR 地雷

::: danger 問題
在 Quest 3 的瀏覽器開發 WebXR 頁面，陸續遇到：

1. 按「進入 VR」後**全黑**，什麼都沒出現，也沒有錯誤訊息
2. 想把頭盔降到 63 fps 配合遊戲，設定沒有效果
3. 進 VR 後身體高度不對，像是坐在地板上
4. 拿不到手指關節的資料
5. 畫面比預期糊
:::

## 環境

- Quest 3 內建瀏覽器
- WebXR `immersive-vr`，WebGL 繪製

## 原因與解法

### 1. await updateTargetFrameRate() 永遠不回來 → 全黑

**原因**：在初始化流程裡寫了：

```js
await session.updateTargetFrameRate(72)
// ↓ 下面全部沒有執行
setupLayers()
session.requestAnimationFrame(onXRFrame)
```

這個 Promise 在 Quest 上有時**永遠不會 resolve**，後面設定畫布、開始繪製的程式都沒跑到，所以畫面全黑，也不會丟出錯誤。

**解法**：不要 await，讓它在背景處理：

```js
session.updateTargetFrameRate?.(72)
  .then(() => console.log('更新率已設定'))
  .catch((e) => console.warn('無法設定更新率', e))

setupLayers()                              // 不受影響，照常執行
session.requestAnimationFrame(onXRFrame)
```

::: tip 通用原則
初始化流程裡，**不是必要的設定不要 await**。卡住的話整個流程都會停在那裡，又沒有錯誤可以看。
:::

### 2. 無法把頭盔降到 72 Hz 以下

**原因**：Quest 3 支援的最低更新率就是 **72 Hz**。

```js
console.log(session.supportedFrameRates)   // 看支援哪些更新率
```

**解法**：不是降低頭盔，而是讓遊戲端跑到 72 fps（用 Build 版本，不要在編輯器裡跑）。

### 3. 身體高度不對

**原因**：預設的 `local` 參考空間，原點在進入 VR 時頭的位置，**沒有地板高度**。

**解法**：要求 `local-floor`，原點會在地板上；不支援時才退回 `local`：

```js
const session = await navigator.xr.requestSession('immersive-vr', {
  optionalFeatures: ['local-floor', 'hand-tracking'],
})
const refSpace = await session.requestReferenceSpace('local-floor')
  .catch(() => session.requestReferenceSpace('local'))
```

| 參考空間 | 原點 | 適合 |
|---|---|---|
| `viewer` | 頭的位置，跟著頭動 | HUD |
| `local` | 進入時頭的位置 | 坐著的體驗 |
| `local-floor` | 進入時的位置，但 y = 地板 | **站著的體驗** |
| `bounded-floor` | 使用者設定的遊玩區域 | 房間尺度 |

### 4. 拿不到手指關節

**原因**：手部追蹤要在 `requestSession` 時先宣告。

**解法**：

```js
optionalFeatures: ['hand-tracking']

// 之後在每一幀
for (const source of session.inputSources) {
  if (source.hand) {
    const tip = frame.getJointPose(source.hand.get('index-finger-tip'), refSpace)
  }
}
```

### 5. 畫面糊

**原因**：WebXR 畫布的預設解析度比面板低，而且 Quest 預設開啟注視點渲染（邊緣解析度更低）。

**解法**：

```js
const layer = new XRWebGLLayer(session, gl, {
  framebufferScaleFactor: XRWebGLLayer.getNativeFramebufferScaleFactor(session),
})
layer.fixedFoveation = 0      // 關閉注視點渲染
session.updateRenderState({ baseLayer: layer })
```

> 解析度越高，GPU 負擔越大。這次是顯示串流畫面，繪製很輕，所以可以用原生解析度。

### 6.（附帶）網頁程式寫在 C# 字串裡

這次的網頁是用 C# 的 `@"..."` 逐字字串內嵌在程式裡。網頁 JavaScript 裡只要用到雙引號，C# 就會編譯失敗。

**解法**：網頁程式**只用單引號**；或者把網頁放成獨立的 `.html` 檔，執行時再讀取。

::: tip 下次怎麼避免
- 初始化流程裡，非必要的 Promise 用 `.then()`，不要 await
- `requestSession` 時一次宣告好需要的功能（`local-floor`、`hand-tracking`）
- 參考空間用 `local-floor`，失敗才退回 `local`
- 一開始就設定 `framebufferScaleFactor`，不要等覺得糊才找原因
:::

## 參考資料

- [MDN：XRSession.updateTargetFrameRate()](https://developer.mozilla.org/en-US/docs/Web/API/XRSession/updateTargetFrameRate)
- [MDN：XRReferenceSpace](https://developer.mozilla.org/en-US/docs/Web/API/XRReferenceSpace)
- [MDN：XRWebGLLayer](https://developer.mozilla.org/en-US/docs/Web/API/XRWebGLLayer)
- [VR 網頁串流開發筆記](/xr/vr-web-streaming)
- [WebXR 基礎](/xr/webxr-basics)（從頭寫一個可以伸手抓東西的 VR 網頁）

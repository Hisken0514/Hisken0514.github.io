---
title: FFmpeg 常用指令：轉檔、剪接、壓縮給網頁用
date: 2026-12-25
order: 8
tags: [ffmpeg, ffprobe, video, audio, mp4, gif, hls, subtitle, faststart, convert]
summary: FFmpeg 的指令就是「輸入 → 處理 → 輸出」。先分清楚只是換個外殼（-c copy，幾秒完成、畫質不變）還是要重新編碼；給網頁用的 mp4 一定要加 -pix_fmt yuv420p 和 -movflags +faststart。
decideTitle: 決策速查：我想做什麼？
decide:
  - { q: "看影片的格式、長度、解析度", a: "ffprobe 檔案" }
  - { q: "mkv 換成 mp4，畫質不變", a: "-c copy" }
  - { q: "剪一段，不在乎差一兩秒", a: "-ss 開始 -i 檔案 -t 長度 -c copy" }
  - { q: "放在網站上播", a: "H.264 + yuv420p + faststart" }
  - { q: "把 GIF 換掉", a: "無聲的 mp4，小 30 倍以上" }
---

# FFmpeg 常用指令：轉檔、剪接、壓縮給網頁用

## 一、指令的格式

```bash
ffmpeg [輸入的選項] -i 輸入檔 [輸出的選項] 輸出檔
```

**選項的位置有差**：放在 `-i` 前面是對輸入，後面是對輸出。輸出檔存在時會問要不要覆蓋，加 `-y` 直接覆蓋。

先看檔案裡有什麼：

```bash
ffprobe -v error -show_entries \
  format=duration,bit_rate:stream=codec_type,codec_name,width,height,pix_fmt,r_frame_rate \
  -of json in.mp4
```

```
video  h264  1280x720  yuv420p  30/1
audio  aac
長度   12.0 秒，1.4 Mbps
```

## 二、先分清楚：外殼和內容

| | 是什麼 | 例子 |
|---|---|---|
| 容器（外殼） | 把影像、聲音、字幕包在一起 | mp4、mkv、mov、webm |
| 編碼（內容） | 影像、聲音怎麼壓縮 | H.264、H.265、AV1、AAC、Opus |

只換外殼不用重新壓縮，幾秒就好，畫質完全一樣：

```bash
ffmpeg -i in.mkv -c copy out.mp4
```

| 需要重新編碼的情況 | 可以 `-c copy` 的情況 |
|---|---|
| 改解析度、fps、位元率 | 換容器 |
| 加字幕（燒進畫面）、浮水印 | 剪掉頭尾（不要求精確） |
| 精確到某一幀的剪接 | 抽出聲音、換掉聲音 |

## 三、壓縮給網頁用

```bash
ffmpeg -i in.mov -c:v libx264 -preset slow -crf 23 -pix_fmt yuv420p \
  -vf "scale=-2:720" -movflags +faststart -c:a aac -b:a 128k out.mp4
```

| 選項 | 為什麼需要 |
|---|---|
| `-crf 23` | 控制畫質，數字越小越清楚、檔案越大（見[影片編碼參數](/xr/video-encoding)） |
| `-pix_fmt yuv420p` | 來源是螢幕錄影、PNG 序列時，會自動變成 `yuv444p`，**很多瀏覽器和手機播不出來** |
| `-movflags +faststart` | 把索引搬到檔案最前面，可以邊下載邊播 |
| `scale=-2:720` | 高度 720，寬度依比例算，而且保證是偶數 |

`faststart` 的差別看得到。mp4 的索引叫 `moov`，預設寫在最後面，瀏覽器要先把整個檔案抓完才知道怎麼播：

```
預設：          ftyp  free  mdat（影像資料）  moov（索引）
+faststart：    ftyp  moov（索引）  free  mdat（影像資料）
```

已經做好的檔案不用重壓，補上就好：

```bash
ffmpeg -i in.mp4 -c copy -movflags +faststart out.mp4
```

網頁上這樣放，自動播放一定要 `muted`，iPhone 還要 `playsinline`：

```html
<video src="demo.mp4" poster="thumb.jpg" autoplay muted loop playsinline></video>
```

### 不要用 GIF

同一段 3 秒、寬 480、12 fps 的畫面：

| 格式 | 大小 |
|---|---|
| GIF | 3,358 KB |
| 動態 WebP | 549 KB |
| **mp4（H.264）** | **93 KB** |

只有不能放影片的地方（例如某些聊天軟體、README）才用 GIF。非用不可時，先產生調色盤，顏色才不會一塊一塊的：

```bash
ffmpeg -ss 1 -t 3 -i in.mp4 \
  -vf "fps=12,scale=480:-1:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse" out.gif
```

## 四、剪接

```bash
# 快：不重新編碼
ffmpeg -ss 00:00:03.5 -i in.mp4 -t 2 -c copy cut.mp4

# 精確：重新編碼
ffmpeg -ss 00:00:03.5 -i in.mp4 -t 2 -c:v libx264 -crf 20 -c:a aac cut.mp4
```

`-c copy` 只能從**關鍵幀**開始。上面這段要從 3.5 秒剪，前一個關鍵幀在 2 秒，所以檔案裡其實多帶了 1.5 秒：

| | 檔案裡的幀數 | 大小 |
|---|---|---|
| `-c copy` | 107 | 746 KB |
| 重新編碼 | 60（剛好 2 秒） | 437 KB |

播放器通常會跳過多出來的部分，但有些會停格或黑畫面一下。要上傳、要再剪的檔案就重新編碼。

接起來（每個檔案的編碼、解析度、fps 都要一樣）：

```bash
printf "file 'a.mp4'\nfile 'b.mp4'\n" > list.txt
ffmpeg -f concat -safe 0 -i list.txt -c copy joined.mp4
```

規格不同的檔案，要先各自重新編碼成一樣的再接。

## 五、圖片

```bash
ffmpeg -ss 5.5 -i in.mp4 -frames:v 1 -q:v 2 thumb.jpg                  # 抽一張當封面
ffmpeg -i in.mp4 -vf "fps=1/3,scale=320:-1,tile=4x1" -frames:v 1 sheet.jpg   # 每 3 秒一張，拼成縮圖牆
ffmpeg -i in.mp4 frames/%04d.png                                        # 全部拆成圖片

# 圖片合成影片：-framerate 要寫在 -i 前面
ffmpeg -framerate 30 -i frames/%04d.png -c:v libx264 -crf 18 -pix_fmt yuv420p out.mp4
```

## 六、聲音

```bash
ffmpeg -i in.mp4 -vn -c:a copy audio.m4a                  # 抽出聲音，不重新壓縮
ffmpeg -i in.mp4 -an -c:v copy silent.mp4                 # 拿掉聲音
ffmpeg -i in.mp4 -vn -ac 1 -ar 16000 speech.wav           # 語音辨識常用的格式：單聲道 16 kHz

# 音量調到一般網路影片的大小
ffmpeg -i in.mp4 -c:v copy -af loudnorm=I=-16:TP=-1.5 -c:a aac out.mp4

# 找出沒聲音的段落（低於 -40 dB、超過 0.5 秒）
ffmpeg -i in.mp4 -af silencedetect=n=-40dB:d=0.5 -f null -
```

## 七、字幕

```bash
# 軟字幕：可以開關，不用重新編碼
ffmpeg -i in.mp4 -i sub.srt -c copy -c:s mov_text out.mp4

# 硬字幕：燒進畫面，任何播放器都看得到
ffmpeg -i in.mp4 -vf "subtitles=sub.srt:force_style='FontName=Noto Sans CJK TC,FontSize=22'" \
  -c:v libx264 -crf 20 -c:a copy out.mp4
```

中文變成方框，是系統沒有中文字型。Docker 映像裡特別常見，要另外裝 `fonts-noto-cjk`。`srt` 檔要存成 UTF-8。

## 八、分段串流（HLS）

長影片整個放在網站上，使用者跳到後面時要重新下載很多。切成小段，播放器只抓需要的：

```bash
ffmpeg -i in.mp4 -c:v libx264 -g 60 -sc_threshold 0 -c:a aac \
  -f hls -hls_time 2 -hls_playlist_type vod \
  -hls_segment_filename 'hls/%03d.ts' hls/index.m3u8
```

`-g 60` 是每 2 秒一個關鍵幀（30 fps），要和 `-hls_time 2` 對得上，不然切不準。Safari 直接支援；要每個瀏覽器都穩定能播，用 `hls.js` 這個套件。

## 九、測試用的影片和其他小技巧

```bash
# 產生一段測試影片（彩色圖案＋嗶聲），不用到處找素材
ffmpeg -f lavfi -i testsrc2=size=1280x720:rate=30 -f lavfi -i sine=frequency=1000 \
  -t 10 -c:v libx264 -pix_fmt yuv420p -c:a aac test.mp4

ffmpeg -i in.mp4 -vf "setpts=PTS/2" -af "atempo=2" fast.mp4      # 兩倍速
ffmpeg -hide_banner -encoders | grep -E "264|265|av1"            # 有哪些編碼器可用
for f in *.mov; do ffmpeg -i "$f" -c:v libx264 -crf 23 -pix_fmt yuv420p "${f%.mov}.mp4"; done
```

## 十、常見錯誤

| 訊息、狀況 | 原因 | 解法 |
|---|---|---|
| `width not divisible by 2` | H.264 的寬高要是偶數 | `scale=-2:720` |
| 做好的影片在手機、瀏覽器是黑的 | `yuv444p` 或 H.265 | 加 `-pix_fmt yuv420p`，改用 H.264 |
| 網頁上要等很久才開始播 | 索引在檔案最後面 | `-movflags +faststart` |
| 剪出來的開頭停格 | `-c copy` 只能從關鍵幀開始 | 重新編碼 |
| 迴圈只處理了一個檔案就停 | FFmpeg 把後面的檔名當成鍵盤輸入讀走 | `while read` 迴圈裡加 `-nostdin` |
| 在伺服器上跑，把 CPU 吃滿 | 預設用全部核心 | `-threads 2`，或用 `nice` 執行 |

::: warning 處理使用者上傳的檔案
FFmpeg 支援非常多格式，過去出過不少漏洞，檔案也可能指向內部網址。後端要處理別人上傳的影片時，放在獨立的容器裡執行、不給網路，並限制時間和記憶體，再丟進[佇列](/database/job-queue)慢慢處理。
:::

## 參考資料

- 本篇的指令都用 FFmpeg 6.1 執行過，大小是同一段測試影片的結果
- [影片編碼參數](/xr/video-encoding)
- [WebCodecs 基礎](/xr/webcodecs-basics)（在瀏覽器裡自己編碼、解碼）
- [背景工作與佇列](/database/job-queue)

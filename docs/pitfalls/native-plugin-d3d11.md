---
title: 遊戲引擎原生插件拿不到 D3D11 裝置
date: 2026-12-17
tags: [unity, unreal, native-plugin, d3d11, d3d12, nvenc, dll, visual-studio]
summary: 自己寫的 C++ 原生插件（例如 NVENC 編碼）通常只支援 Direct3D 11，但 Unity 6 和很多 Unreal 專案預設用 D3D12；Unity 要在 Player 設定改 Graphics API，Unreal 用啟動參數 -dx11。另外 Unity 載入的 DLL 不會釋放，改插件前一定要先關掉 Unity。
---

# 遊戲引擎原生插件拿不到 D3D11 裝置

::: danger 問題
寫了一個 C++ 原生插件，在 GPU 上直接用 NVENC 編碼畫面，接到遊戲引擎時遇到一連串問題：

**Unity**
1. 編譯插件時找不到 `windows.h`
2. 編譯腳本報錯，找不到 `vswhere`
3. 插件拿不到 D3D 裝置，編碼器建立失敗
4. 重新編譯後，複製 DLL 到專案時失敗（檔案被鎖住）

**Unreal**
5. 直接雙擊 exe 啟動，畫面卡在初始畫面，其他裝置連不上串流伺服器
6. 在 `Saved/Config` 放的設定覆寫，第一次有效，之後就失效
7. 筆電日誌寫 `GPU: Intel(R) Graphics`，以為用錯顯卡
:::

## 環境

- Windows、Visual Studio、NVIDIA 顯卡
- Unity 6 / Unreal Engine 5
- 原生插件透過 `ID3D11Device` 和 `CopyResource` 把貼圖交給 NVENC

## 原因與解法

### 1. 找不到 windows.h

**原因**：Visual Studio 只裝了 C++ 編譯器，沒有裝 Windows SDK。

**解法**：打開 Visual Studio Installer → 修改 → 加裝 **Windows 11 SDK**。

### 2. vcvars 找不到 vswhere

**原因**：用命令列編譯時要先執行 `vcvars64.bat` 設定環境，它會呼叫 `vswhere.exe`，但 PATH 裡沒有 Visual Studio Installer 的資料夾。

**解法**：在編譯腳本裡先把 Installer 加進 PATH：

```powershell
$env:PATH = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer;" + $env:PATH
$vs = & vswhere -latest -property installationPath
cmd /c "`"$vs\VC\Auxiliary\Build\vcvars64.bat`" && cl /LD /O2 NvencPlugin.cpp ..."
```

### 3. 插件拿不到 D3D11 裝置

**原因**：Unity 6 預設的 Graphics API 是 **Direct3D 12**，插件是用 D3D11 寫的，向 Unity 要 D3D11 裝置時拿到的是空的。

**解法**：Project Settings → Player → Other Settings → Graphics APIs for Windows：
- 取消勾選 Auto Graphics API
- 把 **Direct3D11** 移到最上面（或刪掉 Direct3D12）
- **要重新開 Unity** 才會生效

```cpp
// 插件裡最好先檢查目前的 API，不對就明確報錯
static void UNITY_INTERFACE_API OnGraphicsDeviceEvent(UnityGfxDeviceEventType type) {
  if (type == kUnityGfxDeviceEventInitialize) {
    auto renderer = s_Graphics->GetRenderer();
    if (renderer != kUnityGfxRendererD3D11) {
      Log("目前不是 Direct3D 11，NVENC 插件無法啟動");
      return;
    }
    s_Device = s_UnityInterfaces->Get<IUnityGraphicsD3D11>()->GetDevice();
  }
}
```

### 4. DLL 被鎖住，複製失敗

**原因**：Unity 編輯器載入原生 DLL 之後**不會釋放**，直到 Unity 關閉。而且 Unity 剛關掉時程序還在結束中，DLL 仍然被鎖住。

**解法**：
- **改插件之前一定要先關掉 Unity**
- 關掉後**等幾秒**再複製
- 編譯腳本可以先檢查 Unity 程序是否還在：

```powershell
while (Get-Process Unity -ErrorAction SilentlyContinue) { Start-Sleep 1 }
Copy-Item build\NvencPlugin.dll Assets\Plugins\x86_64\ -Force
```

### 5. Unreal 雙擊 exe 卡在初始畫面

**原因**：專案預設 RHI 是 **D3D12**（給 PCVR、可變速率著色用）。插件判斷目前不是 D3D11 就**不啟動串流伺服器**；D3D12 下還出現大量 PSO 建立失敗，幾乎不出幀。日誌裡會有「目前是 D3D12，串流需要 Direct3D 11」。

**解法**：用批次檔帶參數啟動：

```bat
@echo off
start "" "%~dp0MyGame.exe" -dx11 -nohmd -windowed
```

| 參數 | 作用 |
|---|---|
| `-dx11` | 強制用 Direct3D 11 |
| `-nohmd` | 不啟用本機的 VR 頭盔（畫面是串流出去的，不是接在電腦上） |
| `-windowed` | 視窗模式 |

### 6. Saved/Config 的設定覆寫會消失

**原因**：在 `Saved/Config/Windows/Game.ini` 放覆寫，第一次有效。但 Unreal 關閉時會整理設定檔，把這個檔案刪掉了。

**解法**：改用啟動參數覆寫，不用重新打包：

```bat
MyGame.exe -dx11 -nohmd -ini:Game:[/Script/WebStream.WebStreamSubsystem]:Bitrate=20,Fps=72
```

### 7. 筆電雙顯卡，日誌寫 Intel

**原因**：日誌開頭那行 `GPU:` 只是系統的主顯卡。D3D11 實際選到哪張卡，要看建立裝置之後的結果。

**解法**：看插件自己印的「NVENC 建立完成」這行。NVENC 只能在 NVIDIA 顯卡上建立，有這行就代表選對了。必要時在 Windows 的「圖形設定」把遊戲 exe 指定為「高效能」。

::: tip 下次怎麼避免
- 原生插件**一開始就檢查 Graphics API**，不對就明確印出原因，不要默默失敗
- Unity 改插件的流程固定成：**關 Unity → 等幾秒 → 編譯 → 複製 → 開 Unity**
- Unreal 的啟動參數和設定覆寫寫在批次檔裡，**一律用批次檔啟動**
- 編譯腳本自己處理環境（PATH、vcvars），不要依賴手動開的開發者命令提示字元
:::

## 參考資料

- [Unity：Low-level native plug-in interface](https://docs.unity3d.com/Manual/NativePluginInterface.html)
- [Unreal：Command-Line Arguments](https://dev.epicgames.com/documentation/en-us/unreal-engine/command-line-arguments-in-unreal-engine)
- [NVIDIA Video Codec SDK](https://developer.nvidia.com/video-codec-sdk)
- [VR 網頁串流開發筆記](/xr/vr-web-streaming)

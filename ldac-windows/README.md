# LDAC for Windows

讓 Windows 10 2004 以上（x64）用 LDAC 傳音訊到藍牙耳機。以 Rust 寫成。

- **現況是可編譯的原型，還沒在真的 Windows 和耳機上跑過。** 請先用測試機或不怕重灌的電腦
- 驅動沒有正式簽章，必須關閉 Secure Boot 並開啟 test mode
- 目前擷取「預設播放裝置」的聲音再轉送，還沒有獨立的「LDAC 耳機」播放裝置

## 使用步驟

安裝 Rust（MSVC toolchain）、Visual Studio Build Tools（C++ workload）和 LLVM，再用 PowerShell 執行：

```powershell
scripts\build.ps1                    # 下載 WDK、編譯、用自簽憑證簽章，輸出到 dist\
bcdedit /set testsigning on          # 系統管理員；執行後重開機
scripts\install.ps1                  # 系統管理員；加入驅動，還不會動到任何裝置
```

如果拿到的是附有 `dist\` 的 zip，改執行 `scripts\build.ps1 -SkipCompile`，就不必安裝編譯工具。

接著在「裝置管理員」替耳機換驅動：

1. 先照平常方式配對耳機，並保持開機
2. 在「音效、視訊及遊戲控制器」找到耳機的 A2DP 項目
3. 選「更新驅動程式」→「瀏覽電腦上的驅動程式」→「讓我從電腦上的可用驅動程式清單中挑選」
4. 選「LDAC Bluetooth Audio Transport」

```powershell
dist\ldac-cli.exe probe              # 先做這步：列出耳機支援的 codec
dist\ldac-cli.exe play --tone        # 送 1 kHz 測試音，不經過音訊擷取
dist\ldac-cli.exe play               # 轉送系統音訊，按 Ctrl+C 停止
scripts\uninstall.ps1                # 還原成 Microsoft 驅動
```

- 換驅動後，Windows 不再顯示這副耳機的播放裝置。請把預設播放裝置設成其他裝置，例如 HDMI 或虛擬音效卡
- 取樣率跟著播放裝置走。要用 96 kHz，請在該裝置的「進階」設定改格式
- `--quality hq` 固定 990 kbps；預設的 `auto` 會依連線狀況調整

## 架構

```
預設播放裝置 ─WASAPI loopback→ ldac-cli.exe ─IOCTL→ ldacbth.sys ─BRB→ Windows 藍牙堆疊 → 耳機
                               libldac 編碼         只開 L2CAP channel
                               AVDTP 協商、RTP 封包
```

| 目錄 | 內容 |
|---|---|
| `driver/` | KMDF 驅動，取代耳機 A2DP 裝置的 Microsoft 驅動 |
| `crates/a2dp/` | AVDTP、LDAC 協商、RTP；不含 I/O |
| `crates/ldac-encoder/` | Sony libldac（取自 AOSP，Apache-2.0）與 Rust 包裝 |
| `crates/l2cap-ioctl/` | 驅動與 user mode 共用的介面定義 |
| `crates/cli/` | `ldac-cli.exe` |

- **為什麼需要驅動**：A2DP 走 L2CAP，而 Windows 只對 user mode 開放 RFCOMM
- **為什麼驅動只做傳輸**：解析耳機資料和編碼都在 user mode，出錯只會結束程式，不會藍屏
- **為什麼不用微軟的 `wdk-sys`**：它沒有 `bthddi.h` 的 binding，所以 `driver/build.rs` 自己用 bindgen 產生

## 驗證狀態

`[已驗證]`

- 編碼輸出的 frame header 正確，四種取樣率的位元率都符合規格（990／660／330 或 909／606／303 kbps）
- AVDTP 流程通過模擬耳機測試，包含分段封包、舊版耳機、拒絕與中途暫停
- 驅動邏輯通過模擬 KMDF 與藍牙堆疊的測試，涵蓋洩漏、睡眠、斷線和關閉時的 race condition
- hardware ID 格式、setup class、callback 的 IRQL 與呼叫時機，已對照 Microsoft 文件
- INF 通過 WDK `infverif` 的 `/w`、`/k`、`/h` 檢查

`[推測]` Microsoft 文件沒有寫明：

- 傳輸無法取消時，關閉 channel 會讓它結束；若不成立，關閉程式或睡眠時會卡住
- 裝置正在移除時，藍牙堆疊仍接受關閉 channel 的 BRB
- 耳機斷線時，Windows 會通知驅動，讓後續傳送失敗並結束串流

`[未測]`

- 驅動載入、實際連線與聲音、延遲
- `build.ps1` 的編譯與簽章、`install.ps1`、`uninstall.ps1`：只檢查過語法；`fetch-wdk.ps1` 已實際執行過
- WASAPI loopback；測試環境（Wine）沒有音效裝置
- 搭配 Microsoft AVRCP 驅動時的音量鍵行為

第一次實機測試請對 `ldacbth.sys` 開啟 Driver Verifier，藍屏時把 `C:\Windows\Minidump` 的檔案和 `dist\ldacbth.pdb` 一起留下。

## 已知限制

- 只支援由電腦主動連線；耳機開機後自動回連時不會開始串流
- 耳機主動暫停後，要等耳機自己恢復
- 多聲道音源只取左前與右前，不做 downmix
- 驅動綁定期間，這副耳機不能用 SBC 或 AAC

後續順序建議：實機驗證 → 虛擬播放裝置（ACX）→ 背景服務與自動重連。

## 開發

```powershell
cargo test                                        # codec、AVDTP、CLI
cd driver; cargo test                             # 驅動邏輯，使用模擬的 KMDF
```

`scripts/cross-build.sh` 可在 Linux 上編譯並測試全部內容，但簽章仍需在 Windows 執行 `scripts\build.ps1 -SkipCompile`。

## 授權

- 本專案與 libldac 皆為 Apache-2.0
- libldac 的 `NOTICE` 要求：產品使用 LDAC 須經 Sony 認證。自用以外的散布請先確認
- 對外散布驅動還需要 EV 憑證與 Microsoft Partner Center 簽章

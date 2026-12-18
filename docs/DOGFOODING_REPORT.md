# 灵动小票待办（Desk Receipt Todo）· 真实安装包 48~72 小时连续后台挂机内测报告（`P5-T03`）

> **当前状态**：`IN_PROGRESS / REWORK 待补采（2026-12-17 22:44：v1.1.0 热修独立包已安装启动并通过 app.asar SHA-256 核验，已完成 T+0h 基线采数，目标 >= 2026-12-19 22:44 满 48h 后再提双负责人复审）`  
> **台账任务**：`P5-T03`（阶段 `P5 · 跨平台打包工程化与真机挂机内测期`，关键路径 `critical: true`）  
> **主责职能组**：`Pod 03 × Pod 05`（`test-verification-engineer`、`window-clickthrough-engineer`）  
> **强制收口负责人**：`qa-release-lead`、`desktop-lead`  
> **红线声明**：严禁使用 `npm start` 开发态或临时 PE 测试桩替代真实独立安装包；严禁伪造挂机时长或用单元测试模拟代替真机 48h 连续挂机；本任务仅做观测、采数与缺陷分级归档，严禁修改 `src/` 业务代码（缺陷统一转交 `P5-T04` 修复）。

---

## 0. 开工前预检与当前阻塞项（已实测核验）

| 检查项 | 核验时间 | 实测结果 | 说明 |
| :--- | :--- | :--- | :--- |
| 台账前置依赖 (`P5-T02`) | `2026-12-10 17:03` | ✅ `PASS` | `P5-T03` 已通过 `ledger.mjs start` 锁定为 `in_progress` |
| 本地工程门禁 (`npm run typecheck`) | `2026-12-10 17:03` | ✅ `PASS` | `tsc --noEmit` 0 错误 |
| 本地工程门禁 (`npm run build`) | `2026-12-10 17:03` | ✅ `PASS` | 全量构建 67.2ms（main + preload + 5 renderer） |
| 本地工程门禁 (`npm test`) | `2026-12-10 17:03` | ✅ `PASS` | `22/22` 测试文件，`272/272` 用例全绿 |
| 原生钩子编译环境 (`.NET 8 SDK`) | `2026-12-10 17:06` | ✅ `PASS` | 已通过微软官方 `dotnet-install.ps1` 安装 `.NET SDK 8.0.428`（`C:\Users\Administrator\.dotnet`） |
| 真实原生钩子编译 (`npm run prepack:win`) | `2026-12-10 17:27` | ✅ `PASS`（首轮检出 `BUG-P5-001` 后按方案 A 修复复跑通过） | `build/win/drt-hook.exe` 大小 `10,570,533 B`，`verify-native-hook.mjs` exit 0（PE `0x4D5A`），脱离 `DOTNET_ROOT` 实测启动输出 `{"ev":"ready","platform":"win32",...}` 且 stdin EOF 优雅退出 `code=0` |
| 真实独立安装包构建 (`npm run dist:win`) | `2026-12-10 17:30` | ✅ `PASS`（附 2 项 `P2` 打包提示归档） | 已产出 NSIS 安装包与 Portable 便携包，`resources/drt-hook.exe` 与 `build/win/drt-hook.exe` SHA-256 100% 一致 |
| 连续 `>= 48h` 真机挂机采数 | `2026-12-10 17:37` | 🔄 进行中（已采 `T+0h`） | 独立包已安装于 `D:\Program Files (x86)\Desk Receipt Todo\` 并于 `17:32:28` 启动，已完成 `T+0h` 基线采样，等待后续 `T+12h/24h/48h` 与五大专项实测 |

### 0.1 `v1.1.0` 基线复核与当前阻塞项（`2026-12-17` 实测）

| 检查项 | 核验时间 | 实测结果 | 说明 |
| :--- | :--- | :--- | :--- |
| 台账前置依赖 (`P5-T02`) | `2026-12-17 19:21:50` | ✅ `PASS` | `ledger.mjs brief` 确认 `P5-T02` 已完成，`P5-T03` 处于 `in_progress`（全周期 `32/40`，`80.0%`） |
| 本地工程门禁 (`npm run typecheck`) | `2026-12-17 19:22` | ✅ `PASS` | `tsc --noEmit` 0 错误（耗时 `4674ms`） |
| 本地工程门禁 (`npm run build`) | `2026-12-17 19:22` | ✅ `PASS` | 全量构建成功，耗时 `122.9ms`（main + preload + 5 renderer） |
| 本地工程门禁 (`npm test`) | `2026-12-17 19:22:06` | ✅ `PASS` | `28/28` 测试文件，`325/325` 用例全绿（`Duration 3.36s`）；`tests/unit/daily-serial-and-recurrence.spec.ts` stderr 输出 2 条清理后异步落盘 `ENOENT` 日志，已登记 `BUG-P5-017`（`P2`） |
| 原生钩子门禁 (`npm run verify:native`) | `2026-12-17 19:22` | ✅ `PASS` | `build\win\drt-hook.exe` 大小 `10,571,094` 字节，`magic=0x4D5A` |
| 安全隔离静态核验 (`preload` / `main`) | `2026-12-17 19:22` | ✅ `PASS` | `src/main/index.ts:1660-1662`、`src/main/tray-menu-window.ts:184-186`、`src/main/windows.ts:364-366,398-400` 均为 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`；`src/renderer/` 无 `ipcRenderer` 引用；`src/preload/index.ts` 通过三套白名单 `Set` 与 `Object.freeze` 暴露 `receiptBridge` |
| 设计红线静态核验 (`DESIGN_SYSTEM.md`) | `2026-12-17 19:22` | ✅ `PASS`（待真机动态复验） | 三大浮动窗外层流光环均为 `box-shadow: none`（`.island-ring`、`settings.css:44`、`tray-menu.css:38`），`.island-aura` 为 `display: none`；`settings/index.html` 中 2 处 `<select>` 均由 `enhanceSelectControl`（`settings/index.ts:1320`）设为 `hidden = true` 并替换为 `.custom-select-wrap`；无 `datetime-local` 与 `window.confirm`；退场动画 `520ms` / `440ms` 与 `deletePop()` 已就位 |
| 存储目录与 JSON 完整性核验 | `2026-12-17 19:22` | ✅ `PASS` | 默认目录 `C:\Users\Administrator\AppData\Roaming\desk-receipt-todo` 与自定义目录 `E:\work\note\笔记\笔记\代办事项` 均 0 残留 `.tmp`/`.corrupt.*`；`storage-config.json`（`64` B）与两处 `state.json`（默认 `11,723` B / 17 条；自定义 `13,122` B / 13 条）均可正常 `JSON.parse` |
| `v1.1.0` 独立包与运行实例匹配 | `2026-12-17 22:44:46` | ✅ `PASS`（已更新） | `D:\Program Files (x86)\TwiceTodo\TwiceTodo.exe` 已升级至 `FileVer 1.1.0`（`22:43:55` 启动）；`app.asar`（`4836FB96...`）与 `drt-hook.exe`（`2E75690B...`）均与热修重打包产物逐字节一致；便携包已于本次 `dist:win` 补齐 |
| 连续 `>= 48h` 真机挂机采数 (`v1.1.0`) | `2026-12-17 22:44:46` | 🔄 进行中（已采 `T+0h`） | `2026-12-17 22:43:55` 启动，`22:44:46` 已完成 `T+0h` 基线采数；待补采 `T+12h/24h/48h`（目标 `>= 2026-12-19 22:44`）与 `S-01`~`S-05` |

---

## 1. 独立包构建与运行环境指纹

### 1.1 已核验宿主环境（Windows 真机）
- **操作系统**：Microsoft Windows 11 专业版（`Version 10.0.22631`，Build `22631`）
- **显示器拓扑（已采集）**：
  - 主屏：`\\.\DISPLAY2` — `2560 × 1440`（`Primary = True`，WorkingArea `2560 × 1337`）
  - 副屏：`\\.\DISPLAY1` — `1920 × 1080`（`Primary = False`，Bounds `X=-1920, Y=346`）
  - 各屏系统 DPI 缩放率：`[待实机确认，如 150% / 100%]`

### 1.2 真实安装包构建与二进制指纹（已实测核验）
- **构建命令**：
  ```powershell
  $env:PATH = "$env:USERPROFILE\.dotnet;$env:PATH"
  $env:DOTNET_ROOT = "$env:USERPROFILE\.dotnet"
  npm run dist:win
  ```
- **`verify-native-hook.mjs` 结果**：`exit 0` — `[verify-native-hook] OK (win32): build\win\drt-hook.exe (10570533 bytes, magic=0x4D5A)`
- **NSIS 独立安装包（`perMachine: false`, `oneClick: false`）**：
  - 路径：`release\Desk Receipt Todo Setup 0.1.0.exe`
  - 最新构建 SHA-256（90s Retro Pixel OS + `P7-T01` Obsidian 本地单向同步）：`3E0A8D56512D752483A65589A64575BB84C68DF7AD1EC419BAB2AEE014F677D9`
- **Portable 便携包**：
  - 路径：`release\Desk Receipt Todo 0.1.0.exe`
  - 最新构建 SHA-256（90s Retro Pixel OS + `P7-T01` Obsidian 本地单向同步）：`8B074D371EC02261C6EF6B14A1CC9C8D11D6435521E442916BCBBC4E042AE855`
- **内置 `resources/drt-hook.exe` 真实二进制校验**：
  - 路径：`release\win-unpacked\resources\drt-hook.exe`（与 `build\win\drt-hook.exe` 逐字节一致）
  - 大小：`10,571,096 B`（自包含裁剪单文件，含 Win32 `AttachThreadInput + SetForegroundWindow` 前台聚焦指令）
  - SHA-256：`55D78E2E71D07C2D5E914A3A855DD4B6DFFC81C1526CC028E56E5EA18E5618CE`
  - 脱离 `DOTNET_ROOT` 启动冒烟：`EXIT code=0`, stdout=`{"ev":"ready","platform":"win32","ts":1796895058960}`, stderr=`""`
- **独立包安装路径**：`D:\Program Files (x86)\Desk Receipt Todo\Desk Receipt Todo.exe`
- **挂机窗口起止时间**：`2026-12-10 17:32 ~ [进行中，目标 >= 2026-12-12 17:32（>= 48h）]`

### 1.3 `v1.1.0` 独立包指纹与运行环境核验（`2026-12-17` 实测）

- **Git 基线**：分支 `main`，提交 `aa4951f`（标签 `v1.1.0`），工作区核验前 `clean`；`package.json` 版本 `1.1.0`、`electron-builder.yml` `productName: TwiceTodo`、`appId: com.deskreceipttodo.app`。
- **宿主环境与显示器拓扑**：
  - 操作系统：Microsoft Windows 11 专业版（`Version 10.0.22631`，Build `22631`）
  - 主屏：`\\.\DISPLAY1` — `2560 × 1440`（`Primary = True`，WorkingArea `X=0, Y=27, 2560 × 1413`）
  - 副屏：`\\.\DISPLAY2` — `1920 × 1080`（`Primary = False`，Bounds `X=-1920, Y=346`，WorkingArea `X=-1920, Y=373, 1920 × 1053`）
  - 各屏系统 DPI 缩放率：`[PENDING]`（`desktop-lead` 提示：补采 `S-03` 时需一并登记）
- **发布产物 SHA-256 与体积（`2026-12-17` 实测）**：
  - `release\TwiceTodo-v1.1.0-win-x64-Setup.exe`：`129,956,598` 字节（`2026/12/17 14:55:18`），SHA-256 `C156F0E3B5A310DD23C02B713ADFD430251B7E16D610F78F2781E5C57712CF78`
  - `release\TwiceTodo-v1.1.0-win-x64-Portable.exe`：**不存在**（`electron-builder.yml:42-43` 已配置 `portable` 目标，当前目录最新便携包仍为 `TwiceTodo-v1.0.0-win-x64-Portable.exe`）
  - `release\win-unpacked\TwiceTodo.exe`：`210,191,872` 字节（`2026/12/17 14:54:56`，`FileVer 1.1.0` / `ProdVer 1.1.0.0`），SHA-256 `F2EB5053FC7CEAD876F1855FE5FB62B3D4A0E2B287C582CA86A9F626899797B4`
  - `release\win-unpacked\resources\app.asar`：`54,232,370` 字节（`2026/12/17 14:54:55`），SHA-256 `8574FE96D5E7E2DED6F85D68EB280036E7DF9304D6B18F3A6F2A437E0CAEDDA3`
  - `release\win-unpacked\resources\drt-hook.exe`：`10,571,094` 字节（`2026/12/10 23:06:50`），SHA-256 `1F5750DE45855BB481A9E3051D7AE144A495F6DD86FC53C0AA765A226EE0783F`（与 `build\win\drt-hook.exe` 逐字节一致；`qa-release-lead` 提示：修改时间为 `2026/12/10`，属复用旧编译产物，建议在 `P5-T04` 冻结前确认是否执行完整 `prepack:win` 重编）
- **当前真机已安装运行实例（版本错位告警）**：
  - `D:\Program Files (x86)\TwiceTodo\TwiceTodo.exe`：`210,191,872` 字节（`2026/12/17 14:39:56`，`FileVer 1.0.0` / `ProdVer 1.0.0.0`），SHA-256 `03F49879258346328A83E9ED0F5E2F993E59AF68F9095FA24CB14E748B07996E`
  - `D:\Program Files (x86)\TwiceTodo\resources\app.asar`：`54,232,370` 字节（`2026/12/17 14:39:56`），SHA-256 `0A849A8ED67DBFBC674FABE1AC85E00E916C79D3F2A8C093F890B75BFF6A2F58`（与 `v1.1.0` 不一致）
  - `D:\Program Files (x86)\TwiceTodo\resources\drt-hook.exe`：`10,571,094` 字节，SHA-256 `1F5750DE45855BB481A9E3051D7AE144A495F6DD86FC53C0AA765A226EE0783F`（与 `v1.1.0` 一致）
- **实际活跃数据目录**：`storage-config.json` 指向 `E:\work\note\笔记\笔记\代办事项`（`state.json` `13,122` B，`2026/12/17 15:44:41`；`2026-12-17.md` `235` B）。
- **`BUG-P5-019` 热修后重打包产物指纹（`2026-12-17 22:41` 实测，`npm run dist:win` 耗时 `3m6s`）**：
  - `release\TwiceTodo-v1.1.0-win-x64-Setup.exe`：`129,955,501` 字节（`2026/12/17 22:38:45`），SHA-256 `25243C851FFF25A2E15460A0B0C360DA4CEA0B748771F4ABCD60EEB95C29C9E5`
  - `release\TwiceTodo-v1.1.0-win-x64-Portable.exe`：`118,232,247` 字节（`2026/12/17 22:41:04`），SHA-256 `CF3DDB6FDBBCE82DD6F4AE21A6C4A5F7DFACC48A67E4C1ED3DBB65A57076FD00`（本次完整 `dist:win` 已同步补齐 `BUG-P5-016` 便携包）
  - `release\win-unpacked\resources\app.asar`：`54,238,280` 字节（`2026/12/17 22:38:20`），SHA-256 `4836FB96B51D4F5957ABDD5EAC5C377BABAFC10D1E3F8087FC1A4A745B7C62C4`
  - `release\win-unpacked\resources\drt-hook.exe`：`10,571,088` 字节（`2026/12/17 22:38:10`，全新 `dotnet publish` 编译），SHA-256 `2E75690BF610C8CBA56CB01EC0251E0DB70E0844EFB38C80FA4C9BA9D6C0D23C`（与 `build\win\drt-hook.exe` 逐字节一致）

---

## 2. 连续 48~72h 资源与稳定度时间线采样

> **采样命令（在 T+0h / T+12h / T+24h / T+48h 各执行一次）**：
> ```powershell
> Get-Date -Format "yyyy-MM-dd HH:mm:ss"
> Get-Process -Name "Desk Receipt Todo*","drt-hook" -ErrorAction SilentlyContinue |
>   Select-Object Id, ProcessName, @{N="RSS_MB";E={[math]::Round($_.WorkingSet64/1MB,1)}}, CPU, Handles, StartTime |
>   Format-Table -AutoSize
> ```

| 采样点 | 实际时间戳 | 主进程 RSS | 渲染进程合计 RSS | `drt-hook` 存活 / PID / RSS | 待机穿透校验 (`E-06`) | 双击 `Ctrl` / `Alt` 响应 | 异常 / 备注 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `T+0h` | `2026-12-10 17:37` | `95.4 MB`（PID `19156`） | `550.0 MB`（5 渲染窗；另 GPU `153.4 MB` + Utility `118.8 MB`） | ✅ 存活 / PID `25328` / `17.3 MB` | `[待用户确认]` | ❌ 异常（`BUG-P5-004` / `BUG-P5-005`） | 17:32:28 启动；`state.json` 正常（1,874 B，2 条待办，0 残留 `.tmp`）；双击 Ctrl 检出 2 项 P0 阻塞 |
| `T+12h` | `[待填报]` | `[待填报]` | `[待填报]` | `[待填报]` | `[待填报]` | `[待填报]` | `[待填报]` |
| `T+24h` | `[待填报]` | `[待填报]` | `[待填报]` | `[待填报]` | `[待填报]` | `[待填报]` | `[待填报]` |
| `T+48h` | `[待填报]` | `[待填报]` | `[待填报]` | `[待填报]` | `[待填报]` | `[待填报]` | `[待填报]` |
| `T+72h`（可选） | `[待填报]` | `[待填报]` | `[待填报]` | `[待填报]` | `[待填报]` | `[待填报]` | `[待填报]` |

### 2.1 `v1.1.0` 连续 48~72h 资源采样表（待安装 `TwiceTodo-v1.1.0-win-x64-Setup.exe` 后启动）

> **采数命令（兼容 `TwiceTodo` 进程名与 `drt-hook`）**：
> ```powershell
> Get-Date -Format "yyyy-MM-dd HH:mm:ss"
> Get-Process -Name "TwiceTodo*","Desk Receipt Todo*","drt-hook" -ErrorAction SilentlyContinue |
>   Select-Object Id, ProcessName, @{N="RSS_MB";E={[math]::Round($_.WorkingSet64/1MB,1)}}, CPU, Handles, StartTime |
>   Format-Table -AutoSize
> ```

| 采样点 | 实际时间戳 | 主进程 RSS / 句柄 | 渲染进程 RSS / 句柄 | `drt-hook` PID / 存活 / RSS / 句柄 | 待机穿透态 | 快捷键响应 | 异常 / 备注 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `T+0h` | `2026-12-17 22:44:46` | `92.3 MB` / `921`（PID `6548`） | `175.1 MB` / `408`（PID `29584`） | PID `23556` / ✅ 存活 / `17.3 MB` / `181` | `[待确认]` | `[待确认]` | `22:43:55` 启动（`app.asar` `4836FB96...` 一致）；另 GPU `101.7 MB`、Utility `71.3 MB` + `44.0 MB`；`BUG-P5-019` 真机复测通过 |
| `T+12h` | `[PENDING]` | `[PENDING]` | `[PENDING]` | `[PENDING]` | `[PENDING]` | `[PENDING]` | 待安装并启动 `v1.1.0` |
| `T+24h` | `[PENDING]` | `[PENDING]` | `[PENDING]` | `[PENDING]` | `[PENDING]` | `[PENDING]` | 待安装并启动 `v1.1.0` |
| `T+48h` | `[PENDING]` | `[PENDING]` | `[PENDING]` | `[PENDING]` | `[PENDING]` | `[PENDING]` | 待安装并启动 `v1.1.0` |
| `T+72h`（可选） | `[PENDING]` | `[PENDING]` | `[PENDING]` | `[PENDING]` | `[PENDING]` | `[PENDING]` | 可选 |

### 2.2 现网 `v1.0.0` 实例参考快照（不计入 `v1.1.0` 48h 达标时长）

| 采样时间 | 进程角色 | PID | RSS (`MB`) | CPU (`s`) | 句柄数 | 启动时间 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `2026-12-17 19:21:50` | `main` (`TwiceTodo.exe`) | `28332` | `78.4` | `5.34375` | `929` | `2026/12/17 14:43:19` |
| `2026-12-17 19:21:50` | `renderer` (`TwiceTodo.exe`) | `7152` | `72.0` | `3.703125` | `439` | `2026/12/17 14:43:22` |
| `2026-12-17 19:21:50` | `gpu-process` (`TwiceTodo.exe`) | `25272` | `69.6` | `6.203125` | `702` | `2026/12/17 14:43:19` |
| `2026-12-17 19:21:50` | `utility` (`TwiceTodo.exe`) | `25196` | `41.1` | `0.125` | `330` | `2026/12/17 14:43:20` |
| `2026-12-17 19:21:50` | `utility` (`TwiceTodo.exe`) | `26504` | `66.5` | `0.0625` | `282` | `2026/12/17 14:43:24` |
| `2026-12-17 19:21:50` | `hook` (`drt-hook.exe`) | `2196` | `16.1` | `3.140625` | `182` | `2026/12/17 14:43:20` |

---

## 3. 五大核心真机挂机专项场景实测表

| 编号 | 专项场景 | 验收要求 | 实测轮次与时间戳 | 实测数据与现象记录 | 结论 (`PASS/FAIL`) | 关联缺陷 ID |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `S-01` | 连续 `48~72h` 后台驻留与资源基线 | 主/渲染/`drt-hook` 零内存泄露、零僵尸子进程、待机 CPU 趋近 0 | `[待填报]` | `[待填报]` | `PENDING` | — |
| `S-02` | 多轮合盖休眠 / 锁屏唤醒到期补偿 (`E-07`) | 预设单条与多条跨休眠窗口 `pending` 待办（含 ≥15m 短休眠与隔夜休眠），唤醒后立即补偿响铃与吐票，0 漏提醒、0 重复触发 | `[待填报]` | `[待填报]` | `PENDING` | — |
| `S-03` | 双屏异构 DPI 热插拔与拖拽重锚定 | 外接屏反复拔插、缩放率切换、跨屏拖拽 `58px` 圆图标并贴左/贴底展开长卷：`win.setBounds` 无畸变、`.align-left`/`.spit-up` 镜像正常、离线副屏按比例回退主屏不丢窗 | `[待填报]` | `[待填报]` | `PENDING` | — |
| `S-04` | 全屏软件焦点切换与穿透看门狗 (`E-06`) | 浏览器全屏视频 / IDE / Office / 会议共享间高频切换，穿插 `Ctrl+C/V`、`Alt+Tab`、`Ctrl+滚轮` 与双击 `Ctrl/Alt`：待机态 100% 穿透无锁死，组合键 0% 误触 | `[待填报]` | `[待填报]` | `PENDING` | — |
| `S-05` | 异常退出 / 断电 / 强制重启数据一致性 (`E-07`) | 草稿未投递退出、`Ctrl+Enter` 投递后立即退出、系统重启与模拟强杀：`.tmp -> fsync -> rename` 与 `before-quit` `flushSync()` 100% 保数据，0 损坏、0 残留 `.tmp` | `[待填报]` | `[待填报]` | `PENDING` | — |

### 3.1 `v1.1.0` 五大专项场景与现行红线实测表（`2026-12-17`）

| 编号 | 专项场景 | 现行基线验收要求 | 实测轮次与时间戳 | 实测数据与现象记录 | 结论 (`PASS/FAIL/PENDING`) | 关联缺陷 ID |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `S-01` | 连续 `48~72h` 后台驻留 | 待机 100% 隐身零遮挡、托盘显示未完成数；主/渲染/`drt-hook` 零内存泄露、零僵尸子进程 | `[PENDING]` | `v1.1.0` 尚未安装启动（现网为 `v1.0.0`，运行约 `4h 38m`） | `PENDING` | — |
| `S-02` | 多轮合盖休眠与锁屏唤醒到期补偿 | 含 `>= 15m` 短休眠与隔夜休眠，唤醒后立即补偿到期提醒（顶置发光实时活动横条），0 漏提醒、0 重复触发 | `[PENDING]` | 待安装 `v1.1.0` 后执行多轮休眠与锁屏实测 | `PENDING` | — |
| `S-03` | 双屏异构 DPI 热插拔与窗口重锚定 | `DISPLAY1 (2560×1440)` / `DISPLAY2 (1920×1080)` 反复拔插与缩放切换后，顶部中央单灵动岛与设置窗重锚定无畸变 | `[PENDING]` | 待安装 `v1.1.0` 后执行热插拔与缩放切换实测 | `PENDING` | — |
| `S-04` | 全屏软件焦点切换与穿透看门狗 | 全屏视频/IDE/Office/会议共享间高频切换；`双击 Alt` 及自定义双击键正常唤出，`Alt+Tab`/`Ctrl+C/V`/`Ctrl+滚轮` 零误触，待机零拦截；无外层 `box-shadow` 裁切、无原生 OS 弹层、`520ms/5s/440ms` 退场节奏正常 | `[PENDING]` | 静态源码红线核验通过；待安装 `v1.1.0` 后执行真机动态实测 | `PENDING` | — |
| `S-05` | 异常退出、重启、强杀刷盘一致性 | `.tmp -> fsync -> rename` 与 `flushSync()` 100% 保数据，0 损坏、0 残留 `.tmp`/`.corrupt.*` | 静态基线 `2026-12-17 19:22`；强杀轮次 `[PENDING]` | 静态基线已校验默认目录与自定义目录 `E:\work\note\笔记\笔记\代办事项` 均 0 残留 `.tmp`/`.corrupt.*` 且 `JSON.parse` 正常；`src/main/index.ts:1707` 与 `src/main/tray.ts:485` 均接线 `flushSync()`。强杀/重启/异常退出动态轮次待 `v1.1.0` 实测 | `PENDING` | — |

> **`S-05` 持久化数据完整性核验命令（PowerShell）**：
> ```powershell
> $dataDir = Join-Path $env:APPDATA "desk-receipt-todo"
> Get-ChildItem $dataDir | Select-Object Name, Length, LastWriteTime
> node -e "const fs=require('fs'),p=require('path').join(process.env.APPDATA,'desk-receipt-todo');for(const f of ['state.json','receipts.json']){const fp=require('path').join(p,f);if(fs.existsSync(fp)){const d=JSON.parse(fs.readFileSync(fp,'utf8'));console.log(f,'OK keys:',Object.keys(d));}}"
> ```

---

## 4. 环境级缺陷分级台账（统一转交 `P5-T04` 修复）

> 分级准则：
> - **`P0`（阻塞发布）**：鼠标穿透锁死、热键静默失效、到期漏提醒/重复提醒、JSON 数据损坏/丢票、五大高危陷阱（`max-height + flex:1` 塌陷、`border-box` 残纸边、`<6px` 吞点击、`Process/229` 死锁、XSS/宏注入）。
> - **`P1`（高优修复）**：异构 DPI 偶发偏移、休眠唤醒延迟异常、长卷渲染抖动或边缘贴合偏差。
> - **`P2`（体验打磨）**：非阻塞性日志告警或细微视觉/动效瑕疵。

| 缺陷 ID | 级别 (`P0/P1/P2`) | 所属场景 | 复现率 | 现象描述与复现步骤 | 定位线索（进程/模块/日志） | 目标修复任务 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `BUG-P5-001` | **`P0`**（已热修解锁打包） | 真实打包门禁 (`prepack:win`) | `100%` (1/1) | 在真实 `.NET SDK 8.0.428` 环境下执行 `npm run prepack:win` 失败，报错 `error NETSDK1176: 仅在发布独立应用程序时才支持在单个文件捆绑包中进行压缩` | `native/hook-win/drt-hook.csproj` 原配置 `<SelfContained>false</SelfContained>` 与 `<EnableCompressionInSingleFile>true</EnableCompressionInSingleFile>` 冲突；经用户拍板按方案 A 改为 `<SelfContained>true</SelfContained>` + `<PublishTrimmed>true</PublishTrimmed>` 后已打通 `dist:win` 并实测零 `.NET` 依赖启动 | `P5-T04`（复核并冻结正式配置） |
| `BUG-P5-002` | **`P2`** | Windows 打包 (`dist:win`) | `100%` (1/1) | `electron-builder` 提示 `author is missed in the package.json` | `package.json` 缺少 `author` 字段，影响安装程序元数据完整性 | `P5-T04` |
| `BUG-P5-003` | **`P2`** | Windows 打包 (`dist:win`) | `100%` (1/1) | `electron-builder` 提示 `default Electron icon is used — reason=application icon is not set` | 尚未配置正式应用 `.ico` / `.icns` 图标资源 | `P5-T04` |
| `BUG-P5-004` | **`P0`**（已热修，真机复测通过） | 双击 `Ctrl` 唤起双舱（置顶层级） | 实机实锤 → 已验证解决 | 双击 `Ctrl` 后底部打字机被其他前台软件窗口遮挡；首次懒加载亦存在 `session:visibility` 竞态 | `src/main/windows.ts` 已在 `showWindow` 后重申 `setAlwaysOnTop` + `moveTop()` 并落地 `loadedWindows`/`pendingSessionVisibility`（用户真机复测确认打字机已浮在最顶层） | `P5-T04`（冻结复核） |
| `BUG-P5-005` | **`P0`**（已热修，真机复测通过） | 灵动岛中英文输入（Win32 前台聚焦） | 实机复现 → 已验证解决 | 双击 `Ctrl` 唤起灵动岛后中英文均无法输入（Windows 11 Foreground Lock 拦截后台 `SetForegroundWindow`） | `native/hook-win/Program.cs` 新增 `PeekMessage` 消息队列初始化 + `stdin` `{"cmd":"focus","hwnd":...}` 执行 Win32 `AttachThreadInput + BringWindowToTop + SetForegroundWindow`（严格 `finally` 逆序解绑）；用户真机复测中英文输入与打字音效均正常 | `P5-T04`（冻结复核） |
| `BUG-P5-006` | **`P1`**（已热修，真机复测通过） | 失焦防误输入（方案 A） | 实机体验反馈 → 已验证解决 | 打字机打开后若鼠标误点外部浏览器输入框，OS 焦点切至浏览器但双舱仍停留屏幕造成误打字 | 用户拍板采用方案 A（Spotlight/Raycast 模式）：`src/main/windows.ts` 新增 `island` 失焦 120ms 防抖 + 220ms 唤起宽限期自动收起（严禁 `blur` 直接改穿透态）；`src/main/index.ts` 新增 `closeInputSessionOnBlur()` 保留草稿（`desktop-lead` PASS，真机复测通过） | `P5-T04`（冻结复核） |
| `BUG-P5-007` | **`P1`**（已热修，真机复测通过） | 灵动岛方向键光标移动 | 实机体验反馈 → 已验证解决 | 打字后按左右方向键想在中间插字，视觉光标 `.rcp-caret` 固定在末尾不动 | `markdown.ts` 新增 Escape-First 动态唯一哨兵 `caretOffset`/`caretHtml` 定位（含围栏 `fenceProbe` 保护）；`island/index.ts` 实时跟踪 `selectionStart` 与导航键 `rAF`/`keyup`/`select` 重绘（用户真机复测通过） | `P5-T04`（冻结复核） |
| `BUG-P5-008` | **`P0`**（已热修，真机复测通过） | Markdown 待办与 IME 删字卡死 | 实机体验反馈 → 已验证解决 | 输入法组字异常卡死导致无法删字；待办语法经用户拍板严格回归原生 GFM 规范 | 1) `ime-session.ts` + `island/index.ts` `isComposing` 双点自愈已验证解决删字卡死；2) `markdown.ts` 与 `store.ts` 三端正则保持严格原生 GFM（`- [ ] ` / `* [ ] ` / `- [x] `）（`frontend-lead` PASS，289/289 单测全绿） | `P5-T04`（冻结复核） |
| `BUG-P5-009` | **`P0`**（已热修，待复测） | 到期提醒卡「完成盖章/收起」无法点击 | 实机截图反馈 | 到期提醒卡弹出后，底部「✓ 完成(盖章揉团)」与「收起」按钮均无法点击（点击穿透到后方浏览器） | `.due-card.spit-due-card` 520ms 缩放动画导致 `t=0ms` 采样的 `HitGuard` AABB 停留在 `scale(0.55)`；已在 `hit-guard.ts` 监听 `animationend`/`transitionend` 自动刷新热区并在 `mailbox/index.ts` 增加动画结束兜底刷新（`desktop-lead` PASS） | `P5-T04`（重打包复测） |
| `BUG-P5-010` | **`P1`**（已热修，待复测） | 展开历史长卷被到期浮卡遮挡 + 单快捷键改造 | 实机截图反馈 | 有到期浮卡时点击圆形邮箱展开历史长卷，到期浮卡压住长卷首节与左侧分类书签；另用户要求去掉 `双击 Alt` 仅留 `双击 Ctrl` 全唤出 | 1) `mailbox/index.ts` `openRoll()` 自动收起非揉团中的到期浮卡并发送 `staging:dismiss`；2) `hotkey-bridge.ts`/`index.ts` 启用 `enableMailboxHotkey: false` 屏蔽 `双击 Alt`，`toggleInputSession()` 同步唤出/按需隐身圆形邮箱并置位 `store.setMailboxVisible(true)`（`desktop-lead` 复审 PASS，290/290 单测全绿） | `P5-T04`（重打包复测） |
| `BUG-P5-011` | **`P1`**（已热修，待复测） | 设置中心去黑框 + 2 Tab 极简布局 + 自定义存储路径 | 实机截图与产品优化反馈 | 1) 设置弹窗外围露出 `720×580` 半透明黑框；2) 需按「通用设置 / 小票版式」分 2 Tab；3) 通用设置需增加自定义数据存储路径 | 1) `settings.css` 移除 `.settings-backdrop` 深色底与模糊；2) 落地 `⚙️ 通用设置` / `🧾 小票版式` 2 Tab 双栏布局（4 主题全 Token 适配）；3) 新增 `storage-config.ts`、`store.ts` `switchStateFile` 与 4 项白名单 `storage:*` IPC 支持原生选目录安全迁移/加载/打开/恢复默认（`frontend-lead` + `desktop-lead` 双签 PASS，295/295 单测全绿） | `P5-T04`（重打包复测） |
| `OPT-P5-012` | **`P1`**（已落地，待真机体验） | **90s Retro Pixel OS 全套视觉从零重设计**（已先打 Git 快照 `4417edb` / `v0.1.0-pre-retro-redesign`） | 用户拍板采用 90s Retro Web 唯一视觉语言与单一 5 色板 | 彻底抛弃旧版拟物金属渐变、圆键帽与 4 套主题，全软件统一为唯一 90s 像素 5 色板（`#1e1b3a` / `#6352ab` / `#f6f0d6` / `#e3dcc2` / `#34b8a8` / `#f58434`）与硬切像素投影 | 1) `tokens.css` 收口唯一 90s 5 色像素板（WCAG AA 达标）；2) 灵动岛重做为 Win95 复古紫 `TODO.EXE` 像素条；3) 打字机重做为 90s 米灰方形像素机械键盘（青绿 `Tab` + 暖橘 `投递`）；4) 邮箱重做为三段式米灰像素电脑（青绿屏喜怒哀乐 + 跑马灯 + 软盘口 + 复古紫像素长卷）；5) 设置中心重做为 Win95 像素大窗并隐藏旧多主题选择（`frontend-lead` PASS，23 文件 / 297 用例全绿） | `P5-T04`（冻结复核） |
| `OPT-P5-013` | **`P2`**（已记录，待后续迭代） | 历史长卷状态菜单「撕掉此节」排版、文案与揉纸动效 | 真机截图反馈（`2026-12-11`） | 1) 状态下拉菜单中「✕ 撕掉此节」因菜单宽度不足折成两行；2) 操作名称需改为「废弃」（如 `✕ 废弃`）；3) 废弃删除时需补充揉纸团动画特效 | `src/renderer/mailbox/mailbox.css`（`.seg-status-menu` `min-width` + `white-space: nowrap`）、`src/renderer/common/receipt-view.ts`（文案改为 `✕ 废弃`）、`src/renderer/mailbox/index.ts` & `src/renderer/common/paper-fx.ts`（接入废弃揉纸团特效） | 后续迭代（暂不执行） |
| `BUG-P5-014` | **`P2`**（已记录，待后续迭代） | 小票流水编号未按自然日重置 | 用户反馈（`2026-12-11`） | 当前小票编号 `NO.xxx`（`serialCounter`）全局递增，跨天后不会重置；需改为**按本地自然日每天从 `NO.001` 重新开始计数**（同时核对草稿 `previewSerial` 跨日自动刷新与 Obsidian `note` 模式 `YYYY-MM-DD-NO.xxx.md` 命名兼容） | `src/main/store.ts`（`serialCounter` 增加 `serialDate: YYYY-MM-DD` 持久化字段，创建小票与生成 `previewSerial` 时若日期变化则归零重置为 `NO.001`） | 后续迭代（暂不执行） |
| `OPT-P5-015` | **`P2`**（已记录，待后续迭代） | 提醒日期时间组件优化（增加精确日期 + 时分选择） | 用户反馈（`2026-12-11`） | 当前灵动岛 `Tab` 提醒仅提供快捷偏移预设（如 15/30/60 分钟等），缺少精确指定「某年/月/日 + 时:分」的能力；需优化日期时间选择组件，在保留快捷预设的同时支持自定义具体**日期 + 时分** | `src/renderer/island/index.html`、`src/renderer/island/index.ts`、`src/renderer/island/island.css`（新增 90s 像素风日期与时分选择器，并与 `dueAt` / `dueLabel` 及键盘无障碍操作打通） | 后续迭代（暂不执行） |

### 4.1 既有条目（`BUG-P5-001` ~ `OPT-P5-015`）在 `v1.1.0` 基线中的核对状态（`2026-12-17`）

| 缺陷 ID | `v1.1.0` 实际状态 | 核对依据 |
| :--- | :--- | :--- |
| `BUG-P5-001` | 已修复并保留（待 `P5-T04` 正式冻结） | `native/hook-win/drt-hook.csproj:9,11` 保持 `SelfContained=true` 与 `EnableCompressionInSingleFile=true`；`npm run verify:native` 通过 |
| `BUG-P5-002` | 已闭环（`P8-T01`） | `package.json:6` 已配置 `author: "Desk Receipt Todo Team"` |
| `BUG-P5-003` | 已闭环（`P8-T01`） | `electron-builder.yml:20,40,41,45` 已配置 `build/icons/icon.ico` 与 `icon.icns` |
| `BUG-P5-004` | 已热修合入（待 `v1.1.0` 真机复验） | 置顶层级逻辑已合入主干；底部打字机窗口已于后续单灵动岛架构中移除 |
| `BUG-P5-005` | 已热修合入（待 `v1.1.0` 真机复验） | `drt-hook.exe` 已内置 Win32 前台聚焦逻辑，需在 `v1.1.0` 真机复验中英文输入 |
| `BUG-P5-006` | 已热修合入（待 `v1.1.0` 真机复验） | 失焦防误输入自动收起逻辑已合入主干 |
| `BUG-P5-007` | 已热修合入（待 `v1.1.0` 真机复验） | 方向键光标定位已合入主干 |
| `BUG-P5-008` | 已热修合入（待 `v1.1.0` 真机复验） | IME 组字自愈与 GFM 待办语法已合入主干；`a455f43` 同步修复收件箱 Markdown 勾选 |
| `BUG-P5-009` | 已热修合入 / 架构演进（待 `v1.1.0` 真机复验） | `src/renderer/mailbox/index.ts:1095` 保留补丁；`v1.1.0` 到期提醒已收口为单灵动岛实时活动横条 |
| `BUG-P5-010` | 已由架构演进替代（待 `v1.1.0` 真机复验） | `v1.1.0` 已改为单灵动岛三态合一，默认 `双击 Alt` 并支持设置中心自定义双击键 |
| `BUG-P5-011` | 已热修合入并演进为单页设置 | `src/renderer/settings/` 为 480px 无 Tab 单页暗夜流光布局，外层 `box-shadow: none`，自定义存储路径已实测生效 |
| `OPT-P5-012` | 已由 VisionOS 黑曜石流光视觉替代 | `docs/DESIGN_SYSTEM.md` 与 `fdc397d`（`v1.0.0`）起统一切换为 VisionOS 黑曜石液态流光与 Logo C「双柱瞳」 |
| `OPT-P5-013` | 已由行内两步删除与 `deletePop()` 演进替代 | `v1.1.0` 收件箱采用行内两步确认删除并调用 `sfx.deletePop()`（`src/renderer/common/sound.ts:626`） |
| `BUG-P5-014` | 已实现（待 `v1.1.0` 跨日真机复验） | `src/main/store.ts:717,1642,1672` 与 `src/shared/domain.ts:359` 已落地 `serialDate` 跨日重置；`tests/unit/daily-serial-and-recurrence.spec.ts` 7/7 通过 |
| `OPT-P5-015` | 已实现（待 `v1.1.0` 真机复验） | 提交 `aa4951f`（`v1.1.0`）与 `docs/DESIGN_SYSTEM.md §3` 已落地 `.rcp-cal` 自定义暗夜日历、时间步进与每周循环选择 |

### 4.2 `v1.1.0` 核验新增缺陷登记（`2026-12-17`）

| 缺陷 ID | 级别 (`P0/P1/P2`) | 所属场景 | 复现率 | 现象描述与复现步骤 | 定位线索（进程/模块/日志） | 目标修复任务 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `BUG-P5-016` | **`P2`** | Windows 打包产物齐套性 | `100%` (1/1) | `electron-builder.yml:42-43` 已配置 `portable` 目标与 `TwiceTodo-v1.1.0-win-x64-Portable.exe`，但 `release/` 目录仅存在 `TwiceTodo-v1.1.0-win-x64-Setup.exe`，缺少 `v1.1.0` 便携包 | `electron-builder.yml:21-27,42-43`；`release/` 目录列表 | `P5-T04` |
| `BUG-P5-017` | **`P2`** | 单元测试门禁日志洁净度 | `100%` (1/1) | 运行 `npm test` 全部 325 条用例通过，但 `stderr` 输出 2 条 `[ReceiptStore] Async persist failed: ENOENT: no such file or directory, mkdir ...`（临时目录清理后异步写盘触发） | `tests/unit/daily-serial-and-recurrence.spec.ts`；`src/main/store.ts:1719,1728` | `P5-T04` |
| `BUG-P5-018` | **`P2`** | 发布校验文件与版本号配置 | `100%` (1/1) | `release/SHA256SUMS.txt` 停留在 `2026/12/11 17:34:53`（`221` 字节）未同步 `v1.1.0`；`electron-builder.yml:39,43` 中 `artifactName` 硬编码 `v1.1.0` 而非 `${version}` | `release/SHA256SUMS.txt`；`electron-builder.yml:39,43` | `P5-T04` |
| `BUG-P5-019` | **`P1`**（已热修，真机复测通过） | 编辑/草稿纸条视图 Markdown 子任务勾选 | `100%` → 已解决（`2026-12-17 22:44`） | 在灵动岛编辑/新建草稿视图中（如 `编辑 NO.001`），点击 `- [ ]` 子任务圆圈/行无响应；`a455f43` 仅修复了收件箱与灵感流卡片 | `src/renderer/island/index.ts:2326` 未传 `interactiveTicketId` 且未绑定点击事件；已复用 `toggleTaskLineAt`（`src/renderer/common/markdown.ts:244`）在 `.rcp-body` 接入勾选并保持光标与焦点，组字态自动忽略；`2026-12-17 22:44` 用户在热修重打包 `v1.1.0`（`app.asar` `4836FB96...`）真机复测确认可用 | `P5-T04`（复核并冻结） |

---

## 5. 双负责人联合评审与签字栏（Mandatory Gatekeeper Sign-Off）

| 角色 | 审查重点 | 结论 (`PASS / REWORK / PENDING`) | 评审意见与签字时间 |
| :--- | :--- | :--- | :--- |
| **`desktop-lead`** | 真实 `drt-hook.exe` 驻留、穿透零锁死 (`E-06`)、休眠补偿 (`E-07`)、异构 DPI 热插拔与安全隔离 | `REWORK` | `2026-12-17 19:25`：安全隔离与透明窗口穿透静态实现通过审查（`contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`，白名单 `receiptBridge` 冻结暴露）。阻塞项：当前真机运行实例仍为 `v1.0.0`（`app.asar` 与 `v1.1.0` 不一致）；`v1.1.0` 已挂机 `0h / 48h`，`T+0h`~`T+48h` 与 `S-01`~`S-05` 真机动态证据全部缺失。需退出现网 `v1.0.0`、安装启动 `v1.1.0` 并补齐 `>= 48h` 采数与五大专项（含两屏实际 DPI 缩放率）后复审。 |
| **`qa-release-lead`** | 独立安装包完整性、`>=48h` 采数真实性与可追溯性、缺陷分级完整性、本地门禁零回退 | `REWORK` | `2026-12-17 19:25`：增量报告规范、历史记录完整保留、未改动 `src/`/`native/`/`tests/`、本地门禁全绿（`28/28` 文件，`325/325` 用例）。阻塞项：`v1.1.0` 尚未安装启动（现网为 `v1.0.0`）、挂机时长 `0h / 48h`、`S-01`~`S-05` 均为 `PENDING`。非阻塞项 `BUG-P5-016`~`018`（`P2`）转交 `P5-T04` 闭环。待补齐 `>= 48h` 真实采数与动态实测后复审。 |

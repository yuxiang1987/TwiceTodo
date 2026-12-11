# 双击待办（TwiceTodo）· 品牌视觉识别规范卡片（Brand Identity Card）

> 台账任务：`P8-T01` · 状态：正式品牌名与视觉规范定稿（图标与 OG 位图由 Nano Banana / `image-generator` 产出）
> 唯一色彩真源：`src/renderer/common/tokens.css`（本文件只引用，不另立色值）

---

## 1. 产品正式命名与 Slogan 定稿

| 项 | 定稿值 | 使用场景 |
| :--- | :--- | :--- |
| 正式中文名 | **双击待办** | 官网 / README / 社交分享 / 应用介绍 |
| 正式英文名 | **TwiceTodo** | 官网、GitHub、OG 图、海外发布、版权行 |
| 内部工程代号 | **DRT**（`desk-receipt-todo`） | 内部代码、原生钩子二进制前缀（`drt-hook`）、`userData` 目录 |
| 90s 主题彩蛋别名 | **TODO.EXE** | 90s 复古像素主题标题栏、贴纸与彩蛋（不绑定全产品品牌） |
| 小票默认抬头 | `✦ IDEA & TODO LAB ✦` | 沿用 `DEFAULT_BRAND_TEXT`（`src/shared/domain.ts`），用户可在设置中心自定义（≤ 32 字符） |

**命名理由**：
1. **品类零歧义**：中文「双击待办」、英文 `TwiceTodo` 一眼明确是待办软件，彻底消除「小票 = 收银打单」的误解。
2. **名字自带使用说明书**：直击产品最核心痛点——不用切窗口、不用找图标打开软件，按两下 `Ctrl` 即可呼出记待办，用完即隐。
3. **不锁死视觉主题**：未来扩展更多桌面皮肤与主题时，品牌名完全兼容不冲突。

### Slogan（中英双语）

| 层级 | 中文 | English |
| :--- | :--- | :--- |
| **主 Slogan**（官网首屏 / 发布页 / OG 图） | **不用打开软件，双击 Ctrl 即刻记待办。** | **Skip opening the app. Double-tap Ctrl. Type. Done.** |
| **短版**（图标副标题 / 托盘 tooltip / 应用商店副标题） | **双击即记，桌面零遮挡。** | **Double-tap to capture. Zero clutter.** |
| **功能版**（更新日志 / 商店描述首行） | 平时 100% 隐身桌面，双击 Ctrl 瞬呼出票，绝不拦你一次点击。 | 100% invisible until you double-tap Ctrl — never steals a click. |

禁用写法：不得使用「智能」「AI 助手」「效率大师」等泛化词；不得把产品定位写成「收银/打单软件」；英文固定拼写为 `TwiceTodo`（避开已撞车的 `TwoDo`、`DoubleTap`、`TapDo`）。

---

## 2. `appId` 与 `userData` 兼容性评估（强制结论：保持不变）

| 字段 | 现状值 | 结论 |
| :--- | :--- | :--- |
| `electron-builder.yml` → `appId` | `com.deskreceipttodo.app` | **保持不变** |
| `electron-builder.yml` → `productName` | `Desk Receipt Todo` | **保持不变** |
| `package.json` → `name` | `desk-receipt-todo` | **保持不变** |

**数据零断联依据**：Electron 的 `app.getPath("userData")` = `appData` + `app.getName()`，而 `app.getName()` 取自应用 `package.json` 的 `productName`（缺省回退 `name`）。本仓库 `package.json` 未声明 `productName`，主进程亦未调用 `app.setName()`（全仓无该调用），因此运行时应用名恒为 `desk-receipt-todo`，与 `docs/DEMO_RUNBOOK.md` 记录的落盘路径一致：

- Windows：`%APPDATA%\desk-receipt-todo\state.json`
- macOS：`~/Library/Application Support/desk-receipt-todo/state.json`
- Linux：`~/.config/desk-receipt-todo/state.json`

**风险红线**：一旦为「品牌升级」而改动 `package.json` 的 `name`、在 `package.json` 中新增 `productName`、或在主进程调用 `app.setName()`，`userData` 目录会立刻变为 `Desk Receipt Todo`，老用户全部本地待办（`state.json` / `state.json.bak` / Obsidian 同步配置）将「消失」于新路径，且无自动迁移。因此**品牌名只体现在文案与图标，不触碰上述三个标识符**；如未来确需更名，必须单独立项实现 `state.json` 目录迁移（复制 → 校验 → 保留旧目录），不得在 `P8-T01` 内顺手改动。

---

## 3. 90s 复古像素 OS 唯一 5 色视觉规范

以下色值与 `src/renderer/common/tokens.css` 逐字一致，图标与一切品牌物料**只允许使用这 5 个核心色**（辅助高光/暗部仅限表中所列同族衍生值，禁止引入第 6 个色相）。

| Token | 色值 | 角色 | 图标中的用法 |
| :--- | :--- | :--- | :--- |
| `--retro-ink` | `#1e1b3a` | 2px 像素描边与硬切投影 | 所有形状外轮廓、投影、小票文字与勾选框 |
| `--retro-purple` | `#6352ab` | Win95 复古紫标题栏 | 图标主体机身 / 小票舱标题条 |
| `--retro-cream` | `#f6f0d6` / `#fffbe9` | 奶油热敏纸 | 小票纸面（`--retro-cream-card: #fffbe9` 为亮面高光） |
| `--retro-beige` | `#e3dcc2` | 90s 米灰机壳 | 机身次级面板、键帽底、托盘图标不适用（托盘为纯黑） |
| `--retro-teal` | `#34b8a8` | CRT 青绿屏与已完成勾选 | 屏幕/指示灯/「已完成」勾选标记（唯一状态色） |
| `--retro-orange` | `#f58434` | 暖橘强调与投递按钮 | 唯一强调色：投递口、角标、焦点高光（面积占比 ≤ 15%） |

同族衍生（仅用于明暗面，不单独作为品牌色）：

- 紫：`--retro-purple-hi #7765c4` / `--retro-purple-lo #4d3e8f`
- 米灰：`--retro-beige-hi #f1ebd4` / `--retro-beige-lo #c5bda0`
- 青绿：`--retro-teal-hi #4fd1c1` / `--retro-teal-lo #239083`
- 暖橘：`--retro-orange-hi #ff9a52` / `--retro-orange-lo #d66a1e`
- 仅限印章/警示：`--retro-red #d93b3b`（「已完成」印章与到期提醒，图标中默认不出现）

**造型语法（与 UI 一致，图标不得例外）**

1. 描边：统一 **2px 实心像素描边**（放大到 1024 画布时按比例取整到整数像素网格，线宽 = 画布边长 / 256，保持 ≥ 2px@256）。
2. 投影：**硬切像素投影**（`2px / 4px / 6px` 偏移、`0` 模糊、色值 `#1e1b3a`），**禁止**高斯模糊、渐变、内发光、半透明软阴影。
3. 圆角：仅允许 0 或极小半径（≤ 画布 4%），像素风以直角与 1 像素台阶为主。
4. 材质：纯色平涂；纸面可用 1px 像素网点/扫描线（`--crt-scanline: rgba(30,27,58,0.08)`），不得使用照片纹理。
5. 配色配比建议：米灰机壳 35% · 奶油纸 30% · 墨色描边/投影 15% · 紫 12% · 暖橘 5~8% · 青绿 ≤ 5%。
6. 主题中立：4 套主题（`mint` / `braun` / `obsidian` / `chomp`）在 `tokens.css` 中**统一映射到同一 5 色板**，因此应用图标只有一套，不随主题切换。

---

## 4. 全套图标资产规格清单

| 资产路径 | 尺寸 / 格式 | 用途 | 关键规格 |
| :--- | :--- | :--- | :--- |
| `build/icons/icon-1024.png` | 1024×1024 PNG，RGBA（不透明底） | 主图标高分源图（macOS / 分享 / 商店） | 方形满铺；重要内容落在中心 824×824 安全区内（macOS 系统自动加圆角遮罩，**禁止预先烘焙圆角与投影**）；像素网格 = 1024/256 = 4px |
| `build/icons/icon-512.png` | 512×512 PNG，RGBA | Windows 源图 / 通用位图 | 由 1024 源图按 2:1 整数缩小，线条仍为整数像素，不得出现插值灰边 |
| `build/icons/icon.ico` | 多尺寸 **16 / 24 / 32 / 48 / 64 / 128 / 256**，32-bit RGBA | Windows 桌面快捷方式、任务栏、安装包 | 每一档单独绘制或整数倍缩小；16/24/32 三档必须做**像素级简化**（删去细节，只保留小票 + 撕口 + 墨色描边），保证 16px 下可辨识；256 档使用 PNG 压缩帧 |
| `build/icons/icon.icns` | 多分辨率 **16 / 32 / 64 / 128 / 256 / 512 / 1024**（含 `@2x`：32 / 64 / 128 / 256 / 512 / 1024） | macOS 应用图标与 Dock | 满铺方形、无预裁圆角；满铺边缘不得留透明像素 |
| `assets/trayTemplate.png` | PNG，透明底，**纯黑单色**（`#000000` + alpha） | 系统托盘图标 | 画布 32×32（16pt @2x，像素网格 2px），整数倍缩到 16×16 仍清晰；仅 alpha 通道承载形状，**不得含任何彩色、半透明灰阶渐变、软阴影**；macOS 由 `src/main/tray.ts` 自动 `setTemplateImage(true)`，Windows 任务栏直接使用；造型须与内置兜底图标同构：顶部边界 + 2~3 条文本行 + 底部锯齿撕口 |
| `build/icons/og-share.png` | 1200×630 PNG（不透明） | 社交分享 / README 头图 | 左侧「TwiceTodo / 双击待办」+ 主 Slogan，右侧 90s 像素电脑、热敏小票与 `Ctrl` 键帽；边距 ≥ 64px；仅用第 3 节 5 色 |

### 视觉验收准则（`design-lead` 收口逐项核对）

1. **色值合规**：吸色取样仅命中第 3 节列出的色值；无第 6 色相、无渐变、无模糊投影。
2. **零软阴影**：任意放大到 400% 检查，边缘为硬切像素台阶，无抗锯齿灰雾（除必要的 1px 像素过渡外）。
3. **小尺寸可辨识**：16×16 与 24×24 下仍能看出「一张带锯齿撕口的小票」，不糊成方块；托盘图标在 macOS 深色/浅色菜单栏下均清晰（纯黑 + alpha 校验通过）。
4. **跨平台一致性**：Windows `.ico` 各档、macOS `.icns` 各档与 `icon-1024.png` 构图一致（同主体、同配色、同描边粗细比例）。
5. **macOS 合规**：无预裁圆角、无预烘投影；内容不出 824×824 安全区；满铺无透明边。
6. **托盘合规**：`assets/trayTemplate.png` 为非空文件（`tray.ts` 对空文件会回退内置 16×16 兜底）、RGBA、alpha 通道非全透明、非全不透明，RGB 通道全为 `#000000`。
7. **无默认图标残留**：打包后 Windows 快捷方式 / 任务栏 / 托盘、macOS Dock / 菜单栏均不得出现 Electron 默认图标。
8. **文案一致**：图标内若含文字，仅限 `TODO.EXE` 或 `DRT`，字形为像素等宽（`IBM Plex Mono` 像素化或手绘像素字），不得出现其他字样。

---

## 5. 接入清单（交由 Pod 05 `build-packaging-engineer` 执行；本任务未改动任何配置）

以下为只读核查发现的缺口，**不在本任务内修改**，仅作为 `P8-T01` 后续打包接入的依据：

1. `electron-builder.yml` 当前**未声明** `win.icon` / `mac.icon`，图标资产落盘后需显式指向 `build/icons/icon.ico` 与 `build/icons/icon.icns`（否则安装包沿用 Electron 默认图标，即台账 DoD 所述 `BUG-P5-002`）。
2. `package.json` 当前**无 `author` 字段**，electron-builder 会打印 `author is missed` 警告（即 `BUG-P5-003`）；补齐 `author` 属打包任务范围。
3. `src/main/tray.ts` 的 `resolveDefaultTrayIconPath()` 在打包态从 `process.resourcesPath/assets/trayTemplate.png` 读取，而 `electron-builder.yml` 的 `extraResources` 目前只有 `drt-hook` / `drt-hook.exe`，**未包含 `assets/`**；不补 `extraResources` 时托盘图标会静默回退到内置 16×16 兜底图标。
4. `electron-builder.yml` 的 `files` 含 `"!build/**"` 与 `"!docs/**"`：图标必须走 `extraResources` / `win.icon` / `mac.icon` 引用，不要依赖 `files` 打包。
5. 改名零改动原则见第 2 节：接入图标时**不得**顺带修改 `appId` / `productName` / `package.json.name`。

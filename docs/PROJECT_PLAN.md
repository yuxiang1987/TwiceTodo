# 灵动小票待办（Desk Receipt Todo）技术依赖分析与全周期项目计划

- **文档版本**：v1.0
- **基准输入**：[PRD.md](file:///E:/work/code/todolist/todolist/docs/PRD.md)（v1.0） · [TDD.md](file:///E:/work/code/todolist/todolist/docs/TDD.md)（v1.1） · [AGENTS.md](file:///E:/work/code/todolist/todolist/AGENTS.md)
- **交互式可视化甘特图与依赖拓扑**：[project-roadmap.html](file:///E:/work/code/todolist/todolist/docs/project-roadmap.html)
- **预估总周期**：**28 个工作日（约 5.5 周）** · 7 个研发阶段（含用户指定 5 大核心阶段 + 产品管理视角增补 2 个高价值风控阶段）

---

## 1. 核心技术细节拆解与模块依赖拓扑（DAG & Critical Path）

基于 [PRD.md](file:///E:/work/code/todolist/todolist/docs/PRD.md) 与 [TDD.md](file:///E:/work/code/todolist/todolist/docs/TDD.md)，本项目并非传统单窗口 CRUD 套壳应用，而是由 **「跨平台原生低级热键守护进程 + Electron 五透明置顶窗口像素级穿透编排 + 跨窗中文 IME 焦点分离 + 零采样 WebAudio/WebGL2 拟物引擎 + 原子持久化 SSOT」** 构成的高耦合桌面系统。

### 1.1 四层技术架构依赖关系图（Mermaid DAG）

```mermaid
flowchart TD
    subgraph L0["L0 · 契约与构建底座 (Day 1 · 全局硬前置依赖)"]
        B0["esbuild 多入口构建链<br/>(scripts/build.mjs · <150ms)"]
        D0["领域模型与 IPC 强类型契约<br/>(domain.ts / ipc-types.ts / preload)"]
        T0["4 套统一工业色板与纸张 Token<br/>(tokens.css: mint/braun/obsidian/chomp)"]
    end

    subgraph L1["L1 · 核心底座三轨 (关键路径分叉 · 可并行推进)"]
        S1["Track 1A: SSOT 原子存储引擎<br/>(store.ts · 单飞写队列 + Win EPERM 退避)"]
        W1["Track 1B: 5 透明窗口与像素穿透守卫<br/>(windows.ts + hit-guard.ts + 650ms Watchdog)"]
        H1["Track 1C: 原生双击热键子进程与状态机<br/>(C# WH_KEYBOARD_LL / Swift CGEventTap + hotkey-fsm.ts)"]
    end

    subgraph L2["L2 · 核心交互与渲染子系统 (多职能组并行层)"]
        I2["Track 2A: 跨窗 IME 与无纸打字机<br/>(island focusable:true ⇄ typewriter focusable:false)"]
        M2["Track 2B: Receipt Markdown 安全引擎<br/>(markdown.ts · 防 XSS/宏注入 + data-toggle-line)"]
        A2["Track 2C: WebAudio 零采样合成器<br/>(sound.ts · Dry/Wet 混响 + 4 键音包 + 8 机械音)"]
        R2["Track 2D: 58px 圆形邮箱与步进连续长卷<br/>(mailbox · 3s 悬停队列 + 44ms/34px 步进 + 边缘镜像)"]
    end

    subgraph L3["L3 · 跨窗高阶编排与仪式闭环"]
        F3["Track 3A: fx 特效窗与揉纸折痕引擎<br/>(paper-fx.ts · 460ms 飞票 + 红章 + WebGL2/36顶点揉团)"]
        U3["Track 3B: 高精度到期调度器<br/>(due-scheduler.ts · 单定时器 + 休眠唤醒合并补偿)"]
        C3["Track 3C: 居中设置弹窗与系统托盘<br/>(settings 0ms 预览 + tray.ts 兜底入口)"]
    end

    subgraph L4["L4 · 质量门禁、二进制校验与跨平台交付"]
        Q4["Vitest 单测 + Playwright 几何红线 E2E<br/>(geometry-redlines.spec.ts)"]
        P4["原生二进制预检与双端安装包<br/>(verify-native-hook.mjs + electron-builder NSIS/DMG)"]
    end

    B0 --> D0
    D0 --> S1
    D0 --> W1
    D0 --> H1
    T0 --> I2
    T0 --> R2
    T0 --> C3

    W1 --> I2
    S1 --> I2
    H1 --> I2

    D0 --> M2
    M2 --> I2
    M2 --> R2

    A2 --> I2
    A2 --> R2
    A2 --> F3

    S1 --> R2
    W1 --> R2
    H1 --> R2

    W1 --> F3
    R2 --> F3
    I2 --> F3

    S1 --> U3
    R2 --> U3
    F3 --> U3

    S1 --> C3
    M2 --> C3
    A2 --> C3

    F3 --> Q4
    U3 --> Q4
    C3 --> Q4
    H1 --> P4
    Q4 --> P4
```

### 1.2 核心技术依赖与关键路径（Critical Path）判研表

| 模块代号 | 技术细节与实现难点（源自 PRD/TDD） | 强前置依赖 | 阻塞的下游模块 | 是否在关键路径 |
| :--- | :--- | :--- | :--- | :--- |
| **D0 共享契约 & Preload** | `contextIsolation: true, sandbox: true`，方法级泛型 `<K>` IPC 桥接，严禁暴露裸 `ipcRenderer` | `esbuild` 构建脚本 | 全部 5 个渲染窗口与主进程通信 | **是（起点）** |
| **W1 五窗编排 & `HitGuard`** | `ResizeObserver` 缓存实体包围盒 `HitRect[]`；去重同步 `setIgnoreMouseEvents(ignore, {forward:true})`；禁绝 `blur` 无条件穿透；`collapseGenId` `650ms` 退场看门狗 | D0 | `island`、`typewriter`、`mailbox`、`fx` 一切桌面交互 | **是（核心瓶颈）** |
| **I2 跨窗中文 IME 协同** | `island`（`focusable: true, alwaysOnTop: "floating"`，挂载唯一透明 `#imeInput` 保证候选框置顶）与 `typewriter`（`focusable: false, acceptFirstMouse: true`）通过物理 `e.code` 跨窗联动，屏蔽 Windows IME `Process/229` 伪键 | D0, W1 | 顶部实时慢吐小票、底部圆键帽按压动画与音效触发 | **是（核心瓶颈）** |
| **S1 SSOT 原子存储** | 单飞异步写队列 `.tmp -> fh.sync() -> fh.close() -> rename`；Windows `EPERM/EACCES/EBUSY` 4 次退避重试（`30/80/200/400ms`）+ `copyFile+unlink` 兜底；`before-quit` `flushSync()` | D0 | 草稿防抖恢复、`stagingQueue` 入库/撤回、历史长卷、设置热同步、`DueScheduler` | **是** |
| **H1 原生热键 `drt-hook` + FSM** | Win C# `WH_KEYBOARD_LL`（含鼠标按键/滚轮监控）与 macOS Swift `CGEventTap`；`ModifierDoubleTapDetector`（`<=450ms` 间隔、`<=250ms` 按住上限、`POISONED` 防 `Ctrl+C`/`Alt+Tab` 误触）；macOS 无辅助功能权限自动降级 `globalShortcut` | D0 | 全局无焦点 `双击 Ctrl` 唤出打字机、`双击 Alt/Shift` 召唤邮箱 | 并行关键轨（托盘可临时兜底开发） |
| **M2 安全 Markdown 引擎** | 零外部重依赖；先 `escapeHtml` 再解析；代码槽使用 `() => html` 函数回调还原防 `$&/$'` 宏注入；单遍扫描绑定 `data-toggle-line` 支持 `- [ ]` 就地打钩回写 | D0 | `island` 实时票面、`mailbox` 连续长卷、提醒票子任务勾选、设置预览票 | **是** |
| **R2 圆形邮箱 & 步进连续长卷** | `58×58px` 圆图标 `>=6px` 拖拽阈值防 `setPointerCapture` 吞点击；`3.0s` 独立 `rAF` 悬停队列；`44ms/34px` 步进吐出 `232px` 齿孔相连长卷（与 `238px` 出纸缝中心线 `0px` 偏移，禁绝 `max-height + flex:1` 塌陷）；`.align-left` 48px 书签右镜像与 `.spit-up` 向上反吐 | S1, W1, M2, T0 | `fx` 飞票落点对齐、`DueScheduler` 到期吐票承载、历史归档闭环 | **是** |
| **A2 WebAudio 零采样引擎** | 0 外部音频文件；Dry 直达 + Convolver 混响双母线；4 套按键音色包 + 8 种物理音效；音量 `0%` 短路零 CPU 开销 | 无（纯前端独立模块） | `island` 会话声源、`mailbox` 响铃/步进/盖章声、`settings` 试听琶音 | 否（高并行度，早期可独立完结） |
| **F3 `fx` 特效窗 & WebGL2 揉纸** | 跨窗口 DIP 坐标映射 `460ms` 抛物线飞票；盖 `-14°` 红章 → 停顿 `600ms` → `540ms` WebGL2 Ridged-FBM（降级 36 顶点多边形）揉团 → `440ms` 高抛入箱 + `creaseSeed` 历史折痕展平 | W1, R2, A2 | 投递视觉闭环、到期完成解压仪式闭环 | **是（P2 增量关键路径）** |
| **U3 到期调度器 `DueScheduler`** | 单一最近 `setTimeout`（`0x7fffffff` 24.8 天溢出上限保护）+ `!dueNotified` 幂等防重 + `powerMonitor.on('resume')` 休眠唤醒批量合并响铃 | S1, R2, F3 | 定时提醒自动现身响铃吐票 | 否（依赖 R2 就绪后快速接入） |
| **P4 二进制门禁 & 打包分发** | `verify-native-hook.mjs` 强制校验 `drt-hook.exe` / Universal Mach-O `+x` 位，阻断静默空包；Playwright 几何红线 E2E；`electron-builder` NSIS/DMG | 全部业务模块 + H1 | 正式安装包签字验收交付 | **是（终点门禁）** |

> **关键路径结论（Critical Path）**：
> `D0 契约与构建` → `W1 五透明窗与 HitGuard 穿透` → `I2 跨窗中文 IME 联动` → `M2/S1 Markdown 与原子存储` → `R2 圆形邮箱与步进连续长卷` → `F3 跨窗飞票与盖章揉团特效` → `Q4/P4 几何红线 E2E 与原生钩子打包门禁`。
> 缩短总工期的核心抓手是：**在主线攻坚 `W1 -> I2 -> R2` 时，让 `H1 原生 C#/Swift 热键子进程`、`A2 WebAudio 合成音效`、`T0 四套色板 Token` 在侧翼完全并行开发**。

---

## 2. 产品管理视角：阶段完备性诊断与新增阶段建议

用户要求计划必须包含 **「MVP、增量期、Demo、优化期、验收期」** 五大阶段。从产品管理（PM）与桌面端软件工程客观规律出发，先对这 5 个阶段排布做风险审视：

### 2.1 现有 5 阶段的合理性与两处隐蔽工程盲区

1. **为什么「Demo 期」应当放在「增量期」之后、「优化期」之前？**
   - 如果在 MVP 刚结束就做正式 Demo，此时尚无连续长卷侧边书签、无到期响铃盖红章揉纸团、无 4 套主题与音色切换，产品最具差异化的“拟物解压仪式感”无法完整呈现（MVP 结束仅需一次 30 分钟内部基线走查）。
   - 将正式 **「Demo 期」置于「增量期」完成全特性闭环之后、「优化期」之前**，评审者能真实体验全套桌面手感（如 `44ms/34px` 步进吐纸快慢、`3.0s` 悬停是否仓促、盖红章后 `600ms` 停顿节奏、按键音与走纸声响度比）。Demo 收集到的主观手感偏差，正好直接输入给紧随其后的 **「优化期」** 定向调优，不会破坏后期冻结的代码。

2. **盲区一（MVP 之前缺失底层排雷）：三大系统级高危技术假设未隔离验证**
   - **客观风险**：本项目有 3 个强 OS 耦合点一旦跑不通就会推翻上层 UI 代码：① Electron 透明置顶窗动态 `setIgnoreMouseEvents` 穿透死锁风险（一旦失效会锁死用户整个桌面鼠标点击）；② `typewriter (focusable: false)` 点击虚拟圆键帽能否不抢走 `island` 的中文输入法候选框焦点；③ Windows `WH_KEYBOARD_LL` 与 macOS `CGEventTap` 子进程通过 `stdio` 通信的延迟与权限探测。
   - **增补阶段 ①：`P0 · 架构脚手架与高危技术预研期（Tech Spike & Foundation，3 天，置于 MVP 前）`**
     - **核心价值**：不写任何复杂拟物 CSS 和业务，用 3 天极薄灰盒一次性跑通五窗骨架、`HitGuard` 穿透看门狗、跨窗 IME 焦点保持与原生 `drt-hook` 进程生命周期。将架构颠覆性风险在 Day 3 彻底归零。

3. **盲区二（优化期与验收期之间缺失真机挂机缓冲）：“开发态 `npm run dev` 能跑”不等于“安装包全天后台挂机稳健”**
   - **客观风险**：常驻隐身型桌面软件最致命的缺陷几乎全在打包后暴露——例如：`electron-builder` 打包 `extraResources` 后 `drt-hook` 路径解析失败或丢失 macOS `+x` 权限、Windows 杀毒软件对低级键盘钩子 `.exe` 的冷启动扫描阻塞、macOS `LSUIElement: true` 首次安装未授辅助功能权限时的降级引导断层、笔记本合盖休眠数小时唤醒后的定时提醒漏发/重发、外接异构 DPI 显示器（100% + 200% 缩放）热插拔导致圆形邮箱坐标越界。
   - **增补阶段 ②：`P5 · 跨平台打包工程化与真机挂机内测期（Packaging & Dogfooding Beta，4 天，置于优化期与验收期之间）`**
     - **核心价值**：功能代码冻结，打通 `verify-native-hook.mjs` 预打包门禁与 Win/macOS 安装包产出，在真实办公电脑上脱离开发环境 **连续后台挂机实测（Dogfooding）48~72 小时**，专项清零打包态、休眠态、多屏热插拔与权限降级 Bug，确保送入「验收期」的是准正式发布包（Release Candidate）。

*(附注：在 P6 验收期签字后，还规划了一个轻量的 `Post-GA · 发布分发与本地备份演进预留` 尾声窗口，用于管理便携包/安装包发布说明与 JSON 导入导出备份演进，不阻塞 v1.0 核心验收。)*

---

## 3. 全周期 7 阶段路线图与任务拆解（28 工作日）

| 阶段编号与名称 | 属性 | 周期估算 | 核心目标定位 | 主责职能组 | 签字收口负责人 (Gatekeepers) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **P0 · 技术预研与底座期**<br/>*(Tech Spike & Foundation)* | **PM 新增** | **Day 1 – Day 3**<br/>(3 天) | 搭建构建/IPC/存储底座，灰盒攻克「透明穿透 + 跨窗 IME + 原生钩子」三大系统级风险 | Pod 03 / 04 / 05 | `desktop-lead`<br/>`data-lead`<br/>`frontend-lead` |
| **P1 · MVP 期**<br/>*(最小可行产品闭环)* | **必含阶段** | **Day 4 – Day 9**<br/>(6 天) | 跑通「双击 Ctrl 唤出双舱 → 中英打字慢吐小票 → Ctrl+Enter 撕票 3s 悬停入箱 → 点击圆图标步进吐出待办长卷 + 托盘兜底」最小闭环 | Pod 01 / 02 / 03 / 04 | `design-lead`<br/>`frontend-lead`<br/>`desktop-lead`<br/>`data-lead` |
| **P2 · 增量期**<br/>*(全量拟物特性扩展)* | **必含阶段** | **Day 10 – Day 15**<br/>(6 天) | 补齐完整 Receipt Markdown（含就地勾选）、4 套工业色调、4 套键音+8 机械音、到期响铃吐票、盖红章+WebGL2揉纸团+折痕历史、居中设置中心 | Pod 01 / 02 / 03 / 04 | 五大组 `*-lead` 联合模块收口 |
| **P3 · Demo 期**<br/>*(全链路场景演示与校准)* | **必含阶段** | **Day 16 – Day 17**<br/>(2 天) | 基于五大用户旅程（A~E）执行结构化实机演示与主观手感走查（吐纸步频、键音响度比、悬停与停顿时长），锁定体验微调清单 | Pod 00 / 01 / 02 / 05 | `chief-coordinator`<br/>`design-lead` |
| **P4 · 优化期**<br/>*(性能、边缘自适应与手感打磨)* | **必含阶段** | **Day 18 – Day 21**<br/>(4 天) | 消化 Demo 反馈；落地左/右/下边缘自适应镜像（`.align-left` 防轴纸分离、`.spit-up` 反吐）、高频连击防竞态、60fps 帧率与内存优化 | Pod 01 / 02 / 03 | `design-lead`<br/>`frontend-lead`<br/>`desktop-lead` |
| **P5 · 打包工程化与挂机内测期**<br/>*(Packaging & Dogfooding Beta)* | **PM 新增** | **Day 22 – Day 25**<br/>(4 天) | 代码冻结；落地 `verify-native-hook.mjs` 与 Win/macOS 安装包构建；双平台真机连续 48~72h 后台挂机 Dogfooding，清零休眠/多屏/权限降级缺陷 | Pod 03 / 05 | `desktop-lead`<br/>`qa-release-lead` |
| **P6 · 验收期**<br/>*(红线终审与 v1.0 签字交付)* | **必含阶段** | **Day 26 – Day 28**<br/>(3 天) | 执行全量 Vitest 单测 + Playwright 几何红线自动化断言 + PRD 六大否决项人工终验；五大组 Lead 联合签发 `[PASS]` 产出 v1.0 正式版 | 全员 5 大职能组 | `chief-coordinator`<br/>+ 全部 5 位 `*-lead` |

---

### 3.1 P0 · 技术预研与底座期（Day 1 – Day 3）—— *PM 新增前置排雷阶段*

- **核心任务清单**：
  1. **[Pod 05 · 构建链]** 搭建 `package.json`、Strict TypeScript `tsconfig.json` 与 `scripts/build.mjs`（`esbuild` 多入口 CJS + IIFE 毫秒级编译与 `--watch` 热重载）。
  2. **[Pod 04 · 契约与 SSOT]** 落地 `src/shared/domain.ts`、`src/shared/ipc-types.ts`、`src/preload/index.ts`（泛型安全桥接）与 `src/main/store.ts`（单飞原子写队列 + Windows `EPERM` 指数退避重试 + 损坏 JSON `.corrupt.<ts>.bak` 隔离自愈）。
  3. **[Pod 03 · 透明五窗与穿透 Spike]** 实现 `src/main/windows.ts` 五窗口生命周期与 `src/renderer/common/hit-guard.ts`（`ResizeObserver` AABB 命中缓存、IPC 去重切换、`650ms` `collapseGenId` 退场穿透看门狗），实测验证待机态 100% 鼠标穿透无死锁。
  4. **[Pod 02 × 03 · 跨窗 IME 焦点 Spike]** 验证 `island (focusable: true, alwaysOnTop: 'floating')` 挂载透明 `#imeInput` 与 `typewriter (focusable: false, acceptFirstMouse: true)` 鼠标点按虚拟键帽时的中文输入法候选词框不闪烁、不丢焦。
  5. **[Pod 03 · 原生热键 Spike]** 编写 Windows C# `WH_KEYBOARD_LL` 与 macOS Swift `CGEventTap` 最小子进程及 `ModifierDoubleTapDetector` 状态机，跑通 `POISONED` 组合键防误触单测。
- **准出标准（Exit Gate）**：
  - `store.spec.ts` 与 `hotkey-fsm.spec.ts` 单元测试 100% 通过；
  - 灰盒五窗口在桌面上点击空白区 100% 穿透至底层编辑器，敲击微软拼音/搜狗拼音候选框紧贴顶部窗口正下方弹出（`desktop-lead` & `data-lead` 签字）。

---

### 3.2 P1 · MVP 期（Day 4 – Day 9）—— *用户必含阶段：核心心流最小闭环*

- **范围界定（克制聚焦）**：仅启用默认 `mint`（薄荷搪瓷）主题 + `warm` 暖黄纸 + 默认 `typewriter` 老式打字机音色 + 纯文本/基础换行小票渲染，先把**「隐身待机 → 双击唤起 → 敲字吐票 → 撕票悬停入箱 → 步进查看历史长卷」**主干体验做到零破绽。
- **核心任务清单**：
  1. **[Pod 01 · 默认视觉基线]** 落地 `tokens.css`（`mint` 默认色板基线）及灵动岛（激活态 `328×48px`、锯齿槽 `302px`）、无纸打字机（`584px` 5 行圆键帽）、圆形邮箱（`58×58px` 含黄铜遮雨盖、角标、`22px` 齿轮钮）拟物 DOM/CSS。
  2. **[Pod 02 · 慢吐出票与中英键位联动]** 实现未敲字 `height: 0; padding: 0 20px 0` **零残纸边**；敲入首字或按 `Tab` 设提醒时吐出 `264px` 小票；通过物理 `e.code` 驱动圆键帽 `3.5px / 90ms` 下压回弹并屏蔽 `Process/229` 快捷键误触；实现 `Esc` 内存+防抖落盘草稿保护与下次恢复。
  3. **[Pod 01 · 基础机械音效]** 实现 `sound.ts` 核心母线、默认 `typewriter` 双层带通滤波键音及 `feed / stepTick / tear / swallow / space` 5 个基础机械音效。
  4. **[Pod 02 × 04 · 撕票悬停确认与入库]** 实现 `Ctrl + Enter` 空票轻晃防呆、非空撕票退场、`stagingQueue` `3.0s` 悬停倒计时（鼠标移入暂停、点击「撤回修改」回填草稿重开双舱、归零吸入邮箱后 `1.2s` 自动隐身）。
  5. **[Pod 02 · 步进式连续长卷基础版]** 实现 `双击 Alt` 召唤常驻圆图标、点击圆图标展开 `248×14px` 出纸轴（`238px` 出纸缝），以 `44ms / 34px` 步进吐出 `232px` 齿孔骑缝虚线相连连续长卷（严禁 `max-height + flex:1` 防高度塌陷，中心线 `0px` 对齐），支持右上角状态切换与撕除。
  6. **[Pod 03 · 系统托盘兜底]** 实现 `tray.ts` 常驻托盘图标与上下文菜单（写小票、召唤邮箱、静音、退出安全刷盘）。
- **准出标准（MVP Gate + 30min 内部基线走查）**：
  - 平时桌面 100% 隐身零遮挡，无 `22px` 空白残纸头，无传统侧边栏抽屉；
  - 从双击 `Ctrl` 写中文待办到 `Ctrl+Enter` 入箱、再到点击圆图标吐出连续长卷全流程无阻断跑通（`design-lead`、`frontend-lead`、`desktop-lead`、`data-lead` 签字）。

---

### 3.3 P2 · 增量期（Day 10 – Day 15）—— *用户必含阶段：全量特性与拟物仪式扩展*

- **核心任务清单**：
  1. **[Pod 02 · Receipt-Flavored Markdown 完整引擎]** 落地 `markdown.ts` 全语法（`# ~ ###`、`**加粗**`、`*斜体*`、`~~删除线~~`、`` `行内代码` ``、围栏代码块、`> 引用`、`---`、`- [ ] / - [x]`），通过 XSS 注入与 `$&/$'` 宏替换测试，支持在连续长卷和提醒票上**就地点击复选框打钩并持久化**。
  2. **[Pod 02 · 连续长卷物理分类书签 Tab]** 补齐贴附于纸带侧边的 `48px` 物理书签（`待办` / `进行中` / `已完成` / `全部`），切换 Tab 时归零滚动条并重触发棘轮步进吐纸；在 `待办/进行中` 点击「已完成」时原地先盖红章停顿 `520ms` 再平滑移入 `已完成` 分类。
  3. **[Pod 03 × 04 · 高精度到期调度器 `DueScheduler`]** 落地 `due-scheduler.ts`（最近单一定时器、`0x7fffffff` 溢出保护、`!dueNotified` 幂等锁、`powerMonitor` 休眠唤醒批量合并）及小票内联 `Tab` 纯键盘时间预设条（`[1]~[4]` / `[0]` 秒选）。
  4. **[Pod 01 × 02 · `fx` 特效窗与「盖红章 + 揉纸团 + 折痕历史」解压闭环]** 实现跨窗 `460ms` 抛物线飞票；到期圆图标摇晃响铃（`E6+A6` 双音铃）吐出提醒票；点击完成执行 **「盖 `-14°` 红章（`0~340ms`）→ 仪式停顿（至 `600ms`）→ WebGL2 Ridged-FBM / 36 顶点多边形 `540ms` 揉成立体纸团 → `440ms` 高抛入箱 → 历史长卷基于 `creaseSeed` 展平保留折痕与完成历时」**。
  5. **[Pod 01 · 全套 4 主题色板与 4 音色包合成器]** 扩展 `braun`（博朗暖灰）、`obsidian`（暗曜黑金）、`chomp`（潮玩搪胶 `2.5px` 粗黑描边+硬边漫画阴影）色板热切换；补齐 `music`（钢琴五声音阶）、`drop`（水滴上滑频）、`marimba`（温暖木琴）音色包及 `stamp / crumple / mailboxAlert` 合成音效与 Convolver 混响母线。
  6. **[Pod 02 × 04 · 屏幕居中设置中心弹窗]** 落地 `settings` 窗口（`640px` 双栏网格：左栏色调/音量音色试听/小票自定义字段/热键切换；右栏 `#fmtPreviewBox` `0ms` 所见即所得预览票 +「2 秒到期吐票演示」一键触发按钮；打开时自动互斥收起打字机）。
- **准出标准（Incremental Gate）**：
  - [PRD.md](file:///E:/work/code/todolist/todolist/docs/PRD.md) 第 3~5 章定义的全部功能点 100% 开发合入；4 套主题切换时四大部件零孤立硬编码色值。

---

### 3.4 P3 · Demo 期（Day 16 – Day 17）—— *用户必含阶段：全链路实机演示与体验校准*

- **核心任务清单**：
  1. **[Pod 00 × 05 · 五大标准剧本实机演示构建]** 准备覆盖五大用户旅程（A 中英 Markdown 慢吐票、B 撕票飞投与 3s 悬停撤回、C 双击 Alt 召唤与连续长卷分类书签流转、D 2 秒到期响铃吐票与盖章揉团折痕历史、E 托盘兜底与 4 主题/4 音色实时盲测）的标准化演示脚本与种子数据。
  2. **[Pod 01 · 拟物声画与节奏走查评审]** 联合产品/用户对物理动画曲线与合成声学参数做主观体验盲测：评估按键音与步进走纸声的响度平衡、`3.0s` 悬停阅读余量、盖章后 `600ms` 停顿爽感、`chomp / braun` 浅色主题对比度可读性。
  3. **[Pod 00 · Demo 评审收口单冻结]** 将演示中发现的交互摩擦点分级归档为 `Must-Fix（阻塞级）`、`Polish（体验精修级）` 与 `Backlog（v1.1 延后项）`，锁定优化期任务边界，严禁在 Demo 后无序蔓延新功能需求。
- **准出标准（Demo Gate）**：
  - 完成端到端实机 Live Demo 演示；产出经用户与 `chief-coordinator` / `design-lead` 确认的《Demo 体验校准与优化锁定清单》。

---

### 3.5 P4 · 优化期（Day 18 – Day 21）—— *用户必含阶段：边缘自适应、竞态加固与性能打磨*

- **核心任务清单**：
  1. **[Pod 02 × 03 · 跨左/右/下屏幕边缘自适应与异构多屏拖拽]** 实现圆图标 `>= 6px` 拖拽阈值（防吞点击）与相对工作区比例坐标持久化；落地左半屏 `.align-left` 全量镜像（`248px` 出纸轴与 `298px` 舞台同步贴左向右展开，**`48px` 分类书签镜像贴至纸带右侧，保持 `0px` 轴纸中心对齐，防轴纸悬空错位**）与近底边缘 `.spit-up` 向上反向吐纸；处理最后一节 `.menu-open` 底部预留 `92px` 防状态菜单裁切。
  2. **[Pod 02 · 高频极端交互防竞态加固]** 压测并加固：连续快速 `Ctrl+Enter` 多卡纵向队列堆叠独立倒计时、步进吐纸途中高频连击圆图标或快速切换分类 Tab 时的定时器清理防卡死、单张超长小票（`> 65%` 屏高）平滑滚底防遮挡打字机。
  3. **[Pod 01 × 02 · 渲染帧率与后台资源瘦身]** 优化 WebGL2 离屏纹理复用与动画结束即时销毁上下文；确保待机隐藏态渲染进程 `rAF` 与 `AudioContext` 全部挂起（待机 CPU 占用 `< 0.2%`，内存占用控制在合理基线内），消除长卷超过 100 条历史记录时的滚动掉帧。
  4. **[Pod 01 · Demo 体验微调闭环]** 按 P3 Demo 锁定清单精修合成器滤波器 Q 值/增益包络、弹簧缓动参数与热敏纸字体排版细节。
- **准出标准（Optimization Gate）**：
  - [PRD.md](file:///E:/work/code/todolist/todolist/docs/PRD.md) 第 6.1 节全部 7 项异常边界场景（`E-01 ~ E-07`）逐条实测通过；动画全程稳定 60fps。

---

### 3.6 P5 · 跨平台打包工程化与真机挂机内测期（Day 22 – Day 25）—— *PM 新增工程风控阶段*

- **核心任务清单**：
  1. **[Pod 05 · 原生钩子预打包门禁与双端构建流水线]** 落地 `scripts/verify-native-hook.mjs`（校验 `build/win/drt-hook.exe` 体积/签名就绪态与 `build/mac/drt-hook` Mach-O Universal 架构及 `+x` 权限，缺失即 `exit(1)` 阻断打包）与 `electron-builder.yml`（Windows NSIS 安装包 + macOS `LSUIElement: true` DMG 包）。
  2. **[Pod 03 · 操作系统权限降级引导与开机自启实测]** 在全新无授权 macOS 账户实测首次启动 `AXIsProcessTrusted()` 未授权提示条、一键跳转系统辅助功能设置、以及未授权期间 `CommandOrControl+Shift+Space / M` + 顶部菜单栏图标的无缝降级可用性；验证 Win/macOS 开机自启静默隐身入驻（不弹窗打扰）。
  3. **[Pod 03 × 05 · 48~72 小时真机全天后台挂机（Dogfooding Beta）]** 安装真实产出的 `.exe / .dmg` 包，在主力办公环境（含 IDE、浏览器、中文输入法高频切换、全屏视频/游戏、笔记本数次合盖休眠唤醒、外接副屏拔插）连续挂机使用 2~3 天，重点排查：键盘钩子超时被 Windows 系统静默摘除后的自动重连、`HitGuard` 极端窗口切换漏穿透、休眠唤醒到期提醒漏报、退出时 `flushSync()` 零丢数据。
  4. **[Pod 05 · RC 候选发布包冻结]** 修复挂机内测暴露的所有环境级缺陷，构建 `v1.0.0-rc1` 候选验收安装包。
- **准出标准（Dogfooding Beta Gate）**：
  - 双平台安装包独立安装启动零报错，连续 48h 后台挂机无崩溃、无鼠标穿透锁死、无热键静默失效、无数据丢失（`desktop-lead` & `qa-release-lead` 签字）。

---

### 3.7 P6 · 验收期（Day 26 – Day 28）—— *用户必含阶段：五大组红线终审与签字交付*

- **核心任务清单**：
  1. **[Pod 05 · 自动化测试与几何红线 E2E 全量门禁]** 执行 `Vitest` 单元测试套件（`store.spec.ts`、`hotkey-fsm.spec.ts`、`markdown.spec.ts`、`due-scheduler.spec.ts`）与 `Playwright (_electron)` 几何红线自动化测试（`geometry-redlines.spec.ts`：机器断言未敲字 `.ticket-feeder-viewport` 高度 `0px`、激活态槽宽 `302px > 264px`、出纸缝 `238px > 232px` 且中心线偏差 `< 0.5px`、长卷展开高度 `> 0` 无塌陷、`< 6px` 轻点不吞事件）。
  2. **[Pod 01~05 · PRD 六大一票否决清单逐项会审]** 按照 [AGENTS.md](file:///E:/work/code/todolist/todolist/AGENTS.md) 第三章「强制评审与收口工作流」，由五大职能组负责人（`design-lead`、`frontend-lead`、`desktop-lead`、`data-lead`、`qa-release-lead`）基于 `v1.0.0-rc1` 真实安装包逐条核验 [PRD.md](file:///E:/work/code/todolist/todolist/docs/PRD.md#L423-L432) 第 6.2 节 DoD 验收项并出具书面 `[PASS / REWORK]` 结论。
  3. **[Pod 00 × 05 · 发布归档与交付签署]** 清零任何最终 `REWORK` 尾项，打标 `v1.0.0` Git Release Tag，归档双端正式安装包、用户快捷键速查卡与架构/测试报告。
- **最终交付准出标准（Final Acceptance Sign-Off）**：
  - 自动化单测与几何 E2E 通过率 **100%**；
  - 五大组 `*-lead` 全票出具 **`[PASS]`**，零未闭环红线缺陷。

---

### 3.8 P7 · 生态出口扩展期（v1.1 Connectors）—— *用户新增生态集成与分享阶段*

> **设计原则**：本地 `state.json` 始终为唯一真相源（0 延迟、断网可用），所有外部导出与同步均为轻量级异步出口（Connectors），绝不阻塞敲字与撕票主心流。

- **核心任务清单**：
  1. **[Pod 04 × Pod 02 · `P7-T01` Obsidian 本地 Markdown 单向镜像同步]** 在设置中心「⚙️ 通用设置」新增 Obsidian 同步目录原生文件夹选择（Preload 白名单零路径透传），支持两种单向同步模式：**① 每日日记追加模式**（写入/锚点更新 `<Vault>/YYYY-MM-DD.md` 下 `## 🧾 桌面小票` 区块，状态与 `- [x]` 子任务变化实时同步）与 **② 独立卡片模式**（每条小票输出 `YYYY-MM-DD-NOxxx.md` 含 YAML frontmatter 兼容 Dataview），并支持一键全量同步。
  2. **[Pod 01 × Pod 02 · `P7-T02` 导出历史待办为 90s 复古像素小票卡片]** 纯本地 Canvas 2D / SVG 转 2x 高清 PNG，支持单条小票「复制到剪贴板 / 保存 PNG」及「导出今日复盘结账单长票」（90s 复古紫顶栏 + 完成率 + 像素红章 + 日期条形码）。
  3. **[Pod 03 × Pod 04 · `P7-T03` 飞书自定义机器人 Webhook 轻量推送]** 在设置中心配置飞书群 Webhook URL 与连通测试，支持投递/手动推送飞书消息卡片，以及待办到期时同步推送手机端提醒。
- **准出标准（v1.1 Connectors Gate）**：
  - 外部同步失败或目标目录离线时 0 崩溃、绝不影响本地读写；全部新增单测 100% 通过且经 `desktop-lead` / `frontend-lead` 签发 `[PASS]`。

---

### 3.9 P8 · 品牌视觉与独立官网期（Brand Identity & Official Website）—— *未来对外发布与品牌化阶段*

> **目标**：为产品确立正式品牌名与专属图标体系，并独立开发上线产品官网，形成完整的对外下载、演示与传播阵地。

- **核心任务清单**：
  1. **[Pod 01 × Pod 05 · `P8-T01` 产品正式命名与全套应用图标设计]** 确定正式中英文品牌名称、Slogan 与 90s 复古像素风品牌规范；设计并导出多分辨率应用图标（Windows `.ico`、macOS `.icns`、系统托盘图标、社交分享 OG 图），配置进 `electron-builder.yml` 与 `package.json`（一并闭环 `BUG-P5-002` 缺失 `author` 与 `BUG-P5-003` 默认 Electron 图标提示）。
  2. **[Pod 01 × Pod 02 · `P8-T02` 独立产品官网设计与开发部署]** 独立搭建并部署产品官方网站，延续 90s Retro Pixel OS 视觉风格，包含：首屏可交互热敏小票/像素电脑体验区、核心卖点与动图展示、Obsidian 分区同步演示、对接 GitHub Releases 的多平台安装包直链下载（含 SHA-256 校验与系统要求说明）及版本更新日志，完整适配桌面端与移动端。
- **准出标准（Brand & Website Gate）**：
  - 正式图标成功打入 Windows/macOS 安装包且零 `default Electron icon` 告警；独立官网在线可访问、下载链接指向最新 Release、桌面与移动端排版无错位，经 `design-lead` 与 `frontend-lead` 签发 `[PASS]`。

---

## 4. 关键技术风险与应对预案矩阵

| 风险等级 | 风险项描述 | 触发阶段 | 工程缓解与兜底方案 |
| :--- | :--- | :--- | :--- |
| **P0 极高** | **透明置顶窗口鼠标穿透锁死桌面**（状态机异常导致透明区拦截底层点击） | P0 / P4 / P5 | `HitGuard` 严禁依赖单一动画回调：内置 `collapseGenId` 递增序号与 `650ms` 强制恢复穿透看门狗（Watchdog）；托盘菜单提供一键重置窗口状态与安全退出。 |
| **P0 极高** | **跨窗点击打字机虚拟键帽抢走中文输入法焦点** | P0 / P1 | `typewriter` 窗口显式配置 `focusable: false` + macOS `acceptFirstMouse: true`；主进程收到虚拟键 IPC 时校验 `islandWin.isFocused()`，失焦则立即补调 `islandWin.focus()`。 |
| **P1 高** | **全局双击 `Ctrl / Alt` 在日常办公复制粘贴或切窗时误触发** | P0 / P5 | `ModifierDoubleTapDetector` 引入 `POISONED` 污染态：修饰键按住超过 `250ms`、期间穿插任意非修饰键或鼠标点击/滚轮事件立即作废，彻底隔离 `Ctrl+C/V`、`Ctrl+滚轮缩放` 与 `Alt+Tab`。 |
| **P1 高** | **macOS 未授予辅助功能权限或 Windows 安全软件拦截钩子进程** | P5 | 启动即探测权限/存活心跳；不可用时 0 崩溃自动无缝切换至 Electron `globalShortcut`（`Cmd/Ctrl+Shift+Space` / `M`）+ 系统托盘单击唤起，并在设置中心展示清晰权限指引。 |
| **P2 中** | **Prototype 阶段暴露的 5 类典型前端几何/交互回归缺陷复发**（残纸边 `22px`、长卷 `flex:1` 塌陷为 `0`、`setPointerCapture` 吞点击、`Process/229` 死键、XSS/宏注入） | P1 / P2 / P6 | 全部固化进 `geometry-redlines.spec.ts` 与 `markdown.spec.ts` 自动化回归套件，在 P6 验收期作为机器硬断言执行，不依赖人工肉眼抽查。 |

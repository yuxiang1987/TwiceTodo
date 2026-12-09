# 灵动小票待办（Desk Receipt Todo）工程级技术设计文档（TDD）

> **文档状态**：`APPROVED FOR IMPLEMENTATION (v1.1 · Four-Lead Sign-Off Baseline)`  
> **适用平台**：Windows 10 / 11 (x64) · macOS 13+ (Apple Silicon `arm64` / Intel `x64`)  
> **架构基线**：严格遵循 `AGENTS.md` 六大产品交互红线与五组负责人收口规范（Lead Sign-Off Protocol），全面吸收 `desk-typewriter/app` 已验证的多透明窗口穿透、原子存储、WebGL2/多边形揉纸、零采样 WebAudio 合成与原生辅助子进程工程经验。

---

## 目录

1. [技术选型与整体架构拓扑](#1-技术选型与整体架构拓扑)
2. [多透明窗口拓扑与像素级动态鼠标穿透方案](#2-多透明窗口拓扑与像素级动态鼠标穿透方案)
3. [跨平台全局修饰键双击钩子与到期唤醒调度引擎](#3-跨平台全局修饰键双击钩子与到期唤醒调度引擎)
4. [单一数据源（SSOT）领域模型、存储 Schema 与强类型 IPC 协议](#4-单一数据源ssot领域模型存储-schema-与强类型-ipc-协议)
5. [渲染层核心子系统设计](#5-渲染层核心子系统设计)
6. [强制工程防回归红线（五大高危坑编码铁律）](#6-强制工程防回归红线五大高危坑编码铁律)
7. [标准源码目录结构、测试策略与跨平台打包里程碑（M1~M4）](#7-标准源码目录结构测试策略与跨平台打包里程碑m1m4)

---

## 1. 技术选型与整体架构拓扑

### 1.1 核心技术栈选型矩阵

| 架构层次 | 选型定案 | 版本基线 | 选型依据与工程收益 |
| :--- | :--- | :--- | :--- |
| **桌面容器** | **Electron** | `^38.8.x` | 原生支持透明无边框置顶窗（`transparent: true`）、像素级鼠标事件穿透转发（`setIgnoreMouseEvents(true, { forward: true })`）、多屏 DPI 感知与 `powerMonitor` 休眠唤醒监听。 |
| **开发语言** | **TypeScript (Strict)** | `^5.9.x` | 主进程、Preload、渲染层与测试用例全链路强类型约束，彻底消灭跨窗口裸 `any` IPC 协议失配。 |
| **构建工具链** | **esbuild (多入口直编)** | `^0.28.x` | 沿用 `desk-typewriter/app/build.mjs` 已验证架构：`main` / `preload` 编译为 Node CJS，各窗口编译为独立无运行时开销的 Browser IIFE，全量构建耗时 `< 150ms`。 |
| **UI 渲染层** | **原生模块化 TS + CSS Variables** | Zero Framework | **拒绝引入 React/Vue 等重型运行时**。本项目为多独立透明小窗口应用，零框架直驱 DOM + CSS Custom Properties 可使单窗口内存占用控制在 `< 30MB`、窗口首帧渲染 `< 16ms`，彻底杜绝 Virtual DOM 调和抖动破坏 60fps 棘轮吐纸与键盘敲击同步率。 |
| **物理动效** | **Web Animations API + WebGL2 / CSS Polygon** | Built-in | 软纸揉团优先走轻量原生 WebGL2 Ridged-FBM 着色器（无需捆绑 600KB `three.js`），无 GPU 环境自动无缝降级至 **36 顶点极角对齐 `clip-path: polygon(...)`（540ms）** 插值。 |
| **音频引擎** | **Web Audio API 实时物理合成** | Zero Samples | **零外部 `.wav/.mp3` 采样文件**：安装包零音频体积膨胀、零版权风险、零文件 I/O 解码延迟；每次击键/棘轮走纸/撕纸均带微随机频偏与包络抖动，听感真实不机械，内置程序化脉冲响应混响（Convolver Reverb）。 |
| **全局热键钩子** | **轻量原生子进程 (`C#` / `Swift`)** | JSON-Lines `stdio` | 突破 Electron `globalShortcut` 无法监听单修饰键双击（`双击 Ctrl` / `双击 Alt`，`<= 450ms`）的限制；对比 C++ N-API 插件，独立辅助进程免去 Electron ABI 重编译地狱且具备进程级故障隔离。 |
| **持久化存储** | **主进程内存 SSOT + 单飞异步原子落盘** | Node `node:fs/promises` | 待办数据规模在千条级（`< 2MB`），采用单飞串行队列 `.tmp -> fh.sync() -> fh.close() -> rename`（含 Windows 指数退避重试）+ 退出同步 `flushSync()`，实现断电零损坏与免原生编译依赖。 |
| **测试与打包** | **Vitest + Playwright(Electron) + `electron-builder`** | `~3.2.x` / `^26.18.x` | Vitest 覆盖率 100% 守护纯逻辑（FSM、Markdown、Store 迁移、调度器），几何断言守护 5 大布局红线，`electron-builder` 一键产出 Windows NSIS `.exe` 与 macOS `.dmg`。 |

### 1.2 系统整体分层架构图

```mermaid
flowchart TB
    subgraph OS["操作系统原生层 (Windows Win32 / macOS Cocoa)"]
        HookHelper["原生键盘钩子子进程 (drt-hook.exe / drt-hook)"]
        OSDisplay["多显示器坐标与 DPI (Electron screen)"]
        OSPower["系统电源与休眠恢复 (powerMonitor)"]
        OSTray["系统托盘兜底入口 (Tray)"]
    end

    subgraph Main["Electron 主进程 (Single Source of Truth)"]
        HookMgr["GlobalHookManager (双击修饰键 FSM & 组合键抑制)"]
        DueSched["DueScheduler (最近到期单定时器 + 休眠补发)"]
        StoreSSOT["Store SSOT (原子落盘 .tmp->rename + Schema 迁移)"]
        WinOrch["WindowOrchestrator (5 窗口生命周期 + HitRect 穿透守卫)"]
        IpcHub["TypedIpcHub (Command 路由 + 全窗口响应式广播)"]
    end

    subgraph Preload["安全沙箱桥接层 (contextIsolation: true, sandbox: true)"]
        Bridge["window.receiptBridge (严格通道白名单校验)"]
    end

    subgraph Renderers["多透明无边框渲染窗口群 (Zero-Framework Modular TS)"]
        WIsland["island 窗 (顶部灵动岛 + 实时 Markdown 吐纸 + 焦点 IME 载体)"]
        WTypewriter["typewriter 窗 (底部无纸机械键盘 + e.code 键帽与合成声)"]
        WMailbox["mailbox 窗 (58px 可拖拽圆邮箱 + 3s 悬停接票 + 步进连续长卷)"]
        WSettings["settings 窗 (屏幕居中模态设置中心 + 版式实时预览)"]
        WFx["fx 窗 (按需目标屏全穿透覆盖层：揉纸团 + 二次贝塞尔抛物线飞行)"]
    end

    HookHelper -- "JSON-Lines (kd / ku / ptr)" --> HookMgr
    OSPower -- "resume / unlock-screen" --> DueSched
    OSDisplay --> WinOrch
    OSTray --> WinOrch

    HookMgr -- "double-ctrl / double-alt" --> WinOrch
    DueSched -- "ticket:due-triggered" --> StoreSSOT
    StoreSSOT <--> IpcHub
    WinOrch <--> IpcHub

    IpcHub <==> Bridge
    Bridge <==> WIsland
    Bridge <==> WTypewriter
    Bridge <==> WMailbox
    Bridge <==> WSettings
    Bridge <==> WFx
```

---

## 2. 多透明窗口拓扑与像素级动态鼠标穿透方案

### 2.1 单全屏透明覆盖窗 vs 多职责按需透明窗权衡

桌面悬浮挂件最常见的架构陷阱是“用一个铺满全屏的透明 `BrowserWindow` 容纳顶部灵动岛、底部打字机和右上角邮箱”。下表给出基于实测数据的架构对比：

| 评估维度 | 方案 A：单全屏透明覆盖窗（否定） | 方案 B：多职责按需透明窗（**本项目定型方案**） |
| :--- | :--- | :--- |
| **GPU 显存与合成开销** | 4K 屏（3840×2160 @2x）单张全屏 RGBA 合成纹理常驻占用 **~66MB ~ 130MB GPU 显存**，任意局部 1px 动画（如光标闪烁）易触发大面积 DWM / WindowServer 合成刷新。 | 各窗口按组件最大物理包络紧致裁剪（如灵动岛仅 `380×720`、圆形邮箱折叠态仅 `380×620`），且**隐藏态直接 `win.hide()` 释放合成层**，待机态 GPU 合成开销为 **0**。 |
| **多显示器与异构 DPI** | Windows/macOS 下单个 `BrowserWindow` 跨两个不同缩放率显示器（如主屏 200% + 副屏 100%）会出现严重模糊、裁剪断裂或坐标错位，圆形邮箱无法平滑拖入副屏。 | **全面禁用 `win.setPosition(x, y)`**（异构 DPI 下会引起窗口尺寸缩放畸变），统一使用 **`win.setBounds({ x, y, width, height })`** 并监听 `display-metrics-changed / display-added / display-removed` 动态重锚定，支持跨任意缩放率副屏丝滑拖拽停靠。 |
| **穿透死锁风险** | 一旦渲染进程卡顿或 `setIgnoreMouseEvents(false)` 状态漏重置，**整块屏幕沦为透明防弹玻璃，用户桌面被彻底锁死**。 | 即使单窗口异常，物理窗口边界仅覆盖局部组件包络，绝不可能锁死全屏；配合待机 `hide()` 实现物理级安全隔离。 |
| **输入法（IME）焦点控制** | 点击底部虚拟键盘或右上角邮箱极易打断 `<textarea>` 焦点或导致候选框飞到屏幕角落。 | 严格拆分 `focusable: true`（仅 `island` 与 `settings`）与 `focusable: false`（`typewriter`、`fx`），点击底部虚拟打字机圆键帽**在操作系统层面永不抢夺 `island` 内 `<textarea>` 的 IME 焦点**！ |

### 2.2 定型五窗口拓扑规范与跨窗 IME 焦点协同设计

> **关键设计洞察（跨窗 IME 候选框定位 & 单点声源防双响）**：  
> 1. 在 Windows TSF 与 macOS NSTextInputClient 机制下，系统中文拼音候选框永远锚定在**当前拥有 OS 键盘焦点的 `BrowserWindow` 中活动 `<textarea>` 的光标坐标**上。我们将透明 `<textarea id="imeInput">` 部署在 **`island`（顶部灵动岛吐票窗）** 内，赋予 `island` `focusable: true` 与 `alwaysOnTop: "floating"`（绝不能用 `"screen-saver"`，否则会遮挡系统中文输入法候选窗！）。  
> 2. 底部 **`typewriter`（无纸机械打字机窗）** 设为 `focusable: false` 且显式开启 **`acceptFirstMouse: true`**（确保用户无需先激活窗口即可一击点按虚拟圆键帽）。当用户用鼠标点击虚拟键帽时，若主进程检测到 `!islandWin.isFocused()`（如用户刚切去看了别的软件），主进程在转发 `session:virtual-key` 前先调用 `islandWin.focus()` 唤醒灵动岛键盘焦点，`island` 端若正处于 `isComposing` 拼音组字态则先提交/清理预编辑串再执行虚拟键动作并保持 `#imeInput.focus()`。  
> 3. **单点 WebAudio 声源铁律**：会话打字音效（`sfx.key / space / feed / tear`）**统一仅由 `island` 窗单点合成播放**，`typewriter` 窗纯负责圆键帽下压回弹视觉渲染——物理击键时 `island` 本地发声并发 `session:forward-key-visual` 驱动键帽动画；鼠标点击虚拟键帽时 `typewriter` 本地压下键帽并发 `session:virtual-key-press`，由 `island` 统一执行文本更新与发声，100% 根除双窗重复发声。

| 窗口 ID | 职责范围 | 默认尺寸 (DIP px) | `focusable` / 鼠标首击 | `alwaysOnTop` 层级 | 待机态行为 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`island`** | 顶部中央灵动岛胶囊（激活宽 `328px`，锯齿槽 `302px`）+ 实时 Markdown 吐纸（`264px`）+ 透明 IME `<textarea>` + 会话单点音效源 | `380 × 700`（顶部居中锚定活跃屏 `workArea.y`） | `focusable: true` | `"floating"`（确保系统 IME 候选框浮于其上） | `win.hide()` + `ignoreMouse(true)` |
| **`typewriter`** | 底部中央无纸拟物打字机机身（宽 `584px`）与 5 行圆键帽视觉阵列 | `640 × 310`（底部居中锚定活跃屏底边） | `focusable: false`, `acceptFirstMouse: true` | `"floating"` | `win.hide()` + `ignoreMouse(true)` |
| **`mailbox`** | `58×58px` 圆形金属邮箱 + 旁侧 `stagingQueue` 悬停接票队列 + 下方/上方步进连续长卷小票（含分类书签 Tab） | `420 × 640`（`win.setBounds` 随左/右/底边缘自适应重锚定偏移） | `focusable: true`（按需） | `"screen-saver"`（不涉及文本输入，最高置顶） | 非 pinned 且无悬停/长卷时 `win.hide()` |
| **`settings`** | 屏幕正中央设置中心（模态弹窗宽 `640px` 双栏：统一色调 / 静音与音效包 / 小票格式实时预览 / 热键配置） | `720 × 580`（含外投影安全余量，活跃屏居中） | `focusable: true` | `"pop-up-menu"` | 关闭时 `win.hide()` |
| **`fx`** | 跨窗口特效层（撕票微弧飞票 / 盖红章后揉成纸团高抛入箱） | 动态 `setBounds(display.bounds)` | `focusable: false` | `"screen-saver"` | **永久 `setIgnoreMouseEvents(true)`**；飞行队列清零立即 `win.hide()` |

### 2.3 像素级动态鼠标穿透协议（零轮询、零死锁）

由于 `island`、`typewriter`、`mailbox` 窗口矩形内包含大量用于阴影、吐纸余量及左右悬停避让的透明区域，必须保证**只有实体拟物 DOM 像素响应鼠标，其余透明像素 100% 穿透到底层软件**。

```mermaid
sequenceDiagram
    participant OS as 操作系统鼠标流
    participant Win as BrowserWindow (Main)
    participant Renderer as 窗口渲染进程 (HitGuard)

    Note over Win,Renderer: 1. 待机隐身态 (100% 物理级零遮挡)
    Win->>Win: setIgnoreMouseEvents(true, { forward: false }) + win.hide()
    Note right of Win: 0 GPU 合成 / 0 mousemove 转发开销

    Note over OS,Renderer: 2. 唤起显示态 (如双击 Ctrl 唤出灵动岛与打字机)
    Win->>Win: setIgnoreMouseEvents(true, { forward: true }) + win.show()
    Renderer->>Renderer: ResizeObserver 更新实体交互矩形组 HitRect[]
    OS-->>Renderer: 转发轻量 mousemove(clientX, clientY)
    Renderer->>Renderer: wantCapture = isDragging || hitTestRects(x, y)
    alt wantCapture !== lastCaptureState (仅在状态翻转时发 IPC!)
        Renderer->>Win: ipc.send("window:set-mouse-ignore", { win: "mailbox", ignore: !wantCapture })
        Win->>Win: win.setIgnoreMouseEvents(!wantCapture, { forward: true })
    end

    Note over Win,Renderer: 3. 退场隐身与世代号防竞态看门狗 (collapseGenId)
    Win->>Win: gen = ++collapseGenId; 启动 650ms Watchdog(gen)
    Renderer->>Win: 退场动画结束 ipc.send("window:notify-collapsed", { win: "island" })
    Win->>Win: clearTimeout(watchdog); 立即 setIgnoreMouseEvents(true, { forward: false }) + win.hide()
    Note right of Win: 若中途重唤起/撤回修改/到期吐票，++collapseGenId 并 clearTimeout 作废旧收起定时器!
```

#### 核心穿透守卫实现规范（`src/renderer/common/hit-guard.ts`）

1. **禁止高频 `elementFromPoint` 重排与无去重 IPC 洪泛**：
   - 使用 `ResizeObserver` 与面板开关事件预先缓存当前可见实体元素的 `DOMRect[]`（例如 `mailbox` 窗仅收集：`#mailboxUnit` 58px 圆区域 + 当 `stagingQueue` 非空时的各张悬停小票卡片区域 + 当 `rollOpen` 时的 `#mbHistoryBasket`、`#mbRollStage` 与分类书签 `#paperLeftTabs` 区域）。
   - `mousemove` 内仅做纯数值 AABB 碰撞判断（`< 0.01ms`），且**仅当布尔值 `catching` 翻转时才发送一次 `"window:set-mouse-ignore"` IPC**。
2. **拖拽锁定与禁止 `blur` 无条件穿透杀手（`desktop-lead` 红线）**：
   - 当用户按住 `mailbox` 拖拽移动窗口期间，强制锁定 `catching = true`（`ignore = false`），直至 `pointerup / pointercancel` 释放后再重新执行坐标命中评估。
   - **严禁在窗口 `blur` 时无条件执行 `setIgnoreMouseEvents(true)`**：典型场景是用户将鼠标停在 `mailbox` 的 3s 悬停确认卡上暂停倒计时阅读（此时键盘焦点仍在底层 IDE，`mailbox` 处于 unfocused / blurred 状态），一旦 `blur` 误开穿透，鼠标立刻穿透导致悬停卡误触发 `mouseleave` 被提前吸入邮箱！**正确规则**：`blur` 时必须先校验当前系统光标（`screen.getCursorScreenPoint()` 映射至窗口局部坐标）是否仍位于任一活跃 `HitRect` 内（或 `isDragging`）；仅当指针已离开全部实体 `HitRect` 时才切回 `setIgnoreMouseEvents(true, { forward: true })`。
3. **带世代号防重开竞态的 650ms 收起看门狗（Generation-Guarded Watchdog）**：
   - 主进程为每个窗口维护单调递增计数器 `collapseGenId: Map<WindowId, number>` 与 `collapseTimers: Map<WindowId, NodeJS.Timeout>`。
   - 下发收起指令时记录 `const expectedGen = (collapseGenId.get(id) ?? 0) + 1; collapseGenId.set(id, expectedGen)`，启动 `650ms` 兜底定时器（仅当触发时 `collapseGenId.get(id) === expectedGen` 才执行 `setIgnoreMouseEvents(true, { forward: false })` + `win.hide()`）。
   - **一旦在 `650ms` 窗口期内发生重新唤起、点击「撤回修改」重开双舱或定时待办到期响铃吐票**，主进程立即 `++collapseGenId` 并 `clearTimeout` 销毁旧收起定时器，彻底根除“刚重新展开就被上一轮残余 Watchdog 强行隐藏”的竞态 Bug。

### 2.4 Electron 安全基线与白名单 `preload.ts`

所有 `BrowserWindow` 统一由工厂函数创建，安全配置不可覆盖：

```typescript
// src/main/window-factory.ts 核心安全基线
const SAFE_WEB_PREFERENCES: Electron.WebPreferences = {
  preload: join(__dirname, "preload.js"),
  contextIsolation: true,
  sandbox: true,
  nodeIntegration: false,
  webSecurity: true,
  allowRunningInsecureContent: false,
  autoplayPolicy: "no-user-gesture-required", // 允许全局快捷键唤醒瞬间立即播放合成步进马达声
  backgroundThrottling: false,                 // 防止置顶小窗动画掉帧
};
```

`src/preload/index.ts` **严禁透传裸 `ipcRenderer` 或任意通道名**，必须基于编译期与运行期双白名单暴露强类型桥接对象：

```typescript
// src/preload/index.ts
import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type { IpcEventMap, IpcInvokeMap, IpcSendMap, ReceiptBridge } from "../shared/ipc-types";

const ALLOWED_INVOKE = new Set<keyof IpcInvokeMap>([
  "store:get-snapshot",
  "ticket:create",
  "ticket:update-status",
  "ticket:toggle-task-line",
  "ticket:delete",
  "ticket:undo-staging",
  "draft:save",
  "settings:update",
  "mailbox:save-dock",
  "demo:trigger-due",
]);

const ALLOWED_SEND = new Set<keyof IpcSendMap>([
  "window:set-mouse-ignore",
  "window:notify-collapsed",
  "session:close",
  "session:forward-key-visual",
  "session:virtual-key-press",
  "mailbox:drag-move",
  "mailbox:toggle-pin",
  "mailbox:set-roll-tab",
  "staging:set-paused",
  "staging:dismiss",
  "settings:open",
  "settings:close",
  "fx:flight-done",
]);

const ALLOWED_EVENTS = new Set<keyof IpcEventMap>([
  "store:broadcast",
  "session:visibility",
  "session:key-visual",
  "session:virtual-key",
  "mailbox:command",
  "ticket:due-alert",
  "fx:play-flight",
]);

const bridge: ReceiptBridge = {
  invoke<K extends keyof IpcInvokeMap>(
    channel: K,
    payload: IpcInvokeMap[K]["req"]
  ): Promise<IpcInvokeMap[K]["res"]> {
    if (!ALLOWED_INVOKE.has(channel)) {
      return Promise.reject(new Error(`[Security] Blocked unauthorized invoke channel: ${String(channel)}`));
    }
    return ipcRenderer.invoke(channel, payload) as Promise<IpcInvokeMap[K]["res"]>;
  },
  send<K extends keyof IpcSendMap>(channel: K, payload: IpcSendMap[K]): void {
    if (!ALLOWED_SEND.has(channel)) {
      console.error(`[Security] Blocked unauthorized send channel: ${String(channel)}`);
      return;
    }
    ipcRenderer.send(channel, payload);
  },
  on<K extends keyof IpcEventMap>(
    channel: K,
    handler: (payload: IpcEventMap[K]) => void
  ): () => void {
    if (!ALLOWED_EVENTS.has(channel)) {
      throw new Error(`[Security] Blocked unauthorized event channel: ${String(channel)}`);
    }
    const wrapped = (_ev: IpcRendererEvent, data: IpcEventMap[K]) => handler(data);
    ipcRenderer.on(channel, wrapped);
    return () => ipcRenderer.removeListener(channel, wrapped);
  },
};

contextBridge.exposeInMainWorld("receiptBridge", bridge);
```

---

## 3. 跨平台全局修饰键双击钩子与到期唤醒调度引擎

### 3.1 全局单修饰键双击监听方案选型

Electron 内置的 `globalShortcut.register()` 底层调用操作系统 `RegisterHotKey` (Win32) / `RegisterEventHotKey` (Carbon)，**在操作系统 API 层面不支持注册单独的 `Ctrl`、`Alt` 或 `Shift` 键，更不支持单修饰键双击检测**。

针对该系统级诉求，我们对两种主流工程方案进行严格对比：

| 对比维度 | 方案 A：`uiohook-napi` (C++ 原生 Node Addon) | 方案 B：轻量原生辅助子进程 `drt-hook`（**本项目定型方案**） |
| :--- | :--- | :--- |
| **借鉴基础** | 外部第三方二进制预编译包 | 直接复用工作区 `desk-typewriter/app/src/main/ble.ts` + `native/ble*` 已验证的 `spawn` + `readline` JSON-Lines 子进程架构 |
| **ABI 与构建稳定性** | 强耦合 Electron 内置 Node ABI 版本，每次升级 Electron 或跨架构交叉编译极易出现 `NODE_MODULE_VERSION` 报错及杀毒软件误报。 | **0 Node ABI 耦合**：Windows 采用单文件 C# (`WH_KEYBOARD_LL` P/Invoke，.NET AOT / 框架内置编译 `< 120KB`)；macOS 采用 80 行单文件 Swift (`CGEvent.tapCreate` / `NSEvent.addGlobalMonitorForEvents`，`swiftc` 直编 Universal 二进制 `< 90KB`)。 |
| **主进程稳定性隔离** | C++ 钩子若发生异常直接导致整个 Electron 主进程 Segfault 闪退。 | 独立子进程运行；即使辅助进程意外退出，主进程 `proc.on("exit")` 可在 `1s` 内无感拉起并保留系统托盘与组合快捷键（如 `Ctrl+Shift+Space`）兜底。 |
| **钩子信号与性能** | 每次移动鼠标也进 Node 回调，需高频过滤 `mousemove`。 | **绝不监听高频 `mousemove`**，仅挂载键盘事件与**离散鼠标按下/滚轮事件**（Win32 `WM_LBUTTONDOWN/RBUTTONDOWN/MBUTTONDOWN/MOUSEWHEEL`、macOS `.leftMouseDown/.rightMouseDown/.otherMouseDown/.scrollWheel`），零阻塞透传（`< 0.02ms`），向 `stdout` 输出 `{"ev":"kd"|"ku","code":"ControlLeft","ts":...}` 或 `{"ev":"ptr","ts":...}`（触发 `poisonByPointer()` 抑制 `Ctrl+左键多选` 与 `Ctrl+滚轮缩放`）。 |

#### macOS 辅助功能权限（Accessibility）安全降级策略（`desktop-lead` 铁律）
- **Windows**：`SetWindowsHookEx(WH_KEYBOARD_LL)` + 离散鼠标按键/滚轮钩子在普通用户权限下即可全局生效（当焦点位于以管理员运行的高完整性级别进程时除外，属 Windows UIPI 正常安全边界）。
- **macOS**：启动及应用重新激活时通过 `systemPreferences.isTrustedAccessibilityClient(false)`（底层 `AXIsProcessTrusted()`）校验辅助功能授权：
  - **已获授权**：启动 `drt-hook` 同时监听全局 `.flagsChanged`、`.keyDown` 与离散鼠标按键/滚轮事件，实现 100% 组合键与指针操作穿插抑制；
  - **未获授权（安全降级红线）**：**严禁在缺失全局 `keyDown` 监听权限时仅凭免权限的 `flagsChanged` 裸跑双击检测**（否则用户连续按 `Ctrl+C` -> `Ctrl+V` 时因看不到字母键 `C/V`，必然误判为 `双击 Ctrl` 造成灾难性误弹窗！）。未授权时必须**自动挂起单修饰键双击监听**，在设置中心顶部与托盘展示「开启辅助功能以启用双击 Ctrl / Option 热键」一键跳转引导，同时始终启用 Electron `globalShortcut` 组合键（`CommandOrControl+Shift+Space` 写小票、`CommandOrControl+Shift+M` 召唤圆形邮箱）与系统托盘菜单作为免权限 100% 可用兜底。

### 3.2 防误触修饰键双击有限状态机（Modifier Double-Tap FSM）

> **设计红线（`desktop-lead` 一票否决项）**：  
> 用户日常高频连续按 `Ctrl+C` 紧接着 `Ctrl+V`（两次按 `Ctrl` 的间隔往往 `< 400ms`！），或使用 `Alt+Tab` 切窗口、按住 `Ctrl` 滚轮缩放网页。若状态机未严格校验**“两次纯粹独立的单独按下并释放，且期间未穿插任何非目标键、无长按重复”**，将引发灾难性误弹窗！

```mermaid
stateDiagram-v2
    [*] --> IDLE

    IDLE --> FIRST_DOWN : 目标修饰键 Down (记录 t1Down, activeMod)
    IDLE --> POISONED : 任意非目标键 Down / 鼠标按键点击

    FIRST_DOWN --> WAIT_SECOND_DOWN : 目标修饰键 Up 且 (now - t1Down <= 250ms)
    FIRST_DOWN --> POISONED : 穿插任意其他键 Down (如 Ctrl+C!) / 按住超时 > 250ms / key.repeat

    WAIT_SECOND_DOWN --> SECOND_DOWN : 同一类目标修饰键 Down 且 (now - t1Up <= 450ms)
    WAIT_SECOND_DOWN --> IDLE : 间隔超时 > 450ms
    WAIT_SECOND_DOWN --> POISONED : 期间按下任何其他键 (含另一修饰键或字母键)

    SECOND_DOWN --> TRIGGERED : 目标修饰键 Up 且 (now - t2Down <= 250ms)
    SECOND_DOWN --> POISONED : 穿插任意其他键 Down (如第2次是 Ctrl+V!) / 按住超时 > 250ms

    TRIGGERED --> IDLE : 立即派发 onDoubleTap(mod) 并清零时间戳

    POISONED --> IDLE : 所有物理按键全部释放 (pressedKeys.size === 0)
```

#### 核心可单测状态机标准契约（`src/main/hotkey-fsm.ts`）

```typescript
export type ModifierGroup = "Ctrl" | "Alt" | "Shift";

export interface RawKeySignal {
  type: "keydown" | "keyup";
  /** 统一采用物理键位 code，彻底免疫 Windows 中文输入法 e.key === "Process" 污染 */
  code: string;
  timestamp: number;
  repeat?: boolean;
}

export interface DoubleTapFsmOptions {
  /** 两次独立点按间隔最大时间窗（与 PRD 统一对齐为 450ms：t2Up - t1Up <= 450ms 且 t2Down - t1Up <= 450ms） */
  maxGapMs?: number;
  /** 单次点按（按下到抬起）最大允许驻留时长，超过视为长按抑制，默认 250ms */
  maxHoldMs?: number;
  onTrigger: (mod: ModifierGroup) => void;
}

export function normalizeModifierCode(code: string): ModifierGroup | null {
  if (code === "ControlLeft" || code === "ControlRight") return "Ctrl";
  if (code === "AltLeft" || code === "AltRight") return "Alt";
  if (code === "ShiftLeft" || code === "ShiftRight") return "Shift";
  return null;
}

type FsmPhase = "IDLE" | "FIRST_DOWN" | "WAIT_SECOND_DOWN" | "SECOND_DOWN" | "POISONED";

export class ModifierDoubleTapDetector {
  private phase: FsmPhase = "IDLE";
  private targetMod: ModifierGroup | null = null;
  private downAt = 0;
  private firstUpAt = 0;
  private readonly pressedCodes = new Set<string>();
  private readonly maxGapMs: number;
  private readonly maxHoldMs: number;
  private readonly onTrigger: (mod: ModifierGroup) => void;

  constructor(opts: DoubleTapFsmOptions) {
    this.maxGapMs = opts.maxGapMs ?? 450;
    this.maxHoldMs = opts.maxHoldMs ?? 250;
    this.onTrigger = opts.onTrigger;
  }

  /** 全局离散鼠标按键按下或滚轮滚动时由 drt-hook ("ev":"ptr") 调用，抑制 Ctrl+左键多选 / Ctrl+滚轮缩放 */
  public poisonByPointer(): void {
    if (this.pressedCodes.size > 0 || this.phase !== "IDLE") {
      this.phase = this.pressedCodes.size > 0 ? "POISONED" : "IDLE";
      this.targetMod = null;
    }
  }

  public feed(sig: RawKeySignal): void {
    const mod = normalizeModifierCode(sig.code);

    if (sig.type === "keydown") {
      const isAutoRepeat = sig.repeat || this.pressedCodes.has(sig.code);
      this.pressedCodes.add(sig.code);

      // 任何长按自动重复，或非目标修饰键按下，立即打入 POISONED 污染锁定态
      if (isAutoRepeat || !mod) {
        this.phase = "POISONED";
        return;
      }

      // 同时按下了两个不同修饰键（如 Ctrl+Alt / Ctrl+Shift 切输入法），立即抑制！
      if (this.pressedCodes.size > 1) {
        this.phase = "POISONED";
        return;
      }

      if (this.phase === "IDLE") {
        this.phase = "FIRST_DOWN";
        this.targetMod = mod;
        this.downAt = sig.timestamp;
        return;
      }

      if (this.phase === "WAIT_SECOND_DOWN") {
        if (mod === this.targetMod && sig.timestamp - this.firstUpAt <= this.maxGapMs) {
          this.phase = "SECOND_DOWN";
          this.downAt = sig.timestamp;
        } else {
          // 换了另一个修饰键或已超 450ms，重置并作为新一次 FIRST_DOWN 起点
          this.phase = "FIRST_DOWN";
          this.targetMod = mod;
          this.downAt = sig.timestamp;
        }
        return;
      }

      this.phase = "POISONED";
      return;
    }

    // keyup 分支
    this.pressedCodes.delete(sig.code);

    if (this.phase === "POISONED") {
      if (this.pressedCodes.size === 0) {
        this.reset();
      }
      return;
    }

    if (!mod || mod !== this.targetMod) {
      this.phase = this.pressedCodes.size === 0 ? "IDLE" : "POISONED";
      return;
    }

    const holdDuration = sig.timestamp - this.downAt;
    if (holdDuration > this.maxHoldMs) {
      // 单次按住超过 250ms 视为长按，不计入双击
      this.reset();
      return;
    }

    if (this.phase === "FIRST_DOWN") {
      this.phase = "WAIT_SECOND_DOWN";
      this.firstUpAt = sig.timestamp;
    } else if (this.phase === "SECOND_DOWN") {
      // 严格校验两次点按 keyup 间隔 <= 450ms，且期间未穿插任何其他键或鼠标事件
      if (sig.timestamp - this.firstUpAt <= this.maxGapMs) {
        const triggered = this.targetMod;
        this.reset();
        this.onTrigger(triggered);
      } else {
        this.reset();
      }
    }
  }

  public reset(): void {
    this.phase = "IDLE";
    this.targetMod = null;
    this.downAt = 0;
    this.firstUpAt = 0;
  }
}
```

### 3.3 高精度到期提醒调度器（`DueScheduler`）与系统休眠恢复

为遵守 **`desktop-lead` 待机态 0 CPU 轮询红线**，严禁使用每秒 `setInterval(..., 1000)` 扫描待办列表，采用**“单最近到期定时器 + 电源唤醒重锚定”**机制：

1. **单定时器精准唤醒（Nearest-Deadline Timer，防死循环过滤）**：
   - 每次 Store 中待办新增、修改提醒、完成或删除时，严格筛选所有 **`status !== "done" && dueAt !== null && !dueNotified`** 的未通知待办，找出最小 `minDueAt`（**注意**：必须包含 `!dueNotified` 过滤，否则已触发提醒但用户尚未点完成的 `status === "due"` 小票会导致 `minDueAt <= now` 陷入 `delay = 0` 无限死循环！）。
   - 若无待提醒项，清除现有 `timerId`，后台保持 **0 活跃计时器**。
   - 若存在 `minDueAt`：计算 `delay = Math.min(Math.max(0, minDueAt - Date.now()), 0x7fffffff)`（防止超过 Node 32 位有符号整数上限 `~24.8 天` 导致立即触发），仅挂载 **1 个 `setTimeout`**。
2. **休眠/合盖唤醒补发机制（`powerMonitor`）**：
   - 监听 `powerMonitor.on("resume")` 与 `powerMonitor.on("unlock-screen")`。
   - 系统从睡眠恢复瞬间，操作系统单调时钟可能滞后于真实挂钟时间（Wall-Clock），`DueScheduler.scanAndFireNow()` 立即执行一次全量挂钟比对 `ticket.status !== "done" && ticket.dueAt !== null && !ticket.dueNotified && ticket.dueAt <= Date.now()`：
     - 将所有命中小票原子更新为 `status = "due"` 且 **`dueNotified = true`**（当用户后续重新编辑设定新提醒时间时，重置 `dueNotified = false`）；
     - 将到期小票推入 `ui.stagingQueue`（`mode: "due-reminder"`），若休眠期间多张小票同时过期，**合并触发一次邮箱唤醒响铃（`sfx.mailboxAlert()`）** 并按纵向 Flex 队列（`gap: 14px`）展示提醒卡，避免多弹窗重复炸屏。

---

## 4. 单一数据源（SSOT）领域模型、存储 Schema 与强类型 IPC 协议

### 4.1 领域模型完整 TypeScript 定义（`src/shared/domain.ts`）

所有窗口禁止在 `localStorage` 私存业务状态，全部由主进程 `Store` 统一持有并通过快照广播同步：

```typescript
// src/shared/domain.ts

/** 待办小票生命周期四态 */
export type TodoStatus = "pending" | "doing" | "due" | "done";

/** 四套全组件统一工业设计色调 */
export type ThemeId = "mint" | "braun" | "obsidian" | "chomp";

/** 四套实时 WebAudio 合成键盘音色包 */
export type SoundPackId = "typewriter" | "music" | "drop" | "marimba";

/** 热敏小票纸张底色 */
export type PaperThemeId = "warm" | "pure" | "mint";

/** 用户可自定义的召唤圆形邮箱双击修饰键（双击 Ctrl 固定召唤灵动岛+打字机） */
export type MailboxHotkeyMod = "Alt" | "Shift";

/** 连续长卷左侧物理分类书签 Tab */
export type RollTabId = "pending" | "doing" | "done" | "all";

/** 核心待办小票实体 */
export interface TodoTicket {
  /** UUID v4 唯一标识 */
  id: string;
  /** 格式化流水单号，如 "NO.001" */
  serial: string;
  /** Receipt-Flavored Markdown 源文本（含 `- [ ]` / `- [x]` 子任务行） */
  markdownText: string;
  /** 当前流转状态 */
  status: TodoStatus;
  /** 创建时间戳 (Epoch ms) */
  createdAt: number;
  /** 更新时间戳 (Epoch ms) */
  updatedAt: number;
  /** 定时提醒目标时间戳 (Epoch ms)，未设提醒为 null */
  dueAt: number | null;
  /** 人类可读提醒文案，如 "15:30" 或 "15分钟后" */
  dueLabel: string;
  /** 是否已触发过到期响铃（防休眠恢复重复响铃；重新设提醒时重置为 false） */
  dueNotified: boolean;
  /** 完成时间戳 (Epoch ms)；从 done 切回 pending/doing 时必须清空为 null！ */
  completedAt: number | null;
  /** 固化揉纸折痕 CSS 背景种子；首次切入 done 或揉纸重开时生成并持久化保留 */
  creaseSeed: string | null;
}

/** 小票自定义版式字段配置 */
export interface ReceiptFormatConfig {
  showCreatedAt: boolean;     // 默认 true：显示创建时间
  showStatus: boolean;        // 默认 true：显示当前状态徽章
  showSerial: boolean;        // 默认 true：显示流水单号 (NO.xxx)
  showBrand: boolean;         // 默认 false：显示自定义小票抬头
  brandText: string;          // 默认 "✦ IDEA & TODO LAB ✦"
  showBarcode: boolean;       // 默认 false：底部拟物条形码
  paperTheme: PaperThemeId;   // 默认 "warm"（复古暖黄纸）
  tornEdge: boolean;          // 默认 true：底部不规则锯齿撕口
}

/** 圆形邮箱多显示器归一化停靠坐标（适配拔插外接显示器与分辨率切换） */
export interface MailboxDockAnchor {
  /** Electron Display.id，显示器离线时自动回退至主显示器 */
  displayId: number | null;
  /** 圆形邮箱中心点相对于所在显示器 workArea 的归一化比例 [0..1] */
  normX: number;              // 默认 0.94（右上角）
  normY: number;              // 默认 0.08
}

/** 全局应用设置 */
export interface AppSettings {
  theme: ThemeId;                       // 默认 "mint"
  volume: number;                       // 主音量 [0..1]，默认 0.65
  muted: boolean;                       // 静音开关（默认 false，与托盘「🔇 静音模式」双向同步）
  soundPack: SoundPackId;               // 默认 "typewriter"
  mailboxHotkey: MailboxHotkeyMod;      // 默认 "Alt"（双击 Alt）
  openAtLogin: boolean;                 // 开机静默自启，默认 false
  receiptFormat: ReceiptFormatConfig;   // 其中 brandText 写入 Store 时强制消毒裁剪为 <= 32 字符
  mailboxDock: MailboxDockAnchor;
}

/** 未投递打字草稿状态（保障按 Esc 收起或 3秒悬停点击“撤回修改”100% 无损恢复） */
export interface DraftState {
  markdownText: string;
  dueOffsetMs: number | null;
  dueAt: number | null;
  dueLabel: string;
  /** 若是从 3秒悬停确认态点击“撤回修改”退回的草稿，记录原待办 ID 与原流水号以便重投时无损复用流水号 */
  restoredFromTicketId: string | null;
  reuseSerial: string | null;
  previewSerial: string;
  updatedAt: number;
}

/** 邮箱旁悬停队列单卡快照（支持多张独立 3s 投递确认卡或同时到期提醒卡并存） */
export interface StagingEntry {
  ticketId: string;
  mode: "confirm-3s" | "due-reminder";
  remainingMs: number;        // confirm-3s 初始 3000ms，due-reminder 为 0（常驻至用户点完成/收起）
  lastTickAt: number;         // 用于暂停/恢复精确扣减剩余毫秒数
  paused: boolean;
}

/** 本地持久化根 Schema (state.json) */
export interface PersistedStoreSchemaV1 {
  schemaVersion: 1;
  serialCounter: number;
  tickets: TodoTicket[];
  settings: AppSettings;
  draft: DraftState;
}

/** 主进程向全窗口广播的只读视图快照 */
export interface AppStateSnapshot {
  tickets: TodoTicket[];
  activeCount: number;        // status !== "done" 数量，驱动 58px 圆邮箱红点角标
  nextSerialPreview: string;  // 优先取 draft.reuseSerial，否则为格式化(serialCounter + 1) 如 "NO.004"
  settings: AppSettings;
  draft: DraftState;
  ui: {
    sessionOpen: boolean;     // 顶部灵动岛 + 底部打字机是否处于展开态
    mailboxVisible: boolean;  // 圆形邮箱是否可见
    mailboxPinned: boolean;   // 是否由双击 Alt 召唤常驻
    stagingQueue: StagingEntry[]; // 多卡悬停队列（队列非空时禁止圆形邮箱自动隐身！）
    activeRollTab: RollTabId;
  };
}
```

### 4.2 强类型 IPC 协议契约（`src/shared/ipc-types.ts`）

严格区分 **`Invoke`（带返回值事务命令）**、**`Send`（高频单向 UI 控制信号）** 与 **`Event`（主进程广播推送）**：

```typescript
// src/shared/ipc-types.ts
import type {
  AppSettings,
  AppStateSnapshot,
  DraftState,
  MailboxDockAnchor,
  RollTabId,
  TodoStatus,
  TodoTicket,
} from "./domain";

export type WindowId = "island" | "typewriter" | "mailbox" | "settings" | "fx";

export interface ScreenPoint {
  x: number;
  y: number;
}

export interface FlightPayload {
  flightId: string;
  kind: "tear-to-mailbox" | "crumple-to-done";
  fromScreen: ScreenPoint;
  toScreen: ScreenPoint;
  displayOrigin: ScreenPoint;
  paperTheme: AppSettings["receiptFormat"]["paperTheme"];
}

/** 1. Renderer -> Main (ipcRenderer.invoke / ipcMain.handle) */
export interface IpcInvokeMap {
  "store:get-snapshot": {
    req: undefined;
    res: AppStateSnapshot;
  };
  "ticket:create": {
    req: {
      markdownText: string;
      dueAt: number | null;
      dueOffsetMs?: number | null;
      dueLabel: string;
      /** 当草稿源自 3s 悬停「撤回修改」时传入原流水号（如 "NO.006"），主进程直接复用而不重复递增 serialCounter */
      reuseSerial?: string | null;
      sourceBounds?: ScreenPoint; // 顶部灵动岛小票屏幕中心点，用于触发跨窗飞行入箱特效
    };
    res: { ok: true; ticket: TodoTicket } | { ok: false; reason: "EMPTY_TEXT" };
  };
  "ticket:update-status": {
    req: { ticketId: string; status: TodoStatus; creaseSeed?: string };
    res: { ok: boolean; ticket?: TodoTicket };
  };
  "ticket:toggle-task-line": {
    req: { ticketId: string; lineIndex: number };
    res: { ok: boolean; ticket?: TodoTicket };
  };
  "ticket:delete": {
    req: { ticketId: string };
    res: { ok: boolean };
  };
  "ticket:undo-staging": {
    req: { ticketId: string };
    res: { ok: boolean; restoredDraft?: DraftState };
  };
  "draft:save": {
    req: Partial<DraftState>;
    res: { ok: true };
  };
  "settings:update": {
    req: {
      patch: Partial<Omit<AppSettings, "receiptFormat" | "mailboxDock">> & {
        receiptFormat?: Partial<AppSettings["receiptFormat"]>;
      };
    };
    res: AppSettings;
  };
  "mailbox:save-dock": {
    req: MailboxDockAnchor;
    res: { ok: true };
  };
  "demo:trigger-due": {
    req: { delayMs: number };
    res: { ok: true };
  };
}

/** 2. Renderer -> Main 单向零等待通道 (ipcRenderer.send / ipcMain.on) */
export interface IpcSendMap {
  "window:set-mouse-ignore": { win: WindowId; ignore: boolean };
  "window:notify-collapsed": { win: WindowId };
  /** 关闭输入双舱时同步附带最终草稿快照，彻底消除 120ms 防抖未落盘导致的丢字竞态 */
  "session:close": {
    preserveDraft: boolean;
    finalDraft?: Pick<DraftState, "markdownText" | "dueOffsetMs" | "dueAt" | "dueLabel">;
  };
  /** island 窗捕获物理键盘按键后同步转发给底部 typewriter 窗仅播放键帽按压动画（音效由 island 单点播放） */
  "session:forward-key-visual": { code: string; key: string; isComposing: boolean };
  /** 底部 typewriter 窗虚拟键帽被鼠标点击后转发给 island 窗聚焦并插入字符/触发动作 */
  "session:virtual-key-press": { action: "char" | "backspace" | "enter" | "tab" | "submit"; value?: string };
  "mailbox:drag-move": { screenX: number; screenY: number };
  "mailbox:toggle-pin": { pinned?: boolean };
  "mailbox:set-roll-tab": { tab: RollTabId };
  "staging:set-paused": { ticketId: string; paused: boolean };
  "staging:dismiss": { ticketId: string; reason: "swallowed-3s" | "manual-collapse" };
  "settings:open": undefined;
  "settings:close": undefined;
  "fx:flight-done": { flightId: string };
}

/** 3. Main -> Renderers 广播事件通道 (webContents.send) */
export interface IpcEventMap {
  "store:broadcast": AppStateSnapshot;
  "session:visibility": { open: boolean; focusIme: boolean };
  "session:key-visual": { code: string; key: string; isComposing: boolean };
  "session:virtual-key": { action: "char" | "backspace" | "enter" | "tab" | "submit"; value?: string };
  "mailbox:command":
    | { type: "show-staging-3s"; ticket: TodoTicket }
    | { type: "show-due-reminder"; ticket: TodoTicket; extraDueCount: number }
    | { type: "toggle-roll" }
    | { type: "hide-if-unpinned" };
  "ticket:due-alert": { ticket: TodoTicket; extraDueCount: number };
  "fx:play-flight": FlightPayload;
}

/** Preload 注入到 window.receiptBridge 的强类型客户端接口 */
export interface ReceiptBridge {
  invoke<K extends keyof IpcInvokeMap>(
    channel: K,
    payload: IpcInvokeMap[K]["req"]
  ): Promise<IpcInvokeMap[K]["res"]>;
  send<K extends keyof IpcSendMap>(channel: K, payload: IpcSendMap[K]): void;
  on<K extends keyof IpcEventMap>(
    channel: K,
    handler: (payload: IpcEventMap[K]) => void
  ): () => void;
}

declare global {
  interface Window {
    receiptBridge: ReceiptBridge;
  }
}
```

### 4.3 原子落盘防损坏持久化与 Schema 迁移管线

在 `desk-typewriter/app/src/main/store.ts` 基础上强化升级，落地于 `src/main/store.ts`：

1. **Windows 友好的单飞串行异步原子落盘（Single-Flight Async Write-Sync-Close-Rename）**：
   - 运行期严禁在主进程高频阻塞同步 I/O，采用**单飞串行异步合并队列**（`writingPromise` + `dirtyPending` 标志位；打字草稿 `draft:save` 经 `120ms` 内存合并，而 `session:close` 携带 `finalDraft`、创建/修改待办则立即触发异步单飞刷盘）。
   - **Windows 句柄锁避坑规范**：使用 `node:fs/promises` 执行 `const fh = await open(tmpPath, "w")` -> `await fh.writeFile(json, "utf8")` -> `await fh.sync()` -> **`await fh.close()`（必须在 `rename` 前显式关闭文件描述符，否则 Windows NTFS 必报句柄占用！）** -> `await rename(tmpPath, stateFile)`。
   - **指数退避与终极兜底**：针对 Windows Defender 实时扫描或索引服务瞬时占用目标文件引发的 `EPERM | EACCES | EBUSY`，按 **`30ms -> 80ms -> 200ms -> 400ms` 执行 4 次指数退避重试**；若 4 次 `rename` 仍被锁，降级执行 `await copyFile(tmpPath, stateFile)` + `await unlink(tmpPath)` 确保数据不丢失。
   - **退出同步刷盘（`flushSync`）**：仅在 `app.on("before-quit")` 退出生命周期钩子中调用一次同步阻塞 `openSync -> writeFileSync -> fsyncSync -> closeSync -> renameSync`（失败同样 `copyFileSync` 兜底），保障进程退出瞬间 0 脏数据残留。
2. **损坏文件隔离自愈（Corrupt Backup & Fallback）**：
   - 启动读取时若 `JSON.parse` 失败或顶层结构非法，**绝不静默覆盖用户原始文件，也不允许主进程崩溃**：先将损坏文件重命名为 `state.json.corrupt-${Date.now()}` 留存供排查，随后回退至 `createDefaultStoreData()` 安全启动。
3. **链式版本迁移与字段级消毒管线（Schema Migration & Sanitization）**：
   - 维护纯函数表 `MIGRATIONS: Record<number, (raw: Record<string, unknown>) => Record<string, unknown>>`，按 `schemaVersion` 逐步演进。
   - 对所有输入与持久化字段执行严格消毒：如 `settings.receiptFormat.brandText = String(rawBrand ?? "").replace(/[\r\n]/g, " ").trim().slice(0, 32)`（强制上限 **32 字符**）、`volume` 钳制在 `[0, 1]`、`muted` 强转布尔值。
4. **领域不变量与幂等性守卫（`data-lead` 收口红线）**：
   - **状态切入 `"done"` 幂等守卫**：**仅当 `prevStatus !== "done"` 时**，才写入 `completedAt = Date.now()` 并固化 `creaseSeed = patch.creaseSeed ?? ticket.creaseSeed ?? generateCreaseSeed()`（若原已是 `"done"`，严禁重复覆写历史 `completedAt`！）；
   - **状态从 `"done"` 退回 `"pending" | "doing"`**：**必须清空 `completedAt = null`**，保留历史 `creaseSeed`；若该票带有未过期的 `dueAt > Date.now()`，同步重置 `dueNotified = false` 重新纳入 `DueScheduler`；
   - **`3秒悬停确认` 点击「撤回修改」流水号无损闭环**：主进程从 `tickets` 与 `ui.stagingQueue` 中原子移除该 `ticketId`，将其 `markdownText`、`dueOffsetMs`、`dueAt`、`dueLabel` 连同原流水号写入 `store.draft`（`reuseSerial = ticket.serial`, `restoredFromTicketId = ticket.id`）；即使期间并发投递了第 2 张票导致 `serialCounter` 已增长，用户改完重投时 `ticket:create` 识别到 `reuseSerial` 直接复用原单号并清空 `draft.reuseSerial`，做到**零字数丢失、零跳号浪费、零并发单号冲突**。

---

## 5. 渲染层核心子系统设计

### 5.1 中英文 IME 与打字机物理键位联动状态机

在桌面端打字机拟物交互中，中文拼音/五笔/日文假名输入法（IME）是最容易出现“候选框飞走、敲拼音时键盘静音不动、按空格/回车选词误触发投递或换行”的重灾区。本子系统采用以下四层状态隔离方案：

```mermaid
flowchart LR
    OSKey["物理键盘事件 (keydown / input / composition*)"] --> ImeTextarea["island 窗透明跟随 textarea#imeInput"]
    ImeTextarea --> PreFilter{"e.isComposing || e.keyCode===229 || e.key==='Process'?"}

    PreFilter -- "是 (处于中文拼音组字期)" --> CodeVisual["仅提取物理键位 e.code (KeyA-Z / Digit0-9 / Space)"]
    CodeVisual --> ForwardVis["island 单点播放合成键音 + IPC 驱动 typewriter 圆键帽下压"]
    ImeTextarea -- "compositionupdate(e.data)" --> PreeditSpan["小票光标前渲染虚线预编辑串 .rcp-composing"]
    PreFilter -- "严格拦截!" --> BlockHotkeys["屏蔽 Enter / Ctrl+Enter / Tab / 1-4 / Esc"]

    PreFilter -- "否 (英文直输 或 compositionend 选词上屏后)" --> TimeGuard{"timePickerOpen === true?"}
    TimeGuard -- "是 (内联提醒选择态)" --> TimeNav["1-4/0 秒选 · 方向键切高亮 · Enter确认 · Tab/Esc关闭"]
    TimeGuard -- "否" --> ShortcutRouter{"快捷键路由判定"}
    ShortcutRouter -- "Ctrl/Cmd + Enter" --> TearSubmit["撕票飞向圆形邮箱 + 入列 stagingQueue (3s)"]
    ShortcutRouter -- "Tab (强制 preventDefault)" --> ToggleTimeBar["展开/收起小票内联提醒时间选择条"]
    ShortcutRouter -- "Escape" --> HideSession["携带 finalDraft 关闭会话并同退隐去双舱"]
    ShortcutRouter -- "Enter / 普通字符" --> AppendDraft["写入 draftText + 重算吐纸高度 + sfx.feed()"]
```

#### 核心工程约束
1. **光标跟随式透明 `<textarea>` 与未吐纸稳态锚点（严禁退化到 `(0, 0)` 或 `display: none`）**：
   - `<textarea id="imeInput">` 保持 `position: fixed; width: 220px; height: 24px; opacity: 0.01; pointer-events: none; z-index: 20`，**绝不允许设置 `left: -9999px`、`width: 0` 或放入 `height: 0 / display: none` 折叠视口内**。
   - **双态定位锚点**：
     - **未吐纸待命态**（页面尚无 `.rcp-caret`）：固定锚定在顶部灵动岛底边正中央（`top: 44px; left: 50%; transform: translateX(-50%)`），**严禁因查不到光标节点而回退至 `(0, 0)` 屏幕左上角**；
     - **已吐纸输入态**：读取小票末尾 `<span class="rcp-caret">` 的 `getBoundingClientRect()`，动态同步 `top = Math.round(rect.bottom + 2)px`、`left = Math.round(rect.left)px`、`transform = "none"`，让系统中文候选框紧贴当前打字行正下方。
2. **`e.code` 物理键位联动与跨窗虚拟键焦点唤醒**：
   - 虚拟打字机键帽映射器 `resolvePhysicalKeyLabel(e.code)` **100% 依赖 `e.code` 查表**，保证中文输入法敲拼音期间（`e.key === "Process"`, `keyCode === 229`）每一击都伴随圆键帽 `3.5px / 90ms` 下陷回弹与清脆撞针声。
   - 用户用鼠标点击底部 `typewriter`（`focusable: false, acceptFirstMouse: true`）虚拟圆键帽时：`typewriter` 本地仅执行键帽按压动画并发送 `"session:virtual-key-press"`；主进程若检测到 `!islandWin.isFocused()` 先调用 `islandWin.focus()` 恢复 OS 输入焦点再转发 `"session:virtual-key"`；`island` 端若当前处于 `isComposing` 拼音组字态，先提交/清空残留预编辑串再执行虚拟按键动作、调用 `imeInput.focus()` 并**单点播放对应音效**（彻底杜绝双窗双响）。
3. **`Tab` 焦点防逃逸与 `timePickerOpen` 优先键盘路由**：
   - 在 `#imeInput` 的 `keydown` 中捕获 `e.code === "Tab"` 时，**必须在首行无条件执行 `e.preventDefault()`**（阻止浏览器默认焦点切换使 `#imeInput` 失焦）。
   - 当 `timePickerOpen === true`（且非 IME 组字态）时，键盘事件优先路由至内联提醒选择条：数字键 `1~4` / `0` 直接秒选预设档位并关闭时间条，`ArrowLeft / ArrowRight / ArrowUp / ArrowDown` 移动高亮 Chip，`Enter` 确认当前高亮档位，`Tab` 或 `Escape` 仅收起时间条并归还正文输入焦点（不误关整个打字机）。
4. **仅在真正出票时吐纸（零空白残边原则）**：
   - 双击 `Ctrl` 初次滑出灵动岛与打字机时，若 `draftText.length === 0 && composingText.length === 0 && !timePickerOpen && !draftDueLabel`，灵动岛状态屏亮起显示 `准备出票 · 敲字即吐纸`，但下方吐纸视口 `#feederViewport` 严格保持关闭（`height: 0; padding: 0; opacity: 0`）。
   - 敲下第 1 个字符（含第 1 个拼音字母触发 `compositionupdate`）或按下 `Tab` 打开内联提醒条时，`#feederViewport` 才伴随 `sfx.feed()` 步进马达声从 `302px` 锯齿槽向下吐出 `264px` 热敏小票。

### 5.2 XSS 安全的 Receipt-Flavored Markdown 引擎与子任务双向回写

热敏小票宽度紧凑（灵动岛单票 `264px`、邮箱连续长卷 `232px`），引入 `marked` / `markdown-it` 不仅增加冗余体积，且默认允许原始 HTML 存在 XSS 隐患。因此我们定制零依赖、100% XSS 免疫的 `src/shared/markdown.ts`：

#### 解析与安全转义管线（Strict Escape-First & Macro-Safe Pipeline）
1. **全字段与属性强制五字符 `escapeHtml` 铁律**：
   - 不仅是 Markdown 正文，凡渲染进入小票 HTML 模板的所有动态字段与 DOM 属性——包括 **`data-toggle-ticket="${escapeHtml(ticketId)}"`**、自定义小票抬头 **`escapeHtml(brandText)`**、提醒文案 **`escapeHtml(dueLabel)`**、流水单号 **`escapeHtml(serial)`**——必须 100% 经过 `escapeHtml`（转义 `&`, `<`, `>`, `"`, `'`），彻底封死属性逃逸与事件注入。
2. **行内槽位回填禁用字符串替换宏（防 `$& / $'` 篡改漏洞）**：
   - 提取 `` `inline code` `` 存入 `codeSlots` 后，在最终回填占位符 `\x00CODE_${idx}\x00` 时，**严禁直接传入字符串 `s.replace(token, html)`**（因为 JavaScript `String.prototype.replace` 会解析第 2 个字符串参数中的 `$&`、`$'`、`` $` ``、`$$` 替换宏，若用户在反引号代码里写了 `` `$'` `` 会导致后续 HTML 结构被拼接篡改！），**必须使用函数返回值形式 `s.replace(token, () => html)`**。
3. **原始行数组单遍索引扫描（围栏代码块前后 `data-toggle-line` 零行号漂移）**：
   - 严禁先把代码块 `replace` 成单行占位符再按 `\n` 切分行号（会导致代码块之后的所有 `- [ ]` 子任务行索引整体偏移错位！）。必须先执行一次 `const lines = markdownText.split("\n")`，在同一循环内按原始物理行下标 `i` 跟踪 `inCode` 状态并输出 `data-toggle-line="${i}"`，保证与 `toggleTaskLineAt(markdownText, i)` 严格 1:1 对齐：

```typescript
// src/shared/markdown.ts - XSS 安全解析与零漂移子任务双向回写核心实现
export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function parseInlineMarkdown(rawLine: string): string {
  let s = escapeHtml(rawLine);
  const codeSlots: string[] = [];
  s = s.replace(/`([^`]+)`/g, (_m, codeEscaped: string) => {
    const token = `\x00CODE_${codeSlots.length}\x00`;
    codeSlots.push(`<code class="md-inline-code">${codeEscaped}</code>`);
    return token;
  });
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong class="md-bold">$1</strong>');
  s = s.replace(/~~([^~]+)~~/g, '<del class="md-del">$1</del>');
  s = s.replace(/(^|[^*])\*([^*]+)\*/g, '$1<em class="md-em">$2</em>');
  codeSlots.forEach((html, idx) => {
    // 必须使用 () => html 函数回调，彻底免疫代码内容中的 $& / $' / $` 替换宏！
    s = s.replace(`\x00CODE_${idx}\x00`, () => html);
  });
  return s;
}

export function renderReceiptMarkdown(
  markdownText: string,
  opts: { interactiveTicketId?: string; tailHtml?: string } = {}
): string {
  const tailHtml = opts.tailHtml ?? "";
  const safeTicketAttr = opts.interactiveTicketId ? escapeHtml(opts.interactiveTicketId) : "";
  if (!markdownText && !tailHtml) return "";

  const lines = markdownText.split("\n"); // 唯一物理行基准，确保代码块前后行索引 i 零漂移
  const out: string[] = [];
  let inCode = false;
  let codeBuf: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const suffix = i === lines.length - 1 ? tailHtml : "";

    if (line.trim().startsWith("```")) {
      if (!inCode) {
        inCode = true;
        codeBuf = [];
      } else {
        inCode = false;
        out.push(`<pre class="md-code"><code>${escapeHtml(codeBuf.join("\n"))}${suffix}</code></pre>`);
      }
      continue;
    }
    if (inCode) {
      codeBuf.push(line);
      if (i === lines.length - 1) {
        out.push(`<pre class="md-code"><code>${escapeHtml(codeBuf.join("\n"))}${suffix}</code></pre>`);
      }
      continue;
    }

    if (/^---+$|^\*\*\*+$/.test(line.trim())) {
      out.push(`<hr class="md-hr"/>${suffix}`);
      continue;
    }
    const hMatch = /^(#{1,3})\s+(.*)$/.exec(line);
    if (hMatch) {
      out.push(`<div class="md-h md-h${hMatch[1].length}">${parseInlineMarkdown(hMatch[2])}${suffix}</div>`);
      continue;
    }
    const taskMatch = /^\s*[-*]\s+\[([ xX])\]\s+(.*)$/.exec(line);
    if (taskMatch) {
      const checked = taskMatch[1].toLowerCase() === "x";
      const cls = `md-task${checked ? " checked" : ""}${safeTicketAttr ? " interactive" : ""}`;
      const attrs = safeTicketAttr ? ` data-toggle-ticket="${safeTicketAttr}" data-toggle-line="${i}"` : "";
      out.push(
        `<div class="${cls}"${attrs}><span class="md-chk">${checked ? "✓" : ""}</span>` +
        `<span class="md-task-txt">${parseInlineMarkdown(taskMatch[2])}${suffix}</span></div>`
      );
      continue;
    }
    const ulMatch = /^\s*[-*]\s+(.*)$/.exec(line);
    if (ulMatch) {
      out.push(`<div class="md-li"><span class="md-bullet">▪</span><span>${parseInlineMarkdown(ulMatch[1])}${suffix}</span></div>`);
      continue;
    }
    const olMatch = /^\s*(\d+\.)\s+(.*)$/.exec(line);
    if (olMatch) {
      out.push(`<div class="md-li"><span class="md-num">${escapeHtml(olMatch[1])}</span><span>${parseInlineMarkdown(olMatch[2])}${suffix}</span></div>`);
      continue;
    }
    const qMatch = /^\s*>\s?(.*)$/.exec(line);
    if (qMatch) {
      out.push(`<div class="md-quote">${parseInlineMarkdown(qMatch[1])}${suffix}</div>`);
      continue;
    }
    out.push(`<div class="md-p">${parseInlineMarkdown(line) || (suffix ? "" : "&nbsp;")}${suffix}</div>`);
  }
  return out.join("");
}

export function toggleTaskLineAt(markdownText: string, lineIndex: number): { changed: boolean; nextText: string } {
  const lines = markdownText.split("\n");
  if (lineIndex < 0 || lineIndex >= lines.length) {
    return { changed: false, nextText: markdownText };
  }
  const target = lines[lineIndex];
  let changed = false;
  const replaced = target.replace(/^(\s*[-*]\s+\[)([ xX])(\]\s+)/, (_m, prefix: string, mark: string, suffix: string) => {
    changed = true;
    return `${prefix}${mark.toLowerCase() === "x" ? " " : "x"}${suffix}`;
  });
  if (!changed) return { changed: false, nextText: markdownText };
  lines[lineIndex] = replaced;
  return { changed: true, nextText: lines.join("\n") };
}
```

### 5.3 连续长卷棘轮步进吐纸、揉纸团动画与实时 WebAudio 合成管线

#### 5.3.1 连续长卷棘轮步进吐纸数学模型（杜绝原地拉伸感）

点击 `58px` 圆形邮箱图标时，严禁使用简单的 CSS `opacity` 淡入或 `scaleY` 拉伸，必须复刻真实 POS 热敏机**“纸卷从出纸槽内部一格一格向下推进吐出”**的物理运动：

- **双层裁剪位移几何（吐出 `44ms / 34px` · 卷回 `28ms / 48px`）**：
  - 外层视口 `#mbRollStage`：负责裁剪可见高度 `curH`（步进动画期间设 `overflow: hidden`，吐纸完毕切换为 `overflow: visible`）；
  - 内层推纸滑块 `#mbRollMover`：内部包裹滚动容器 `#mbRollScroll`（横向 Flex 容纳 `48px` 物理分类书签 `#paperLeftTabs` 与 `232px` 骑缝齿孔相连长卷 `#continuousPaper`），离线测量自然高度 `fullH = mbRollMover.offsetHeight`。
  - **向下步进吐纸迭代**（每步 `STEP = 34px`，周期 `44ms`，每步触发 `sfx.stepTick()`）：
    $$\text{height}(\text{stage}) = \text{curH}, \quad \text{transform}(\text{mover}) = \text{translateY}(\text{curH} - \text{fullH})$$
  - **步进卷回迭代**（再次点击圆图标或出纸轴触发 `sfx.feed()`，按每步 **`STEP = 48px`**，周期 **`28ms`** 反向递减 `curH` 至 `0` 后收拢 `248px` 出纸轴并清空长卷 DOM）。
  - **滚动溢出与末节状态菜单防裁切契约**：根据 CSS Overflow 规范，开启 `overflow-y: auto` 会使同元素的 `overflow-x: visible` 被浏览器强制计算为 `auto`。因此 `#mbRollScroll` 必须将 `#paperLeftTabs` 与 `#continuousPaper` 一并纳入自身宽度内并显式留足左右阴影余量（`padding: 4px 12px 14px`），且当展开任一节右上角状态微菜单时为 `.continuous-paper` 追加 **`.menu-open`（`padding-bottom: 92px`）**，确保最后一节纸张的下拉菜单在 `415px` 最大滚动视口内 100% 完整舒展可点击。
- **跨异构 DPI 边界感知、左右书签镜像与 `win.setBounds` 窗口重锚定**：
  - 主进程监听 `screen.on("display-metrics-changed" | "display-added" | "display-removed")` 及拖拽消息，**严禁调用 `win.setPosition`**，统一根据 `58×58px` 圆图标在当前显示器 `workArea` 中的中心坐标 `(orbCx, orbCy)` 动态计算 `mailbox` 窗口（`420×640`）的锚点偏移并执行 `win.setBounds({ x, y, width: 420, height: 640 })`：
    - **右半屏默认态**（`orbCx >= workArea.x + 0.45 * workArea.width`）：圆图标锚定在 `mailbox` 窗**右端**，悬停卡位于圆图标左侧 `14px`；出纸轴（外宽 `248px`、内黑缝 `238px`）向左舒展，**`48px` 分类书签位于 `232px` 纸带左侧**，纸带与上方 `238px` 出纸黑缝居中同轴对齐。
    - **左半屏镜像态（`.align-left`）**（`orbCx < workArea.x + 0.45 * workArea.width`）：主进程将 `mailbox` 窗 `bounds.x` 重锚定使圆图标位于窗口**左端**（向右留出悬停卡与长卷空间防窗界裁切）；悬停卡翻转至圆图标右侧 `14px`（`.side-right`）；出纸轴向右舒展，且 **`48px` 物理分类书签镜像翻转至 `232px` 连续纸带右侧（`.tabs-right`，圆角 `0 7px 7px 0`）**，从而保证 `232px` 纸带依然严丝合缝正对上方 `238px` 出纸缝，绝不发生轴纸错位或左屏边裁切！
    - **近底边缘反向吐纸态（`.spit-up`）**（`workArea.bottom - orbBottom < 240px`）：主进程将 `mailbox` 窗 `bounds.y` 重锚定使圆图标位于窗口**底端**（向上留出完整长卷净空）；出纸轴翻转至圆图标正上方 `4px`，连续长卷按 `translateY(fullH - curH) -> 0` **向上**步进吐出，滚动区高度约束为 `maxHeight = Math.min(415, orbTop - workArea.y - 44)px`（正常向下吐纸时为 `Math.min(415, workAreaBottom - orbBottom - 44)px`）。

#### 5.3.2 软纸揉团（WebGL2 + 36 顶点多边形双模引擎）与抛物线飞票

复用并校准 `desk-typewriter` 与 `PRD §3.3 / §3.5` 已验证动效参数：

1. **原位揉成纸团（`540ms` Crumple In-Place）**：
   - **首选通道（WebGL2 Ridged-FBM 着色器）**：盖下 `-14°` 红色「已完成」印章并原地停顿 **`600ms`** 后，将小票 DOM 绘制到离屏 2D `<canvas>` 生成纹理，顶点着色器按四角先向中心卷曲、多倍频 Ridged Noise 生成折痕法线，在 **`540ms`** 内坍缩为直径约 `50px` 的不规则立体纸团，同步触发 `sfx.crumple()`（6 段间隔 `44ms` 折纸声）。
   - **零依赖降级通道（`36` 顶点极角对齐 `clip-path`，`540ms`）**：在无 WebGL2 环境自动降级为 `rectPoints(w, h, 36)` -> `midPoints` -> `ballPoints(w, h, 36, 0.16)` 的三关键帧 `clip-path: polygon(...)`（时长 `540ms`，旋转 `22°~42°`，明度 `0.92`）+ 叠加 `16` 层 `makeCreaseBackground(16)` 折痕光影。
2. **跨窗双模式抛物线飞行（`fx` 窗）**：
   - **撕票飞向悬停区（`460ms`）**：按 `Ctrl + Enter` 撕票时，小票克隆体从顶部灵动岛原位沿微弧轨迹（中点下沉 `+18px`、旋转 `+4deg` -> 终点紧贴圆邮箱旁 `14px` 微倾 `-1.5deg`）飞行 `460ms` 落入 `stagingQueue`。
   - **纸团高抛入箱（`440ms`）**：揉团完成后沿二次贝塞尔高抛弧线（顶点抬升 `36~45px`、空中翻滚 `270°`、缩放至 `0.35`）在 `440ms` 内落入 `58px` 圆形邮箱投递口：
     $$y(t) = (1-t)^2 y_0 + 2(1-t)t \cdot y_{\text{peak}} + t^2 y_1$$
     落地瞬间播放 `sfx.swallow()` 并触发圆图标 `420ms` 果冻吞咽回弹。

#### 5.3.3 实时 WebAudio 物理合成节点拓扑

```mermaid
flowchart LR
    subgraph Generators["实时物理声源发生器 (0 外部采样)"]
        Osc["OscillatorNode (五声音阶基频 + 泛音 + 滑音包络)"]
        Noise["1-Ch Noise AudioBuffer (指数衰减包络 (1 - i/len)^k)"]
    end

    subgraph Shaping["滤波与瞬态塑形"]
        Biquad["BiquadFilterNode (bandpass / highpass 共振峰塑形)"]
        Env["GainNode (指数起音 2~4ms + 自然衰减)"]
    end

    subgraph MixBus["双总线空间混音台"]
        Dry["Master Dry Gain (主音量 0..1)"]
        Send["Reverb Send Gain (乐器音色包混响发送量)"]
        Conv["ConvolverNode (2.0s 程序化立体声指数衰减脉冲响应)"]
        Dest["AudioContext.destination"]
    end

    Osc --> Env
    Noise --> Biquad --> Env
    Env --> Dry
    Env --> Send --> Conv --> Dry
    Dry --> Dest
```

- **全场景统一合成音效 API 契约（`src/renderer/common/sound.ts`，与 PRD §5.3 100% 对齐）**：
  - 当 `settings.muted === true || settings.volume <= 0` 时，音频上下文入口直接短路返回 `null`，**0 节点分配、0 CPU 开销**。
  - `sfx.key(ch)`：支持 4 套音色实时切换——`typewriter`（`42ms 1750~2430Hz` 撞针带通噪声 + `20ms 310Hz` 机身木腔共振）、`music`（3 八度大调五声音阶 `PENTA = [0,2,4,7,9]` 确定性音高映射 + 二倍频泛音 + 琴槌瞬态 + 混响）、`drop`（`0.55f -> 1.5f` 55ms 指数上滑水滴声 + 混响）、`marimba`（基频 + 四倍频木质泛音 + `900Hz` 槌击瞬态）；
  - `sfx.space()`：空格、退格、`Tab` 开合、展开下拉菜单、切换主题的轻巧机械限位声（`30ms, 1300Hz` 带通噪声）；
  - `sfx.feed()`：首次吐纸、换行长高、召唤邮箱、卷回连续长卷的步进马达推纸声（`75ms 560Hz` 滚轮摩擦 + 延迟 `20ms` 的 `2400Hz` 棘轮卡扣声）；
  - `sfx.stepTick()`：连续长卷每 `44ms` 向下/向上吐出一格（`34px`）的轻快棘轮声（`36ms 680~820Hz` 微随机抖动 + `2450Hz` 金属齿音）；
  - `sfx.tear()`：`Ctrl + Enter` 撕下小票或长卷菜单「撕掉此节」的纸纤维断裂声（`240ms 2700Hz` 宽带噪声 + `1200Hz` 尾音）；
  - `sfx.swallow()`：3s 悬停结束吸入圆形邮箱、提醒卡点「收起」或纸团入箱的气动吸入声（`320Hz -> 640Hz` 上滑正弦 + `420Hz` 风道声）；
  - `sfx.stamp()`：完成待办盖下 `-14°` 红色「已完成」印章的厚重桌面顿击声（`110ms 190Hz` 低频冲击 + `1600Hz` 木柄瞬态）；
  - `sfx.crumple()`：`540ms` 揉纸团期间以 `44ms` 间隔循环触发 6 段随机带通折皱声（`1250~3350Hz`）；
  - `sfx.mailboxAlert()`：定时待办到期圆形邮箱跳出摇晃的双音金属铃 + 吐纸复合音（`t=0ms E6 1318.5Hz` -> `t=130ms A6 1760Hz` -> `t=240ms` 自动衔接 `sfx.feed()`）。

---

## 6. 强制工程防回归红线（五大高危坑编码铁律）

以下 5 条红线源自原型验证阶段与 `desk-typewriter` 实战中踩过的真实高危缺陷，**任何违反任一条的提交在 `frontend-lead` / `desktop-lead` / `qa-release-lead` 评审环节必须无条件判 `REWORK`**：

### 红线 ①：严禁在 `height: auto + max-height` 容器内对滚动列表使用 `flex: 1`
- **故障机理**：当外层容器（如 `#mbRollStage` 或面板弹层）只有 `max-height` 而无显式 `height`（`height: auto`）时，CSS Flexbox 规范会将子项 `flex: 1`（即 `flex: 1 1 0%`）的基准尺寸解析为 **`0px`**，配合 `overflow-y: auto` 直接导致整个待办长卷列表**高度塌陷为 `0px` 完全不可见**！
- **编码铁律**：
  ```css
  /* ❌ 严禁写法：必定在 height: auto 容器中塌陷为 0px！ */
  .mb-roll-scroll { flex: 1; overflow-y: auto; }

  /* ✅ 强制标准写法：显式指定独立 max-height (<= 415px)，禁用 flex: 1；
   * 注意：overflow-y: auto 会将 overflow-x: visible 强制降级为 auto，
   * 故必须将 48px 书签与 232px 纸带一同包裹在内部并预留 padding 防裁切！ */
  .mb-roll-scroll {
    display: flex;
    align-items: flex-start;
    flex: 0 0 auto;
    max-height: var(--roll-max-h, 415px);
    padding: 4px 12px 14px;
    overflow-y: auto;
    overflow-x: hidden;
  }
  .continuous-paper.menu-open {
    padding-bottom: 92px; /* 确保最后一节右上角状态微菜单完整舒展不被底部滚动边界裁切 */
  }
  ```

### 红线 ②：折叠吐纸视口关闭态必须归零 `height / padding / opacity` 并清空 DOM
- **故障机理**：在小票吐纸视口 `#feederViewport` 或 `#mbRollStage` 上使用 `box-sizing: border-box` 时，若元素默认带有 `padding-bottom: 18px`（用于容纳底部阴影），即使设置 `height: 0px`，`border-box` 仍会被 `padding` 撑开 `18px` 高度，导致未敲字或收起后**灵动岛与圆形邮箱下方永远挂着一截丑陋的白色残纸边**！
- **编码铁律**：
  ```css
  /* ✅ 关闭态必须三归零，仅在 .open 激活态才赋予 padding 与不透明度 */
  .ticket-feeder-viewport {
    height: 0;
    padding: 0;
    opacity: 0;
    overflow: hidden;
    pointer-events: none;
  }
  .ticket-feeder-viewport.open {
    padding: 0 8px 20px;
    opacity: 1;
    pointer-events: auto;
  }
  ```
  且收起动画结束回调中必须同步执行 `liveReceiptEl.replaceChildren()` 清空残留节点。

### 红线 ③：自由拖拽必须在指针位移 `>= 6px` 后才惰性调用 `setPointerCapture`
- **故障机理**：`desk-typewriter` 早期在 `pointerdown` 第一行立刻调用 `container.setPointerCapture(e.pointerId)`。一旦父容器（`#mailboxUnit`）立即劫持指针，浏览器会将后续 `pointerup` 的事件目标重定向到父容器，**导致子元素（如圆形邮箱边缘的 `⚙️` 迷你设置按钮，以及圆图标自身的 `click` 展开长卷事件）被彻底吞没失效**！
- **编码铁律**：
  ```typescript
  // ✅ 强制标准写法：位移满 6px 才惰性 setPointerCapture + pointercancel 清理 + 捕获期 click 抑制防拖拽松手误开长卷！
  let dragging = false;
  let captured = false;
  let suppressNextClick = false;

  // 捕获期拦截拖拽松手瞬间派生出的合成 click 事件
  orbEl.addEventListener("click", (e) => {
    if (suppressNextClick) {
      suppressNextClick = false;
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }, true);

  orbEl.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest(".mb-gear-btn")) return;
    const startX = e.screenX, startY = e.screenY;
    const onMove = (ev: PointerEvent) => {
      if (!dragging && Math.hypot(ev.screenX - startX, ev.screenY - startY) < 6) return;
      if (!captured) {
        dragging = true;
        captured = true;
        orbEl.setPointerCapture(ev.pointerId); // 仅在真正拖动 >=6px 后才惰性捕获！
      }
      window.receiptBridge.send("mailbox:drag-move", { screenX: ev.screenX, screenY: ev.screenY });
    };
    const finishPointer = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finishPointer);
      window.removeEventListener("pointercancel", finishPointer);
      if (captured && orbEl.hasPointerCapture(ev.pointerId)) orbEl.releasePointerCapture(ev.pointerId);
      if (dragging) suppressNextClick = true;
      dragging = false;
      captured = false;
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finishPointer);
    window.addEventListener("pointercancel", finishPointer);
  });
  ```

### 红线 ④：Windows 中文输入法 `e.key === "Process"` / `keyCode === 229` 全兼容
- **故障机理**：在 Windows 中文输入法激活状态下，哪怕尚未输入拼音，按下物理键甚至修饰键时渲染层 `KeyboardEvent.key` 也常返回 `"Process"`（`keyCode === 229`）。任何依赖 `e.key === "Control"` 或 `e.key.toUpperCase()` 的逻辑都会在中文输入法下全部失灵！
- **编码铁律**：
  - 修饰键双击检测与打字机虚拟圆键帽映射**一律读取 `e.code`**（`"ControlLeft"`, `"AltLeft"`, `"KeyA"`, `"Digit1"`, `"Space"`）；
  - 凡涉及 `Enter` / `Tab` / `Escape` 业务快捷键拦截，**第一行必须前置守卫**：
    `if (e.isComposing || e.keyCode === 229 || e.key === "Process") return;`。

### 红线 ⑤：物理出纸槽开口宽度必须严格大于热敏纸张宽度
- **故障机理**：若出纸槽黑缝宽度小于或等于下方吐出的小票宽度，视觉上会出现“宽纸片凭空悬浮贴在窄金属缝外侧”的穿帮割裂感。
- **编码铁律（精确几何不变量契约，直接写入自动化 E2E 几何走查断言）**：
  - **顶部灵动岛激活态**：外壳 `.dynamic-island.active` 宽 `328px`，锯齿出纸黑槽 **`.island-slot-bar === 302px`**，严格大于下方吐出热敏单票 **`.receipt === 264px`**（左右各留 `19px` 槽口包裹余量）；
  - **右上角圆形邮箱展开态**：展开后的窄条出纸轴外宽 **`.mb-history-basket === 248px`**，内置黑色出纸缝 **`.mb-exit-slot === 238px`**，严格大于下方/上方吐出的连续长卷纸带 **`.continuous-paper === 232px`**（轴外壳左右各包 `8px`，黑缝左右各包 `3px` 余量，且在 `.align-left` 右置书签镜像态下保持 100% 同轴居中对齐）。

---

## 7. 标准源码目录结构、测试策略与跨平台打包里程碑（M1~M4）

### 7.1 标准源码目录结构

```text
E:\work\code\todolist\todolist\
├── docs/
│   └── TDD.md                         # 本工程级技术设计文档
├── native/                            # 零 Node-ABI 耦合的轻量全局键盘+离散指针钩子辅助进程
│   ├── hook-win/
│   │   ├── Program.cs                 # Win32 WH_KEYBOARD_LL + 离散鼠标按下/滚轮 -> stdout JSON-Lines
│   │   └── drt-hook.csproj
│   └── hook-mac/
│       ├── main.swift                 # Cocoa AXIsProcessTrusted + CGEventTap/NSEvent -> stdout JSON-Lines
│       └── build.sh
├── scripts/
│   └── verify-native-hook.mjs         # 打包前置硬门禁：校验 drt-hook 存在、非空且 macOS 具备 +x 权限
├── resources/
│   ├── icon.png                       # 应用与安装包图标 (1024x1024)
│   └── trayTemplate.png               # 系统托盘极简图标 (适配 macOS Template Image & Win DPI)
├── src/
│   ├── shared/                        # 主进程与渲染进程共享纯类型与零依赖纯算法 (100% Vitest 覆盖)
│   │   ├── domain.ts                  # TodoTicket / AppSettings / DraftState / Snapshot 模型
│   │   ├── ipc-types.ts               # IpcInvokeMap / IpcSendMap / IpcEventMap / ReceiptBridge
│   │   ├── markdown.ts                # XSS 安全 Receipt-Flavored Markdown 解析与行号勾选翻转
│   │   └── themes.ts                  # 4 套统一色调 CSS 变量字典 (mint / braun / obsidian / chomp)
│   ├── main/                          # Electron 主进程
│   │   ├── index.ts                   # App 单实例锁、生命周期、托盘与 IPC 总线装配
│   │   ├── store.ts                   # SSOT 内存状态、.tmp->fsync->rename 原子落盘、Schema 迁移
│   │   ├── windows.ts                 # 5 透明/模态窗口编排、跨屏停靠定位与穿透防死锁看门狗
│   │   ├── global-hook.ts             # 原生钩子子进程守护 + Electron 组合键兜底接入
│   │   ├── hotkey-fsm.ts              # 防误触单修饰键双击 FSM (严格 <=450ms + 组合键污染抑制)
│   │   ├── due-scheduler.ts           # 最近到期单 setTimeout 调度器 + powerMonitor 休眠恢复补发
│   │   └── tray.ts                    # 极简系统托盘兜底菜单 (写小票 / 显隐邮箱 / 设置 / 自启 / 退出)
│   ├── preload/
│   │   └── index.ts                   # contextIsolation + sandbox 双白名单安全桥接
│   └── renderer/                      # 模块化无框架多窗口前端
│       ├── common/
│       │   ├── tokens.css             # 4 套共享工业设计色板 CSS Variables 与热敏纸公共样式
│       │   ├── hit-guard.ts           # ResizeObserver HitRects 缓存与去重鼠标穿透上报器
│       │   ├── sound.ts               # WebAudio 实时物理合成器 (9 标准方法 + 4 音色包 + muted 短路)
│       │   ├── paper-fx.ts            # 锯齿撕口 SVG、16层折痕 CSS 生成器、WebGL2 + 36顶点/540ms 多边形揉纸团
│       │   └── receipt-view.ts        # 单票与连续长卷通用 DOM 渲染器 (印章、条形码、内联时间条)
│       └── windows/
│           ├── island/                # 顶部灵动岛吐票窗 + 光标跟随透明 IME textarea
│           │   ├── island.html
│           │   ├── island.css
│           │   └── island.ts
│           ├── typewriter/            # 底部无纸拟物机械打字机窗 (focusable: false)
│           │   ├── typewriter.html
│           │   ├── typewriter.css
│           │   └── typewriter.ts
│           ├── mailbox/               # 58px 圆形邮箱 + 3s 悬停接票区 + 棘轮步进连续长卷窗
│           │   ├── mailbox.html
│           │   ├── mailbox.css
│           │   └── mailbox.ts
│           ├── settings/              # 屏幕居中设置中心模态窗 (实时预览)
│           │   ├── settings.html
│           │   ├── settings.css
│           │   └── settings.ts
│           └── fx/                    # 跨窗抛物线纸团飞行特效覆盖窗
│               ├── fx.html
│               ├── fx.css
│               └── fx.ts
├── tests/                             # 自动化质量门禁
│   ├── unit/
│   │   ├── hotkey-fsm.test.ts         # 纯双击、超时、长按、Ctrl+C/V 连续复制粘贴零误触、Alt+Tab 抑制
│   │   ├── markdown.test.ts           # 全语法解析、<script>/onerror XSS 转义、- [ ] 行号精确翻转
│   │   ├── store.test.ts              # 原子写入、损坏备份自愈、done<->pending 时间戳清理、3s 撤回草稿恢复
│   │   └── due-scheduler.test.ts      # 最近任务唤醒、跨休眠时钟跳变批量合并补提醒、幂等防重响
│   └── e2e/
│       └── geometry-redlines.spec.ts  # 5 大防回归红线真实 DOM 几何与交互断言
├── build.mjs                          # esbuild 亚秒级多入口构建脚本
├── package.json
└── tsconfig.json
```

### 7.2 自动化测试策略（Vitest + 真实几何防塌陷断言）

1. **纯逻辑单元测试（Vitest，`npm test` 必须在 `< 2s` 内 100% 全绿）**：
   - `hotkey-fsm.test.ts`：覆盖 `<= 450ms`（默认 `maxGapMs === 450`）纯双击 `ControlLeft/Right` 触发；`> 450ms` 超时不触发；按住 `> 250ms` 长按抑制；**重点必测连续 `Ctrl+C` (t=0..90ms) -> `Ctrl+V` (t=200..290ms) 严格 0 误触发**；`Alt+Tab` 严格 0 误触发；鼠标按下/滚轮 `poisonByPointer()` 污染抑制。
   - `markdown.test.ts`：覆盖标题、引用、分割线、围栏代码块内特殊符号免解析、**反引号代码内含 `` `$&` / `$'` `` 替换宏不破坏后续 HTML**、恶意 `<img src=x onerror=alert(1)>` 与属性注入 100% 转义、**多段围栏代码块前后的 `- [ ]` 物理行号 `data-toggle-line` 零漂移精确翻转**。
   - `store.test.ts`：覆盖单飞异步原子写入与 Windows `EPERM/EBUSY` 退避重试、半截非法 JSON `.corrupt-*` 备份自愈、重复置 `done` 幂等不覆盖 `completedAt`、`done -> doing` 清理 `completedAt === null` 且保留 `creaseSeed`、`brandText` 32 字符截断消毒、`ticket:undo-staging` 撤回重投 `reuseSerial` 流水号无损复用。
   - `due-scheduler.test.ts`：使用 `vi.useFakeTimers()` 验证 `!dueNotified` 过滤不产生 `delay = 0` 死循环、0 轮询单定时器切换、模拟系统休眠 2 小时恢复后 3 张逾期小票合并推入 `stagingQueue` 响铃一次且幂等不重响。
2. **DOM 几何与防回归 E2E 断言（`geometry-redlines.spec.ts`）**：
   - **待机零遮挡断言**：启动后未按键时，`island` / `typewriter` / `mailbox` 窗口 `isVisible() === false`，且任何激活窗口在收起态下的吐纸视口 `getBoundingClientRect().height === 0`（无 `border-box` 残纸边）；
   - **长卷防塌陷与末节菜单无裁切断言**：点击圆形邮箱步进吐纸完成后，`#mbRollScroll` 的 `offsetHeight > 80` 且 `<= 415`（严防 `flex: 1` 高度塌陷为 0），点开最后一节状态菜单时 `.continuous-paper.menu-open` 菜单完整处于滚动可视域内；
   - **槽宽包裹精确不变量断言**：实测灵动岛激活态 `.island-slot-bar.offsetWidth === 302`（严格 `> .receipt.offsetWidth === 264`），且圆形邮箱展开态 `.mb-history-basket.offsetWidth === 248`、`.mb-exit-slot.offsetWidth === 238`（严格 `> .continuous-paper.offsetWidth === 232`）；
   - **拖拽、跨边镜像与点击共存断言**：在 `#mailboxUnit` 上位移 `2px` 抬起必触发长卷展开/收起；在 `.mb-gear-btn` 上点击必弹出居中 `settings` 窗；位移 `40px` 拖动必通过 `setBounds` 平滑更新坐标且松手瞬间捕获期 `click` 守卫生效、绝不误展开长卷；拖至左边缘（`.align-left` 书签右置）与底边缘（`.spit-up` 向上吐纸）均无窗界裁切。

### 7.3 跨平台打包规范与原生钩子硬门禁（`electron-builder`）

借鉴 `desk-typewriter/app/package.json` 的生产配置，**以构建硬门禁彻底封堵 `qa-release-lead` 否决项第 3 条（遗漏原生钩子二进制或丢失可执行位导致安装包双击热键静默失效）**：

- **`package.json` 构建与打包前置门禁脚本契约**：
  ```json
  {
    "scripts": {
      "build:js": "node build.mjs",
      "build:native:win": "dotnet publish native/hook-win/drt-hook.csproj -c Release -r win-x64 -o build/win",
      "build:native:mac": "sh native/hook-mac/build.sh",
      "verify:native": "node scripts/verify-native-hook.mjs",
      "prepack:win": "npm run build:native:win && npm run build:js && node scripts/verify-native-hook.mjs --platform=win32",
      "prepack:mac": "npm run build:native:mac && npm run build:js && node scripts/verify-native-hook.mjs --platform=darwin",
      "dist:win": "npm run prepack:win && electron-builder --win --x64",
      "dist:mac": "npm run prepack:mac && electron-builder --mac --arm64 --x64"
    }
  }
  ```
- **打包前置硬校验脚本（`scripts/verify-native-hook.mjs`）**：
  ```javascript
  // scripts/verify-native-hook.mjs — 缺失原生钩子或无 +x 权限时直接以非零退出码阻断打包！
  import { existsSync, statSync } from "node:fs";
  import { join } from "node:path";

  const argPlat = process.argv.find((a) => a.startsWith("--platform="))?.split("=")[1] ?? process.platform;
  const rel = argPlat === "win32" ? join("build", "win", "drt-hook.exe") : join("build", "mac", "drt-hook");

  if (!existsSync(rel)) {
    console.error(`[FATAL][qa-release-lead] Native hook binary missing: ${rel}. Packaging aborted!`);
    process.exit(1);
  }
  const st = statSync(rel);
  if (!st.isFile() || st.size < 1024) {
    console.error(`[FATAL][qa-release-lead] Native hook binary invalid/empty (${st.size}B): ${rel}`);
    process.exit(1);
  }
  if (argPlat === "darwin" && (st.mode & 0o111) === 0) {
    console.error(`[FATAL][qa-release-lead] macOS native hook lacks executable (+x) permission: ${rel}`);
    process.exit(1);
  }
  console.log(`[OK] Verified native hook binary: ${rel} (${st.size} bytes)`);
  ```
- **原生钩子生产态资源解包映射**：
  - Windows：`extraResources: [{ "from": "build/win/drt-hook.exe", "to": "drt-hook.exe" }]`，输出目标 `nsis`（用户级免管理员一键安装 + 便携单文件 `portable`）。
  - macOS：`extraResources: [{ "from": "build/mac/drt-hook", "to": "drt-hook" }]`，`extendInfo: { "LSUIElement": true }`（Dock 栏零图标静默驻留，完美契合“平时 100% 隐身桌面”定位），输出 Universal/arm64 `dmg`。
- **运行期路径统一解析器**：
  ```typescript
  export function resolveHookHelperPath(): string | null {
    const bin = process.platform === "win32" ? "drt-hook.exe" : process.platform === "darwin" ? "drt-hook" : null;
    if (!bin) return null;
    const fullPath = app.isPackaged
      ? join(process.resourcesPath, bin)
      : join(app.getAppPath(), "build", process.platform === "win32" ? "win" : "mac", bin);
    return existsSync(fullPath) ? fullPath : null;
  }
  ```

### 7.4 分期交付里程碑与组负责人收口门禁（M1 ~ M4）

```mermaid
flowchart LR
    M1["M1: 核心底座与契约层 (Store SSOT + IPC + 双击钩子 FSM)"] --> Gate1{"data-lead & desktop-lead 收口"}
    Gate1 -- "PASS" --> M2["M2: 灵动岛 + 无纸打字机闭环 (跨窗 IME + Markdown + WebAudio)"]
    Gate1 -- "REWORK" --> M1
    M2 --> Gate2{"frontend-lead & design-lead 收口"}
    Gate2 -- "PASS" --> M3["M3: 58px 圆邮箱 + 步进长卷 + 居中设置 (穿透 + 揉纸飞行 + 到期唤醒)"]
    Gate2 -- "REWORK" --> M2
    M3 --> Gate3{"全组 Lead 联审 5 大防回归红线"}
    Gate3 -- "PASS" --> M4["M4: E2E 几何回归与跨平台安装包 (Vitest + Win NSIS / macOS DMG)"]
    M4 --> FinalGate["qa-release-lead 终验签字交付"]
```

| 里程碑 | 交付核心内容 | 负责职能组 | 准出验收标准（Exit Criteria） |
| :--- | :--- | :--- | :--- |
| **M1：底座与全局热键引擎** | `build.mjs` 工具链、`shared/` 契约、`Store` 原子持久化、`ModifierDoubleTapDetector` + `drt-hook` 原生子进程、5 窗口骨架与 `HitGuard` 穿透协议、系统托盘。 | `03 桌面原生组` + `04 数据领域组` | `tsc --noEmit` 零错误；`store.test.ts` 与 `hotkey-fsm.test.ts` 100% 通过；待机态桌面 100% 可穿透点击，连续 `Ctrl+C -> Ctrl+V` 零误触，`双击 Ctrl` / `双击 Alt` 毫秒级响应。 |
| **M2：灵动岛与打字机双生输入** | `island` + `typewriter` 同进同退动画、透明跟随 `<textarea>` 中英文 IME 全联动、`e.code` 圆键帽动画、4 套 WebAudio 实时合成音色、XSS 安全 Markdown 实时吐纸与 `Tab` 内联提醒条。 | `01 产品设计组` + `02 前端交互组` | `markdown.test.ts` 100% 通过；未敲字零残纸边露出；Windows 中文输入法敲拼音候选框紧随光标、圆键帽同步发声、空格/回车选词零误触快捷键；按 `Esc` 草稿 100% 保留。 |
| **M3：圆形邮箱、步进长卷与设置中心** | `58px` 可跨屏拖拽圆邮箱、`fx` 撕票揉团抛物线飞行、`3s` 悬停确认与无损撤回、棘轮步进连续长卷（左侧分类 Tab + 右上角状态印章 + `- [ ]` 点击回写）、`DueScheduler` 到期吐票响铃、屏幕居中 `settings` 实时预览与 4 套统一色调切换。 | `01` + `02` + `03` + `04` 四组联调 | `due-scheduler.test.ts` 通过；长卷无 `flex:1` 塌陷；惰性 `setPointerCapture` 确保拖拽圆图标与点击 `⚙️`/展开长卷互不吞事件；修改主题/纸色/字段时全窗口毫秒级同步刷新。 |
| **M4：全量回归与安装包交付** | `geometry-redlines.spec.ts` 五大红线自动化几何断言、冷启动与空闲内存压测、`electron-builder` 打包脚本与 `extraResources` 原生钩子解包验证。 | `05 质量与交付组` (`qa-release-lead` 终审) | 全量单测 + 几何断言全绿；空闲 CPU `0%`；生产安装包在洁净目录下双击热键、音效、持久化、休眠唤醒提醒与多屏拖拽全部工作正常。 |

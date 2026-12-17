---
description: 灵动小票待办（Desk Receipt Todo）项目研发宪章、多智能体研发团队拓扑与分组负责人评审收口规范
---

# Desk Receipt Todo · 研发宪章与多 Agent 团队规范 (`AGENTS.md`)

本项目是一款跨平台（Windows / macOS）拟物化桌面灵感与待办软件（受 `desk-typewriter` 启发，基于 Electron + TypeScript + WebAudio API 构建）。所有参与本仓库研发的主 Agent 与子 Agent 必须遵守本规范。

---

## 一、产品核心交互与视觉设计红线（强制遵守 `docs/DESIGN_SYSTEM.md`）

> 任何新增界面、弹窗、控件或动效修改前，**必须先阅读并严格遵循 [`docs/DESIGN_SYSTEM.md`](docs/DESIGN_SYSTEM.md)**。核心不可违背红线如下：

1. **平时 100% 零遮挡隐身桌面**：待机状态下，顶部单灵动岛完全隐藏，绝不遮挡底层软件视线或拦截鼠标点击；未完成待办数展示在系统托盘。
2. **VisionOS 黑曜石液态流光单灵动岛架构**：
   - 全局快捷键 **`双击 Alt`**（可在设置中录制其他双击键）触发屏幕顶部中央**单灵动岛**；已彻底移除独立像素小电脑与底部虚拟打字机键盘（保留 WebAudio 实时合成机械音效）。
   - **三态合一**：敲字出票（暗夜磨砂纸面 + Markdown）、收件箱清单（岛内 4 分段切换、行内两步删除确认且删除后停留在列表页）、到期提醒（顶置发光实时活动横条）。
   - **品牌标识**：全端统一使用 **Logo C「双柱瞳」8 表情引擎**（左纯白 `#ffffff` + 右信号橙 `#ff5b2e`）。
3. **透明窗口零外层阴影红线**：
   - 灵动岛、设置窗、托盘右键菜单三大浮动窗口**严禁在最外层加 `box-shadow` 或外溢模糊晕边**（避免 Windows 透明窗边缘裁切产生灰色方框），统一采用 **`1.5px` 旋转液态流光细边 + 完整四角圆角**。
4. **原生 OS 弹层禁令（Zero Native OS Popups）**：
   - **严禁直接暴露 Windows/macOS 原生 `<select>` 下拉弹层、`<input type="datetime-local">` 日历弹层或 `window.confirm()`**；所有下拉、日历、确认操作必须使用符合黑曜石圆角流光规范的自定义组件。
5. **统一收起与退场动效节奏**：
   - `Ctrl + Enter`（新建/修改保存）与 `Esc` 收起均采用：`520ms` 缓慢向上收进灵动岛 → 紧凑胶囊停留（默认 `5s`，设置可调）→ 两段式 `440ms` **长胶囊缩成 `46×46` 小圆球再轻盈上浮消失**。
   - 删除确认采用 `85ms` 简短清脆轻弹音（`sfx.deletePop()`）。
6. **单页极简设置中心**：无 Tab 分页，480px 紧凑单列，与灵动岛共享同款流光黑曜石样式。

---

## 二、多 Agent 研发团队架构（五大职能组 + 负责人评审收口制）

在执行模块开发、重构或跨层功能落地时，请激活项目技能 `.agents/skills/rd-team/SKILL.md`，按以下 **“1 总控 + 5 职能组（每组必配 1 名负责人 Lead 评审收口）”** 体系调度子 Agent：

| 职能分类 (Pod) | 组负责人（评审与收口 Gatekeeper） | 组内执行专员角色 (Specialists) |
| :--- | :--- | :--- |
| **00 全局统筹层** | **🎯 研发总协调官 (`chief-coordinator`)** | 主会话 Agent 担任：需求拆解、跨组契约对齐、汇总各组 Lead 收口结论 |
| **01 产品与视觉设计组** | **👔 产品与设计负责人 (`design-lead`)** | • `skeuomorphic-ui-designer`（拟物 UI 与统一色板设计师）<br>• `motion-audio-designer`（物理动效与 WebAudio 合成音效师） |
| **02 前端与渲染交互组** | **👔 前端架构负责人 (`frontend-lead`)** | • `input-typewriter-engineer`（中英文 IME 与打字机交互工程师）<br>• `receipt-markdown-engineer`（连续长卷小票与 Markdown 引擎工程师） |
| **03 桌面系统与原生组** | **👔 桌面客户端负责人 (`desktop-lead`)** | • `window-clickthrough-engineer`（透明多窗口与像素级鼠标穿透工程师）<br>• `global-hook-os-engineer`（全局双击热键钩子与系统提醒工程师） |
| **04 数据存储与领域组** | **👔 数据与架构负责人 (`data-lead`)** | • `storage-sync-engineer`（本地持久化、Schema 演进与跨窗口状态同步工程师） |
| **05 质量保障与交付组** | **👔 质量与发布负责人 (`qa-release-lead`)** | • `test-verification-engineer`（自动化测试与布局几何防塌陷走查工程师）<br>• `build-packaging-engineer`（Vite/TS 构建与跨平台安装包工程师） |

---

## 三、强制评审与台账收口工作流（Lead Sign-Off & Project Ledger Protocol）

任何涉及代码修改或架构落地的任务，禁止跳过组负责人直接裸交，且**必须通过 `.agents/skills/project-ledger/SKILL.md` 与项目台账（`docs/project-ledger.json` / `docs/PROJECT_LEDGER.md`）联动追踪**，遵循五步闭环：

0. **台账读单与依赖校验（Ledger Pre-Check）**：调用 `rd-team` 开发前，先通过 `project-ledger` 读取台账确认前置依赖均已完成，并运行 `ledger.mjs start <TASK_ID>` 锁定当前任务。
1. **契约先行（Scope & Contract）**：跨组任务开始前，先明确 IPC 接口类型、状态字段与视觉 Token 边界。
2. **专员并行执行（Specialist Execution）**：通过 `define_subagent` / `invoke_subagent` 派生对应专员角色执行单一职责开发（读取 `.agents/skills/rd-team/references/` 下对应组的细则）。
3. **组负责人评审与收口（Pod Lead Review & Sign-Off）**：专员产出后，**必须由该职能组的 `*-lead` 负责人角色对照收口红线逐项审查**：
   - 方案是否违背“平时零遮挡、无侧边抽屉、三大件同色调”原则？
   - 是否存在已知高危缺陷（如 `max-height + flex:1` 高度塌陷为 0、`border-box` 残纸边露出、`setPointerCapture` 吞点击事件、中文输入法 `Process/229` 键位失灵、XSS 注入、透明窗口阻塞底层鼠标点击）？
   - 负责人输出明确的 **`[PASS / REWORK]` 收口评审意见**；未通过则打回专员修正。
4. **终验合入与台账销账（QA Gate & Ledger Writeback）**：验收通过后，必须执行 `ledger.mjs complete <TASK_ID> --lead ... --verdict PASS --note ...` 更新任务与阶段验收台账；里程碑交付前由 `qa-release-lead` 完成构建、单测与交互回归签字收口。

---

## 四、编码行为准则

所有 Agent 在本仓库编码时，还必须遵守 [`.agents/rules/coding-behavior.md`](.agents/rules/coding-behavior.md)（编码前先思考、简单优先、外科手术式修改、目标驱动执行）。

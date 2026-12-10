---
description: 灵动小票待办（Desk Receipt Todo）项目研发宪章、多智能体研发团队拓扑与分组负责人评审收口规范
---

# Desk Receipt Todo · 研发宪章与多 Agent 团队规范 (`AGENTS.md`)

本项目是一款跨平台（Windows / macOS）拟物化桌面灵感与待办软件（受 `desk-typewriter` 启发，基于 Electron + TypeScript + WebAudio API 构建）。所有参与本仓库研发的主 Agent 与子 Agent 必须遵守本规范。

---

## 一、产品核心交互基线（不可违背的设计红线）

1. **平时 100% 零遮挡隐身桌面**：待机状态下，顶部灵动岛、底部打字机、右上角圆形邮箱**全部隐藏**，绝不遮挡底层软件视线或拦截鼠标点击。
2. **灵动岛与无纸打字机同进同退**：
   - 全局快捷键 **`双击 Ctrl`** 触发：屏幕顶部中央**灵动岛小票舱**与底部**无纸机械打字机键盘**同时滑出。
   - **仅在真正出票时吐纸**：未敲字时不露任何空白残纸边；敲下第 1 个字符（含中文输入法拼音组字）或按 `Tab` 设提醒时间时，小票才伴随步进马达声从灵动岛锯齿槽往下吐出；按 `Esc` 或投递后两者同时退场隐去。
3. **中英文输入全联动 + 热敏小票 Markdown**：
   - 物理键位（`e.code`）驱动打字机圆键帽按压动画与实时合成机械声，中文拼音组字期间同样联动发声且不误触快捷键。
   - 全面支持 **Receipt-Flavored Markdown**（`#` 标题、`**加粗**`、`*斜体*`、`~~删除线~~`、`` `代码` ``、` ```代码块``` `、`> 引用`、`---` 分隔线、可直接在已吐出小票上点击打钩的 `- [ ] / - [x]` 子任务框；`Enter` 换行，`Ctrl + Enter` 撕票投递）。
4. **`58px` 精巧圆形邮箱图标 + 两种唤出方式**：
   - 邮箱浓缩为一枚同色系拟物**圆形金属图标**（带投递口、待办角标、圆环边缘迷你 `⚙️` 设置钮，支持按住自由拖拽）。
   - **唤出方式 ①**：按 `Ctrl + Enter` 撕票投递时自动浮现接票 → 紧贴圆图标旁**悬停展示 3 秒**（移入暂停/可撤回） → 吸入圆图标后若未展开纸卷，约 `1.2s` 自动隐去。
   - **唤出方式 ②**：全局快捷键 **`双击 Alt`**（可在设置中心自定义）随时召唤常驻或隐藏圆形邮箱；（此外，定时待办到期时圆形邮箱也会自动跳出响铃并吐出提醒小票）。
5. **步进式连续长卷小票（零抽屉原则）**：
   - 严禁使用传统侧边栏抽屉展示待办或历史记录。
   - 点击圆形邮箱图标：下方展开窄出纸轴，像打字机/POS 机一样**一格一格步进吐出齿孔虚线相连的连续长卷小票**；纸张**左侧边缘贴有物理分类书签 Tab**（`待办` / `进行中` / `已完成` / `全部`），**每节纸张右上角均配状态切换按钮**（切为 `已完成` 时盖红色「已完成」印章并保留揉纸折痕）。
6. **统一色调与屏幕居中设置窗**：
   - 点击圆形邮箱上的 `⚙️` 在**屏幕正中央**弹出设置中心（管理全套统一色调、音量与实时合成音效包、小票自定义字段格式、全局快捷键）。打字机、灵动岛、圆形邮箱与弹窗必须共享同一套工业设计色板。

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

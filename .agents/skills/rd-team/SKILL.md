---
name: rd-team
description: >-
  调度「灵动小票待办（Desk Receipt Todo）」多智能体研发团队（五大职能组 + 每组负责人评审收口机制）。
  当用户要求按团队角色分工开发、评审架构/UI/交互方案、并行推进桌面端（Electron）、前端交互、
  Markdown小票引擎、音效动效、本地存储或测试打包任务时，必须激活本技能加载各角色提示词与负责人收口清单。
---

# Desk Receipt Todo · 多 Agent 研发团队调度技能 (`rd-team`)

本技能将项目研发拆分为 **五大职能分类（Pods）**，共 **15 个精细化角色**（1 名总协调官 + **5 名分类负责人 Lead** + 9 名领域执行专员）。**每个职能分类均设有唯一负责人（Lead），专职方案合理性把控、代码评审与交付收口。**

> **模型与调度引擎开关（随时可逆）**：[`routing.json`](./routing.json) + [`scripts/routing.mjs`](./scripts/routing.mjs)
> - 查看当前模式：`node .agents/skills/rd-team/scripts/routing.mjs status`
> - 切到多模型混编（Orca `omp` + Gemini 4 / MiniMax M4，默认 `--effort medium`）：`node .agents/skills/rd-team/scripts/routing.mjs use orca-omp`
> - 一键切回原有内置模式（`invoke_subagent`，继承当前会话模型）：`node .agents/skills/rd-team/scripts/routing.mjs use native`
> - 查询单角色路由：`node .agents/skills/rd-team/scripts/routing.mjs resolve <role> [--fallback]`

---

## 一、角色路由表（按任务按需加载参考手册）

不要一次性读取所有参考文件；根据当前开发阶段按需读取对应职能组的详细角色提示词与收口清单：

1. **产品与视觉设计组**（交互心流、4套同色系工业主题、步进吐纸动效、WebAudio 合成音效）
   - 负责人：`design-lead` ｜ 专员：`skeuomorphic-ui-designer`、`motion-audio-designer`
   - 角色提示词与收口标准：[pod-product-design.md](./references/pod-product-design.md)
2. **前端与渲染交互组**（中英 IME 打字机联动、热敏小票 Markdown 引擎、连续长卷、左侧 Tab 与右上角状态流转）
   - 负责人：`frontend-lead` ｜ 专员：`input-typewriter-engineer`、`receipt-markdown-engineer`
   - 角色提示词与收口标准：[pod-frontend.md](./references/pod-frontend.md)
3. **桌面系统与原生能力组**（Electron 透明置顶多窗口、动态像素级鼠标穿透、全局 `双击 Ctrl / Alt` 钩子、到期提醒唤醒）
   - 负责人：`desktop-lead` ｜ 专员：`window-clickthrough-engineer`、`global-hook-os-engineer`
   - 角色提示词与收口标准：[pod-desktop-native.md](./references/pod-desktop-native.md)
4. **数据存储与领域逻辑组**（待办生命周期模型、Markdown 子任务持久化、跨窗口状态同步、原子存储与迁移）
   - 负责人：`data-lead` ｜ 专员：`storage-sync-engineer`
   - 角色提示词与收口标准：[pod-data-domain.md](./references/pod-data-domain.md)
5. **质量保障与工程交付组**（Vitest 单测、DOM 几何防塌陷回归、Vite + `electron-builder` 双平台打包收口）
   - 负责人：`qa-release-lead` ｜ 专员：`test-verification-engineer`、`build-packaging-engineer`
   - 角色提示词与收口标准：[pod-qa-release.md](./references/pod-qa-release.md)

---

## 二、标准派单与负责人收口流程（Orchestration Runbook · 强制联动 `project-ledger`）

> **台账闭环铁律**：每次通过 `rd-team` 执行任务开发时，**必须同时激活 [`project-ledger`](../project-ledger/SKILL.md) 技能**——开发前先读台账校验前置依赖并锁定状态，组负责人验收 `[PASS]` 后必须更新台账销账。

### Step 0：读取项目台账与前置依赖门禁（Pre-Task Ledger Check）
1. 运行 `node .agents/skills/project-ledger/scripts/ledger.mjs brief`（或查看 `docs/project-ledger.json`），定位当前要执行的任务 `<TASK_ID>`，核验其 `dependsOn` 前置任务是否已全部 `done`。
2. 确认无阻塞后，运行 `node .agents/skills/project-ledger/scripts/ledger.mjs start <TASK_ID> --actor "chief-coordinator"` 将台账状态置为 `in_progress`。

### Step 1：总协调官定界、选组与读取路由开关
主 Agent（作为 `chief-coordinator`）识别本次任务涉及哪几个职能组，读取对应 `./references/pod-*.md`，并检查 `./routing.json`（或运行 `node .agents/skills/rd-team/scripts/routing.mjs status`）确认当前调度模式（`native` 或 `orca-omp`）。

### Step 2：按开关模式唤醒执行专员（Specialists）
- **当 `mode = "native"`（原有内置模式）**：使用 `define_subagent` + `invoke_subagent`（默认继承主会话模型）并行派发互不重叠的文件模块任务；写冲突高发任务可设 `Workspace: "share"` / `"branch"`。
- **当 `mode = "orca-omp"`（多模型 Orca 混编模式）**：
  - 门槛线：新功能模块、预计改动 >= 3 个文件、需并行隔离开发或正式 Lead 终审时，通过 `orca orchestration worker-start --environment local --agent omp --model <resolved-model> --effort medium` 派单（单批最多 4 个并行，写代码优先 `--worktree new-child`）；单文件小修小补、快速查代码、台账同步与分支合并留在主会话直接完成。
  - 每个角色对应的精确模型由 `node .agents/skills/rd-team/scripts/routing.mjs resolve <role>` 确定（支持 `antigravity-cli/gemini-4-{carbon,neon,hydrogen}` 与 `minimax-code-cn/MiniMax-M4`）。
- **所有图片生成与编辑工作（不受 `native` / `orca-omp` 文本模式影响）**：统一交给 **Gemini Hydrogen 生图模型（Nano Banana）**，通过 `image-generator` 子代理执行（如应用图标源图、托盘图标、OG 图、官网/README 配图），禁止交由 MiniMax 生成图片。

### Step 3：强制触发「分类负责人评审与收口」（Mandatory Lead Gate）
专员返回代码或设计产出后，**不得直接向用户宣称完成**。必须按当前开关模式调用对应分类的 **`*-lead` 负责人**（`native` 走只读 `invoke_subagent`；`orca-omp` 走只读 Orca `omp` worker，**所有 Lead 评审收口统一使用 `antigravity-cli/gemini-4-carbon --effort medium`**），传入专员改动摘要与文件路径，执行以下三项收口检查：
1. **合理性与一致性审查**：是否符合产品基线（零遮挡隐身、无抽屉、圆图标、三大件同色调）？是否有过度设计或架构割裂？
2. **红线缺陷扫描**：逐条核对参考文件中的【负责人收口否决项（Veto Checklist）】。
3. **签发收口结论**：输出结构化评审报告：
   - ` verdict: PASS | REWORK `
   - ` findings: [...] `（阻塞项必须打回对应专员修复并复审）
   - ` sign_off_summary: "..." `（收口结论摘要）

### Step 4：跨组联调与 QA 终验
当涉及多组协作的功能开发完毕后，唤醒 `qa-release-lead` 统筹跑通构建校验与自动化测试，签发最终可交付版本。

### Step 5：回写更新项目台账（Post-Acceptance Ledger Update）
拿到对应分类负责人（`*-lead`）的正式评审结论后，**必须立即通过 `project-ledger` 回写项目台账**（自动同步 `docs/project-ledger.json` 与 `docs/PROJECT_LEDGER.md`）：
- 若判定 `REWORK`：`node .agents/skills/project-ledger/scripts/ledger.mjs complete <TASK_ID> --lead "<lead-roles>" --verdict REWORK --note "<打回原因>"`（修复并复审 `PASS` 前不得结单）。
- 若判定 `PASS`：`node .agents/skills/project-ledger/scripts/ledger.mjs complete <TASK_ID> --lead "<lead-roles>" --verdict PASS --note "<验收结论与测试结果摘要>"`。

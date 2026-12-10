---
name: rd-team
description: >-
  调度「灵动小票待办（Desk Receipt Todo）」多智能体研发团队（五大职能组 + 每组负责人评审收口机制）。
  当用户要求按团队角色分工开发、评审架构/UI/交互方案、并行推进桌面端（Electron）、前端交互、
  Markdown小票引擎、音效动效、本地存储或测试打包任务时，必须激活本技能加载各角色提示词与负责人收口清单。
---

# Desk Receipt Todo · 多 Agent 研发团队调度技能 (`rd-team`)

本技能将项目研发拆分为 **五大职能分类（Pods）**，共 **15 个精细化角色**（1 名总协调官 + **5 名分类负责人 Lead** + 9 名领域执行专员）。**每个职能分类均设有唯一负责人（Lead），专职方案合理性把控、代码评审与交付收口。**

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

### Step 1：总协调官定界与选组
主 Agent（作为 `chief-coordinator`）识别本次任务涉及哪几个职能组，读取对应 `./references/pod-*.md`。

### Step 2：定义并并行唤醒执行专员（Specialists）
使用 `define_subagent` 注册所需专员（写代码角色开启 `EnableWriteTools: true`；纯评审/调研角色关闭写权限或限定只读审查），通过 `invoke_subagent` 并行派发互不重叠的文件模块任务。
- 若多个专员同时修改同一仓库的不同模块，优先分配互不冲突的目录边界（如 `src/main/*` 归桌面组、`src/renderer/markdown/*` 归小票引擎专员、`src/renderer/audio/*` 归动效音效专员），或为写冲突高发任务设置 `Workspace: "share"` / `"branch"`。

### Step 3：强制触发「分类负责人评审与收口」（Mandatory Lead Gate）
专员返回代码或设计产出后，**不得直接向用户宣称完成**。必须调用对应分类的 **`*-lead` 负责人子 Agent**（或由负责人独立执行审查清单），传入专员改动摘要与文件路径，执行以下三项收口检查：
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

---
name: project-ledger
description: >-
  管理与追踪「灵动小票待办（Desk Receipt Todo）」全周期项目台账（阶段验收状态、任务 DAG 依赖、进度统计与负责人签字记录）。
  当用户询问“每日简报”、项目进度、当前所处阶段、下一步该做什么任务、生成任务执行 Prompt，或在使用 rd-team 技能启动任务开发前与验收完成后同步读写台账时，必须激活本技能。
---

# Desk Receipt Todo · 全周期项目台账管理技能 (`project-ledger`)

本技能是项目全生命周期（`PRE` 立项基线 + `P0 ~ P6` 七大研发阶段，共 35 项任务）的 **进度与验收唯一状态中枢**，与 [`rd-team`](../rd-team/SKILL.md) 多智能体研发团队技能深度绑定。

- **机器唯一数据源（SSOT）**：[`docs/project-ledger.json`](../../../docs/project-ledger.json)
- **人类可读同步视图**：[`docs/PROJECT_LEDGER.md`](../../../docs/PROJECT_LEDGER.md)（由脚本自动重生，禁止手改状态导致与 JSON 脱节）
- **台账确定性操作 CLI**：[`.agents/skills/project-ledger/scripts/ledger.mjs`](./scripts/ledger.mjs)

---

## 一、与 `rd-team` 研发团队联动的强制闭环规范

每次调用 `rd-team` 进行具体模块开发时，**禁止绕过项目台账裸跑开发**，必须执行「开发前读账锁单 → 验收后签字销账」双钩子闭环：

### 1. 开发启动前：读台账 & 校验前置依赖（Pre-Task Hook）
1. 运行 `node .agents/skills/project-ledger/scripts/ledger.mjs brief`（或指定任务 ID），确认目标任务的所有上游依赖（`dependsOn`）均已处于 `done` 状态。
2. 若存在未完成的前置阻塞任务，必须先向用户提示风险或优先推进前置任务，严禁跳级硬写下游模块。
3. 确认开工时，执行：
   ```powershell
   node .agents/skills/project-ledger/scripts/ledger.mjs start <TASK_ID> --actor "<pod-or-specialist>"
   ```
   将任务置为 `in_progress`，并自动刷新 [`docs/PROJECT_LEDGER.md`](../../../docs/PROJECT_LEDGER.md)。

### 2. 开发与负责人评审完成后：按 `[PASS / REWORK]` 回写台账（Post-Acceptance Hook）
1. 专员编码与测试完毕后，必须先经过 `rd-team` 对应职能组负责人（`*-lead`）对照收口红线审查。
2. **若负责人判定 `REWORK`（打回返工）**：
   ```powershell
   node .agents/skills/project-ledger/scripts/ledger.mjs complete <TASK_ID> --lead "<lead-role>" --verdict REWORK --note "<阻塞缺陷摘要>"
   ```
   修复并复审通过前，任务状态保持 `rework`，不得进入下一阶段。
3. **仅当所有指定负责人签发 `PASS` 且构建/单测通过后**，执行正式销账：
   ```powershell
   node .agents/skills/project-ledger/scripts/ledger.mjs complete <TASK_ID> --lead "<lead1,lead2>" --verdict PASS --note "<验收结论与测试结果摘要>"
   ```
   > **自动阶段晋级**：当某阶段下属全部任务均变为 `done` 时，`ledger.mjs` 会自动将该阶段标记为 `accepted`（`✅ 已验收`），并将项目 `currentPhaseId` 推进至下一阶段。

---

## 二、“每日简报”功能响应协议（Daily Briefing Protocol）

当用户输入 **“每日简报”**（或询问“当前进度怎么样”“现在到哪了”“下一步做什么”）时，先运行：

```powershell
node .agents/skills/project-ledger/scripts/ledger.mjs brief --json
```

随后严格按以下 **三要素结构** 向用户输出简报：

1. **当前的任务完成进度（一句话结论 + 直观进度条）**
   - 用一句话点明当前已完成基线与所处阶段，并直接展示进度条（同时列出全周期总进度与 `P0~P6` 研发编码进度），例如：
     - 全周期总进度：`[███░░░░░░░░░░░░░░░░░] 4/35 (11.4%)`
     - 研发编码进度：`[░░░░░░░░░░░░░░░░░░░░] 0/31 (0.0%)`
2. **可视化的项目结构状态（已验收阶段 / 当前所处位置 / 待启动阶段）**
   - **优先内嵌可视化看板**：若环境变量 `$env:ORCA_CHAT_SCRATCH_DIR` 可用，须遵循 `orca-chat-visuals` 规范在该目录生成一张内嵌 HTML 阶段与任务状态态势图（通过 `::orca-visual{file="..." title="..."}` 展示），直观标出：
     - `✅ 已验收`（绿色，含验收完成度）
     - `📍 当前所处位置`（高亮脉冲/醒目描边，展开当前阶段内部各任务状态）
     - `⏳ 待启动`（灰蓝，标注排期与前置门槛）
   - 若不在可视化环境，则在回复正文中渲染清晰的阶段状态流程图/表格。
3. **接下来最适合做的一个任务 + 简要描述**
   - 基于 DAG 依赖拓扑（优先处理 `rework / in_progress` → 其次选择所有 `dependsOn` 已 `done`、位于关键路径 `critical: true` 且解锁下游最多的任务），明确给出 **唯一最推荐的下一任务 ID、标题、主责组/收口 Lead 以及一句话核心内容描述**。

---

## 三、任务执行 Prompt 提取与生成规范（Execution Prompt Builder）

当用户要求提取当前/某项任务并生成可直接发给 Agent 工作的执行 Prompt 时（可运行 `node .agents/skills/project-ledger/scripts/ledger.mjs prompt [TASK_ID]` 获取基础模板，并结合 [`docs/PRD.md`](../../../docs/PRD.md) 与 [`docs/TDD.md`](../../../docs/TDD.md) 对应章节深化代码级示例），生成的 Prompt **必须完整包含以下六大板块（尤其中间四项约束缺一不可）**：

1. **任务台账上下文**：任务 ID、所属阶段、主责 Pod 与专员、强制收口 `*-lead`、关联 PRD/TDD 章节、目标交付文件路径与准出标准（DoD）。
2. **必须做的（Must Do）**：明确列出架构硬性要求、安全隔离配置、几何/时序精确数值、必须实测跑通的校验命令。
3. **不能做的（Must NOT Do）**：明确划出越界禁区（不准引入的框架、不准破坏的三大设计红线、不准踩的 5 类已知前端/桌面高危陷阱、不准跨任务耦合未来模块）。
4. **正向例子（Positive Examples）**：给出 1~2 段贴合本任务的 **示范级代码片段或调用结构**（展示符合 TDD 契约的正确写法）。
5. **负向例子（Negative Examples）**：给出 1~2 段针对本任务的 **典型错误反模式代码/做法（标注 `❌ 严禁` 及为何会被负责人判 `REWORK`）**。
6. **台账联动收口指令**：附带明确的一键 `ledger.mjs start <ID>` 与验收通过后的 `ledger.mjs complete <ID> --lead ... --verdict PASS` 命令。

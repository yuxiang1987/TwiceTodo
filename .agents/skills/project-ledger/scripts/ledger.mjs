#!/usr/bin/env node
/**
 * Desk Receipt Todo · Project Ledger CLI (`ledger.mjs`)
 *
 * Deterministic reader, DAG recommender, daily briefing generator,
 * execution prompt builder, and atomic task/phase status updater.
 *
 * Usage:
 *   node .agents/skills/project-ledger/scripts/ledger.mjs brief [--json]
 *   node .agents/skills/project-ledger/scripts/ledger.mjs next [--json]
 *   node .agents/skills/project-ledger/scripts/ledger.mjs prompt [TASK_ID]
 *   node .agents/skills/project-ledger/scripts/ledger.mjs start <TASK_ID> [--actor <role>]
 *   node .agents/skills/project-ledger/scripts/ledger.mjs complete <TASK_ID> --lead <leads> --verdict <PASS|REWORK> --note <summary>
 *   node .agents/skills/project-ledger/scripts/ledger.mjs sync
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../../../../');
const LEDGER_JSON_PATH = path.join(REPO_ROOT, 'docs', 'project-ledger.json');
const LEDGER_MD_PATH = path.join(REPO_ROOT, 'docs', 'PROJECT_LEDGER.md');

function loadLedger() {
  if (!fs.existsSync(LEDGER_JSON_PATH)) {
    throw new Error(`Project ledger not found at: ${LEDGER_JSON_PATH}`);
  }
  return JSON.parse(fs.readFileSync(LEDGER_JSON_PATH, 'utf8'));
}

function saveLedger(ledger) {
  ledger.project.updatedAt = new Date().toISOString();
  const tmpPath = `${LEDGER_JSON_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(ledger, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpPath, LEDGER_JSON_PATH);
  fs.writeFileSync(LEDGER_MD_PATH, renderMarkdownLedger(ledger), 'utf8');
}

function parseFlags(args) {
  const flags = { _: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = args[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    } else {
      flags._.push(a);
    }
  }
  return flags;
}

function makeProgressBar(done, total, width = 20) {
  const ratio = total === 0 ? 0 : done / total;
  const filled = Math.round(ratio * width);
  const empty = Math.max(0, width - filled);
  const pct = (ratio * 100).toFixed(1);
  return `[${'█'.repeat(filled)}${'░'.repeat(empty)}] ${done}/${total} (${pct}%)`;
}

function computeStats(ledger) {
  const allTasks = ledger.tasks;
  const doneAll = allTasks.filter((t) => t.status === 'done').length;
  const rdTasks = allTasks.filter((t) => t.phaseId !== 'PRE');
  const doneRd = rdTasks.filter((t) => t.status === 'done').length;
  const inProg = allTasks.filter((t) => t.status === 'in_progress');
  const rework = allTasks.filter((t) => t.status === 'rework');
  return {
    totalAll: allTasks.length,
    doneAll,
    totalRd: rdTasks.length,
    doneRd,
    inProgressTasks: inProg,
    reworkTasks: rework,
  };
}

function findNextBestTask(ledger) {
  const taskMap = new Map(ledger.tasks.map((t) => [t.id, t]));
  const phaseOrder = new Map(ledger.phases.map((p, idx) => [p.id, idx]));

  // 1. Prioritize any REWORK or IN_PROGRESS task first
  const active = ledger.tasks.find((t) => t.status === 'rework' || t.status === 'in_progress');
  if (active) {
    return { task: active, reason: active.status === 'rework' ? '存在组负责人打回待修复（REWORK）任务，需优先闭环' : '当前正在进行中的活跃任务' };
  }

  // 2. Filter pending tasks whose upstream dependencies are ALL done
  const ready = ledger.tasks.filter((t) => {
    if (t.status !== 'pending') return false;
    return (t.dependsOn || []).every((depId) => {
      const dep = taskMap.get(depId);
      return dep && dep.status === 'done';
    });
  });

  if (ready.length === 0) return null;

  // Count how many downstream tasks each candidate unblocks
  const unblockCount = new Map();
  for (const t of ledger.tasks) {
    for (const depId of t.dependsOn || []) {
      unblockCount.set(depId, (unblockCount.get(depId) || 0) + 1);
    }
  }

  ready.sort((a, b) => {
    const pa = phaseOrder.get(a.phaseId) ?? 99;
    const pb = phaseOrder.get(b.phaseId) ?? 99;
    if (pa !== pb) return pa - pb;
    if (Boolean(a.critical) !== Boolean(b.critical)) return a.critical ? -1 : 1;
    const ua = unblockCount.get(a.id) || 0;
    const ub = unblockCount.get(b.id) || 0;
    if (ua !== ub) return ub - ua;
    return a.id.localeCompare(b.id);
  });

  const best = ready[0];
  const downstream = ledger.tasks.filter((t) => (t.dependsOn || []).includes(best.id)).map((t) => t.id);
  const reason = [
    `前置依赖已全部就绪 (${(best.dependsOn || []).join(', ') || '无前置阻塞'})`,
    best.critical ? '位于项目关键路径 (Critical Path)' : '可并行侧翼任务',
    downstream.length > 0 ? `完成后直接解锁 ${downstream.length} 个下游任务 (${downstream.join(', ')})` : '阶段收口节点',
  ].join('；');

  return { task: best, reason, unblocks: downstream };
}

function recomputePhaseStatuses(ledger) {
  let currentPhaseId = null;
  for (const ph of ledger.phases) {
    const pTasks = ledger.tasks.filter((t) => t.phaseId === ph.id);
    if (pTasks.length === 0) continue;
    const allDone = pTasks.every((t) => t.status === 'done');
    const anyStarted = pTasks.some((t) => t.status === 'done' || t.status === 'in_progress' || t.status === 'rework');

    if (allDone) {
      if (ph.status !== 'accepted') {
        ph.status = 'accepted';
        ph.acceptedAt = new Date().toISOString();
      }
    } else {
      ph.acceptedAt = null;
      if (!currentPhaseId) {
        currentPhaseId = ph.id;
        ph.status = 'in_progress';
      } else {
        ph.status = anyStarted ? 'in_progress' : 'pending';
      }
    }
  }
  ledger.project.currentPhaseId = currentPhaseId || 'COMPLETED';
}

function phaseBadge(ph, isCurrent) {
  if (ph.status === 'accepted') return '✅ 已验收';
  if (isCurrent || ph.status === 'in_progress') return '📍 当前所处';
  return '⏳ 待启动';
}

function taskStatusLabel(status) {
  switch (status) {
    case 'done': return '✅ 已完成';
    case 'in_progress': return '🔄 进行中';
    case 'rework': return '⚠️ 待返工(REWORK)';
    default: return '⬜ 待开始';
  }
}

function renderMarkdownLedger(ledger) {
  const stats = computeStats(ledger);
  const nextInfo = findNextBestTask(ledger);
  const lines = [];

  lines.push(`# ${ledger.project.name} · 全周期项目台账（Project Ledger）`);
  lines.push('');
  lines.push(`- **机器可读唯一数据源（SSOT）**：[project-ledger.json](./project-ledger.json)`);
  lines.push(`- **台账管理技能与 CLI**：[.agents/skills/project-ledger/SKILL.md](../.agents/skills/project-ledger/SKILL.md)（通过 \`ledger.mjs\` 自动同步生成本文件，请勿手动改写状态错位）`);
  lines.push(`- **最近更新时间**：\`${ledger.project.updatedAt}\``);
  lines.push(`- **当前所处阶段**：**\`${ledger.project.currentPhaseId}\`**`);
  lines.push(`- **全周期总进度**：\`${makeProgressBar(stats.doneAll, stats.totalAll, 24)}\`（含立项架构基线）`);
  lines.push(`- **研发编码进度（P0~P6）**：\`${makeProgressBar(stats.doneRd, stats.totalRd, 24)}\``);
  if (nextInfo) {
    lines.push(`- **下一推荐执行任务**：**\`${nextInfo.task.id}\` · ${nextInfo.task.title}**（${nextInfo.reason}）`);
  }
  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push('## 一、阶段验收全景图（Phase Gates Overview）');
  lines.push('');
  lines.push('| 阶段代号 | 阶段名称 | 属性 | 周期排期 | 任务进度 | 阶段状态 | 签字收口负责人 (Gatekeepers) |');
  lines.push('| :--- | :--- | :--- | :--- | :--- | :--- | :--- |');

  for (const ph of ledger.phases) {
    const pTasks = ledger.tasks.filter((t) => t.phaseId === ph.id);
    const pDone = pTasks.filter((t) => t.status === 'done').length;
    const catLabel = ph.category === 'pm_added' ? '★ PM风控新增' : ph.category === 'baseline' ? '立项基线' : '必含核心阶段';
    const isCur = ledger.project.currentPhaseId === ph.id;
    lines.push(`| **${ph.code}** | ${ph.name} | ${catLabel} | ${ph.dayRange} | \`${pDone}/${pTasks.length}\` | **${phaseBadge(ph, isCur)}** | ${(ph.gateLeads || []).map((l) => `\`${l}\``).join(', ')} |`);
  }

  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push('## 二、分阶段任务明细台账（All Tasks Breakdown）');
  lines.push('');

  for (const ph of ledger.phases) {
    const isCur = ledger.project.currentPhaseId === ph.id;
    const pTasks = ledger.tasks.filter((t) => t.phaseId === ph.id);
    const pDone = pTasks.filter((t) => t.status === 'done').length;
    lines.push(`### ${ph.code} · ${ph.name}（${phaseBadge(ph, isCur)} · \`${pDone}/${pTasks.length}\`）`);
    lines.push(`> **阶段准出红线**：${ph.exitCriteria}`);
    lines.push('');
    lines.push('| 任务 ID | 任务名称 | 关键路径 | 前置依赖 | 主责组 | 收口 Lead | 当前状态 | 验收记录 |');
    lines.push('| :--- | :--- | :---: | :--- | :--- | :--- | :--- | :--- |');
    for (const t of pTasks) {
      const deps = (t.dependsOn || []).length ? t.dependsOn.map((d) => `\`${d}\``).join(', ') : '-';
      const leads = (t.leads || []).map((l) => `\`${l}\``).join(', ');
      const signNote = t.signOff ? `\`[${t.signOff.verdict}]\` ${t.signOff.note}` : '-';
      lines.push(`| **\`${t.id}\`** | ${t.title} | ${t.critical ? '★ 是' : '并行'} | ${deps} | ${t.pod} | ${leads} | ${taskStatusLabel(t.status)} | ${signNote} |`);
    }
    lines.push('');
  }

  lines.push('---');
  lines.push('');
  lines.push('## 三、最近台账变更审计日志（Audit Trail）');
  lines.push('');
  const recent = (ledger.history || []).slice(-15).reverse();
  for (const h of recent) {
    lines.push(`- \`${h.timestamp}\` **[${h.action}]** (\`${h.actor}\`): ${h.detail}`);
  }
  lines.push('');
  return lines.join('\n');
}

function buildExecutionPrompt(ledger, task) {
  const phase = ledger.phases.find((p) => p.id === task.phaseId);
  const spec = task.promptSpec || {};

  const mustDo = spec.mustDo || [
    `严格对照 docs/PRD.md 与 docs/TDD.md 落地 ${task.id}（${task.title}），确保产出完整的交付文件：${(task.deliverables || []).join(', ')}。`,
    `遵守三大产品红线：平时 100% 零遮挡隐身桌面（未敲字零残纸边）、零传统侧边栏抽屉（连续长卷承载历史）、四大部件共享统一工业色板 CSS 变量。`,
    `编写或更新对应的自动化测试并实际运行构建与测试命令验证通过，确保达到准出标准（DoD）：${task.dod || '通过全部单测与负责人红线审查'}。`,
  ];

  const mustNotDo = spec.mustNotDo || [
    `严禁破坏任何已通过验收的上游模块契约或绕过 src/preload/index.ts 安全隔离桥直接暴露裸 ipcRenderer。`,
    `严禁踩入五大已知高危前端/桌面陷阱：max-height 父容器内对滚动区设 flex:1 导致高度塌陷为 0、border-box 非零 padding 漏出 22px 残纸头、pointerdown 未达 6px 阈值提前 setPointerCapture 吞点击、中文 IME Process/229 键位死锁、未先 escapeHtml 导致 XSS/宏注入。`,
    `严禁越界修改不属于本任务职责范围的下游阶段功能，严禁跳过组负责人（${(task.leads || []).join(' / ')}）评审直接将任务标记为完成。`,
  ];

  const posExamples = spec.positiveExamples || [
    `【正向做法】：先调用 project-ledger 技能将 ${task.id} 置为 in_progress → 按 rd-team 唤醒专员 (${(task.specialists || []).join(', ') || task.pod}) 依据 TDD 接口契约编码并跑通测试 → 唤醒负责人 (${(task.leads || []).join(', ')}) 对照 Veto Checklist 出具 [PASS] → 调用 ledger.mjs complete 落账。`,
  ];

  const negExamples = spec.negativeExamples || [
    `【负向做法】：❌ 不读 TDD 与台账前置契约直接硬编码孤立色值/魔法尺寸，或不经过 ${
      (task.leads || []).join('/')
    } 红线审查、不跑构建单测就直接宣称完成。`,
  ];

  const out = [];
  out.push(`请激活 \`project-ledger\` 与 \`rd-team\` 技能，严格按照多智能体研发团队流程开发并验收台账任务 **\`${task.id}：${task.title}\`**。`);
  out.push('');
  out.push(`### 1. 任务台账上下文`);
  out.push(`- **任务编号**：\`${task.id}\`（所属阶段：\`${phase ? `${phase.code} · ${phase.name}` : task.phaseId}\`）`);
  out.push(`- **任务目标**：${task.summary}`);
  out.push(`- **主责职能组与专员**：${task.pod}（执行专员：${(task.specialists || []).map((s) => `\`${s}\``).join('、') || '组内专员'}）`);
  out.push(`- **强制评审收口负责人（Gatekeepers）**：${(task.leads || []).map((l) => `\`${l}\``).join('、')}`);
  out.push(`- **架构参考依据**：\`AGENTS.md\`、\`docs/PRD.md\`、\`docs/TDD.md\`${task.tddRefs ? `（重点章节：${task.tddRefs.join('；')}）` : ''}`);
  out.push(`- **目标交付物**：${(task.deliverables || []).map((d) => `\`${d}\``).join('、')}`);
  out.push(`- **准出验收标准（DoD）**：${task.dod}`);
  out.push('');
  out.push(`### 2. 必须做的（Must Do）`);
  mustDo.forEach((item, idx) => out.push(`${idx + 1}. ${item}`));
  out.push('');
  out.push(`### 3. 不能做的（Must NOT Do）`);
  mustNotDo.forEach((item, idx) => out.push(`${idx + 1}. ${item}`));
  out.push('');
  out.push(`### 4. 正向例子（Positive Examples —— 请遵循以下模式）`);
  posExamples.forEach((ex) => {
    out.push(ex);
    out.push('');
  });
  out.push(`### 5. 负向例子（Negative Examples —— 出现以下反模式将直接判 REWORK）`);
  negExamples.forEach((ex) => {
    out.push(ex);
    out.push('');
  });
  out.push(`### 6. 台账联动与强制收口指令`);
  out.push(`1. **开工登记**：开始编码前，运行 \`node .agents/skills/project-ledger/scripts/ledger.mjs start ${task.id}\` 锁定任务状态为 \`in_progress\`。`);
  out.push(`2. **负责人评审收口**：专员完成代码与自测后，必须按 \`rd-team\` 规范由 ${(task.leads || []).map((l) => `\`${l}\``).join(' / ')} 逐项核对收口红线并输出明确的 \`[PASS / REWORK]\` 结论（若为 \`REWORK\` 必须打回修复直至 \`PASS\`）。`);
  out.push(`3. **验收落账**：获得 \`[PASS]\` 后，运行 \`node .agents/skills/project-ledger/scripts/ledger.mjs complete ${task.id} --lead "${(task.leads || []).join(',')}" --verdict PASS --note "<填写实际验收结论与测试结果摘要>"\` 更新项目台账。`);

  return out.join('\n');
}

function cmdBrief(ledger, flags) {
  const stats = computeStats(ledger);
  const nextInfo = findNextBestTask(ledger);
  const curPhase = ledger.phases.find((p) => p.id === ledger.project.currentPhaseId);

  if (flags.json) {
    console.log(JSON.stringify({
      currentPhase: curPhase || null,
      stats,
      overallBar: makeProgressBar(stats.doneAll, stats.totalAll, 20),
      rdBar: makeProgressBar(stats.doneRd, stats.totalRd, 20),
      phases: ledger.phases.map((ph) => {
        const pts = ledger.tasks.filter((t) => t.phaseId === ph.id);
        return {
          id: ph.id,
          code: ph.code,
          name: ph.name,
          category: ph.category,
          dayRange: ph.dayRange,
          status: ph.status,
          isCurrent: ph.id === ledger.project.currentPhaseId,
          doneTasks: pts.filter((t) => t.status === 'done').length,
          totalTasks: pts.length,
        };
      }),
      nextRecommended: nextInfo,
    }, null, 2));
    return;
  }

  console.log(`=== 📋 灵动小票待办 · 每日简报 (${new Date().toISOString().slice(0, 10)}) ===\n`);
  console.log(`1. 当前进度：立项与架构基线已 100% 验收，当前正处于【${curPhase ? `${curPhase.code} · ${curPhase.name}` : '已全部完结'}】。`);
  console.log(`   - 全周期总进度  ：${makeProgressBar(stats.doneAll, stats.totalAll, 22)}`);
  console.log(`   - 研发编码进度  ：${makeProgressBar(stats.doneRd, stats.totalRd, 22)}\n`);

  console.log(`2. 阶段结构状态图：`);
  for (const ph of ledger.phases) {
    const pts = ledger.tasks.filter((t) => t.phaseId === ph.id);
    const pDone = pts.filter((t) => t.status === 'done').length;
    const isCur = ph.id === ledger.project.currentPhaseId;
    const pointer = isCur ? '  <-- 【当前所处位置】' : '';
    console.log(`   ${phaseBadge(ph, isCur)}  [${ph.code.padEnd(3, ' ')}] ${ph.name} (${pDone}/${pts.length} 任务 · ${ph.dayRange})${pointer}`);
  }
  console.log('');

  if (nextInfo) {
    console.log(`3. 接下来最适合执行的任务：`);
    console.log(`   👉 [${nextInfo.task.id}] ${nextInfo.task.title}`);
    console.log(`   - 推荐理由：${nextInfo.reason}`);
    console.log(`   - 简要描述：${nextInfo.task.summary}`);
    console.log(`   - 主责团队：${nextInfo.task.pod} ｜ 收口负责人：${(nextInfo.task.leads || []).join(', ')}`);
  } else {
    console.log(`3. 所有台账任务均已验收完成！`);
  }
}

function cmdStart(ledger, taskId, flags) {
  const task = ledger.tasks.find((t) => t.id === taskId);
  if (!task) {
    console.error(`Error: Task '${taskId}' not found in ledger.`);
    process.exit(1);
  }
  const taskMap = new Map(ledger.tasks.map((t) => [t.id, t]));
  const unmet = (task.dependsOn || []).filter((depId) => {
    const d = taskMap.get(depId);
    return !d || d.status !== 'done';
  });
  if (unmet.length > 0 && !flags.force) {
    console.error(`Error: Cannot start '${taskId}' because upstream dependencies are not done: ${unmet.join(', ')}`);
    process.exit(1);
  }
  task.status = 'in_progress';
  task.startedAt = new Date().toISOString();
  ledger.history.push({
    timestamp: new Date().toISOString(),
    action: 'START_TASK',
    actor: flags.actor || task.pod,
    detail: `启动任务 ${task.id}（${task.title}）。`,
  });
  recomputePhaseStatuses(ledger);
  saveLedger(ledger);
  console.log(`Started task ${task.id} (${task.title}). Current phase: ${ledger.project.currentPhaseId}`);
}

function cmdComplete(ledger, taskId, flags) {
  const task = ledger.tasks.find((t) => t.id === taskId);
  if (!task) {
    console.error(`Error: Task '${taskId}' not found in ledger.`);
    process.exit(1);
  }
  const verdict = String(flags.verdict || '').toUpperCase();
  if (verdict !== 'PASS' && verdict !== 'REWORK') {
    console.error(`Error: --verdict must be explicitly 'PASS' or 'REWORK' (Lead Sign-Off Protocol).`);
    process.exit(1);
  }
  if (!flags.lead) {
    console.error(`Error: --lead "<lead-role>" is required to record Pod Lead review sign-off.`);
    process.exit(1);
  }
  const leads = String(flags.lead).split(',').map((s) => s.trim()).filter(Boolean);
  const note = String(flags.note || (verdict === 'PASS' ? '通过组负责人收口审查' : '打回返工'));

  task.signOff = {
    verdict,
    by: leads,
    note,
    reviewedAt: new Date().toISOString(),
  };

  if (verdict === 'PASS') {
    task.status = 'done';
    task.completedAt = new Date().toISOString();
  } else {
    task.status = 'rework';
    task.completedAt = null;
  }

  ledger.history.push({
    timestamp: new Date().toISOString(),
    action: verdict === 'PASS' ? 'ACCEPT_TASK' : 'REWORK_TASK',
    actor: leads.join(', '),
    detail: `任务 ${task.id} 评审结论 [${verdict}]：${note}`,
  });

  recomputePhaseStatuses(ledger);
  saveLedger(ledger);
  console.log(`Recorded [${verdict}] for ${task.id}. Current phase: ${ledger.project.currentPhaseId}`);
}

function main() {
  const [, , subcmd = 'brief', ...rest] = process.argv;
  const flags = parseFlags(rest);
  const ledger = loadLedger();

  switch (subcmd) {
    case 'brief':
      cmdBrief(ledger, flags);
      break;
    case 'next': {
      const nextInfo = findNextBestTask(ledger);
      if (flags.json) {
        console.log(JSON.stringify(nextInfo, null, 2));
      } else if (nextInfo) {
        console.log(`${nextInfo.task.id}: ${nextInfo.task.title}\n${nextInfo.task.summary}\nReason: ${nextInfo.reason}`);
      } else {
        console.log('No pending tasks.');
      }
      break;
    }
    case 'prompt': {
      const targetId = flags._[0];
      const task = targetId
        ? ledger.tasks.find((t) => t.id === targetId)
        : (findNextBestTask(ledger) || {}).task;
      if (!task) {
        console.error('No target task found.');
        process.exit(1);
      }
      console.log(buildExecutionPrompt(ledger, task));
      break;
    }
    case 'start':
      cmdStart(ledger, flags._[0], flags);
      break;
    case 'complete':
      cmdComplete(ledger, flags._[0], flags);
      break;
    case 'sync':
      recomputePhaseStatuses(ledger);
      saveLedger(ledger);
      console.log(`Synced ${LEDGER_MD_PATH} cleanly.`);
      break;
    default:
      console.error(`Unknown subcommand: ${subcmd}`);
      process.exit(1);
  }
}

main();

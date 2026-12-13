#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CONFIG_PATH = path.resolve(__dirname, '../routing.json');

function readConfig() {
  return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
}

function writeConfig(cfg) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
}

function cmdStatus(asJson) {
  const cfg = readConfig();
  if (asJson) {
    console.log(JSON.stringify(cfg, null, 2));
    return;
  }
  const modeDesc = cfg.availableModes?.[cfg.mode] ?? '';
  console.log(`当前调度模式: ${cfg.mode}`);
  if (modeDesc) console.log(`说明: ${modeDesc}`);
  if (cfg.mode === 'orca-omp') {
    console.log(`Agent: ${cfg.orcaOmp.agent} | 默认强度: ${cfg.orcaOmp.defaultEffort} | 最大并行: ${cfg.orcaOmp.maxParallelWorkers}`);
    console.log(`门槛线: ${cfg.orcaOmp.dispatchThreshold}`);
    console.log('\n已配置模型映射:');
    for (const [k, v] of Object.entries(cfg.orcaOmp.models)) {
      console.log(`  - ${k}: ${v}`);
    }
    if (cfg.orcaOmp.imageGeneration) {
      console.log(`\n图片生成专项: ${cfg.orcaOmp.imageGeneration.provider} (executor: ${cfg.orcaOmp.imageGeneration.executor})`);
    }
  }
  console.log('\n快捷切换:');
  console.log('  切回原有内置模式: node .agents/skills/rd-team/scripts/routing.mjs use native');
  console.log('  切到多模型编排:   node .agents/skills/rd-team/scripts/routing.mjs use orca-omp');
}

function cmdUse(targetMode) {
  const cfg = readConfig();
  if (!targetMode || !Object.prototype.hasOwnProperty.call(cfg.availableModes, targetMode)) {
    console.error(`无效模式: "${targetMode ?? ''}"。可选值: ${Object.keys(cfg.availableModes).join(' | ')}`);
    process.exit(1);
  }
  const prev = cfg.mode;
  cfg.mode = targetMode;
  writeConfig(cfg);
  console.log(`已切换调度模式: ${prev} -> ${targetMode} (${cfg.availableModes[targetMode]})`);
}

function cmdResolve(role, useFallback) {
  const cfg = readConfig();
  if (cfg.mode === 'native') {
    console.log(JSON.stringify({
      mode: 'native',
      role,
      executor: 'invoke_subagent',
      model: 'inherit',
    }, null, 2));
    return;
  }
  const roleCfg = cfg.orcaOmp.roles[role];
  if (!roleCfg) {
    console.error(`未找到角色 "${role}"。可选角色: ${Object.keys(cfg.orcaOmp.roles).join(', ')}`);
    process.exit(1);
  }
  const modelKey = useFallback && roleCfg.fallback ? roleCfg.fallback : roleCfg.model;
  const modelId = cfg.orcaOmp.models[modelKey];
  const effort = roleCfg.effort ?? cfg.orcaOmp.defaultEffort;
  console.log(JSON.stringify({
    mode: 'orca-omp',
    role,
    executor: 'orca-orchestration',
    agent: cfg.orcaOmp.agent,
    modelKey,
    model: modelId,
    effort,
    note: roleCfg.note,
  }, null, 2));
}

const [, , cmd = 'status', arg1, arg2] = process.argv;

if (cmd === 'status') {
  cmdStatus(arg1 === '--json');
} else if (cmd === 'use') {
  cmdUse(arg1);
} else if (cmd === 'resolve') {
  cmdResolve(arg1, arg2 === '--fallback');
} else {
  console.log('用法:');
  console.log('  node routing.mjs status [--json]');
  console.log('  node routing.mjs use <native|orca-omp>');
  console.log('  node routing.mjs resolve <role> [--fallback]');
  process.exit(cmd === '--help' || cmd === '-h' ? 0 : 1);
}

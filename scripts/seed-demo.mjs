#!/usr/bin/env node
// scripts/seed-demo.mjs
// 灵动小票待办（Desk Receipt Todo）确定性演示种子数据集与 CLI 注入脚本

import {
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const APP_USER_DATA_DIR_NAME = "desk-receipt-todo";
const DEFAULT_BRAND_TEXT = "✦ IDEA & TODO LAB ✦";
const MINUTE_MS = 60_000;

/**
 * 确定性伪随机数生成器（Mulberry32），确保相同种子产出稳定折痕纹理。
 */
function createSeededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 生成确定性多角度揉纸折痕背景（16 层 linear-gradient + 4 层 conic-gradient），
 * 严格遵循 isSafeCreaseBackground() 白名单约束（无分号、花括号、url() 或 expression()）。
 */
export function buildDeterministicCreaseSeed(seedNumber) {
  const rand = createSeededRandom(seedNumber);
  const parts = [];

  for (let i = 0; i < 16; i += 1) {
    const angle = (rand() * 180).toFixed(1);
    const center = 14 + rand() * 72;
    const width = 1.6 + rand() * 3.4;
    const pStart = Math.max(0, center - width).toFixed(1);
    const pMid = center.toFixed(1);
    const pHi = Math.min(100, center + width * 0.45).toFixed(1);
    const pEnd = Math.min(100, center + width * 1.4).toFixed(1);
    const darkAlpha = (0.045 + rand() * 0.065).toFixed(3);
    const lightAlpha = (0.08 + rand() * 0.12).toFixed(3);

    parts.push(
      `linear-gradient(${angle}deg, transparent ${pStart}%, rgba(36, 28, 18, ${darkAlpha}) ${pMid}%, rgba(255, 252, 245, ${lightAlpha}) ${pHi}%, transparent ${pEnd}%)`
    );
  }

  for (let j = 0; j < 4; j += 1) {
    const fromDeg = (rand() * 360).toFixed(1);
    const cx = (20 + rand() * 60).toFixed(1);
    const cy = (20 + rand() * 60).toFixed(1);
    const span1 = (18 + rand() * 28).toFixed(1);
    const span2 = (Number(span1) + 12 + rand() * 18).toFixed(1);
    const span3 = (Number(span2) + 22 + rand() * 24).toFixed(1);
    const darkAlpha = (0.04 + rand() * 0.05).toFixed(3);
    const lightAlpha = (0.07 + rand() * 0.08).toFixed(3);

    parts.push(
      `conic-gradient(from ${fromDeg}deg at ${cx}% ${cy}%, transparent 0deg, rgba(42, 32, 20, ${darkAlpha}) ${span1}deg, rgba(255, 251, 242, ${lightAlpha}) ${span2}deg, transparent ${span3}deg)`
    );
  }

  return parts.join(", ");
}

/**
 * 构建严格符合 src/shared/domain.ts 中 PersistedStoreSchemaV1 的确定性演示种子状态。
 * @param {number} [nowMs=Date.now()]
 */
export function buildDemoSeedState(nowMs = Date.now()) {
  const now = Number.isFinite(nowMs) ? Math.floor(nowMs) : Date.now();

  const tickets = [
    {
      id: "00000000-0000-4000-8000-000000000006",
      serial: "NO.006",
      markdownText: [
        "# 实机演示前 15 分钟终检",
        "- [x] 核验冷启动待机 **100% 零遮挡穿透**",
        "- [ ] 演练 `双击 Ctrl` 同进同退与中文 IME 吐纸",
        "- [ ] 试运行 `Ctrl + Enter` 撕票与 3s 悬停撤回",
        "> 保持桌面干净，让观众第一眼看到隐身唤醒的惊艳感",
      ].join("\n"),
      status: "pending",
      createdAt: now - 8 * MINUTE_MS,
      updatedAt: now - 8 * MINUTE_MS,
      dueAt: now + 15 * MINUTE_MS,
      dueLabel: "15分钟后",
      dueNotified: false,
      completedAt: null,
      creaseSeed: null,
    },
    {
      id: "00000000-0000-4000-8000-000000000005",
      serial: "NO.005",
      markdownText: [
        "## 音画手感校准与发版回归",
        "- [x] 检查 *步进长卷* `44ms / 34px` 棘轮节奏",
        "- [ ] 对比 ~~旧版抽屉草稿~~ 与连续纸带切换流畅度",
        "```ts",
        "const step = { intervalMs: 44, sizePx: 34 };",
        "```",
      ].join("\n"),
      status: "doing",
      createdAt: now - 32 * MINUTE_MS,
      updatedAt: now - 14 * MINUTE_MS,
      dueAt: now + 45 * MINUTE_MS,
      dueLabel: "45分钟后",
      dueNotified: false,
      completedAt: null,
      creaseSeed: null,
    },
    {
      id: "00000000-0000-4000-8000-000000000004",
      serial: "NO.004",
      markdownText: [
        "# 桌面主题与小票版式巡检",
        "### 四套统一工业色调",
        "1. 切换 **mint / braun / obsidian / chomp**",
        "2. 核验 `braun` 浅壳文字反转与 `chomp` 2.5px 硬边投影",
        "---",
        "- 开启自定义抬头与底部条形码实时预览",
        "> 右侧 `#fmtPreviewBox` 需在 0ms 内同步渲染",
      ].join("\n"),
      status: "pending",
      createdAt: now - 75 * MINUTE_MS,
      updatedAt: now - 75 * MINUTE_MS,
      dueAt: null,
      dueLabel: "",
      dueNotified: false,
      completedAt: null,
      creaseSeed: null,
    },
    {
      id: "00000000-0000-4000-8000-000000000003",
      serial: "NO.003",
      markdownText: [
        "## 多显示器与左/底边缘自适应",
        "- [x] 验证 `双击 Alt` 召唤与隐藏圆形邮箱",
        "- [ ] 拖拽圆图标至左半屏核验 `.align-left` 镜像书签",
        "---",
        "- [ ] 拖拽至底边缘核验 `.spit-up` 反向朝上吐纸",
      ].join("\n"),
      status: "doing",
      createdAt: now - 140 * MINUTE_MS,
      updatedAt: now - 40 * MINUTE_MS,
      dueAt: null,
      dueLabel: "",
      dueNotified: false,
      completedAt: null,
      creaseSeed: null,
    },
    {
      id: "00000000-0000-4000-8000-000000000002",
      serial: "NO.002",
      markdownText: [
        "# 到期响铃与盖章揉纸闭环",
        "- [x] 触发 `E6 + A6` 铃声与 `520ms × 3` 摇晃吐票",
        "- [x] 盖下 `-14°` 红色「已完成」印章并停顿 **600ms**",
        "- [x] 揉成 36 顶点纸团并高抛落入 *圆形邮箱*",
        "~~跳过仪式直接归档~~",
      ].join("\n"),
      status: "done",
      createdAt: now - 210 * MINUTE_MS,
      updatedAt: now - 110 * MINUTE_MS,
      dueAt: now - 95 * MINUTE_MS,
      dueLabel: "15分钟后",
      dueNotified: true,
      completedAt: now - 110 * MINUTE_MS,
      creaseSeed: buildDeterministicCreaseSeed(20260002),
    },
    {
      id: "00000000-0000-4000-8000-000000000001",
      serial: "NO.001",
      markdownText: [
        "# 架构基线与原子持久化验证",
        "- [x] 单飞异步落盘 `.tmp -> sync -> close -> rename`",
        "- [x] 系统托盘 `静音模式` 与 `开机自启` 双向同步",
        "```bash",
        "npm run typecheck && npm test",
        "```",
        "> 离线安全运行，零外部音频采样依赖",
      ].join("\n"),
      status: "done",
      createdAt: now - 360 * MINUTE_MS,
      updatedAt: now - 245 * MINUTE_MS,
      dueAt: null,
      dueLabel: "",
      dueNotified: false,
      completedAt: now - 245 * MINUTE_MS,
      creaseSeed: buildDeterministicCreaseSeed(20260001),
    },
  ];

  return {
    schemaVersion: 1,
    serialCounter: 6,
    tickets,
    settings: {
      theme: "mint",
      volume: 0.65,
      muted: false,
      soundPack: "typewriter",
      mailboxHotkey: "Alt",
      captureHotkey: "DoubleCtrl",
      noteHotkey: "Disabled",
      mailboxCustomHotkey: "",
      openAtLogin: false,
      hideTypewriter: false,
      islandLingerSeconds: 5,
      receiptFormat: {
        showCreatedAt: true,
        showStatus: true,
        showSerial: true,
        showBrand: false,
        brandText: DEFAULT_BRAND_TEXT,
        showBarcode: false,
        paperTheme: "warm",
        tornEdge: true,
      },
      mailboxDock: {
        displayId: null,
        normX: 0.94,
        normY: 0.08,
      },
      obsidianSync: {
        enabled: false,
        vaultDir: "",
        mode: "daily",
        dailyHeading: "## 🧾 桌面小票",
      },
      quickLaunch: {
        maxVisible: 6,
        items: [],
      },
    },
    draft: {
      markdownText: "",
      dueOffsetMs: null,
      dueAt: null,
      dueLabel: "",
      restoredFromTicketId: null,
      reuseSerial: null,
      previewSerial: "NO.007",
      updatedAt: now,
    },
  };
}

/**
 * 自动推导 Electron userData/state.json 路径。
 */
export function resolveDefaultStatePath(
  platform = process.platform,
  env = process.env,
  homeDir = os.homedir()
) {
  if (platform === "win32") {
    const appData = env.APPDATA || path.join(homeDir, "AppData", "Roaming");
    return path.join(appData, APP_USER_DATA_DIR_NAME, "state.json");
  }
  if (platform === "darwin") {
    return path.join(homeDir, "Library", "Application Support", APP_USER_DATA_DIR_NAME, "state.json");
  }
  const configHome = env.XDG_CONFIG_HOME || path.join(homeDir, ".config");
  return path.join(configHome, APP_USER_DATA_DIR_NAME, "state.json");
}

function parseCliArgs(argv) {
  const options = {
    outPath: null,
    dryRun: false,
    backup: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dry-run") {
      options.dryRun = true;
    } else if (arg === "--backup") {
      options.backup = true;
    } else if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else if (arg === "--out") {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        throw new Error("Missing value for --out <path>");
      }
      options.outPath = path.resolve(next);
      i += 1;
    } else if (arg && arg.startsWith("--out=")) {
      const value = arg.slice("--out=".length).trim();
      if (!value) {
        throw new Error("Missing value for --out=<path>");
      }
      options.outPath = path.resolve(value);
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  return options;
}

function atomicWriteFileSync(targetPath, content) {
  const dir = path.dirname(targetPath);
  mkdirSync(dir, { recursive: true });
  const tmpPath = `${targetPath}.tmp.${process.pid}.${Date.now()}`;
  const fd = openSync(tmpPath, "w");
  let writeSucceeded = false;
  try {
    writeFileSync(fd, content, "utf8");
    fsyncSync(fd);
    writeSucceeded = true;
  } finally {
    closeSync(fd);
    if (!writeSucceeded) {
      try {
        unlinkSync(tmpPath);
      } catch {
        // ignore cleanup error
      }
    }
  }

  try {
    renameSync(tmpPath, targetPath);
  } catch {
    copyFileSync(tmpPath, targetPath);
    try {
      unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
  }
}

function summarizeSeedState(state) {
  const counts = { pending: 0, doing: 0, due: 0, done: 0 };
  let dueScheduled = 0;
  for (const ticket of state.tickets) {
    if (ticket.status in counts) {
      counts[ticket.status] += 1;
    }
    if (ticket.status !== "done" && typeof ticket.dueAt === "number") {
      dueScheduled += 1;
    }
  }
  return {
    total: state.tickets.length,
    counts,
    dueScheduled,
    serialCounter: state.serialCounter,
    nextPreviewSerial: state.draft.previewSerial,
    theme: state.settings.theme,
    soundPack: state.settings.soundPack,
    mailboxHotkey: state.settings.mailboxHotkey,
  };
}

function runCli(argv = process.argv.slice(2)) {
  const opts = parseCliArgs(argv);
  if (opts.help) {
    console.log(
      [
        "Usage: node scripts/seed-demo.mjs [--out <path>] [--dry-run] [--backup]",
        "",
        "Options:",
        "  --out <path>  Override target state.json path",
        "  --dry-run     Print seed dataset summary without writing files",
        "  --backup      Backup existing state.json to state.json.bak before overwriting",
        "  -h, --help    Show this help message",
      ].join("\n")
    );
    return;
  }

  const targetPath = opts.outPath ?? resolveDefaultStatePath();
  const state = buildDemoSeedState();
  const summary = summarizeSeedState(state);

  if (opts.dryRun) {
    console.log("[seed-demo] Dry-run summary (no files written):");
    console.log(`  Target path    : ${targetPath}`);
    console.log(
      `  Tickets (${summary.total})    : pending=${summary.counts.pending}, doing=${summary.counts.doing}, due=${summary.counts.due}, done=${summary.counts.done} (with upcoming due=${summary.dueScheduled})`
    );
    console.log(
      `  Serial counter : ${summary.serialCounter} (next preview: ${summary.nextPreviewSerial})`
    );
    console.log(
      `  Settings       : theme=${summary.theme}, soundPack=${summary.soundPack}, mailboxHotkey=${summary.mailboxHotkey}`
    );
    return;
  }

  let backupPath = null;
  if (opts.backup && existsSync(targetPath)) {
    backupPath = `${targetPath}.bak`;
    copyFileSync(targetPath, backupPath);
  }

  const json = `${JSON.stringify(state, null, 2)}\n`;
  atomicWriteFileSync(targetPath, json);

  console.log("[seed-demo] Demo seed injected successfully.");
  if (backupPath) {
    console.log(`  Backup created : ${backupPath}`);
  }
  console.log(`  Target path    : ${targetPath}`);
  console.log(
    `  Tickets (${summary.total})    : pending=${summary.counts.pending}, doing=${summary.counts.doing}, done=${summary.counts.done} (upcoming due=${summary.dueScheduled})`
  );
  console.log(`  Next preview   : ${summary.nextPreviewSerial}`);
}

function isMainModule() {
  if (!process.argv[1]) {
    return false;
  }
  return pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
}

if (isMainModule()) {
  try {
    runCli();
  } catch (err) {
    console.error(`[seed-demo] Error: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  }
}

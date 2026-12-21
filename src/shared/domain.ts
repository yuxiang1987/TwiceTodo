// src/shared/domain.ts

/** 待办小票生命周期四态 */
export type TodoStatus = "pending" | "doing" | "due" | "done";

/** 小票内容类型：todo（待办）| note（灵感闪念，不计入未完成角标） */
export type TicketKind = "todo" | "note";
export const TICKET_KINDS: readonly TicketKind[] = ["todo", "note"];

export function getTicketKind(ticket: Pick<TodoTicket, "kind"> | null | undefined): TicketKind {
  return ticket?.kind === "note" ? "note" : "todo";
}

export function isNoteTicket(ticket: Pick<TodoTicket, "kind"> | null | undefined): boolean {
  return getTicketKind(ticket) === "note";
}

/** 从 Markdown 文本中提取去重后的 #标签（忽略 Markdown 标题 `# 标题` 与代码块） */
export function extractHashtags(markdownText: string): string[] {
  const tags: string[] = [];
  const seen = new Set<string>();
  const lines = markdownText.replace(/\r\n?/g, "\n").split("\n");
  let inCode = false;
  for (const line of lines) {
    if (line.trim().startsWith("```")) {
      inCode = !inCode;
      continue;
    }
    if (inCode) {
      continue;
    }
    const re = /(?:^|[\s(（[【])#([\p{L}\p{N}_-]{1,24})/gu;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line)) !== null) {
      const rawTag = m[1];
      if (!rawTag) continue;
      const key = rawTag.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        tags.push(rawTag);
      }
    }
  }
  return tags;
}

/** 四套全组件统一工业设计色调 */
export type ThemeId = "mint" | "braun" | "obsidian" | "chomp";

/** 四套实时 WebAudio 合成键盘音色包 */
export type SoundPackId = "typewriter" | "music" | "drop" | "marimba";

/** 热敏小票纸张底色 */
export type PaperThemeId = "warm" | "pure" | "mint";

/** 用户可自定义的召唤圆形邮箱双击修饰键（兼容历史枚举，新版本支持全自定义组合键/双击键） */
export type MailboxHotkeyMod = "Alt" | "Shift";

export const DEFAULT_CAPTURE_HOTKEY = "DoubleAlt";
export const DISABLED_HOTKEY = "Disabled";
export const DEFAULT_MAILBOX_HOTKEY = DISABLED_HOTKEY;
export const DEFAULT_NOTE_HOTKEY = DISABLED_HOTKEY;
export const DOUBLE_TAP_HOTKEYS = ["DoubleCtrl", "DoubleAlt", "DoubleShift"] as const;
export type DoubleTapHotkey = (typeof DOUBLE_TAP_HOTKEYS)[number] | `Double${string}`;

const DOUBLE_TAP_KEY_RE =
  /^Double(?:Ctrl|Alt|Shift|Meta|Tab|Space|Enter|Backspace|Key[A-Z]|Digit[0-9])$/;

const VALID_ACCEL_MODIFIERS = new Set([
  "CommandOrControl",
  "CmdOrCtrl",
  "Control",
  "Ctrl",
  "Command",
  "Cmd",
  "Alt",
  "Option",
  "Shift",
  "Super",
  "Meta",
]);

const VALID_ACCEL_MAIN_KEY_RE =
  /^(?:[A-Z0-9]|F(?:[1-9]|1[0-9]|2[0-4])|Space|Tab|Enter|Return|Backspace|Delete|Insert|Home|End|PageUp|PageDown|Up|Down|Left|Right|Plus|Minus|num[0-9]|[`\-=\[\]\\;',./])$/i;

export function isDoubleTapHotkey(raw: string): raw is DoubleTapHotkey {
  return DOUBLE_TAP_KEY_RE.test(raw);
}

/** 从双击热键字符串提取底层键标识（如 "DoubleAlt" -> "Alt", "DoubleKeyQ" -> "KeyQ"） */
export function extractDoubleTapKey(raw: string): string | null {
  if (!isDoubleTapHotkey(raw)) {
    return null;
  }
  return raw.slice("Double".length);
}

/**
 * 校验自定义全局快捷键字符串（支持 DoubleCtrl/DoubleAlt/DoubleShift、Disabled 或带修饰键的 Electron Accelerator）。
 */
export function isValidCustomHotkey(raw: unknown, allowDisabled = false): raw is string {
  if (typeof raw !== "string") {
    return false;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 64) {
    return false;
  }
  if (isDoubleTapHotkey(trimmed)) {
    return true;
  }
  if (allowDisabled && trimmed === DISABLED_HOTKEY) {
    return true;
  }
  const parts = trimmed.split("+").map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) {
    return false;
  }
  const mainKey = parts[parts.length - 1] ?? "";
  const modifiers = parts.slice(0, -1);
  if (!VALID_ACCEL_MAIN_KEY_RE.test(mainKey)) {
    return false;
  }
  const seen = new Set<string>();
  for (const mod of modifiers) {
    if (!VALID_ACCEL_MODIFIERS.has(mod) || seen.has(mod)) {
      return false;
    }
    seen.add(mod);
  }
  return true;
}

export function resolveEffectiveCaptureHotkey(
  settings: Pick<AppSettings, "captureHotkey">
): string {
  if (settings.captureHotkey && isValidCustomHotkey(settings.captureHotkey, false)) {
    return settings.captureHotkey;
  }
  return DEFAULT_CAPTURE_HOTKEY;
}

export function resolveEffectiveMailboxHotkey(
  settings: Pick<AppSettings, "mailboxHotkey" | "mailboxCustomHotkey">
): string {
  if (
    settings.mailboxCustomHotkey &&
    isValidCustomHotkey(settings.mailboxCustomHotkey, true)
  ) {
    return settings.mailboxCustomHotkey;
  }
  return DEFAULT_MAILBOX_HOTKEY;
}

export function resolveEffectiveNoteHotkey(
  settings: Pick<AppSettings, "noteHotkey">
): string {
  if (settings.noteHotkey && isValidCustomHotkey(settings.noteHotkey, true)) {
    return settings.noteHotkey;
  }
  return DEFAULT_NOTE_HOTKEY;
}

export function formatHotkeyLabel(hotkey: string): string {
  switch (hotkey) {
    case "DoubleCtrl":
      return "双击 Ctrl";
    case "DoubleAlt":
      return "双击 Alt";
    case "DoubleShift":
      return "双击 Shift";
    case "DoubleMeta":
      return "双击 Win/Cmd";
    case "DoubleTab":
      return "双击 Tab";
    case "DoubleSpace":
      return "双击 Space";
    case "DoubleEnter":
      return "双击 Enter";
    case "DoubleBackspace":
      return "双击 Backspace";
    case DISABLED_HOTKEY:
      return "已关闭";
    default: {
      if (hotkey.startsWith("DoubleKey") && hotkey.length === 10) {
        return `双击 ${hotkey.slice(9).toUpperCase()}`;
      }
      if (hotkey.startsWith("DoubleDigit") && hotkey.length === 12) {
        return `双击 ${hotkey.slice(11)}`;
      }
      return hotkey
        .split("+")
        .map((part) => {
          const p = part.trim();
          if (p === "CommandOrControl" || p === "CmdOrCtrl" || p === "Control") {
            return "Ctrl";
          }
          if (p === "Command" || p === "Cmd") {
            return "Cmd";
          }
          return p.length === 1 ? p.toUpperCase() : p;
        })
        .join(" + ");
    }
  }
}

/** 连续长卷左侧物理分类书签 Tab */
export type RollTabId = "pending" | "doing" | "done" | "all";

/** Obsidian 本地 Markdown 单向镜像同步模式 */
export const OBSIDIAN_SYNC_MODES = ["daily", "note"] as const;
export type ObsidianSyncMode = (typeof OBSIDIAN_SYNC_MODES)[number];
export const DEFAULT_OBSIDIAN_DAILY_HEADING = "## 🧾 双击待办";

export const CURRENT_SCHEMA_VERSION = 1 as const;
export const MAX_BRAND_TEXT_LENGTH = 32;
export const DEFAULT_BRAND_TEXT = "✦ IDEA & TODO LAB ✦";
export const DEFAULT_VOLUME = 0.65;

export const TODO_STATUSES: readonly TodoStatus[] = ["pending", "doing", "due", "done"];
export const THEME_IDS: readonly ThemeId[] = ["mint", "braun", "obsidian", "chomp"];
export const SOUND_PACK_IDS: readonly SoundPackId[] = ["typewriter", "music", "drop", "marimba"];
export const PAPER_THEME_IDS: readonly PaperThemeId[] = ["warm", "pure", "mint"];
export const MAILBOX_HOTKEY_MODS: readonly MailboxHotkeyMod[] = ["Alt", "Shift"];
export const ROLL_TAB_IDS: readonly RollTabId[] = ["pending", "doing", "done", "all"];

/** 按周循环提醒规则（weekdays: 0=周日, 1=周一 ... 6=周六） */
export interface RecurrenceRule {
  readonly type: "weekly";
  readonly weekdays: readonly number[];
  readonly timeHHMM: string;
}

/** 核心待办小票实体 */
export interface TodoTicket {
  /** UUID v4 唯一标识 */
  id: string;
  /** 格式化流水单号，如 "NO.001" */
  serial: string;
  /** 内容类型：默认 "todo"（待办），"note" 表示灵感闪念（不计入待办红点） */
  kind?: TicketKind;
  /** 是否置顶（主要用于灵感流常用备忘置顶） */
  pinned?: boolean;
  /** 置顶胶囊自定义短名称（最长 24 字符；未设时自动取正文首行摘要） */
  pinLabel?: string;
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
  /** 人类可读提醒文案，如 "15:30" 或 "🔁 每周一、三、五 09:30" */
  dueLabel: string;
  /** 可选按周循环规则；单次提醒为 null/undefined */
  recurrence?: RecurrenceRule | null;
  /** 是否已触发过到期响铃（防休眠恢复重复响铃；重新设提醒时重置为 false） */
  dueNotified: boolean;
  /** 完成时间戳 (Epoch ms)；从 done 切回 pending/doing 时必须清空为 null！ */
  completedAt: number | null;
  /** 固化揉纸折痕 CSS 背景种子；首次切入 done 或揉纸重开时生成并持久化保留 */
  creaseSeed: string | null;
}

/** 小票自定义元数据字段（最多 5 条） */
export interface ReceiptCustomField {
  id: string;
  label: string;
  value: string;
  enabled: boolean;
}

/** 小票自定义版式字段配置 */
export interface ReceiptFormatConfig {
  showCreatedAt: boolean; // 默认 true：显示创建时间
  showStatus: boolean; // 默认 true：显示当前状态徽章
  showSerial: boolean; // 默认 true：显示流水单号 (NO.xxx)
  showBrand: boolean; // 默认 false：显示自定义小票抬头
  brandText: string; // 默认 "✦ IDEA & TODO LAB ✦"
  showBarcode: boolean; // 默认 false：底部拟物条形码（向后兼容保留）
  paperTheme: PaperThemeId; // 默认 "warm"（复古暖黄纸）
  tornEdge: boolean; // 默认 true：底部不规则锯齿撕口
  customFields?: ReceiptCustomField[]; // 用户自定义字段列表
}

/** 圆形邮箱多显示器归一化停靠坐标（适配拔插外接显示器与分辨率切换） */
export interface MailboxDockAnchor {
  /** Electron Display.id，显示器离线时自动回退至主显示器 */
  displayId: number | null;
  /** 圆形邮箱中心点相对于所在显示器 workArea 的归一化比例 [0..1] */
  normX: number; // 默认 0.94（右上角）
  normY: number; // 默认 0.08
}

/** Obsidian 本地单向同步配置 */
export interface ObsidianSyncConfig {
  enabled: boolean;
  vaultDir: string;
  mode: ObsidianSyncMode;
  dailyHeading: string;
}

/** 灵动岛快捷启动软件项 */
export interface QuickLaunchApp {
  /** 唯一标识 (UUID) */
  id: string;
  /** 应用显示名称 */
  name: string;
  /** 原始选择路径（Windows .lnk / .exe / shell:AppsFolder\<AppID>，macOS .app） */
  launchPath: string;
  /** 解析后的目标可执行文件路径（用于高清图标提取与失效回退） */
  targetPath: string;
  /** Windows StartApps AppID（若通过已安装应用列表选择） */
  appId?: string;
  /** 可选启动参数（来自 Windows .lnk 解析） */
  args?: string;
  /** 提取缓存的 PNG DataURL 图标（为空时自动渲染黑曜石渐变首字母徽标） */
  iconDataUrl: string;
}

/** 本机已安装应用扫描条目（用于快捷启动应用选择网格面板） */
export interface InstalledAppEntry {
  /** 扫描唯一键（Windows 为 StartApps AppID，macOS 为 .app 绝对路径） */
  id: string;
  /** 应用显示名称 */
  name: string;
  /** 启动路径或 shell:AppsFolder\<AppID> */
  launchPath: string;
  /** 透明背景高清 PNG DataURL（无自定义图标时为空字符串） */
  iconDataUrl: string;
}

/** 灵动岛快捷启动配置 */
export interface QuickLaunchConfig {
  /** 灵动岛横向最多显示的图标个数（默认 6，范围 1..10） */
  maxVisible: number;
  /** 已配置的应用列表（调小上限时不丢弃数据，仅按顺序截取前 maxVisible 个显示） */
  items: QuickLaunchApp[];
}

export const DEFAULT_QUICK_LAUNCH_MAX_VISIBLE = 6;
export const MIN_QUICK_LAUNCH_MAX_VISIBLE = 1;
export const MAX_QUICK_LAUNCH_MAX_VISIBLE = 10;
export const MAX_QUICK_LAUNCH_APPS = 30;

/** 全局应用设置 */
export interface AppSettings {
  theme: ThemeId; // 默认 "mint"
  volume: number; // 主音量 [0..1]，默认 0.65
  muted: boolean; // 静音开关（默认 false，与托盘「🔇 静音模式」双向同步）
  soundPack: SoundPackId; // 默认 "typewriter"
  mailboxHotkey: MailboxHotkeyMod; // 默认 "Alt"（双击 Alt，向后兼容字段）
  captureHotkey?: string; // 唤出打字机快捷键（默认 "DoubleAlt"，支持双击修饰键或自定义组合键）
  noteHotkey?: string; // 直达灵感模式快捷键（默认 "Disabled"，支持双击修饰键或自定义组合键）
  mailboxCustomHotkey?: string; // 召唤邮箱自定义快捷键（空字符串表示沿用 mailboxHotkey；支持 "Disabled" 关闭）
  openAtLogin: boolean; // 开机静默自启，默认 false
  hideTypewriter?: boolean; // 精简录入模式：唤出小票时隐藏底部打字机键盘，默认 true
  islandLingerSeconds?: number; // 收起小票/提交后灵动岛停留秒数，默认 5（0~30）
  customNoteTags?: string[]; // 灵感流用户自定义标签列表（最多 30 个）
  receiptFormat: ReceiptFormatConfig; // 其中 brandText 写入 Store 时强制消毒裁剪为 <= 32 字符
  mailboxDock: MailboxDockAnchor;
  obsidianSync?: ObsidianSyncConfig; // Obsidian 本地 Markdown 单向镜像同步（默认关闭，向下兼容旧快照）
  quickLaunch?: QuickLaunchConfig; // 灵动岛软件快捷启动配置（向下兼容旧快照）
}

/** 未投递打字草稿状态（保障按 Esc 收起或 3秒悬停点击“撤回修改”100% 无损恢复） */
export interface DraftState {
  markdownText: string;
  kind?: TicketKind;
  pinned?: boolean;
  pinLabel?: string;
  dueOffsetMs: number | null;
  dueAt: number | null;
  dueLabel: string;
  recurrence?: RecurrenceRule | null;
  /** 若是从 3秒悬停确认态点击“撤回修改”退回的草稿，记录原待办 ID 与原流水号以便重投时无损复用流水号 */
  restoredFromTicketId: string | null;
  /** 若正在编辑已存在的历史待办，记录目标待办 ID（Ctrl+Enter 原地更新，Esc 放弃编辑并还原普通草稿） */
  editingTicketId?: string | null;
  reuseSerial: string | null;
  previewSerial: string;
  updatedAt: number;
}

/** 邮箱旁悬停队列单卡快照（支持多张独立 3s 投递确认卡或同时到期提醒卡并存） */
export interface StagingEntry {
  ticketId: string;
  mode: "confirm-3s" | "due-reminder";
  remainingMs: number; // confirm-3s 初始 3000ms，due-reminder 为 0（常驻至用户点完成/收起）
  lastTickAt: number; // 用于暂停/恢复精确扣减剩余毫秒数
  paused: boolean;
}

/** 本地持久化根 Schema (state.json) */
export interface PersistedStoreSchemaV1 {
  schemaVersion: 1;
  serialCounter: number;
  /** 当前流水号所属本地自然日 (YYYY-MM-DD)，跨天自动归零从 NO.001 重计 */
  serialDate?: string;
  tickets: TodoTicket[];
  settings: AppSettings;
  draft: DraftState;
}

/** 主进程向全窗口广播的只读视图快照 */
export interface AppStateSnapshot {
  tickets: TodoTicket[];
  activeCount: number; // status !== "done" 数量，驱动 58px 圆邮箱红点角标
  nextSerialPreview: string; // 优先取 draft.reuseSerial，否则为格式化(serialCounter + 1) 如 "NO.004"
  settings: AppSettings;
  draft: DraftState;
  ui: {
    sessionOpen: boolean; // 顶部灵动岛 + 底部打字机是否处于展开态
    mailboxVisible: boolean; // 圆形邮箱是否可见
    mailboxPinned: boolean; // 是否由双击 Alt 召唤常驻
    stagingQueue: StagingEntry[]; // 多卡悬停队列（队列非空时禁止圆形邮箱自动隐身！）
    activeRollTab: RollTabId;
  };
}

/** 格式化流水单号，如 1 -> "NO.001" */
export function formatSerial(n: number): string {
  const safe = Number.isFinite(n) ? Math.max(1, Math.floor(n)) : 1;
  return `NO.${String(safe).padStart(3, "0")}`;
}

/** 本地自然日键（YYYY-MM-DD），用于每日流水号 NO.001 自动重置 */
export function formatLocalDateKey(ts: number): string {
  const d = new Date(ts);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

const WEEKDAY_CN: Readonly<Record<number, string>> = {
  1: "一",
  2: "二",
  3: "三",
  4: "四",
  5: "五",
  6: "六",
  0: "日",
};

const WEEKDAY_DISPLAY_ORDER: readonly number[] = [1, 2, 3, 4, 5, 6, 0];

/** 规范化周循环规则（去重并校验周几 [0..6] 与 HH:MM 时间） */
export function sanitizeRecurrenceRule(raw: unknown): RecurrenceRule | null {
  if (typeof raw !== "object" || raw === null) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  if (obj.type !== "weekly" || !Array.isArray(obj.weekdays)) {
    return null;
  }
  const set = new Set<number>();
  for (const w of obj.weekdays) {
    if (typeof w === "number" && Number.isInteger(w) && w >= 0 && w <= 6) {
      set.add(w);
    }
  }
  if (set.size === 0) {
    return null;
  }
  const weekdays = WEEKDAY_DISPLAY_ORDER.filter((d) => set.has(d));
  const timeRaw = typeof obj.timeHHMM === "string" ? obj.timeHHMM.trim() : "";
  const m = /^(\d{1,2}):(\d{1,2})$/.exec(timeRaw);
  let timeHHMM = "09:00";
  if (m) {
    const hh = Number(m[1]);
    const mm = Number(m[2]);
    if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) {
      timeHHMM = `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
    }
  }
  return {
    type: "weekly",
    weekdays,
    timeHHMM,
  };
}

/** 计算严格晚于 afterTs 的最近一次匹配按周循环提醒时间戳 */
export function computeNextWeeklyDueAt(
  weekdays: readonly number[],
  timeHHMM: string,
  afterTs: number
): number | null {
  const validDays = new Set(
    weekdays.filter((w) => Number.isInteger(w) && w >= 0 && w <= 6)
  );
  if (validDays.size === 0) {
    return null;
  }
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(timeHHMM.trim());
  const hour = m ? Number(m[1]) : 9;
  const minute = m ? Number(m[2]) : 0;

  const base = new Date(afterTs);
  for (let offset = 0; offset <= 7; offset += 1) {
    const candidate = new Date(
      base.getFullYear(),
      base.getMonth(),
      base.getDate() + offset,
      hour,
      minute,
      0,
      0
    );
    if (validDays.has(candidate.getDay()) && candidate.getTime() > afterTs) {
      return candidate.getTime();
    }
  }
  return null;
}

/** 格式化按周循环提醒人类可读标签（如 "每天 09:30" / "工作日 18:00" / "每周一、三、五 09:30"） */
export function formatWeeklyRecurrenceLabel(
  weekdays: readonly number[],
  timeHHMM: string
): string {
  const ordered = WEEKDAY_DISPLAY_ORDER.filter((d) => weekdays.includes(d));
  if (ordered.length === 0) {
    return timeHHMM;
  }
  if (ordered.length === 7) {
    return `每天 ${timeHHMM}`;
  }
  if (
    ordered.length === 5 &&
    ordered.every((d) => d >= 1 && d <= 5)
  ) {
    return `工作日 ${timeHHMM}`;
  }
  if (
    ordered.length === 2 &&
    ordered.includes(6) &&
    ordered.includes(0)
  ) {
    return `周末 ${timeHHMM}`;
  }
  const names = ordered.map((d) => WEEKDAY_CN[d] ?? "").join("、");
  return `每周${names} ${timeHHMM}`;
}

/** 循环待办滚动至下一次提醒时，将 Markdown 中的已勾选子任务 `- [x]` 重置为 `- [ ]` */
export function resetMarkdownCheckboxes(md: string): string {
  return md.replace(/^(\s*[-*]\s+\[)[xX](\](?:\s|$))/gm, "$1 $2");
}

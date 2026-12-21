// src/main/index.ts
import { execFile } from "node:child_process";
import { accessSync, constants as fsConstants, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import {
  app,
  dialog,
  ipcMain,
  powerMonitor,
  shell,
  systemPreferences,
  type BrowserWindow,
  type WebPreferences,
} from "electron";
import {
  DISABLED_HOTKEY,
  isValidCustomHotkey,
  MAILBOX_HOTKEY_MODS,
  MAX_QUICK_LAUNCH_APPS,
  MAX_QUICK_LAUNCH_MAX_VISIBLE,
  MIN_QUICK_LAUNCH_MAX_VISIBLE,
  OBSIDIAN_SYNC_MODES,
  PAPER_THEME_IDS,
  resolveEffectiveMailboxHotkey,
  ROLL_TAB_IDS,
  SOUND_PACK_IDS,
  THEME_IDS,
  TICKET_KINDS,
  TODO_STATUSES,
  sanitizeRecurrenceRule,
  type AppSettings,
  type DraftState,
  type MailboxDockAnchor,
  type MailboxHotkeyMod,
  type ObsidianSyncConfig,
  type ObsidianSyncMode,
  type PaperThemeId,
  type QuickLaunchApp,
  type ReceiptFormatConfig,
  type RollTabId,
  type SoundPackId,
  type ThemeId,
  type TicketKind,
  type TodoStatus,
  type TodoTicket,
} from "../shared/domain";
import type {
  FlightPayload,
  HotkeyDegradeReason,
  HotkeyStatusSnapshot,
  IpcEventMap,
  IpcInvokeMap,
  IpcSendMap,
  ObsidianPickDirResult,
  ObsidianSyncResult,
  QuickLaunchLaunchResult,
  QuickLaunchPickResult,
  ScreenPoint,
  StoragePathInfo,
  StorageSwitchResult,
  WindowId,
} from "../shared/ipc-types";
import {
  DueScheduler,
  MAX_TIMEOUT_MS,
  type DueBatchPayload,
  type DueSchedulerOptions,
  type PowerMonitorEventName,
  type PowerMonitorLike,
} from "./due-scheduler";
import {
  DEFAULT_FALLBACK_SHORTCUTS,
  HotkeyBridge,
  NON_RETRYABLE_SPAWN_CODES,
} from "./hotkey-bridge";
import {
  extractWindowsIconDataUrl,
  InstalledAppCatalog,
} from "./installed-apps";
import {
  removeTicketFromObsidian,
  syncAllTicketsToObsidian,
  syncTicketToObsidian,
} from "./obsidian-sync";
import {
  isSameStoragePath,
  resolveInitialDataDir,
  writeStorageConfig,
} from "./storage-config";
import {
  createDefaultObsidianSync,
  createDefaultQuickLaunch,
  ReceiptStore,
} from "./store";
import {
  TrayController,
  type LoginItemAdapter,
  type LoginItemSettingsInput,
} from "./tray";
import { TrayMenuWindow } from "./tray-menu-window";
import { ALL_WINDOW_IDS, WindowManager } from "./windows";

export {
  DueScheduler,
  MAX_TIMEOUT_MS,
  type DueBatchPayload,
  type DueSchedulerOptions,
  type PowerMonitorEventName,
  type PowerMonitorLike,
} from "./due-scheduler";

export {
  DEFAULT_FALLBACK_SHORTCUTS,
  HotkeyBridge,
  NON_RETRYABLE_SPAWN_CODES,
  parseHookLine,
  resolveHookHelperPath,
  type HookEvent,
  type HotkeyBridgeOptions,
  type HotkeyBridgeStatus,
  type HotkeyDegradeReason,
  type HotkeyStatusSnapshot,
  type ResolveHookHelperOptions,
} from "./hotkey-bridge";
export {
  ModifierDoubleTapDetector,
  normalizeModifierCode,
  type DoubleTapFsmOptions,
  type FsmPhase,
  type ModifierGroup,
  type RawKeySignal,
} from "./hotkey-fsm";
export {
  BUILTIN_TRAY_ICON_DATA_URL,
  BUILTIN_TRAY_ICON_PNG_BASE64,
  TrayController,
  computeTrayFingerprint,
  formatTrayToolTip,
  getBuiltinTrayIconBuffer,
  isSameTrayFingerprint,
  loadTrayIcon,
  resolveDefaultTrayIconPath,
  type IconLoader,
  type LoadTrayIconOptions,
  type LoginItemAdapter,
  type LoginItemSettingsInput,
  type MenuBuilder,
  type MenuLike,
  type NativeImageFactoryLike,
  type NativeImageLike,
  type QuitHandler,
  type TrayControllerOptions,
  type TrayFactory,
  type TrayLike,
  type TrayMenuFingerprint,
  type TrayMenuItemTemplate,
  type TrayStoreLike,
} from "./tray";

export const WINDOW_NAMES = ALL_WINDOW_IDS;

export type WindowName = WindowId;

export const MAILBOX_AUTO_HIDE_SWALLOW_MS = 1200;
export const MAILBOX_AUTO_HIDE_UNDO_MS = 400;
export const MAILBOX_AUTO_HIDE_DONE_MS = 1100;
export const STAGING_FLIGHT_DELAY_MS = 380;

export const AUTOSTART_CLI_FLAG = "--autostart";
export const MACOS_ACCESSIBILITY_SETTINGS_URL =
  "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility";

/**
 * 按平台构造 Electron setLoginItemSettings 参数：
 * - Windows: 注入 --autostart 启动参数，确保静默驻留托盘不弹窗
 * - macOS: 开启 openAsHidden: true
 * - 其他平台: 仅传 openAtLogin
 */
export function buildLoginItemSettings(
  openAtLogin: boolean,
  platform: NodeJS.Platform = process.platform
): LoginItemSettingsInput {
  if (platform === "win32") {
    return {
      openAtLogin,
      args: openAtLogin ? [AUTOSTART_CLI_FLAG] : [],
    };
  }
  if (platform === "darwin") {
    return {
      openAtLogin,
      openAsHidden: true,
    };
  }
  return { openAtLogin };
}

/**
 * 安全写入开机自启配置（受限环境/沙盒下 try/catch 兜底不抛异常）。
 */
export function applyLoginItemSettings(
  openAtLogin: boolean,
  options?: {
    platform?: NodeJS.Platform;
    setLoginItemSettings?: LoginItemAdapter;
  }
): boolean {
  const settings = buildLoginItemSettings(openAtLogin, options?.platform);
  const setter: LoginItemAdapter | undefined =
    options?.setLoginItemSettings ??
    (typeof app !== "undefined" && typeof app.setLoginItemSettings === "function"
      ? (s) => app.setLoginItemSettings(s)
      : undefined);

  if (!setter) {
    return false;
  }

  try {
    setter(settings);
    return true;
  } catch {
    return false;
  }
}

/**
 * 判断当前进程是否由开机静默自启拉起（Win --autostart 或 macOS wasOpenedAsHidden）。
 */
export function isSilentAutostartLaunch(options?: {
  argv?: readonly string[];
  wasOpenedAsHidden?: boolean;
  getLoginItemSettings?: () => { wasOpenedAsHidden?: boolean };
}): boolean {
  const argv = options?.argv ?? process.argv;
  if (argv.includes(AUTOSTART_CLI_FLAG)) {
    return true;
  }
  if (options?.wasOpenedAsHidden === true) {
    return true;
  }
  const getter =
    options?.getLoginItemSettings ??
    (typeof app !== "undefined" && typeof app.getLoginItemSettings === "function"
      ? () => app.getLoginItemSettings()
      : undefined);

  if (getter) {
    try {
      const info = getter();
      if (info?.wasOpenedAsHidden === true) {
        return true;
      }
    } catch {
      // 静默忽略非打包态或受限系统调用异常
    }
  }
  return false;
}

/**
 * 仅限 macOS：触发辅助功能权限系统提示并打开硬编码系统偏好设置 URL。
 * 严禁从渲染进程接收任意外部 URL，保证 Preload 安全边界。
 */
export async function openAccessibilitySettings(options?: {
  platform?: NodeJS.Platform;
  isTrustedAccessibilityClient?: (prompt: boolean) => boolean;
  openExternal?: (url: string) => Promise<void> | void;
}): Promise<{ ok: boolean }> {
  const platform = options?.platform ?? process.platform;
  if (platform !== "darwin") {
    return { ok: false };
  }

  const checkTrust =
    options?.isTrustedAccessibilityClient ??
    (typeof systemPreferences !== "undefined" &&
    typeof systemPreferences.isTrustedAccessibilityClient === "function"
      ? (prompt: boolean) => systemPreferences.isTrustedAccessibilityClient(prompt)
      : undefined);

  if (checkTrust) {
    try {
      checkTrust(true);
    } catch {
      // 即使提示框调用失败仍继续尝试打开系统设置
    }
  }

  const opener =
    options?.openExternal ??
    (typeof shell !== "undefined" && typeof shell.openExternal === "function"
      ? (url: string) => shell.openExternal(url)
      : undefined);

  if (!opener) {
    return { ok: false };
  }

  try {
    await opener(MACOS_ACCESSIBILITY_SETTINGS_URL);
    return { ok: true };
  } catch {
    return { ok: false };
  }
}

function createDefaultHotkeyStatusSnapshot(): HotkeyStatusSnapshot {
  return {
    status: "stopped",
    degradeReason: "none",
    platform: process.platform,
    fallbackShortcuts: {
      toggleInput: DEFAULT_FALLBACK_SHORTCUTS.toggleInput,
      toggleMailbox: DEFAULT_FALLBACK_SHORTCUTS.toggleMailbox,
    },
  };
}

const VALID_WINDOW_IDS = new Set<string>(ALL_WINDOW_IDS);
const VALID_TODO_STATUSES = new Set<string>(TODO_STATUSES);
const VALID_ROLL_TAB_IDS = new Set<string>(ROLL_TAB_IDS);
const VALID_THEME_IDS = new Set<string>(THEME_IDS);
const VALID_SOUND_PACK_IDS = new Set<string>(SOUND_PACK_IDS);
const VALID_PAPER_THEME_IDS = new Set<string>(PAPER_THEME_IDS);
const VALID_MAILBOX_HOTKEY_MODS = new Set<string>(MAILBOX_HOTKEY_MODS);
const VALID_OBSIDIAN_SYNC_MODES = new Set<string>(OBSIDIAN_SYNC_MODES);

type SettingsUpdatePatch = IpcInvokeMap["settings:update"]["req"]["patch"];

type StagingDismissReason = IpcSendMap["staging:dismiss"]["reason"];

const VALID_STAGING_DISMISS_REASONS = new Set<StagingDismissReason>([
  "swallowed-3s",
  "manual-collapse",
]);

type VirtualKeyAction = IpcEventMap["session:virtual-key"]["action"];

const VALID_VIRTUAL_ACTIONS = new Set<VirtualKeyAction>([
  "char",
  "backspace",
  "enter",
  "tab",
  "submit",
]);

function isWindowId(value: unknown): value is WindowId {
  return typeof value === "string" && VALID_WINDOW_IDS.has(value);
}

export function parseKeyVisualPayload(
  payload: unknown
): IpcEventMap["session:key-visual"] | null {
  if (typeof payload !== "object" || payload === null) {
    return null;
  }
  const { code, key, isComposing } = payload as {
    code?: unknown;
    key?: unknown;
    isComposing?: unknown;
  };
  if (
    typeof code !== "string" ||
    code.length === 0 ||
    typeof key !== "string" ||
    typeof isComposing !== "boolean"
  ) {
    return null;
  }
  return { code, key, isComposing };
}

export function parseVirtualKeyPayload(
  payload: unknown
): IpcEventMap["session:virtual-key"] | null {
  if (typeof payload !== "object" || payload === null) {
    return null;
  }
  const { action, value } = payload as {
    action?: unknown;
    value?: unknown;
  };
  if (
    typeof action !== "string" ||
    !VALID_VIRTUAL_ACTIONS.has(action as VirtualKeyAction)
  ) {
    return null;
  }
  if (value !== undefined && typeof value !== "string") {
    return null;
  }

  const validAction = action as VirtualKeyAction;
  if (validAction === "char") {
    if (typeof value !== "string" || value.length === 0) {
      return null;
    }
    return { action: validAction, value };
  }

  if (value !== undefined) {
    return { action: validAction, value };
  }
  return { action: validAction };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseScreenPoint(value: unknown): ScreenPoint | undefined {
  if (!isPlainRecord(value)) {
    return undefined;
  }
  const { x, y } = value;
  if (
    typeof x === "number" &&
    Number.isFinite(x) &&
    typeof y === "number" &&
    Number.isFinite(y)
  ) {
    return { x, y };
  }
  return undefined;
}

export function parseSessionClosePayload(
  payload: unknown
): IpcSendMap["session:close"] {
  if (!isPlainRecord(payload)) {
    return { preserveDraft: true };
  }
  const preserveDraft =
    typeof payload.preserveDraft === "boolean" ? payload.preserveDraft : true;

  if (isPlainRecord(payload.finalDraft)) {
    const fd = payload.finalDraft;
    if (typeof fd.markdownText === "string") {
      const dueOffsetMs =
        typeof fd.dueOffsetMs === "number" && Number.isFinite(fd.dueOffsetMs)
          ? fd.dueOffsetMs
          : null;
      const dueAt =
        typeof fd.dueAt === "number" && Number.isFinite(fd.dueAt)
          ? fd.dueAt
          : null;
      const dueLabel = typeof fd.dueLabel === "string" ? fd.dueLabel : "";
      const kind: TicketKind = fd.kind === "note" ? "note" : "todo";
      const pinned = kind === "note" && Boolean(fd.pinned);
      const pinLabel = typeof fd.pinLabel === "string" ? fd.pinLabel.trim().slice(0, 24) : "";
      return {
        preserveDraft,
        finalDraft: {
          markdownText: fd.markdownText,
          kind,
          ...(pinned ? { pinned: true } : {}),
          ...(pinLabel.length > 0 ? { pinLabel } : {}),
          dueOffsetMs,
          dueAt,
          dueLabel,
        },
      };
    }
  }

  return { preserveDraft };
}

function parseTicketCreatePayload(
  payload: unknown
): IpcInvokeMap["ticket:create"]["req"] | null {
  if (!isPlainRecord(payload) || typeof payload.markdownText !== "string") {
    return null;
  }
  const dueAt =
    typeof payload.dueAt === "number" && Number.isFinite(payload.dueAt)
      ? payload.dueAt
      : null;
  const dueOffsetMs =
    typeof payload.dueOffsetMs === "number" && Number.isFinite(payload.dueOffsetMs)
      ? payload.dueOffsetMs
      : null;
  const dueLabel = typeof payload.dueLabel === "string" ? payload.dueLabel : "";
  const recurrence = sanitizeRecurrenceRule(payload.recurrence);
  const reuseSerial =
    typeof payload.reuseSerial === "string" ? payload.reuseSerial : null;
  const sourceBounds = parseScreenPoint(payload.sourceBounds);

  const kind: TicketKind = payload.kind === "note" ? "note" : "todo";
  const pinned = kind === "note" && Boolean(payload.pinned);
  const pinLabel = typeof payload.pinLabel === "string" ? payload.pinLabel.trim().slice(0, 24) : "";
  const req: IpcInvokeMap["ticket:create"]["req"] = {
    markdownText: payload.markdownText,
    kind,
    ...(pinned ? { pinned: true } : {}),
    ...(pinLabel.length > 0 ? { pinLabel } : {}),
    dueAt,
    dueOffsetMs,
    dueLabel,
    recurrence,
    reuseSerial,
  };
  if (sourceBounds !== undefined) {
    req.sourceBounds = sourceBounds;
  }
  return req;
}

function parseMailboxDockPayload(payload: unknown): MailboxDockAnchor | null {
  if (!isPlainRecord(payload)) {
    return null;
  }
  const { displayId, normX, normY } = payload;
  if (
    typeof normX !== "number" ||
    !Number.isFinite(normX) ||
    typeof normY !== "number" ||
    !Number.isFinite(normY)
  ) {
    return null;
  }
  const validDisplayId =
    displayId === null
      ? null
      : typeof displayId === "number" && Number.isFinite(displayId)
        ? displayId
        : null;
  return {
    displayId: validDisplayId,
    normX,
    normY,
  };
}

function parseDraftPatchPayload(payload: unknown): Partial<DraftState> | null {
  if (!isPlainRecord(payload)) {
    return null;
  }
  const patch: Partial<DraftState> = {};
  if (typeof payload.markdownText === "string") {
    patch.markdownText = payload.markdownText;
  }
  if (payload.kind === "note" || payload.kind === "todo") {
    patch.kind = payload.kind;
  }
  if (typeof payload.pinned === "boolean") {
    patch.pinned = payload.pinned;
  }
  if (typeof payload.pinLabel === "string") {
    patch.pinLabel = payload.pinLabel.trim().slice(0, 24);
  }
  if (
    payload.dueOffsetMs === null ||
    (typeof payload.dueOffsetMs === "number" && Number.isFinite(payload.dueOffsetMs))
  ) {
    patch.dueOffsetMs = payload.dueOffsetMs;
  }
  if (
    payload.dueAt === null ||
    (typeof payload.dueAt === "number" && Number.isFinite(payload.dueAt))
  ) {
    patch.dueAt = payload.dueAt;
  }
  if (typeof payload.dueLabel === "string") {
    patch.dueLabel = payload.dueLabel;
  }
  if (
    payload.restoredFromTicketId === null ||
    typeof payload.restoredFromTicketId === "string"
  ) {
    patch.restoredFromTicketId = payload.restoredFromTicketId;
  }
  if (payload.reuseSerial === null || typeof payload.reuseSerial === "string") {
    patch.reuseSerial = payload.reuseSerial;
  }
  if (typeof payload.previewSerial === "string") {
    patch.previewSerial = payload.previewSerial;
  }
  if (typeof payload.updatedAt === "number" && Number.isFinite(payload.updatedAt)) {
    patch.updatedAt = payload.updatedAt;
  }
  return patch;
}

function parseSettingsUpdatePayload(payload: unknown): SettingsUpdatePatch | null {
  if (!isPlainRecord(payload) || !isPlainRecord(payload.patch)) {
    return null;
  }
  const raw = payload.patch;
  const patch: SettingsUpdatePatch = {};

  if (typeof raw.theme === "string" && VALID_THEME_IDS.has(raw.theme)) {
    patch.theme = raw.theme as ThemeId;
  }
  if (typeof raw.volume === "number" && Number.isFinite(raw.volume)) {
    patch.volume = raw.volume;
  }
  if (typeof raw.muted === "boolean") {
    patch.muted = raw.muted;
  }
  if (typeof raw.soundPack === "string" && VALID_SOUND_PACK_IDS.has(raw.soundPack)) {
    patch.soundPack = raw.soundPack as SoundPackId;
  }
  if (
    typeof raw.mailboxHotkey === "string" &&
    VALID_MAILBOX_HOTKEY_MODS.has(raw.mailboxHotkey)
  ) {
    patch.mailboxHotkey = raw.mailboxHotkey as MailboxHotkeyMod;
  }
  if (isValidCustomHotkey(raw.captureHotkey, false)) {
    patch.captureHotkey = raw.captureHotkey.trim();
  }
  if (isValidCustomHotkey(raw.noteHotkey, true)) {
    patch.noteHotkey = raw.noteHotkey.trim();
  }
  if (raw.mailboxCustomHotkey === "" || isValidCustomHotkey(raw.mailboxCustomHotkey, true)) {
    patch.mailboxCustomHotkey =
      typeof raw.mailboxCustomHotkey === "string" ? raw.mailboxCustomHotkey.trim() : "";
  }
  if (typeof raw.openAtLogin === "boolean") {
    patch.openAtLogin = raw.openAtLogin;
  }
  if (typeof raw.hideTypewriter === "boolean") {
    patch.hideTypewriter = raw.hideTypewriter;
  }
  if (typeof raw.islandLingerSeconds === "number" && Number.isFinite(raw.islandLingerSeconds)) {
    patch.islandLingerSeconds = Math.max(0, Math.min(30, Math.round(raw.islandLingerSeconds)));
  }
  if (Array.isArray(raw.customNoteTags)) {
    patch.customNoteTags = raw.customNoteTags.filter((item): item is string => typeof item === "string");
  }

  if (isPlainRecord(raw.receiptFormat)) {
    const rf = raw.receiptFormat;
    const formatPatch: Partial<ReceiptFormatConfig> = {};
    if (typeof rf.showCreatedAt === "boolean") {
      formatPatch.showCreatedAt = rf.showCreatedAt;
    }
    if (typeof rf.showStatus === "boolean") {
      formatPatch.showStatus = rf.showStatus;
    }
    if (typeof rf.showSerial === "boolean") {
      formatPatch.showSerial = rf.showSerial;
    }
    if (typeof rf.showBrand === "boolean") {
      formatPatch.showBrand = rf.showBrand;
    }
    if (typeof rf.brandText === "string") {
      formatPatch.brandText = rf.brandText;
    }
    if (typeof rf.showBarcode === "boolean") {
      formatPatch.showBarcode = rf.showBarcode;
    }
    if (typeof rf.paperTheme === "string" && VALID_PAPER_THEME_IDS.has(rf.paperTheme)) {
      formatPatch.paperTheme = rf.paperTheme as PaperThemeId;
    }
    if (typeof rf.tornEdge === "boolean") {
      formatPatch.tornEdge = rf.tornEdge;
    }
    if (Array.isArray(rf.customFields)) {
      formatPatch.customFields = rf.customFields as NonNullable<
        NonNullable<SettingsUpdatePatch["receiptFormat"]>["customFields"]
      >;
    }
    if (Object.keys(formatPatch).length > 0) {
      patch.receiptFormat = formatPatch;
    }
  }

  if (isPlainRecord(raw.obsidianSync)) {
    const obs = raw.obsidianSync;
    const obsPatch: NonNullable<SettingsUpdatePatch["obsidianSync"]> = {};
    if (typeof obs.enabled === "boolean") {
      obsPatch.enabled = obs.enabled;
    }
    if (typeof obs.mode === "string" && VALID_OBSIDIAN_SYNC_MODES.has(obs.mode)) {
      obsPatch.mode = obs.mode as ObsidianSyncMode;
    }
    if (typeof obs.dailyHeading === "string") {
      obsPatch.dailyHeading = obs.dailyHeading;
    }
    // 安全红线：仅允许通过 settings:update 清空为 ""，严禁接收渲染进程传入的任意磁盘路径
    if (obs.vaultDir === "") {
      obsPatch.vaultDir = "";
    }
    if (Object.keys(obsPatch).length > 0) {
      patch.obsidianSync = obsPatch;
    }
  }

  if (isPlainRecord(raw.quickLaunch)) {
    const ql = raw.quickLaunch;
    if (typeof ql.maxVisible === "number" && Number.isFinite(ql.maxVisible)) {
      const clamped = Math.min(
        MAX_QUICK_LAUNCH_MAX_VISIBLE,
        Math.max(MIN_QUICK_LAUNCH_MAX_VISIBLE, Math.round(ql.maxVisible))
      );
      patch.quickLaunch = { maxVisible: clamped };
    }
  }

  return Object.keys(patch).length > 0 ? patch : null;
}

export interface IpcRegistrar {
  on(channel: string, listener: (ev: unknown, payload: unknown) => void): unknown;
  handle(
    channel: string,
    listener: (ev: unknown, payload: unknown) => unknown | Promise<unknown>
  ): unknown;
  removeListener?(
    channel: string,
    listener: (ev: unknown, payload: unknown) => void
  ): unknown;
  removeHandler?(channel: string): unknown;
}

export interface StoreAndStagingIpcOptions {
  ipc: IpcRegistrar;
  store: ReceiptStore;
  getWindowManager: () => WindowManager | null;
  powerMonitor?: PowerMonitorLike | null;
  now?: () => number;
  dueScheduler?: DueScheduler;
  onSettingsUpdated?: (next: AppSettings, prev: AppSettings) => void;
  getHotkeyStatus?: () => HotkeyStatusSnapshot;
  retryHotkey?: () => HotkeyStatusSnapshot;
  openAccessibilitySettings?: () => Promise<{ ok: boolean }>;
  defaultDataDir?: string;
  pickDirectory?: (defaultPath: string) => Promise<string | null>;
  openDirectory?: (dirPath: string) => Promise<boolean>;
}

/**
 * 主进程 Store / 3s 悬停投递 / 邮箱防竞态自动隐身控制器（支持脱离 Electron 单测）
 */
export class MainAppController {
  private readonly ipc: IpcRegistrar;
  private readonly store: ReceiptStore;
  private readonly getWindowManager: () => WindowManager | null;
  private readonly dueScheduler: DueScheduler;
  private readonly onSettingsUpdated:
    | ((next: AppSettings, prev: AppSettings) => void)
    | undefined;
  private readonly getHotkeyStatusFn: (() => HotkeyStatusSnapshot) | undefined;
  private readonly retryHotkeyFn: (() => HotkeyStatusSnapshot) | undefined;
  private readonly openAccessibilitySettingsFn:
    | (() => Promise<{ ok: boolean }>)
    | undefined;
  private readonly defaultDataDir: string;
  private readonly pickDirectoryFn:
    | ((defaultPath: string) => Promise<string | null>)
    | undefined;
  private readonly openDirectoryFn:
    | ((dirPath: string) => Promise<boolean>)
    | undefined;
  private readonly installedAppCatalog: InstalledAppCatalog;

  private unsubscribeStore: (() => void) | null = null;
  private mailboxAutoHideTimer: ReturnType<typeof setTimeout> | null = null;
  private mailboxAutoHideGen = 0;
  private readonly pendingStagingTimers = new Map<
    string,
    ReturnType<typeof setTimeout>
  >();
  private disposed = false;

  private readonly registeredOnListeners: Array<{
    channel: string;
    listener: (ev: unknown, payload: unknown) => void;
  }> = [];
  private readonly registeredHandleChannels: string[] = [];

  constructor(options: StoreAndStagingIpcOptions) {
    this.ipc = options.ipc;
    this.store = options.store;
    this.getWindowManager = options.getWindowManager;
    this.onSettingsUpdated = options.onSettingsUpdated;
    this.getHotkeyStatusFn = options.getHotkeyStatus;
    this.retryHotkeyFn = options.retryHotkey;
    this.openAccessibilitySettingsFn = options.openAccessibilitySettings;
    this.defaultDataDir = path.resolve(
      options.defaultDataDir ?? path.dirname(options.store.getStateFile())
    );
    this.pickDirectoryFn = options.pickDirectory;
    this.openDirectoryFn = options.openDirectory;
    this.installedAppCatalog = new InstalledAppCatalog(this.defaultDataDir);
    this.dueScheduler =
      options.dueScheduler ??
      new DueScheduler({
        getTickets: () => this.store.getSnapshot().tickets,
        markTicketsDue: (ids) => this.store.markTicketsDue(ids),
        onDueBatch: (batch) => this.handleDueBatch(batch),
        powerMonitor: options.powerMonitor ?? null,
        ...(options.now ? { now: options.now } : {}),
      });
  }

  public getDueScheduler(): DueScheduler {
    return this.dueScheduler;
  }

  public register(): this {
    if (this.disposed || this.unsubscribeStore !== null) {
      return this;
    }

    this.unsubscribeStore = this.store.subscribe((snapshot) => {
      this.getWindowManager()?.broadcast("store:broadcast", snapshot);
    });

    this.registerHandle("store:get-snapshot", () => this.store.getSnapshot());

    this.registerHandle("ticket:create", (_ev, payload) => {
      const req = parseTicketCreatePayload(payload);
      if (!req) {
        return { ok: false, reason: "EMPTY_TEXT" } as const;
      }
      const res = this.store.createTicket(req);
      if (res.ok) {
        this.syncTicketToObsidianAsync(res.ticket);
        this.dueScheduler.reschedule();
        this.cancelMailboxAutoHide();
      }
      return res;
    });

    this.registerHandle("ticket:undo-staging", (_ev, payload) => {
      if (
        !isPlainRecord(payload) ||
        typeof payload.ticketId !== "string" ||
        payload.ticketId.trim().length === 0
      ) {
        return { ok: false };
      }
      this.cancelPendingStagingTimer(payload.ticketId);
      const res = this.store.undoStaging({ ticketId: payload.ticketId });
      if (res.ok) {
        this.dueScheduler.reschedule();
        this.store.setSessionOpen(true);
        this.getWindowManager()?.openInputSession(undefined, {
          hideTypewriter: true,
        });
        this.scheduleMailboxAutoHideIfEligible(MAILBOX_AUTO_HIDE_UNDO_MS);
      }
      return res;
    });

    this.registerHandle("ticket:begin-edit", (_ev, payload) => {
      if (
        !isPlainRecord(payload) ||
        typeof payload.ticketId !== "string" ||
        payload.ticketId.trim().length === 0
      ) {
        return { ok: false };
      }
      const res = this.store.beginEditTicket({ ticketId: payload.ticketId });
      if (res.ok) {
        if (this.store.isRollOpen()) {
          this.store.setRollOpen(false);
          this.getWindowManager()?.sendToWindow("mailbox", "mailbox:command", {
            type: "collapse-roll",
          });
        }
        this.store.setSessionOpen(true);
        this.cancelMailboxAutoHide();
        this.getWindowManager()?.openInputSession(undefined, {
          hideTypewriter: true,
        });
      }
      return res;
    });

    this.registerHandle("ticket:update", (_ev, payload) => {
      if (
        !isPlainRecord(payload) ||
        typeof payload.ticketId !== "string" ||
        payload.ticketId.trim().length === 0 ||
        typeof payload.markdownText !== "string"
      ) {
        return { ok: false };
      }
      const dueAt =
        typeof payload.dueAt === "number" && Number.isFinite(payload.dueAt)
          ? payload.dueAt
          : null;
      const dueLabel = typeof payload.dueLabel === "string" ? payload.dueLabel : "";
      const recurrence = sanitizeRecurrenceRule(payload.recurrence);
      const kind: TicketKind | undefined =
        payload.kind === "note" || payload.kind === "todo" ? payload.kind : undefined;
      const res = this.store.updateTicketContent({
        ticketId: payload.ticketId,
        markdownText: payload.markdownText,
        ...(kind ? { kind } : {}),
        dueAt,
        dueLabel,
        recurrence,
      });
      if (res.ok) {
        this.syncTicketToObsidianAsync(res.ticket);
        this.dueScheduler.reschedule();
        this.scheduleMailboxAutoHideIfEligible(MAILBOX_AUTO_HIDE_UNDO_MS);
      }
      return res;
    });

    this.registerHandle("ticket:update-status", (_ev, payload) => {
      if (
        !isPlainRecord(payload) ||
        typeof payload.ticketId !== "string" ||
        payload.ticketId.trim().length === 0 ||
        typeof payload.status !== "string" ||
        !VALID_TODO_STATUSES.has(payload.status)
      ) {
        return { ok: false };
      }
      const req: IpcInvokeMap["ticket:update-status"]["req"] = {
        ticketId: payload.ticketId,
        status: payload.status as TodoStatus,
      };
      if (typeof payload.creaseSeed === "string" && payload.creaseSeed.length > 0) {
        req.creaseSeed = payload.creaseSeed;
      }
      const res = this.store.updateTicketStatus(req);
      if (res.ok) {
        if (res.ticket) {
          this.syncTicketToObsidianAsync(res.ticket);
        }
        this.dueScheduler.reschedule();
        if (req.status === "done") {
          this.scheduleMailboxAutoHideIfEligible(MAILBOX_AUTO_HIDE_DONE_MS);
        }
      }
      return res;
    });

    this.registerHandle("ticket:update-meta", (_ev, payload) => {
      if (
        !isPlainRecord(payload) ||
        typeof payload.ticketId !== "string" ||
        payload.ticketId.trim().length === 0
      ) {
        return { ok: false };
      }
      const req: IpcInvokeMap["ticket:update-meta"]["req"] = {
        ticketId: payload.ticketId,
      };
      if (
        typeof payload.kind === "string" &&
        (TICKET_KINDS as readonly string[]).includes(payload.kind)
      ) {
        req.kind = payload.kind as TicketKind;
      }
      if (typeof payload.pinned === "boolean") {
        req.pinned = payload.pinned;
      }
      if (typeof payload.pinLabel === "string") {
        req.pinLabel = payload.pinLabel;
      }
      const res = this.store.updateTicketMeta(req);
      if (res.ok && res.ticket) {
        this.syncTicketToObsidianAsync(res.ticket);
        this.dueScheduler.reschedule();
      }
      return res;
    });

    this.registerHandle("ticket:delete", (_ev, payload) => {
      if (
        !isPlainRecord(payload) ||
        typeof payload.ticketId !== "string" ||
        payload.ticketId.trim().length === 0
      ) {
        return { ok: false };
      }
      const existingTicket = this.store
        .getSnapshot()
        .tickets.find((item) => item.id === payload.ticketId);
      this.cancelPendingStagingTimer(payload.ticketId);
      const res = this.store.deleteTicket({ ticketId: payload.ticketId });
      if (res.ok) {
        this.getWindowManager()?.cancelIslandBlurClose();
        this.dueScheduler.reschedule();
        this.scheduleMailboxAutoHideIfEligible(MAILBOX_AUTO_HIDE_SWALLOW_MS);
        if (existingTicket) {
          this.removeTicketFromObsidianAsync(existingTicket);
        }
      }
      return res;
    });

    this.registerHandle("demo:trigger-due", (_ev, payload) => {
      const delayMs =
        isPlainRecord(payload) &&
        typeof payload.delayMs === "number" &&
        Number.isFinite(payload.delayMs)
          ? payload.delayMs
          : 2000;
      this.store.createDemoDueTicket(delayMs);
      if (delayMs <= 0) {
        this.dueScheduler.scanAndFireNow();
      } else {
        this.dueScheduler.reschedule();
      }
      return { ok: true as const };
    });

    this.registerHandle("ticket:toggle-task-line", (_ev, payload) => {
      if (
        !isPlainRecord(payload) ||
        typeof payload.ticketId !== "string" ||
        payload.ticketId.trim().length === 0 ||
        typeof payload.lineIndex !== "number" ||
        !Number.isInteger(payload.lineIndex) ||
        payload.lineIndex < 0
      ) {
        return { ok: false };
      }
      const res = this.store.toggleTaskLine({
        ticketId: payload.ticketId,
        lineIndex: payload.lineIndex,
      });
      if (res.ok && res.ticket) {
        this.syncTicketToObsidianAsync(res.ticket);
      }
      return res;
    });

    this.registerHandle("mailbox:save-dock", (_ev, payload) => {
      const anchor = parseMailboxDockPayload(payload);
      if (!anchor) {
        return { ok: true as const };
      }
      const res = this.store.saveMailboxDock(anchor);
      this.getWindowManager()?.setMailboxDock(
        this.store.getSnapshot().settings.mailboxDock
      );
      return res;
    });

    this.registerHandle("draft:save", (_ev, payload) => {
      const patch = parseDraftPatchPayload(payload);
      if (!patch) {
        return { ok: true as const };
      }
      return this.store.saveDraft(patch);
    });

    this.registerHandle("settings:update", (_ev, payload) => {
      const patch = parseSettingsUpdatePayload(payload);
      const prevSettings = this.store.getSnapshot().settings;
      if (!patch) {
        return prevSettings;
      }
      const nextSettings = this.store.updateSettings(patch);
      // 若用户取消/关闭了召唤邮箱快捷键，且当前机器人处于常驻钉住态，自动解除钉住，避免无法隐藏
      if (
        resolveEffectiveMailboxHotkey(nextSettings) === DISABLED_HOTKEY &&
        this.store.getSnapshot().ui.mailboxPinned
      ) {
        this.store.setMailboxPinned(false);
        this.getWindowManager()?.sendToWindow("mailbox", "mailbox:command", {
          type: "hide-if-unpinned",
        });
        this.scheduleMailboxAutoHideIfEligible(MAILBOX_AUTO_HIDE_UNDO_MS);
      }
      this.onSettingsUpdated?.(nextSettings, prevSettings);
      return nextSettings;
    });

    this.registerHandle("hotkey:get-status", () => {
      return this.getHotkeyStatusFn
        ? this.getHotkeyStatusFn()
        : createDefaultHotkeyStatusSnapshot();
    });

    this.registerHandle("hotkey:retry", () => {
      const snapshot = this.retryHotkeyFn
        ? this.retryHotkeyFn()
        : createDefaultHotkeyStatusSnapshot();
      this.notifyHotkeyStatus(snapshot);
      return snapshot;
    });

    this.registerHandle("system:open-accessibility-settings", () => {
      return this.openAccessibilitySettingsFn
        ? this.openAccessibilitySettingsFn()
        : openAccessibilitySettings();
    });

    this.registerHandle("storage:get-info", () => {
      return this.buildStoragePathInfo();
    });

    this.registerHandle("storage:pick-dir", async () => {
      const currentInfo = this.buildStoragePathInfo();
      const picked = await this.pickStorageDirectory(currentInfo.dataDir);
      if (picked === null) {
        return {
          ok: false,
          canceled: true,
          info: this.buildStoragePathInfo(),
        } satisfies StorageSwitchResult;
      }
      return this.switchStorageDirectory(picked);
    });

    this.registerHandle("storage:reset-dir", () => {
      return this.switchStorageDirectory(this.defaultDataDir);
    });

    this.registerHandle("storage:open-dir", async () => {
      const currentInfo = this.buildStoragePathInfo();
      if (this.openDirectoryFn) {
        try {
          const ok = await this.openDirectoryFn(currentInfo.dataDir);
          return { ok: Boolean(ok) };
        } catch {
          return { ok: false };
        }
      }
      if (typeof shell !== "undefined" && typeof shell.openPath === "function") {
        try {
          const errMsg = await shell.openPath(currentInfo.dataDir);
          return { ok: errMsg === "" };
        } catch {
          return { ok: false };
        }
      }
      return { ok: false };
    });

    this.registerHandle("obsidian:pick-dir", async (): Promise<ObsidianPickDirResult> => {
      const currentObs =
        this.store.getSnapshot().settings.obsidianSync ?? createDefaultObsidianSync();
      const defaultPath =
        currentObs.vaultDir.trim().length > 0
          ? currentObs.vaultDir
          : this.buildStoragePathInfo().dataDir;
      const picked = await this.pickDirectoryDialog(
        defaultPath,
        "选择 Obsidian Vault 同步文件夹"
      );
      if (picked === null) {
        return {
          ok: false,
          canceled: true,
          vaultDir: currentObs.vaultDir,
        };
      }
      try {
        const resolved = path.resolve(picked);
        mkdirSync(resolved, { recursive: true });
        accessSync(resolved, fsConstants.W_OK);
        this.store.setObsidianVaultDir(resolved, { autoEnable: true });
        return {
          ok: true,
          vaultDir: resolved,
        };
      } catch {
        return {
          ok: false,
          vaultDir: currentObs.vaultDir,
        };
      }
    });

    this.registerHandle("obsidian:sync-now", (): ObsidianSyncResult => {
      const snapshot = this.store.getSnapshot();
      const config = snapshot.settings.obsidianSync ?? createDefaultObsidianSync();
      return syncAllTicketsToObsidian(snapshot.tickets, config);
    });

    this.registerHandle("obsidian:open-dir", async (): Promise<{ ok: boolean }> => {
      const config =
        this.store.getSnapshot().settings.obsidianSync ?? createDefaultObsidianSync();
      const targetDir = config.vaultDir.trim();
      if (targetDir.length === 0) {
        return { ok: false };
      }
      if (this.openDirectoryFn) {
        try {
          const ok = await this.openDirectoryFn(targetDir);
          return { ok: Boolean(ok) };
        } catch {
          return { ok: false };
        }
      }
      if (typeof shell !== "undefined" && typeof shell.openPath === "function") {
        try {
          const errMsg = await shell.openPath(targetDir);
          return { ok: errMsg === "" };
        } catch {
          return { ok: false };
        }
      }
      return { ok: false };
    });

    this.registerHandle(
      "launcher:pick-app",
      async (_ev, payload): Promise<QuickLaunchPickResult> => {
        const current =
          this.store.getSnapshot().settings.quickLaunch ?? createDefaultQuickLaunch();
        if (current.items.length >= MAX_QUICK_LAUNCH_APPS) {
          return { ok: false, reason: "MAX_LIMIT" };
        }
        const source =
          isPlainRecord(payload) && payload.source === "settings" ? "settings" : "island";
        const picked = await this.pickQuickLaunchAppDialog(source);
        if (picked === "unavailable") {
          return { ok: false, reason: "UNAVAILABLE" };
        }
        if (picked === null) {
          return { ok: false, canceled: true };
        }
        const added = this.store.addQuickLaunchApp(picked);
        if (!added) {
          return { ok: false, reason: "INVALID_FILE" };
        }
        return { ok: true, app: added };
      }
    );

    this.registerHandle(
      "launcher:replace-app",
      async (_ev, payload): Promise<QuickLaunchPickResult> => {
        if (!isPlainRecord(payload) || typeof payload.id !== "string" || !payload.id.trim()) {
          return { ok: false, reason: "NOT_FOUND" };
        }
        const id = payload.id.trim();
        const current =
          this.store.getSnapshot().settings.quickLaunch ?? createDefaultQuickLaunch();
        if (!current.items.some((item) => item.id === id)) {
          return { ok: false, reason: "NOT_FOUND" };
        }
        const source = payload.source === "settings" ? "settings" : "island";
        const picked = await this.pickQuickLaunchAppDialog(source);
        if (picked === "unavailable") {
          return { ok: false, reason: "UNAVAILABLE" };
        }
        if (picked === null) {
          return { ok: false, canceled: true };
        }
        const replaced = this.store.replaceQuickLaunchApp(id, picked);
        if (!replaced) {
          return { ok: false, reason: "NOT_FOUND" };
        }
        return { ok: true, app: replaced };
      }
    );

    this.registerHandle("launcher:remove-app", (_ev, payload): { ok: boolean } => {
      if (!isPlainRecord(payload) || typeof payload.id !== "string" || !payload.id.trim()) {
        return { ok: false };
      }
      this.getWindowManager()?.cancelIslandBlurClose();
      return { ok: this.store.removeQuickLaunchApp(payload.id.trim()) };
    });

    this.registerHandle(
      "launcher:launch",
      async (_ev, payload): Promise<QuickLaunchLaunchResult> => {
        if (!isPlainRecord(payload) || typeof payload.id !== "string" || !payload.id.trim()) {
          return { ok: false, reason: "NOT_FOUND" };
        }
        const id = payload.id.trim();
        const current =
          this.store.getSnapshot().settings.quickLaunch ?? createDefaultQuickLaunch();
        const entry = current.items.find((item) => item.id === id);
        if (!entry) {
          return { ok: false, reason: "NOT_FOUND" };
        }
        // Windows StartApps (包含传统桌面程序与微软商店 UWP 应用) 统一通过 explorer.exe shell:AppsFolder\<AppID> 拉起
        const isShellAppsFolder =
          entry.launchPath.startsWith("shell:AppsFolder\\") ||
          (typeof entry.appId === "string" && entry.appId.trim().length > 0);
        if (isShellAppsFolder && process.platform === "win32") {
          const shellTarget = entry.launchPath.startsWith("shell:AppsFolder\\")
            ? entry.launchPath
            : `shell:AppsFolder\\${entry.appId}`;
          try {
            const child = execFile("explorer.exe", [shellTarget], { windowsHide: true });
            child.unref();
            this.getWindowManager()?.closeInputSession();
            return { ok: true };
          } catch (err) {
            return {
              ok: false,
              reason: "LAUNCH_FAILED",
              error: err instanceof Error ? err.message : String(err),
            };
          }
        }
        const candidatePath = existsSync(entry.launchPath)
          ? entry.launchPath
          : existsSync(entry.targetPath)
            ? entry.targetPath
            : null;
        if (!candidatePath) {
          return { ok: false, reason: "MISSING_TARGET" };
        }
        if (typeof shell === "undefined" || typeof shell.openPath !== "function") {
          return { ok: false, reason: "LAUNCH_FAILED" };
        }
        try {
          const errMsg = await shell.openPath(candidatePath);
          if (errMsg && errMsg.trim().length > 0) {
            return { ok: false, reason: "LAUNCH_FAILED", error: errMsg.trim() };
          }
          // 启动成功后立即收起灵动岛，将前台焦点平滑让给目标软件
          this.getWindowManager()?.closeInputSession();
          return { ok: true };
        } catch (err) {
          return {
            ok: false,
            reason: "LAUNCH_FAILED",
            error: err instanceof Error ? err.message : String(err),
          };
        }
      }
    );

    this.registerHandle("launcher:list-installed", async (_ev, payload) => {
      const refresh = isPlainRecord(payload) && payload.refresh === true;
      try {
        const res = await this.installedAppCatalog.list({ refresh });
        return { ok: true, apps: res.apps, cached: res.cached };
      } catch {
        return { ok: false, apps: [] };
      }
    });

    this.registerHandle(
      "launcher:add-installed",
      async (_ev, payload): Promise<QuickLaunchPickResult> => {
        if (
          !isPlainRecord(payload) ||
          typeof payload.installedId !== "string" ||
          !payload.installedId.trim()
        ) {
          return { ok: false, reason: "NOT_FOUND" };
        }
        const current =
          this.store.getSnapshot().settings.quickLaunch ?? createDefaultQuickLaunch();
        if (current.items.length >= MAX_QUICK_LAUNCH_APPS) {
          return { ok: false, reason: "MAX_LIMIT" };
        }
        const installedId = payload.installedId.trim();
        let entry = this.installedAppCatalog.getCachedById(installedId);
        if (!entry) {
          const { apps } = await this.installedAppCatalog.list({ refresh: false });
          entry = apps.find((a) => a.id === installedId) ?? null;
        }
        if (!entry) {
          return { ok: false, reason: "NOT_FOUND" };
        }
        const added = this.store.addQuickLaunchApp({
          name: entry.name,
          launchPath: entry.launchPath,
          targetPath: entry.launchPath,
          ...(process.platform === "win32" ? { appId: entry.id } : {}),
          iconDataUrl: entry.iconDataUrl,
        });
        if (!added) {
          return { ok: false, reason: "INVALID_FILE" };
        }
        return { ok: true, app: added };
      }
    );

    this.registerHandle(
      "launcher:replace-installed",
      async (_ev, payload): Promise<QuickLaunchPickResult> => {
        if (
          !isPlainRecord(payload) ||
          typeof payload.id !== "string" ||
          !payload.id.trim() ||
          typeof payload.installedId !== "string" ||
          !payload.installedId.trim()
        ) {
          return { ok: false, reason: "NOT_FOUND" };
        }
        const id = payload.id.trim();
        const installedId = payload.installedId.trim();
        let entry = this.installedAppCatalog.getCachedById(installedId);
        if (!entry) {
          const { apps } = await this.installedAppCatalog.list({ refresh: false });
          entry = apps.find((a) => a.id === installedId) ?? null;
        }
        if (!entry) {
          return { ok: false, reason: "NOT_FOUND" };
        }
        const replaced = this.store.replaceQuickLaunchApp(id, {
          name: entry.name,
          launchPath: entry.launchPath,
          targetPath: entry.launchPath,
          ...(process.platform === "win32" ? { appId: entry.id } : {}),
          iconDataUrl: entry.iconDataUrl,
        });
        if (!replaced) {
          return { ok: false, reason: "NOT_FOUND" };
        }
        return { ok: true, app: replaced };
      }
    );

    this.registerOn("staging:set-paused", (_ev, payload) => {
      if (
        !isPlainRecord(payload) ||
        typeof payload.ticketId !== "string" ||
        payload.ticketId.trim().length === 0 ||
        typeof payload.paused !== "boolean"
      ) {
        return;
      }
      this.store.setStagingPaused(payload.ticketId, payload.paused);
      if (payload.paused) {
        this.cancelMailboxAutoHide();
      }
    });

    this.registerOn("staging:dismiss", (_ev, payload) => {
      if (
        !isPlainRecord(payload) ||
        typeof payload.ticketId !== "string" ||
        payload.ticketId.trim().length === 0 ||
        typeof payload.reason !== "string" ||
        !VALID_STAGING_DISMISS_REASONS.has(payload.reason as StagingDismissReason)
      ) {
        return;
      }
      const reason = payload.reason as StagingDismissReason;
      this.cancelPendingStagingTimer(payload.ticketId);
      this.store.dismissStaging(payload.ticketId, reason);
      this.scheduleMailboxAutoHideIfEligible(MAILBOX_AUTO_HIDE_SWALLOW_MS);
    });

    this.registerOn("mailbox:set-roll-tab", (_ev, payload) => {
      if (
        !isPlainRecord(payload) ||
        typeof payload.tab !== "string" ||
        !VALID_ROLL_TAB_IDS.has(payload.tab)
      ) {
        return;
      }
      this.store.setActiveRollTab(payload.tab as RollTabId);
    });

    this.registerOn("mailbox:set-roll-open", (_ev, payload) => {
      if (!isPlainRecord(payload) || typeof payload.open !== "boolean") {
        return;
      }
      this.store.setRollOpen(payload.open);
      if (payload.open) {
        this.cancelMailboxAutoHide();
      } else {
        this.scheduleMailboxAutoHideIfEligible(MAILBOX_AUTO_HIDE_SWALLOW_MS);
      }
    });

    this.registerOn("mailbox:drag-move", (_ev, payload) => {
      if (
        !isPlainRecord(payload) ||
        typeof payload.screenX !== "number" ||
        !Number.isFinite(payload.screenX) ||
        typeof payload.screenY !== "number" ||
        !Number.isFinite(payload.screenY)
      ) {
        return;
      }
      this.cancelMailboxAutoHide();
      this.getWindowManager()?.dragMailboxTo(payload.screenX, payload.screenY);
    });

    this.registerOn("mailbox:toggle-pin", (_ev, payload) => {
      const explicitPinned =
        isPlainRecord(payload) && typeof payload.pinned === "boolean"
          ? payload.pinned
          : undefined;
      this.toggleMailboxPin(explicitPinned);
    });

    this.registerOn("settings:open", () => {
      this.openSettings();
    });

    this.registerOn("settings:close", () => {
      this.closeSettings();
    });

    this.dueScheduler.start();

    return this;
  }

  public notifyHotkeyStatus(snapshot: HotkeyStatusSnapshot): void {
    if (this.disposed) {
      return;
    }
    this.getWindowManager()?.broadcast("hotkey:status-changed", snapshot);
  }

  public openSettings(): void {
    if (this.store.getSnapshot().ui.sessionOpen) {
      this.store.closeSession(true);
      this.getWindowManager()?.closeInputSession();
    }
    this.store.setSettingsOpen(true);
    this.cancelMailboxAutoHide();
    this.getWindowManager()?.openSettings();
  }

  public closeSettings(): void {
    this.store.setSettingsOpen(false);
    this.getWindowManager()?.closeSettings();
    this.scheduleMailboxAutoHideIfEligible(MAILBOX_AUTO_HIDE_UNDO_MS);
  }

  public toggleMailboxPin(explicitPinned?: boolean): boolean {
    const nextPinned =
      typeof explicitPinned === "boolean"
        ? explicitPinned
        : !this.store.getSnapshot().ui.mailboxPinned;
    this.store.setMailboxPinned(nextPinned);
    if (nextPinned) {
      this.cancelMailboxAutoHide();
      this.getWindowManager()?.showMailbox();
    } else {
      this.getWindowManager()?.sendToWindow("mailbox", "mailbox:command", {
        type: "hide-if-unpinned",
      });
      this.scheduleMailboxAutoHideIfEligible(MAILBOX_AUTO_HIDE_SWALLOW_MS);
    }
    return nextPinned;
  }

  public toggleInputSession(initialKind?: TicketKind): boolean {
    const { ui } = this.store.getSnapshot();
    const wm = this.getWindowManager();
    const islandWin = typeof wm?.getWindow === "function" ? wm.getWindow("island") : undefined;
    const isIslandActuallyOpen =
      ui.sessionOpen && (islandWin === undefined || islandWin.isVisible());
    const isRollOpen = this.store.isRollOpen();
    const isSettingsOpen = this.store.isSettingsOpen();
    const hasAnyOverlayOpen = isIslandActuallyOpen || isRollOpen || isSettingsOpen;

    if (!hasAnyOverlayOpen) {
      this.store.setSessionOpen(true);
      this.cancelMailboxAutoHide();
      wm?.openInputSession(undefined, {
        hideTypewriter: true,
        ...(initialKind ? { initialKind } : {}),
      });
      return true;
    }

    if (ui.sessionOpen) {
      this.store.closeSession(true);
      wm?.closeInputSession();
    }
    if (isSettingsOpen) {
      this.store.setSettingsOpen(false);
      this.getWindowManager()?.closeSettings();
    }
    if (isRollOpen) {
      this.store.setRollOpen(false);
      this.getWindowManager()?.sendToWindow("mailbox", "mailbox:command", {
        type: "collapse-roll",
      });
    }
    this.scheduleMailboxAutoHideIfEligible(MAILBOX_AUTO_HIDE_UNDO_MS);
    return false;
  }

  public closeInputSessionOnBlur(): boolean {
    if (!this.store.getSnapshot().ui.sessionOpen) {
      return false;
    }
    this.store.closeSession(true);
    this.getWindowManager()?.closeInputSession();
    this.scheduleMailboxAutoHideIfEligible(MAILBOX_AUTO_HIDE_SWALLOW_MS);
    return true;
  }

  public cancelMailboxAutoHide(): void {
    this.mailboxAutoHideGen += 1;
    if (this.mailboxAutoHideTimer !== null) {
      clearTimeout(this.mailboxAutoHideTimer);
      this.mailboxAutoHideTimer = null;
    }
  }

  public scheduleMailboxAutoHideIfEligible(
    delayMs: number = MAILBOX_AUTO_HIDE_SWALLOW_MS
  ): boolean {
    this.cancelMailboxAutoHide();
    if (this.disposed || !this.canAutoHideMailbox()) {
      return false;
    }
    const expectedGen = this.mailboxAutoHideGen;
    const safeDelay =
      Number.isFinite(delayMs) && delayMs >= 0
        ? delayMs
        : MAILBOX_AUTO_HIDE_SWALLOW_MS;

    this.mailboxAutoHideTimer = setTimeout(() => {
      this.mailboxAutoHideTimer = null;
      if (this.disposed || this.mailboxAutoHideGen !== expectedGen) {
        return;
      }
      if (!this.canAutoHideMailbox()) {
        return;
      }
      this.store.setMailboxVisible(false);
      this.getWindowManager()?.hideMailbox();
    }, safeDelay);

    return true;
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.dueScheduler.dispose();
    this.cancelMailboxAutoHide();
    this.clearAllPendingStagingTimers();

    if (this.unsubscribeStore) {
      this.unsubscribeStore();
      this.unsubscribeStore = null;
    }

    if (typeof this.ipc.removeListener === "function") {
      for (const { channel, listener } of this.registeredOnListeners) {
        this.ipc.removeListener(channel, listener);
      }
    }
    this.registeredOnListeners.length = 0;

    if (typeof this.ipc.removeHandler === "function") {
      for (const channel of this.registeredHandleChannels) {
        this.ipc.removeHandler(channel);
      }
    }
    this.registeredHandleChannels.length = 0;
  }

  private buildStoragePathInfo(): StoragePathInfo {
    const stateFile = path.resolve(this.store.getStateFile());
    const dataDir = path.dirname(stateFile);
    const defaultDataDir = this.defaultDataDir;
    return {
      dataDir,
      stateFile,
      defaultDataDir,
      isCustom: !isSameStoragePath(dataDir, defaultDataDir),
    };
  }

  private syncTicketToObsidianAsync(ticket: TodoTicket): void {
    const config: ObsidianSyncConfig =
      this.store.getSnapshot().settings.obsidianSync ?? createDefaultObsidianSync();
    if (!config.enabled || config.vaultDir.trim().length === 0) {
      return;
    }
    const ticketCopy: TodoTicket = { ...ticket };
    const configCopy: ObsidianSyncConfig = { ...config };
    queueMicrotask(() => {
      if (this.disposed) {
        return;
      }
      try {
        syncTicketToObsidian(ticketCopy, configCopy);
      } catch {
        // 静默兜底，绝不中断主心流
      }
    });
  }

  private removeTicketFromObsidianAsync(ticket: TodoTicket): void {
    const config: ObsidianSyncConfig =
      this.store.getSnapshot().settings.obsidianSync ?? createDefaultObsidianSync();
    if (!config.enabled || config.vaultDir.trim().length === 0) {
      return;
    }
    const ticketCopy: TodoTicket = { ...ticket };
    const configCopy: ObsidianSyncConfig = { ...config };
    queueMicrotask(() => {
      if (this.disposed) {
        return;
      }
      try {
        removeTicketFromObsidian(ticketCopy, configCopy);
      } catch {
        // 静默兜底，绝不中断主心流
      }
    });
  }

  private async pickStorageDirectory(defaultPath: string): Promise<string | null> {
    return this.pickDirectoryDialog(defaultPath, "选择数据存储文件夹");
  }

  private async pickDirectoryDialog(
    defaultPath: string,
    title: string
  ): Promise<string | null> {
    if (this.pickDirectoryFn) {
      return await this.pickDirectoryFn(defaultPath);
    }
    if (typeof dialog === "undefined" || typeof dialog.showOpenDialog !== "function") {
      return null;
    }
    const settingsWin = this.getWindowManager()?.getWindow("settings") as
      | BrowserWindow
      | undefined;
    const dialogOpts: Electron.OpenDialogOptions = {
      title,
      defaultPath,
      properties: ["openDirectory", "createDirectory"],
    };
    const res = settingsWin
      ? await dialog.showOpenDialog(settingsWin, dialogOpts)
      : await dialog.showOpenDialog(dialogOpts);
    if (res.canceled || res.filePaths.length === 0) {
      return null;
    }
    const chosen = res.filePaths[0]?.trim();
    return chosen && chosen.length > 0 ? chosen : null;
  }

  private async pickQuickLaunchAppDialog(
    source: "island" | "settings"
  ): Promise<Omit<QuickLaunchApp, "id"> | null | "unavailable"> {
    if (typeof dialog === "undefined" || typeof dialog.showOpenDialog !== "function") {
      return "unavailable";
    }
    const winMgr = this.getWindowManager();
    winMgr?.setIslandBlurSuppressed(true);
    try {
      const parentWin =
        source === "settings"
          ? (winMgr?.getWindow("settings") as BrowserWindow | undefined)
          : undefined;
      const isWin = process.platform === "win32";
      const isMac = process.platform === "darwin";
      const dialogOpts: Electron.OpenDialogOptions = {
        title: "选择要添加到灵动岛的应用程序",
        properties: isMac ? ["openFile"] : ["openFile", "dontAddToRecent"],
        ...(isWin
          ? {
              filters: [
                { name: "应用程序与快捷方式", extensions: ["exe", "lnk", "bat", "cmd"] },
                { name: "所有文件", extensions: ["*"] },
              ],
            }
          : isMac
            ? {
                defaultPath: "/Applications",
                filters: [{ name: "应用程序", extensions: ["app"] }],
              }
            : {}),
      };
      const res = parentWin
        ? await dialog.showOpenDialog(parentWin, dialogOpts)
        : await dialog.showOpenDialog(dialogOpts);
      if (res.canceled || res.filePaths.length === 0) {
        return null;
      }
      const chosen = res.filePaths[0]?.trim();
      if (!chosen) {
        return null;
      }
      const launchPath = path.resolve(chosen);
      let targetPath = launchPath;
      let shortcutIconPath = "";
      let shortcutIconIndex = 0;
      let args: string | undefined;
      if (
        isWin &&
        launchPath.toLowerCase().endsWith(".lnk") &&
        typeof shell !== "undefined" &&
        typeof shell.readShortcutLink === "function"
      ) {
        try {
          const linkInfo = shell.readShortcutLink(launchPath);
          if (linkInfo.target && linkInfo.target.trim().length > 0) {
            targetPath = path.resolve(linkInfo.target.trim());
          }
          if (linkInfo.icon && linkInfo.icon.trim().length > 0) {
            const resolvedIcon = path.resolve(linkInfo.icon.trim());
            if (existsSync(resolvedIcon)) {
              shortcutIconPath = resolvedIcon;
              if (
                typeof linkInfo.iconIndex === "number" &&
                Number.isFinite(linkInfo.iconIndex) &&
                linkInfo.iconIndex >= 0
              ) {
                shortcutIconIndex = Math.floor(linkInfo.iconIndex);
              }
            }
          }
          if (linkInfo.args && linkInfo.args.trim().length > 0) {
            args = linkInfo.args.trim();
          }
        } catch {
          // 无法解析快捷方式时直接回退原始 .lnk 路径
        }
      }
      const ext = path.extname(launchPath);
      const baseName = path.basename(launchPath, ext).trim();
      const name = (baseName.length > 0 ? baseName : path.basename(targetPath)).slice(0, 48);

      const iconCandidates: Array<{ filePath: string; iconIndex: number }> = [];
      const seenIconPaths = new Set<string>();
      const pushIconCandidate = (filePath: string, iconIndex: number): void => {
        if (!filePath || seenIconPaths.has(filePath)) return;
        seenIconPaths.add(filePath);
        iconCandidates.push({ filePath, iconIndex });
      };
      if (shortcutIconPath) {
        pushIconCandidate(shortcutIconPath, shortcutIconIndex);
      }
      pushIconCandidate(targetPath, 0);
      pushIconCandidate(launchPath, 0);

      let iconDataUrl = "";
      if (isWin) {
        for (const candidate of iconCandidates) {
          const extracted = await extractWindowsIconDataUrl(
            candidate.filePath,
            candidate.iconIndex
          );
          if (extracted) {
            iconDataUrl = extracted;
            break;
          }
        }
      }
      if (!iconDataUrl && typeof app !== "undefined" && typeof app.getFileIcon === "function") {
        for (const candidate of iconCandidates) {
          try {
            const nativeImg = await app.getFileIcon(candidate.filePath, { size: "normal" });
            if (nativeImg && !nativeImg.isEmpty()) {
              const dataUrl = nativeImg.toDataURL();
              if (dataUrl.startsWith("data:image/")) {
                iconDataUrl = dataUrl;
                break;
              }
            }
          } catch {
            // 尝试下一个图标候选路径
          }
        }
      }

      return {
        name,
        launchPath,
        targetPath,
        ...(args ? { args } : {}),
        iconDataUrl,
      };
    } finally {
      winMgr?.setIslandBlurSuppressed(false);
      if (source === "island") {
        winMgr?.focusIslandIfVisible();
      }
    }
  }

  private switchStorageDirectory(targetDir: string): StorageSwitchResult {
    try {
      const resolvedTarget = path.resolve(targetDir);
      mkdirSync(resolvedTarget, { recursive: true });
      accessSync(resolvedTarget, fsConstants.W_OK);

      const nextStateFile = path.join(resolvedTarget, "state.json");
      const { migrated, loadedExisting } = this.store.switchStateFile(nextStateFile);
      const isCustom = !isSameStoragePath(resolvedTarget, this.defaultDataDir);
      writeStorageConfig(this.defaultDataDir, isCustom ? resolvedTarget : null);
      this.dueScheduler.reschedule();

      return {
        ok: true,
        migrated,
        loadedExisting,
        info: this.buildStoragePathInfo(),
      };
    } catch (err) {
      return {
        ok: false,
        reason: err instanceof Error ? err.message : "SWITCH_FAILED",
        info: this.buildStoragePathInfo(),
      };
    }
  }

  private cancelPendingStagingTimer(ticketId: string): void {
    const timer = this.pendingStagingTimers.get(ticketId);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.pendingStagingTimers.delete(ticketId);
    }
  }

  private clearAllPendingStagingTimers(): void {
    for (const timer of this.pendingStagingTimers.values()) {
      clearTimeout(timer);
    }
    this.pendingStagingTimers.clear();
  }

  private handleDueBatch(batch: DueBatchPayload): void {
    this.cancelMailboxAutoHide();
    const wm = this.getWindowManager();
    wm?.showIslandForDueAlert();
    wm?.broadcast("ticket:due-alert", {
      ticket: batch.primary,
      extraDueCount: batch.extraDueCount,
    });
  }

  private canAutoHideMailbox(): boolean {
    const { ui } = this.store.getSnapshot();
    return (
      !ui.sessionOpen &&
      !ui.mailboxPinned &&
      !this.store.isRollOpen() &&
      !this.store.isSettingsOpen() &&
      ui.stagingQueue.length === 0
    );
  }

  private registerOn(
    channel: string,
    listener: (ev: unknown, payload: unknown) => void
  ): void {
    this.ipc.on(channel, listener);
    this.registeredOnListeners.push({ channel, listener });
  }

  private registerHandle(
    channel: string,
    listener: (ev: unknown, payload: unknown) => unknown | Promise<unknown>
  ): void {
    this.ipc.handle(channel, listener);
    this.registeredHandleChannels.push(channel);
  }
}

export function registerStoreAndStagingIpc(
  options: StoreAndStagingIpcOptions
): MainAppController {
  return new MainAppController(options).register();
}

export function registerWindowAndSessionIpc(
  ipc: {
    on(channel: string, listener: (ev: unknown, payload: unknown) => void): unknown;
  },
  getWindowManager: () => WindowManager | null,
  getStore?: () => ReceiptStore | null,
  onSessionClosed?: (preserveDraft: boolean) => void
): void {
  ipc.on("window:set-mouse-ignore", (_ev, payload: unknown) => {
    if (typeof payload !== "object" || payload === null) {
      return;
    }
    const { win, ignore } = payload as { win?: unknown; ignore?: unknown };
    if (!isWindowId(win) || typeof ignore !== "boolean") {
      return;
    }
    getWindowManager()?.setMouseIgnore(win, ignore);
  });

  ipc.on("window:notify-collapsed", (_ev, payload: unknown) => {
    if (typeof payload !== "object" || payload === null) {
      return;
    }
    const { win } = payload as { win?: unknown };
    if (!isWindowId(win)) {
      return;
    }
    getWindowManager()?.notifyCollapsed(win);
  });

  ipc.on("session:forward-key-visual", (_ev, payload: unknown) => {
    const parsed = parseKeyVisualPayload(payload);
    if (!parsed) {
      return;
    }
    getWindowManager()?.forwardKeyVisualToTypewriter(parsed);
  });

  ipc.on("session:virtual-key-press", (_ev, payload: unknown) => {
    const parsed = parseVirtualKeyPayload(payload);
    if (!parsed) {
      return;
    }
    getWindowManager()?.forwardVirtualKeyToIsland(parsed);
  });

  ipc.on("session:close", (_ev, payload: unknown) => {
    const parsed = parseSessionClosePayload(payload);
    const store = getStore?.();
    if (store) {
      store.closeSession(parsed.preserveDraft, parsed.finalDraft);
    }
    getWindowManager()?.closeInputSession();
    onSessionClosed?.(parsed.preserveDraft);
  });

  ipc.on("fx:flight-done", (_ev, payload: unknown) => {
    if (!isPlainRecord(payload) || typeof payload.flightId !== "string") {
      return;
    }
    const flightId = payload.flightId.trim();
    if (flightId.length === 0) {
      return;
    }
    getWindowManager()?.completeFxFlight(flightId);
  });
}

/**
 * Electron 主进程窗口安全基线（严格遵循 TDD §2.4，不可被业务窗口覆盖）
 */
export function createSafeWebPreferences(preloadPath: string): WebPreferences {
  return {
    preload: preloadPath,
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    webSecurity: true,
    allowRunningInsecureContent: false,
    autoplayPolicy: "no-user-gesture-required",
    backgroundThrottling: false,
  };
}

export function getPreloadScriptPath(): string {
  return path.join(__dirname, "..", "preload", "index.cjs");
}

export function getRendererRootPath(): string {
  return path.join(__dirname, "..", "renderer");
}

function bootstrap(): void {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
    return;
  }

  let store: ReceiptStore | null = null;
  let windowManager: WindowManager | null = null;
  let controller: MainAppController | null = null;
  let hotkeyBridge: HotkeyBridge | null = null;
  let trayMenuWindow: TrayMenuWindow | null = null;
  let trayController: TrayController | null = null;
  let shutdownCleanedUp = false;

  const performSafeShutdownCleanup = (): void => {
    if (shutdownCleanedUp) {
      return;
    }
    shutdownCleanedUp = true;

    trayController?.dispose();
    trayController = null;
    trayMenuWindow?.dispose();
    trayMenuWindow = null;
    hotkeyBridge?.dispose();
    hotkeyBridge = null;
    controller?.dispose();
    controller = null;
    store?.flushSync();
    store = null;
    windowManager?.dispose();
    windowManager = null;
  };

  app.whenReady().then(() => {
    const defaultDataDir = app.getPath("userData");
    const initialDataDir = resolveInitialDataDir(defaultDataDir);
    store = new ReceiptStore({
      stateFile: path.join(initialDataDir, "state.json"),
    });

    // 启动期同步持久化开机自启设置，并在静默自启/普通启动下均严格维持 5 窗口隐藏穿透态（零弹窗）
    applyLoginItemSettings(store.getSnapshot().settings.openAtLogin);
    const launchedSilently = isSilentAutostartLaunch();
    void launchedSilently;

    windowManager = new WindowManager({
      preloadPath: getPreloadScriptPath(),
      rendererRoot: getRendererRootPath(),
      createWebPreferences: createSafeWebPreferences,
      initialMailboxDock: store.getSnapshot().settings.mailboxDock,
      forceForegroundWindow: (hwnd) => {
        hotkeyBridge?.requestWindowsForegroundFocus(hwnd);
      },
      ensureWindowsTopmost: (hwnd) => {
        hotkeyBridge?.requestWindowsTopmost(hwnd);
      },
      onIslandBlurAutoClose: () => {
        controller?.closeInputSessionOnBlur();
      },
    });

    registerWindowAndSessionIpc(
      ipcMain,
      () => windowManager,
      () => store,
      (preserveDraft) => {
        if (preserveDraft) {
          controller?.scheduleMailboxAutoHideIfEligible(
            MAILBOX_AUTO_HIDE_UNDO_MS
          );
        }
      }
    );
    controller = registerStoreAndStagingIpc({
      ipc: ipcMain,
      store,
      getWindowManager: () => windowManager,
      powerMonitor,
      defaultDataDir,
      getHotkeyStatus: () =>
        hotkeyBridge?.getStatusSnapshot() ?? createDefaultHotkeyStatusSnapshot(),
      retryHotkey: () => {
        const snap =
          hotkeyBridge?.retryHelper() ?? createDefaultHotkeyStatusSnapshot();
        trayController?.setHotkeyStatus(snap);
        return snap;
      },
      openAccessibilitySettings: () => openAccessibilitySettings(),
      onSettingsUpdated: (next, prev) => {
        if (next.mailboxHotkey !== prev.mailboxHotkey) {
          hotkeyBridge?.setMailboxHotkey(next.mailboxHotkey);
        }
        if (next.captureHotkey !== prev.captureHotkey && next.captureHotkey) {
          hotkeyBridge?.setCaptureHotkey(next.captureHotkey);
        }
        if (next.noteHotkey !== prev.noteHotkey) {
          hotkeyBridge?.setNoteHotkey(next.noteHotkey ?? "");
        }
        if (next.mailboxCustomHotkey !== prev.mailboxCustomHotkey) {
          hotkeyBridge?.setMailboxCustomHotkey(next.mailboxCustomHotkey ?? "");
        }
        if (next.openAtLogin !== prev.openAtLogin) {
          applyLoginItemSettings(next.openAtLogin);
        }
      },
    });

    const initialSettings = store.getSnapshot().settings;
    hotkeyBridge = new HotkeyBridge({
      mailboxHotkey: initialSettings.mailboxHotkey,
      ...(initialSettings.captureHotkey ? { captureHotkey: initialSettings.captureHotkey } : {}),
      ...(initialSettings.noteHotkey ? { noteHotkey: initialSettings.noteHotkey } : {}),
      ...(initialSettings.mailboxCustomHotkey
        ? { mailboxCustomHotkey: initialSettings.mailboxCustomHotkey }
        : {}),
      enableMailboxHotkey: true,
      onToggleInput: () => {
        controller?.toggleInputSession();
      },
      onToggleNote: () => {
        controller?.toggleInputSession("note");
      },
      onToggleMailbox: () => {
        controller?.toggleMailboxPin();
      },
      onAccessibilityRequired: () => {
        if (hotkeyBridge) {
          const snap = hotkeyBridge.getStatusSnapshot();
          trayController?.setHotkeyStatus(snap);
          controller?.notifyHotkeyStatus(snap);
        }
      },
      onStatusChange: (_status, snapshot) => {
        trayController?.setHotkeyStatus(snapshot);
        controller?.notifyHotkeyStatus(snapshot);
      },
    });
    hotkeyBridge.start();

    trayMenuWindow = new TrayMenuWindow({
      preloadPath: getPreloadScriptPath(),
      rendererRoot: getRendererRootPath(),
      createWebPreferences: createSafeWebPreferences,
    });

    ipcMain.on("tray-menu:action", (_ev, payload: unknown) => {
      trayMenuWindow?.hide();
      if (
        isPlainRecord(payload) &&
        typeof payload.id === "string" &&
        payload.id.trim().length > 0
      ) {
        trayController?.triggerMenuAction(payload.id.trim());
      }
    });

    ipcMain.on("tray-menu:close", () => {
      trayMenuWindow?.hide();
    });

    trayController = new TrayController({
      store,
      onOpenCustomMenu: (payload, anchor) => {
        trayMenuWindow?.show(payload, anchor);
      },
      onSyncCustomMenu: (payload) => {
        trayMenuWindow?.update(payload);
      },
      onCloseCustomMenu: () => {
        trayMenuWindow?.hide();
      },
      onToggleInput: () => {
        controller?.toggleInputSession();
      },
      onToggleMailbox: () => {
        controller?.toggleMailboxPin();
      },
      onOpenSettings: () => {
        controller?.openSettings();
      },
      getHotkeyStatus: () =>
        hotkeyBridge?.getStatusSnapshot() ?? createDefaultHotkeyStatusSnapshot(),
      onOpenAccessibilitySettings: () => {
        void openAccessibilitySettings();
      },
      onRetryHotkey: () => {
        const snap = hotkeyBridge?.retryHelper();
        if (snap) {
          trayController?.setHotkeyStatus(snap);
          controller?.notifyHotkeyStatus(snap);
        }
      },
      setLoginItemSettings: (settings) => {
        applyLoginItemSettings(settings.openAtLogin);
      },
      flushOnQuit: false,
      onQuit: () => {
        performSafeShutdownCleanup();
        app.quit();
      },
    });
    trayController.start();
  });

  app.on("activate", () => {
    // 严格保持平时零遮挡，仅在 macOS 切回应用时重新检测辅助功能权限，绝不主动弹窗
    hotkeyBridge?.recheckAccessibility();
  });

  app.on("before-quit", () => {
    performSafeShutdownCleanup();
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      app.quit();
    }
  });
}

if (typeof app !== "undefined" && typeof app.whenReady === "function") {
  bootstrap();
}

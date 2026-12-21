// src/main/store.ts
import { randomUUID } from "node:crypto";
import {
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { copyFile, mkdir, open, rename, unlink, type FileHandle } from "node:fs/promises";
import path from "node:path";
import {
  CURRENT_SCHEMA_VERSION,
  DEFAULT_BRAND_TEXT,
  DEFAULT_CAPTURE_HOTKEY,
  DEFAULT_MAILBOX_HOTKEY,
  DEFAULT_NOTE_HOTKEY,
  DEFAULT_OBSIDIAN_DAILY_HEADING,
  DEFAULT_QUICK_LAUNCH_MAX_VISIBLE,
  DEFAULT_VOLUME,
  isNoteTicket,
  isValidCustomHotkey,
  MAILBOX_HOTKEY_MODS,
  MAX_BRAND_TEXT_LENGTH,
  MAX_QUICK_LAUNCH_APPS,
  MAX_QUICK_LAUNCH_MAX_VISIBLE,
  MIN_QUICK_LAUNCH_MAX_VISIBLE,
  OBSIDIAN_SYNC_MODES,
  PAPER_THEME_IDS,
  ROLL_TAB_IDS,
  SOUND_PACK_IDS,
  THEME_IDS,
  TICKET_KINDS,
  TODO_STATUSES,
  computeNextWeeklyDueAt,
  formatLocalDateKey,
  formatSerial,
  formatWeeklyRecurrenceLabel,
  resetMarkdownCheckboxes,
  sanitizeRecurrenceRule,
  type AppSettings,
  type AppStateSnapshot,
  type DraftState,
  type MailboxDockAnchor,
  type MailboxHotkeyMod,
  type ObsidianSyncConfig,
  type ObsidianSyncMode,
  type PaperThemeId,
  type PersistedStoreSchemaV1,
  type QuickLaunchApp,
  type QuickLaunchConfig,
  type ReceiptCustomField,
  type ReceiptFormatConfig,
  type RecurrenceRule,
  type RollTabId,
  type SoundPackId,
  type StagingEntry,
  type ThemeId,
  type TicketKind,
  type TodoStatus,
  type TodoTicket,
} from "../shared/domain";
import type { IpcInvokeMap, IpcSendMap } from "../shared/ipc-types";

export const DEFAULT_RETRY_DELAYS_MS: readonly number[] = [30, 80, 200, 400];
export const DEFAULT_DRAFT_DEBOUNCE_MS = 120;
export const DEFAULT_CONFIRM_STAGING_MS = 3000;

export type SchemaMigrationFn = (raw: Record<string, unknown>) => Record<string, unknown>;

/**
 * 链式 Schema 迁移管线：按 schemaVersion 逐步演进至 CURRENT_SCHEMA_VERSION。
 */
export const MIGRATIONS: Record<number, SchemaMigrationFn> = {
  0: (raw) => {
    const legacySettings = isPlainObject(raw.settings) ? raw.settings : {};
    return {
      ...raw,
      schemaVersion: 1,
      serialCounter: typeof raw.serialCounter === "number" ? raw.serialCounter : 0,
      tickets: Array.isArray(raw.tickets) ? raw.tickets : [],
      settings: {
        ...legacySettings,
      },
    };
  },
};

export interface StoreFileHandle {
  writeFile(data: string, encoding: BufferEncoding): Promise<void>;
  sync(): Promise<void>;
  close(): Promise<void>;
}

export interface StoreFsOps {
  mkdir(dirPath: string, options: { recursive: boolean }): Promise<string | undefined>;
  open(filePath: string, flags: string): Promise<StoreFileHandle>;
  rename(oldPath: string, newPath: string): Promise<void>;
  copyFile(src: string, dest: string): Promise<void>;
  unlink(filePath: string): Promise<void>;
  existsSync(filePath: string): boolean;
  readFileSync(filePath: string, encoding: BufferEncoding): string;
  mkdirSync(dirPath: string, options: { recursive: boolean }): string | undefined;
  openSync(filePath: string, flags: string): number;
  writeFileSync(fd: number, data: string, encoding: BufferEncoding): void;
  fsyncSync(fd: number): void;
  closeSync(fd: number): void;
  renameSync(oldPath: string, newPath: string): void;
  copyFileSync(src: string, dest: string): void;
  unlinkSync(filePath: string): void;
}

const DEFAULT_FS_OPS: StoreFsOps = {
  mkdir: (dirPath, options) => mkdir(dirPath, options),
  open: async (filePath, flags): Promise<StoreFileHandle> => {
    const fh: FileHandle = await open(filePath, flags);
    return {
      writeFile: (data, encoding) => fh.writeFile(data, encoding),
      sync: () => fh.sync(),
      close: () => fh.close(),
    };
  },
  rename: (oldPath, newPath) => rename(oldPath, newPath),
  copyFile: (src, dest) => copyFile(src, dest),
  unlink: (filePath) => unlink(filePath),
  existsSync,
  readFileSync,
  mkdirSync,
  openSync,
  writeFileSync,
  fsyncSync,
  closeSync,
  renameSync,
  copyFileSync,
  unlinkSync,
};

export interface StoreOptions {
  stateFile: string;
  fsOps?: Partial<StoreFsOps>;
  retryDelaysMs?: readonly number[];
  draftDebounceMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  generateId?: () => string;
  generateCreaseSeed?: () => string;
  migrations?: Record<number, SchemaMigrationFn>;
  targetSchemaVersion?: number;
  onPersistError?: (err: unknown) => void;
}

export type StoreListener = (snapshot: AppStateSnapshot) => void;

type SettingsUpdatePatch = IpcInvokeMap["settings:update"]["req"]["patch"];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function isRetryableRenameError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  return code === "EPERM" || code === "EACCES" || code === "EBUSY";
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export function defaultGenerateCreaseSeed(): string {
  const hex = randomUUID().replace(/-/g, "").slice(0, 8);
  const a1 = (parseInt(hex.slice(0, 2), 16) % 50) + 115;
  const a2 = (parseInt(hex.slice(2, 4), 16) % 50) + 25;
  const p1 = (parseInt(hex.slice(4, 6), 16) % 35) + 28;
  const p2 = (parseInt(hex.slice(6, 8), 16) % 35) + 45;
  return `linear-gradient(${a1}deg, transparent ${p1}%, rgba(120,104,84,0.12) ${p1 + 1}%, transparent ${p1 + 4}%), linear-gradient(${a2}deg, transparent ${p2}%, rgba(92,78,62,0.10) ${p2 + 1}%, transparent ${p2 + 4}%)`;
}

export function sanitizeBrandText(raw: unknown, fallback = DEFAULT_BRAND_TEXT): string {
  if (raw === undefined || raw === null) {
    return fallback;
  }
  return String(raw)
    .replace(/[\r\n]/g, " ")
    .trim()
    .slice(0, MAX_BRAND_TEXT_LENGTH);
}

export function sanitizeVolume(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    return DEFAULT_VOLUME;
  }
  return clamp(raw, 0, 1);
}

export function sanitizeNormCoord(raw: unknown, fallback: number): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    return fallback;
  }
  return clamp(raw, 0, 1);
}

export function createDefaultReceiptFormat(): ReceiptFormatConfig {
  return {
    showCreatedAt: true,
    showStatus: true,
    showSerial: true,
    showBrand: false,
    brandText: DEFAULT_BRAND_TEXT,
    showBarcode: false,
    paperTheme: "warm",
    tornEdge: true,
  };
}

export function createDefaultMailboxDock(): MailboxDockAnchor {
  return {
    displayId: null,
    normX: 0.94,
    normY: 0.08,
  };
}

export function createDefaultObsidianSync(): ObsidianSyncConfig {
  return {
    enabled: false,
    vaultDir: "",
    mode: "daily",
    dailyHeading: DEFAULT_OBSIDIAN_DAILY_HEADING,
  };
}

export function createDefaultQuickLaunch(): QuickLaunchConfig {
  return {
    maxVisible: DEFAULT_QUICK_LAUNCH_MAX_VISIBLE,
    items: [],
  };
}

export function createDefaultSettings(): AppSettings {
  return {
    theme: "mint",
    volume: DEFAULT_VOLUME,
    muted: false,
    soundPack: "typewriter",
    mailboxHotkey: "Alt",
    captureHotkey: DEFAULT_CAPTURE_HOTKEY,
    noteHotkey: DEFAULT_NOTE_HOTKEY,
    mailboxCustomHotkey: DEFAULT_MAILBOX_HOTKEY,
    openAtLogin: false,
    hideTypewriter: true,
    islandLingerSeconds: 5,
    receiptFormat: createDefaultReceiptFormat(),
    mailboxDock: createDefaultMailboxDock(),
    obsidianSync: createDefaultObsidianSync(),
    quickLaunch: createDefaultQuickLaunch(),
  };
}

export function createEmptyDraft(previewSerial: string, now: number): DraftState {
  return {
    markdownText: "",
    dueOffsetMs: null,
    dueAt: null,
    dueLabel: "",
    restoredFromTicketId: null,
    reuseSerial: null,
    previewSerial,
    updatedAt: now,
  };
}

export function createDefaultStoreData(now = Date.now()): PersistedStoreSchemaV1 {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    serialCounter: 0,
    tickets: [],
    settings: createDefaultSettings(),
    draft: createEmptyDraft(formatSerial(1), now),
  };
}

function sanitizeCustomFields(
  raw: unknown,
  fallback: ReceiptCustomField[] = []
): ReceiptCustomField[] {
  if (!Array.isArray(raw)) {
    return fallback.map((f) => ({ ...f }));
  }
  const result: ReceiptCustomField[] = [];
  for (let i = 0; i < raw.length && result.length < 5; i += 1) {
    const item = raw[i];
    if (!isPlainObject(item)) {
      continue;
    }
    const label =
      typeof item.label === "string"
        ? item.label.replace(/[\r\n]/g, " ").trim().slice(0, 16)
        : "";
    const value =
      typeof item.value === "string"
        ? item.value.replace(/[\r\n]/g, " ").trim().slice(0, 32)
        : "";
    if (label.length === 0 && value.length === 0) {
      continue;
    }
    const id =
      typeof item.id === "string" && item.id.trim().length > 0
        ? item.id.trim().slice(0, 32)
        : `cf-${i + 1}`;
    result.push({
      id,
      label,
      value,
      enabled: typeof item.enabled === "boolean" ? item.enabled : true,
    });
  }
  return result;
}

function sanitizeReceiptFormat(raw: unknown, base: ReceiptFormatConfig): ReceiptFormatConfig {
  const obj = isPlainObject(raw) ? raw : {};
  const customFields =
    "customFields" in obj
      ? sanitizeCustomFields(obj.customFields, [])
      : sanitizeCustomFields(base.customFields, []);
  return {
    showCreatedAt: typeof obj.showCreatedAt === "boolean" ? obj.showCreatedAt : base.showCreatedAt,
    showStatus: typeof obj.showStatus === "boolean" ? obj.showStatus : base.showStatus,
    showSerial: typeof obj.showSerial === "boolean" ? obj.showSerial : base.showSerial,
    showBrand: typeof obj.showBrand === "boolean" ? obj.showBrand : base.showBrand,
    brandText:
      "brandText" in obj ? sanitizeBrandText(obj.brandText, "") : sanitizeBrandText(base.brandText),
    showBarcode: typeof obj.showBarcode === "boolean" ? obj.showBarcode : base.showBarcode,
    paperTheme: isOneOf<PaperThemeId>(obj.paperTheme, PAPER_THEME_IDS)
      ? obj.paperTheme
      : base.paperTheme,
    tornEdge: typeof obj.tornEdge === "boolean" ? obj.tornEdge : base.tornEdge,
    ...(customFields.length > 0 ? { customFields } : {}),
  };
}

function sanitizeMailboxDock(raw: unknown, base: MailboxDockAnchor): MailboxDockAnchor {
  const obj = isPlainObject(raw) ? raw : {};
  const displayId =
    obj.displayId === null
      ? null
      : typeof obj.displayId === "number" && Number.isFinite(obj.displayId)
        ? obj.displayId
        : base.displayId;
  return {
    displayId,
    normX: "normX" in obj ? sanitizeNormCoord(obj.normX, base.normX) : base.normX,
    normY: "normY" in obj ? sanitizeNormCoord(obj.normY, base.normY) : base.normY,
  };
}

function sanitizeObsidianDailyHeading(raw: unknown, fallback: string): string {
  if (typeof raw !== "string") {
    return fallback;
  }
  const cleaned = raw.replace(/[\r\n]/g, " ").trim().slice(0, 64);
  return cleaned.length > 0 ? cleaned : fallback;
}

function sanitizeObsidianSync(
  raw: unknown,
  base: ObsidianSyncConfig = createDefaultObsidianSync()
): ObsidianSyncConfig {
  const obj = isPlainObject(raw) ? raw : {};
  const vaultDir =
    typeof obj.vaultDir === "string" ? obj.vaultDir.replace(/[\r\n]/g, "").trim() : base.vaultDir;
  return {
    enabled: typeof obj.enabled === "boolean" ? obj.enabled : base.enabled,
    vaultDir,
    mode: isOneOf<ObsidianSyncMode>(obj.mode, OBSIDIAN_SYNC_MODES) ? obj.mode : base.mode,
    dailyHeading:
      "dailyHeading" in obj
        ? sanitizeObsidianDailyHeading(obj.dailyHeading, DEFAULT_OBSIDIAN_DAILY_HEADING)
        : sanitizeObsidianDailyHeading(base.dailyHeading, DEFAULT_OBSIDIAN_DAILY_HEADING),
  };
}

function sanitizePinLabel(raw: unknown): string {
  if (typeof raw !== "string") {
    return "";
  }
  return raw.replace(/[\r\n]/g, " ").trim().slice(0, 24);
}

function sanitizeCustomNoteTags(raw: unknown, fallback: string[] = []): string[] {
  if (!Array.isArray(raw)) {
    return [...fallback];
  }
  const result: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const cleaned = item
      .replace(/[\r\n]/g, " ")
      .trim()
      .replace(/^#+/, "")
      .trim()
      .slice(0, 24);
    if (cleaned.length === 0) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
    if (result.length >= 30) break;
  }
  return result;
}

function sanitizeQuickLaunchApp(raw: unknown): QuickLaunchApp | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  const launchPath =
    typeof raw.launchPath === "string" ? raw.launchPath.replace(/[\r\n]/g, "").trim() : "";
  const targetPathRaw =
    typeof raw.targetPath === "string" ? raw.targetPath.replace(/[\r\n]/g, "").trim() : "";
  const targetPath = targetPathRaw.length > 0 ? targetPathRaw : launchPath;
  if (launchPath.length === 0 || targetPath.length === 0) {
    return null;
  }
  const id =
    typeof raw.id === "string" && raw.id.trim().length > 0
      ? raw.id.trim().slice(0, 64)
      : randomUUID();
  const rawName = typeof raw.name === "string" ? raw.name.replace(/[\r\n]/g, " ").trim() : "";
  const name = (rawName.length > 0 ? rawName : path.basename(launchPath)).slice(0, 48);
  const args =
    typeof raw.args === "string" && raw.args.trim().length > 0
      ? raw.args.replace(/[\r\n]/g, " ").trim().slice(0, 512)
      : undefined;
  const appId =
    typeof raw.appId === "string" && raw.appId.trim().length > 0
      ? raw.appId.replace(/[\r\n]/g, "").trim().slice(0, 260)
      : undefined;
  const rawIcon = typeof raw.iconDataUrl === "string" ? raw.iconDataUrl.trim() : "";
  const iconDataUrl =
    rawIcon.startsWith("data:image/") && rawIcon.length <= 200_000 ? rawIcon : "";
  return {
    id,
    name,
    launchPath,
    targetPath,
    ...(appId ? { appId } : {}),
    ...(args ? { args } : {}),
    iconDataUrl,
  };
}

function sanitizeQuickLaunch(
  raw: unknown,
  base: QuickLaunchConfig = createDefaultQuickLaunch()
): QuickLaunchConfig {
  const obj = isPlainObject(raw) ? raw : {};
  const maxVisible =
    typeof obj.maxVisible === "number" && Number.isFinite(obj.maxVisible)
      ? clamp(
          Math.round(obj.maxVisible),
          MIN_QUICK_LAUNCH_MAX_VISIBLE,
          MAX_QUICK_LAUNCH_MAX_VISIBLE
        )
      : clamp(
          Math.round(base.maxVisible),
          MIN_QUICK_LAUNCH_MAX_VISIBLE,
          MAX_QUICK_LAUNCH_MAX_VISIBLE
        );
  const sourceItems = Array.isArray(obj.items) ? obj.items : base.items;
  const items: QuickLaunchApp[] = [];
  const seenIds = new Set<string>();
  for (const entry of sourceItems) {
    const clean = sanitizeQuickLaunchApp(entry);
    if (!clean) continue;
    if (seenIds.has(clean.id)) continue;
    seenIds.add(clean.id);
    items.push(clean);
    if (items.length >= MAX_QUICK_LAUNCH_APPS) break;
  }
  return {
    maxVisible,
    items,
  };
}

function sanitizeSettings(raw: unknown, base = createDefaultSettings()): AppSettings {
  const obj = isPlainObject(raw) ? raw : {};
  const baseObsidian = base.obsidianSync ?? createDefaultObsidianSync();
  const baseQuickLaunch = base.quickLaunch ?? createDefaultQuickLaunch();
  const customNoteTags =
    "customNoteTags" in obj
      ? sanitizeCustomNoteTags(obj.customNoteTags, [])
      : sanitizeCustomNoteTags(base.customNoteTags, []);
  return {
    theme: isOneOf<ThemeId>(obj.theme, THEME_IDS) ? obj.theme : base.theme,
    volume: "volume" in obj ? sanitizeVolume(obj.volume) : base.volume,
    muted: "muted" in obj ? Boolean(obj.muted) : base.muted,
    soundPack: isOneOf<SoundPackId>(obj.soundPack, SOUND_PACK_IDS) ? obj.soundPack : base.soundPack,
    mailboxHotkey: isOneOf<MailboxHotkeyMod>(obj.mailboxHotkey, MAILBOX_HOTKEY_MODS)
      ? obj.mailboxHotkey
      : base.mailboxHotkey,
    captureHotkey: isValidCustomHotkey(obj.captureHotkey, false)
      ? obj.captureHotkey.trim()
      : (base.captureHotkey ?? DEFAULT_CAPTURE_HOTKEY),
    noteHotkey: isValidCustomHotkey(obj.noteHotkey, true)
      ? obj.noteHotkey.trim()
      : (base.noteHotkey ?? DEFAULT_NOTE_HOTKEY),
    mailboxCustomHotkey:
      obj.mailboxCustomHotkey === ""
        ? ""
        : isValidCustomHotkey(obj.mailboxCustomHotkey, true)
          ? obj.mailboxCustomHotkey.trim()
          : (base.mailboxCustomHotkey ?? ""),
    openAtLogin: "openAtLogin" in obj ? Boolean(obj.openAtLogin) : base.openAtLogin,
    hideTypewriter:
      "hideTypewriter" in obj ? Boolean(obj.hideTypewriter) : Boolean(base.hideTypewriter),
    islandLingerSeconds:
      typeof obj.islandLingerSeconds === "number" && Number.isFinite(obj.islandLingerSeconds)
        ? clamp(Math.round(obj.islandLingerSeconds), 0, 30)
        : (base.islandLingerSeconds ?? 5),
    ...(customNoteTags.length > 0 ? { customNoteTags } : {}),
    receiptFormat: sanitizeReceiptFormat(obj.receiptFormat, base.receiptFormat),
    mailboxDock: sanitizeMailboxDock(obj.mailboxDock, base.mailboxDock),
    obsidianSync: sanitizeObsidianSync(obj.obsidianSync, baseObsidian),
    quickLaunch: sanitizeQuickLaunch(obj.quickLaunch, baseQuickLaunch),
  };
}

function parseSerialNumber(serial: string): number {
  const match = /^NO\.(\d+)$/.exec(serial.trim());
  if (!match || !match[1]) {
    return 0;
  }
  const num = Number.parseInt(match[1], 10);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

function sanitizeTicket(raw: unknown, fallbackIndex: number, now: number): TodoTicket | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  const id = typeof raw.id === "string" && raw.id.trim().length > 0 ? raw.id : randomUUID();
  const serial =
    typeof raw.serial === "string" && raw.serial.trim().length > 0
      ? raw.serial.trim()
      : formatSerial(fallbackIndex);
  const markdownText = typeof raw.markdownText === "string" ? raw.markdownText : "";
  const kind: TicketKind = raw.kind === "note" ? "note" : "todo";
  const pinned = Boolean(raw.pinned);
  const pinLabel = sanitizePinLabel(raw.pinLabel);
  const status: TodoStatus =
    kind === "note"
      ? "pending"
      : isOneOf<TodoStatus>(raw.status, TODO_STATUSES)
        ? raw.status
        : "pending";
  const createdAt =
    typeof raw.createdAt === "number" && Number.isFinite(raw.createdAt) ? raw.createdAt : now;
  const updatedAt =
    typeof raw.updatedAt === "number" && Number.isFinite(raw.updatedAt) ? raw.updatedAt : createdAt;
  const dueAt =
    kind === "note"
      ? null
      : typeof raw.dueAt === "number" && Number.isFinite(raw.dueAt)
        ? raw.dueAt
        : null;
  const dueLabel = kind === "note" ? "" : typeof raw.dueLabel === "string" ? raw.dueLabel : "";
  const recurrence = kind === "note" ? null : sanitizeRecurrenceRule(raw.recurrence);
  const dueNotified = kind === "note" ? false : Boolean(raw.dueNotified);
  const completedAt =
    status === "done"
      ? typeof raw.completedAt === "number" && Number.isFinite(raw.completedAt)
        ? raw.completedAt
        : updatedAt
      : null;
  const creaseSeed =
    typeof raw.creaseSeed === "string" && raw.creaseSeed.length > 0 ? raw.creaseSeed : null;

  return {
    id,
    serial,
    ...(kind === "note" ? { kind: "note" as const } : {}),
    ...(pinned ? { pinned: true } : {}),
    ...(pinLabel.length > 0 ? { pinLabel } : {}),
    markdownText,
    status,
    createdAt,
    updatedAt,
    dueAt,
    dueLabel,
    ...(recurrence ? { recurrence } : {}),
    dueNotified,
    completedAt,
    creaseSeed,
  };
}

function sanitizeDraft(raw: unknown, serialCounter: number, now: number): DraftState {
  const defaultPreview = formatSerial(serialCounter + 1);
  if (!isPlainObject(raw)) {
    return createEmptyDraft(defaultPreview, now);
  }
  const reuseSerial =
    typeof raw.reuseSerial === "string" && raw.reuseSerial.trim().length > 0
      ? raw.reuseSerial.trim()
      : null;
  const restoredFromTicketId =
    typeof raw.restoredFromTicketId === "string" && raw.restoredFromTicketId.trim().length > 0
      ? raw.restoredFromTicketId.trim()
      : null;
  const recurrence = sanitizeRecurrenceRule(raw.recurrence);
  const pinLabel = sanitizePinLabel(raw.pinLabel);
  return {
    markdownText: typeof raw.markdownText === "string" ? raw.markdownText : "",
    ...(raw.kind === "note" ? { kind: "note" as const } : {}),
    ...(raw.pinned ? { pinned: true } : {}),
    ...(pinLabel.length > 0 ? { pinLabel } : {}),
    dueOffsetMs:
      typeof raw.dueOffsetMs === "number" && Number.isFinite(raw.dueOffsetMs)
        ? raw.dueOffsetMs
        : null,
    dueAt: typeof raw.dueAt === "number" && Number.isFinite(raw.dueAt) ? raw.dueAt : null,
    dueLabel: typeof raw.dueLabel === "string" ? raw.dueLabel : "",
    ...(recurrence ? { recurrence } : {}),
    restoredFromTicketId,
    reuseSerial,
    previewSerial: reuseSerial ?? defaultPreview,
    updatedAt: typeof raw.updatedAt === "number" && Number.isFinite(raw.updatedAt) ? raw.updatedAt : now,
  };
}

function cloneTicket(ticket: TodoTicket): TodoTicket {
  return { ...ticket };
}

function cloneSettings(settings: AppSettings): AppSettings {
  const ql = settings.quickLaunch ?? createDefaultQuickLaunch();
  return {
    ...settings,
    ...(settings.customNoteTags ? { customNoteTags: [...settings.customNoteTags] } : {}),
    receiptFormat: { ...settings.receiptFormat },
    mailboxDock: { ...settings.mailboxDock },
    obsidianSync: { ...(settings.obsidianSync ?? createDefaultObsidianSync()) },
    quickLaunch: {
      maxVisible: ql.maxVisible,
      items: ql.items.map((item) => ({ ...item })),
    },
  };
}

function cloneDraft(draft: DraftState): DraftState {
  return { ...draft };
}

function cloneStagingEntry(entry: StagingEntry): StagingEntry {
  return { ...entry };
}

export function runSchemaMigrations(
  raw: Record<string, unknown>,
  migrations: Record<number, SchemaMigrationFn> = MIGRATIONS,
  targetVersion: number = CURRENT_SCHEMA_VERSION
): Record<string, unknown> {
  let current: Record<string, unknown> = { ...raw };
  let version =
    typeof current.schemaVersion === "number" && Number.isFinite(current.schemaVersion)
      ? Math.floor(current.schemaVersion)
      : 0;

  let guard = 0;
  while (version < targetVersion && guard < 100) {
    guard += 1;
    const migrate = migrations[version];
    if (!migrate) {
      version += 1;
      current = { ...current, schemaVersion: version };
      continue;
    }
    const next = migrate(current);
    const nextVersion =
      typeof next.schemaVersion === "number" && Number.isFinite(next.schemaVersion)
        ? Math.floor(next.schemaVersion)
        : version + 1;
    current = { ...next, schemaVersion: nextVersion };
    version = nextVersion > version ? nextVersion : version + 1;
  }

  return { ...current, schemaVersion: CURRENT_SCHEMA_VERSION };
}

export class ReceiptStore {
  private stateFile: string;
  private readonly fsOps: StoreFsOps;
  private readonly retryDelaysMs: readonly number[];
  private readonly draftDebounceMs: number;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly generateId: () => string;
  private readonly generateCreaseSeed: () => string;
  private readonly migrations: Record<number, SchemaMigrationFn>;
  private readonly targetSchemaVersion: number;
  private readonly onPersistError: ((err: unknown) => void) | undefined;

  private data: PersistedStoreSchemaV1;
  private ui: AppStateSnapshot["ui"] = {
    sessionOpen: false,
    mailboxVisible: false,
    mailboxPinned: false,
    stagingQueue: [],
    activeRollTab: "pending",
  };
  private rollOpen = false;
  private settingsOpen = false;

  private readonly listeners = new Set<StoreListener>();
  private writingPromise: Promise<void> | null = null;
  private dirtyPending = false;
  private draftDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private stashedDraftBeforeEdit: DraftState | null = null;
  private draftDirty = false;
  private tmpSeq = 0;
  private lastCorruptBackupPath: string | null = null;

  constructor(options: StoreOptions) {
    this.stateFile = options.stateFile;
    this.fsOps = { ...DEFAULT_FS_OPS, ...options.fsOps };
    this.retryDelaysMs = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
    this.draftDebounceMs = options.draftDebounceMs ?? DEFAULT_DRAFT_DEBOUNCE_MS;
    this.now = options.now ?? (() => Date.now());
    this.sleep = options.sleep ?? defaultSleep;
    this.generateId = options.generateId ?? (() => randomUUID());
    this.generateCreaseSeed = options.generateCreaseSeed ?? defaultGenerateCreaseSeed;
    this.migrations = options.migrations ?? MIGRATIONS;
    this.targetSchemaVersion = options.targetSchemaVersion ?? CURRENT_SCHEMA_VERSION;
    this.onPersistError = options.onPersistError;

    this.data = this.loadOrRecoverSync();
  }

  public getCorruptBackupPath(): string | null {
    return this.lastCorruptBackupPath;
  }

  public getStateFile(): string {
    return this.stateFile;
  }

  /**
   * 原子切换底层持久化文件路径：
   * 1. 先同步刷盘旧文件并保留作备份；
   * 2. 目标路径已存在时安全加载目标文件（绝不覆盖已有数据）；
   * 3. 目标路径不存在时将当前内存数据同步原子迁移到新路径。
   */
  public switchStateFile(nextStateFile: string): {
    migrated: boolean;
    loadedExisting: boolean;
  } {
    const resolvedNext = path.resolve(nextStateFile);
    const resolvedCurrent = path.resolve(this.stateFile);
    const samePath =
      process.platform === "win32"
        ? resolvedCurrent.toLowerCase() === resolvedNext.toLowerCase()
        : resolvedCurrent === resolvedNext;

    this.flushSync();

    if (samePath) {
      return { migrated: false, loadedExisting: false };
    }

    this.fsOps.mkdirSync(path.dirname(resolvedNext), { recursive: true });

    if (this.fsOps.existsSync(resolvedNext)) {
      this.stateFile = resolvedNext;
      this.data = this.loadOrRecoverSync();
      this.notify();
      return { migrated: false, loadedExisting: true };
    }

    this.stateFile = resolvedNext;
    this.flushSync();
    this.notify();
    return { migrated: true, loadedExisting: false };
  }

  public subscribe(listener: StoreListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private ensureDailySerialCurrent(now: number): void {
    const todayKey = formatLocalDateKey(now);
    if (this.data.serialDate !== todayKey) {
      this.data.serialDate = todayKey;
      this.data.serialCounter = 0;
      if (!this.data.draft.reuseSerial) {
        this.data.draft.previewSerial = formatSerial(1);
      }
    }
  }

  public getSnapshot(): AppStateSnapshot {
    this.ensureDailySerialCurrent(this.now());
    const activeCount = this.data.tickets.reduce(
      (count, ticket) => (!isNoteTicket(ticket) && ticket.status !== "done" ? count + 1 : count),
      0
    );
    const nextSerialPreview =
      this.data.draft.reuseSerial ?? formatSerial(this.data.serialCounter + 1);

    return {
      tickets: this.data.tickets.map(cloneTicket),
      activeCount,
      nextSerialPreview,
      settings: cloneSettings(this.data.settings),
      draft: {
        ...cloneDraft(this.data.draft),
        previewSerial: nextSerialPreview,
      },
      ui: {
        sessionOpen: this.ui.sessionOpen,
        mailboxVisible: this.ui.mailboxVisible,
        mailboxPinned: this.ui.mailboxPinned,
        stagingQueue: this.ui.stagingQueue.map(cloneStagingEntry),
        activeRollTab: this.ui.activeRollTab,
      },
    };
  }

  public createTicket(
    req: IpcInvokeMap["ticket:create"]["req"]
  ): IpcInvokeMap["ticket:create"]["res"] {
    if (req.markdownText.trim().length === 0) {
      return { ok: false, reason: "EMPTY_TEXT" };
    }

    const now = this.now();
    this.ensureDailySerialCurrent(now);
    const candidateReuse = req.reuseSerial ?? this.data.draft.reuseSerial;
    const reuseSerial =
      typeof candidateReuse === "string" && candidateReuse.trim().length > 0
        ? candidateReuse.trim()
        : null;

    let serial: string;
    if (reuseSerial !== null) {
      serial = reuseSerial;
    } else {
      this.data.serialCounter += 1;
      serial = formatSerial(this.data.serialCounter);
    }

    const kind: TicketKind = req.kind === "note" ? "note" : "todo";
    const recurrence: RecurrenceRule | null =
      kind === "note" ? null : sanitizeRecurrenceRule(req.recurrence);
    let dueAt =
      kind === "note"
        ? null
        : typeof req.dueAt === "number" && Number.isFinite(req.dueAt)
          ? req.dueAt
          : null;
    let dueLabel = kind === "note" ? "" : typeof req.dueLabel === "string" ? req.dueLabel : "";
    if (recurrence) {
      if (dueAt === null || dueAt <= now) {
        dueAt = computeNextWeeklyDueAt(recurrence.weekdays, recurrence.timeHHMM, now);
      }
      dueLabel = formatWeeklyRecurrenceLabel(recurrence.weekdays, recurrence.timeHHMM);
    }

    const pinned = kind === "note" && Boolean(req.pinned);
    const pinLabel = pinned ? sanitizePinLabel(req.pinLabel) : "";
    const ticket: TodoTicket = {
      id: this.generateId(),
      serial,
      ...(kind === "note" ? { kind: "note" as const } : {}),
      ...(pinned ? { pinned: true } : {}),
      ...(pinLabel.length > 0 ? { pinLabel } : {}),
      markdownText: req.markdownText,
      status: "pending",
      createdAt: now,
      updatedAt: now,
      dueAt,
      dueLabel,
      ...(recurrence ? { recurrence } : {}),
      dueNotified: false,
      completedAt: null,
      creaseSeed: null,
    };

    this.data.tickets.unshift(ticket);
    this.data.draft = createEmptyDraft(formatSerial(this.data.serialCounter + 1), now);

    this.ui.stagingQueue.push({
      ticketId: ticket.id,
      mode: "confirm-3s",
      remainingMs: DEFAULT_CONFIRM_STAGING_MS,
      lastTickAt: now,
      paused: false,
    });
    this.ui.mailboxVisible = true;

    this.schedulePersist();
    this.notify();

    return { ok: true, ticket: cloneTicket(ticket) };
  }

  public beginEditTicket(
    req: IpcInvokeMap["ticket:begin-edit"]["req"]
  ): IpcInvokeMap["ticket:begin-edit"]["res"] {
    const ticket = this.data.tickets.find((item) => item.id === req.ticketId);
    if (!ticket) {
      return { ok: false };
    }
    const now = this.now();
    if (!this.data.draft.editingTicketId) {
      this.stashedDraftBeforeEdit = { ...this.data.draft };
    }
    this.data.draft = {
      markdownText: ticket.markdownText,
      kind: isNoteTicket(ticket) ? "note" : "todo",
      dueOffsetMs: null,
      dueAt: ticket.dueAt,
      dueLabel: ticket.dueLabel,
      recurrence: ticket.recurrence ?? null,
      restoredFromTicketId: ticket.id,
      editingTicketId: ticket.id,
      reuseSerial: ticket.serial,
      previewSerial: ticket.serial,
      updatedAt: now,
    };
    this.notify();
    return { ok: true, ticket: cloneTicket(ticket) };
  }

  public updateTicketContent(
    req: IpcInvokeMap["ticket:update"]["req"]
  ): IpcInvokeMap["ticket:update"]["res"] {
    const cleaned = req.markdownText.trim();
    if (cleaned.length === 0) {
      return { ok: false, reason: "EMPTY_TEXT" };
    }
    const ticket = this.data.tickets.find((item) => item.id === req.ticketId);
    if (!ticket) {
      return { ok: false, reason: "NOT_FOUND" };
    }
    const now = this.now();
    const nextKind: TicketKind =
      req.kind !== undefined
        ? req.kind === "note"
          ? "note"
          : "todo"
        : isNoteTicket(ticket)
          ? "note"
          : "todo";
    if (nextKind === "note") {
      ticket.kind = "note";
    } else {
      delete ticket.kind;
    }

    const recurrence = nextKind === "note" ? null : sanitizeRecurrenceRule(req.recurrence);
    let dueAt =
      nextKind === "note"
        ? null
        : typeof req.dueAt === "number" && Number.isFinite(req.dueAt)
          ? req.dueAt
          : null;
    let dueLabel = nextKind === "note" ? "" : typeof req.dueLabel === "string" ? req.dueLabel.trim() : "";
    if (recurrence) {
      if (dueAt === null || dueAt <= now) {
        dueAt = computeNextWeeklyDueAt(recurrence.weekdays, recurrence.timeHHMM, now);
      }
      dueLabel = formatWeeklyRecurrenceLabel(recurrence.weekdays, recurrence.timeHHMM);
      ticket.recurrence = recurrence;
    } else {
      delete ticket.recurrence;
    }
    ticket.markdownText = cleaned;
    ticket.dueAt = dueAt;
    ticket.dueLabel = dueLabel;
    ticket.updatedAt = now;
    if (nextKind === "note") {
      ticket.status = "pending";
      ticket.completedAt = null;
      ticket.dueNotified = false;
    } else if (ticket.status !== "done") {
      if (ticket.dueAt === null || ticket.dueAt > now) {
        ticket.dueNotified = false;
        if (ticket.status === "due") {
          ticket.status = "pending";
        }
      }
    }
    this.restoreStashedDraftAfterEdit(now);
    this.schedulePersist();
    this.notify();
    return { ok: true, ticket: cloneTicket(ticket) };
  }

  private restoreStashedDraftAfterEdit(now: number): void {
    const nextPreview = formatSerial(this.data.serialCounter + 1);
    if (this.stashedDraftBeforeEdit) {
      this.data.draft = {
        ...this.stashedDraftBeforeEdit,
        editingTicketId: null,
        previewSerial: this.stashedDraftBeforeEdit.reuseSerial ?? nextPreview,
        updatedAt: now,
      };
      this.stashedDraftBeforeEdit = null;
    } else {
      this.data.draft = createEmptyDraft(nextPreview, now);
    }
  }

  public updateTicketStatus(
    req: IpcInvokeMap["ticket:update-status"]["req"]
  ): IpcInvokeMap["ticket:update-status"]["res"] {
    const ticket = this.data.tickets.find((item) => item.id === req.ticketId);
    if (!ticket) {
      return { ok: false };
    }

    if (!isOneOf<TodoStatus>(req.status, TODO_STATUSES)) {
      return { ok: false };
    }

    const now = this.now();
    const prevStatus = ticket.status;
    ticket.status = req.status;
    ticket.updatedAt = now;

    if (req.status === "done") {
      const rec = sanitizeRecurrenceRule(ticket.recurrence);
      if (rec) {
        // 按周循环待办：点「完成」时原地滚动到下一次匹配循环时间点，重置状态与 Markdown 勾选框
        const nextDueAt = computeNextWeeklyDueAt(
          rec.weekdays,
          rec.timeHHMM,
          Math.max(now, ticket.dueAt ?? 0)
        );
        ticket.status = "pending";
        ticket.completedAt = null;
        ticket.dueNotified = false;
        ticket.dueAt = nextDueAt;
        ticket.dueLabel = formatWeeklyRecurrenceLabel(rec.weekdays, rec.timeHHMM);
        ticket.markdownText = resetMarkdownCheckboxes(ticket.markdownText);
        this.ui.stagingQueue = this.ui.stagingQueue.filter(
          (entry) => entry.ticketId !== ticket.id
        );
      } else if (prevStatus !== "done") {
        ticket.completedAt = now;
        ticket.creaseSeed = req.creaseSeed ?? ticket.creaseSeed ?? this.generateCreaseSeed();
      }
    } else if (prevStatus === "done" && (req.status === "pending" || req.status === "doing")) {
      ticket.completedAt = null;
      if (ticket.dueAt !== null && ticket.dueAt > now) {
        ticket.dueNotified = false;
      }
    }

    this.schedulePersist();
    this.notify();

    return { ok: true, ticket: cloneTicket(ticket) };
  }

  public updateTicketMeta(
    req: IpcInvokeMap["ticket:update-meta"]["req"]
  ): IpcInvokeMap["ticket:update-meta"]["res"] {
    const ticket = this.data.tickets.find((item) => item.id === req.ticketId);
    if (!ticket) {
      return { ok: false };
    }

    let changed = false;
    if (req.kind !== undefined && isOneOf<TicketKind>(req.kind, TICKET_KINDS)) {
      const currentKind = isNoteTicket(ticket) ? "note" : "todo";
      if (req.kind !== currentKind) {
        if (req.kind === "note") {
          ticket.kind = "note";
          ticket.status = "pending";
          ticket.dueAt = null;
          ticket.dueLabel = "";
          ticket.dueNotified = false;
          ticket.completedAt = null;
          delete ticket.recurrence;
        } else {
          delete ticket.kind;
          ticket.status = "pending";
        }
        changed = true;
      }
    }

    if (typeof req.pinned === "boolean") {
      const currentPinned = Boolean(ticket.pinned);
      if (req.pinned !== currentPinned) {
        if (req.pinned) {
          ticket.pinned = true;
        } else {
          delete ticket.pinned;
        }
        changed = true;
      }
    }

    if (typeof req.pinLabel === "string") {
      const nextLabel = sanitizePinLabel(req.pinLabel);
      const currentLabel = ticket.pinLabel ?? "";
      if (nextLabel !== currentLabel) {
        if (nextLabel.length > 0) {
          ticket.pinLabel = nextLabel;
        } else {
          delete ticket.pinLabel;
        }
        changed = true;
      }
    }

    if (!changed) {
      return { ok: true, ticket: cloneTicket(ticket) };
    }

    ticket.updatedAt = this.now();
    this.schedulePersist();
    this.notify();
    return { ok: true, ticket: cloneTicket(ticket) };
  }

  public toggleTaskLine(
    req: IpcInvokeMap["ticket:toggle-task-line"]["req"]
  ): IpcInvokeMap["ticket:toggle-task-line"]["res"] {
    const ticket = this.data.tickets.find((item) => item.id === req.ticketId);
    if (!ticket) {
      return { ok: false };
    }

    const lines = ticket.markdownText.split("\n");
    if (
      !Number.isInteger(req.lineIndex) ||
      req.lineIndex < 0 ||
      req.lineIndex >= lines.length
    ) {
      return { ok: false };
    }

    let inCode = false;
    for (let i = 0; i <= req.lineIndex; i += 1) {
      const currentLine = lines[i] ?? "";
      if (currentLine.trim().startsWith("```")) {
        inCode = !inCode;
        if (i === req.lineIndex) {
          return { ok: false };
        }
        continue;
      }
      if (i === req.lineIndex && inCode) {
        return { ok: false };
      }
    }

    const target = lines[req.lineIndex];
    if (target === undefined) {
      return { ok: false };
    }

    let changed = false;
    const replaced = target.replace(
      /^(\s*[-*]\s+\[)([ xX])(\](?:\s|$))/,
      (_m, prefix: string, mark: string, suffix: string) => {
        changed = true;
        return `${prefix}${mark.toLowerCase() === "x" ? " " : "x"}${suffix}`;
      }
    );

    if (!changed) {
      return { ok: false };
    }

    lines[req.lineIndex] = replaced;
    ticket.markdownText = lines.join("\n");
    ticket.updatedAt = this.now();

    this.schedulePersist();
    this.notify();

    return { ok: true, ticket: cloneTicket(ticket) };
  }

  public undoStaging(
    req: IpcInvokeMap["ticket:undo-staging"]["req"]
  ): IpcInvokeMap["ticket:undo-staging"]["res"] {
    const idx = this.data.tickets.findIndex((item) => item.id === req.ticketId);
    if (idx === -1) {
      return { ok: false };
    }

    const removed = this.data.tickets[idx];
    if (!removed) {
      return { ok: false };
    }

    this.data.tickets.splice(idx, 1);
    this.ui.stagingQueue = this.ui.stagingQueue.filter((entry) => entry.ticketId !== req.ticketId);

    const now = this.now();
    const dueOffsetMs =
      removed.dueAt !== null ? Math.max(0, removed.dueAt - removed.createdAt) : null;

    this.data.draft = {
      markdownText: removed.markdownText,
      kind: isNoteTicket(removed) ? "note" : "todo",
      dueOffsetMs,
      dueAt: removed.dueAt,
      dueLabel: removed.dueLabel,
      recurrence: removed.recurrence ?? null,
      restoredFromTicketId: removed.id,
      reuseSerial: removed.serial,
      previewSerial: removed.serial,
      updatedAt: now,
    };

    this.schedulePersist();
    this.notify();

    return { ok: true, restoredDraft: cloneDraft(this.data.draft) };
  }

  public deleteTicket(
    req: IpcInvokeMap["ticket:delete"]["req"]
  ): IpcInvokeMap["ticket:delete"]["res"] {
    const idx = this.data.tickets.findIndex((item) => item.id === req.ticketId);
    if (idx === -1) {
      return { ok: false };
    }

    this.data.tickets.splice(idx, 1);
    this.ui.stagingQueue = this.ui.stagingQueue.filter((entry) => entry.ticketId !== req.ticketId);

    this.schedulePersist();
    this.notify();

    return { ok: true };
  }

  /**
   * 原子批量标记到期票据：
   * - 按传入顺序去重，仅跃迁未完成（status !== "done"）且尚未提醒（!dueNotified）的票据；
   * - 同步置 status="due"、dueNotified=true、updatedAt=now，并按 (ticketId, mode="due-reminder") 去重入队 stagingQueue；
   * - 本批至少更新 1 张时执行单次 schedulePersist() + 单次 notify()。
   */
  public markTicketsDue(ticketIds: readonly string[]): TodoTicket[] {
    if (ticketIds.length === 0) {
      return [];
    }

    const now = this.now();
    const seen = new Set<string>();
    const updated: TodoTicket[] = [];

    for (const rawId of ticketIds) {
      if (typeof rawId !== "string" || rawId.length === 0 || seen.has(rawId)) {
        continue;
      }
      seen.add(rawId);

      const ticket = this.data.tickets.find((item) => item.id === rawId);
      if (!ticket || isNoteTicket(ticket) || ticket.status === "done" || ticket.dueNotified) {
        continue;
      }

      ticket.status = "due";
      ticket.dueNotified = true;
      ticket.updatedAt = now;

      const alreadyQueued = this.ui.stagingQueue.some(
        (entry) => entry.ticketId === ticket.id && entry.mode === "due-reminder"
      );
      if (!alreadyQueued) {
        this.ui.stagingQueue.push({
          ticketId: ticket.id,
          mode: "due-reminder",
          remainingMs: 0,
          lastTickAt: now,
          paused: false,
        });
      }

      updated.push(cloneTicket(ticket));
    }

    if (updated.length > 0) {
      this.ui.mailboxVisible = true;
      this.schedulePersist();
      this.notify();
    }

    return updated;
  }

  /**
   * 创建定时提醒演示票据（不进入 confirm-3s 队列，交由 DueScheduler 按时或立即触发 due-reminder）。
   */
  public createDemoDueTicket(delayMs: number): TodoTicket {
    const safeDelayMs = Number.isFinite(delayMs)
      ? Math.max(0, Math.min(Math.floor(delayMs), 60_000))
      : 2000;
    const now = this.now();
    this.ensureDailySerialCurrent(now);

    this.data.serialCounter += 1;
    const serial = formatSerial(this.data.serialCounter);

    const ticket: TodoTicket = {
      id: this.generateId(),
      serial,
      markdownText: [
        "# 定时到期提醒演示",
        "- [ ] 查看圆形邮箱跳出与响铃提醒",
        "- [ ] 点击完成或收起提醒小票",
      ].join("\n"),
      status: "pending",
      createdAt: now,
      updatedAt: now,
      dueAt: now + safeDelayMs,
      dueLabel:
        safeDelayMs <= 0
          ? "立即提醒（演示）"
          : `${Math.max(1, Math.round(safeDelayMs / 1000))}秒后（演示）`,
      dueNotified: false,
      completedAt: null,
      creaseSeed: null,
    };

    this.data.tickets.unshift(ticket);
    if (this.data.draft.reuseSerial === null) {
      this.data.draft.previewSerial = formatSerial(this.data.serialCounter + 1);
    }

    this.schedulePersist();
    this.notify();

    return cloneTicket(ticket);
  }

  public saveDraft(patch: Partial<DraftState>): IpcInvokeMap["draft:save"]["res"] {
    const now = this.now();
    const next: DraftState = {
      ...this.data.draft,
      ...patch,
      updatedAt: now,
    };

    if (typeof next.reuseSerial === "string" && next.reuseSerial.trim().length > 0) {
      next.reuseSerial = next.reuseSerial.trim();
    } else {
      next.reuseSerial = null;
    }

    next.previewSerial = next.reuseSerial ?? formatSerial(this.data.serialCounter + 1);
    this.data.draft = next;

    if (!next.editingTicketId) {
      this.scheduleDraftPersist();
    }
    this.notify();

    return { ok: true };
  }

  public closeSession(
    preserveDraft: boolean,
    finalDraft?: IpcSendMap["session:close"]["finalDraft"]
  ): void {
    const now = this.now();
    this.ui.sessionOpen = false;

    if (this.data.draft.editingTicketId) {
      this.restoreStashedDraftAfterEdit(now);
    } else if (preserveDraft) {
      if (finalDraft) {
        const reuseSerial = this.data.draft.reuseSerial;
        this.data.draft = {
          ...this.data.draft,
          markdownText: finalDraft.markdownText,
          kind:
            finalDraft.kind !== undefined
              ? finalDraft.kind === "note"
                ? "note"
                : "todo"
              : this.data.draft.kind ?? "todo",
          ...(finalDraft.pinned ? { pinned: true } : {}),
          ...(finalDraft.pinLabel && sanitizePinLabel(finalDraft.pinLabel).length > 0
            ? { pinLabel: sanitizePinLabel(finalDraft.pinLabel) }
            : {}),
          dueOffsetMs: finalDraft.dueOffsetMs,
          dueAt: finalDraft.dueAt,
          dueLabel: finalDraft.dueLabel,
          recurrence:
            finalDraft.recurrence !== undefined
              ? sanitizeRecurrenceRule(finalDraft.recurrence)
              : this.data.draft.recurrence ?? null,
          previewSerial: reuseSerial ?? formatSerial(this.data.serialCounter + 1),
          updatedAt: now,
        };
      }
    } else {
      this.data.draft = createEmptyDraft(formatSerial(this.data.serialCounter + 1), now);
    }

    this.schedulePersist();
    this.notify();
  }

  public updateSettings(patch: SettingsUpdatePatch): AppSettings {
    const currentObsidian = this.data.settings.obsidianSync ?? createDefaultObsidianSync();
    let nextObsidianRaw: ObsidianSyncConfig = currentObsidian;
    if (patch.obsidianSync) {
      const { vaultDir: rawVaultDir, ...restObsidian } = patch.obsidianSync as Partial<ObsidianSyncConfig>;
      nextObsidianRaw = {
        ...currentObsidian,
        ...restObsidian,
        // 安全红线：settings:update 仅允许清空为 ""，严禁接受渲染进程传入的任意磁盘路径
        vaultDir: rawVaultDir === "" ? "" : currentObsidian.vaultDir,
      };
    }

    const currentQuickLaunch = this.data.settings.quickLaunch ?? createDefaultQuickLaunch();
    const nextQuickLaunchRaw: QuickLaunchConfig = patch.quickLaunch
      ? {
          // 安全红线：settings:update 仅允许更新 maxVisible，严禁渲染进程直接写入应用路径列表
          maxVisible:
            typeof patch.quickLaunch.maxVisible === "number"
              ? patch.quickLaunch.maxVisible
              : currentQuickLaunch.maxVisible,
          items: currentQuickLaunch.items,
        }
      : currentQuickLaunch;

    const mergedRaw: Record<string, unknown> = {
      ...this.data.settings,
      ...patch,
      receiptFormat: patch.receiptFormat
        ? {
            ...this.data.settings.receiptFormat,
            ...patch.receiptFormat,
          }
        : this.data.settings.receiptFormat,
      mailboxDock: this.data.settings.mailboxDock,
      obsidianSync: nextObsidianRaw,
      quickLaunch: nextQuickLaunchRaw,
    };

    this.data.settings = sanitizeSettings(mergedRaw, this.data.settings);
    this.schedulePersist();
    this.notify();

    return cloneSettings(this.data.settings);
  }

  /**
   * 仅供主进程原生目录选择器（dialog.showOpenDialog）调用，安全写入 Obsidian Vault 目录。
   */
  public setObsidianVaultDir(
    vaultDir: string,
    options?: { autoEnable?: boolean }
  ): AppStateSnapshot {
    const currentObsidian = this.data.settings.obsidianSync ?? createDefaultObsidianSync();
    const cleanedDir = vaultDir.replace(/[\r\n]/g, "").trim();
    const nextObsidian = sanitizeObsidianSync(
      {
        ...currentObsidian,
        vaultDir: cleanedDir,
        enabled:
          options?.autoEnable && cleanedDir.length > 0 ? true : currentObsidian.enabled,
      },
      currentObsidian
    );

    this.data.settings = {
      ...this.data.settings,
      obsidianSync: nextObsidian,
    };
    this.schedulePersist();
    this.notify();

    return this.getSnapshot();
  }

  /**
   * 仅供主进程原生文件选择器调用：新增快捷启动软件项。
   */
  public addQuickLaunchApp(input: Omit<QuickLaunchApp, "id">): QuickLaunchApp | null {
    const current = this.data.settings.quickLaunch ?? createDefaultQuickLaunch();
    if (current.items.length >= MAX_QUICK_LAUNCH_APPS) {
      return null;
    }
    const clean = sanitizeQuickLaunchApp({
      ...input,
      id: this.generateId(),
    });
    if (!clean) {
      return null;
    }
    const nextQuickLaunch = sanitizeQuickLaunch(
      {
        maxVisible: current.maxVisible,
        items: [...current.items, clean],
      },
      current
    );
    this.data.settings = {
      ...this.data.settings,
      quickLaunch: nextQuickLaunch,
    };
    this.schedulePersist();
    this.notify();
    return { ...clean };
  }

  /**
   * 仅供主进程原生文件选择器调用：按 id 替换已有快捷启动软件项。
   */
  public replaceQuickLaunchApp(
    id: string,
    input: Omit<QuickLaunchApp, "id">
  ): QuickLaunchApp | null {
    const current = this.data.settings.quickLaunch ?? createDefaultQuickLaunch();
    const index = current.items.findIndex((item) => item.id === id);
    if (index < 0) {
      return null;
    }
    const clean = sanitizeQuickLaunchApp({
      ...input,
      id,
    });
    if (!clean) {
      return null;
    }
    const nextItems = current.items.slice();
    nextItems[index] = clean;
    const nextQuickLaunch = sanitizeQuickLaunch(
      {
        maxVisible: current.maxVisible,
        items: nextItems,
      },
      current
    );
    this.data.settings = {
      ...this.data.settings,
      quickLaunch: nextQuickLaunch,
    };
    this.schedulePersist();
    this.notify();
    return { ...clean };
  }

  /**
   * 删除指定 id 的快捷启动软件项。
   */
  public removeQuickLaunchApp(id: string): boolean {
    const current = this.data.settings.quickLaunch ?? createDefaultQuickLaunch();
    const nextItems = current.items.filter((item) => item.id !== id);
    if (nextItems.length === current.items.length) {
      return false;
    }
    this.data.settings = {
      ...this.data.settings,
      quickLaunch: {
        maxVisible: current.maxVisible,
        items: nextItems,
      },
    };
    this.schedulePersist();
    this.notify();
    return true;
  }

  public saveMailboxDock(anchor: MailboxDockAnchor): IpcInvokeMap["mailbox:save-dock"]["res"] {
    this.data.settings = {
      ...this.data.settings,
      mailboxDock: sanitizeMailboxDock(anchor, this.data.settings.mailboxDock),
    };
    this.schedulePersist();
    this.notify();

    return { ok: true };
  }

  public setSessionOpen(open: boolean): void {
    if (this.ui.sessionOpen === open) {
      return;
    }
    this.ui.sessionOpen = open;
    this.notify();
  }

  public setMailboxVisible(visible: boolean): void {
    if (this.ui.mailboxVisible === visible) {
      return;
    }
    this.ui.mailboxVisible = visible;
    this.notify();
  }

  public setMailboxPinned(pinned: boolean): void {
    this.ui.mailboxPinned = pinned;
    if (pinned) {
      this.ui.mailboxVisible = true;
    }
    this.notify();
  }

  public setActiveRollTab(tab: RollTabId): void {
    if (!isOneOf<RollTabId>(tab, ROLL_TAB_IDS)) {
      return;
    }
    if (this.ui.activeRollTab === tab) {
      return;
    }
    this.ui.activeRollTab = tab;
    this.notify();
  }

  public setStagingPaused(ticketId: string, paused: boolean): void {
    const entry = this.ui.stagingQueue.find((item) => item.ticketId === ticketId);
    if (!entry) {
      return;
    }
    const now = this.now();
    if (paused && !entry.paused && entry.mode === "confirm-3s") {
      entry.remainingMs = Math.max(0, entry.remainingMs - Math.max(0, now - entry.lastTickAt));
    }
    entry.paused = paused;
    entry.lastTickAt = now;
    this.notify();
  }

  public isRollOpen(): boolean {
    return this.rollOpen;
  }

  public setRollOpen(open: boolean): void {
    this.rollOpen = Boolean(open);
  }

  public isSettingsOpen(): boolean {
    return this.settingsOpen;
  }

  public setSettingsOpen(open: boolean): void {
    this.settingsOpen = Boolean(open);
  }

  public dismissStaging(
    ticketId: string,
    _reason?: IpcSendMap["staging:dismiss"]["reason"]
  ): boolean {
    const prevLen = this.ui.stagingQueue.length;
    this.ui.stagingQueue = this.ui.stagingQueue.filter((item) => item.ticketId !== ticketId);
    const removed = this.ui.stagingQueue.length !== prevLen;
    if (removed) {
      this.notify();
    }
    return removed;
  }

  public enqueueStaging(entry: StagingEntry): void {
    const exists = this.ui.stagingQueue.some(
      (item) => item.ticketId === entry.ticketId && item.mode === entry.mode
    );
    if (!exists) {
      this.ui.stagingQueue.push(cloneStagingEntry(entry));
      this.ui.mailboxVisible = true;
      this.notify();
    }
  }

  /**
   * 等待挂起的草稿防抖与单飞异步写队列彻底落盘完成。
   */
  public async flush(): Promise<void> {
    if (this.draftDebounceTimer !== null || this.draftDirty) {
      this.clearDraftDebounce();
      this.schedulePersist();
    }
    while (this.writingPromise !== null) {
      await this.writingPromise;
    }
  }

  /**
   * 仅用于进程退出钩子（app.on("before-quit")）的同步原子落盘，带 copyFileSync 兜底。
   */
  public flushSync(): void {
    this.clearDraftDebounce();
    this.dirtyPending = false;

    const json = this.serializeData();
    const tmpPath = this.nextTmpPath();
    this.fsOps.mkdirSync(path.dirname(this.stateFile), { recursive: true });

    const fd = this.fsOps.openSync(tmpPath, "w");
    let writeSucceeded = false;
    try {
      this.fsOps.writeFileSync(fd, json, "utf8");
      this.fsOps.fsyncSync(fd);
      writeSucceeded = true;
    } finally {
      this.fsOps.closeSync(fd);
      if (!writeSucceeded) {
        this.safeUnlinkSync(tmpPath);
      }
    }

    try {
      this.fsOps.renameSync(tmpPath, this.stateFile);
    } catch {
      this.fsOps.copyFileSync(tmpPath, this.stateFile);
      this.safeUnlinkSync(tmpPath);
    }
  }

  private loadOrRecoverSync(): PersistedStoreSchemaV1 {
    const now = this.now();
    if (!this.fsOps.existsSync(this.stateFile)) {
      return createDefaultStoreData(now);
    }

    try {
      const text = this.fsOps.readFileSync(this.stateFile, "utf8");
      const parsed: unknown = JSON.parse(text);
      if (!this.isValidTopLevel(parsed)) {
        throw new Error("Invalid top-level store structure");
      }

      const migrated = runSchemaMigrations(parsed, this.migrations, this.targetSchemaVersion);
      return this.sanitizeStoreData(migrated, now);
    } catch {
      this.isolateCorruptFileSync(now);
      return createDefaultStoreData(now);
    }
  }

  private isValidTopLevel(parsed: unknown): parsed is Record<string, unknown> {
    if (!isPlainObject(parsed)) {
      return false;
    }
    if (!Array.isArray(parsed.tickets)) {
      return false;
    }
    if (
      parsed.schemaVersion !== undefined &&
      (typeof parsed.schemaVersion !== "number" || !Number.isFinite(parsed.schemaVersion))
    ) {
      return false;
    }
    if (parsed.settings !== undefined && !isPlainObject(parsed.settings)) {
      return false;
    }
    return true;
  }

  private isolateCorruptFileSync(ts: number): void {
    const backupPath = `${this.stateFile}.corrupt.${ts}.bak`;
    try {
      this.fsOps.renameSync(this.stateFile, backupPath);
      this.lastCorruptBackupPath = backupPath;
    } catch {
      try {
        this.fsOps.copyFileSync(this.stateFile, backupPath);
        this.safeUnlinkSync(this.stateFile);
        this.lastCorruptBackupPath = backupPath;
      } catch {
        // 尽力隔离，严禁崩溃主进程
      }
    }
  }

  private sanitizeStoreData(
    raw: Record<string, unknown>,
    now: number
  ): PersistedStoreSchemaV1 {
    const rawTickets = Array.isArray(raw.tickets) ? raw.tickets : [];
    const tickets: TodoTicket[] = [];
    let maxSerialNum = 0;

    const todayKey = formatLocalDateKey(now);
    let todayMaxSerial = 0;
    let todayTicketCount = 0;
    let todayHasLowSerial = false;
    let hasTodayTicket = false;
    for (let i = 0; i < rawTickets.length; i += 1) {
      const sanitized = sanitizeTicket(rawTickets[i], i + 1, now);
      if (sanitized) {
        tickets.push(sanitized);
        const parsedNum = parseSerialNumber(sanitized.serial);
        if (parsedNum > maxSerialNum) {
          maxSerialNum = parsedNum;
        }
        if (formatLocalDateKey(sanitized.createdAt) === todayKey) {
          hasTodayTicket = true;
          todayTicketCount += 1;
          if (parsedNum >= 1 && parsedNum <= 10) {
            todayHasLowSerial = true;
          }
          if (parsedNum > todayMaxSerial) {
            todayMaxSerial = parsedNum;
          }
        }
      }
    }

    const rawCounter =
      typeof raw.serialCounter === "number" && Number.isFinite(raw.serialCounter)
        ? Math.max(0, Math.floor(raw.serialCounter))
        : 0;
    const rawSerialDate =
      typeof raw.serialDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.serialDate)
        ? raw.serialDate
        : null;
    let serialCounter: number;
    if (rawSerialDate !== null) {
      if (rawSerialDate === todayKey) {
        // 若当日仅残留旧版累计大号（例如升级前创建的 NO.053，当日无 001~010），自动归零为今日从 NO.001 起算
        const isLegacyCumulativeLeak =
          !todayHasLowSerial && todayTicketCount <= 5 && rawCounter > todayTicketCount + 10;
        serialCounter = isLegacyCumulativeLeak ? 0 : Math.max(rawCounter, todayMaxSerial);
      } else {
        serialCounter = todayMaxSerial;
      }
    } else {
      // 兼容旧版未记录 serialDate 的数据：当日无票或仅为旧累计大号时归零；演示种子(<=10)保持原编号
      const isLegacyCumulativeLeak =
        !todayHasLowSerial && todayTicketCount <= 5 && rawCounter > todayTicketCount + 10;
      serialCounter =
        isLegacyCumulativeLeak
          ? 0
          : tickets.length === 0 || hasTodayTicket
            ? Math.max(rawCounter, maxSerialNum)
            : 0;
    }
    const settings = sanitizeSettings(raw.settings);
    const draft = sanitizeDraft(raw.draft, serialCounter, now);

    return {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      serialCounter,
      serialDate: todayKey,
      tickets,
      settings,
      draft,
    };
  }

  private clearDraftDebounce(): void {
    if (this.draftDebounceTimer !== null) {
      clearTimeout(this.draftDebounceTimer);
      this.draftDebounceTimer = null;
    }
    this.draftDirty = false;
  }

  private scheduleDraftPersist(): void {
    this.clearDraftDebounce();
    this.draftDirty = true;
    this.draftDebounceTimer = setTimeout(() => {
      this.draftDebounceTimer = null;
      this.draftDirty = false;
      this.schedulePersist();
    }, this.draftDebounceMs);
  }

  private schedulePersist(): void {
    this.clearDraftDebounce();
    if (this.writingPromise !== null) {
      this.dirtyPending = true;
      return;
    }
    const run = this.runWriteLoop();
    this.writingPromise = run;
    run.catch((err: unknown) => {
      if (this.onPersistError) {
        this.onPersistError(err);
      } else {
        console.error("[ReceiptStore] Async persist failed:", err);
      }
    });
  }

  private async runWriteLoop(): Promise<void> {
    try {
      do {
        this.dirtyPending = false;
        const json = this.serializeData();
        await this.atomicWrite(json);
      } while (this.dirtyPending);
    } finally {
      this.writingPromise = null;
    }
  }

  private async atomicWrite(json: string): Promise<void> {
    const tmpPath = this.nextTmpPath();
    await this.fsOps.mkdir(path.dirname(this.stateFile), { recursive: true });

    const fh = await this.fsOps.open(tmpPath, "w");
    let writeSucceeded = false;
    try {
      await fh.writeFile(json, "utf8");
      await fh.sync();
      writeSucceeded = true;
    } finally {
      // Windows NTFS 铁律：必须在 rename 之前显式关闭文件句柄！
      await fh.close();
      if (!writeSucceeded) {
        await this.safeUnlink(tmpPath);
      }
    }

    try {
      await this.fsOps.rename(tmpPath, this.stateFile);
      return;
    } catch (err) {
      if (!isRetryableRenameError(err)) {
        await this.safeUnlink(tmpPath);
        throw err;
      }
    }

    for (let i = 0; i < this.retryDelaysMs.length; i += 1) {
      const delay = this.retryDelaysMs[i];
      if (delay !== undefined) {
        await this.sleep(delay);
      }
      try {
        await this.fsOps.rename(tmpPath, this.stateFile);
        return;
      } catch (err) {
        if (!isRetryableRenameError(err)) {
          await this.safeUnlink(tmpPath);
          throw err;
        }
      }
    }

    // 4 次指数退避均被锁后降级 copyFile + unlink 终极兜底
    await this.fsOps.copyFile(tmpPath, this.stateFile);
    await this.safeUnlink(tmpPath);
  }

  private nextTmpPath(): string {
    this.tmpSeq += 1;
    return `${this.stateFile}.tmp.${process.pid}.${this.tmpSeq}`;
  }

  private serializeData(): string {
    return `${JSON.stringify(this.data, null, 2)}\n`;
  }

  private async safeUnlink(filePath: string): Promise<void> {
    try {
      await this.fsOps.unlink(filePath);
    } catch {
      // ignore cleanup failure
    }
  }

  private safeUnlinkSync(filePath: string): void {
    try {
      this.fsOps.unlinkSync(filePath);
    } catch {
      // ignore cleanup failure
    }
  }

  private notify(): void {
    if (this.listeners.size === 0) {
      return;
    }
    const snapshot = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }
}

export { ReceiptStore as AppStore };

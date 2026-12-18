// src/main/hotkey-bridge.ts
import { spawn as nodeSpawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import readline, { type Interface as ReadlineInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import {
  app,
  globalShortcut as electronGlobalShortcut,
  systemPreferences,
} from "electron";
import {
  DEFAULT_CAPTURE_HOTKEY,
  DEFAULT_MAILBOX_HOTKEY,
  DEFAULT_NOTE_HOTKEY,
  DISABLED_HOTKEY,
  extractDoubleTapKey,
  isDoubleTapHotkey,
  isValidCustomHotkey,
  type MailboxHotkeyMod,
} from "../shared/domain";
import type {
  HotkeyDegradeReason,
  HotkeyStatusKind,
  HotkeyStatusSnapshot,
} from "../shared/ipc-types";
import {
  ModifierDoubleTapDetector,
  type DoubleTapFsmOptions,
  type DoubleTapKey,
  type RawKeySignal,
} from "./hotkey-fsm";

export type { HotkeyDegradeReason, HotkeyStatusKind, HotkeyStatusSnapshot };

export const NON_RETRYABLE_SPAWN_CODES = new Set<string>([
  "ENOENT",
  "EACCES",
  "EPERM",
]);

export const DEFAULT_FALLBACK_SHORTCUTS = {
  toggleInput: "CommandOrControl+Shift+Space",
  toggleMailbox: "CommandOrControl+Shift+M",
} as const;

export const DEFAULT_RESTART_DELAY_MS = 1000;
export const DEFAULT_MAX_CONSECUTIVE_RESTARTS = 5;

export type HookEvent =
  | { ev: "kd"; code: string; ts: number; repeat?: boolean }
  | { ev: "ku"; code: string; ts: number }
  | { ev: "ptr"; ts: number }
  | { ev: "ready"; platform: string; ts: number }
  | { ev: "permission_denied"; platform: string; ts: number };

export type HotkeyBridgeStatus = HotkeyStatusKind;

export interface ResolveHookHelperOptions {
  platform?: NodeJS.Platform;
  isPackaged?: boolean;
  appPath?: string;
  resourcesPath?: string;
  exists?: (filePath: string) => boolean;
}

export interface GlobalShortcutLike {
  register(accelerator: string, callback: () => void): boolean;
  unregister(accelerator: string): void;
}

export interface HookChildProcessLike {
  readonly stdout: Readable | null;
  readonly stderr?: Readable | null;
  readonly stdin?: Writable | null;
  kill(signal?: NodeJS.Signals | number): boolean;
  on(
    event: "exit",
    listener: (code: number | null, signal: NodeJS.Signals | null) => void
  ): unknown;
  on(event: "error", listener: (err: Error) => void): unknown;
}

export type SpawnHookFn = (
  command: string,
  args: readonly string[],
  options: { stdio: ["pipe", "pipe", "pipe"]; windowsHide: boolean }
) => HookChildProcessLike;

export interface HotkeyBridgeOptions {
  platform?: NodeJS.Platform;
  spawn?: SpawnHookFn;
  isAccessibilityTrusted?: () => boolean;
  globalShortcut?: GlobalShortcutLike;
  resolveHelperPath?: () => string | null;
  restartDelayMs?: number;
  maxConsecutiveRestarts?: number;
  mailboxHotkey?: MailboxHotkeyMod;
  captureHotkey?: string;
  noteHotkey?: string;
  mailboxCustomHotkey?: string;
  enableMailboxHotkey?: boolean;
  fsmOptions?: Pick<DoubleTapFsmOptions, "maxGapMs" | "maxHoldMs">;
  onToggleInput: () => void;
  onToggleNote?: () => void;
  onToggleMailbox: () => void;
  onAccessibilityRequired?: () => void;
  onStatusChange?: (
    status: HotkeyBridgeStatus,
    snapshot: HotkeyStatusSnapshot
  ) => void;
}

/**
 * 安全解析 drt-hook 子进程输出的单行 NDJSON 事件。
 * 任何非 JSON、缺字段或类型不合法的行均返回 null，防止异常崩溃。
 */
export function parseHookLine(line: string): HookEvent | null {
  const trimmed = line.trim();
  if (trimmed.length === 0) {
    return null;
  }

  let raw: unknown;
  try {
    raw = JSON.parse(trimmed);
  } catch {
    return null;
  }

  if (typeof raw !== "object" || raw === null) {
    return null;
  }

  const record = raw as Record<string, unknown>;
  const ev = record["ev"];
  const ts = record["ts"];

  if (typeof ev !== "string" || typeof ts !== "number" || !Number.isFinite(ts)) {
    return null;
  }

  if (ev === "kd") {
    const code = record["code"];
    const repeat = record["repeat"];
    if (typeof code !== "string" || code.length === 0) {
      return null;
    }
    if (repeat !== undefined && typeof repeat !== "boolean") {
      return null;
    }
    if (typeof repeat === "boolean") {
      return { ev: "kd", code, ts, repeat };
    }
    return { ev: "kd", code, ts };
  }

  if (ev === "ku") {
    const code = record["code"];
    if (typeof code !== "string" || code.length === 0) {
      return null;
    }
    return { ev: "ku", code, ts };
  }

  if (ev === "ptr") {
    return { ev: "ptr", ts };
  }

  if (ev === "ready" || ev === "permission_denied") {
    const platform = record["platform"];
    if (typeof platform !== "string" || platform.length === 0) {
      return null;
    }
    return { ev, platform, ts };
  }

  return null;
}

/**
 * 统一解析原生 drt-hook 二进制路径（对齐 TDD §7.3）：
 * - 生产态 (isPackaged): <resourcesPath>/drt-hook(.exe)
 * - 开发态: <appPath>/build/<win|mac>/drt-hook(.exe)
 */
export function resolveHookHelperPath(
  options: ResolveHookHelperOptions = {}
): string | null {
  const platform = options.platform ?? process.platform;
  const bin =
    platform === "win32"
      ? "drt-hook.exe"
      : platform === "darwin"
        ? "drt-hook"
        : null;

  if (!bin) {
    return null;
  }

  const isPackaged =
    options.isPackaged ??
    (typeof app !== "undefined" && typeof app.isPackaged === "boolean"
      ? app.isPackaged
      : false);

  const checkExists = options.exists ?? existsSync;

  let fullPath: string;
  if (isPackaged) {
    const resourcesPath = options.resourcesPath ?? process.resourcesPath ?? "";
    if (!resourcesPath) {
      return null;
    }
    fullPath = path.join(resourcesPath, bin);
  } else {
    const appPath =
      options.appPath ??
      (typeof app !== "undefined" && typeof app.getAppPath === "function"
        ? app.getAppPath()
        : process.cwd());
    const subDir = platform === "win32" ? "win" : "mac";
    fullPath = path.join(appPath, "build", subDir, bin);
  }

  return checkExists(fullPath) ? fullPath : null;
}

function defaultSpawnHook(
  command: string,
  args: readonly string[],
  options: { stdio: ["pipe", "pipe", "pipe"]; windowsHide: boolean }
): HookChildProcessLike {
  return nodeSpawn(command, [...args], {
    stdio: options.stdio,
    windowsHide: options.windowsHide,
  });
}

function defaultIsAccessibilityTrusted(): boolean {
  if (
    typeof systemPreferences !== "undefined" &&
    typeof systemPreferences.isTrustedAccessibilityClient === "function"
  ) {
    return systemPreferences.isTrustedAccessibilityClient(false);
  }
  return false;
}

function defaultGlobalShortcut(): GlobalShortcutLike | null {
  if (
    typeof electronGlobalShortcut !== "undefined" &&
    typeof electronGlobalShortcut.register === "function" &&
    typeof electronGlobalShortcut.unregister === "function"
  ) {
    return electronGlobalShortcut;
  }
  return null;
}

export class HotkeyBridge {
  private readonly platform: NodeJS.Platform;
  private readonly spawnFn: SpawnHookFn;
  private readonly checkAccessibility: () => boolean;
  private readonly shortcutApi: GlobalShortcutLike | null;
  private readonly resolveHelper: () => string | null;
  private readonly restartDelayMs: number;
  private readonly maxConsecutiveRestarts: number;
  private readonly enableMailboxHotkey: boolean;
  private readonly onToggleInput: () => void;
  private readonly onToggleNote: (() => void) | undefined;
  private readonly onToggleMailbox: () => void;
  private readonly onAccessibilityRequired: (() => void) | undefined;
  private readonly onStatusChange:
    | ((status: HotkeyBridgeStatus, snapshot: HotkeyStatusSnapshot) => void)
    | undefined;

  private readonly fsm: ModifierDoubleTapDetector<DoubleTapKey>;
  private readonly registeredShortcuts: string[] = [];
  private readonly registeredCustomShortcuts: string[] = [];

  private mailboxHotkey: MailboxHotkeyMod;
  private captureHotkey: string;
  private noteHotkey: string;
  private mailboxCustomHotkey: string;
  private status: HotkeyBridgeStatus = "stopped";
  private degradeReason: HotkeyDegradeReason = "none";
  private started = false;
  private permissionDenied = false;
  private consecutiveRestarts = 0;
  private child: HookChildProcessLike | null = null;
  private rl: ReadlineInterface | null = null;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: HotkeyBridgeOptions) {
    this.platform = options.platform ?? process.platform;
    this.spawnFn = options.spawn ?? defaultSpawnHook;
    this.checkAccessibility =
      options.isAccessibilityTrusted ?? defaultIsAccessibilityTrusted;
    this.shortcutApi = options.globalShortcut ?? defaultGlobalShortcut();
    this.resolveHelper =
      options.resolveHelperPath ??
      (() => resolveHookHelperPath({ platform: this.platform }));
    this.restartDelayMs = options.restartDelayMs ?? DEFAULT_RESTART_DELAY_MS;
    this.maxConsecutiveRestarts =
      options.maxConsecutiveRestarts ?? DEFAULT_MAX_CONSECUTIVE_RESTARTS;
    this.enableMailboxHotkey = options.enableMailboxHotkey ?? true;
    this.mailboxHotkey = options.mailboxHotkey ?? "Alt";
    this.captureHotkey =
      options.captureHotkey && isValidCustomHotkey(options.captureHotkey, false)
        ? options.captureHotkey
        : DEFAULT_CAPTURE_HOTKEY;
    this.noteHotkey =
      options.noteHotkey && isValidCustomHotkey(options.noteHotkey, true)
        ? options.noteHotkey
        : DEFAULT_NOTE_HOTKEY;
    this.mailboxCustomHotkey =
      options.mailboxCustomHotkey && isValidCustomHotkey(options.mailboxCustomHotkey, true)
        ? options.mailboxCustomHotkey
        : "";
    this.onToggleInput = options.onToggleInput;
    this.onToggleNote = options.onToggleNote;
    this.onToggleMailbox = options.onToggleMailbox;
    this.onAccessibilityRequired = options.onAccessibilityRequired;
    this.onStatusChange = options.onStatusChange;

    const fsmOpts: DoubleTapFsmOptions<DoubleTapKey> = {
      // 真实全局热键默认采用略宽裕的时间窗（580ms 两次抬起间隔 / 320ms 单次按住），
      // 避免自然节奏双击被第二下按住时长挤超 450ms 导致需要多按几次；仍严格抑制长按与组合键。
      maxGapMs: options.fsmOptions?.maxGapMs ?? 580,
      maxHoldMs: options.fsmOptions?.maxHoldMs ?? 320,
      onTrigger: (mod) => this.handleDoubleTap(mod),
    };
    this.fsm = new ModifierDoubleTapDetector<DoubleTapKey>(fsmOpts);
    this.syncAllowedDoubleTapKeys();
  }

  public getStatus(): HotkeyBridgeStatus {
    return this.status;
  }

  public getDegradeReason(): HotkeyDegradeReason {
    return this.degradeReason;
  }

  public getStatusSnapshot(): HotkeyStatusSnapshot {
    return {
      status: this.status,
      degradeReason: this.degradeReason,
      platform: this.platform,
      fallbackShortcuts: {
        toggleInput: DEFAULT_FALLBACK_SHORTCUTS.toggleInput,
        toggleMailbox: DEFAULT_FALLBACK_SHORTCUTS.toggleMailbox,
      },
    };
  }

  public getMailboxHotkey(): MailboxHotkeyMod {
    return this.mailboxHotkey;
  }

  public getRegisteredFallbacks(): readonly string[] {
    return [...this.registeredShortcuts];
  }

  public setMailboxHotkey(mod: MailboxHotkeyMod): void {
    this.mailboxHotkey = mod;
    this.syncAllowedDoubleTapKeys();
    if (this.started) {
      this.syncCustomShortcuts();
    }
  }

  public getCaptureHotkey(): string {
    return this.captureHotkey;
  }

  public setCaptureHotkey(hotkey: string): void {
    if (!isValidCustomHotkey(hotkey, false)) {
      return;
    }
    this.captureHotkey = hotkey.trim();
    this.syncAllowedDoubleTapKeys();
    if (this.started) {
      this.syncCustomShortcuts();
    }
  }

  public getNoteHotkey(): string {
    return this.noteHotkey;
  }

  public setNoteHotkey(hotkey: string): void {
    if (hotkey === "") {
      this.noteHotkey = DEFAULT_NOTE_HOTKEY;
    } else if (isValidCustomHotkey(hotkey, true)) {
      this.noteHotkey = hotkey.trim();
    } else {
      return;
    }
    this.syncAllowedDoubleTapKeys();
    if (this.started) {
      this.syncCustomShortcuts();
    }
  }

  public getEffectiveMailboxHotkey(): string {
    if (
      this.mailboxCustomHotkey &&
      isValidCustomHotkey(this.mailboxCustomHotkey, true)
    ) {
      return this.mailboxCustomHotkey;
    }
    return DEFAULT_MAILBOX_HOTKEY;
  }

  public setMailboxCustomHotkey(hotkey: string): void {
    if (hotkey === "") {
      this.mailboxCustomHotkey = "";
    } else if (isValidCustomHotkey(hotkey, true)) {
      this.mailboxCustomHotkey = hotkey.trim();
    } else {
      return;
    }
    this.syncAllowedDoubleTapKeys();
    if (this.started) {
      this.syncCustomShortcuts();
    }
  }

  /**
   * Windows 专用：向常驻 drt-hook.exe 子进程写入单行指令，
   * 通过 Win32 AttachThreadInput + SetForegroundWindow 突破 Windows 11 Foreground Lock。
   */
  public requestWindowsForegroundFocus(hwnd: bigint | number): boolean {
    return this.sendWindowsWindowCommand("focus", hwnd);
  }

  /**
   * Windows 专用：向常驻 drt-hook.exe 子进程写入置顶复核指令，
   * 在第三方置顶管理器（如 MacDock）于窗口显示后异步清除 WS_EX_TOPMOST 时无闪烁恢复。
   */
  public requestWindowsTopmost(hwnd: bigint | number): boolean {
    return this.sendWindowsWindowCommand("topmost", hwnd);
  }

  private sendWindowsWindowCommand(
    cmd: "focus" | "topmost",
    hwnd: bigint | number
  ): boolean {
    if (this.platform !== "win32") {
      return false;
    }
    const stdin = this.child?.stdin;
    if (!stdin || stdin.destroyed || !stdin.writable) {
      return false;
    }

    let normalized: bigint;
    if (typeof hwnd === "bigint") {
      if (hwnd <= 0n) {
        return false;
      }
      normalized = hwnd;
    } else {
      if (!Number.isSafeInteger(hwnd) || hwnd <= 0) {
        return false;
      }
      normalized = BigInt(hwnd);
    }

    try {
      stdin.write(`{"cmd":"${cmd}","hwnd":${normalized.toString()}}\n`);
      return true;
    } catch {
      return false;
    }
  }

  public start(): void {
    if (this.started) {
      return;
    }
    this.started = true;
    this.permissionDenied = false;
    this.consecutiveRestarts = 0;

    this.registerFallbackShortcuts();
    this.syncCustomShortcuts();
    this.tryStartHelper();
  }

  /**
   * 手动触发重新检测并尝试恢复原生双击热键 helper（供托盘与设置中心按钮调用）。
   */
  public retryHelper(): HotkeyStatusSnapshot {
    if (this.started) {
      this.permissionDenied = false;
      this.consecutiveRestarts = 0;
      this.clearRestartTimer();
      this.registerFallbackShortcuts();
      if (!this.child) {
        this.tryStartHelper();
      }
    }
    return this.getStatusSnapshot();
  }

  /**
   * 供 macOS app.on("activate") 调用：重新校验辅助功能权限。
   * 若用户刚授予权限，自动拉起 drt-hook 恢复双击修饰键监听。
   */
  public recheckAccessibility(): boolean {
    if (this.platform !== "darwin") {
      return true;
    }

    const trusted = this.checkAccessibility();
    if (!trusted) {
      if (this.child || this.restartTimer) {
        this.clearRestartTimer();
        this.stopHelperOnly();
        this.fsm.clearAll();
      }
      if (this.started) {
        this.registerFallbackShortcuts();
        this.setStatus("fallback-only", "permission-denied");
      }
      return false;
    }

    this.permissionDenied = false;
    if (this.started && !this.child && !this.restartTimer) {
      this.consecutiveRestarts = 0;
      this.registerFallbackShortcuts();
      this.tryStartHelper();
    }
    return true;
  }

  public stop(): void {
    if (!this.started && !this.child && !this.restartTimer && this.registeredShortcuts.length === 0) {
      this.setStatus("stopped", "none");
      return;
    }

    this.started = false;
    this.permissionDenied = false;
    this.clearRestartTimer();
    this.stopHelperOnly();
    this.fsm.clearAll();
    this.unregisterCustomShortcuts();
    this.unregisterFallbackShortcuts();
    this.setStatus("stopped", "none");
  }

  public dispose(): void {
    this.stop();
  }

  private syncAllowedDoubleTapKeys(): void {
    const keys = new Set<DoubleTapKey>();
    const captureKey = extractDoubleTapKey(this.captureHotkey);
    if (captureKey) {
      keys.add(captureKey);
    }
    const noteKey = extractDoubleTapKey(this.noteHotkey);
    if (noteKey && this.onToggleNote) {
      keys.add(noteKey);
    }
    if (this.enableMailboxHotkey) {
      const mailboxKey = extractDoubleTapKey(this.getEffectiveMailboxHotkey());
      if (mailboxKey) {
        keys.add(mailboxKey);
      }
    }
    this.fsm.setAllowedKeys(keys);
  }

  private handleDoubleTap(mod: DoubleTapKey): void {
    const doubleKey = `Double${mod}`;
    if (this.captureHotkey === doubleKey) {
      this.onToggleInput();
      return;
    }
    if (this.onToggleNote && this.noteHotkey === doubleKey) {
      this.onToggleNote();
      return;
    }
    if (this.enableMailboxHotkey && this.getEffectiveMailboxHotkey() === doubleKey) {
      this.onToggleMailbox();
    }
  }

  private syncCustomShortcuts(): void {
    this.unregisterCustomShortcuts();
    if (!this.shortcutApi) {
      return;
    }

    const pairs: Array<readonly [string, () => void]> = [];
    if (
      !isDoubleTapHotkey(this.captureHotkey) &&
      this.captureHotkey !== DISABLED_HOTKEY
    ) {
      pairs.push([this.captureHotkey, this.onToggleInput]);
    }

    if (
      this.onToggleNote &&
      !isDoubleTapHotkey(this.noteHotkey) &&
      this.noteHotkey !== DISABLED_HOTKEY &&
      this.noteHotkey !== this.captureHotkey
    ) {
      pairs.push([this.noteHotkey, this.onToggleNote]);
    }

    const effectiveMailbox = this.getEffectiveMailboxHotkey();
    if (
      this.enableMailboxHotkey &&
      !isDoubleTapHotkey(effectiveMailbox) &&
      effectiveMailbox !== DISABLED_HOTKEY &&
      effectiveMailbox !== this.captureHotkey
    ) {
      pairs.push([effectiveMailbox, this.onToggleMailbox]);
    }

    for (const [accelerator, handler] of pairs) {
      if (
        this.registeredCustomShortcuts.includes(accelerator) ||
        this.registeredShortcuts.includes(accelerator)
      ) {
        continue;
      }
      try {
        if (this.shortcutApi.register(accelerator, handler)) {
          this.registeredCustomShortcuts.push(accelerator);
        }
      } catch {
        // Ignore registration failure for occupied system accelerators.
      }
    }
  }

  private unregisterCustomShortcuts(): void {
    if (!this.shortcutApi) {
      this.registeredCustomShortcuts.length = 0;
      return;
    }

    while (this.registeredCustomShortcuts.length > 0) {
      const accelerator = this.registeredCustomShortcuts.pop();
      if (!accelerator) {
        continue;
      }
      try {
        this.shortcutApi.unregister(accelerator);
      } catch {
        // Ignore teardown errors when app is quitting.
      }
    }
  }

  private registerFallbackShortcuts(): void {
    if (!this.shortcutApi) {
      return;
    }

    const pairs: Array<readonly [string, () => void]> = [
      [DEFAULT_FALLBACK_SHORTCUTS.toggleInput, this.onToggleInput],
    ];
    if (this.enableMailboxHotkey) {
      pairs.push([DEFAULT_FALLBACK_SHORTCUTS.toggleMailbox, this.onToggleMailbox]);
    }

    for (const [accelerator, handler] of pairs) {
      if (this.registeredShortcuts.includes(accelerator)) {
        continue;
      }
      try {
        if (this.shortcutApi.register(accelerator, handler)) {
          this.registeredShortcuts.push(accelerator);
        }
      } catch {
        // Ignore registration failure for occupied system accelerators.
      }
    }
  }

  private unregisterFallbackShortcuts(): void {
    if (!this.shortcutApi) {
      this.registeredShortcuts.length = 0;
      return;
    }

    while (this.registeredShortcuts.length > 0) {
      const accelerator = this.registeredShortcuts.pop();
      if (!accelerator) {
        continue;
      }
      try {
        this.shortcutApi.unregister(accelerator);
      } catch {
        // Ignore teardown errors when app is quitting.
      }
    }
  }

  private tryStartHelper(): void {
    if (!this.started || this.child) {
      return;
    }

    // macOS 安全降级铁律：未授权辅助功能前严禁启动 drt-hook
    if (this.platform === "darwin" && !this.checkAccessibility()) {
      this.setStatus("fallback-only", "permission-denied");
      this.onAccessibilityRequired?.();
      return;
    }

    const helperPath = this.resolveHelper();
    if (!helperPath) {
      this.setStatus("fallback-only", "helper-missing");
      return;
    }

    this.spawnHelper(helperPath);
  }

  private degradeImmediately(reason: HotkeyDegradeReason): void {
    this.clearRestartTimer();
    this.stopHelperOnly();
    this.fsm.clearAll();
    this.registerFallbackShortcuts();
    this.setStatus("fallback-only", reason);
  }

  private spawnHelper(helperPath: string): void {
    let child: HookChildProcessLike;
    try {
      child = this.spawnFn(helperPath, [], {
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      });
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | null | undefined)?.code;
      if (typeof code === "string" && NON_RETRYABLE_SPAWN_CODES.has(code)) {
        this.degradeImmediately(
          code === "ENOENT" ? "helper-missing" : "spawn-error"
        );
        return;
      }
      this.scheduleRestartOrFallback();
      return;
    }

    this.child = child;
    this.setStatus("active", "none");

    // Drain stderr to prevent OS pipe buffer backpressure, and swallow stdin EPIPE on exit race.
    child.stderr?.resume();
    child.stdin?.on("error", () => {
      // Ignore EPIPE / broken pipe errors during concurrent teardown.
    });

    if (child.stdout) {
      const rl = readline.createInterface({
        input: child.stdout,
        crlfDelay: Infinity,
      });
      this.rl = rl;
      rl.on("line", (line) => {
        if (this.child !== child) {
          return;
        }
        this.handleHookLine(line);
      });
    }

    child.on("error", (err: NodeJS.ErrnoException) => {
      if (this.child !== child) {
        return;
      }
      const code = err?.code;
      if (typeof code === "string" && NON_RETRYABLE_SPAWN_CODES.has(code)) {
        this.degradeImmediately(
          code === "ENOENT" ? "helper-missing" : "spawn-error"
        );
        return;
      }
      this.handleHelperExited(child);
    });

    child.on("exit", () => {
      this.handleHelperExited(child);
    });
  }

  private handleHookLine(line: string): void {
    const event = parseHookLine(line);
    if (!event) {
      return;
    }

    switch (event.ev) {
      case "kd": {
        const sig: RawKeySignal = {
          type: "keydown",
          code: event.code,
          timestamp: event.ts,
        };
        if (event.repeat !== undefined) {
          sig.repeat = event.repeat;
        }
        this.fsm.feed(sig);
        break;
      }

      case "ku": {
        this.fsm.feed({
          type: "keyup",
          code: event.code,
          timestamp: event.ts,
        });
        break;
      }

      case "ptr": {
        this.fsm.poisonByPointer(event.ts);
        break;
      }

      case "ready": {
        this.consecutiveRestarts = 0;
        this.setStatus("active", "none");
        break;
      }

      case "permission_denied": {
        this.permissionDenied = true;
        this.degradeImmediately("permission-denied");
        this.onAccessibilityRequired?.();
        break;
      }
    }
  }

  private handleHelperExited(exitedChild: HookChildProcessLike): void {
    if (this.child !== exitedChild) {
      return;
    }

    this.closeReadline();
    this.child = null;
    this.fsm.clearAll();

    if (!this.started || this.permissionDenied) {
      return;
    }

    this.scheduleRestartOrFallback();
  }

  private scheduleRestartOrFallback(): void {
    if (!this.started || this.permissionDenied) {
      return;
    }

    if (this.consecutiveRestarts >= this.maxConsecutiveRestarts) {
      this.setStatus("fallback-only", "crash-limit");
      return;
    }

    this.consecutiveRestarts += 1;
    this.setStatus("restarting", "none");
    this.clearRestartTimer();
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (!this.started || this.permissionDenied) {
        return;
      }
      this.tryStartHelper();
    }, this.restartDelayMs);
  }

  private stopHelperOnly(): void {
    this.closeReadline();
    const proc = this.child;
    this.child = null;
    if (!proc) {
      return;
    }
    try {
      proc.stdin?.end();
    } catch {
      // Ignore broken stdin pipe.
    }
    try {
      proc.kill();
    } catch {
      // Ignore already exited child process.
    }
  }

  private closeReadline(): void {
    if (this.rl) {
      this.rl.close();
      this.rl = null;
    }
  }

  private clearRestartTimer(): void {
    if (this.restartTimer !== null) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
  }

  private setStatus(
    next: HotkeyBridgeStatus,
    reason: HotkeyDegradeReason = "none"
  ): void {
    if (this.status === next && this.degradeReason === reason) {
      return;
    }
    this.status = next;
    this.degradeReason = reason;
    this.onStatusChange?.(next, this.getStatusSnapshot());
  }
}

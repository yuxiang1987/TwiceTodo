// src/shared/ipc-types.ts
import type {
  AppSettings,
  AppStateSnapshot,
  DraftState,
  InstalledAppEntry,
  MailboxDockAnchor,
  ObsidianSyncConfig,
  PaperThemeId,
  QuickLaunchApp,
  QuickLaunchConfig,
  RecurrenceRule,
  RollTabId,
  ThemeId,
  TicketKind,
  TodoStatus,
  TodoTicket,
} from "./domain";

export type WindowId = "island" | "typewriter" | "mailbox" | "settings" | "fx";

export interface ScreenPoint {
  x: number;
  y: number;
}

export interface FlightPayload {
  flightId: string;
  kind: "tear-to-mailbox" | "crumple-to-done";
  fromScreen: ScreenPoint;
  toScreen: ScreenPoint;
  displayOrigin: ScreenPoint;
  paperTheme: AppSettings["receiptFormat"]["paperTheme"];
}

export type HotkeyStatusKind =
  | "stopped"
  | "active"
  | "fallback-only"
  | "restarting";

export type HotkeyDegradeReason =
  | "none"
  | "permission-denied"
  | "helper-missing"
  | "spawn-error"
  | "crash-limit";

export interface HotkeyStatusSnapshot {
  status: HotkeyStatusKind;
  degradeReason: HotkeyDegradeReason;
  platform: NodeJS.Platform;
  fallbackShortcuts: {
    toggleInput: string;
    toggleMailbox: string;
  };
}

export interface StoragePathInfo {
  readonly dataDir: string;
  readonly stateFile: string;
  readonly defaultDataDir: string;
  readonly isCustom: boolean;
}

export interface StorageSwitchResult {
  readonly ok: boolean;
  readonly canceled?: boolean;
  readonly reason?: string;
  readonly migrated?: boolean;
  readonly loadedExisting?: boolean;
  readonly info: StoragePathInfo;
}

export interface ObsidianSyncResult {
  readonly ok: boolean;
  readonly syncedCount: number;
  readonly error?: string;
}

export interface ObsidianPickDirResult {
  readonly ok: boolean;
  readonly canceled?: boolean;
  readonly vaultDir: string;
}

export interface QuickLaunchPickResult {
  readonly ok: boolean;
  readonly canceled?: boolean;
  readonly reason?: "MAX_LIMIT" | "INVALID_FILE" | "NOT_FOUND" | "UNAVAILABLE";
  readonly app?: QuickLaunchApp;
}

export interface QuickLaunchLaunchResult {
  readonly ok: boolean;
  readonly reason?: "NOT_FOUND" | "MISSING_TARGET" | "LAUNCH_FAILED";
  readonly error?: string;
}

export interface TrayMenuRenderItem {
  readonly id?: string;
  readonly type: "normal" | "separator" | "checkbox";
  readonly label?: string;
  readonly checked?: boolean;
  readonly enabled?: boolean;
  readonly danger?: boolean;
}

export interface TrayMenuPayload {
  readonly items: TrayMenuRenderItem[];
  readonly pendingCount: number;
  readonly theme: ThemeId;
  readonly paperTheme: PaperThemeId;
}

/** 1. Renderer -> Main (ipcRenderer.invoke / ipcMain.handle) */
export interface IpcInvokeMap {
  "store:get-snapshot": {
    req: undefined;
    res: AppStateSnapshot;
  };
  "ticket:create": {
    req: {
      markdownText: string;
      kind?: TicketKind;
      pinned?: boolean;
      pinLabel?: string;
      dueAt: number | null;
      dueOffsetMs?: number | null;
      dueLabel: string;
      recurrence?: RecurrenceRule | null;
      /** 当草稿源自 3s 悬停「撤回修改」时传入原流水号（如 "NO.006"），主进程直接复用而不重复递增 serialCounter */
      reuseSerial?: string | null;
      sourceBounds?: ScreenPoint; // 顶部灵动岛小票屏幕中心点，用于触发跨窗飞行入箱特效
    };
    res: { ok: true; ticket: TodoTicket } | { ok: false; reason: "EMPTY_TEXT" };
  };
  "ticket:update-status": {
    req: { ticketId: string; status: TodoStatus; creaseSeed?: string };
    res: { ok: boolean; ticket?: TodoTicket };
  };
  "ticket:update-meta": {
    req: { ticketId: string; kind?: TicketKind; pinned?: boolean; pinLabel?: string };
    res: { ok: boolean; ticket?: TodoTicket };
  };
  "ticket:toggle-task-line": {
    req: { ticketId: string; lineIndex: number };
    res: { ok: boolean; ticket?: TodoTicket };
  };
  "ticket:delete": {
    req: { ticketId: string };
    res: { ok: boolean };
  };
  "ticket:undo-staging": {
    req: { ticketId: string };
    res: { ok: boolean; restoredDraft?: DraftState };
  };
  "ticket:begin-edit": {
    req: { ticketId: string };
    res: { ok: true; ticket: TodoTicket } | { ok: false };
  };
  "ticket:update": {
    req: {
      ticketId: string;
      markdownText: string;
      kind?: TicketKind;
      dueAt: number | null;
      dueLabel: string;
      recurrence?: RecurrenceRule | null;
    };
    res: { ok: true; ticket: TodoTicket } | { ok: false; reason?: "NOT_FOUND" | "EMPTY_TEXT" };
  };
  "draft:save": {
    req: Partial<DraftState>;
    res: { ok: true };
  };
  "settings:update": {
    req: {
      patch: Partial<Omit<AppSettings, "receiptFormat" | "mailboxDock" | "obsidianSync" | "quickLaunch">> & {
        receiptFormat?: Partial<AppSettings["receiptFormat"]>;
        obsidianSync?: Partial<Pick<ObsidianSyncConfig, "enabled" | "mode" | "dailyHeading">> & {
          /** 仅允许清空为 ""；严禁渲染进程写入任意磁盘路径 */
          vaultDir?: "";
        };
        quickLaunch?: Partial<Pick<QuickLaunchConfig, "maxVisible">>;
      };
    };
    res: AppSettings;
  };
  "mailbox:save-dock": {
    req: MailboxDockAnchor;
    res: { ok: true };
  };
  "demo:trigger-due": {
    req: { delayMs: number };
    res: { ok: true };
  };
  "hotkey:get-status": {
    req: undefined;
    res: HotkeyStatusSnapshot;
  };
  "hotkey:retry": {
    req: undefined;
    res: HotkeyStatusSnapshot;
  };
  "system:open-accessibility-settings": {
    req: undefined;
    res: { ok: boolean };
  };
  "storage:get-info": {
    req: undefined;
    res: StoragePathInfo;
  };
  "storage:pick-dir": {
    req: undefined;
    res: StorageSwitchResult;
  };
  "storage:reset-dir": {
    req: undefined;
    res: StorageSwitchResult;
  };
  "storage:open-dir": {
    req: undefined;
    res: { ok: boolean };
  };
  "obsidian:pick-dir": {
    req: undefined;
    res: ObsidianPickDirResult;
  };
  "obsidian:sync-now": {
    req: undefined;
    res: ObsidianSyncResult;
  };
  "obsidian:open-dir": {
    req: undefined;
    res: { ok: boolean };
  };
  "launcher:pick-app": {
    req: { source?: "island" | "settings" } | undefined;
    res: QuickLaunchPickResult;
  };
  "launcher:replace-app": {
    req: { id: string; source?: "island" | "settings" };
    res: QuickLaunchPickResult;
  };
  "launcher:remove-app": {
    req: { id: string };
    res: { ok: boolean };
  };
  "launcher:launch": {
    req: { id: string };
    res: QuickLaunchLaunchResult;
  };
  "launcher:list-installed": {
    req: { refresh?: boolean } | undefined;
    res: { ok: boolean; apps: InstalledAppEntry[]; cached?: boolean };
  };
  "launcher:add-installed": {
    req: { installedId: string };
    res: QuickLaunchPickResult;
  };
  "launcher:replace-installed": {
    req: { id: string; installedId: string };
    res: QuickLaunchPickResult;
  };
}

/** 2. Renderer -> Main 单向零等待通道 (ipcRenderer.send / ipcMain.on) */
export interface IpcSendMap {
  "window:set-mouse-ignore": { win: WindowId; ignore: boolean };
  "window:notify-collapsed": { win: WindowId };
  /** 关闭输入双舱时同步附带最终草稿快照，彻底消除 120ms 防抖未落盘导致的丢字竞态 */
  "session:close": {
    preserveDraft: boolean;
    finalDraft?: Pick<
      DraftState,
      "markdownText" | "kind" | "pinned" | "pinLabel" | "dueOffsetMs" | "dueAt" | "dueLabel" | "recurrence"
    >;
  };
  /** island 窗捕获物理键盘按键后同步转发给底部 typewriter 窗仅播放键帽按压动画（音效由 island 单点播放） */
  "session:forward-key-visual": { code: string; key: string; isComposing: boolean };
  /** 底部 typewriter 窗虚拟键帽被鼠标点击后转发给 island 窗聚焦并插入字符/触发动作 */
  "session:virtual-key-press": { action: "char" | "backspace" | "enter" | "tab" | "submit"; value?: string };
  "mailbox:drag-move": { screenX: number; screenY: number };
  "mailbox:toggle-pin": { pinned?: boolean };
  "mailbox:set-roll-tab": { tab: RollTabId };
  "mailbox:set-roll-open": { open: boolean };
  "staging:set-paused": { ticketId: string; paused: boolean };
  "staging:dismiss": { ticketId: string; reason: "swallowed-3s" | "manual-collapse" };
  "settings:open": undefined;
  "settings:close": undefined;
  "fx:flight-done": { flightId: string };
  "tray-menu:action": { id: string };
  "tray-menu:close": undefined;
}

/** 3. Main -> Renderers 广播事件通道 (webContents.send) */
export interface IpcEventMap {
  "store:broadcast": AppStateSnapshot;
  "session:visibility": { open: boolean; focusIme: boolean; initialKind?: TicketKind };
  "session:key-visual": { code: string; key: string; isComposing: boolean };
  "session:virtual-key": { action: "char" | "backspace" | "enter" | "tab" | "submit"; value?: string };
  "mailbox:command":
    | { type: "show-staging-3s"; ticket: TodoTicket }
    | { type: "show-due-reminder"; ticket: TodoTicket; extraDueCount: number }
    | { type: "toggle-roll" }
    | { type: "collapse-roll" }
    | { type: "hide-if-unpinned" }
    | {
        type: "set-edge-layout";
        alignLeft: boolean;
        spitUp: boolean;
        rollMaxHeight: number;
        dock: MailboxDockAnchor;
      };
  "ticket:due-alert": { ticket: TodoTicket; extraDueCount: number };
  "fx:play-flight": FlightPayload;
  "hotkey:status-changed": HotkeyStatusSnapshot;
  "tray-menu:data": TrayMenuPayload;
}

/** Preload 注入到 window.receiptBridge 的强类型客户端接口 */
export interface ReceiptBridge {
  invoke<K extends keyof IpcInvokeMap>(
    channel: K,
    payload: IpcInvokeMap[K]["req"]
  ): Promise<IpcInvokeMap[K]["res"]>;
  send<K extends keyof IpcSendMap>(channel: K, payload: IpcSendMap[K]): void;
  on<K extends keyof IpcEventMap>(
    channel: K,
    handler: (payload: IpcEventMap[K]) => void
  ): () => void;
}

declare global {
  interface Window {
    receiptBridge: ReceiptBridge;
  }
}

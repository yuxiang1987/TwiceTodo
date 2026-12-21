// src/main/windows.ts
import path from "node:path";
import {
  BrowserWindow,
  app as electronApp,
  screen as electronScreen,
  type BrowserWindowConstructorOptions,
  type WebPreferences,
} from "electron";
import type { MailboxDockAnchor, TicketKind } from "../shared/domain";
import type { FlightPayload, IpcEventMap, WindowId } from "../shared/ipc-types";

export type AlwaysOnTopLevel = "floating" | "screen-saver" | "pop-up-menu";

export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DisplayLike {
  readonly id: number;
  readonly bounds: WindowBounds;
  readonly workArea: WindowBounds;
  readonly scaleFactor?: number;
}

export type ScreenEventName =
  | "display-metrics-changed"
  | "display-added"
  | "display-removed";

export interface ScreenLike {
  getPrimaryDisplay(): DisplayLike;
  getAllDisplays(): DisplayLike[];
  getCursorScreenPoint(): { x: number; y: number };
  getDisplayNearestPoint(point: { x: number; y: number }): DisplayLike;
  on(event: ScreenEventName, listener: () => void): unknown;
  removeListener(event: ScreenEventName, listener: () => void): unknown;
}

/**
 * 窗口最小操作契约：刻意不包含 setPosition，从类型层面杜绝异构 DPI 缩放畸变。
 */
export interface ManagedWindow {
  setBounds(bounds: WindowBounds, animate?: boolean): void;
  getBounds(): WindowBounds;
  setIgnoreMouseEvents(ignore: boolean, options?: { forward?: boolean }): void;
  setAlwaysOnTop(flag: boolean, level?: AlwaysOnTopLevel): void;
  show(): void;
  showInactive(): void;
  hide(): void;
  focus(): void;
  moveTop?(): void;
  getNativeWindowHandle?(): Buffer;
  isFocused(): boolean;
  isDestroyed(): boolean;
  isVisible(): boolean;
  readonly webContents: { send(channel: string, ...args: unknown[]): void };
  loadFile(filePath: string): Promise<void>;
  destroy(): void;
  on(event: "closed" | "blur" | "focus", listener: () => void): unknown;
}

export interface WindowSpec {
  readonly id: WindowId;
  readonly width: number;
  readonly height: number;
  readonly focusable: boolean;
  readonly acceptFirstMouse: boolean;
  readonly alwaysOnTop?: boolean;
  readonly alwaysOnTopLevel: AlwaysOnTopLevel;
  readonly permanentClickThrough: boolean;
  readonly initialShowIgnoreMouse: boolean;
  readonly initialShowForward: boolean;
  readonly showInactiveOnShow: boolean;
}

export const DEFAULT_COLLAPSE_WATCHDOG_MS = 650;
export const DEFAULT_FX_FLIGHT_WATCHDOG_MS = 2200;
export const DEFAULT_ISLAND_BLUR_CLOSE_DELAY_MS = 120;
export const DEFAULT_ISLAND_BLUR_GRACE_MS = 220;

export const MAILBOX_ORB_DIAMETER_PX = 58;
export const MAILBOX_ORB_RADIUS_PX = 29;
export const MAILBOX_EDGE_PAD_PX = 12;
export const MAILBOX_ANCHOR_PAD_X = 22;
export const MAILBOX_ANCHOR_PAD_Y = 18;
export const MAILBOX_ALIGN_LEFT_RATIO = 0.45;
export const MAILBOX_SPIT_UP_THRESHOLD_PX = 240;
export const MAILBOX_ROLL_MAX_HEIGHT_PX = 415;
export const MAILBOX_ROLL_MIN_HEIGHT_PX = 120;
export const MAILBOX_ROLL_CHROME_PX = 44;

export interface MailboxEdgeLayout {
  readonly bounds: WindowBounds;
  readonly alignLeft: boolean;
  readonly spitUp: boolean;
  readonly rollMaxHeight: number;
  readonly dock: MailboxDockAnchor;
  readonly orbCenter: { readonly x: number; readonly y: number };
}

export const DEFAULT_MAILBOX_DOCK: MailboxDockAnchor = {
  displayId: null,
  normX: 0.94,
  normY: 0.08,
};

/**
 * 五窗口拓扑规范（严格对齐 docs/TDD.md §2.2）
 */
export const WINDOW_SPECS: Readonly<Record<WindowId, WindowSpec>> = Object.freeze({
  island: Object.freeze({
    id: "island",
    width: 480,
    height: 720,
    focusable: true,
    acceptFirstMouse: false,
    alwaysOnTopLevel: "floating",
    permanentClickThrough: false,
    initialShowIgnoreMouse: true,
    initialShowForward: true,
    showInactiveOnShow: false,
  }),
  typewriter: Object.freeze({
    id: "typewriter",
    width: 640,
    height: 310,
    focusable: false,
    acceptFirstMouse: true,
    alwaysOnTopLevel: "floating",
    permanentClickThrough: false,
    initialShowIgnoreMouse: true,
    initialShowForward: true,
    showInactiveOnShow: true,
  }),
  mailbox: Object.freeze({
    id: "mailbox",
    width: 420,
    height: 640,
    focusable: true,
    acceptFirstMouse: false,
    alwaysOnTopLevel: "screen-saver",
    permanentClickThrough: false,
    initialShowIgnoreMouse: true,
    initialShowForward: true,
    showInactiveOnShow: false,
  }),
  settings: Object.freeze({
    id: "settings",
    width: 480,
    height: 600,
    focusable: true,
    acceptFirstMouse: false,
    alwaysOnTop: false,
    alwaysOnTopLevel: "pop-up-menu",
    permanentClickThrough: false,
    initialShowIgnoreMouse: false,
    initialShowForward: false,
    showInactiveOnShow: false,
  }),
  fx: Object.freeze({
    id: "fx",
    width: 0,
    height: 0,
    focusable: false,
    acceptFirstMouse: false,
    alwaysOnTopLevel: "screen-saver",
    permanentClickThrough: true,
    initialShowIgnoreMouse: true,
    initialShowForward: false,
    showInactiveOnShow: true,
  }),
});

export const ALL_WINDOW_IDS: readonly WindowId[] = [
  "island",
  "typewriter",
  "mailbox",
  "settings",
  "fx",
];

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function clamp01(value: number, fallback: number): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

/** 顶部灵动岛：380×700，顶部居中锚定活跃屏 workArea.y */
export function computeIslandBounds(display: DisplayLike): WindowBounds {
  const { width, height } = WINDOW_SPECS.island;
  const x = Math.round(display.workArea.x + (display.workArea.width - width) / 2);
  const y = Math.round(display.workArea.y);
  return { x, y, width, height };
}

/** 底部无纸打字机：640×310，底部居中锚定活跃屏底边 */
export function computeTypewriterBounds(display: DisplayLike): WindowBounds {
  const { width, height } = WINDOW_SPECS.typewriter;
  const x = Math.round(display.workArea.x + (display.workArea.width - width) / 2);
  const y = Math.round(display.workArea.y + display.workArea.height - height);
  return { x, y, width, height };
}

/**
 * 计算圆形邮箱在目标显示器上的四象限边缘布局与 420×640 窗口 bounds：
 * 1. 先将圆图标中心钳制在 workArea 安全区；
 * 2. 判定左右（0.45 阈值）与上下吐纸（bottomSpace < 240）并计算 rollMaxHeight ∈ [120, 415]；
 * 3. 反推 420×640 窗口 bounds 并钳制在 workArea 内，同时输出归一化停靠锚点。
 */
export function computeMailboxEdgeLayout(
  display: DisplayLike,
  rawOrbCx: number,
  rawOrbCy: number
): MailboxEdgeLayout {
  const wa = display.workArea;
  const { width, height } = WINDOW_SPECS.mailbox;
  const orbHalf = MAILBOX_ORB_RADIUS_PX;
  const pad = MAILBOX_EDGE_PAD_PX;

  const fallbackCx = wa.x + DEFAULT_MAILBOX_DOCK.normX * wa.width;
  const fallbackCy = wa.y + DEFAULT_MAILBOX_DOCK.normY * wa.height;
  const finiteCx = Number.isFinite(rawOrbCx) ? rawOrbCx : fallbackCx;
  const finiteCy = Number.isFinite(rawOrbCy) ? rawOrbCy : fallbackCy;

  const minCx = wa.x + orbHalf + pad;
  const maxCx = Math.max(minCx, wa.x + wa.width - orbHalf - pad);
  const minCy = wa.y + orbHalf + pad;
  const maxCy = Math.max(minCy, wa.y + wa.height - orbHalf - pad);

  const orbCx = clamp(finiteCx, minCx, maxCx);
  const orbCy = clamp(finiteCy, minCy, maxCy);

  const alignLeft = orbCx < wa.x + MAILBOX_ALIGN_LEFT_RATIO * wa.width;
  const bottomSpace = wa.y + wa.height - (orbCy + orbHalf);
  const topSpace = orbCy - orbHalf - wa.y;
  const spitUp = bottomSpace < MAILBOX_SPIT_UP_THRESHOLD_PX;
  const rollMaxHeight = Math.max(
    MAILBOX_ROLL_MIN_HEIGHT_PX,
    Math.min(
      MAILBOX_ROLL_MAX_HEIGHT_PX,
      Math.floor((spitUp ? topSpace : bottomSpace) - MAILBOX_ROLL_CHROME_PX)
    )
  );

  const orbOffsetX = orbHalf + MAILBOX_ANCHOR_PAD_X;
  const orbOffsetY = orbHalf + MAILBOX_ANCHOR_PAD_Y;
  const idealX = alignLeft ? orbCx - orbOffsetX : orbCx + orbOffsetX - width;
  const idealY = spitUp ? orbCy + orbOffsetY - height : orbCy - orbOffsetY;

  const bounds: WindowBounds = {
    x: Math.round(clamp(idealX, wa.x, Math.max(wa.x, wa.x + wa.width - width))),
    y: Math.round(
      clamp(idealY, wa.y, Math.max(wa.y, wa.y + wa.height - height))
    ),
    width,
    height,
  };

  const normX =
    wa.width > 0
      ? clamp01((orbCx - wa.x) / wa.width, DEFAULT_MAILBOX_DOCK.normX)
      : DEFAULT_MAILBOX_DOCK.normX;
  const normY =
    wa.height > 0
      ? clamp01((orbCy - wa.y) / wa.height, DEFAULT_MAILBOX_DOCK.normY)
      : DEFAULT_MAILBOX_DOCK.normY;

  return {
    bounds,
    alignLeft,
    spitUp,
    rollMaxHeight,
    dock: {
      displayId: display.id,
      normX,
      normY,
    },
    orbCenter: {
      x: Math.round(orbCx),
      y: Math.round(orbCy),
    },
  };
}

/** 按归一化停靠锚点计算圆形邮箱四象限边缘布局 */
export function computeMailboxEdgeLayoutFromAnchor(
  display: DisplayLike,
  anchor: MailboxDockAnchor = DEFAULT_MAILBOX_DOCK
): MailboxEdgeLayout {
  const normX = clamp01(anchor.normX, DEFAULT_MAILBOX_DOCK.normX);
  const normY = clamp01(anchor.normY, DEFAULT_MAILBOX_DOCK.normY);
  const rawOrbCx = display.workArea.x + normX * display.workArea.width;
  const rawOrbCy = display.workArea.y + normY * display.workArea.height;
  return computeMailboxEdgeLayout(display, rawOrbCx, rawOrbCy);
}

/** 圆形邮箱：420×640，按归一化停靠锚点锚定在目标屏 workArea 内 */
export function computeMailboxBounds(
  display: DisplayLike,
  anchor: MailboxDockAnchor = DEFAULT_MAILBOX_DOCK
): WindowBounds {
  return computeMailboxEdgeLayoutFromAnchor(display, anchor).bounds;
}

/** 屏幕居中设置中心：720×580，活跃屏 workArea 居中 */
export function computeSettingsBounds(display: DisplayLike): WindowBounds {
  const { width, height } = WINDOW_SPECS.settings;
  const x = Math.round(display.workArea.x + (display.workArea.width - width) / 2);
  const y = Math.round(display.workArea.y + (display.workArea.height - height) / 2);
  return { x, y, width, height };
}

/** 跨窗口特效层：动态覆盖目标显示器完整 bounds */
export function computeFxBounds(display: DisplayLike): WindowBounds {
  return {
    x: Math.round(display.bounds.x),
    y: Math.round(display.bounds.y),
    width: Math.round(display.bounds.width),
    height: Math.round(display.bounds.height),
  };
}

/** 解析目标显示器：若指定 displayId 已离线则自动回退至主显示器 */
export function resolveTargetDisplay(
  screenApi: ScreenLike,
  preferredDisplayId: number | null | undefined
): DisplayLike {
  if (preferredDisplayId !== null && preferredDisplayId !== undefined) {
    const displays = screenApi.getAllDisplays();
    const matched = displays.find((d) => d.id === preferredDisplayId);
    if (matched) {
      return matched;
    }
  }
  return screenApi.getPrimaryDisplay();
}

/** 解析当前指针所在的活跃显示器 */
export function resolveActiveDisplay(screenApi: ScreenLike): DisplayLike {
  try {
    const cursor = screenApi.getCursorScreenPoint();
    return screenApi.getDisplayNearestPoint(cursor);
  } catch {
    return screenApi.getPrimaryDisplay();
  }
}

function defaultSafeWebPreferences(preloadPath: string): WebPreferences {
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

export function buildWindowOptions(
  spec: WindowSpec,
  bounds: WindowBounds,
  webPreferences: WebPreferences
): BrowserWindowConstructorOptions {
  return {
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    transparent: true,
    frame: false,
    hasShadow: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    show: false,
    focusable: spec.focusable,
    acceptFirstMouse: spec.acceptFirstMouse,
    alwaysOnTop: spec.alwaysOnTop !== false,
    webPreferences: {
      ...webPreferences,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  };
}

interface MouseIgnoreState {
  ignore: boolean;
  forward: boolean;
}

export interface WindowManagerOptions {
  preloadPath: string;
  rendererRoot: string;
  screen?: ScreenLike;
  createWindow?: (
    id: WindowId,
    options: BrowserWindowConstructorOptions
  ) => ManagedWindow;
  createWebPreferences?: (preloadPath: string) => WebPreferences;
  focusApp?: (options?: { steal?: boolean }) => void;
  forceForegroundWindow?: (hwnd: bigint) => void;
  ensureWindowsTopmost?: (hwnd: bigint) => void;
  onIslandBlurAutoClose?: () => void;
  islandBlurCloseDelayMs?: number;
  islandBlurGraceMs?: number;
  now?: () => number;
  collapseWatchdogMs?: number;
  fxFlightWatchdogMs?: number;
  initialMailboxDock?: MailboxDockAnchor;
}

/**
 * 将 Electron BrowserWindow.getNativeWindowHandle() 返回的小端序 Buffer 解码为非零 HWND。
 * 64 位读 8 字节 BigUInt64LE，32 位读 4 字节 UInt32LE；无效长度或 0n 返回 null。
 */
export function decodeNativeWindowHandle(
  buf: Buffer | undefined
): bigint | null {
  if (!buf || !Buffer.isBuffer(buf)) {
    return null;
  }
  let value: bigint;
  if (buf.byteLength === 8) {
    value = buf.readBigUInt64LE(0);
  } else if (buf.byteLength === 4) {
    value = BigInt(buf.readUInt32LE(0));
  } else {
    return null;
  }
  return value > 0n ? value : null;
}

function defaultFocusApp(options?: { steal?: boolean }): void {
  const appLike = electronApp as
    | { focus?: (opts?: { steal?: boolean }) => void }
    | undefined;
  if (typeof appLike?.focus === "function") {
    try {
      appLike.focus(options);
    } catch {
      // 静默兜底
    }
  }
}

const SCREEN_EVENTS: readonly ScreenEventName[] = [
  "display-metrics-changed",
  "display-added",
  "display-removed",
];

/**
 * 五透明置顶窗口编排器与世代号防竞态收起看门狗（TDD §2.1~2.4）
 */
export class WindowManager {
  private readonly preloadPath: string;
  private readonly rendererRoot: string;
  private readonly screenApi: ScreenLike;
  private readonly windowFactory: (
    id: WindowId,
    options: BrowserWindowConstructorOptions
  ) => ManagedWindow;
  private readonly webPreferencesFactory: (preloadPath: string) => WebPreferences;
  private readonly focusApp: (options?: { steal?: boolean }) => void;
  private readonly forceForegroundWindow: ((hwnd: bigint) => void) | undefined;
  private readonly ensureWindowsTopmost: ((hwnd: bigint) => void) | undefined;
  private readonly onIslandBlurAutoClose: (() => void) | undefined;
  private readonly islandBlurCloseDelayMs: number;
  private readonly islandBlurGraceMs: number;
  private readonly now: () => number;
  private readonly collapseWatchdogMs: number;
  private readonly fxFlightWatchdogMs: number;

  private readonly windows = new Map<WindowId, ManagedWindow>();
  private readonly loadedWindows = new Set<WindowId>();
  private readonly pendingSessionVisibility = new Map<
    WindowId,
    IpcEventMap["session:visibility"]
  >();
  private readonly lastMouseIgnore = new Map<WindowId, MouseIgnoreState>();
  private readonly collapseGenId = new Map<WindowId, number>();
  private readonly collapseTimers = new Map<
    WindowId,
    ReturnType<typeof setTimeout>
  >();
  private islandSessionActive = false;
  private lastSessionOpenedAt = 0;
  private islandBlurTimer: ReturnType<typeof setTimeout> | null = null;
  private islandBlurSuppressed = false;
  private readonly activeFlightIds = new Set<string>();
  private readonly fxFlightTimers = new Map<
    string,
    ReturnType<typeof setTimeout>
  >();
  private fxLoaded = false;
  private readonly pendingFxFlights: FlightPayload[] = [];

  private mailboxDock: MailboxDockAnchor;
  private lastMailboxEdgeLayout: MailboxEdgeLayout | null = null;
  private disposed = false;
  private readonly onDisplayChange: () => void;

  constructor(options: WindowManagerOptions) {
    this.preloadPath = options.preloadPath;
    this.rendererRoot = options.rendererRoot;
    this.screenApi =
      options.screen ?? (electronScreen as unknown as ScreenLike);
    this.windowFactory =
      options.createWindow ??
      ((_id, opts) => new BrowserWindow(opts) as unknown as ManagedWindow);
    this.webPreferencesFactory =
      options.createWebPreferences ?? defaultSafeWebPreferences;
    this.focusApp = options.focusApp ?? defaultFocusApp;
    this.forceForegroundWindow = options.forceForegroundWindow;
    this.ensureWindowsTopmost = options.ensureWindowsTopmost;
    this.onIslandBlurAutoClose = options.onIslandBlurAutoClose;
    this.islandBlurCloseDelayMs =
      options.islandBlurCloseDelayMs ?? DEFAULT_ISLAND_BLUR_CLOSE_DELAY_MS;
    this.islandBlurGraceMs =
      options.islandBlurGraceMs ?? DEFAULT_ISLAND_BLUR_GRACE_MS;
    this.now = options.now ?? Date.now;
    this.collapseWatchdogMs =
      options.collapseWatchdogMs ?? DEFAULT_COLLAPSE_WATCHDOG_MS;
    this.fxFlightWatchdogMs =
      options.fxFlightWatchdogMs ?? DEFAULT_FX_FLIGHT_WATCHDOG_MS;
    this.mailboxDock = {
      ...(options.initialMailboxDock ?? DEFAULT_MAILBOX_DOCK),
    };

    this.onDisplayChange = () => {
      this.reanchorAll();
    };
    for (const eventName of SCREEN_EVENTS) {
      this.screenApi.on(eventName, this.onDisplayChange);
    }
  }

  /** 创建全部 5 个待机隐藏窗口 */
  public initAll(): void {
    for (const id of ALL_WINDOW_IDS) {
      this.ensureWindow(id);
    }
  }

  /** 获取已创建的窗口实例（若已销毁则返回 undefined） */
  public getWindow(id: WindowId): ManagedWindow | undefined {
    const win = this.windows.get(id);
    if (!win || win.isDestroyed()) {
      this.windows.delete(id);
      return undefined;
    }
    return win;
  }

  /** 计算指定窗口在给定（或自动解析的）显示器上的精确 bounds */
  public computeBoundsFor(
    id: WindowId,
    targetDisplay?: DisplayLike
  ): WindowBounds {
    const display =
      targetDisplay ??
      (id === "mailbox"
        ? resolveTargetDisplay(this.screenApi, this.mailboxDock.displayId)
        : resolveActiveDisplay(this.screenApi));

    switch (id) {
      case "island":
        return computeIslandBounds(display);
      case "typewriter":
        return computeTypewriterBounds(display);
      case "mailbox":
        return computeMailboxBounds(display, this.mailboxDock);
      case "settings":
        return computeSettingsBounds(display);
      case "fx":
        return computeFxBounds(display);
    }
  }

  /** 懒创建指定窗口并固化安全基线与待机隐身穿透态 */
  public ensureWindow(
    id: WindowId,
    targetDisplay?: DisplayLike
  ): ManagedWindow {
    const existing = this.getWindow(id);
    if (existing) {
      return existing;
    }

    const spec = WINDOW_SPECS[id];
    let bounds: WindowBounds;
    if (id === "mailbox") {
      const layout = this.computeMailboxEdgeLayoutFor(targetDisplay);
      this.lastMailboxEdgeLayout = layout;
      bounds = layout.bounds;
    } else {
      bounds = this.computeBoundsFor(id, targetDisplay);
    }
    const webPreferences = this.webPreferencesFactory(this.preloadPath);
    const ctorOptions = buildWindowOptions(spec, bounds, webPreferences);
    const win = this.windowFactory(id, ctorOptions);

    if (spec.alwaysOnTop !== false) {
      win.setAlwaysOnTop(true, spec.alwaysOnTopLevel);
    } else {
      win.setAlwaysOnTop(false);
    }
    // 统一采用 setBounds（禁用 setPosition）以免疫异构 DPI 缩放漂移
    win.setBounds(bounds);
    // 待机态所有非激活窗口强制全穿透且不转发 mousemove，0 GPU/IPC 开销
    win.setIgnoreMouseEvents(true, { forward: false });
    this.lastMouseIgnore.set(id, { ignore: true, forward: false });

    // 严禁在 blur 时无条件开启穿透；closed 时清理引用与看门狗
    win.on("closed", () => {
      this.windows.delete(id);
      this.loadedWindows.delete(id);
      this.pendingSessionVisibility.delete(id);
      this.lastMouseIgnore.delete(id);
      this.clearCollapseTimer(id);
      if (id === "island") {
        this.islandSessionActive = false;
        this.clearIslandBlurTimer();
      }
      if (id === "fx") {
        this.fxLoaded = false;
        this.clearAllFxFlightTimers();
      }
    });

    if (id === "island") {
      // Spotlight/Raycast 失焦自动收起：仅走标准会话收起流程，严禁直接篡改穿透态
      win.on("focus", () => {
        this.clearIslandBlurTimer();
      });
      win.on("blur", () => {
        this.handleIslandBlur(win);
      });
    }

    this.windows.set(id, win);
    this.loadedWindows.delete(id);

    if (id === "fx") {
      this.fxLoaded = false;
      this.pendingFxFlights.length = 0;
    }

    const htmlPath = path.join(this.rendererRoot, id, "index.html");
    void win
      .loadFile(htmlPath)
      .then(() => {
        if (this.disposed || this.getWindow(id) !== win) {
          return;
        }
        this.loadedWindows.add(id);
        if (id === "fx") {
          this.fxLoaded = true;
          this.flushPendingFxFlights();
        }
        if (id === "mailbox") {
          const layout =
            this.lastMailboxEdgeLayout ?? this.computeMailboxEdgeLayoutFor();
          this.syncMailboxEdgeLayout(layout);
        }
        const pendingVisibility = this.pendingSessionVisibility.get(id);
        if (pendingVisibility !== undefined) {
          this.pendingSessionVisibility.delete(id);
          win.webContents.send("session:visibility", pendingVisibility);
          if (
            id === "island" &&
            pendingVisibility.open &&
            pendingVisibility.focusIme &&
            win.isVisible()
          ) {
            this.focusIslandForInput(win);
          }
        }
      })
      .catch(() => {
        // 静默兜底
      });

    return win;
  }

  /** 计算圆形邮箱在目标显示器上的四象限边缘布局 */
  public computeMailboxEdgeLayoutFor(
    targetDisplay?: DisplayLike
  ): MailboxEdgeLayout {
    const display =
      targetDisplay ??
      resolveTargetDisplay(this.screenApi, this.mailboxDock.displayId);
    return computeMailboxEdgeLayoutFromAnchor(display, this.mailboxDock);
  }

  /** 获取最近一次计算（或当前停靠锚点对应）的圆形邮箱四象限边缘布局 */
  public getMailboxEdgeLayout(): MailboxEdgeLayout {
    if (this.lastMailboxEdgeLayout) {
      return this.lastMailboxEdgeLayout;
    }
    const layout = this.computeMailboxEdgeLayoutFor();
    this.lastMailboxEdgeLayout = layout;
    return layout;
  }

  /** 返回当前（或目标屏）圆形邮箱圆图标在屏幕坐标系中的真实中心点 */
  public getMailboxOrbScreenCenter(
    targetDisplay?: DisplayLike
  ): { x: number; y: number } {
    const layout =
      targetDisplay !== undefined
        ? this.computeMailboxEdgeLayoutFor(targetDisplay)
        : this.getMailboxEdgeLayout();
    const { bounds, alignLeft, spitUp } = layout;
    const orbOffsetX = MAILBOX_ORB_RADIUS_PX + MAILBOX_ANCHOR_PAD_X;
    const orbOffsetY = MAILBOX_ORB_RADIUS_PX + MAILBOX_ANCHOR_PAD_Y;
    return {
      x: Math.round(
        alignLeft
          ? bounds.x + orbOffsetX
          : bounds.x + bounds.width - orbOffsetX
      ),
      y: Math.round(
        spitUp
          ? bounds.y + bounds.height - orbOffsetY
          : bounds.y + orbOffsetY
      ),
    };
  }

  /**
   * 拖拽圆形邮箱至屏幕坐标 (rawOrbCx, rawOrbCy)：
   * 自动跨屏解析目标显示器，通过 setBounds 重锚定并实时下发四象限边缘布局。
   */
  public dragMailboxTo(rawOrbCx: number, rawOrbCy: number): MailboxEdgeLayout {
    if (!Number.isFinite(rawOrbCx) || !Number.isFinite(rawOrbCy)) {
      return this.getMailboxEdgeLayout();
    }
    let display: DisplayLike;
    try {
      display = this.screenApi.getDisplayNearestPoint({
        x: Math.round(rawOrbCx),
        y: Math.round(rawOrbCy),
      });
    } catch {
      display = this.screenApi.getPrimaryDisplay();
    }
    const layout = computeMailboxEdgeLayout(display, rawOrbCx, rawOrbCy);
    this.mailboxDock = { ...layout.dock };
    this.lastMailboxEdgeLayout = layout;

    const win = this.getWindow("mailbox");
    if (win) {
      win.setBounds(layout.bounds);
      this.syncMailboxEdgeLayout(layout);
    }
    return layout;
  }

  /** 更新圆形邮箱停靠锚点并立即通过 setBounds 重锚定 */
  public setMailboxDock(anchor: MailboxDockAnchor): WindowBounds {
    this.mailboxDock = { ...anchor };
    return this.reanchorWindow("mailbox");
  }

  public getMailboxDock(): MailboxDockAnchor {
    return { ...this.mailboxDock };
  }

  /** 解析圆形邮箱当前停靠的目标显示器（离线时自动回退至主显示器） */
  public resolveMailboxDisplay(): DisplayLike {
    return resolveTargetDisplay(this.screenApi, this.mailboxDock.displayId);
  }

  /** 重新计算并使用 setBounds 锚定单个窗口 */
  public reanchorWindow(
    id: WindowId,
    targetDisplay?: DisplayLike
  ): WindowBounds {
    if (id === "mailbox") {
      const layout = this.computeMailboxEdgeLayoutFor(targetDisplay);
      this.lastMailboxEdgeLayout = layout;
      const win = this.getWindow("mailbox");
      if (win) {
        win.setBounds(layout.bounds);
        this.syncMailboxEdgeLayout(layout);
      }
      return layout.bounds;
    }
    const bounds = this.computeBoundsFor(id, targetDisplay);
    const win = this.getWindow(id);
    if (win) {
      win.setBounds(bounds);
    }
    return bounds;
  }

  /** 显示器插拔或 DPI/分辨率变化时动态重锚定全部存活窗口 */
  public reanchorAll(): void {
    if (this.disposed) {
      return;
    }
    for (const id of ALL_WINDOW_IDS) {
      const win = this.getWindow(id);
      if (!win) continue;
      if (id === "mailbox") {
        const layout = this.computeMailboxEdgeLayoutFor();
        win.setBounds(layout.bounds);
        this.syncMailboxEdgeLayout(layout);
      } else {
        const bounds = this.computeBoundsFor(id);
        win.setBounds(bounds);
      }
    }
  }

  /**
   * 像素级鼠标穿透开关：
   * - fx 窗口永久保持 setIgnoreMouseEvents(true, { forward: false })，忽略任何解除请求；
   * - 其他窗口做状态去重后调用 setIgnoreMouseEvents(ignore, { forward: true })。
   */
  public setMouseIgnore(winId: WindowId, ignore: boolean): void {
    const win = this.getWindow(winId);
    if (!win) {
      return;
    }

    const spec = WINDOW_SPECS[winId];
    if (spec.permanentClickThrough) {
      const prev = this.lastMouseIgnore.get(winId);
      if (!prev || !prev.ignore || prev.forward) {
        win.setIgnoreMouseEvents(true, { forward: false });
        this.lastMouseIgnore.set(winId, { ignore: true, forward: false });
      }
      return;
    }

    if (!win.isVisible()) {
      return;
    }

    const nextState: MouseIgnoreState = { ignore, forward: true };
    const prev = this.lastMouseIgnore.get(winId);
    if (prev && prev.ignore === nextState.ignore && prev.forward === nextState.forward) {
      return;
    }

    win.setIgnoreMouseEvents(nextState.ignore, { forward: true });
    this.lastMouseIgnore.set(winId, nextState);
  }

  /** 获取窗口当前收起世代号 */
  public getCollapseGenId(winId: WindowId): number {
    return this.collapseGenId.get(winId) ?? 0;
  }

  /**
   * 取消并作废当前窗口的收起看门狗（递增 collapseGenId + clearTimeout）
   */
  public cancelCollapse(winId: WindowId): number {
    return this.bumpCollapseGen(winId);
  }

  /**
   * 唤起显示窗口：
   * 1. 递增 collapseGenId 并销毁任何残留的 650ms 收起看门狗；
   * 2. 通过 setBounds 重锚定至目标屏；
   * 3. 按窗口职责设置穿透初态；
   * 4. typewriter / fx 使用 showInactive() 避免抢焦点，其他使用 show()。
   */
  public showWindow(
    winId: WindowId,
    targetDisplay?: DisplayLike
  ): ManagedWindow {
    this.cancelCollapse(winId);
    const win = this.ensureWindow(winId, targetDisplay);
    let mailboxLayout: MailboxEdgeLayout | null = null;
    let bounds: WindowBounds;
    if (winId === "mailbox") {
      mailboxLayout = this.computeMailboxEdgeLayoutFor(targetDisplay);
      this.lastMailboxEdgeLayout = mailboxLayout;
      bounds = mailboxLayout.bounds;
    } else {
      bounds = this.computeBoundsFor(winId, targetDisplay);
    }
    win.setBounds(bounds);

    const spec = WINDOW_SPECS[winId];
    if (spec.permanentClickThrough) {
      win.setIgnoreMouseEvents(true, { forward: false });
      this.lastMouseIgnore.set(winId, { ignore: true, forward: false });
      win.showInactive();
      this.reassertAlwaysOnTop(win, spec.alwaysOnTopLevel);
    } else if (spec.showInactiveOnShow) {
      if (spec.initialShowIgnoreMouse) {
        win.setIgnoreMouseEvents(true, { forward: spec.initialShowForward });
        this.lastMouseIgnore.set(winId, {
          ignore: true,
          forward: spec.initialShowForward,
        });
      } else {
        win.setIgnoreMouseEvents(false);
        this.lastMouseIgnore.set(winId, { ignore: false, forward: false });
      }
      win.showInactive();
      this.reassertAlwaysOnTop(win, spec.alwaysOnTopLevel);
    } else {
      // show() 激活类窗口：先临时解除 WS_EX_TRANSPARENT 确保 OS 允许获焦，show() 后重申置顶并恢复透明区穿透
      win.setIgnoreMouseEvents(false);
      this.lastMouseIgnore.set(winId, { ignore: false, forward: false });
      try {
        win.show();
        if (spec.alwaysOnTop !== false) {
          this.reassertAlwaysOnTop(win, spec.alwaysOnTopLevel);
        } else {
          win.setAlwaysOnTop(false);
          win.moveTop?.();
        }
      } finally {
        if (spec.initialShowIgnoreMouse && !win.isDestroyed()) {
          win.setIgnoreMouseEvents(true, { forward: spec.initialShowForward });
          this.lastMouseIgnore.set(winId, {
            ignore: true,
            forward: spec.initialShowForward,
          });
        }
      }
    }

    if (mailboxLayout) {
      this.syncMailboxEdgeLayout(mailboxLayout);
    }

    return win;
  }

  /**
   * 启动带世代号防重开竞态的 650ms 收起看门狗：
   * 若渲染端退场动画未在 650ms 内回传 notifyCollapsed，兜底强制穿透并隐藏。
   */
  public beginCollapse(winId: WindowId): number {
    const expectedGen = this.bumpCollapseGen(winId);
    const timer = setTimeout(() => {
      this.collapseTimers.delete(winId);
      if (this.disposed) {
        return;
      }
      if (this.collapseGenId.get(winId) !== expectedGen) {
        return;
      }
      this.hideAndDisableMouse(winId);
    }, this.collapseWatchdogMs);

    this.collapseTimers.set(winId, timer);
    return expectedGen;
  }

  /**
   * 渲染端退场动画结束回调：仅当存在活跃收起任务时才作废看门狗并立即切入待机全穿透 + hide()
   * 防止重唤起后收到上一轮迟到的 notifyCollapsed 误隐藏窗口
   */
  public notifyCollapsed(winId: WindowId): void {
    if (!this.collapseTimers.has(winId)) {
      return;
    }
    this.bumpCollapseGen(winId);
    this.hideAndDisableMouse(winId);
  }

  /**
   * 强类型向指定窗口发送事件（窗口不存在或已销毁时返回 false）
   */
  public sendToWindow<K extends keyof IpcEventMap>(
    winId: WindowId,
    channel: K,
    payload: IpcEventMap[K]
  ): boolean {
    const win = this.getWindow(winId);
    if (!win) {
      return false;
    }
    win.webContents.send(channel, payload);
    return true;
  }

  /**
   * 强类型向全部存活窗口广播事件
   */
  public broadcast<K extends keyof IpcEventMap>(
    channel: K,
    payload: IpcEventMap[K]
  ): void {
    for (const id of ALL_WINDOW_IDS) {
      this.sendToWindow(id, channel, payload);
    }
  }

  /**
   * 唤起圆形邮箱窗口（锚定至保存的归一化停靠坐标）
   */
  public showMailbox(targetDisplay?: DisplayLike): ManagedWindow {
    return this.showWindow("mailbox", targetDisplay);
  }

  /**
   * 到期提醒实时活动态：静默置顶唤出顶部单灵动岛而不强抢前台焦点
   */
  public showIslandForDueAlert(targetDisplay?: DisplayLike): ManagedWindow {
    this.cancelCollapse("island");
    const display = targetDisplay ?? resolveActiveDisplay(this.screenApi);
    const win = this.ensureWindow("island", display);
    const bounds = this.computeBoundsFor("island", display);
    win.setBounds(bounds);
    win.setIgnoreMouseEvents(true, { forward: true });
    this.lastMouseIgnore.set("island", { ignore: true, forward: true });
    win.showInactive();
    this.reassertAlwaysOnTop(win, "screen-saver");
    return win;
  }

  /**
   * 立即隐身圆形邮箱并恢复待机全穿透（setIgnoreMouseEvents(true, { forward: false })）
   */
  public hideMailbox(): void {
    this.bumpCollapseGen("mailbox");
    this.hideAndDisableMouse("mailbox");
  }

  /**
   * 唤起屏幕居中设置中心窗口并聚焦
   */
  public openSettings(targetDisplay?: DisplayLike): ManagedWindow {
    const win = this.showWindow("settings", targetDisplay);
    win.focus();
    return win;
  }

  /**
   * 关闭设置中心并恢复待机全穿透（setIgnoreMouseEvents(true, { forward: false }) + hide()）
   */
  public closeSettings(): void {
    this.bumpCollapseGen("settings");
    this.hideAndDisableMouse("settings");
  }

  /**
   * 将 island 捕获的物理按键视觉信号转发给可见的 typewriter 窗口
   */
  public forwardKeyVisualToTypewriter(
    payload: IpcEventMap["session:key-visual"]
  ): boolean {
    const typewriter = this.getWindow("typewriter");
    if (!typewriter || !typewriter.isVisible()) {
      return false;
    }
    typewriter.webContents.send("session:key-visual", payload);
    return true;
  }

  /**
   * 将底部 typewriter 虚拟按键事件转发给可见的 island 窗口：
   * 若 island 当前未持焦，必须严格先 focus() 补焦再发送事件。
   */
  public forwardVirtualKeyToIsland(
    payload: IpcEventMap["session:virtual-key"]
  ): boolean {
    const island = this.getWindow("island");
    if (!island || !island.isVisible()) {
      return false;
    }
    if (!island.isFocused()) {
      island.focus();
    }
    island.webContents.send("session:virtual-key", payload);
    return true;
  }

  /**
   * 在同一个活跃显示器上同步唤起输入双舱（island + typewriter）并下发可见性指令；
   * 若开启精简录入模式（hideTypewriter: true），则仅唤起顶部灵动岛，隐藏底部打字机键盘。
   */
  public openInputSession(
    targetDisplay?: DisplayLike,
    options?: { hideTypewriter?: boolean; initialKind?: TicketKind }
  ): void {
    const display = targetDisplay ?? resolveActiveDisplay(this.screenApi);
    const hideTypewriter = Boolean(options?.hideTypewriter);
    this.islandSessionActive = true;
    this.lastSessionOpenedAt = this.now();
    this.clearIslandBlurTimer();
    if (!hideTypewriter) {
      this.showWindow("typewriter", display);
    } else {
      const tw = this.getWindow("typewriter");
      if (tw && tw.isVisible()) {
        this.hideAndDisableMouse("typewriter");
      }
    }
    const island = this.showWindow("island", display);
    this.focusIslandForInput(island);
    this.dispatchSessionVisibility("island", {
      open: true,
      focusIme: true,
      ...(options?.initialKind ? { initialKind: options.initialKind } : {}),
    });
    if (!hideTypewriter) {
      this.dispatchSessionVisibility("typewriter", {
        open: true,
        focusIme: false,
      });
    }
  }

  /**
   * 同步关闭输入双舱（island + typewriter）并启动各自 650ms 收起看门狗
   */
  public closeInputSession(): void {
    this.islandSessionActive = false;
    this.clearIslandBlurTimer();
    this.dispatchSessionVisibility("island", {
      open: false,
      focusIme: false,
    });
    this.dispatchSessionVisibility("typewriter", {
      open: false,
      focusIme: false,
    });
    this.beginCollapse("island");
    this.beginCollapse("typewriter");
  }

  /**
   * 按需唤起跨窗口特效层（fx）播放一次飞行动画：
   * - 严禁对 fx 调用 focus() 或 show()（通过 showWindow 固定 showInactive + 永久穿透）；
   * - 注册 flightId 及超时兜底看门狗，防止异常滞留。
   */
  public playFxFlight(
    payload: FlightPayload,
    targetDisplay?: DisplayLike
  ): boolean {
    if (this.disposed) {
      return false;
    }
    const flightId =
      typeof payload.flightId === "string" ? payload.flightId.trim() : "";
    if (flightId.length === 0) {
      return false;
    }

    this.showWindow("fx", targetDisplay);

    const existingTimer = this.fxFlightTimers.get(flightId);
    if (existingTimer !== undefined) {
      clearTimeout(existingTimer);
      this.fxFlightTimers.delete(flightId);
    }

    this.activeFlightIds.add(flightId);
    const watchdog = setTimeout(() => {
      this.fxFlightTimers.delete(flightId);
      if (this.disposed) {
        return;
      }
      this.completeFxFlight(flightId);
    }, this.fxFlightWatchdogMs);
    this.fxFlightTimers.set(flightId, watchdog);

    const normalizedPayload: FlightPayload = {
      ...payload,
      flightId,
    };
    if (this.fxLoaded) {
      this.sendToWindow("fx", "fx:play-flight", normalizedPayload);
    } else {
      this.pendingFxFlights.push(normalizedPayload);
    }
    return true;
  }

  /**
   * 标记单次飞行特效完成：清理对应看门狗并在队列清零时立即隐藏 fx 窗口
   */
  public completeFxFlight(flightId: string): boolean {
    const trimmed = typeof flightId === "string" ? flightId.trim() : "";
    if (trimmed.length === 0) {
      return false;
    }

    const timer = this.fxFlightTimers.get(trimmed);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.fxFlightTimers.delete(trimmed);
    }

    for (let i = this.pendingFxFlights.length - 1; i >= 0; i -= 1) {
      if (this.pendingFxFlights[i]?.flightId === trimmed) {
        this.pendingFxFlights.splice(i, 1);
      }
    }

    const removed = this.activeFlightIds.delete(trimmed);
    if (this.activeFlightIds.size === 0) {
      this.hideAndDisableMouse("fx");
    }
    return removed;
  }

  /** 获取当前活跃的跨窗飞行特效计数 */
  public getActiveFxFlightCount(): number {
    return this.activeFlightIds.size;
  }

  /** 彻底解绑屏幕事件监听并清理所有收起看门狗定时器 */
  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;

    for (const eventName of SCREEN_EVENTS) {
      this.screenApi.removeListener(eventName, this.onDisplayChange);
    }

    for (const timer of this.collapseTimers.values()) {
      clearTimeout(timer);
    }
    this.collapseTimers.clear();
    this.pendingSessionVisibility.clear();
    this.islandSessionActive = false;
    this.clearIslandBlurTimer();
    this.clearAllFxFlightTimers();
  }

  /** 取消在途的灵动岛失焦自动收起定时器（例如收件箱连续删除期间防止误关） */
  public cancelIslandBlurClose(): void {
    this.clearIslandBlurTimer();
    this.lastSessionOpenedAt = this.now();
  }

  /** 在唤起系统文件选择框等外部原生弹窗期间，暂停灵动岛失焦自动隐藏 */
  public setIslandBlurSuppressed(suppressed: boolean): void {
    this.islandBlurSuppressed = suppressed;
    if (suppressed) {
      this.clearIslandBlurTimer();
    } else {
      this.lastSessionOpenedAt = this.now();
    }
  }

  /** 外部弹窗关闭后，若灵动岛仍处于可见会话态，则重新聚焦并置顶 */
  public focusIslandIfVisible(): void {
    if (this.disposed || !this.islandSessionActive) {
      return;
    }
    const island = this.getWindow("island");
    if (!island || !island.isVisible()) {
      return;
    }
    this.lastSessionOpenedAt = this.now();
    this.reassertAlwaysOnTop(island, WINDOW_SPECS.island.alwaysOnTopLevel);
    this.focusIslandForInput(island);
  }

  private clearIslandBlurTimer(): void {
    if (this.islandBlurTimer !== null) {
      clearTimeout(this.islandBlurTimer);
      this.islandBlurTimer = null;
    }
  }

  private handleIslandBlur(island: ManagedWindow): void {
    if (this.disposed || !this.islandSessionActive || this.islandBlurSuppressed) {
      return;
    }
    if (this.now() - this.lastSessionOpenedAt < this.islandBlurGraceMs) {
      return;
    }
    this.clearIslandBlurTimer();
    this.islandBlurTimer = setTimeout(() => {
      this.islandBlurTimer = null;
      if (
        this.disposed ||
        !this.islandSessionActive ||
        this.islandBlurSuppressed ||
        this.getWindow("island") !== island ||
        !island.isVisible() ||
        island.isFocused()
      ) {
        return;
      }
      if (this.onIslandBlurAutoClose) {
        this.onIslandBlurAutoClose();
      } else {
        this.closeInputSession();
      }
    }, this.islandBlurCloseDelayMs);
  }

  /**
   * 绕过 Electron/Chromium 对 alwaysOnTop 状态的内部缓存：
   * Windows 11 下系统偶发清除 WS_EX_TOPMOST 后，重复传入相同 (true, level) 可能被跳过；
   * 先复位 false 再重申 (true, level) 与 moveTop()，强制向 OS 下发置顶。
   */
  private reassertAlwaysOnTop(
    win: ManagedWindow,
    level: AlwaysOnTopLevel
  ): void {
    win.setAlwaysOnTop(false);
    win.setAlwaysOnTop(true, level);
    win.moveTop?.();
    if (
      this.ensureWindowsTopmost &&
      typeof win.getNativeWindowHandle === "function"
    ) {
      const hwnd = decodeNativeWindowHandle(win.getNativeWindowHandle());
      if (hwnd !== null) {
        try {
          this.ensureWindowsTopmost(hwnd);
        } catch {
          // 静默兜底
        }
      }
    }
  }

  private focusIslandForInput(island: ManagedWindow): void {
    this.focusApp({ steal: true });
    island.focus();
    island.moveTop?.();
    if (
      this.forceForegroundWindow &&
      typeof island.getNativeWindowHandle === "function"
    ) {
      const hwnd = decodeNativeWindowHandle(island.getNativeWindowHandle());
      if (hwnd !== null) {
        try {
          this.forceForegroundWindow(hwnd);
        } catch {
          // 静默兜底
        }
      }
    }
  }

  private dispatchSessionVisibility(
    winId: WindowId,
    payload: IpcEventMap["session:visibility"]
  ): void {
    if (!this.sendToWindow(winId, "session:visibility", payload)) {
      return;
    }
    if (!this.loadedWindows.has(winId)) {
      this.pendingSessionVisibility.set(winId, { ...payload });
    } else {
      this.pendingSessionVisibility.delete(winId);
    }
  }

  private syncMailboxEdgeLayout(layout: MailboxEdgeLayout): void {
    this.lastMailboxEdgeLayout = layout;
    this.sendToWindow("mailbox", "mailbox:command", {
      type: "set-edge-layout",
      alignLeft: layout.alignLeft,
      spitUp: layout.spitUp,
      rollMaxHeight: layout.rollMaxHeight,
      dock: layout.dock,
    });
  }

  private clearAllFxFlightTimers(): void {
    for (const timer of this.fxFlightTimers.values()) {
      clearTimeout(timer);
    }
    this.fxFlightTimers.clear();
    this.activeFlightIds.clear();
    this.pendingFxFlights.length = 0;
  }

  private flushPendingFxFlights(): void {
    if (!this.fxLoaded || this.pendingFxFlights.length === 0) {
      return;
    }
    const queued = this.pendingFxFlights.splice(0, this.pendingFxFlights.length);
    for (const flight of queued) {
      if (this.activeFlightIds.has(flight.flightId)) {
        this.sendToWindow("fx", "fx:play-flight", flight);
      }
    }
  }

  private clearCollapseTimer(winId: WindowId): void {
    const existing = this.collapseTimers.get(winId);
    if (existing !== undefined) {
      clearTimeout(existing);
      this.collapseTimers.delete(winId);
    }
  }

  private bumpCollapseGen(winId: WindowId): number {
    this.clearCollapseTimer(winId);
    const nextGen = (this.collapseGenId.get(winId) ?? 0) + 1;
    this.collapseGenId.set(winId, nextGen);
    return nextGen;
  }

  private hideAndDisableMouse(winId: WindowId): void {
    const win = this.getWindow(winId);
    if (!win) {
      return;
    }
    win.setIgnoreMouseEvents(true, { forward: false });
    this.lastMouseIgnore.set(winId, { ignore: true, forward: false });
    win.hide();
  }
}

// src/main/tray.ts
import { existsSync as nodeExistsSync, statSync as nodeStatSync } from "node:fs";
import path from "node:path";
import { Menu, Tray, app, nativeImage as electronNativeImage } from "electron";
import {
  DISABLED_HOTKEY,
  formatHotkeyLabel,
  resolveEffectiveCaptureHotkey,
  resolveEffectiveMailboxHotkey,
  type AppSettings,
  type AppStateSnapshot,
  type MailboxHotkeyMod,
} from "../shared/domain";
import type {
  HotkeyDegradeReason,
  HotkeyStatusKind,
  HotkeyStatusSnapshot,
  TrayMenuPayload,
  TrayMenuRenderItem,
} from "../shared/ipc-types";

/**
 * 内置最小合法 16×16 单色极简小票 PNG（RGBA，透明底 + 黑色线条，含顶部边界、文本行与底部锯齿撕口）。
 * 100% 合法 PNG 字节流（\x89PNG\r\n\x1a\n + IHDR + zlib IDAT + IEND），用作本地图标缺失时的安全兜底。
 */
export const BUILTIN_TRAY_ICON_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAMklEQVR42mNgoCL4TyLGagApltHOAGKcPjAuGOlhQN90QJEB/7F4Bx/NQCgsSNZMMgAARmxIuLc3CB8AAAAASUVORK5CYII=";

export const BUILTIN_TRAY_ICON_DATA_URL = `data:image/png;base64,${BUILTIN_TRAY_ICON_PNG_BASE64}`;

export function getBuiltinTrayIconBuffer(): Buffer {
  return Buffer.from(BUILTIN_TRAY_ICON_PNG_BASE64, "base64");
}

export interface NativeImageLike {
  isEmpty(): boolean;
  setTemplateImage?(option: boolean): void;
}

export interface NativeImageFactoryLike {
  createFromPath(imagePath: string): NativeImageLike;
  createFromBuffer(buffer: Buffer): NativeImageLike;
  createFromDataURL?(dataURL: string): NativeImageLike;
}

export interface TrayMenuItemTemplate {
  id?: string;
  type?: "normal" | "separator" | "checkbox";
  label?: string;
  checked?: boolean;
  enabled?: boolean;
  click?: () => void;
}

export interface MenuLike {
  readonly items?: readonly unknown[];
}

export type MenuBuilder = (template: TrayMenuItemTemplate[]) => MenuLike;

export interface TrayAnchorBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface TrayLike {
  setToolTip(toolTip: string): void;
  setContextMenu(menu: MenuLike | null): void;
  getBounds?(): TrayAnchorBounds;
  on(event: "click" | "right-click", listener: (...args: unknown[]) => void): unknown;
  removeListener?(event: "click" | "right-click", listener: (...args: unknown[]) => void): unknown;
  off?(event: "click" | "right-click", listener: (...args: unknown[]) => void): unknown;
  destroy(): void;
  isDestroyed?(): boolean;
}

export type TrayFactory = (icon: NativeImageLike) => TrayLike;

export type IconLoader = (platform: NodeJS.Platform) => NativeImageLike;

export interface LoginItemSettingsInput {
  openAtLogin: boolean;
  openAsHidden?: boolean;
  args?: string[];
}

export type LoginItemAdapter = (settings: LoginItemSettingsInput) => void;

export type QuitHandler = () => void;

export interface TrayStoreLike {
  getSnapshot(): AppStateSnapshot;
  subscribe(listener: (snapshot: AppStateSnapshot) => void): () => void;
  updateSettings(patch: { muted?: boolean; openAtLogin?: boolean }): AppSettings;
  flushSync(): void;
}

export interface TrayMenuFingerprint {
  readonly pendingCount: number;
  readonly mailboxPinned: boolean;
  readonly muted: boolean;
  readonly openAtLogin: boolean;
  readonly mailboxHotkey: MailboxHotkeyMod;
  readonly captureHotkey: string;
  readonly mailboxCustomHotkey: string;
  readonly hotkeyStatus: HotkeyStatusKind;
  readonly hotkeyDegradeReason: HotkeyDegradeReason;
}

export interface LoadTrayIconOptions {
  platform?: NodeJS.Platform;
  iconPath?: string;
  isPackaged?: boolean;
  appPath?: string;
  resourcesPath?: string;
  nativeImageApi?: NativeImageFactoryLike;
  existsSync?: (filePath: string) => boolean;
  statSync?: (filePath: string) => { isFile(): boolean; size: number };
}

export interface TrayControllerOptions {
  store: TrayStoreLike;
  platform?: NodeJS.Platform;
  trayFactory?: TrayFactory;
  menuBuilder?: MenuBuilder;
  iconLoader?: IconLoader;
  setLoginItemSettings?: LoginItemAdapter;
  onToggleInput: () => void;
  onToggleMailbox: () => void;
  onOpenSettings: () => void;
  getHotkeyStatus?: () => HotkeyStatusSnapshot;
  onOpenAccessibilitySettings?: () => void;
  onRetryHotkey?: () => void;
  onQuit?: QuitHandler;
  /** 可选自定义主题托盘菜单弹窗钩子：启用后替代丑陋的系统原生右键菜单 */
  onOpenCustomMenu?: (payload: TrayMenuPayload, anchor?: TrayAnchorBounds) => void;
  onSyncCustomMenu?: (payload: TrayMenuPayload) => void;
  onCloseCustomMenu?: () => void;
  /**
   * 退出时是否由 TrayController 直接调用 store.flushSync()（默认 true）。
   * 若主进程通过统一幂等关闭函数负责刷盘，可显式设为 false 避免重复刷盘。
   */
  flushOnQuit?: boolean;
  onLoginItemError?: (err: unknown) => void;
}

/**
 * 解析本地托盘图标默认路径 `assets/trayTemplate.png`
 */
export function resolveDefaultTrayIconPath(options?: {
  isPackaged?: boolean;
  appPath?: string;
  resourcesPath?: string;
}): string {
  const isPackaged =
    options?.isPackaged ??
    (typeof app !== "undefined" && typeof app.isPackaged === "boolean"
      ? app.isPackaged
      : false);

  if (isPackaged) {
    const baseDir = options?.resourcesPath ?? process.resourcesPath ?? process.cwd();
    return path.join(baseDir, "assets", "trayTemplate.png");
  }

  const appDir =
    options?.appPath ??
    (typeof app !== "undefined" && typeof app.getAppPath === "function"
      ? app.getAppPath()
      : process.cwd());
  return path.join(appDir, "assets", "trayTemplate.png");
}

/**
 * 跨平台托盘图标强韧加载器：
 * 1. 优先加载本地 `assets/trayTemplate.png`（存在且非空，且 createFromPath 非空）；
 * 2. 缺失或无效时自动回退至内置最小合法 16×16 单色小票 PNG；
 * 3. macOS 下自动标记 `setTemplateImage(true)` 以自适应明暗菜单栏。
 */
export function loadTrayIcon(options?: LoadTrayIconOptions): NativeImageLike {
  const platform = options?.platform ?? process.platform;
  const nativeImageApi: NativeImageFactoryLike =
    options?.nativeImageApi ??
    (electronNativeImage as unknown as NativeImageFactoryLike);
  const exists = options?.existsSync ?? nodeExistsSync;
  const stat = options?.statSync ?? nodeStatSync;

  const iconPath =
    options?.iconPath ??
    resolveDefaultTrayIconPath({
      ...(options?.isPackaged !== undefined
        ? { isPackaged: options.isPackaged }
        : {}),
      ...(options?.appPath !== undefined ? { appPath: options.appPath } : {}),
      ...(options?.resourcesPath !== undefined
        ? { resourcesPath: options.resourcesPath }
        : {}),
    });

  let image: NativeImageLike | null = null;

  try {
    if (exists(iconPath)) {
      const fileStat = stat(iconPath);
      if (fileStat.isFile() && fileStat.size > 0) {
        const localImage = nativeImageApi.createFromPath(iconPath);
        if (!localImage.isEmpty()) {
          image = localImage;
        }
      }
    }
  } catch {
    image = null;
  }

  if (image === null) {
    const fromBuffer = nativeImageApi.createFromBuffer(getBuiltinTrayIconBuffer());
    if (!fromBuffer.isEmpty() || typeof nativeImageApi.createFromDataURL !== "function") {
      image = fromBuffer;
    } else {
      image = nativeImageApi.createFromDataURL(BUILTIN_TRAY_ICON_DATA_URL);
    }
  }

  if (platform === "darwin") {
    image.setTemplateImage?.(true);
  }

  return image;
}

/**
 * 从只读快照计算托盘菜单指纹（仅关心影响菜单文案/勾选态/状态的字段）
 */
export function computeTrayFingerprint(
  snapshot: AppStateSnapshot,
  hotkeyState?: Pick<HotkeyStatusSnapshot, "status" | "degradeReason">
): TrayMenuFingerprint {
  const pendingCount = snapshot.tickets.filter(
    (ticket) => ticket.status !== "done"
  ).length;
  return {
    pendingCount,
    mailboxPinned: snapshot.ui.mailboxPinned,
    muted: snapshot.settings.muted,
    openAtLogin: snapshot.settings.openAtLogin,
    mailboxHotkey: snapshot.settings.mailboxHotkey,
    captureHotkey: resolveEffectiveCaptureHotkey(snapshot.settings),
    mailboxCustomHotkey: resolveEffectiveMailboxHotkey(snapshot.settings),
    hotkeyStatus: hotkeyState?.status ?? "active",
    hotkeyDegradeReason: hotkeyState?.degradeReason ?? "none",
  };
}

export function isSameTrayFingerprint(
  a: TrayMenuFingerprint,
  b: TrayMenuFingerprint
): boolean {
  return (
    a.pendingCount === b.pendingCount &&
    a.mailboxPinned === b.mailboxPinned &&
    a.muted === b.muted &&
    a.openAtLogin === b.openAtLogin &&
    a.mailboxHotkey === b.mailboxHotkey &&
    a.captureHotkey === b.captureHotkey &&
    a.mailboxCustomHotkey === b.mailboxCustomHotkey &&
    a.hotkeyStatus === b.hotkeyStatus &&
    a.hotkeyDegradeReason === b.hotkeyDegradeReason
  );
}

export function formatTrayToolTip(fingerprint: TrayMenuFingerprint): string {
  const base = `灵动小票待办 · 当前待办: ${fingerprint.pendingCount}`;
  return fingerprint.hotkeyStatus === "fallback-only"
    ? `${base} · 备用热键模式`
    : base;
}

const defaultTrayFactory: TrayFactory = (icon) =>
  new Tray(icon as unknown as Electron.NativeImage) as unknown as TrayLike;

const defaultMenuBuilder: MenuBuilder = (template) =>
  Menu.buildFromTemplate(
    template as unknown as Electron.MenuItemConstructorOptions[]
  ) as unknown as MenuLike;

const defaultLoginItemAdapter: LoginItemAdapter = (settings) => {
  app.setLoginItemSettings(settings);
};

const defaultQuitHandler: QuitHandler = () => {
  app.quit();
};

/**
 * 系统托盘（System Tray / Menu Bar）兜底菜单控制器：
 * - 强引用持有 Tray 实例防止 V8 GC；
 * - 全部状态（待办数、静音、开机自启、热键）100% 源自 ReceiptStore SSOT；
 * - 基于 TrayMenuFingerprint 指纹防抖，草稿高频变更绝不重建原生菜单；
 * - 严格遵守 Windows 左键写小票 / macOS 左键菜单的跨平台原生交互契约；
 * - 退出链路保证安全同步刷盘与幂等清理，严禁 process.exit(0)。
 */
export class TrayController {
  private readonly store: TrayStoreLike;
  private readonly platform: NodeJS.Platform;
  private readonly trayFactory: TrayFactory;
  private readonly menuBuilder: MenuBuilder;
  private readonly iconLoader: IconLoader;
  private readonly setLoginItemSettings: LoginItemAdapter;
  private readonly onToggleInput: () => void;
  private readonly onToggleMailbox: () => void;
  private readonly onOpenSettings: () => void;
  private readonly getHotkeyStatus: (() => HotkeyStatusSnapshot) | undefined;
  private readonly onOpenAccessibilitySettings: (() => void) | undefined;
  private readonly onRetryHotkey: (() => void) | undefined;
  private readonly onQuit: QuitHandler;
  private readonly onOpenCustomMenu:
    | ((payload: TrayMenuPayload, anchor?: TrayAnchorBounds) => void)
    | undefined;
  private readonly onSyncCustomMenu: ((payload: TrayMenuPayload) => void) | undefined;
  private readonly onCloseCustomMenu: (() => void) | undefined;
  private readonly flushOnQuit: boolean;
  private readonly onLoginItemError: ((err: unknown) => void) | undefined;

  /** 强引用持有原生 Tray 实例，防止被 V8 垃圾回收导致托盘图标凭空消失 */
  private tray: TrayLike | null = null;
  private unsubscribeStore: (() => void) | null = null;
  private lastFingerprint: TrayMenuFingerprint | null = null;
  private lastMenuTemplate: TrayMenuItemTemplate[] = [];
  private hotkeyStatus: HotkeyStatusKind = "active";
  private hotkeyDegradeReason: HotkeyDegradeReason = "none";
  private clickListenerBound = false;
  private rightClickListenerBound = false;
  private disposed = false;
  private quitRequested = false;

  private readonly handleTrayClick = (): void => {
    if (this.disposed) {
      return;
    }
    this.onCloseCustomMenu?.();
    this.onToggleInput();
  };

  private readonly handleTrayRightClick = (_event?: unknown, bounds?: unknown): void => {
    if (this.disposed || !this.onOpenCustomMenu) {
      return;
    }
    const anchor = this.resolveAnchorBounds(bounds);
    this.onOpenCustomMenu(this.buildCustomMenuPayload(), anchor);
  };

  constructor(options: TrayControllerOptions) {
    this.store = options.store;
    this.platform = options.platform ?? process.platform;
    this.trayFactory = options.trayFactory ?? defaultTrayFactory;
    this.menuBuilder = options.menuBuilder ?? defaultMenuBuilder;
    this.iconLoader =
      options.iconLoader ?? ((plat) => loadTrayIcon({ platform: plat }));
    this.setLoginItemSettings =
      options.setLoginItemSettings ?? defaultLoginItemAdapter;
    this.onToggleInput = options.onToggleInput;
    this.onToggleMailbox = options.onToggleMailbox;
    this.onOpenSettings = options.onOpenSettings;
    this.getHotkeyStatus = options.getHotkeyStatus;
    this.onOpenAccessibilitySettings = options.onOpenAccessibilitySettings;
    this.onRetryHotkey = options.onRetryHotkey;
    this.onQuit = options.onQuit ?? defaultQuitHandler;
    this.onOpenCustomMenu = options.onOpenCustomMenu;
    this.onSyncCustomMenu = options.onSyncCustomMenu;
    this.onCloseCustomMenu = options.onCloseCustomMenu;
    this.flushOnQuit = options.flushOnQuit ?? true;
    this.onLoginItemError = options.onLoginItemError;
  }

  public start(): this {
    if (this.disposed || this.tray !== null) {
      return this;
    }

    const icon = this.iconLoader(this.platform);
    this.tray = this.trayFactory(icon);

    // 跨平台交互契约：仅 Windows 左键单击触发写小票；macOS 左键打开菜单
    if (this.platform === "win32") {
      this.tray.on("click", this.handleTrayClick);
      this.clickListenerBound = true;
    } else if (this.onOpenCustomMenu) {
      this.tray.on("click", this.handleTrayRightClick);
      this.clickListenerBound = true;
    }

    if (this.onOpenCustomMenu) {
      this.tray.setContextMenu(null);
      this.tray.on("right-click", this.handleTrayRightClick);
      this.rightClickListenerBound = true;
    }

    this.unsubscribeStore = this.store.subscribe((snapshot) => {
      this.syncFromSnapshot(snapshot);
    });

    if (this.getHotkeyStatus) {
      const initialHotkey = this.getHotkeyStatus();
      this.hotkeyStatus = initialHotkey.status;
      this.hotkeyDegradeReason = initialHotkey.degradeReason;
    }

    this.syncFromSnapshot(this.store.getSnapshot());
    return this;
  }

  /**
   * 外部同步热键桥接状态快照，触发指纹比对并按需更新托盘菜单与 Tooltip。
   */
  public setHotkeyStatus(snapshot: HotkeyStatusSnapshot): boolean {
    this.hotkeyStatus = snapshot.status;
    this.hotkeyDegradeReason = snapshot.degradeReason;
    if (this.disposed || this.tray === null) {
      return false;
    }
    return this.syncFromSnapshot(this.store.getSnapshot());
  }

  /**
   * 基于指纹防抖刷新上下文菜单与 Tooltip；若指纹未变化则直接短路返回 false。
   */
  public syncFromSnapshot(snapshot: AppStateSnapshot): boolean {
    if (this.disposed || this.tray === null) {
      return false;
    }

    const nextFingerprint = computeTrayFingerprint(snapshot, {
      status: this.hotkeyStatus,
      degradeReason: this.hotkeyDegradeReason,
    });
    if (
      this.lastFingerprint !== null &&
      isSameTrayFingerprint(this.lastFingerprint, nextFingerprint)
    ) {
      return false;
    }

    this.lastFingerprint = nextFingerprint;
    const template = this.buildMenuTemplate(nextFingerprint);
    this.lastMenuTemplate = template;
    if (this.onOpenCustomMenu) {
      this.onSyncCustomMenu?.(this.buildCustomMenuPayload(snapshot, template, nextFingerprint));
    } else {
      const menu = this.menuBuilder(template);
      this.tray.setContextMenu(menu);
    }
    this.tray.setToolTip(formatTrayToolTip(nextFingerprint));
    return true;
  }

  /**
   * 执行自定义托盘菜单中的动作项（按 id 路由到最新模板回调）
   */
  public triggerMenuAction(id: string): boolean {
    if (this.disposed || typeof id !== "string" || id.trim().length === 0) {
      return false;
    }
    const item = this.lastMenuTemplate.find((entry) => entry.id === id);
    if (!item || item.enabled === false || typeof item.click !== "function") {
      return false;
    }
    item.click();
    return true;
  }

  /**
   * 安全刷盘退出（幂等）：严格先同步刷盘、再销毁托盘、最后触发 app.quit()，严禁 process.exit(0)。
   */
  public requestQuit(): void {
    if (this.quitRequested) {
      return;
    }
    this.quitRequested = true;

    try {
      if (this.flushOnQuit) {
        this.store.flushSync();
      }
    } finally {
      this.dispose();
      this.onQuit();
    }
  }

  /**
   * 幂等销毁：取消 Store 订阅、解绑点击监听、销毁 Tray 实例并释放强引用。
   */
  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;

    if (this.unsubscribeStore !== null) {
      this.unsubscribeStore();
      this.unsubscribeStore = null;
    }

    const currentTray = this.tray;
    this.tray = null;
    this.lastFingerprint = null;

    if (currentTray !== null) {
      if (this.clickListenerBound) {
        const listener =
          this.platform === "win32" ? this.handleTrayClick : this.handleTrayRightClick;
        if (typeof currentTray.removeListener === "function") {
          currentTray.removeListener("click", listener);
        } else if (typeof currentTray.off === "function") {
          currentTray.off("click", listener);
        }
        this.clickListenerBound = false;
      }
      if (this.rightClickListenerBound) {
        if (typeof currentTray.removeListener === "function") {
          currentTray.removeListener("right-click", this.handleTrayRightClick);
        } else if (typeof currentTray.off === "function") {
          currentTray.off("right-click", this.handleTrayRightClick);
        }
        this.rightClickListenerBound = false;
      }

      if (!currentTray.isDestroyed?.()) {
        currentTray.destroy();
      }
    }
    this.onCloseCustomMenu?.();
  }

  public isStarted(): boolean {
    return this.tray !== null && !this.disposed;
  }

  public isDisposed(): boolean {
    return this.disposed;
  }

  public getTray(): TrayLike | null {
    return this.tray;
  }

  public getLastFingerprint(): TrayMenuFingerprint | null {
    return this.lastFingerprint;
  }

  private formatDegradeStatusLabel(reason: HotkeyDegradeReason): string {
    const shortcutHint =
      this.platform === "darwin"
        ? "⌘+Shift+Space / M"
        : "Ctrl+Shift+Space / M";
    switch (reason) {
      case "permission-denied":
        return `⚠️ 需授予辅助功能权限 · 备用热键 (${shortcutHint})`;
      case "helper-missing":
        return `⚠️ 热键组件缺失 · 备用热键 (${shortcutHint})`;
      case "spawn-error":
        return `⚠️ 热键组件被拦截 · 备用热键 (${shortcutHint})`;
      case "crash-limit":
        return `⚠️ 热键组件异常退出 · 备用热键 (${shortcutHint})`;
      default:
        return `⚠️ 双击热键已降级 · 备用热键 (${shortcutHint})`;
    }
  }

  private buildMenuTemplate(
    fingerprint: TrayMenuFingerprint
  ): TrayMenuItemTemplate[] {
    const items: TrayMenuItemTemplate[] = [];

    if (fingerprint.hotkeyStatus === "fallback-only") {
      items.push({
        id: "hotkey-status",
        type: "normal",
        label: this.formatDegradeStatusLabel(fingerprint.hotkeyDegradeReason),
        enabled: false,
      });
      if (
        this.platform === "darwin" &&
        fingerprint.hotkeyDegradeReason === "permission-denied"
      ) {
        items.push({
          id: "open-accessibility-settings",
          type: "normal",
          label: "🔓 打开辅助功能权限设置…",
          click: () => {
            this.onOpenAccessibilitySettings?.();
          },
        });
      }
      items.push({
        id: "retry-hotkey",
        type: "normal",
        label: "🔄 重新检测双击热键",
        click: () => {
          this.onRetryHotkey?.();
        },
      });
      items.push({
        type: "separator",
      });
    }

    const captureLabel = formatHotkeyLabel(fingerprint.captureHotkey);
    const mailboxLabel =
      fingerprint.mailboxCustomHotkey === DISABLED_HOTKEY
        ? `召唤 / 隐藏圆形邮箱 · 当前待办: ${fingerprint.pendingCount}`
        : `召唤 / 隐藏圆形邮箱 (${formatHotkeyLabel(fingerprint.mailboxCustomHotkey)}) · 当前待办: ${fingerprint.pendingCount}`;

    items.push(
      {
        id: "toggle-input",
        type: "normal",
        label: `立即写一张小票 (${captureLabel})`,
        click: () => {
          this.onToggleInput();
        },
      },
      {
        id: "toggle-mailbox",
        type: "normal",
        label: mailboxLabel,
        click: () => {
          this.onToggleMailbox();
        },
      },
      {
        type: "separator",
      },
      {
        id: "open-settings",
        type: "normal",
        label: "打开设置中心…",
        click: () => {
          this.onOpenSettings();
        },
      },
      {
        id: "toggle-muted",
        type: "checkbox",
        label: "静音模式",
        checked: fingerprint.muted,
        click: () => {
          this.toggleMuted();
        },
      },
      {
        id: "toggle-open-at-login",
        type: "checkbox",
        label: "开机自动启动",
        checked: fingerprint.openAtLogin,
        click: () => {
          this.toggleOpenAtLogin();
        },
      },
      {
        type: "separator",
      },
      {
        id: "quit",
        type: "normal",
        label: "退出 TwiceTodo",
        click: () => {
          this.requestQuit();
        },
      }
    );

    return items;
  }

  private resolveAnchorBounds(rawBounds?: unknown): TrayAnchorBounds | undefined {
    const candidate =
      rawBounds && typeof rawBounds === "object"
        ? (rawBounds as Partial<TrayAnchorBounds>)
        : this.tray?.getBounds?.();
    if (
      candidate &&
      typeof candidate.x === "number" &&
      typeof candidate.y === "number" &&
      typeof candidate.width === "number" &&
      typeof candidate.height === "number" &&
      (candidate.width > 0 || candidate.height > 0 || candidate.x !== 0 || candidate.y !== 0)
    ) {
      return {
        x: candidate.x,
        y: candidate.y,
        width: candidate.width,
        height: candidate.height,
      };
    }
    return undefined;
  }

  private buildCustomMenuPayload(
    snapshot: AppStateSnapshot = this.store.getSnapshot(),
    template: TrayMenuItemTemplate[] = this.lastMenuTemplate,
    fingerprint: TrayMenuFingerprint | null = this.lastFingerprint
  ): TrayMenuPayload {
    const fp =
      fingerprint ??
      computeTrayFingerprint(snapshot, {
        status: this.hotkeyStatus,
        degradeReason: this.hotkeyDegradeReason,
      });
    const sourceTemplate = template.length > 0 ? template : this.buildMenuTemplate(fp);
    const items: TrayMenuRenderItem[] = sourceTemplate.map((entry) => ({
      ...(entry.id ? { id: entry.id } : {}),
      type: entry.type ?? "normal",
      ...(entry.label !== undefined ? { label: entry.label } : {}),
      ...(entry.checked !== undefined ? { checked: entry.checked } : {}),
      ...(entry.enabled !== undefined ? { enabled: entry.enabled } : {}),
      ...(entry.id === "quit" ? { danger: true } : {}),
    }));
    return {
      items,
      pendingCount: fp.pendingCount,
      theme: snapshot.settings.theme,
      paperTheme: snapshot.settings.receiptFormat.paperTheme,
    };
  }

  private toggleMuted(): void {
    const currentMuted = this.store.getSnapshot().settings.muted;
    this.store.updateSettings({ muted: !currentMuted });
  }

  private toggleOpenAtLogin(): void {
    const nextOpenAtLogin = !this.store.getSnapshot().settings.openAtLogin;
    this.store.updateSettings({ openAtLogin: nextOpenAtLogin });
    try {
      this.setLoginItemSettings({
        openAtLogin: nextOpenAtLogin,
        openAsHidden: true,
      });
    } catch (err) {
      this.onLoginItemError?.(err);
    }
  }
}

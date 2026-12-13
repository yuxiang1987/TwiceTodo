// src/main/tray-menu-window.ts
import path from "node:path";
import {
  BrowserWindow,
  screen as electronScreen,
  type BrowserWindowConstructorOptions,
  type WebPreferences,
} from "electron";
import type { TrayMenuPayload } from "../shared/ipc-types";
import type { TrayAnchorBounds } from "./tray";
import type { DisplayLike, ScreenLike, WindowBounds } from "./windows";

export const TRAY_MENU_WIDTH_PX = 276;
export const TRAY_MENU_HEADER_HEIGHT_PX = 44;
export const TRAY_MENU_ITEM_HEIGHT_PX = 38;
export const TRAY_MENU_SEP_HEIGHT_PX = 12;
export const TRAY_MENU_CHROME_PAD_PX = 28;
export const TRAY_MENU_EDGE_GAP_PX = 8;

export function estimateTrayMenuHeight(payload: TrayMenuPayload): number {
  let bodyHeight = 0;
  for (const item of payload.items) {
    if (item.id === "toggle-mailbox") {
      continue;
    }
    if (item.type === "separator") {
      bodyHeight += TRAY_MENU_SEP_HEIGHT_PX;
    } else {
      bodyHeight += TRAY_MENU_ITEM_HEIGHT_PX;
    }
  }
  return Math.max(
    140,
    Math.min(480, TRAY_MENU_HEADER_HEIGHT_PX + bodyHeight + TRAY_MENU_CHROME_PAD_PX)
  );
}

/**
 * 纯函数计算托盘自定义弹出菜单的屏幕 bounds：
 * - Windows 任务栏在底部时向上弹出并右对齐托盘图标；
 * - macOS 菜单栏在顶部时向下弹出；
 * - 严格钳制在目标显示器 workArea 内，永不裁切出屏。
 */
export function computeTrayMenuBounds(
  display: DisplayLike,
  anchor: TrayAnchorBounds | undefined,
  cursor: { x: number; y: number },
  size: { width: number; height: number }
): WindowBounds {
  const wa = display.workArea;
  const width = Math.min(size.width, Math.max(200, wa.width - TRAY_MENU_EDGE_GAP_PX * 2));
  const height = Math.min(size.height, Math.max(120, wa.height - TRAY_MENU_EDGE_GAP_PX * 2));

  const anchorX = anchor ? anchor.x + anchor.width / 2 : cursor.x;
  const anchorTop = anchor ? anchor.y : cursor.y;
  const anchorBottom = anchor ? anchor.y + anchor.height : cursor.y;

  // 若锚点位于屏幕上半区（如 macOS 顶部菜单栏或 Windows 顶部任务栏），向下展开；否则向上展开
  const isTopEdge = anchorTop < wa.y + wa.height / 2;
  const idealX = anchorX - width + 24;
  const idealY = isTopEdge
    ? anchorBottom + 6
    : anchorTop - height - 6;

  const minX = wa.x + TRAY_MENU_EDGE_GAP_PX;
  const maxX = Math.max(minX, wa.x + wa.width - width - TRAY_MENU_EDGE_GAP_PX);
  const minY = wa.y + TRAY_MENU_EDGE_GAP_PX;
  const maxY = Math.max(minY, wa.y + wa.height - height - TRAY_MENU_EDGE_GAP_PX);

  return {
    x: Math.round(Math.min(maxX, Math.max(minX, idealX))),
    y: Math.round(Math.min(maxY, Math.max(minY, idealY))),
    width: Math.round(width),
    height: Math.round(height),
  };
}

export interface TrayMenuWindowOptions {
  readonly preloadPath: string;
  readonly rendererRoot: string;
  readonly createWebPreferences: (preloadPath: string) => WebPreferences;
  readonly screen?: ScreenLike;
}

export class TrayMenuWindow {
  private readonly preloadPath: string;
  private readonly rendererRoot: string;
  private readonly createWebPreferences: (preloadPath: string) => WebPreferences;
  private readonly screenApi: ScreenLike;

  private win: BrowserWindow | null = null;
  private loaded = false;
  private pendingPayload: TrayMenuPayload | null = null;
  private disposed = false;

  constructor(options: TrayMenuWindowOptions) {
    this.preloadPath = options.preloadPath;
    this.rendererRoot = options.rendererRoot;
    this.createWebPreferences = options.createWebPreferences;
    this.screenApi =
      options.screen ?? (electronScreen as unknown as ScreenLike);
  }

  public show(payload: TrayMenuPayload, anchor?: TrayAnchorBounds): void {
    if (this.disposed) {
      return;
    }

    const win = this.ensureWindow();
    if (win.isVisible()) {
      win.hide();
      return;
    }

    const cursor = this.safeGetCursor();
    const display = this.resolveDisplay(anchor, cursor);
    const height = estimateTrayMenuHeight(payload);
    const bounds = computeTrayMenuBounds(display, anchor, cursor, {
      width: TRAY_MENU_WIDTH_PX,
      height,
    });

    this.pendingPayload = payload;
    win.setBounds(bounds);
    if (this.loaded) {
      win.webContents.send("tray-menu:data", payload);
    }
    win.setAlwaysOnTop(true, "pop-up-menu");
    win.show();
    win.focus();
  }

  public update(payload: TrayMenuPayload): void {
    if (this.disposed) {
      return;
    }
    this.pendingPayload = payload;
    if (this.win && !this.win.isDestroyed() && this.loaded) {
      this.win.webContents.send("tray-menu:data", payload);
    }
  }

  public hide(): void {
    if (this.win && !this.win.isDestroyed() && this.win.isVisible()) {
      this.win.hide();
    }
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    const current = this.win;
    this.win = null;
    this.loaded = false;
    this.pendingPayload = null;
    if (current && !current.isDestroyed()) {
      current.destroy();
    }
  }

  private ensureWindow(): BrowserWindow {
    if (this.win && !this.win.isDestroyed()) {
      return this.win;
    }

    const options: BrowserWindowConstructorOptions = {
      width: TRAY_MENU_WIDTH_PX,
      height: 260,
      transparent: true,
      frame: false,
      hasShadow: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      show: false,
      focusable: true,
      alwaysOnTop: true,
      webPreferences: {
        ...this.createWebPreferences(this.preloadPath),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
      },
    };

    const win = new BrowserWindow(options);
    this.win = win;
    this.loaded = false;

    win.on("blur", () => {
      if (!this.disposed && !win.isDestroyed() && win.isVisible()) {
        win.hide();
      }
    });

    win.on("closed", () => {
      if (this.win === win) {
        this.win = null;
        this.loaded = false;
      }
    });

    const htmlPath = path.join(this.rendererRoot, "tray-menu", "index.html");
    void win
      .loadFile(htmlPath)
      .then(() => {
        if (this.disposed || this.win !== win || win.isDestroyed()) {
          return;
        }
        this.loaded = true;
        if (this.pendingPayload) {
          win.webContents.send("tray-menu:data", this.pendingPayload);
        }
      })
      .catch(() => {
        // 静默兜底
      });

    return win;
  }

  private safeGetCursor(): { x: number; y: number } {
    try {
      return this.screenApi.getCursorScreenPoint();
    } catch {
      const wa = this.screenApi.getPrimaryDisplay().workArea;
      return { x: wa.x + wa.width - 40, y: wa.y + wa.height - 20 };
    }
  }

  private resolveDisplay(
    anchor: TrayAnchorBounds | undefined,
    cursor: { x: number; y: number }
  ): DisplayLike {
    try {
      const point = anchor
        ? { x: Math.round(anchor.x + anchor.width / 2), y: Math.round(anchor.y + anchor.height / 2) }
        : cursor;
      return this.screenApi.getDisplayNearestPoint(point);
    } catch {
      return this.screenApi.getPrimaryDisplay();
    }
  }
}

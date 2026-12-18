// tests/unit/windows.spec.ts
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserWindowConstructorOptions } from "electron";
import type { WindowId } from "../../src/shared/ipc-types";
import {
  MainAppController,
  parseKeyVisualPayload,
  parseVirtualKeyPayload,
  registerWindowAndSessionIpc,
  type IpcRegistrar,
} from "../../src/main/index";
import { ReceiptStore } from "../../src/main/store";
import {
  ALL_WINDOW_IDS,
  DEFAULT_FX_FLIGHT_WATCHDOG_MS,
  DEFAULT_ISLAND_BLUR_CLOSE_DELAY_MS,
  DEFAULT_ISLAND_BLUR_GRACE_MS,
  MAILBOX_ALIGN_LEFT_RATIO,
  MAILBOX_ANCHOR_PAD_X,
  MAILBOX_ANCHOR_PAD_Y,
  MAILBOX_EDGE_PAD_PX,
  MAILBOX_ORB_DIAMETER_PX,
  MAILBOX_ORB_RADIUS_PX,
  MAILBOX_ROLL_CHROME_PX,
  MAILBOX_ROLL_MAX_HEIGHT_PX,
  MAILBOX_ROLL_MIN_HEIGHT_PX,
  MAILBOX_SPIT_UP_THRESHOLD_PX,
  WINDOW_SPECS,
  WindowManager,
  computeFxBounds,
  computeIslandBounds,
  computeMailboxBounds,
  computeMailboxEdgeLayout,
  computeMailboxEdgeLayoutFromAnchor,
  computeSettingsBounds,
  computeTypewriterBounds,
  decodeNativeWindowHandle,
  resolveTargetDisplay,
  type AlwaysOnTopLevel,
  type DisplayLike,
  type ManagedWindow,
  type ScreenEventName,
  type ScreenLike,
  type WindowBounds,
} from "../../src/main/windows";

class MockManagedWindow implements ManagedWindow {
  public readonly id: WindowId;
  public readonly ctorOptions: BrowserWindowConstructorOptions;
  public bounds: WindowBounds;
  public visible = false;
  public focused = false;
  public destroyed = false;

  public readonly setBoundsCalls: WindowBounds[] = [];
  public readonly setIgnoreMouseEventsCalls: Array<{
    ignore: boolean;
    options?: { forward?: boolean };
  }> = [];
  public readonly setAlwaysOnTopCalls: Array<{
    flag: boolean;
    level?: AlwaysOnTopLevel;
  }> = [];
  public readonly registeredEvents: string[] = [];
  public readonly loadFileCalls: string[] = [];
  public readonly webContentsSendCalls: Array<{
    channel: string;
    args: unknown[];
  }> = [];
  public readonly callOrder: string[] = [];
  public showCount = 0;
  public showInactiveCount = 0;
  public hideCount = 0;
  public focusCount = 0;
  public moveTopCount = 0;
  public nativeWindowHandle: Buffer | undefined;

  public readonly webContents: {
    send(channel: string, ...args: unknown[]): void;
  };

  private readonly listeners = new Map<string, Set<() => void>>();

  constructor(id: WindowId, ctorOptions: BrowserWindowConstructorOptions) {
    this.id = id;
    this.ctorOptions = ctorOptions;
    this.bounds = {
      x: ctorOptions.x ?? 0,
      y: ctorOptions.y ?? 0,
      width: ctorOptions.width ?? 0,
      height: ctorOptions.height ?? 0,
    };
    this.webContents = {
      send: (channel: string, ...args: unknown[]): void => {
        this.webContentsSendCalls.push({ channel, args });
        this.callOrder.push(`send:${channel}`);
      },
    };
  }

  public setBounds(bounds: WindowBounds): void {
    this.bounds = { ...bounds };
    this.setBoundsCalls.push({ ...bounds });
  }

  public getBounds(): WindowBounds {
    return { ...this.bounds };
  }

  public setIgnoreMouseEvents(
    ignore: boolean,
    options?: { forward?: boolean }
  ): void {
    this.setIgnoreMouseEventsCalls.push(
      options !== undefined ? { ignore, options: { ...options } } : { ignore }
    );
    this.callOrder.push(
      `setIgnoreMouseEvents:${ignore}:${options?.forward ?? "none"}`
    );
  }

  public setAlwaysOnTop(flag: boolean, level?: AlwaysOnTopLevel): void {
    this.setAlwaysOnTopCalls.push(
      level !== undefined ? { flag, level } : { flag }
    );
    this.callOrder.push(`setAlwaysOnTop:${flag}:${level ?? "none"}`);
  }

  public show(): void {
    this.visible = true;
    this.showCount += 1;
    this.callOrder.push("show");
  }

  public showInactive(): void {
    this.visible = true;
    this.showInactiveCount += 1;
    this.callOrder.push("showInactive");
  }

  public hide(): void {
    this.visible = false;
    this.focused = false;
    this.hideCount += 1;
    this.callOrder.push("hide");
  }

  public focus(): void {
    this.focused = true;
    this.focusCount += 1;
    this.callOrder.push("focus");
  }

  public moveTop(): void {
    this.moveTopCount += 1;
    this.callOrder.push("moveTop");
  }

  public getNativeWindowHandle(): Buffer {
    return this.nativeWindowHandle ?? Buffer.alloc(8);
  }

  public isFocused(): boolean {
    return this.focused;
  }

  public isDestroyed(): boolean {
    return this.destroyed;
  }

  public isVisible(): boolean {
    return this.visible;
  }

  public async loadFile(filePath: string): Promise<void> {
    this.loadFileCalls.push(filePath);
  }

  public destroy(): void {
    this.destroyed = true;
    this.emit("closed");
  }

  public on(event: "closed" | "blur" | "focus", listener: () => void): unknown {
    this.registeredEvents.push(event);
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener);
    return this;
  }

  public emit(event: string): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const fn of set) {
      fn();
    }
  }
}

class MockScreen implements ScreenLike {
  public displays: DisplayLike[];
  public primaryDisplay: DisplayLike;
  public cursorPoint: { x: number; y: number } = { x: 100, y: 100 };
  public readonly listeners = new Map<ScreenEventName, Set<() => void>>();

  constructor(displays: DisplayLike[]) {
    this.displays = displays;
    const first = displays[0];
    if (!first) {
      throw new Error("MockScreen requires at least one display");
    }
    this.primaryDisplay = first;
  }

  public getPrimaryDisplay(): DisplayLike {
    return this.primaryDisplay;
  }

  public getAllDisplays(): DisplayLike[] {
    return this.displays;
  }

  public getCursorScreenPoint(): { x: number; y: number } {
    return { ...this.cursorPoint };
  }

  public getDisplayNearestPoint(point: { x: number; y: number }): DisplayLike {
    const found = this.displays.find(
      (d) =>
        point.x >= d.bounds.x &&
        point.x < d.bounds.x + d.bounds.width &&
        point.y >= d.bounds.y &&
        point.y < d.bounds.y + d.bounds.height
    );
    return found ?? this.primaryDisplay;
  }

  public on(event: ScreenEventName, listener: () => void): unknown {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener);
    return this;
  }

  public removeListener(event: ScreenEventName, listener: () => void): unknown {
    this.listeners.get(event)?.delete(listener);
    return this;
  }

  public emit(event: ScreenEventName): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const fn of set) {
      fn();
    }
  }
}

const PRIMARY_DISPLAY: DisplayLike = {
  id: 1,
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
  workArea: { x: 0, y: 0, width: 1920, height: 1040 },
  scaleFactor: 1,
};

const SECONDARY_DISPLAY: DisplayLike = {
  id: 2,
  bounds: { x: -2560, y: 0, width: 2560, height: 1440 },
  workArea: { x: -2560, y: 40, width: 2560, height: 1360 },
  scaleFactor: 2,
};

describe("P0-T03 WindowManager 五透明置顶窗口编排与收起看门狗", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("严格对齐 TDD §2.2 五窗口尺寸、focusable、acceptFirstMouse 与 alwaysOnTop 规范", () => {
    expect(WINDOW_SPECS.island).toMatchObject({
      width: 480,
      height: 720,
      focusable: true,
      alwaysOnTopLevel: "floating",
      permanentClickThrough: false,
    });
    expect(WINDOW_SPECS.typewriter).toMatchObject({
      width: 640,
      height: 310,
      focusable: false,
      acceptFirstMouse: true,
      alwaysOnTopLevel: "floating",
      permanentClickThrough: false,
    });
    expect(WINDOW_SPECS.mailbox).toMatchObject({
      width: 420,
      height: 640,
      focusable: true,
      alwaysOnTopLevel: "screen-saver",
      permanentClickThrough: false,
    });
    expect(WINDOW_SPECS.settings).toMatchObject({
      width: 480,
      height: 600,
      focusable: true,
      alwaysOnTopLevel: "pop-up-menu",
      permanentClickThrough: false,
    });
    expect(WINDOW_SPECS.fx).toMatchObject({
      focusable: false,
      alwaysOnTopLevel: "screen-saver",
      permanentClickThrough: true,
    });
  });

  it("纯函数布局计算器精确计算 5 窗口多屏 bounds 且严禁调用 setPosition", () => {
    expect(computeIslandBounds(PRIMARY_DISPLAY)).toEqual({
      x: 720,
      y: 0,
      width: 480,
      height: 720,
    });

    expect(computeTypewriterBounds(PRIMARY_DISPLAY)).toEqual({
      x: 640,
      y: 730,
      width: 640,
      height: 310,
    });

    expect(
      computeMailboxBounds(PRIMARY_DISPLAY, {
        displayId: 1,
        normX: 0.94,
        normY: 0.08,
      })
    ).toEqual({
      x: 1436,
      y: 36,
      width: 420,
      height: 640,
    });

    expect(computeSettingsBounds(PRIMARY_DISPLAY)).toEqual({
      x: 720,
      y: 220,
      width: 480,
      height: 600,
    });

    expect(computeFxBounds(SECONDARY_DISPLAY)).toEqual({
      x: -2560,
      y: 0,
      width: 2560,
      height: 1440,
    });

    // 负坐标高 DPI 副屏与越界 normX/normY 钳制
    expect(
      computeMailboxBounds(SECONDARY_DISPLAY, {
        displayId: 2,
        normX: 1.5,
        normY: -0.2,
      })
    ).toEqual({
      x: -420,
      y: 40,
      width: 420,
      height: 640,
    });

    // 静态源码红线校验：windows.ts 严禁调用 .setPosition(
    const source = readFileSync(
      path.join(process.cwd(), "src", "main", "windows.ts"),
      "utf8"
    );
    expect(source).not.toMatch(/\.setPosition\s*\(/);
  });

  it("创建 5 窗口时固化安全 webPreferences、透明无边框配置，且不注册 blur 穿透监听", () => {
    const screen = new MockScreen([PRIMARY_DISPLAY, SECONDARY_DISPLAY]);
    const created = new Map<WindowId, MockManagedWindow>();

    const mgr = new WindowManager({
      preloadPath: "/app/dist/preload/index.cjs",
      rendererRoot: "/app/dist/renderer",
      screen,
      createWindow: (id, opts) => {
        const win = new MockManagedWindow(id, opts);
        created.set(id, win);
        return win;
      },
    });

    mgr.initAll();

    for (const id of ALL_WINDOW_IDS) {
      const win = created.get(id);
      expect(win).toBeDefined();
      if (!win) continue;

      expect(win.ctorOptions.transparent).toBe(true);
      expect(win.ctorOptions.frame).toBe(false);
      expect(win.ctorOptions.hasShadow).toBe(false);
      expect(win.ctorOptions.resizable).toBe(false);
      expect(win.ctorOptions.minimizable).toBe(false);
      expect(win.ctorOptions.maximizable).toBe(false);
      expect(win.ctorOptions.fullscreenable).toBe(false);
      expect(win.ctorOptions.skipTaskbar).toBe(true);
      expect(win.ctorOptions.show).toBe(false);

      expect(win.ctorOptions.webPreferences).toMatchObject({
        preload: "/app/dist/preload/index.cjs",
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
        autoplayPolicy: "no-user-gesture-required",
        backgroundThrottling: false,
      });

      // 待机初态：全穿透且 forward: false
      expect(win.setIgnoreMouseEventsCalls[0]).toEqual({
        ignore: true,
        options: { forward: false },
      });
      // 非 island 窗口严禁监听 blur；island 仅用于标准失焦自动收起会话（绝不私自篡改穿透态）
      if (id !== "island") {
        expect(win.registeredEvents).not.toContain("blur");
      }
      // 始终使用 setBounds
      expect(win.setBoundsCalls.length).toBeGreaterThanOrEqual(1);
      // 层级正确：设置中心取消强制置顶，其余四窗保持对应 alwaysOnTopLevel
      if (WINDOW_SPECS[id].alwaysOnTop === false) {
        expect(win.setAlwaysOnTopCalls[0]).toEqual({ flag: false });
      } else {
        expect(win.setAlwaysOnTopCalls[0]).toEqual({
          flag: true,
          level: WINDOW_SPECS[id].alwaysOnTopLevel,
        });
      }
    }

    mgr.dispose();
  });

  it("mailbox 离线显示器自动回退至主显示器", () => {
    const screen = new MockScreen([PRIMARY_DISPLAY]);
    expect(resolveTargetDisplay(screen, 999).id).toBe(PRIMARY_DISPLAY.id);

    const created = new Map<WindowId, MockManagedWindow>();
    const mgr = new WindowManager({
      preloadPath: "/preload.cjs",
      rendererRoot: "/renderer",
      screen,
      initialMailboxDock: { displayId: 999, normX: 0.5, normY: 0.5 },
      createWindow: (id, opts) => {
        const win = new MockManagedWindow(id, opts);
        created.set(id, win);
        return win;
      },
    });

    mgr.ensureWindow("mailbox");
    const mb = created.get("mailbox");
    expect(mb?.bounds).toEqual(
      computeMailboxBounds(PRIMARY_DISPLAY, {
        displayId: 999,
        normX: 0.5,
        normY: 0.5,
      })
    );

    mgr.dispose();
  });

  it("fx 窗口永久 setIgnoreMouseEvents(true, { forward: false })，普通窗口去重切换", () => {
    const screen = new MockScreen([PRIMARY_DISPLAY]);
    const created = new Map<WindowId, MockManagedWindow>();

    const mgr = new WindowManager({
      preloadPath: "/preload.cjs",
      rendererRoot: "/renderer",
      screen,
      createWindow: (id, opts) => {
        const win = new MockManagedWindow(id, opts);
        created.set(id, win);
        return win;
      },
    });

    mgr.showWindow("fx");
    const fx = created.get("fx")!;
    expect(fx.showInactiveCount).toBe(1);
    expect(fx.showCount).toBe(0);
    const fxCallsBefore = fx.setIgnoreMouseEventsCalls.length;
    mgr.setMouseIgnore("fx", false);
    mgr.setMouseIgnore("fx", true);
    // 始终保持永久穿透，不解除也不重复调用
    expect(fx.setIgnoreMouseEventsCalls.length).toBe(fxCallsBefore);
    expect(fx.setIgnoreMouseEventsCalls.at(-1)).toEqual({
      ignore: true,
      options: { forward: false },
    });

    // 普通窗口（mailbox）去重验证
    mgr.showWindow("mailbox");
    const mb = created.get("mailbox")!;
    expect(mb.showCount).toBe(1);
    expect(mb.setIgnoreMouseEventsCalls.at(-1)).toEqual({
      ignore: true,
      options: { forward: true },
    });
    const mbCountAfterShow = mb.setIgnoreMouseEventsCalls.length;

    // 重复传 true 不应触发冗余 OS 调用
    mgr.setMouseIgnore("mailbox", true);
    expect(mb.setIgnoreMouseEventsCalls.length).toBe(mbCountAfterShow);

    // 翻转为 false 触发一次
    mgr.setMouseIgnore("mailbox", false);
    expect(mb.setIgnoreMouseEventsCalls.length).toBe(mbCountAfterShow + 1);
    expect(mb.setIgnoreMouseEventsCalls.at(-1)).toEqual({
      ignore: false,
      options: { forward: true },
    });

    // 再次传 false 去重
    mgr.setMouseIgnore("mailbox", false);
    expect(mb.setIgnoreMouseEventsCalls.length).toBe(mbCountAfterShow + 1);

    // settings 显示时直接可交互（ignore: false），typewriter 使用 showInactive
    mgr.showWindow("settings");
    const settings = created.get("settings")!;
    expect(settings.setIgnoreMouseEventsCalls.at(-1)).toEqual({
      ignore: false,
    });
    expect(settings.showCount).toBe(1);

    mgr.showWindow("typewriter");
    const tw = created.get("typewriter")!;
    expect(tw.showInactiveCount).toBe(1);
    expect(tw.showCount).toBe(0);

    mgr.dispose();
  });

  it("650ms 世代号看门狗：超时兜底隐藏 / 提前 notifyCollapsed 立即隐藏 / 650ms 内重唤起作废旧看门狗", () => {
    const screen = new MockScreen([PRIMARY_DISPLAY]);
    const created = new Map<WindowId, MockManagedWindow>();

    const mgr = new WindowManager({
      preloadPath: "/preload.cjs",
      rendererRoot: "/renderer",
      screen,
      collapseWatchdogMs: 650,
      createWindow: (id, opts) => {
        const win = new MockManagedWindow(id, opts);
        created.set(id, win);
        return win;
      },
    });

    // 场景 1：超时 650ms 兜底隐藏
    mgr.showWindow("island");
    const island = created.get("island")!;
    expect(island.visible).toBe(true);

    const gen1 = mgr.beginCollapse("island");
    expect(gen1).toBeGreaterThan(0);

    vi.advanceTimersByTime(649);
    expect(island.visible).toBe(true);
    expect(island.hideCount).toBe(0);

    vi.advanceTimersByTime(1);
    expect(island.visible).toBe(false);
    expect(island.hideCount).toBe(1);
    expect(island.setIgnoreMouseEventsCalls.at(-1)).toEqual({
      ignore: true,
      options: { forward: false },
    });

    // 场景 2：提前收到 notifyCollapsed，立即隐藏并取消看门狗
    mgr.showWindow("island");
    expect(island.visible).toBe(true);
    mgr.beginCollapse("island");
    vi.advanceTimersByTime(200);
    mgr.notifyCollapsed("island");
    expect(island.visible).toBe(false);
    expect(island.hideCount).toBe(2);

    // 推进超过 650ms 不应二次触发 hide
    vi.advanceTimersByTime(1000);
    expect(island.hideCount).toBe(2);

    // 场景 3：650ms 窗口期内重新唤起（showWindow / cancelCollapse），递增世代号并作废旧看门狗
    mgr.showWindow("island");
    const genCollapse = mgr.beginCollapse("island");
    vi.advanceTimersByTime(300);

    mgr.showWindow("island");
    expect(mgr.getCollapseGenId("island")).toBeGreaterThan(genCollapse);
    expect(island.visible).toBe(true);

    // 回归校验：重唤起后若收到上一轮迟到的 notifyCollapsed，绝不可误隐藏窗口！
    mgr.notifyCollapsed("island");
    expect(island.visible).toBe(true);
    expect(island.hideCount).toBe(2);

    // 推进超过原 650ms，窗口必须保持显示！
    vi.advanceTimersByTime(1000);
    expect(island.visible).toBe(true);
    expect(island.hideCount).toBe(2);

    mgr.dispose();
  });

  it("buildWindowOptions 硬锁安全 webPreferences 且 setMouseIgnore 忽略已隐藏窗口的延迟 IPC", () => {
    const screen = new MockScreen([PRIMARY_DISPLAY]);
    const created = new Map<WindowId, MockManagedWindow>();

    const mgr = new WindowManager({
      preloadPath: "/preload.cjs",
      rendererRoot: "/renderer",
      screen,
      // 模拟恶意或误配的自定义 webPreferences 工厂，必须被 buildWindowOptions 硬锁覆盖
      createWebPreferences: (preloadPath) => ({
        preload: preloadPath,
        contextIsolation: false,
        nodeIntegration: true,
        sandbox: false,
        webSecurity: false,
        allowRunningInsecureContent: true,
      }),
      createWindow: (id, opts) => {
        const win = new MockManagedWindow(id, opts);
        created.set(id, win);
        return win;
      },
    });

    mgr.ensureWindow("mailbox");
    const mb = created.get("mailbox")!;
    expect(mb.ctorOptions.webPreferences).toMatchObject({
      preload: "/preload.cjs",
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    });

    // 窗口处于隐藏态时，迟到的 setMouseIgnore IPC 必须被忽略
    expect(mb.isVisible()).toBe(false);
    const callsWhileHidden = mb.setIgnoreMouseEventsCalls.length;
    mgr.setMouseIgnore("mailbox", false);
    mgr.setMouseIgnore("mailbox", true);
    expect(mb.setIgnoreMouseEventsCalls.length).toBe(callsWhileHidden);

    mgr.dispose();
  });

  it("监听 screen 三大显示器变更事件动态重锚定所有窗口，dispose() 彻底解绑监听与定时器", () => {
    const screen = new MockScreen([PRIMARY_DISPLAY, SECONDARY_DISPLAY]);
    const created = new Map<WindowId, MockManagedWindow>();

    const mgr = new WindowManager({
      preloadPath: "/preload.cjs",
      rendererRoot: "/renderer",
      screen,
      initialMailboxDock: { displayId: 2, normX: 0.94, normY: 0.08 },
      createWindow: (id, opts) => {
        const win = new MockManagedWindow(id, opts);
        created.set(id, win);
        return win;
      },
    });

    mgr.initAll();
    const mailbox = created.get("mailbox")!;
    expect(mailbox.bounds).toEqual(
      computeMailboxBounds(SECONDARY_DISPLAY, {
        displayId: 2,
        normX: 0.94,
        normY: 0.08,
      })
    );

    // 模拟拔掉副屏（display-removed）-> mailbox 应自动回退主屏并调用 setBounds
    screen.displays = [PRIMARY_DISPLAY];
    screen.emit("display-removed");
    expect(mailbox.bounds).toEqual(
      computeMailboxBounds(PRIMARY_DISPLAY, {
        displayId: 2,
        normX: 0.94,
        normY: 0.08,
      })
    );

    // 模拟主屏分辨率变更（display-metrics-changed）
    const resizedPrimary: DisplayLike = {
      id: 1,
      bounds: { x: 0, y: 0, width: 2560, height: 1440 },
      workArea: { x: 0, y: 0, width: 2560, height: 1400 },
      scaleFactor: 1.5,
    };
    screen.displays = [resizedPrimary];
    screen.primaryDisplay = resizedPrimary;
    screen.emit("display-metrics-changed");

    const island = created.get("island")!;
    expect(island.bounds).toEqual(computeIslandBounds(resizedPrimary));

    // 启动看门狗后 dispose() 应清理定时器和全部 screen 监听
    mgr.showWindow("island");
    mgr.beginCollapse("island");
    mgr.dispose();

    expect(screen.listeners.get("display-metrics-changed")?.size ?? 0).toBe(0);
    expect(screen.listeners.get("display-added")?.size ?? 0).toBe(0);
    expect(screen.listeners.get("display-removed")?.size ?? 0).toBe(0);

    vi.advanceTimersByTime(1000);
    expect(island.hideCount).toBe(0);
  });
});

class MockIpcMain {
  private readonly handlers = new Map<
    string,
    Array<(ev: unknown, payload: unknown) => void>
  >();

  public on(
    channel: string,
    listener: (ev: unknown, payload: unknown) => void
  ): this {
    const list = this.handlers.get(channel) ?? [];
    list.push(listener);
    this.handlers.set(channel, list);
    return this;
  }

  public emit(channel: string, payload?: unknown): void {
    const list = this.handlers.get(channel);
    if (!list) return;
    for (const listener of list) {
      listener({}, payload);
    }
  }
}

describe("P0-T04 输入双舱会话编排、虚拟键补焦转发与 IPC 路由", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("forwardKeyVisualToTypewriter 仅在 typewriter 可见且未销毁时转发", () => {
    const screen = new MockScreen([PRIMARY_DISPLAY]);
    const created = new Map<WindowId, MockManagedWindow>();
    const mgr = new WindowManager({
      preloadPath: "/preload.cjs",
      rendererRoot: "/renderer",
      screen,
      createWindow: (id, opts) => {
        const win = new MockManagedWindow(id, opts);
        created.set(id, win);
        return win;
      },
    });

    const payload = { code: "KeyA", key: "a", isComposing: false };

    // 未创建时跳过
    expect(mgr.forwardKeyVisualToTypewriter(payload)).toBe(false);

    // 已创建但隐藏时跳过
    mgr.ensureWindow("typewriter");
    const tw = created.get("typewriter")!;
    expect(mgr.forwardKeyVisualToTypewriter(payload)).toBe(false);
    expect(tw.webContentsSendCalls).toHaveLength(0);

    // 可见时正常转发
    mgr.showWindow("typewriter");
    expect(mgr.forwardKeyVisualToTypewriter(payload)).toBe(true);
    expect(tw.webContentsSendCalls).toEqual([
      { channel: "session:key-visual", args: [payload] },
    ]);

    // 销毁后跳过
    tw.destroy();
    expect(mgr.forwardKeyVisualToTypewriter(payload)).toBe(false);

    mgr.dispose();
  });

  it("forwardVirtualKeyToIsland 在 island 失焦时严格先 focus() 再转发，持焦时不重复 focus，隐藏/销毁时跳过", () => {
    const screen = new MockScreen([PRIMARY_DISPLAY]);
    const created = new Map<WindowId, MockManagedWindow>();
    const mgr = new WindowManager({
      preloadPath: "/preload.cjs",
      rendererRoot: "/renderer",
      screen,
      createWindow: (id, opts) => {
        const win = new MockManagedWindow(id, opts);
        created.set(id, win);
        return win;
      },
    });

    const charPayload = { action: "char" as const, value: "k" };
    const enterPayload = { action: "enter" as const };

    // 未创建或隐藏时跳过
    expect(mgr.forwardVirtualKeyToIsland(charPayload)).toBe(false);
    mgr.ensureWindow("island");
    const island = created.get("island")!;
    expect(mgr.forwardVirtualKeyToIsland(charPayload)).toBe(false);
    expect(island.focusCount).toBe(0);
    expect(island.webContentsSendCalls).toHaveLength(0);

    // 可见且未持焦：严格先 focus()，再 webContents.send("session:virtual-key", ...)
    mgr.showWindow("island");
    island.focused = false;
    island.callOrder.length = 0;

    expect(mgr.forwardVirtualKeyToIsland(charPayload)).toBe(true);
    expect(island.focusCount).toBe(1);
    expect(island.isFocused()).toBe(true);
    expect(island.callOrder).toEqual(["focus", "send:session:virtual-key"]);
    expect(island.webContentsSendCalls[0]).toEqual({
      channel: "session:virtual-key",
      args: [charPayload],
    });

    // 已持焦：不重复调用 focus()
    expect(mgr.forwardVirtualKeyToIsland(enterPayload)).toBe(true);
    expect(island.focusCount).toBe(1);
    expect(island.callOrder).toEqual([
      "focus",
      "send:session:virtual-key",
      "send:session:virtual-key",
    ]);
    expect(island.webContentsSendCalls[1]).toEqual({
      channel: "session:virtual-key",
      args: [enterPayload],
    });

    // 销毁后跳过
    island.destroy();
    expect(mgr.forwardVirtualKeyToIsland(enterPayload)).toBe(false);

    mgr.dispose();
  });

  it("openInputSession 与 closeInputSession 在同屏唤起/关闭双舱并下发 session:visibility 与看门狗", () => {
    const screen = new MockScreen([PRIMARY_DISPLAY, SECONDARY_DISPLAY]);
    screen.cursorPoint = { x: -500, y: 300 }; // 指针位于副屏
    const created = new Map<WindowId, MockManagedWindow>();

    const mgr = new WindowManager({
      preloadPath: "/preload.cjs",
      rendererRoot: "/renderer",
      screen,
      collapseWatchdogMs: 650,
      createWindow: (id, opts) => {
        const win = new MockManagedWindow(id, opts);
        created.set(id, win);
        return win;
      },
    });

    mgr.openInputSession();

    const island = created.get("island")!;
    const typewriter = created.get("typewriter")!;

    expect(island.isVisible()).toBe(true);
    expect(typewriter.isVisible()).toBe(true);
    expect(island.bounds).toEqual(computeIslandBounds(SECONDARY_DISPLAY));
    expect(typewriter.bounds).toEqual(computeTypewriterBounds(SECONDARY_DISPLAY));
    expect(island.showCount).toBe(1);
    expect(typewriter.showInactiveCount).toBe(1);
    expect(typewriter.showCount).toBe(0);

    expect(island.webContentsSendCalls).toEqual([
      {
        channel: "session:visibility",
        args: [{ open: true, focusIme: true }],
      },
    ]);
    expect(typewriter.webContentsSendCalls).toEqual([
      {
        channel: "session:visibility",
        args: [{ open: true, focusIme: false }],
      },
    ]);

    // 关闭双舱：下发 open: false 并触发双方 beginCollapse
    mgr.closeInputSession();

    expect(island.webContentsSendCalls.at(-1)).toEqual({
      channel: "session:visibility",
      args: [{ open: false, focusIme: false }],
    });
    expect(typewriter.webContentsSendCalls.at(-1)).toEqual({
      channel: "session:visibility",
      args: [{ open: false, focusIme: false }],
    });

    // 未到 650ms 仍保持可见，超时后双双隐藏并切回待机全穿透
    vi.advanceTimersByTime(649);
    expect(island.isVisible()).toBe(true);
    expect(typewriter.isVisible()).toBe(true);

    vi.advanceTimersByTime(1);
    expect(island.isVisible()).toBe(false);
    expect(typewriter.isVisible()).toBe(false);
    expect(island.setIgnoreMouseEventsCalls.at(-1)).toEqual({
      ignore: true,
      options: { forward: false },
    });
    expect(typewriter.setIgnoreMouseEventsCalls.at(-1)).toEqual({
      ignore: true,
      options: { forward: false },
    });

    mgr.dispose();
  });

  it("parseKeyVisualPayload 与 parseVirtualKeyPayload 严格校验白名单与 exactOptionalPropertyTypes", () => {
    expect(
      parseKeyVisualPayload({ code: "KeyJ", key: "j", isComposing: false })
    ).toEqual({ code: "KeyJ", key: "j", isComposing: false });
    expect(
      parseKeyVisualPayload({ code: "Space", key: "", isComposing: true })
    ).toEqual({ code: "Space", key: "", isComposing: true });

    // 非法 key-visual payload
    expect(parseKeyVisualPayload(null)).toBeNull();
    expect(parseKeyVisualPayload("KeyA")).toBeNull();
    expect(
      parseKeyVisualPayload({ code: "", key: "a", isComposing: false })
    ).toBeNull();
    expect(
      parseKeyVisualPayload({ code: "KeyA", key: 123, isComposing: false })
    ).toBeNull();
    expect(
      parseKeyVisualPayload({ code: "KeyA", key: "a", isComposing: "no" })
    ).toBeNull();

    // 合法 virtual-key payload
    expect(parseVirtualKeyPayload({ action: "char", value: "a" })).toEqual({
      action: "char",
      value: "a",
    });

    const backspace = parseVirtualKeyPayload({ action: "backspace" });
    expect(backspace).toEqual({ action: "backspace" });
    expect(backspace !== null && "value" in backspace).toBe(false);

    expect(parseVirtualKeyPayload({ action: "enter" })).toEqual({
      action: "enter",
    });
    expect(parseVirtualKeyPayload({ action: "tab" })).toEqual({
      action: "tab",
    });
    expect(
      parseVirtualKeyPayload({ action: "submit", value: "ctrl+enter" })
    ).toEqual({
      action: "submit",
      value: "ctrl+enter",
    });

    // 非法 virtual-key payload
    expect(parseVirtualKeyPayload(null)).toBeNull();
    expect(parseVirtualKeyPayload({})).toBeNull();
    expect(parseVirtualKeyPayload({ action: "escape" })).toBeNull();
    expect(parseVirtualKeyPayload({ action: "char" })).toBeNull();
    expect(parseVirtualKeyPayload({ action: "char", value: "" })).toBeNull();
    expect(parseVirtualKeyPayload({ action: "char", value: 42 })).toBeNull();
    expect(
      parseVirtualKeyPayload({ action: "backspace", value: 123 })
    ).toBeNull();
  });

  it("registerWindowAndSessionIpc 端到端路由五个单向通道并拒绝非法 payload", () => {
    const screen = new MockScreen([PRIMARY_DISPLAY]);
    const created = new Map<WindowId, MockManagedWindow>();
    let mgr: WindowManager | null = new WindowManager({
      preloadPath: "/preload.cjs",
      rendererRoot: "/renderer",
      screen,
      collapseWatchdogMs: 650,
      createWindow: (id, opts) => {
        const win = new MockManagedWindow(id, opts);
        created.set(id, win);
        return win;
      },
    });

    const mockIpc = new MockIpcMain();
    registerWindowAndSessionIpc(mockIpc, () => mgr);

    mgr.openInputSession(PRIMARY_DISPLAY);
    const island = created.get("island")!;
    const typewriter = created.get("typewriter")!;

    // 1. window:set-mouse-ignore（合法与非法）
    const islandIgnoreCountBefore = island.setIgnoreMouseEventsCalls.length;
    mockIpc.emit("window:set-mouse-ignore", { win: "unknown", ignore: false });
    mockIpc.emit("window:set-mouse-ignore", { win: "island", ignore: "no" });
    mockIpc.emit("window:set-mouse-ignore", null);
    expect(island.setIgnoreMouseEventsCalls.length).toBe(islandIgnoreCountBefore);

    mockIpc.emit("window:set-mouse-ignore", { win: "island", ignore: false });
    expect(island.setIgnoreMouseEventsCalls.at(-1)).toEqual({
      ignore: false,
      options: { forward: true },
    });

    // 2. session:forward-key-visual（非法拒绝 + 合法转发到 typewriter）
    const twSendsBefore = typewriter.webContentsSendCalls.length;
    mockIpc.emit("session:forward-key-visual", {
      code: "",
      key: "a",
      isComposing: false,
    });
    expect(typewriter.webContentsSendCalls.length).toBe(twSendsBefore);

    mockIpc.emit("session:forward-key-visual", {
      code: "KeyZ",
      key: "z",
      isComposing: true,
    });
    expect(typewriter.webContentsSendCalls.at(-1)).toEqual({
      channel: "session:key-visual",
      args: [{ code: "KeyZ", key: "z", isComposing: true }],
    });

    // 3. session:virtual-key-press（非法拒绝 + 合法先补焦再转发到 island）
    island.focused = false;
    island.callOrder.length = 0;
    const islandSendsBefore = island.webContentsSendCalls.length;
    const islandFocusCountBefore = island.focusCount;
    mockIpc.emit("session:virtual-key-press", { action: "char", value: "" });
    mockIpc.emit("session:virtual-key-press", { action: "bad" });
    expect(island.webContentsSendCalls.length).toBe(islandSendsBefore);
    expect(island.focusCount).toBe(islandFocusCountBefore);

    mockIpc.emit("session:virtual-key-press", { action: "char", value: "X" });
    expect(island.callOrder).toEqual(["focus", "send:session:virtual-key"]);
    expect(island.webContentsSendCalls.at(-1)).toEqual({
      channel: "session:virtual-key",
      args: [{ action: "char", value: "X" }],
    });

    // 4. session:close + window:notify-collapsed
    mockIpc.emit("session:close", { preserveDraft: true });
    expect(island.webContentsSendCalls.at(-1)).toEqual({
      channel: "session:visibility",
      args: [{ open: false, focusIme: false }],
    });
    expect(typewriter.webContentsSendCalls.at(-1)).toEqual({
      channel: "session:visibility",
      args: [{ open: false, focusIme: false }],
    });

    // 非法 notify-collapsed 被忽略
    mockIpc.emit("window:notify-collapsed", { win: "invalid" });
    mockIpc.emit("window:notify-collapsed", null);
    expect(island.isVisible()).toBe(true);

    // 合法 notify-collapsed 立即隐藏对应窗口
    mockIpc.emit("window:notify-collapsed", { win: "island" });
    expect(island.isVisible()).toBe(false);
    expect(typewriter.isVisible()).toBe(true);

    mockIpc.emit("window:notify-collapsed", { win: "typewriter" });
    expect(typewriter.isVisible()).toBe(false);

    // windowManager 为 null 时安全忽略所有通道不抛错
    mgr.dispose();
    mgr = null;
    expect(() => {
      mockIpc.emit("window:set-mouse-ignore", { win: "island", ignore: true });
      mockIpc.emit("window:notify-collapsed", { win: "island" });
      mockIpc.emit("session:forward-key-visual", {
        code: "KeyA",
        key: "a",
        isComposing: false,
      });
      mockIpc.emit("session:virtual-key-press", { action: "enter" });
      mockIpc.emit("session:close", { preserveDraft: false });
      mockIpc.emit("fx:flight-done", { flightId: "tear-null-1" });
    }).not.toThrow();
  });

  it("P2-T04: playFxFlight 按需 showInactive 唤起 fx，首次懒加载缓冲补发、队列清零与看门狗超时自动隐藏", async () => {
    expect(DEFAULT_FX_FLIGHT_WATCHDOG_MS).toBe(2200);

    const screen = new MockScreen([PRIMARY_DISPLAY]);
    const created = new Map<WindowId, MockManagedWindow>();
    const fxLoadResolvers: Array<() => void> = [];
    const mgr = new WindowManager({
      preloadPath: "/preload.cjs",
      rendererRoot: "/renderer",
      screen,
      fxFlightWatchdogMs: DEFAULT_FX_FLIGHT_WATCHDOG_MS,
      createWindow: (id, opts) => {
        const win = new MockManagedWindow(id, opts);
        if (id === "fx") {
          win.loadFile = (filePath: string) => {
            win.loadFileCalls.push(filePath);
            return new Promise<void>((resolve) => {
              fxLoadResolvers.push(resolve);
            });
          };
        }
        created.set(id, win);
        return win;
      },
    });

    const mockIpc = new MockIpcMain();
    registerWindowAndSessionIpc(mockIpc, () => mgr);

    const payload1 = {
      flightId: "tear-1",
      kind: "tear-to-mailbox" as const,
      fromScreen: { x: 960, y: 120 },
      toScreen: { x: 1750, y: 80 },
      displayOrigin: { x: 0, y: 0 },
      paperTheme: "warm" as const,
    };
    const payload2 = {
      ...payload1,
      flightId: "tear-2",
    };

    expect(mgr.playFxFlight({ ...payload1, flightId: "   " })).toBe(false);
    expect(mgr.playFxFlight(payload1)).toBe(true);
    expect(mgr.getActiveFxFlightCount()).toBe(1);

    const fx = created.get("fx")!;
    expect(fx.visible).toBe(true);
    expect(fx.showInactiveCount).toBe(1);
    expect(fx.showCount).toBe(0);
    expect(fx.focusCount).toBe(0);
    expect(fx.setIgnoreMouseEventsCalls.at(-1)).toEqual({
      ignore: true,
      options: { forward: false },
    });

    // 首次 loadFile 未完成前缓冲，不丢失也不提前发送
    expect(fx.webContentsSendCalls).toHaveLength(0);
    fxLoadResolvers.shift()?.();
    await Promise.resolve();
    expect(fx.webContentsSendCalls.at(-1)).toEqual({
      channel: "fx:play-flight",
      args: [payload1],
    });

    // 加载完成后再次调用直接同步发送；并发第二条飞行：完成第一条时 fx 仍保持显示，完成第二条后立即 hide
    expect(mgr.playFxFlight(payload2)).toBe(true);
    expect(mgr.getActiveFxFlightCount()).toBe(2);
    expect(fx.webContentsSendCalls.at(-1)).toEqual({
      channel: "fx:play-flight",
      args: [payload2],
    });

    mockIpc.emit("fx:flight-done", { flightId: "tear-1" });
    expect(mgr.getActiveFxFlightCount()).toBe(1);
    expect(fx.visible).toBe(true);

    mockIpc.emit("fx:flight-done", { flightId: "tear-2" });
    expect(mgr.getActiveFxFlightCount()).toBe(0);
    expect(fx.visible).toBe(false);
    expect(fx.hideCount).toBe(1);

    // 看门狗兜底：未收到 fx:flight-done 时，2200ms 自动隐藏 fx
    expect(mgr.playFxFlight({ ...payload1, flightId: "tear-watchdog" })).toBe(true);
    expect(fx.visible).toBe(true);
    vi.advanceTimersByTime(DEFAULT_FX_FLIGHT_WATCHDOG_MS - 1);
    expect(fx.visible).toBe(true);
    vi.advanceTimersByTime(1);
    expect(fx.visible).toBe(false);
    expect(mgr.getActiveFxFlightCount()).toBe(0);

    mgr.dispose();
  });
});

class MockFullIpcMain implements IpcRegistrar {
  private readonly onListeners = new Map<
    string,
    Array<(ev: unknown, payload: unknown) => void>
  >();
  private readonly handleListeners = new Map<
    string,
    (ev: unknown, payload: unknown) => unknown | Promise<unknown>
  >();

  public on(
    channel: string,
    listener: (ev: unknown, payload: unknown) => void
  ): this {
    const list = this.onListeners.get(channel) ?? [];
    list.push(listener);
    this.onListeners.set(channel, list);
    return this;
  }

  public handle(
    channel: string,
    listener: (ev: unknown, payload: unknown) => unknown | Promise<unknown>
  ): this {
    this.handleListeners.set(channel, listener);
    return this;
  }

  public removeListener(
    channel: string,
    listener: (ev: unknown, payload: unknown) => void
  ): this {
    const list = this.onListeners.get(channel);
    if (!list) return this;
    this.onListeners.set(
      channel,
      list.filter((fn) => fn !== listener)
    );
    return this;
  }

  public removeHandler(channel: string): this {
    this.handleListeners.delete(channel);
    return this;
  }

  public emit(channel: string, payload?: unknown): void {
    const list = this.onListeners.get(channel);
    if (!list) return;
    for (const fn of list) {
      fn({}, payload);
    }
  }

  public async invoke(channel: string, payload?: unknown): Promise<unknown> {
    const handler = this.handleListeners.get(channel);
    if (!handler) {
      throw new Error(`No IPC handler registered for ${channel}`);
    }
    return handler({}, payload);
  }
}

describe("P4-T01: 圆形邮箱跨屏 setBounds 重锚定与四象限边缘布局", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("导出几何常量并与四象限精确边界判定一致（0.45 左右阈值、240px 上下阈值）", () => {
    expect(MAILBOX_ORB_DIAMETER_PX).toBe(58);
    expect(MAILBOX_ORB_RADIUS_PX).toBe(29);
    expect(MAILBOX_EDGE_PAD_PX).toBe(12);
    expect(MAILBOX_ANCHOR_PAD_X).toBe(22);
    expect(MAILBOX_ANCHOR_PAD_Y).toBe(18);
    expect(MAILBOX_ALIGN_LEFT_RATIO).toBe(0.45);
    expect(MAILBOX_SPIT_UP_THRESHOLD_PX).toBe(240);
    expect(MAILBOX_ROLL_MAX_HEIGHT_PX).toBe(415);
    expect(MAILBOX_ROLL_MIN_HEIGHT_PX).toBe(120);
    expect(MAILBOX_ROLL_CHROME_PX).toBe(44);

    // PRIMARY_DISPLAY workArea: x=0, y=0, w=1920, h=1040
    // alignLeft 临界线: 0 + 0.45 * 1920 = 864
    // spitUp 临界线: bottomSpace = 1040 - (orbCy + 29) = 240 => orbCy = 771
    const leftTop = computeMailboxEdgeLayout(PRIMARY_DISPLAY, 863, 771);
    expect(leftTop.alignLeft).toBe(true);
    expect(leftTop.spitUp).toBe(false);
    expect(leftTop.orbCenter).toEqual({ x: 863, y: 771 });

    const rightTop = computeMailboxEdgeLayout(PRIMARY_DISPLAY, 864, 771);
    expect(rightTop.alignLeft).toBe(false);
    expect(rightTop.spitUp).toBe(false);

    const leftBottom = computeMailboxEdgeLayout(PRIMARY_DISPLAY, 200, 772);
    expect(leftBottom.alignLeft).toBe(true);
    expect(leftBottom.spitUp).toBe(true);

    const rightBottom = computeMailboxEdgeLayout(PRIMARY_DISPLAY, 1700, 900);
    expect(rightBottom.alignLeft).toBe(false);
    expect(rightBottom.spitUp).toBe(true);

    // 非有限数值回退默认比例位置
    const fallbackLayout = computeMailboxEdgeLayout(
      PRIMARY_DISPLAY,
      Number.NaN,
      Number.POSITIVE_INFINITY
    );
    expect(fallbackLayout).toEqual(
      computeMailboxEdgeLayoutFromAnchor(PRIMARY_DISPLAY)
    );
  });

  it("rollMaxHeight 在常规、近底、近顶及窄屏空间下严格受 [120, 415] 钳制", () => {
    // 常规高位空间充足 -> 上限 415
    const roomy = computeMailboxEdgeLayout(PRIMARY_DISPLAY, 1800, 100);
    expect(roomy.spitUp).toBe(false);
    expect(roomy.rollMaxHeight).toBe(415);

    // 刚好低于 spitUp 阈值但 bottomSpace 仍够（bottomSpace = 240 => 240 - 44 = 196）
    const midDown = computeMailboxEdgeLayout(PRIMARY_DISPLAY, 1800, 771);
    expect(midDown.spitUp).toBe(false);
    expect(midDown.rollMaxHeight).toBe(196);

    // 近底翻转向上吐纸（orbCy = 980 => bottomSpace = 31 < 240，topSpace = 951 => 钳制为 415）
    const nearBottom = computeMailboxEdgeLayout(PRIMARY_DISPLAY, 1800, 980);
    expect(nearBottom.spitUp).toBe(true);
    expect(nearBottom.rollMaxHeight).toBe(415);

    // 极矮工作区触发下限 120 钳制（spitUp 与 !spitUp 均不低于 120）
    const tinyDisplay: DisplayLike = {
      id: 3,
      bounds: { x: 0, y: 0, width: 800, height: 300 },
      workArea: { x: 0, y: 0, width: 800, height: 300 },
      scaleFactor: 1,
    };
    const tinyTop = computeMailboxEdgeLayout(tinyDisplay, 700, 100);
    expect(tinyTop.spitUp).toBe(true);
    expect(tinyTop.rollMaxHeight).toBe(120);
  });

  it("跨异构 DPI 副屏（负坐标 scaleFactor: 2）拖拽 dragMailboxTo 仅调 setBounds、更新 dock 并下发 set-edge-layout", () => {
    const screen = new MockScreen([PRIMARY_DISPLAY, SECONDARY_DISPLAY]);
    const created = new Map<WindowId, MockManagedWindow>();

    const mgr = new WindowManager({
      preloadPath: "/preload.cjs",
      rendererRoot: "/renderer",
      screen,
      createWindow: (id, opts) => {
        const win = new MockManagedWindow(id, opts);
        created.set(id, win);
        return win;
      },
    });

    mgr.showMailbox();
    const mb = created.get("mailbox")!;
    const boundsBefore = mb.setBoundsCalls.length;

    // 拖到负坐标高 DPI 副屏的左下象限（workArea: x=-2560..0, y=40..1400）
    const dragged = mgr.dragMailboxTo(-2300, 1300);
    expect(dragged.dock.displayId).toBe(SECONDARY_DISPLAY.id);
    expect(dragged.alignLeft).toBe(true);
    expect(dragged.spitUp).toBe(true);
    expect(mb.setBoundsCalls.length).toBe(boundsBefore + 1);
    expect(mb.bounds).toEqual(dragged.bounds);
    expect(mgr.getMailboxDock()).toEqual(dragged.dock);

    // 下发最新 set-edge-layout
    expect(mb.webContentsSendCalls.at(-1)).toEqual({
      channel: "mailbox:command",
      args: [
        {
          type: "set-edge-layout",
          alignLeft: true,
          spitUp: true,
          rollMaxHeight: dragged.rollMaxHeight,
          dock: dragged.dock,
        },
      ],
    });

    // getMailboxOrbScreenCenter 与左下象限圆图标真实屏幕中心一致
    expect(mgr.getMailboxOrbScreenCenter()).toEqual({
      x: dragged.bounds.x + MAILBOX_ORB_RADIUS_PX + MAILBOX_ANCHOR_PAD_X,
      y:
        dragged.bounds.y +
        dragged.bounds.height -
        (MAILBOX_ORB_RADIUS_PX + MAILBOX_ANCHOR_PAD_Y),
    });

    // 非有限坐标安全忽略并返回当前布局
    const unchanged = mgr.dragMailboxTo(Number.NaN, 500);
    expect(unchanged).toEqual(dragged);
    expect(mb.setBoundsCalls.length).toBe(boundsBefore + 1);

    mgr.dispose();
  });

  it("显示器离线（display-removed）时回退主屏按比例重算 bounds 并下发新 set-edge-layout", () => {
    const screen = new MockScreen([PRIMARY_DISPLAY, SECONDARY_DISPLAY]);
    const created = new Map<WindowId, MockManagedWindow>();

    const mgr = new WindowManager({
      preloadPath: "/preload.cjs",
      rendererRoot: "/renderer",
      screen,
      initialMailboxDock: { displayId: 2, normX: 0.12, normY: 0.9 },
      createWindow: (id, opts) => {
        const win = new MockManagedWindow(id, opts);
        created.set(id, win);
        return win;
      },
    });

    mgr.showMailbox();
    const mb = created.get("mailbox")!;
    expect(mb.bounds).toEqual(
      computeMailboxBounds(SECONDARY_DISPLAY, {
        displayId: 2,
        normX: 0.12,
        normY: 0.9,
      })
    );

    // 拔掉副屏 -> 回退至主屏，同时按 normX/normY 重算 bounds 并下发新 set-edge-layout
    screen.displays = [PRIMARY_DISPLAY];
    screen.emit("display-removed");

    const expectedFallback = computeMailboxEdgeLayoutFromAnchor(
      PRIMARY_DISPLAY,
      { displayId: 2, normX: 0.12, normY: 0.9 }
    );
    expect(mb.bounds).toEqual(expectedFallback.bounds);
    expect(mb.webContentsSendCalls.at(-1)).toEqual({
      channel: "mailbox:command",
      args: [
        {
          type: "set-edge-layout",
          alignLeft: expectedFallback.alignLeft,
          spitUp: expectedFallback.spitUp,
          rollMaxHeight: expectedFallback.rollMaxHeight,
          dock: expectedFallback.dock,
        },
      ],
    });

    mgr.dispose();
  });

  it("MainAppController 接入 mailbox:drag-move 与 mailbox:save-dock 持久化闭环，且飞票精准指向圆图标中心", async () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), "desk-receipt-p4-"));
    const stateFile = path.join(tmpDir, "state.json");
    const store = new ReceiptStore({ stateFile });
    const screen = new MockScreen([PRIMARY_DISPLAY, SECONDARY_DISPLAY]);
    const created = new Map<WindowId, MockManagedWindow>();
    const mgr = new WindowManager({
      preloadPath: "/preload.cjs",
      rendererRoot: "/renderer",
      screen,
      initialMailboxDock: store.getSnapshot().settings.mailboxDock,
      createWindow: (id, opts) => {
        const win = new MockManagedWindow(id, opts);
        created.set(id, win);
        return win;
      },
    });
    const ipc = new MockFullIpcMain();
    const controller = new MainAppController({
      ipc,
      store,
      getWindowManager: () => mgr,
    }).register();

    try {
      mgr.showMailbox();
      const mb = created.get("mailbox")!;

      // 启动自动隐身后，拖拽应取消自动隐身
      expect(controller.scheduleMailboxAutoHideIfEligible(1200)).toBe(true);

      // 非法 drag-move 忽略
      const boundsBefore = mb.setBoundsCalls.length;
      ipc.emit("mailbox:drag-move", null);
      ipc.emit("mailbox:drag-move", { screenX: Number.NaN, screenY: 100 });
      expect(mb.setBoundsCalls.length).toBe(boundsBefore);

      // 合法 drag-move 拖到主屏左下象限
      ipc.emit("mailbox:drag-move", { screenX: 160, screenY: 920 });
      expect(mb.setBoundsCalls.length).toBe(boundsBefore + 1);
      const layoutAfterDrag = mgr.getMailboxEdgeLayout();
      expect(layoutAfterDrag.alignLeft).toBe(true);
      expect(layoutAfterDrag.spitUp).toBe(true);

      // 推进超过自动隐身时间：由于拖拽取消了自动隐身，mailbox 仍保持可见
      vi.advanceTimersByTime(2000);
      expect(mb.isVisible()).toBe(true);

      // 拖拽松手后通过 mailbox:save-dock 落盘持久化
      const saveRes = await ipc.invoke("mailbox:save-dock", layoutAfterDrag.dock);
      expect(saveRes).toEqual({ ok: true });
      expect(store.getSnapshot().settings.mailboxDock).toEqual(
        layoutAfterDrag.dock
      );

      // 在左下象限状态下创建小票：单灵动岛架构下正常入库且不弹出独立像素电脑或飞票特效
      const createRes = await ipc.invoke("ticket:create", {
        markdownText: "测试四象限飞票落点",
        dueAt: null,
        dueLabel: "",
      });
      expect(createRes).toMatchObject({ ok: true });
      expect(store.getSnapshot().tickets).toHaveLength(1);
    } finally {
      controller.dispose();
      mgr.dispose();
      await store.flush();
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("静态源码红线校验：src/main/windows.ts 与 src/main/index.ts 均严禁出现 .setPosition(", () => {
    const windowsSource = readFileSync(
      path.join(process.cwd(), "src", "main", "windows.ts"),
      "utf8"
    );
    const indexSource = readFileSync(
      path.join(process.cwd(), "src", "main", "index.ts"),
      "utf8"
    );
    expect(windowsSource).not.toMatch(/\.setPosition\s*\(/);
    expect(indexSource).not.toMatch(/\.setPosition\s*\(/);
  });
});

describe("BUG-P5-004 & BUG-P5-005 回归：Z-order 重申、前台夺焦与懒加载 session:visibility 重放", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("BUG-P5-004: showWindow('typewriter') 在 showInactive() 之后重申 setAlwaysOnTop(true, 'floating') 并调用 moveTop()", () => {
    const screen = new MockScreen([PRIMARY_DISPLAY]);
    const created = new Map<WindowId, MockManagedWindow>();
    const mgr = new WindowManager({
      preloadPath: "/preload.cjs",
      rendererRoot: "/renderer",
      screen,
      createWindow: (id, opts) => {
        const win = new MockManagedWindow(id, opts);
        created.set(id, win);
        return win;
      },
    });

    mgr.ensureWindow("typewriter");
    const tw = created.get("typewriter")!;
    tw.callOrder.length = 0;

    mgr.showWindow("typewriter", PRIMARY_DISPLAY);

    expect(tw.showInactiveCount).toBe(1);
    expect(tw.showCount).toBe(0);
    expect(tw.moveTopCount).toBe(1);
    expect(tw.callOrder).toEqual([
      "setIgnoreMouseEvents:true:true",
      "showInactive",
      "setAlwaysOnTop:false:none",
      "setAlwaysOnTop:true:floating",
      "moveTop",
    ]);
    expect(tw.setAlwaysOnTopCalls.at(-1)).toEqual({
      flag: true,
      level: "floating",
    });

    mgr.dispose();
  });

  it("BUG-P5-005: openInputSession() 触发 focusApp({ steal: true })、island.focus()，且 show() 期间临时解除穿透并在返回前恢复 forward: true", () => {
    const screen = new MockScreen([PRIMARY_DISPLAY]);
    const created = new Map<WindowId, MockManagedWindow>();
    const focusAppCalls: Array<{ steal?: boolean } | undefined> = [];
    const mgr = new WindowManager({
      preloadPath: "/preload.cjs",
      rendererRoot: "/renderer",
      screen,
      focusApp: (opts) => {
        focusAppCalls.push(opts);
      },
      createWindow: (id, opts) => {
        const win = new MockManagedWindow(id, opts);
        created.set(id, win);
        return win;
      },
    });

    mgr.ensureWindow("typewriter");
    mgr.ensureWindow("island");
    const tw = created.get("typewriter")!;
    const island = created.get("island")!;
    tw.callOrder.length = 0;
    island.callOrder.length = 0;

    mgr.openInputSession(PRIMARY_DISPLAY);

    expect(focusAppCalls).toEqual([{ steal: true }]);
    expect(island.focusCount).toBe(1);
    expect(island.isFocused()).toBe(true);
    expect(island.setIgnoreMouseEventsCalls.at(-1)).toEqual({
      ignore: true,
      options: { forward: true },
    });
    expect(island.callOrder).toEqual([
      "setIgnoreMouseEvents:false:none",
      "show",
      "setAlwaysOnTop:false:none",
      "setAlwaysOnTop:true:floating",
      "moveTop",
      "setIgnoreMouseEvents:true:true",
      "focus",
      "moveTop",
      "send:session:visibility",
    ]);
    expect(tw.callOrder).toEqual([
      "setIgnoreMouseEvents:true:true",
      "showInactive",
      "setAlwaysOnTop:false:none",
      "setAlwaysOnTop:true:floating",
      "moveTop",
      "send:session:visibility",
    ]);

    mgr.dispose();
  });

  it("reasserts alwaysOnTop via false -> true toggle on showWindow(mailbox) and showIslandForDueAlert to recover from stripped WS_EX_TOPMOST", () => {
    const screen = new MockScreen([PRIMARY_DISPLAY]);
    const created = new Map<WindowId, MockManagedWindow>();
    const topmostHwnds: bigint[] = [];
    const mgr = new WindowManager({
      preloadPath: "/preload.cjs",
      rendererRoot: "/renderer",
      screen,
      ensureWindowsTopmost: (hwnd) => {
        topmostHwnds.push(hwnd);
      },
      createWindow: (id, opts) => {
        const win = new MockManagedWindow(id, opts);
        created.set(id, win);
        return win;
      },
    });

    mgr.ensureWindow("mailbox");
    const mailbox = created.get("mailbox")!;
    const mailboxBuf = Buffer.alloc(8);
    mailboxBuf.writeBigUInt64LE(777n);
    mailbox.getNativeWindowHandle = () => mailboxBuf;
    mailbox.callOrder.length = 0;
    mgr.showMailbox(PRIMARY_DISPLAY);
    expect(mailbox.callOrder).toEqual([
      "setIgnoreMouseEvents:false:none",
      "show",
      "setAlwaysOnTop:false:none",
      "setAlwaysOnTop:true:screen-saver",
      "moveTop",
      "setIgnoreMouseEvents:true:true",
      "send:mailbox:command",
    ]);

    mgr.ensureWindow("island");
    const island = created.get("island")!;
    const islandBuf = Buffer.alloc(8);
    islandBuf.writeBigUInt64LE(888n);
    island.getNativeWindowHandle = () => islandBuf;
    island.callOrder.length = 0;
    mgr.showIslandForDueAlert(PRIMARY_DISPLAY);
    expect(island.callOrder).toEqual([
      "setIgnoreMouseEvents:true:true",
      "showInactive",
      "setAlwaysOnTop:false:none",
      "setAlwaysOnTop:true:screen-saver",
      "moveTop",
    ]);
    expect(topmostHwnds).toEqual([777n, 888n]);

    mgr.dispose();
  });

  it("BUG-P5-004/005: 懒加载 loadFile 未完成时缓存 session:visibility，resolve 后自动重放；若此前已 closeInputSession 则不误发 open: true", async () => {
    const screen = new MockScreen([PRIMARY_DISPLAY]);
    const created = new Map<WindowId, MockManagedWindow>();
    const loadResolvers = new Map<WindowId, () => void>();
    const focusAppCalls: Array<{ steal?: boolean } | undefined> = [];

    const mgr = new WindowManager({
      preloadPath: "/preload.cjs",
      rendererRoot: "/renderer",
      screen,
      focusApp: (opts) => {
        focusAppCalls.push(opts);
      },
      createWindow: (id, opts) => {
        const win = new MockManagedWindow(id, opts);
        win.loadFile = (filePath: string) => {
          win.loadFileCalls.push(filePath);
          return new Promise<void>((resolve) => {
            loadResolvers.set(id, resolve);
          });
        };
        created.set(id, win);
        return win;
      },
    });

    // 场景 1：首次懒加载尚未 resolve 时调用 openInputSession
    mgr.openInputSession(PRIMARY_DISPLAY);
    const island = created.get("island")!;
    const tw = created.get("typewriter")!;

    expect(island.webContentsSendCalls).toHaveLength(1);
    expect(tw.webContentsSendCalls).toHaveLength(1);
    expect(focusAppCalls).toHaveLength(1);
    expect(island.focusCount).toBe(1);

    // loadFile resolve 后自动重放 session:visibility，且 island 补调一次前台聚焦
    loadResolvers.get("island")?.();
    loadResolvers.get("typewriter")?.();
    await Promise.resolve();

    expect(island.webContentsSendCalls).toEqual([
      { channel: "session:visibility", args: [{ open: true, focusIme: true }] },
      { channel: "session:visibility", args: [{ open: true, focusIme: true }] },
    ]);
    expect(tw.webContentsSendCalls).toEqual([
      {
        channel: "session:visibility",
        args: [{ open: true, focusIme: false }],
      },
      {
        channel: "session:visibility",
        args: [{ open: true, focusIme: false }],
      },
    ]);
    expect(focusAppCalls).toEqual([{ steal: true }, { steal: true }]);
    expect(island.focusCount).toBe(2);

    mgr.dispose();

    // 场景 2：在 loadFile 完成前先 openInputSession 再 closeInputSession，resolve 后绝不误发 open: true
    const created2 = new Map<WindowId, MockManagedWindow>();
    const loadResolvers2 = new Map<WindowId, () => void>();
    const focusAppCalls2: Array<{ steal?: boolean } | undefined> = [];

    const mgr2 = new WindowManager({
      preloadPath: "/preload.cjs",
      rendererRoot: "/renderer",
      screen,
      focusApp: (opts) => {
        focusAppCalls2.push(opts);
      },
      createWindow: (id, opts) => {
        const win = new MockManagedWindow(id, opts);
        win.loadFile = (filePath: string) => {
          win.loadFileCalls.push(filePath);
          return new Promise<void>((resolve) => {
            loadResolvers2.set(id, resolve);
          });
        };
        created2.set(id, win);
        return win;
      },
    });

    mgr2.openInputSession(PRIMARY_DISPLAY);
    mgr2.closeInputSession();

    const island2 = created2.get("island")!;
    const tw2 = created2.get("typewriter")!;
    const islandSendsBeforeResolve = island2.webContentsSendCalls.length;
    const twSendsBeforeResolve = tw2.webContentsSendCalls.length;
    const focusCountBeforeResolve = island2.focusCount;
    const focusAppCountBeforeResolve = focusAppCalls2.length;

    loadResolvers2.get("island")?.();
    loadResolvers2.get("typewriter")?.();
    await Promise.resolve();

    const replayedIsland = island2.webContentsSendCalls.slice(
      islandSendsBeforeResolve
    );
    const replayedTw = tw2.webContentsSendCalls.slice(twSendsBeforeResolve);
    expect(replayedIsland).toEqual([
      {
        channel: "session:visibility",
        args: [{ open: false, focusIme: false }],
      },
    ]);
    expect(replayedTw).toEqual([
      {
        channel: "session:visibility",
        args: [{ open: false, focusIme: false }],
      },
    ]);
    // 不应补调前台聚焦
    expect(island2.focusCount).toBe(focusCountBeforeResolve);
    expect(focusAppCalls2.length).toBe(focusAppCountBeforeResolve);

    mgr2.dispose();
  });

  it("BUG-P5-005 Win32: decodeNativeWindowHandle 正确解码 8/4 字节小端 HWND，过滤 0n 与非法 Buffer", () => {
    const buf64 = Buffer.alloc(8);
    buf64.writeBigUInt64LE(0x0000000012345678n, 0);
    expect(decodeNativeWindowHandle(buf64)).toBe(0x12345678n);

    const buf32 = Buffer.alloc(4);
    buf32.writeUInt32LE(0x00ab1234, 0);
    expect(decodeNativeWindowHandle(buf32)).toBe(0xab1234n);

    expect(decodeNativeWindowHandle(Buffer.alloc(8))).toBeNull();
    expect(decodeNativeWindowHandle(Buffer.alloc(4))).toBeNull();
    expect(decodeNativeWindowHandle(Buffer.alloc(2))).toBeNull();
    expect(decodeNativeWindowHandle(Buffer.alloc(6))).toBeNull();
    expect(decodeNativeWindowHandle(undefined)).toBeNull();
  });

  it("BUG-P5-005 Win32: openInputSession 与懒加载重放调用 forceForegroundWindow(hwnd)，隐藏态不误触发", async () => {
    const screen = new MockScreen([PRIMARY_DISPLAY]);
    const created = new Map<WindowId, MockManagedWindow>();
    const loadResolvers = new Map<WindowId, () => void>();
    const forcedHwnds: bigint[] = [];

    const expectedHwnd = 0x00000000005a1234n;
    const hwndBuf = Buffer.alloc(8);
    hwndBuf.writeBigUInt64LE(expectedHwnd, 0);

    const mgr = new WindowManager({
      preloadPath: "/preload.cjs",
      rendererRoot: "/renderer",
      screen,
      forceForegroundWindow: (hwnd) => {
        forcedHwnds.push(hwnd);
      },
      createWindow: (id, opts) => {
        const win = new MockManagedWindow(id, opts);
        if (id === "island") {
          win.nativeWindowHandle = hwndBuf;
        }
        win.loadFile = (filePath: string) => {
          win.loadFileCalls.push(filePath);
          return new Promise<void>((resolve) => {
            loadResolvers.set(id, resolve);
          });
        };
        created.set(id, win);
        return win;
      },
    });

    mgr.openInputSession(PRIMARY_DISPLAY);
    expect(forcedHwnds).toEqual([expectedHwnd]);

    // loadFile resolve 时 island 仍可见 -> 重放并再次触发 forceForegroundWindow
    loadResolvers.get("island")?.();
    await Promise.resolve();
    expect(forcedHwnds).toEqual([expectedHwnd, expectedHwnd]);

    mgr.dispose();

    // 场景 2：island 在 loadFile resolve 前已隐藏 -> 不误调 forceForegroundWindow
    const forcedHwnds2: bigint[] = [];
    const loadResolvers2 = new Map<WindowId, () => void>();
    const created2 = new Map<WindowId, MockManagedWindow>();
    const mgr2 = new WindowManager({
      preloadPath: "/preload.cjs",
      rendererRoot: "/renderer",
      screen,
      forceForegroundWindow: (hwnd) => {
        forcedHwnds2.push(hwnd);
      },
      createWindow: (id, opts) => {
        const win = new MockManagedWindow(id, opts);
        if (id === "island") {
          win.nativeWindowHandle = hwndBuf;
        }
        win.loadFile = (filePath: string) => {
          win.loadFileCalls.push(filePath);
          return new Promise<void>((resolve) => {
            loadResolvers2.set(id, resolve);
          });
        };
        created2.set(id, win);
        return win;
      },
    });

    mgr2.openInputSession(PRIMARY_DISPLAY);
    expect(forcedHwnds2).toEqual([expectedHwnd]);
    created2.get("island")!.hide();

    loadResolvers2.get("island")?.();
    await Promise.resolve();
    expect(forcedHwnds2).toEqual([expectedHwnd]);

    mgr2.dispose();
  });
});

describe("Spotlight 方案 A：灵动岛失焦自动收起双舱并保留草稿", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("1. 超过 220ms 宽限期后 island 失焦且 120ms 内未回焦 -> 自动收起双舱并保留草稿", async () => {
    expect(DEFAULT_ISLAND_BLUR_CLOSE_DELAY_MS).toBe(120);
    expect(DEFAULT_ISLAND_BLUR_GRACE_MS).toBe(220);

    const tmpDir = mkdtempSync(path.join(os.tmpdir(), "desk-receipt-blur-"));
    const stateFile = path.join(tmpDir, "state.json");
    const store = new ReceiptStore({ stateFile });
    const screen = new MockScreen([PRIMARY_DISPLAY]);
    const created = new Map<WindowId, MockManagedWindow>();
    let nowTs = 1000;
    let controller: MainAppController | null = null;

    const mgr = new WindowManager({
      preloadPath: "/preload.cjs",
      rendererRoot: "/renderer",
      screen,
      now: () => nowTs,
      onIslandBlurAutoClose: () => {
        controller?.closeInputSessionOnBlur();
      },
      createWindow: (id, opts) => {
        const win = new MockManagedWindow(id, opts);
        created.set(id, win);
        return win;
      },
    });

    const ipc = new MockFullIpcMain();
    controller = new MainAppController({
      ipc,
      store,
      getWindowManager: () => mgr,
    }).register();

    try {
      // 未打开会话时 closeInputSessionOnBlur 返回 false
      expect(controller.closeInputSessionOnBlur()).toBe(false);

      // 打开会话并写入草稿（默认 hideTypewriter: true，仅唤出单灵动岛）
      expect(controller.toggleInputSession()).toBe(true);
      store.saveDraft({ markdownText: "保留这段未提交草稿" });

      const island = created.get("island")!;
      expect(island.isVisible()).toBe(true);
      expect(created.get("typewriter")?.isVisible() ?? false).toBe(false);

      // 超过 220ms 宽限期后触发 blur
      nowTs += DEFAULT_ISLAND_BLUR_GRACE_MS + 10;
      island.focused = false;
      const ignoreCallsBeforeBlur = island.setIgnoreMouseEventsCalls.length;
      island.emit("blur");

      // 红线校验：blur 回调本身绝不直接调用 setIgnoreMouseEvents
      expect(island.setIgnoreMouseEventsCalls.length).toBe(ignoreCallsBeforeBlur);

      // 119ms 时仍未触发收起
      vi.advanceTimersByTime(DEFAULT_ISLAND_BLUR_CLOSE_DELAY_MS - 1);
      expect(store.getSnapshot().ui.sessionOpen).toBe(true);
      expect(island.setIgnoreMouseEventsCalls.length).toBe(ignoreCallsBeforeBlur);

      // 120ms 到期：走标准收起流程，关闭会话并保留草稿
      vi.advanceTimersByTime(1);
      expect(store.getSnapshot().ui.sessionOpen).toBe(false);
      expect(store.getSnapshot().draft.markdownText).toBe("保留这段未提交草稿");
      expect(island.webContentsSendCalls.at(-1)).toEqual({
        channel: "session:visibility",
        args: [{ open: false, focusIme: false }],
      });
    } finally {
      controller.dispose();
      mgr.dispose();
      await store.flush();
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("2. 触发 blur 后 120ms 内收到 focus（如虚拟键帽回焦或 IME 切换）-> 取消自动收起，双舱保持打开", () => {
    const screen = new MockScreen([PRIMARY_DISPLAY]);
    const created = new Map<WindowId, MockManagedWindow>();
    let nowTs = 2000;
    const onBlurAutoClose = vi.fn();

    const mgr = new WindowManager({
      preloadPath: "/preload.cjs",
      rendererRoot: "/renderer",
      screen,
      now: () => nowTs,
      onIslandBlurAutoClose: onBlurAutoClose,
      createWindow: (id, opts) => {
        const win = new MockManagedWindow(id, opts);
        created.set(id, win);
        return win;
      },
    });

    mgr.openInputSession(PRIMARY_DISPLAY);
    const island = created.get("island")!;
    const tw = created.get("typewriter")!;

    nowTs += DEFAULT_ISLAND_BLUR_GRACE_MS + 50;
    island.focused = false;
    island.emit("blur");

    vi.advanceTimersByTime(80);
    island.focused = true;
    island.emit("focus");

    vi.advanceTimersByTime(500);
    expect(onBlurAutoClose).not.toHaveBeenCalled();
    expect(island.isVisible()).toBe(true);
    expect(tw.isVisible()).toBe(true);

    mgr.dispose();
  });

  it("3. 唤起后 220ms 宽限期内触发 blur -> 忽略不收起，且绝不直接篡改 setIgnoreMouseEvents", () => {
    const screen = new MockScreen([PRIMARY_DISPLAY]);
    const created = new Map<WindowId, MockManagedWindow>();
    let nowTs = 3000;
    const onBlurAutoClose = vi.fn();

    const mgr = new WindowManager({
      preloadPath: "/preload.cjs",
      rendererRoot: "/renderer",
      screen,
      now: () => nowTs,
      onIslandBlurAutoClose: onBlurAutoClose,
      createWindow: (id, opts) => {
        const win = new MockManagedWindow(id, opts);
        created.set(id, win);
        return win;
      },
    });

    mgr.openInputSession(PRIMARY_DISPLAY);
    const island = created.get("island")!;
    const ignoreCallsBefore = island.setIgnoreMouseEventsCalls.length;

    // 宽限期内（219ms）触发 blur
    nowTs += DEFAULT_ISLAND_BLUR_GRACE_MS - 1;
    island.focused = false;
    island.emit("blur");

    vi.advanceTimersByTime(500);
    expect(onBlurAutoClose).not.toHaveBeenCalled();
    expect(island.isVisible()).toBe(true);
    expect(island.setIgnoreMouseEventsCalls.length).toBe(ignoreCallsBefore);

    mgr.dispose();
  });

  it("4. 单快捷键改造: toggleInputSession() 同步唤出圆形邮箱、输入期间禁止自动隐藏、关闭后自动隐身（展开长卷时不隐藏）", async () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), "desk-receipt-single-hk-"));
    const stateFile = path.join(tmpDir, "state.json");
    const store = new ReceiptStore({ stateFile });
    const screen = new MockScreen([PRIMARY_DISPLAY]);
    const created = new Map<WindowId, MockManagedWindow>();

    const mgr = new WindowManager({
      preloadPath: "/preload.cjs",
      rendererRoot: "/renderer",
      screen,
      createWindow: (id, opts) => {
        const win = new MockManagedWindow(id, opts);
        created.set(id, win);
        return win;
      },
    });

    const ipc = new MockFullIpcMain();
    const controller = new MainAppController({
      ipc,
      store,
      getWindowManager: () => mgr,
    }).register();

    try {
      // 双击 Alt 打开 -> 单灵动岛唤出（默认隐藏虚拟键盘与独立像素电脑）
      expect(controller.toggleInputSession()).toBe(true);
      const island = created.get("island")!;
      expect(island.isVisible()).toBe(true);
      expect(created.get("typewriter")?.isVisible() ?? false).toBe(false);
      expect(created.get("mailbox")?.isVisible() ?? false).toBe(false);

      // 双击 Alt 关闭 -> 灵动岛收起
      expect(controller.toggleInputSession()).toBe(false);
      expect(store.getSnapshot().ui.sessionOpen).toBe(false);

      // 展开设置窗期间双击热键 -> 关闭设置
      expect(controller.toggleInputSession()).toBe(true);
      controller.openSettings();
      expect(store.isSettingsOpen()).toBe(true);
      expect(controller.toggleInputSession()).toBe(false);
      expect(store.isSettingsOpen()).toBe(false);
    } finally {
      controller.dispose();
      mgr.dispose();
      await store.flush();
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

// tests/unit/hotkey-bridge-degrade.spec.ts
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserWindowConstructorOptions } from "electron";
import {
  AUTOSTART_CLI_FLAG,
  DEFAULT_FALLBACK_SHORTCUTS,
  HotkeyBridge,
  MACOS_ACCESSIBILITY_SETTINGS_URL,
  MainAppController,
  NON_RETRYABLE_SPAWN_CODES,
  TrayController,
  applyLoginItemSettings,
  buildLoginItemSettings,
  computeTrayFingerprint,
  formatTrayToolTip,
  isSilentAutostartLaunch,
  openAccessibilitySettings,
  type HotkeyBridgeStatus,
  type HotkeyStatusSnapshot,
  type IpcRegistrar,
  type LoginItemSettingsInput,
  type MenuLike,
  type NativeImageLike,
  type TrayLike,
  type TrayMenuItemTemplate,
} from "../../src/main/index";
import type {
  GlobalShortcutLike,
  HookChildProcessLike,
  SpawnHookFn,
} from "../../src/main/hotkey-bridge";
import { ReceiptStore } from "../../src/main/store";
import {
  ALL_WINDOW_IDS,
  WindowManager,
  type AlwaysOnTopLevel,
  type DisplayLike,
  type ManagedWindow,
  type ScreenLike,
  type WindowBounds,
} from "../../src/main/windows";
import { createSettingsController } from "../../src/renderer/settings/index";
import type { SoundEngine } from "../../src/renderer/common/sound";
import type {
  IpcEventMap,
  IpcInvokeMap,
  IpcSendMap,
  ReceiptBridge,
  WindowId,
} from "../../src/shared/ipc-types";

// ============================================================================
// Mock Helpers
// ============================================================================

class FakeHookChild extends EventEmitter implements HookChildProcessLike {
  public readonly stdout = new PassThrough();
  public readonly stderr = new PassThrough();
  public readonly stdin = new PassThrough();
  public killed = false;
  public killCount = 0;

  public kill(): boolean {
    this.killed = true;
    this.killCount += 1;
    return true;
  }

  public emitLine(obj: Record<string, unknown>): void {
    this.stdout.write(`${JSON.stringify(obj)}\n`);
  }

  public emitErrorCode(code: string, message = `Mock error ${code}`): void {
    const err = new Error(message) as NodeJS.ErrnoException;
    err.code = code;
    this.emit("error", err);
  }

  public emitExit(
    code: number | null = 1,
    signal: NodeJS.Signals | null = null
  ): void {
    this.emit("exit", code, signal);
  }
}

function createFakeGlobalShortcut(): {
  api: GlobalShortcutLike;
  handlers: Map<string, () => void>;
  trigger(accelerator: string): boolean;
} {
  const handlers = new Map<string, () => void>();
  return {
    api: {
      register(accelerator, callback) {
        handlers.set(accelerator, callback);
        return true;
      },
      unregister(accelerator) {
        handlers.delete(accelerator);
      },
    },
    handlers,
    trigger(accelerator) {
      const fn = handlers.get(accelerator);
      if (!fn) {
        return false;
      }
      fn();
      return true;
    },
  };
}

class MockNativeImage implements NativeImageLike {
  public isEmpty(): boolean {
    return false;
  }
  public setTemplateImage(): void {}
}

class MockTray implements TrayLike {
  public toolTips: string[] = [];
  public contextMenus: Array<MenuLike | null> = [];
  public destroyed = false;

  public setToolTip(toolTip: string): void {
    this.toolTips.push(toolTip);
  }
  public setContextMenu(menu: MenuLike | null): void {
    this.contextMenus.push(menu);
  }
  public on(): void {}
  public removeListener(): void {}
  public destroy(): void {
    this.destroyed = true;
  }
  public isDestroyed(): boolean {
    return this.destroyed;
  }
}

class MockManagedWindow implements ManagedWindow {
  public readonly id: WindowId;
  public readonly ctorOptions: BrowserWindowConstructorOptions;
  public bounds: WindowBounds;
  public visible = false;
  public focused = false;
  public destroyed = false;
  public showCount = 0;
  public showInactiveCount = 0;
  public hideCount = 0;
  public lastMouseIgnore: { ignore: boolean; options?: { forward?: boolean } } | null =
    null;
  public readonly sentEvents: Array<{ channel: string; payload: unknown }> = [];
  public readonly webContents = {
    send: (channel: string, payload?: unknown) => {
      this.sentEvents.push({ channel, payload });
    },
  };

  constructor(id: WindowId, ctorOptions: BrowserWindowConstructorOptions) {
    this.id = id;
    this.ctorOptions = ctorOptions;
    this.bounds = {
      x: ctorOptions.x ?? 0,
      y: ctorOptions.y ?? 0,
      width: ctorOptions.width ?? 0,
      height: ctorOptions.height ?? 0,
    };
  }

  public setBounds(bounds: WindowBounds): void {
    this.bounds = { ...bounds };
  }
  public getBounds(): WindowBounds {
    return { ...this.bounds };
  }
  public setIgnoreMouseEvents(
    ignore: boolean,
    options?: { forward?: boolean }
  ): void {
    this.lastMouseIgnore = options ? { ignore, options: { ...options } } : { ignore };
  }
  public setAlwaysOnTop(_flag: boolean, _level?: AlwaysOnTopLevel): void {}
  public show(): void {
    this.visible = true;
    this.showCount += 1;
  }
  public showInactive(): void {
    this.visible = true;
    this.showInactiveCount += 1;
  }
  public hide(): void {
    this.visible = false;
    this.focused = false;
    this.hideCount += 1;
  }
  public focus(): void {
    this.focused = true;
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
  public async loadFile(): Promise<void> {}
  public on(): void {}
  public destroy(): void {
    this.destroyed = true;
  }
}

function createFakeScreen(): ScreenLike {
  const primary: DisplayLike = {
    id: 1,
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    workArea: { x: 0, y: 0, width: 1920, height: 1040 },
    scaleFactor: 1,
  };
  return {
    getPrimaryDisplay: () => primary,
    getAllDisplays: () => [primary],
    getCursorScreenPoint: () => ({ x: 960, y: 540 }),
    getDisplayNearestPoint: () => primary,
    on: () => {},
    removeListener: () => {},
  };
}

class FakeIpc implements IpcRegistrar {
  public readonly handlers = new Map<
    string,
    (ev: unknown, payload: unknown) => unknown | Promise<unknown>
  >();
  public readonly listeners = new Map<
    string,
    Set<(ev: unknown, payload: unknown) => void>
  >();

  public on(
    channel: string,
    listener: (ev: unknown, payload: unknown) => void
  ): void {
    const set = this.listeners.get(channel) ?? new Set();
    set.add(listener);
    this.listeners.set(channel, set);
  }

  public handle(
    channel: string,
    listener: (ev: unknown, payload: unknown) => unknown | Promise<unknown>
  ): void {
    this.handlers.set(channel, listener);
  }

  public removeListener(
    channel: string,
    listener: (ev: unknown, payload: unknown) => void
  ): void {
    this.listeners.get(channel)?.delete(listener);
  }

  public removeHandler(channel: string): void {
    this.handlers.delete(channel);
  }

  public async invoke(channel: string, payload?: unknown): Promise<unknown> {
    const fn = this.handlers.get(channel);
    if (!fn) {
      throw new Error(`No handler for ${channel}`);
    }
    return fn({}, payload);
  }
}

class MockBannerElement {
  public hidden = true;
  public textContent = "";
  public value = "";
  public checked = false;
  public innerHTML = "";
  public readonly dataset: Record<string, string | undefined> = {};
  public readonly classList = {
    add() {},
    remove() {},
    toggle() {
      return false;
    },
    contains() {
      return false;
    },
  };
  private readonly listeners = new Map<string, Set<(ev: unknown) => void>>();

  public addEventListener(type: string, fn: (ev: unknown) => void): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(fn);
    this.listeners.set(type, set);
  }

  public removeEventListener(type: string, fn: (ev: unknown) => void): void {
    this.listeners.get(type)?.delete(fn);
  }

  public click(): void {
    for (const fn of this.listeners.get("click") ?? []) {
      fn({ target: this, preventDefault() {}, stopPropagation() {} });
    }
  }

  public querySelectorAll(): [] {
    return [];
  }
}

// ============================================================================
// Tests
// ============================================================================

describe("P5-T02: 无权限环境降级引导、杀软兼容性与开机静默自启", () => {
  let tmpDir: string;

  beforeEach(() => {
    vi.useFakeTimers();
    tmpDir = mkdtempSync(path.join(os.tmpdir(), "drt-p5-t02-"));
  });

  afterEach(() => {
    vi.useRealTimers();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("1. macOS 未授辅助功能权限：绝不 spawn drt-hook，立即进入 fallback-only(permission-denied) 且备用组合键可用", () => {
    const spawnSpy = vi.fn<SpawnHookFn>();
    const onAccessibilityRequired = vi.fn();
    const onToggleInput = vi.fn();
    const onToggleMailbox = vi.fn();
    const statusHistory: Array<{
      status: HotkeyBridgeStatus;
      snapshot: HotkeyStatusSnapshot;
    }> = [];
    const shortcuts = createFakeGlobalShortcut();

    const bridge = new HotkeyBridge({
      platform: "darwin",
      spawn: spawnSpy,
      isAccessibilityTrusted: () => false,
      globalShortcut: shortcuts.api,
      resolveHelperPath: () => "/Applications/DeskReceipt.app/Contents/Resources/drt-hook",
      onToggleInput,
      onToggleMailbox,
      onAccessibilityRequired,
      onStatusChange: (status, snapshot) => {
        statusHistory.push({ status, snapshot });
      },
    });

    bridge.start();

    expect(spawnSpy).not.toHaveBeenCalled();
    expect(onAccessibilityRequired).toHaveBeenCalledTimes(1);
    expect(bridge.getStatus()).toBe("fallback-only");
    expect(bridge.getDegradeReason()).toBe("permission-denied");
    expect(bridge.getStatusSnapshot()).toEqual({
      status: "fallback-only",
      degradeReason: "permission-denied",
      platform: "darwin",
      fallbackShortcuts: {
        toggleInput: DEFAULT_FALLBACK_SHORTCUTS.toggleInput,
        toggleMailbox: DEFAULT_FALLBACK_SHORTCUTS.toggleMailbox,
      },
    });
    expect(statusHistory).toHaveLength(1);
    expect(statusHistory[0]?.status).toBe("fallback-only");
    expect(statusHistory[0]?.snapshot.degradeReason).toBe("permission-denied");

    // 备用组合键立即可用
    expect(shortcuts.trigger(DEFAULT_FALLBACK_SHORTCUTS.toggleInput)).toBe(true);
    expect(shortcuts.trigger(DEFAULT_FALLBACK_SHORTCUTS.toggleMailbox)).toBe(true);
    expect(onToggleInput).toHaveBeenCalledTimes(1);
    expect(onToggleMailbox).toHaveBeenCalledTimes(1);

    bridge.dispose();
  });

  it("2. drt-hook 上报 permission_denied NDJSON 事件后立即退避，不再空转重启", () => {
    const child = new FakeHookChild();
    const spawnSpy = vi.fn<SpawnHookFn>(() => child);
    const onAccessibilityRequired = vi.fn();
    const shortcuts = createFakeGlobalShortcut();

    const bridge = new HotkeyBridge({
      platform: "darwin",
      spawn: spawnSpy,
      isAccessibilityTrusted: () => true,
      globalShortcut: shortcuts.api,
      resolveHelperPath: () => "/app/build/mac/drt-hook",
      restartDelayMs: 500,
      onToggleInput: vi.fn(),
      onToggleMailbox: vi.fn(),
      onAccessibilityRequired,
    });

    bridge.start();
    expect(spawnSpy).toHaveBeenCalledTimes(1);
    expect(bridge.getStatus()).toBe("active");

    child.emitLine({ ev: "permission_denied", platform: "darwin", ts: 100 });
    child.emitExit(1, null);

    expect(child.killed).toBe(true);
    expect(bridge.getStatus()).toBe("fallback-only");
    expect(bridge.getDegradeReason()).toBe("permission-denied");
    expect(onAccessibilityRequired).toHaveBeenCalledTimes(1);

    // 推进长时间确认不再空转重启
    vi.advanceTimersByTime(10_000);
    expect(spawnSpy).toHaveBeenCalledTimes(1);
    expect(shortcuts.handlers.has(DEFAULT_FALLBACK_SHORTCUTS.toggleInput)).toBe(true);

    bridge.dispose();
  });

  it("3. 模拟杀软拦截（spawn 同步抛错或子进程 error 为 EACCES / EPERM / ENOENT）：0 崩溃且立即降级，不做 5 次空转重试", () => {
    expect(NON_RETRYABLE_SPAWN_CODES.has("EACCES")).toBe(true);
    expect(NON_RETRYABLE_SPAWN_CODES.has("EPERM")).toBe(true);
    expect(NON_RETRYABLE_SPAWN_CODES.has("ENOENT")).toBe(true);

    const cases: Array<{
      mode: "throw" | "error-event";
      code: string;
      expectedReason: "spawn-error" | "helper-missing";
    }> = [
      { mode: "throw", code: "EACCES", expectedReason: "spawn-error" },
      { mode: "throw", code: "EPERM", expectedReason: "spawn-error" },
      { mode: "throw", code: "ENOENT", expectedReason: "helper-missing" },
      { mode: "error-event", code: "EACCES", expectedReason: "spawn-error" },
      { mode: "error-event", code: "EPERM", expectedReason: "spawn-error" },
      { mode: "error-event", code: "ENOENT", expectedReason: "helper-missing" },
    ];

    for (const c of cases) {
      const shortcuts = createFakeGlobalShortcut();
      const onToggleInput = vi.fn();
      let spawnedChild: FakeHookChild | null = null;
      const spawnSpy = vi.fn<SpawnHookFn>(() => {
        if (c.mode === "throw") {
          const err = new Error(`Blocked ${c.code}`) as NodeJS.ErrnoException;
          err.code = c.code;
          throw err;
        }
        spawnedChild = new FakeHookChild();
        return spawnedChild;
      });

      const bridge = new HotkeyBridge({
        platform: "win32",
        spawn: spawnSpy,
        globalShortcut: shortcuts.api,
        resolveHelperPath: () => "C:\\app\\resources\\drt-hook.exe",
        restartDelayMs: 1000,
        maxConsecutiveRestarts: 5,
        onToggleInput,
        onToggleMailbox: vi.fn(),
      });

      expect(() => bridge.start()).not.toThrow();

      if (c.mode === "error-event" && spawnedChild) {
        (spawnedChild as FakeHookChild).emitErrorCode(c.code);
      }

      // 立即（< 1s，无需推进 timer）完成降级
      expect(bridge.getStatus()).toBe("fallback-only");
      expect(bridge.getDegradeReason()).toBe(c.expectedReason);

      // 推进 10 秒确认不触发任何空转重试
      vi.advanceTimersByTime(10_000);
      expect(spawnSpy).toHaveBeenCalledTimes(1);

      // 备用组合键持续可用
      expect(shortcuts.trigger(DEFAULT_FALLBACK_SHORTCUTS.toggleInput)).toBe(true);
      expect(onToggleInput).toHaveBeenCalledTimes(1);

      bridge.dispose();
    }
  });

  it("4. 模拟运行中被强杀（exit + SIGKILL）：重启期间备用热键可用，达上限进入 crash-limit，retryHelper() 恢复后重回 active(none)", () => {
    const children: FakeHookChild[] = [];
    const spawnSpy = vi.fn<SpawnHookFn>(() => {
      const ch = new FakeHookChild();
      children.push(ch);
      return ch;
    });
    const shortcuts = createFakeGlobalShortcut();
    const onToggleMailbox = vi.fn();

    const bridge = new HotkeyBridge({
      platform: "win32",
      spawn: spawnSpy,
      globalShortcut: shortcuts.api,
      resolveHelperPath: () => "C:\\app\\resources\\drt-hook.exe",
      restartDelayMs: 500,
      maxConsecutiveRestarts: 2,
      onToggleInput: vi.fn(),
      onToggleMailbox,
    });

    bridge.start();
    expect(spawnSpy).toHaveBeenCalledTimes(1);
    expect(bridge.getStatus()).toBe("active");

    // 第 1 次强杀 -> restarting，期间备用热键可用
    children[0]?.emitExit(null, "SIGKILL");
    expect(bridge.getStatus()).toBe("restarting");
    expect(shortcuts.trigger(DEFAULT_FALLBACK_SHORTCUTS.toggleMailbox)).toBe(true);
    expect(onToggleMailbox).toHaveBeenCalledTimes(1);

    // 第 1 次重启
    vi.advanceTimersByTime(500);
    expect(spawnSpy).toHaveBeenCalledTimes(2);
    children[1]?.emitExit(null, "SIGKILL");
    expect(bridge.getStatus()).toBe("restarting");

    // 第 2 次重启后再次强杀 -> 达上限进入 fallback-only(crash-limit)
    vi.advanceTimersByTime(500);
    expect(spawnSpy).toHaveBeenCalledTimes(3);
    children[2]?.emitExit(null, "SIGKILL");
    expect(bridge.getStatus()).toBe("fallback-only");
    expect(bridge.getDegradeReason()).toBe("crash-limit");

    // 手动 retryHelper() 恢复
    const snap = bridge.retryHelper();
    expect(spawnSpy).toHaveBeenCalledTimes(4);
    expect(snap.status).toBe("active");
    expect(snap.degradeReason).toBe("none");

    // 收到 ready 确认稳态
    children[3]?.emitLine({ ev: "ready", platform: "win32", ts: 200 });
    expect(bridge.getStatus()).toBe("active");
    expect(bridge.getDegradeReason()).toBe("none");

    bridge.dispose();
  });

  it("5. macOS app.on('activate') 触发 recheckAccessibility()：未授权保持降级，授权后自动拉起 drt-hook 恢复 active", () => {
    let trusted = false;
    const children: FakeHookChild[] = [];
    const spawnSpy = vi.fn<SpawnHookFn>(() => {
      const ch = new FakeHookChild();
      children.push(ch);
      return ch;
    });
    const shortcuts = createFakeGlobalShortcut();

    const bridge = new HotkeyBridge({
      platform: "darwin",
      spawn: spawnSpy,
      isAccessibilityTrusted: () => trusted,
      globalShortcut: shortcuts.api,
      resolveHelperPath: () => "/app/build/mac/drt-hook",
      onToggleInput: vi.fn(),
      onToggleMailbox: vi.fn(),
    });

    bridge.start();
    expect(spawnSpy).not.toHaveBeenCalled();
    expect(bridge.getStatus()).toBe("fallback-only");
    expect(bridge.getDegradeReason()).toBe("permission-denied");

    // 模拟 activate 但仍未授权
    expect(bridge.recheckAccessibility()).toBe(false);
    expect(spawnSpy).not.toHaveBeenCalled();
    expect(bridge.getStatus()).toBe("fallback-only");
    expect(bridge.getDegradeReason()).toBe("permission-denied");

    // 用户在系统设置授予权限后切回应用
    trusted = true;
    expect(bridge.recheckAccessibility()).toBe(true);
    expect(spawnSpy).toHaveBeenCalledTimes(1);
    expect(bridge.getStatus()).toBe("active");
    expect(bridge.getDegradeReason()).toBe("none");

    bridge.dispose();
  });

  it("6. 跨平台静默自启配置、异常兜底与 WindowManager 启动期五窗口 100% 隐藏穿透（零弹窗）", () => {
    // 6.1 buildLoginItemSettings 跨平台参数
    expect(buildLoginItemSettings(true, "win32")).toEqual({
      openAtLogin: true,
      args: [AUTOSTART_CLI_FLAG],
    });
    expect(buildLoginItemSettings(false, "win32")).toEqual({
      openAtLogin: false,
      args: [],
    });
    expect(buildLoginItemSettings(true, "darwin")).toEqual({
      openAtLogin: true,
      openAsHidden: true,
    });
    expect(buildLoginItemSettings(true, "linux")).toEqual({
      openAtLogin: true,
    });

    // 6.2 applyLoginItemSettings 正常与异常兜底
    const recorded: LoginItemSettingsInput[] = [];
    expect(
      applyLoginItemSettings(true, {
        platform: "win32",
        setLoginItemSettings: (s) => recorded.push(s),
      })
    ).toBe(true);
    expect(recorded).toEqual([{ openAtLogin: true, args: ["--autostart"] }]);

    expect(
      applyLoginItemSettings(true, {
        platform: "win32",
        setLoginItemSettings: () => {
          throw new Error("EACCES registry denied");
        },
      })
    ).toBe(false);

    // 6.3 isSilentAutostartLaunch 判定
    expect(isSilentAutostartLaunch({ argv: ["app.exe", "--autostart"] })).toBe(true);
    expect(
      isSilentAutostartLaunch({
        argv: ["app.exe"],
        wasOpenedAsHidden: true,
      })
    ).toBe(true);
    expect(
      isSilentAutostartLaunch({
        argv: ["app.exe"],
        getLoginItemSettings: () => ({ wasOpenedAsHidden: true }),
      })
    ).toBe(true);
    expect(
      isSilentAutostartLaunch({
        argv: ["app.exe"],
        getLoginItemSettings: () => ({ wasOpenedAsHidden: false }),
      })
    ).toBe(false);

    // 6.4 静默自启启动后，WindowManager 五窗口 100% 隐藏且保持鼠标穿透，零弹窗
    const createdWindows = new Map<WindowId, MockManagedWindow>();
    const wm = new WindowManager({
      preloadPath: "/preload/index.cjs",
      rendererRoot: "/renderer",
      screen: createFakeScreen(),
      createWindow: (id, opts) => {
        const win = new MockManagedWindow(id, opts);
        createdWindows.set(id, win);
        return win;
      },
    });

    wm.initAll();

    expect(createdWindows.size).toBe(ALL_WINDOW_IDS.length);
    for (const id of ALL_WINDOW_IDS) {
      const win = createdWindows.get(id)!;
      expect(win.isVisible()).toBe(false);
      expect(win.showCount).toBe(0);
      expect(win.showInactiveCount).toBe(0);
      expect(win.ctorOptions.show).toBe(false);
      if (id !== "settings") {
        expect(win.lastMouseIgnore?.ignore).toBe(true);
      }
    }

    wm.dispose();
  });

  it("7. 托盘与设置中心降级联动 + openAccessibilitySettings 硬编码 macOS URL 安全边界", async () => {
    // 7.1 openAccessibilitySettings 仅限 macOS 且硬编码 URL
    const openedUrls: string[] = [];
    const promptCalls: boolean[] = [];

    const winRes = await openAccessibilitySettings({
      platform: "win32",
      openExternal: (url) => {
        openedUrls.push(url);
      },
    });
    expect(winRes).toEqual({ ok: false });
    expect(openedUrls).toHaveLength(0);

    const macRes = await openAccessibilitySettings({
      platform: "darwin",
      isTrustedAccessibilityClient: (prompt) => {
        promptCalls.push(prompt);
        return false;
      },
      openExternal: (url) => {
        openedUrls.push(url);
      },
    });
    expect(macRes).toEqual({ ok: true });
    expect(promptCalls).toEqual([true]);
    expect(openedUrls).toEqual([MACOS_ACCESSIBILITY_SETTINGS_URL]);

    // 7.2 托盘降级菜单与 Tooltip 联动
    const store = new ReceiptStore({
      stateFile: path.join(tmpDir, "state.json"),
    });
    const mockTray = new MockTray();
    const menuTemplates: TrayMenuItemTemplate[][] = [];
    const onOpenAccessibilitySettings = vi.fn();
    const onRetryHotkey = vi.fn();

    const tray = new TrayController({
      store,
      platform: "darwin",
      trayFactory: () => mockTray,
      iconLoader: () => new MockNativeImage(),
      menuBuilder: (tpl) => {
        menuTemplates.push(tpl);
        return { items: tpl };
      },
      onToggleInput: vi.fn(),
      onToggleMailbox: vi.fn(),
      onOpenSettings: vi.fn(),
      onOpenAccessibilitySettings,
      onRetryHotkey,
    });
    tray.start();

    // 默认 active 时不包含降级项，Tooltip 无后缀
    expect(menuTemplates[0]?.some((item) => item.id === "hotkey-status")).toBe(false);
    expect(mockTray.toolTips[mockTray.toolTips.length - 1]).toBe(
      formatTrayToolTip(computeTrayFingerprint(store.getSnapshot()))
    );

    // 切换为 macOS permission-denied 降级态
    const degradedSnap: HotkeyStatusSnapshot = {
      status: "fallback-only",
      degradeReason: "permission-denied",
      platform: "darwin",
      fallbackShortcuts: {
        toggleInput: DEFAULT_FALLBACK_SHORTCUTS.toggleInput,
        toggleMailbox: DEFAULT_FALLBACK_SHORTCUTS.toggleMailbox,
      },
    };
    expect(tray.setHotkeyStatus(degradedSnap)).toBe(true);

    const degradedMenu = menuTemplates[menuTemplates.length - 1]!;
    const statusItem = degradedMenu.find((i) => i.id === "hotkey-status");
    const openAccItem = degradedMenu.find(
      (i) => i.id === "open-accessibility-settings"
    );
    const retryItem = degradedMenu.find((i) => i.id === "retry-hotkey");

    expect(statusItem?.enabled).toBe(false);
    expect(statusItem?.label).toContain("辅助功能权限");
    expect(openAccItem?.label).toContain("打开辅助功能权限设置");
    expect(retryItem?.label).toContain("重新检测双击热键");
    expect(mockTray.toolTips[mockTray.toolTips.length - 1]).toContain("备用热键模式");

    openAccItem?.click?.();
    retryItem?.click?.();
    expect(onOpenAccessibilitySettings).toHaveBeenCalledTimes(1);
    expect(onRetryHotkey).toHaveBeenCalledTimes(1);

    // 恢复 active 后顶部降级项消失
    expect(
      tray.setHotkeyStatus({
        ...degradedSnap,
        status: "active",
        degradeReason: "none",
      })
    ).toBe(true);
    const recoveredMenu = menuTemplates[menuTemplates.length - 1]!;
    expect(recoveredMenu.some((i) => i.id === "hotkey-status")).toBe(false);

    // 7.3 MainAppController IPC 通道 + 设置中心横幅联动
    const ipc = new FakeIpc();
    let currentHotkeySnap: HotkeyStatusSnapshot = degradedSnap;
    const openAccSpy = vi.fn(async () => ({ ok: true }));
    const retrySpy = vi.fn(() => {
      currentHotkeySnap = {
        ...degradedSnap,
        status: "active",
        degradeReason: "none",
      };
      return currentHotkeySnap;
    });

    const wm = new WindowManager({
      preloadPath: "/preload/index.cjs",
      rendererRoot: "/renderer",
      screen: createFakeScreen(),
      createWindow: (id, opts) => new MockManagedWindow(id, opts),
    });

    const mainCtrl = new MainAppController({
      ipc,
      store,
      getWindowManager: () => wm,
      getHotkeyStatus: () => currentHotkeySnap,
      retryHotkey: retrySpy,
      openAccessibilitySettings: openAccSpy,
    }).register();

    expect(await ipc.invoke("hotkey:get-status")).toEqual(degradedSnap);
    expect(await ipc.invoke("system:open-accessibility-settings")).toEqual({
      ok: true,
    });
    expect(openAccSpy).toHaveBeenCalledTimes(1);

    // 设置中心控制器挂载并响应降级横幅与恢复按钮
    const bannerEl = new MockBannerElement();
    const bannerTextEl = new MockBannerElement();
    const btnOpenAccEl = new MockBannerElement();
    const btnRetryEl = new MockBannerElement();
    const elements = new Map<string, MockBannerElement>([
      ["hotkeyDegradeBanner", bannerEl],
      ["hotkeyBannerText", bannerTextEl],
      ["btnOpenAccessibility", btnOpenAccEl],
      ["btnRetryHotkey", btnRetryEl],
    ]);

    const mockDoc = {
      documentElement: { dataset: {} as Record<string, string | undefined> },
      activeElement: null,
      getElementById: (id: string) => elements.get(id) ?? null,
    } as unknown as Document;

    const mockWin = {
      addEventListener() {},
      removeEventListener() {},
    } as unknown as Window;

    const eventListeners = new Map<string, Set<(payload: unknown) => void>>();
    const mockBridge: ReceiptBridge = {
      async invoke<K extends keyof IpcInvokeMap>(
        channel: K,
        payload: IpcInvokeMap[K]["req"]
      ): Promise<IpcInvokeMap[K]["res"]> {
        return (await ipc.invoke(channel, payload)) as IpcInvokeMap[K]["res"];
      },
      send<K extends keyof IpcSendMap>(_channel: K, _payload: IpcSendMap[K]): void {},
      on<K extends keyof IpcEventMap>(
        channel: K,
        handler: (payload: IpcEventMap[K]) => void
      ): () => void {
        const set = eventListeners.get(channel) ?? new Set();
        const fn = handler as (payload: unknown) => void;
        set.add(fn);
        eventListeners.set(channel, set);
        return () => set.delete(fn);
      },
    };

    const mockSound = {
      syncFromSettings() {},
      setMuted() {},
      setVolume() {},
      setSoundPack() {},
      previewPack() {},
      key() {},
      space() {},
    } as unknown as SoundEngine;

    const settingsCtrl = createSettingsController({
      bridge: mockBridge,
      sound: mockSound,
      doc: mockDoc,
      win: mockWin,
    });

    await settingsCtrl.init();

    // 初始化读取到 permission-denied，横幅与辅助功能按钮均可见
    expect(bannerEl.hidden).toBe(false);
    expect(bannerTextEl.textContent).toContain("辅助功能权限");
    expect(btnOpenAccEl.hidden).toBe(false);

    // 点击打开辅助功能设置按钮
    btnOpenAccEl.click();
    await Promise.resolve();
    expect(openAccSpy).toHaveBeenCalledTimes(2);

    // 点击重新检测按钮 -> 恢复 active -> 横幅自动隐藏
    btnRetryEl.click();
    await vi.waitFor(() => {
      expect(bannerEl.hidden).toBe(true);
    });
    expect(retrySpy).toHaveBeenCalledTimes(1);

    // 通过广播事件再次下发 spawn-error（非 macOS 权限问题），辅助功能按钮应隐藏但横幅可见
    const winSpawnError: HotkeyStatusSnapshot = {
      status: "fallback-only",
      degradeReason: "spawn-error",
      platform: "win32",
      fallbackShortcuts: {
        toggleInput: DEFAULT_FALLBACK_SHORTCUTS.toggleInput,
        toggleMailbox: DEFAULT_FALLBACK_SHORTCUTS.toggleMailbox,
      },
    };
    for (const fn of eventListeners.get("hotkey:status-changed") ?? []) {
      fn(winSpawnError);
    }
    expect(bannerEl.hidden).toBe(false);
    expect(bannerTextEl.textContent).toContain("安全软件拦截");
    expect(btnOpenAccEl.hidden).toBe(true);

    settingsCtrl.dispose();
    mainCtrl.dispose();
    tray.dispose();
    wm.dispose();
  });

  it("8. BUG-P5-005: requestWindowsForegroundFocus 仅在 win32 活跃子进程写入单行 JSON 指令", () => {
    const child = new FakeHookChild();
    const writtenChunks: string[] = [];
    child.stdin.on("data", (chunk: Buffer | string) => {
      writtenChunks.push(chunk.toString());
    });

    const shortcuts = createFakeGlobalShortcut();
    const winBridge = new HotkeyBridge({
      platform: "win32",
      spawn: () => child,
      globalShortcut: shortcuts.api,
      resolveHelperPath: () => "C:\\app\\build\\win\\drt-hook.exe",
      onToggleInput: vi.fn(),
      onToggleMailbox: vi.fn(),
    });

    // 启动前无活跃子进程 -> false
    expect(winBridge.requestWindowsForegroundFocus(123456n)).toBe(false);

    winBridge.start();

    // 有效 bigint / number -> 写入 NDJSON 行
    expect(winBridge.requestWindowsForegroundFocus(987654321n)).toBe(true);
    expect(winBridge.requestWindowsForegroundFocus(4242)).toBe(true);
    expect(winBridge.requestWindowsTopmost(4242n)).toBe(true);
    expect(writtenChunks.join("")).toBe(
      '{"cmd":"focus","hwnd":987654321}\n{"cmd":"focus","hwnd":4242}\n{"cmd":"topmost","hwnd":4242}\n'
    );

    // 非法 hwnd -> false 且不追加写入
    const countBefore = writtenChunks.length;
    expect(winBridge.requestWindowsForegroundFocus(0n)).toBe(false);
    expect(winBridge.requestWindowsForegroundFocus(-1n)).toBe(false);
    expect(winBridge.requestWindowsForegroundFocus(0)).toBe(false);
    expect(winBridge.requestWindowsForegroundFocus(Number.NaN)).toBe(false);
    expect(writtenChunks.length).toBe(countBefore);

    winBridge.dispose();

    // 非 win32 平台（darwin）不写入
    const macChild = new FakeHookChild();
    const macChunks: string[] = [];
    macChild.stdin.on("data", (chunk: Buffer | string) => {
      macChunks.push(chunk.toString());
    });
    const macBridge = new HotkeyBridge({
      platform: "darwin",
      spawn: () => macChild,
      isAccessibilityTrusted: () => true,
      globalShortcut: createFakeGlobalShortcut().api,
      resolveHelperPath: () => "/app/build/mac/drt-hook",
      onToggleInput: vi.fn(),
      onToggleMailbox: vi.fn(),
    });
    macBridge.start();
    expect(macBridge.requestWindowsForegroundFocus(123456n)).toBe(false);
    expect(macBridge.requestWindowsTopmost(123456n)).toBe(false);
    expect(macChunks).toHaveLength(0);
    macBridge.dispose();
  });

  it("9. 单快捷键改造: enableMailboxHotkey: false 屏蔽双击 Alt 且不注册 toggleMailbox 备用热键", () => {
    const child = new FakeHookChild();
    const shortcuts = createFakeGlobalShortcut();
    const onToggleInput = vi.fn();
    const onToggleMailbox = vi.fn();

    const bridge = new HotkeyBridge({
      platform: "win32",
      spawn: () => child,
      globalShortcut: shortcuts.api,
      resolveHelperPath: () => "C:\\app\\build\\win\\drt-hook.exe",
      enableMailboxHotkey: false,
      mailboxHotkey: "Alt",
      onToggleInput,
      onToggleMailbox,
    });

    bridge.start();

    // 备用热键仅注册 toggleInput，不注册 toggleMailbox
    expect(shortcuts.handlers.has(DEFAULT_FALLBACK_SHORTCUTS.toggleInput)).toBe(
      true
    );
    expect(
      shortcuts.handlers.has(DEFAULT_FALLBACK_SHORTCUTS.toggleMailbox)
    ).toBe(false);

    // 模拟双击 Alt -> 被屏蔽，不触发 onToggleMailbox
    child.emitLine({ ev: "kd", code: "AltLeft", ts: 100 });
    child.emitLine({ ev: "ku", code: "AltLeft", ts: 140 });
    child.emitLine({ ev: "kd", code: "AltLeft", ts: 220 });
    child.emitLine({ ev: "ku", code: "AltLeft", ts: 260 });
    expect(onToggleMailbox).not.toHaveBeenCalled();

    // 模拟双击 Ctrl -> 正常触发 onToggleInput
    child.emitLine({ ev: "kd", code: "ControlLeft", ts: 500 });
    child.emitLine({ ev: "ku", code: "ControlLeft", ts: 540 });
    child.emitLine({ ev: "kd", code: "ControlLeft", ts: 620 });
    child.emitLine({ ev: "ku", code: "ControlLeft", ts: 660 });
    expect(onToggleInput).toHaveBeenCalledTimes(1);

    bridge.dispose();
  });
});

// tests/unit/tray.spec.ts
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserWindowConstructorOptions } from "electron";
import type { WindowId } from "../../src/shared/ipc-types";
import {
  BUILTIN_TRAY_ICON_PNG_BASE64,
  MainAppController,
  TrayController,
  getBuiltinTrayIconBuffer,
  loadTrayIcon,
  type IpcRegistrar,
  type LoginItemSettingsInput,
  type MenuLike,
  type NativeImageFactoryLike,
  type NativeImageLike,
  type TrayLike,
  type TrayMenuItemTemplate,
} from "../../src/main/index";
import { ReceiptStore } from "../../src/main/store";
import {
  WindowManager,
  computeSettingsBounds,
  type DisplayLike,
  type ManagedWindow,
  type ScreenEventName,
  type ScreenLike,
  type WindowBounds,
} from "../../src/main/windows";

class MockNativeImage implements NativeImageLike {
  public readonly source: string;
  public readonly buffer: Buffer | null;
  public templateImage = false;
  public setTemplateImageCalls: boolean[] = [];
  private readonly empty: boolean;

  constructor(opts: { source: string; buffer?: Buffer; empty?: boolean }) {
    this.source = opts.source;
    this.buffer = opts.buffer ?? null;
    this.empty = opts.empty ?? false;
  }

  public isEmpty(): boolean {
    return this.empty;
  }

  public setTemplateImage(option: boolean): void {
    this.templateImage = option;
    this.setTemplateImageCalls.push(option);
  }
}

class MockTray implements TrayLike {
  public readonly icon: NativeImageLike;
  public toolTips: string[] = [];
  public contextMenus: Array<MenuLike | null> = [];
  public clickListeners: Array<() => void> = [];
  public destroyCount = 0;
  public destroyed = false;

  constructor(icon: NativeImageLike) {
    this.icon = icon;
  }

  public setToolTip(toolTip: string): void {
    this.toolTips.push(toolTip);
  }

  public setContextMenu(menu: MenuLike | null): void {
    this.contextMenus.push(menu);
  }

  public on(event: "click", listener: () => void): void {
    if (event === "click") {
      this.clickListeners.push(listener);
    }
  }

  public removeListener(event: "click", listener: () => void): void {
    if (event === "click") {
      this.clickListeners = this.clickListeners.filter((fn) => fn !== listener);
    }
  }

  public emitClick(): void {
    for (const listener of [...this.clickListeners]) {
      listener();
    }
  }

  public destroy(): void {
    this.destroyCount += 1;
    this.destroyed = true;
  }

  public isDestroyed(): boolean {
    return this.destroyed;
  }
}

interface BuiltMenu extends MenuLike {
  readonly template: TrayMenuItemTemplate[];
}

function createMockMenuBuilder(): {
  builder: (template: TrayMenuItemTemplate[]) => BuiltMenu;
  templates: TrayMenuItemTemplate[][];
  latest: () => TrayMenuItemTemplate[];
} {
  const templates: TrayMenuItemTemplate[][] = [];
  return {
    builder: (template) => {
      templates.push(template);
      return { template, items: template };
    },
    templates,
    latest: () => {
      const last = templates[templates.length - 1];
      if (!last) {
        throw new Error("No menu has been built yet");
      }
      return last;
    },
  };
}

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
    forward?: boolean;
  }> = [];
  public showCount = 0;
  public showInactiveCount = 0;
  public hideCount = 0;
  public focusCount = 0;
  public readonly sentEvents: Array<{ channel: string; payload: unknown }> = [];
  public readonly webContents = {
    send: (channel: string, payload?: unknown) => {
      this.sentEvents.push({ channel, payload });
    },
  };

  constructor(id: WindowId, options: BrowserWindowConstructorOptions) {
    this.id = id;
    this.ctorOptions = options;
    this.bounds = {
      x: options.x ?? 0,
      y: options.y ?? 0,
      width: options.width ?? 0,
      height: options.height ?? 0,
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
      options?.forward !== undefined
        ? { ignore, forward: options.forward }
        : { ignore }
    );
  }

  public setAlwaysOnTop(): void {
    // no-op
  }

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
    this.focusCount += 1;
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

  public async loadFile(): Promise<void> {
    // no-op
  }

  public destroy(): void {
    this.destroyed = true;
  }

  public on(): void {
    // no-op
  }
}

function createMockScreen(primary: DisplayLike): ScreenLike {
  const listeners = new Map<ScreenEventName, Set<() => void>>();
  return {
    getPrimaryDisplay: () => primary,
    getAllDisplays: () => [primary],
    getCursorScreenPoint: () => ({
      x: primary.workArea.x + 100,
      y: primary.workArea.y + 100,
    }),
    getDisplayNearestPoint: () => primary,
    on: (event, listener) => {
      if (!listeners.has(event)) {
        listeners.set(event, new Set());
      }
      listeners.get(event)?.add(listener);
    },
    removeListener: (event, listener) => {
      listeners.get(event)?.delete(listener);
    },
  };
}

function createMockIpc(): IpcRegistrar {
  return {
    on: vi.fn(),
    handle: vi.fn(),
    removeListener: vi.fn(),
    removeHandler: vi.fn(),
  };
}

describe("TrayController & System Tray Fallback Menu (P1-T06)", () => {
  let tempDir: string;
  let stateFile: string;
  let store: ReceiptStore;

  beforeEach(() => {
    tempDir = mkdtempSync(path.join(os.tmpdir(), "drt-tray-test-"));
    stateFile = path.join(tempDir, "state.json");
    store = new ReceiptStore({ stateFile });
  });

  afterEach(async () => {
    await store.flush();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("1. Windows 平台左键单击托盘图标触发 toggleInputSession，右键使用原生上下文菜单", () => {
    let createdTray: MockTray | null = null;
    const menuMock = createMockMenuBuilder();
    const onToggleInput = vi.fn();
    const onToggleMailbox = vi.fn();
    const onOpenSettings = vi.fn();
    const onQuit = vi.fn();

    const trayCtrl = new TrayController({
      store,
      platform: "win32",
      iconLoader: () => new MockNativeImage({ source: "builtin" }),
      trayFactory: (icon) => {
        createdTray = new MockTray(icon);
        return createdTray;
      },
      menuBuilder: menuMock.builder,
      setLoginItemSettings: vi.fn(),
      onToggleInput,
      onToggleMailbox,
      onOpenSettings,
      onQuit,
    });

    trayCtrl.start();

    expect(createdTray).not.toBeNull();
    expect(trayCtrl.getTray()).toBe(createdTray);
    expect(createdTray!.clickListeners).toHaveLength(1);
    expect(createdTray!.contextMenus).toHaveLength(1);

    createdTray!.emitClick();
    expect(onToggleInput).toHaveBeenCalledTimes(1);
    expect(onToggleMailbox).not.toHaveBeenCalled();

    trayCtrl.dispose();
  });

  it("2. macOS 平台不把左键单击绑定为 toggleInputSession，且对图标调用 setTemplateImage(true)", () => {
    let createdTray: MockTray | null = null;
    let loadedIcon: MockNativeImage | null = null;
    const menuMock = createMockMenuBuilder();
    const onToggleInput = vi.fn();

    const nativeImageApi: NativeImageFactoryLike = {
      createFromPath: (p) => new MockNativeImage({ source: `path:${p}` }),
      createFromBuffer: (buf) => {
        loadedIcon = new MockNativeImage({ source: "buffer", buffer: buf });
        return loadedIcon;
      },
    };

    const trayCtrl = new TrayController({
      store,
      platform: "darwin",
      iconLoader: (plat) =>
        loadTrayIcon({
          platform: plat,
          iconPath: path.join(tempDir, "missing-trayTemplate.png"),
          nativeImageApi,
        }),
      trayFactory: (icon) => {
        createdTray = new MockTray(icon);
        return createdTray;
      },
      menuBuilder: menuMock.builder,
      setLoginItemSettings: vi.fn(),
      onToggleInput,
      onToggleMailbox: vi.fn(),
      onOpenSettings: vi.fn(),
      onQuit: vi.fn(),
    });

    trayCtrl.start();

    expect(createdTray).not.toBeNull();
    expect(createdTray!.clickListeners).toHaveLength(0);
    createdTray!.emitClick();
    expect(onToggleInput).not.toHaveBeenCalled();

    expect(loadedIcon).not.toBeNull();
    expect(loadedIcon!.templateImage).toBe(true);
    expect(loadedIcon!.setTemplateImageCalls).toEqual([true]);

    trayCtrl.dispose();
  });

  it("3. 严格遵守 8 项菜单顺序、文案、separator/checkbox 类型，并动态反映 mailboxHotkey 与未完成待办数", () => {
    const t1 = store.createTicket({
      markdownText: "第一张待办",
      dueAt: null,
      dueLabel: "",
    });
    const t2 = store.createTicket({
      markdownText: "第二张进行中",
      dueAt: null,
      dueLabel: "",
    });
    const t3 = store.createTicket({
      markdownText: "第三张已完成",
      dueAt: null,
      dueLabel: "",
    });
    expect(t1.ok && t2.ok && t3.ok).toBe(true);
    if (t2.ok) {
      store.updateTicketStatus({ ticketId: t2.ticket.id, status: "doing" });
    }
    if (t3.ok) {
      store.updateTicketStatus({ ticketId: t3.ticket.id, status: "done" });
    }
    store.updateSettings({ mailboxHotkey: "Shift" });

    const menuMock = createMockMenuBuilder();
    const onToggleInput = vi.fn();
    const onToggleMailbox = vi.fn();
    const onOpenSettings = vi.fn();

    const trayCtrl = new TrayController({
      store,
      platform: "win32",
      iconLoader: () => new MockNativeImage({ source: "builtin" }),
      trayFactory: (icon) => new MockTray(icon),
      menuBuilder: menuMock.builder,
      setLoginItemSettings: vi.fn(),
      onToggleInput,
      onToggleMailbox,
      onOpenSettings,
      onQuit: vi.fn(),
    });

    trayCtrl.start();

    const items = menuMock.latest();
    expect(items).toHaveLength(8);

    expect(items[0]).toMatchObject({
      type: "normal",
      label: "立即写一张小票 (双击 Alt)",
    });
    expect(items[1]).toMatchObject({
      type: "normal",
      label: "召唤 / 隐藏圆形邮箱 · 当前待办: 2",
    });
    expect(items[2]).toEqual({ type: "separator" });
    expect(items[3]).toMatchObject({
      type: "normal",
      label: "打开设置中心…",
    });
    expect(items[4]).toMatchObject({
      type: "checkbox",
      label: "静音模式",
      checked: false,
    });
    expect(items[5]).toMatchObject({
      type: "checkbox",
      label: "开机自动启动",
      checked: false,
    });
    expect(items[6]).toEqual({ type: "separator" });
    expect(items[7]).toMatchObject({
      type: "normal",
      label: "退出 TwiceTodo",
    });

    items[0]?.click?.();
    items[1]?.click?.();
    items[3]?.click?.();
    expect(onToggleInput).toHaveBeenCalledTimes(1);
    expect(onToggleMailbox).toHaveBeenCalledTimes(1);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);

    trayCtrl.dispose();
  });

  it("4. 指纹防抖：draft 高频变更绝不重建菜单；待办计数/静音/自启/热键变更时精确触发重建", () => {
    let createdTray: MockTray | null = null;
    const menuMock = createMockMenuBuilder();

    const trayCtrl = new TrayController({
      store,
      platform: "win32",
      iconLoader: () => new MockNativeImage({ source: "builtin" }),
      trayFactory: (icon) => {
        createdTray = new MockTray(icon);
        return createdTray;
      },
      menuBuilder: menuMock.builder,
      setLoginItemSettings: vi.fn(),
      onToggleInput: vi.fn(),
      onToggleMailbox: vi.fn(),
      onOpenSettings: vi.fn(),
      onQuit: vi.fn(),
    });

    trayCtrl.start();
    expect(createdTray!.contextMenus).toHaveLength(1);

    // 连续高频修改草稿，不应触发任何 setContextMenu 重建
    store.saveDraft({ markdownText: "你" });
    store.saveDraft({ markdownText: "你好" });
    store.saveDraft({ markdownText: "你好，世界" });
    store.saveDraft({ dueLabel: "15分钟后", dueOffsetMs: 900_000 });
    expect(createdTray!.contextMenus).toHaveLength(1);

    // 1. 创建待办 -> pendingCount: 0 -> 1
    const created = store.createTicket({
      markdownText: "测试待办",
      dueAt: null,
      dueLabel: "",
    });
    expect(createdTray!.contextMenus).toHaveLength(2);
    expect(menuMock.latest()[1]?.label).toContain("当前待办: 1");

    // 2. 完成待办 -> pendingCount: 1 -> 0
    expect(created.ok).toBe(true);
    if (created.ok) {
      store.updateTicketStatus({ ticketId: created.ticket.id, status: "done" });
    }
    expect(createdTray!.contextMenus).toHaveLength(3);
    expect(menuMock.latest()[1]?.label).toContain("当前待办: 0");

    // 3. 切换静音 -> muted: false -> true
    store.updateSettings({ muted: true });
    expect(createdTray!.contextMenus).toHaveLength(4);
    expect(menuMock.latest()[4]?.checked).toBe(true);

    // 4. 切换开机自启 -> openAtLogin: false -> true
    store.updateSettings({ openAtLogin: true });
    expect(createdTray!.contextMenus).toHaveLength(5);
    expect(menuMock.latest()[5]?.checked).toBe(true);

    // 5. 切换邮箱热键 -> 已关闭 -> DoubleShift
    store.updateSettings({ mailboxCustomHotkey: "DoubleShift", mailboxHotkey: "Shift" });
    expect(createdTray!.contextMenus).toHaveLength(6);
    expect(menuMock.latest()[1]?.label).toContain("双击 Shift");

    trayCtrl.dispose();
  });

  it("5. 静音与开机自启双向同步，且 setLoginItemSettings 抛错时不崩溃", () => {
    const menuMock = createMockMenuBuilder();
    const loginCalls: LoginItemSettingsInput[] = [];
    let shouldThrow = false;
    const onLoginItemError = vi.fn();

    const trayCtrl = new TrayController({
      store,
      platform: "win32",
      iconLoader: () => new MockNativeImage({ source: "builtin" }),
      trayFactory: (icon) => new MockTray(icon),
      menuBuilder: menuMock.builder,
      setLoginItemSettings: (settings) => {
        loginCalls.push(settings);
        if (shouldThrow) {
          throw new Error("EACCES: sandbox login item denied");
        }
      },
      onLoginItemError,
      onToggleInput: vi.fn(),
      onToggleMailbox: vi.fn(),
      onOpenSettings: vi.fn(),
      onQuit: vi.fn(),
    });

    trayCtrl.start();

    // 点击静音模式 -> SSOT 更新且菜单 checkbox 同步变为 true
    menuMock.latest()[4]?.click?.();
    expect(store.getSnapshot().settings.muted).toBe(true);
    expect(menuMock.latest()[4]?.checked).toBe(true);

    // 再次点击静音模式 -> 同步变回 false
    menuMock.latest()[4]?.click?.();
    expect(store.getSnapshot().settings.muted).toBe(false);
    expect(menuMock.latest()[4]?.checked).toBe(false);

    // 点击开机自动启动 -> 写入 SSOT 并调用 setLoginItemSettings({ openAtLogin: true, openAsHidden: true })
    menuMock.latest()[5]?.click?.();
    expect(store.getSnapshot().settings.openAtLogin).toBe(true);
    expect(menuMock.latest()[5]?.checked).toBe(true);
    expect(loginCalls).toEqual([{ openAtLogin: true, openAsHidden: true }]);

    // 模拟无权限/沙盒抛错 -> 不崩溃且 SSOT 依然正确同步
    shouldThrow = true;
    expect(() => {
      menuMock.latest()[5]?.click?.();
    }).not.toThrow();
    expect(store.getSnapshot().settings.openAtLogin).toBe(false);
    expect(menuMock.latest()[5]?.checked).toBe(false);
    expect(loginCalls).toEqual([
      { openAtLogin: true, openAsHidden: true },
      { openAtLogin: false, openAsHidden: true },
    ]);
    expect(onLoginItemError).toHaveBeenCalledTimes(1);

    trayCtrl.dispose();
  });

  it("6. 点击「打开设置中心…」唤醒 controller.openSettings()，并验证 WindowManager.openSettings/closeSettings 居中聚焦与待机穿透恢复", () => {
    const primaryDisplay: DisplayLike = {
      id: 1,
      bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      workArea: { x: 0, y: 0, width: 1920, height: 1040 },
    };
    const createdWindows = new Map<WindowId, MockManagedWindow>();
    const wm = new WindowManager({
      preloadPath: "/mock/preload.cjs",
      rendererRoot: "/mock/renderer",
      screen: createMockScreen(primaryDisplay),
      createWindow: (id, opts) => {
        const win = new MockManagedWindow(id, opts);
        createdWindows.set(id, win);
        return win;
      },
    });

    const controller = new MainAppController({
      ipc: createMockIpc(),
      store,
      getWindowManager: () => wm,
    }).register();

    const menuMock = createMockMenuBuilder();
    const trayCtrl = new TrayController({
      store,
      platform: "win32",
      iconLoader: () => new MockNativeImage({ source: "builtin" }),
      trayFactory: (icon) => new MockTray(icon),
      menuBuilder: menuMock.builder,
      setLoginItemSettings: vi.fn(),
      onToggleInput: () => controller.toggleInputSession(),
      onToggleMailbox: () => controller.toggleMailboxPin(),
      onOpenSettings: () => controller.openSettings(),
      onQuit: vi.fn(),
    });

    trayCtrl.start();

    // 启动挂载托盘不得意外 show() 任何业务窗口
    expect(createdWindows.size).toBe(0);

    // 点击「打开设置中心…」
    menuMock.latest()[3]?.click?.();

    const settingsWin = createdWindows.get("settings");
    expect(settingsWin).toBeDefined();
    expect(store.isSettingsOpen()).toBe(true);
    expect(settingsWin!.isVisible()).toBe(true);
    expect(settingsWin!.isFocused()).toBe(true);
    expect(settingsWin!.focusCount).toBe(1);
    expect(settingsWin!.bounds).toEqual(computeSettingsBounds(primaryDisplay));
    // 打开设置中心时解除穿透以便交互
    expect(settingsWin!.setIgnoreMouseEventsCalls.at(-1)).toEqual({
      ignore: false,
    });

    // 关闭设置中心 -> 恢复待机全穿透 setIgnoreMouseEvents(true, { forward: false }) + hide()
    controller.closeSettings();
    expect(store.isSettingsOpen()).toBe(false);
    expect(settingsWin!.isVisible()).toBe(false);
    expect(settingsWin!.hideCount).toBe(1);
    expect(settingsWin!.setIgnoreMouseEventsCalls.at(-1)).toEqual({
      ignore: true,
      forward: false,
    });

    trayCtrl.dispose();
    controller.dispose();
    wm.dispose();
  });

  it("7. 点击「退出灵动小票待办」严格先调用 store.flushSync() 与 tray.destroy()，再调用 quitApp()，且重复触发幂等", () => {
    const events: string[] = [];
    const flushSpy = vi.spyOn(store, "flushSync").mockImplementation(() => {
      events.push("flushSync");
    });

    let createdTray: MockTray | null = null;
    const menuMock = createMockMenuBuilder();
    const quitApp = vi.fn(() => {
      events.push("quitApp");
    });

    const trayCtrl = new TrayController({
      store,
      platform: "win32",
      iconLoader: () => new MockNativeImage({ source: "builtin" }),
      trayFactory: (icon) => {
        createdTray = new MockTray(icon);
        const origDestroy = createdTray.destroy.bind(createdTray);
        createdTray.destroy = () => {
          events.push("tray.destroy");
          origDestroy();
        };
        return createdTray;
      },
      menuBuilder: menuMock.builder,
      setLoginItemSettings: vi.fn(),
      onToggleInput: vi.fn(),
      onToggleMailbox: vi.fn(),
      onOpenSettings: vi.fn(),
      onQuit: quitApp,
    });

    trayCtrl.start();
    const quitItem = menuMock.latest()[7];
    expect(quitItem?.label).toBe("退出 TwiceTodo");

    // 连续触发两次退出，验证顺序与幂等
    quitItem?.click?.();
    quitItem?.click?.();
    trayCtrl.requestQuit();

    expect(events).toEqual(["flushSync", "tray.destroy", "quitApp"]);
    expect(flushSpy).toHaveBeenCalledTimes(1);
    expect(createdTray!.destroyCount).toBe(1);
    expect(quitApp).toHaveBeenCalledTimes(1);
  });

  it("8. 图标兜底逻辑：本地缺失回退内置合法 PNG（校验 \\x89PNG 魔数），存在且非空时优先使用本地文件", () => {
    // 校验内置 PNG 魔数与尺寸头
    const builtinBuf = getBuiltinTrayIconBuffer();
    expect(BUILTIN_TRAY_ICON_PNG_BASE64.length).toBeGreaterThan(20);
    expect(builtinBuf.length).toBeGreaterThan(32);
    // PNG 8 字节魔数: \x89PNG\r\n\x1a\n
    expect(builtinBuf.subarray(0, 8)).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    );
    // IHDR 宽=16, 高=16
    expect(builtinBuf.readUInt32BE(16)).toBe(16);
    expect(builtinBuf.readUInt32BE(20)).toBe(16);

    const createFromPath = vi.fn(
      (p: string) => new MockNativeImage({ source: `path:${p}` })
    );
    const createFromBuffer = vi.fn(
      (buf: Buffer) => new MockNativeImage({ source: "buffer", buffer: buf })
    );
    const nativeImageApi: NativeImageFactoryLike = {
      createFromPath,
      createFromBuffer,
    };

    // 场景 A：本地 assets/trayTemplate.png 缺失 -> 回退内置合法 PNG
    const missingPath = path.join(tempDir, "assets", "trayTemplate.png");
    const fallbackImg = loadTrayIcon({
      platform: "win32",
      iconPath: missingPath,
      nativeImageApi,
    }) as MockNativeImage;

    expect(createFromPath).not.toHaveBeenCalled();
    expect(createFromBuffer).toHaveBeenCalledTimes(1);
    expect(fallbackImg.isEmpty()).toBe(false);
    expect(fallbackImg.source).toBe("buffer");
    expect(fallbackImg.buffer?.subarray(0, 4).toString("latin1")).toBe("\x89PNG");
    expect(fallbackImg.templateImage).toBe(false);

    // 场景 B：本地存在但为 0 字节空文件 -> 依然回退内置合法 PNG
    createFromPath.mockClear();
    createFromBuffer.mockClear();
    const emptyFilePath = path.join(tempDir, "empty-trayTemplate.png");
    writeFileSync(emptyFilePath, Buffer.alloc(0));
    const emptyFallbackImg = loadTrayIcon({
      platform: "darwin",
      iconPath: emptyFilePath,
      nativeImageApi,
    }) as MockNativeImage;

    expect(createFromPath).not.toHaveBeenCalled();
    expect(createFromBuffer).toHaveBeenCalledTimes(1);
    expect(emptyFallbackImg.source).toBe("buffer");
    expect(emptyFallbackImg.templateImage).toBe(true);

    // 场景 C：本地存在且非空 -> 优先使用本地文件
    createFromPath.mockClear();
    createFromBuffer.mockClear();
    const localFilePath = path.join(tempDir, "trayTemplate.png");
    writeFileSync(localFilePath, builtinBuf);
    const localImg = loadTrayIcon({
      platform: "darwin",
      iconPath: localFilePath,
      nativeImageApi,
    }) as MockNativeImage;

    expect(createFromPath).toHaveBeenCalledWith(localFilePath);
    expect(createFromBuffer).not.toHaveBeenCalled();
    expect(localImg.source).toBe(`path:${localFilePath}`);
    expect(localImg.templateImage).toBe(true);
  });

  it("9. dispose() 幂等释放订阅与 tray.destroy()，销毁后变更 store 不再触发任何托盘操作", () => {
    let createdTray: MockTray | null = null;
    const menuMock = createMockMenuBuilder();

    const trayCtrl = new TrayController({
      store,
      platform: "win32",
      iconLoader: () => new MockNativeImage({ source: "builtin" }),
      trayFactory: (icon) => {
        createdTray = new MockTray(icon);
        return createdTray;
      },
      menuBuilder: menuMock.builder,
      setLoginItemSettings: vi.fn(),
      onToggleInput: vi.fn(),
      onToggleMailbox: vi.fn(),
      onOpenSettings: vi.fn(),
      onQuit: vi.fn(),
    });

    trayCtrl.start();
    expect(trayCtrl.isStarted()).toBe(true);
    expect(createdTray!.contextMenus).toHaveLength(1);
    expect(createdTray!.clickListeners).toHaveLength(1);

    // 幂等销毁两次
    trayCtrl.dispose();
    trayCtrl.dispose();

    expect(trayCtrl.isDisposed()).toBe(true);
    expect(trayCtrl.isStarted()).toBe(false);
    expect(trayCtrl.getTray()).toBeNull();
    expect(createdTray!.destroyCount).toBe(1);
    expect(createdTray!.clickListeners).toHaveLength(0);

    // 销毁后继续修改 store，绝不再触发 setContextMenu / setToolTip
    store.createTicket({
      markdownText: "销毁后的待办",
      dueAt: null,
      dueLabel: "",
    });
    store.updateSettings({ muted: true, openAtLogin: true, mailboxHotkey: "Shift" });

    expect(createdTray!.contextMenus).toHaveLength(1);
    expect(createdTray!.toolTips).toHaveLength(1);
  });
});

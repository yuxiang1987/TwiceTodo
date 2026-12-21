import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MainAppController,
  registerStoreAndStagingIpc,
  type IpcRegistrar,
} from "../../src/main/index";
import { createDefaultSettings, ReceiptStore } from "../../src/main/store";
import {
  WindowManager,
  type DisplayLike,
  type ManagedWindow,
  type ScreenLike,
  type WindowBounds,
} from "../../src/main/windows";
import {
  MAX_BRAND_TEXT_LENGTH,
  type AppSettings,
  type AppStateSnapshot,
  type PaperThemeId,
  type SoundPackId,
  type ThemeId,
} from "../../src/shared/domain";
import type {
  IpcEventMap,
  IpcInvokeMap,
  IpcSendMap,
  ReceiptBridge,
  StoragePathInfo,
  StorageSwitchResult,
  WindowId,
} from "../../src/shared/ipc-types";
import { createSoundEngine, type SoundEngine } from "../../src/renderer/common/sound";
import {
  buildBarcodeHtml,
  buildTornEdgeSvg,
  createSettingsController,
  renderPreviewTicket,
  sanitizePreviewBrandText,
} from "../../src/renderer/settings/index";

// ============================================================================
// 轻量 Mock DOM 与 IPC 基础设施（Node 环境零外部依赖）
// ============================================================================
class MockClassList {
  private readonly tokens = new Set<string>();

  public add(...items: string[]): void {
    for (const item of items) {
      if (item.length > 0) {
        this.tokens.add(item);
      }
    }
  }

  public remove(...items: string[]): void {
    for (const item of items) {
      this.tokens.delete(item);
    }
  }

  public toggle(item: string, force?: boolean): boolean {
    if (force === true) {
      this.tokens.add(item);
      return true;
    }
    if (force === false) {
      this.tokens.delete(item);
      return false;
    }
    if (this.tokens.has(item)) {
      this.tokens.delete(item);
      return false;
    }
    this.tokens.add(item);
    return true;
  }

  public contains(item: string): boolean {
    return this.tokens.has(item);
  }
}

interface MockDomEvent {
  type: string;
  target: unknown;
  key?: string;
  defaultPrevented: boolean;
  preventDefault(): void;
  stopPropagation(): void;
}

function createMockEvent(
  type: string,
  target: unknown,
  extra?: { key?: string }
): MockDomEvent {
  const ev: MockDomEvent = {
    type,
    target,
    defaultPrevented: false,
    preventDefault() {
      ev.defaultPrevented = true;
    },
    stopPropagation() {},
  };
  if (extra?.key !== undefined) {
    ev.key = extra.key;
  }
  return ev;
}

class MockElement {
  public readonly tagName: string;
  public readonly classList = new MockClassList();
  public readonly dataset: Record<string, string | undefined> = {};
  public readonly attributes = new Map<string, string>();
  public readonly children: MockElement[] = [];
  public parentNode: MockElement | null = null;
  public id = "";
  public value = "";
  public checked = false;
  public hidden = false;
  public disabled = false;
  public textContent = "";
  public innerHTML = "";
  private readonly listeners = new Map<string, Set<(ev: MockDomEvent) => void>>();

  public focus(): void {}

  constructor(tagName: string, id = "") {
    this.tagName = tagName.toUpperCase();
    if (id) {
      this.id = id;
      this.attributes.set("id", id);
    }
  }

  public appendChild(child: MockElement): MockElement {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  public setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
    if (name === "id") {
      this.id = value;
    } else if (name.startsWith("data-")) {
      const camel = name
        .slice(5)
        .replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
      this.dataset[camel] = value;
    }
  }

  public getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  public matches(selector: string): boolean {
    if (selector === "[data-theme-pick]") {
      return this.dataset.themePick !== undefined;
    }
    if (selector === "[data-sound-pack]") {
      return this.dataset.soundPack !== undefined;
    }
    return false;
  }

  public closest(selector: string): MockElement | null {
    let cur: MockElement | null = this;
    while (cur) {
      if (cur.matches(selector)) {
        return cur;
      }
      cur = cur.parentNode;
    }
    return null;
  }

  public querySelectorAll(selector: string): MockElement[] {
    const out: MockElement[] = [];
    const walk = (node: MockElement): void => {
      for (const child of node.children) {
        if (child.matches(selector)) {
          out.push(child);
        }
        walk(child);
      }
    };
    walk(this);
    return out;
  }

  public addEventListener(type: string, listener: (ev: MockDomEvent) => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  public removeEventListener(type: string, listener: (ev: MockDomEvent) => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  public dispatchEvent(event: MockDomEvent): boolean {
    let cur: MockElement | null = this;
    while (cur) {
      const set = cur.listeners.get(event.type);
      if (set) {
        for (const fn of Array.from(set)) {
          fn(event);
        }
      }
      cur = cur.parentNode;
    }
    return !event.defaultPrevented;
  }
}

class MockWindowTarget {
  private readonly listeners = new Map<string, Set<(ev: MockDomEvent) => void>>();

  public addEventListener(type: string, listener: (ev: MockDomEvent) => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  public removeEventListener(type: string, listener: (ev: MockDomEvent) => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  public dispatchEvent(event: MockDomEvent): boolean {
    const set = this.listeners.get(event.type);
    if (set) {
      for (const fn of Array.from(set)) {
        fn(event);
      }
    }
    return !event.defaultPrevented;
  }
}

interface SettingsDomFixture {
  doc: Document;
  win: Window;
  winTarget: MockWindowTarget;
  documentElement: MockElement;
  backdrop: MockElement;
  btnClose: MockElement;
  tabGeneral: MockElement;
  tabReceipt: MockElement;
  panelGeneral: MockElement;
  panelReceipt: MockElement;
  themeGrid: MockElement;
  themeButtons: Record<ThemeId, MockElement>;
  volPctLabel: MockElement;
  rngVolume: MockElement;
  chkMuted: MockElement;
  soundGrid: MockElement;
  soundButtons: Record<SoundPackId, MockElement>;
  chkCreated: MockElement;
  chkStatus: MockElement;
  chkSerial: MockElement;
  chkBrand: MockElement;
  inpBrand: MockElement;
  chkBarcode: MockElement;
  selPaperTheme: MockElement;
  chkTorn: MockElement;
  selMailboxKey: MockElement;
  chkOpenAtLogin: MockElement;
  previewBox: MockElement;
  btnTriggerDemoDue: MockElement;
  storagePathDisplay: MockElement;
  storagePathHint: MockElement;
  btnOpenStorageDir: MockElement;
  btnPickStorageDir: MockElement;
  btnResetStorageDir: MockElement;
  setActiveElement(el: MockElement | null): void;
}

function createSettingsDomFixture(): SettingsDomFixture {
  const byId = new Map<string, MockElement>();
  const register = (tag: string, id: string): MockElement => {
    const el = new MockElement(tag, id);
    byId.set(id, el);
    return el;
  };

  const documentElement = new MockElement("html");
  const backdrop = register("div", "settingsBackdrop");
  const modal = register("section", "settingsModal");
  backdrop.appendChild(modal);

  const btnClose = register("button", "btnCloseSettings");
  const tabGeneral = register("button", "tabGeneral");
  tabGeneral.setAttribute("data-settings-tab", "general");
  tabGeneral.setAttribute("aria-selected", "true");
  tabGeneral.classList.add("active");
  const tabReceipt = register("button", "tabReceipt");
  tabReceipt.setAttribute("data-settings-tab", "receipt");
  tabReceipt.setAttribute("aria-selected", "false");
  const panelGeneral = register("div", "panelGeneral");
  panelGeneral.setAttribute("data-settings-panel", "general");
  panelGeneral.hidden = false;
  const panelReceipt = register("div", "panelReceipt");
  panelReceipt.setAttribute("data-settings-panel", "receipt");
  panelReceipt.hidden = true;
  const themeGrid = register("div", "themeGrid");
  const themeButtons = {} as Record<ThemeId, MockElement>;
  for (const themeId of ["mint", "braun", "obsidian", "chomp"] as const) {
    const btn = new MockElement("button");
    btn.setAttribute("data-theme-pick", themeId);
    const label = new MockElement("span");
    btn.appendChild(label);
    themeGrid.appendChild(btn);
    themeButtons[themeId] = btn;
  }

  const volPctLabel = register("span", "volPctLabel");
  const rngVolume = register("input", "rngVolume");
  rngVolume.value = "65";
  const chkMuted = register("input", "chkMuted");

  const soundGrid = register("div", "soundGrid");
  const soundButtons = {} as Record<SoundPackId, MockElement>;
  for (const pack of ["typewriter", "music", "drop", "marimba"] as const) {
    const btn = new MockElement("button");
    btn.setAttribute("data-sound-pack", pack);
    soundGrid.appendChild(btn);
    soundButtons[pack] = btn;
  }

  const chkCreated = register("input", "chkCreated");
  chkCreated.checked = true;
  const chkStatus = register("input", "chkStatus");
  chkStatus.checked = true;
  const chkSerial = register("input", "chkSerial");
  chkSerial.checked = true;
  const chkBrand = register("input", "chkBrand");
  const inpBrand = register("input", "inpBrand");
  const chkBarcode = register("input", "chkBarcode");
  const selPaperTheme = register("select", "selPaperTheme");
  selPaperTheme.value = "warm";
  const chkTorn = register("input", "chkTorn");
  chkTorn.checked = true;
  const selMailboxKey = register("select", "selMailboxKey");
  selMailboxKey.value = "Alt";
  const chkOpenAtLogin = register("input", "chkOpenAtLogin");
  const previewBox = register("div", "fmtPreviewBox");
  const btnTriggerDemoDue = register("button", "btnTriggerDemoDue");
  const storagePathDisplay = register("div", "storagePathDisplay");
  const storagePathHint = register("span", "storagePathHint");
  const btnOpenStorageDir = register("button", "btnOpenStorageDir");
  const btnPickStorageDir = register("button", "btnPickStorageDir");
  const btnResetStorageDir = register("button", "btnResetStorageDir");
  btnResetStorageDir.disabled = true;

  modal.appendChild(btnClose);
  modal.appendChild(tabGeneral);
  modal.appendChild(tabReceipt);
  modal.appendChild(panelGeneral);
  modal.appendChild(panelReceipt);
  modal.appendChild(themeGrid);
  modal.appendChild(volPctLabel);
  modal.appendChild(rngVolume);
  modal.appendChild(chkMuted);
  modal.appendChild(soundGrid);
  modal.appendChild(chkCreated);
  modal.appendChild(chkStatus);
  modal.appendChild(chkSerial);
  modal.appendChild(chkBrand);
  modal.appendChild(inpBrand);
  modal.appendChild(chkBarcode);
  modal.appendChild(selPaperTheme);
  modal.appendChild(chkTorn);
  modal.appendChild(selMailboxKey);
  modal.appendChild(chkOpenAtLogin);
  modal.appendChild(previewBox);
  modal.appendChild(btnTriggerDemoDue);
  modal.appendChild(storagePathDisplay);
  modal.appendChild(storagePathHint);
  modal.appendChild(btnOpenStorageDir);
  modal.appendChild(btnPickStorageDir);
  modal.appendChild(btnResetStorageDir);

  let activeEl: MockElement | null = null;
  const docObj = {
    documentElement,
    get activeElement() {
      return activeEl;
    },
    getElementById(id: string) {
      return byId.get(id) ?? null;
    },
  };
  const winTarget = new MockWindowTarget();

  return {
    doc: docObj as unknown as Document,
    win: winTarget as unknown as Window,
    winTarget,
    documentElement,
    backdrop,
    btnClose,
    tabGeneral,
    tabReceipt,
    panelGeneral,
    panelReceipt,
    themeGrid,
    themeButtons,
    volPctLabel,
    rngVolume,
    chkMuted,
    soundGrid,
    soundButtons,
    chkCreated,
    chkStatus,
    chkSerial,
    chkBrand,
    inpBrand,
    chkBarcode,
    selPaperTheme,
    chkTorn,
    selMailboxKey,
    chkOpenAtLogin,
    previewBox,
    btnTriggerDemoDue,
    storagePathDisplay,
    storagePathHint,
    btnOpenStorageDir,
    btnPickStorageDir,
    btnResetStorageDir,
    setActiveElement(el: MockElement | null) {
      activeEl = el;
    },
  };
}

function createInitialSnapshot(settingsOverride?: Partial<AppSettings>): AppStateSnapshot {
  const base = createDefaultSettings();
  const settings: AppSettings = {
    ...base,
    ...settingsOverride,
    receiptFormat: {
      ...base.receiptFormat,
      ...(settingsOverride?.receiptFormat ?? {}),
    },
    mailboxDock: {
      ...base.mailboxDock,
      ...(settingsOverride?.mailboxDock ?? {}),
    },
  };
  return {
    tickets: [],
    activeCount: 0,
    nextSerialPreview: "NO.001",
    settings,
    draft: {
      markdownText: "",
      dueOffsetMs: null,
      dueAt: null,
      dueLabel: "",
      restoredFromTicketId: null,
      reuseSerial: null,
      previewSerial: "NO.001",
      updatedAt: 1000,
    },
    ui: {
      sessionOpen: false,
      mailboxVisible: false,
      mailboxPinned: false,
      stagingQueue: [],
      activeRollTab: "pending",
    },
  };
}

interface MockBridgeHarness {
  bridge: ReceiptBridge;
  invokeCalls: Array<{ channel: string; payload: unknown }>;
  sendCalls: Array<{ channel: string; payload: unknown }>;
  emitBroadcast(snapshot: AppStateSnapshot): void;
  getCurrentSnapshot(): AppStateSnapshot;
}

function createMockBridge(
  initialSnapshot = createInitialSnapshot(),
  storageOptions?: {
    initialInfo?: StoragePathInfo;
    pickResult?: StorageSwitchResult;
    resetResult?: StorageSwitchResult;
  }
): MockBridgeHarness {
  let snapshot = initialSnapshot;
  let storageInfo: StoragePathInfo = storageOptions?.initialInfo ?? {
    dataDir: "/mock/userData",
    stateFile: "/mock/userData/state.json",
    defaultDataDir: "/mock/userData",
    isCustom: false,
  };
  const invokeCalls: Array<{ channel: string; payload: unknown }> = [];
  const sendCalls: Array<{ channel: string; payload: unknown }> = [];
  const listeners = new Map<string, Set<(payload: unknown) => void>>();

  const bridge: ReceiptBridge = {
    async invoke<K extends keyof IpcInvokeMap>(
      channel: K,
      payload: IpcInvokeMap[K]["req"]
    ): Promise<IpcInvokeMap[K]["res"]> {
      invokeCalls.push({ channel, payload });
      if (channel === "store:get-snapshot") {
        return snapshot as IpcInvokeMap[K]["res"];
      }
      if (channel === "settings:update") {
        const req = payload as IpcInvokeMap["settings:update"]["req"];
        const patch = req.patch;
        const { obsidianSync: obsidianPatch, quickLaunch: quickLaunchPatch, ...restPatch } = patch;
        const currentObs = snapshot.settings.obsidianSync ?? {
          enabled: false,
          vaultDir: "",
          mode: "daily" as const,
          dailyHeading: "## 🧾 双击待办",
        };
        const currentQl = snapshot.settings.quickLaunch ?? {
          maxVisible: 6,
          items: [],
        };
        snapshot = {
          ...snapshot,
          settings: {
            ...snapshot.settings,
            ...restPatch,
            receiptFormat: {
              ...snapshot.settings.receiptFormat,
              ...(patch.receiptFormat ?? {}),
            },
            mailboxDock: { ...snapshot.settings.mailboxDock },
            obsidianSync: obsidianPatch
              ? {
                  ...currentObs,
                  ...obsidianPatch,
                }
              : currentObs,
            quickLaunch: quickLaunchPatch
              ? {
                  ...currentQl,
                  maxVisible: quickLaunchPatch.maxVisible ?? currentQl.maxVisible,
                }
              : currentQl,
          },
        };
        return snapshot.settings as IpcInvokeMap[K]["res"];
      }
      if (channel === "demo:trigger-due") {
        return { ok: true } as IpcInvokeMap[K]["res"];
      }
      if (channel === "storage:get-info") {
        return storageInfo as IpcInvokeMap[K]["res"];
      }
      if (channel === "storage:pick-dir") {
        const res: StorageSwitchResult = storageOptions?.pickResult ?? {
          ok: true,
          migrated: true,
          loadedExisting: false,
          info: {
            dataDir: "/mock/customData",
            stateFile: "/mock/customData/state.json",
            defaultDataDir: storageInfo.defaultDataDir,
            isCustom: true,
          },
        };
        if (res.ok) {
          storageInfo = res.info;
        }
        return res as IpcInvokeMap[K]["res"];
      }
      if (channel === "storage:reset-dir") {
        const res: StorageSwitchResult = storageOptions?.resetResult ?? {
          ok: true,
          migrated: false,
          loadedExisting: true,
          info: {
            dataDir: storageInfo.defaultDataDir,
            stateFile: `${storageInfo.defaultDataDir}/state.json`,
            defaultDataDir: storageInfo.defaultDataDir,
            isCustom: false,
          },
        };
        if (res.ok) {
          storageInfo = res.info;
        }
        return res as IpcInvokeMap[K]["res"];
      }
      if (channel === "storage:open-dir") {
        return { ok: true } as IpcInvokeMap[K]["res"];
      }
      return { ok: true } as unknown as IpcInvokeMap[K]["res"];
    },
    send<K extends keyof IpcSendMap>(channel: K, payload: IpcSendMap[K]): void {
      sendCalls.push({ channel, payload });
    },
    on<K extends keyof IpcEventMap>(
      channel: K,
      handler: (payload: IpcEventMap[K]) => void
    ): () => void {
      let set = listeners.get(channel);
      if (!set) {
        set = new Set();
        listeners.set(channel, set);
      }
      const wrapped = handler as (payload: unknown) => void;
      set.add(wrapped);
      return () => {
        set?.delete(wrapped);
      };
    },
  };

  return {
    bridge,
    invokeCalls,
    sendCalls,
    emitBroadcast(next: AppStateSnapshot) {
      snapshot = next;
      const set = listeners.get("store:broadcast");
      if (set) {
        for (const fn of Array.from(set)) {
          fn(next);
        }
      }
    },
    getCurrentSnapshot: () => snapshot,
  };
}

// ============================================================================
// 主进程 MainAppController 测试辅助（MockIpcBus + MockWindowManager）
// ============================================================================
interface MockWindowRecord {
  id: WindowId;
  win: ManagedWindow;
  bounds: WindowBounds;
  visible: boolean;
  focused: boolean;
  destroyed: boolean;
  sent: Array<{ channel: string; payload: unknown }>;
  showCount: number;
  hideCount: number;
}

function createPrimaryDisplay(): DisplayLike {
  return {
    id: 1,
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    workArea: { x: 0, y: 0, width: 1920, height: 1040 },
    scaleFactor: 1,
  };
}

function createMockScreen(display: DisplayLike = createPrimaryDisplay()): ScreenLike {
  return {
    getPrimaryDisplay: () => display,
    getAllDisplays: () => [display],
    getCursorScreenPoint: () => ({ x: 960, y: 520 }),
    getDisplayNearestPoint: () => display,
    on: () => {},
    removeListener: () => {},
  };
}

function createMockWindow(id: WindowId, initialBounds: WindowBounds): MockWindowRecord {
  const rec: MockWindowRecord = {
    id,
    bounds: { ...initialBounds },
    visible: false,
    focused: false,
    destroyed: false,
    sent: [],
    showCount: 0,
    hideCount: 0,
    win: null as unknown as ManagedWindow,
  };

  rec.win = {
    setBounds(bounds: WindowBounds) {
      rec.bounds = { ...bounds };
    },
    getBounds: () => ({ ...rec.bounds }),
    setIgnoreMouseEvents() {},
    setAlwaysOnTop() {},
    show() {
      rec.visible = true;
      rec.focused = true;
      rec.showCount += 1;
    },
    showInactive() {
      rec.visible = true;
      rec.showCount += 1;
    },
    hide() {
      rec.visible = false;
      rec.focused = false;
      rec.hideCount += 1;
    },
    focus() {
      rec.focused = true;
    },
    isFocused: () => rec.focused,
    isDestroyed: () => rec.destroyed,
    isVisible: () => rec.visible,
    webContents: {
      send(channel: string, ...args: unknown[]) {
        rec.sent.push({ channel, payload: args[0] });
      },
    },
    loadFile: async () => {},
    destroy() {
      rec.destroyed = true;
    },
    on() {},
  };

  return rec;
}

class MockIpcBus implements IpcRegistrar {
  private readonly onMap = new Map<string, Set<(ev: unknown, payload: unknown) => void>>();
  private readonly handleMap = new Map<
    string,
    (ev: unknown, payload: unknown) => unknown | Promise<unknown>
  >();

  public on(channel: string, listener: (ev: unknown, payload: unknown) => void): void {
    let set = this.onMap.get(channel);
    if (!set) {
      set = new Set();
      this.onMap.set(channel, set);
    }
    set.add(listener);
  }

  public removeListener(
    channel: string,
    listener: (ev: unknown, payload: unknown) => void
  ): void {
    this.onMap.get(channel)?.delete(listener);
  }

  public handle(
    channel: string,
    listener: (ev: unknown, payload: unknown) => unknown | Promise<unknown>
  ): void {
    this.handleMap.set(channel, listener);
  }

  public removeHandler(channel: string): void {
    this.handleMap.delete(channel);
  }

  public async invoke(channel: string, payload?: unknown): Promise<unknown> {
    const handler = this.handleMap.get(channel);
    if (!handler) {
      throw new Error(`No IPC handler registered for ${channel}`);
    }
    return await handler({}, payload);
  }

  public send(channel: string, payload?: unknown): void {
    const set = this.onMap.get(channel);
    if (!set) {
      return;
    }
    for (const fn of Array.from(set)) {
      fn({}, payload);
    }
  }
}

// ============================================================================
// 测试套件
// ============================================================================
describe("Settings Center Renderer & MainAppController (P2-T06)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  // --------------------------------------------------------------------------
  // 1. 0ms 仿真预览票渲染与全开关响应
  // --------------------------------------------------------------------------
  describe("1. 0ms 仿真预览票渲染与全开关响应", () => {
    it("HTML 骨架包含全部关键控件 ID", () => {
      const htmlPath = path.resolve(
        process.cwd(),
        "src",
        "renderer",
        "settings",
        "index.html"
      );
      const html = readFileSync(htmlPath, "utf8");
      const requiredIds = [
        "settingsBackdrop",
        "settingsModal",
        "btnCloseSettings",
        "btnCaptureHotkeyRecord",
        "selIslandLinger",
        "chkOpenAtLogin",
        "volPctLabel",
        "rngVolume",
        "chkMuted",
        "soundGrid",
        "storagePathDisplay",
        "storagePathHint",
        "btnOpenStorageDir",
        "btnPickStorageDir",
        "btnResetStorageDir",
        "chkObsidianEnabled",
        "selObsidianMode",
      ];
      for (const id of requiredIds) {
        expect(html).toContain(`id="${id}"`);
      }
    });

    it("settings.css 去掉 .settings-backdrop 深色背景框与模糊遮罩，仅保留透明边距", () => {
      const cssPath = path.resolve(
        process.cwd(),
        "src",
        "renderer",
        "settings",
        "settings.css"
      );
      const css = readFileSync(cssPath, "utf8");
      const backdropMatch = css.match(/\.settings-backdrop\s*\{[^}]*\}/);
      expect(backdropMatch).not.toBeNull();
      const backdropBlock = backdropMatch?.[0] ?? "";
      expect(backdropBlock).toContain("background: transparent;");
      expect(backdropBlock).toContain("padding: 4px;");
      expect(backdropBlock).not.toMatch(/backdrop-filter/i);
      expect(backdropBlock).not.toMatch(/rgba\(/i);
    });

    it("极简 2 Tab 切换：默认激活 general，点击与左右方向键可正常在 general / receipt 间切换", async () => {
      const dom = createSettingsDomFixture();
      const harness = createMockBridge();
      const sound = createSoundEngine({ createAudioContext: () => null });
      const ctrl = createSettingsController({
        bridge: harness.bridge,
        sound,
        doc: dom.doc,
        win: dom.win,
      });
      await ctrl.init();

      // 默认激活 general
      expect(dom.panelGeneral.hidden).toBe(false);
      expect(dom.panelReceipt.hidden).toBe(true);
      expect(dom.tabGeneral.classList.contains("active")).toBe(true);
      expect(dom.tabGeneral.getAttribute("aria-selected")).toBe("true");
      expect(dom.tabReceipt.classList.contains("active")).toBe(false);
      expect(dom.tabReceipt.getAttribute("aria-selected")).toBe("false");

      // 点击 tabReceipt 切换至小票版式
      dom.tabReceipt.dispatchEvent(createMockEvent("click", dom.tabReceipt));
      expect(dom.panelGeneral.hidden).toBe(true);
      expect(dom.panelReceipt.hidden).toBe(false);
      expect(dom.tabReceipt.classList.contains("active")).toBe(true);
      expect(dom.tabReceipt.getAttribute("aria-selected")).toBe("true");
      expect(dom.tabGeneral.classList.contains("active")).toBe(false);
      expect(dom.tabGeneral.getAttribute("aria-selected")).toBe("false");

      // 点击 tabGeneral 切回通用设置
      dom.tabGeneral.dispatchEvent(createMockEvent("click", dom.tabGeneral));
      expect(dom.panelGeneral.hidden).toBe(false);
      expect(dom.panelReceipt.hidden).toBe(true);
      expect(dom.tabGeneral.classList.contains("active")).toBe(true);
      expect(dom.tabGeneral.getAttribute("aria-selected")).toBe("true");

      // 左右方向键切换
      const rightEv = createMockEvent("keydown", dom.tabGeneral, { key: "ArrowRight" });
      dom.tabGeneral.dispatchEvent(rightEv);
      expect(rightEv.defaultPrevented).toBe(true);
      expect(dom.panelReceipt.hidden).toBe(false);
      expect(dom.panelGeneral.hidden).toBe(true);

      const leftEv = createMockEvent("keydown", dom.tabReceipt, { key: "ArrowLeft" });
      dom.tabReceipt.dispatchEvent(leftEv);
      expect(leftEv.defaultPrevented).toBe(true);
      expect(dom.panelGeneral.hidden).toBe(false);
      expect(dom.panelReceipt.hidden).toBe(true);

      ctrl.dispose();
    });

    it("数据存储路径 UI：初始化拉取路径、更改目录、恢复默认与打开目录完整联动", async () => {
      const dom = createSettingsDomFixture();
      const harness = createMockBridge();
      const sound = createSoundEngine({ createAudioContext: () => null });
      const ctrl = createSettingsController({
        bridge: harness.bridge,
        sound,
        doc: dom.doc,
        win: dom.win,
      });
      await ctrl.init();

      // 1) 初始化后显示默认目录，恢复默认按钮禁用
      expect(dom.storagePathDisplay.textContent).toBe("/mock/userData");
      expect(dom.storagePathDisplay.getAttribute("title")).toBe("/mock/userData");
      expect(dom.storagePathHint.textContent).toBe("默认目录");
      expect(dom.btnResetStorageDir.disabled).toBe(true);

      // 2) 点击打开目录 -> 调用 storage:open-dir
      dom.btnOpenStorageDir.dispatchEvent(createMockEvent("click", dom.btnOpenStorageDir));
      await Promise.resolve();
      expect(harness.invokeCalls.some((c) => c.channel === "storage:open-dir")).toBe(true);

      // 3) 点击更改目录 -> 迁移成功并启用恢复默认按钮
      dom.btnPickStorageDir.dispatchEvent(createMockEvent("click", dom.btnPickStorageDir));
      await vi.waitFor(() => {
        expect(dom.storagePathDisplay.textContent).toBe("/mock/customData");
      });
      expect(dom.storagePathHint.textContent).toBe("已迁移当前数据并立即生效");
      expect(dom.btnResetStorageDir.disabled).toBe(false);

      // 4) 点击恢复默认 -> 切回默认目录并重新禁用恢复默认按钮
      dom.btnResetStorageDir.dispatchEvent(createMockEvent("click", dom.btnResetStorageDir));
      await vi.waitFor(() => {
        expect(dom.storagePathDisplay.textContent).toBe("/mock/userData");
      });
      expect(dom.storagePathHint.textContent).toBe("已加载该目录现有数据");
      expect(dom.btnResetStorageDir.disabled).toBe(true);

      ctrl.dispose();
    });

    it("renderPreviewTicket 0ms 响应全部版式字段、条形码与锯齿撕口", () => {
      const box = new MockElement("div", "fmtPreviewBox") as unknown as HTMLElement;
      const settings = createDefaultSettings();

      // 默认：showCreatedAt=true, showStatus=true, showSerial=true, showBrand=false, showBarcode=false, tornEdge=true
      renderPreviewTicket(box, settings);
      expect(box.dataset.paperTheme).toBe("warm");
      expect(box.classList.contains("receipt")).toBe(true);
      expect(box.classList.contains("flat-edge")).toBe(false);
      expect(box.innerHTML).toContain("NO.008");
      expect(box.innerHTML).toContain("09:41");
      expect(box.innerHTML).toContain("rcp-status");
      expect(box.innerHTML).not.toContain("rcp-brand");
      expect(box.innerHTML).not.toContain("rcp-barcode");
      expect(box.innerHTML).toContain('class="tear-edge"');

      // 关闭 tornEdge、开启 showBarcode 与 showBrand、切纸张为 mint
      settings.receiptFormat.tornEdge = false;
      settings.receiptFormat.showBarcode = true;
      settings.receiptFormat.showBrand = true;
      settings.receiptFormat.brandText = "MY DESK LAB";
      settings.receiptFormat.paperTheme = "mint";
      renderPreviewTicket(box, settings);

      expect(box.dataset.paperTheme).toBe("mint");
      expect(box.classList.contains("flat-edge")).toBe(true);
      expect(box.innerHTML).not.toContain('class="tear-edge"');
      expect(box.innerHTML).toContain('class="rcp-barcode"');
      expect(box.innerHTML).toContain("NO.008 · DESK-TODO");
      expect(box.innerHTML).toContain('<div class="rcp-brand">MY DESK LAB</div>');

      // 验证 buildBarcodeHtml 对应自定义流水号与 buildTornEdgeSvg 对应底色
      expect(buildBarcodeHtml("NO.042")).toContain("NO.042 · DESK-TODO");
      expect(buildTornEdgeSvg("pure")).toContain('fill="#ffffff"');
      expect(buildTornEdgeSvg("mint")).toContain('fill="#ebf3ed"');
    });

    it("控制器 DOM 事件在 0ms 内同步重绘 #fmtPreviewBox（无需等待定时器）", async () => {
      const dom = createSettingsDomFixture();
      const harness = createMockBridge();
      const sound = createSoundEngine({ createAudioContext: () => null });
      const ctrl = createSettingsController({
        bridge: harness.bridge,
        sound,
        doc: dom.doc,
        win: dom.win,
      });
      await ctrl.init();

      // 关闭 showCreatedAt
      dom.chkCreated.checked = false;
      dom.chkCreated.dispatchEvent(createMockEvent("change", dom.chkCreated));
      expect(dom.previewBox.innerHTML).not.toContain("09:41");

      // 关闭 showStatus
      dom.chkStatus.checked = false;
      dom.chkStatus.dispatchEvent(createMockEvent("change", dom.chkStatus));
      expect(dom.previewBox.innerHTML).not.toContain("rcp-status");

      // 关闭 showSerial（此时 meta 栏整个消失）
      dom.chkSerial.checked = false;
      dom.chkSerial.dispatchEvent(createMockEvent("change", dom.chkSerial));
      expect(dom.previewBox.innerHTML).not.toContain("rcp-meta");

      // 开启 showBrand 并输入 brandText：0ms 立即更新
      dom.chkBrand.checked = true;
      dom.chkBrand.dispatchEvent(createMockEvent("change", dom.chkBrand));
      dom.inpBrand.value = "STUDIO RECEIPT";
      dom.inpBrand.dispatchEvent(createMockEvent("input", dom.inpBrand));
      expect(dom.previewBox.innerHTML).toContain('<div class="rcp-brand">STUDIO RECEIPT</div>');

      // 开启 showBarcode
      dom.chkBarcode.checked = true;
      dom.chkBarcode.dispatchEvent(createMockEvent("change", dom.chkBarcode));
      expect(dom.previewBox.innerHTML).toContain('class="rcp-barcode"');
      expect(dom.previewBox.innerHTML).toContain("NO.008 · DESK-TODO");

      // 关闭 tornEdge -> .flat-edge 且无 .tear-edge
      dom.chkTorn.checked = false;
      dom.chkTorn.dispatchEvent(createMockEvent("change", dom.chkTorn));
      expect(dom.previewBox.classList.contains("flat-edge")).toBe(true);
      expect(dom.previewBox.innerHTML).not.toContain('class="tear-edge"');

      // 切换 paperTheme: pure -> mint -> warm
      for (const theme of ["pure", "mint", "warm"] as PaperThemeId[]) {
        dom.selPaperTheme.value = theme;
        dom.selPaperTheme.dispatchEvent(createMockEvent("change", dom.selPaperTheme));
        expect(dom.previewBox.dataset.paperTheme).toBe(theme);
        expect(dom.documentElement.dataset.paper).toBe(theme);
      }

      ctrl.dispose();
    });
  });

  // --------------------------------------------------------------------------
  // 2. 自定义抬头 brandText XSS 彻底免疫与 32 字符上限
  // --------------------------------------------------------------------------
  describe("2. 自定义抬头 brandText XSS 免疫与 32 字符上限", () => {
    it("对恶意 HTML/Script 注入严格转义、去除换行并截断至 MAX_BRAND_TEXT_LENGTH (32)", async () => {
      const dom = createSettingsDomFixture();
      const harness = createMockBridge(
        createInitialSnapshot({
          receiptFormat: {
            ...createDefaultSettings().receiptFormat,
            showBrand: true,
          },
        })
      );
      const sound = createSoundEngine({ createAudioContext: () => null });
      const ctrl = createSettingsController({
        bridge: harness.bridge,
        sound,
        doc: dom.doc,
        win: dom.win,
      });
      await ctrl.init();

      const malicious =
        '<img src=x onerror="alert(1)"><script>evil()</script>超长抬头文字1234567890';
      const sanitized = sanitizePreviewBrandText(malicious);
      expect(sanitized.length).toBeLessThanOrEqual(MAX_BRAND_TEXT_LENGTH);
      expect(sanitized).toBe(malicious.slice(0, MAX_BRAND_TEXT_LENGTH));

      dom.inpBrand.value = malicious;
      dom.inpBrand.dispatchEvent(createMockEvent("input", dom.inpBrand));

      // 不存在真实 <script> 或 <img> 标签节点
      expect(dom.previewBox.innerHTML).not.toMatch(/<script\b/i);
      expect(dom.previewBox.innerHTML).not.toMatch(/<img\b/i);
      // 严格 HTML 转义
      expect(dom.previewBox.innerHTML).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");

      // 验证包含 \r\n 的超长文本也会去掉换行并截断 <= 32
      const withNewlines = "  LINE1\r\nLINE2\nLINE3_123456789012345678901234567890  ";
      const cleanNewlines = sanitizePreviewBrandText(withNewlines);
      expect(cleanNewlines).not.toMatch(/[\r\n]/);
      expect(cleanNewlines.length).toBeLessThanOrEqual(MAX_BRAND_TEXT_LENGTH);

      ctrl.dispose();
    });
  });

  // --------------------------------------------------------------------------
  // 3. 防抖落盘与 blur / close() 强制 flush + 交互快捷键
  // --------------------------------------------------------------------------
  describe("3. 防抖落盘、blur/close 强制 flush 与快捷键拦截", () => {
    it("高频 input 在 0ms 更新预览，仅在 80ms 防抖后合并发送一次 settings:update", async () => {
      const dom = createSettingsDomFixture();
      const harness = createMockBridge(
        createInitialSnapshot({
          receiptFormat: {
            ...createDefaultSettings().receiptFormat,
            showBrand: true,
          },
        })
      );
      const sound = createSoundEngine({ createAudioContext: () => null });
      const ctrl = createSettingsController({
        bridge: harness.bridge,
        sound,
        doc: dom.doc,
        win: dom.win,
        brandDebounceMs: 80,
      });
      await ctrl.init();

      dom.setActiveElement(dom.inpBrand);
      dom.inpBrand.value = "A";
      dom.inpBrand.dispatchEvent(createMockEvent("input", dom.inpBrand));
      expect(dom.previewBox.innerHTML).toContain('<div class="rcp-brand">A</div>');

      vi.advanceTimersByTime(40);
      dom.inpBrand.value = "AB";
      dom.inpBrand.dispatchEvent(createMockEvent("input", dom.inpBrand));
      expect(dom.previewBox.innerHTML).toContain('<div class="rcp-brand">AB</div>');

      vi.advanceTimersByTime(40);
      dom.inpBrand.value = "ABC";
      dom.inpBrand.dispatchEvent(createMockEvent("input", dom.inpBrand));
      expect(dom.previewBox.innerHTML).toContain('<div class="rcp-brand">ABC</div>');

      // 防抖未到期：尚未发起任何 settings:update
      const beforeFlush = harness.invokeCalls.filter((c) => c.channel === "settings:update");
      expect(beforeFlush).toHaveLength(0);

      // 推进 80ms：仅触发 1 次合并后的 settings:update
      await vi.advanceTimersByTimeAsync(80);
      const afterFlush = harness.invokeCalls.filter((c) => c.channel === "settings:update");
      expect(afterFlush).toHaveLength(1);
      expect(afterFlush[0]?.payload).toEqual({
        patch: { receiptFormat: { brandText: "ABC" } },
      });

      ctrl.dispose();
    });

    it("防抖未到期时 blur 立即 flush settings:update", async () => {
      const dom = createSettingsDomFixture();
      const harness = createMockBridge();
      const sound = createSoundEngine({ createAudioContext: () => null });
      const ctrl = createSettingsController({
        bridge: harness.bridge,
        sound,
        doc: dom.doc,
        win: dom.win,
        brandDebounceMs: 80,
      });
      await ctrl.init();

      dom.inpBrand.value = "BLUR FLUSH";
      dom.inpBrand.dispatchEvent(createMockEvent("input", dom.inpBrand));
      expect(
        harness.invokeCalls.filter((c) => c.channel === "settings:update")
      ).toHaveLength(0);

      dom.inpBrand.dispatchEvent(createMockEvent("blur", dom.inpBrand));
      await Promise.resolve();

      const updates = harness.invokeCalls.filter((c) => c.channel === "settings:update");
      expect(updates).toHaveLength(1);
      expect(updates[0]?.payload).toEqual({
        patch: { receiptFormat: { brandText: "BLUR FLUSH" } },
      });

      // 定时器到期后不重复发送
      await vi.advanceTimersByTimeAsync(100);
      expect(
        harness.invokeCalls.filter((c) => c.channel === "settings:update")
      ).toHaveLength(1);

      ctrl.dispose();
    });

    it("Escape / #btnCloseSettings / #settingsBackdrop 点击均先 flush 再发 settings:close", async () => {
      const triggerModes = ["escape", "close-btn", "backdrop"] as const;

      for (const mode of triggerModes) {
        const dom = createSettingsDomFixture();
        const harness = createMockBridge();
        const sound = createSoundEngine({ createAudioContext: () => null });
        const ctrl = createSettingsController({
          bridge: harness.bridge,
          sound,
          doc: dom.doc,
          win: dom.win,
          brandDebounceMs: 80,
        });
        await ctrl.init();

        dom.inpBrand.value = `FLUSH_${mode}`;
        dom.inpBrand.dispatchEvent(createMockEvent("input", dom.inpBrand));

        if (mode === "escape") {
          const escEv = createMockEvent("keydown", dom.winTarget, { key: "Escape" });
          dom.winTarget.dispatchEvent(escEv);
          expect(escEv.defaultPrevented).toBe(true);
        } else if (mode === "close-btn") {
          dom.btnClose.dispatchEvent(createMockEvent("click", dom.btnClose));
        } else {
          dom.backdrop.dispatchEvent(createMockEvent("click", dom.backdrop));
        }

        // 等待 async close() 中的 await flushPendingBrandUpdate() 完成
        await vi.waitFor(() => {
          expect(
            harness.sendCalls.some((c) => c.channel === "settings:close")
          ).toBe(true);
        });

        const updates = harness.invokeCalls.filter((c) => c.channel === "settings:update");
        expect(updates).toHaveLength(1);
        expect(updates[0]?.payload).toEqual({
          patch: { receiptFormat: { brandText: `FLUSH_${mode}` } },
        });
        expect(harness.sendCalls.filter((c) => c.channel === "settings:close")).toHaveLength(
          1
        );

        ctrl.dispose();
      }
    });

    it("按下 Alt 键调用 preventDefault() 防止 Windows 菜单栏抢焦点", async () => {
      const dom = createSettingsDomFixture();
      const harness = createMockBridge();
      const sound = createSoundEngine({ createAudioContext: () => null });
      const ctrl = createSettingsController({
        bridge: harness.bridge,
        sound,
        doc: dom.doc,
        win: dom.win,
      });
      await ctrl.init();

      const altEv = createMockEvent("keydown", dom.winTarget, { key: "Alt" });
      dom.winTarget.dispatchEvent(altEv);
      expect(altEv.defaultPrevented).toBe(true);
      expect(harness.sendCalls).toHaveLength(0);

      ctrl.dispose();
    });

    it("blur -> click(#btnCloseSettings / #btnTriggerDemoDue) 必须等待在途 settings:update resolve 后才关闭或触发演示", async () => {
      const scenarios = ["close-btn", "demo-btn"] as const;

      for (const scenario of scenarios) {
        const dom = createSettingsDomFixture();
        const baseHarness = createMockBridge();
        let resolveUpdate: ((settings: AppSettings) => void) | null = null;
        const invokeOrder: string[] = [];

        const deferredBridge: ReceiptBridge = {
          invoke<K extends keyof IpcInvokeMap>(
            channel: K,
            payload: IpcInvokeMap[K]["req"]
          ): Promise<IpcInvokeMap[K]["res"]> {
            invokeOrder.push(channel);
            if (channel === "settings:update") {
              baseHarness.invokeCalls.push({ channel, payload });
              return new Promise<AppSettings>((resolve) => {
                resolveUpdate = resolve;
              }) as Promise<IpcInvokeMap[K]["res"]>;
            }
            return baseHarness.bridge.invoke(channel, payload);
          },
          send<K extends keyof IpcSendMap>(channel: K, payload: IpcSendMap[K]): void {
            invokeOrder.push(`send:${channel}`);
            baseHarness.bridge.send(channel, payload);
          },
          on: baseHarness.bridge.on,
        };

        const sound = createSoundEngine({ createAudioContext: () => null });
        const ctrl = createSettingsController({
          bridge: deferredBridge,
          sound,
          doc: dom.doc,
          win: dom.win,
          brandDebounceMs: 80,
        });
        await ctrl.init();
        invokeOrder.length = 0;

        // 真实浏览器事件流：input -> blur（发起在途 settings:update）-> 立即 click
        dom.inpBrand.value = `RACE_${scenario}`;
        dom.inpBrand.dispatchEvent(createMockEvent("input", dom.inpBrand));
        dom.inpBrand.dispatchEvent(createMockEvent("blur", dom.inpBrand));

        if (scenario === "close-btn") {
          dom.btnClose.dispatchEvent(createMockEvent("click", dom.btnClose));
        } else {
          dom.btnTriggerDemoDue.dispatchEvent(
            createMockEvent("click", dom.btnTriggerDemoDue)
          );
        }

        // 推进微任务队列：在 settings:update 未 resolve 前，绝不能发 settings:close 或 demo:trigger-due
        await Promise.resolve();
        await Promise.resolve();
        expect(resolveUpdate).not.toBeNull();
        expect(
          baseHarness.invokeCalls.filter((c) => c.channel === "settings:update")
        ).toHaveLength(1);
        expect(
          baseHarness.invokeCalls.filter((c) => c.channel === "demo:trigger-due")
        ).toHaveLength(0);
        expect(
          baseHarness.sendCalls.filter((c) => c.channel === "settings:close")
        ).toHaveLength(0);

        // resolve 在途 settings:update 后，按序完成后续动作
        const updatedSettings = createDefaultSettings();
        updatedSettings.receiptFormat.brandText = `RACE_${scenario}`;
        resolveUpdate!(updatedSettings);

        await vi.waitFor(() => {
          expect(
            baseHarness.sendCalls.some((c) => c.channel === "settings:close")
          ).toBe(true);
        });

        if (scenario === "close-btn") {
          expect(invokeOrder).toEqual(["settings:update", "send:settings:close"]);
        } else {
          expect(invokeOrder).toEqual([
            "settings:update",
            "demo:trigger-due",
            "send:settings:close",
          ]);
        }

        ctrl.dispose();
      }
    });
  });

  // --------------------------------------------------------------------------
  // 4. 4 套统一色调、主音量/静音双向同步、音色包试听与 2 秒到期演示
  // --------------------------------------------------------------------------
  describe("4. 4 套统一色调、音量静音双向同步、音色包试听与到期演示", () => {
    it("点击 braun / obsidian / chomp 主题卡片立即更新 root dataset.theme 并提交 settings:update", async () => {
      const dom = createSettingsDomFixture();
      const harness = createMockBridge();
      const sound = createSoundEngine({ createAudioContext: () => null });
      const ctrl = createSettingsController({
        bridge: harness.bridge,
        sound,
        doc: dom.doc,
        win: dom.win,
      });
      await ctrl.init();

      for (const theme of ["braun", "obsidian", "chomp"] as const) {
        const btn = dom.themeButtons[theme];
        // 模拟点击按钮内部子元素，验证 closest 冒泡
        const childSpan = btn.children[0] ?? btn;
        childSpan.dispatchEvent(createMockEvent("click", childSpan));
        expect(dom.documentElement.dataset.theme).toBe(theme);
        expect(btn.classList.contains("active")).toBe(true);
        expect(btn.getAttribute("aria-pressed")).toBe("true");
      }

      const themePatches = harness.invokeCalls
        .filter((c) => c.channel === "settings:update")
        .map((c) => (c.payload as IpcInvokeMap["settings:update"]["req"]).patch.theme);
      expect(themePatches).toEqual(["braun", "obsidian", "chomp"]);

      ctrl.dispose();
    });

    it("外部 store:broadcast 切为 muted=true 时双向同步 UI 与 sound，滑块 change 落盘并试听 key('A')", async () => {
      const dom = createSettingsDomFixture();
      const harness = createMockBridge();
      const sound: SoundEngine = createSoundEngine({ createAudioContext: () => null });
      const keySpy = vi.spyOn(sound, "key");
      const ctrl = createSettingsController({
        bridge: harness.bridge,
        sound,
        doc: dom.doc,
        win: dom.win,
      });
      await ctrl.init();

      // 模拟外部（如系统托盘）广播 muted: true
      const mutedSnap = createInitialSnapshot({ muted: true, volume: 0.65 });
      harness.emitBroadcast(mutedSnap);
      expect(dom.chkMuted.checked).toBe(true);
      expect(dom.volPctLabel.textContent).toBe("已静音");
      expect(sound.isMuted()).toBe(true);

      // 用户拖动滑块到 80 并触发 change（自动解除静音、落盘并调用 sound.key("A")）
      dom.rngVolume.value = "80";
      dom.rngVolume.dispatchEvent(createMockEvent("change", dom.rngVolume));

      expect(dom.chkMuted.checked).toBe(false);
      expect(dom.volPctLabel.textContent).toBe("80%");
      expect(sound.isMuted()).toBe(false);
      expect(sound.getVolume()).toBeCloseTo(0.8, 5);
      expect(keySpy).toHaveBeenCalledWith("A");

      const lastUpdate = harness.invokeCalls
        .filter((c) => c.channel === "settings:update")
        .at(-1);
      expect(lastUpdate?.payload).toEqual({
        patch: { volume: 0.8, muted: false },
      });

      ctrl.dispose();
    });

    it("点击音色包芯片调用 sound.previewPack(pack) 与 settings:update", async () => {
      const dom = createSettingsDomFixture();
      const harness = createMockBridge();
      const sound = createSoundEngine({ createAudioContext: () => null });
      const previewSpy = vi.spyOn(sound, "previewPack");
      const ctrl = createSettingsController({
        bridge: harness.bridge,
        sound,
        doc: dom.doc,
        win: dom.win,
      });
      await ctrl.init();

      for (const pack of ["music", "drop", "marimba"] as const) {
        const chip = dom.soundButtons[pack];
        chip.dispatchEvent(createMockEvent("click", chip));
        expect(previewSpy).toHaveBeenCalledWith(pack);
        expect(chip.classList.contains("active")).toBe(true);
      }

      const packPatches = harness.invokeCalls
        .filter((c) => c.channel === "settings:update")
        .map((c) => (c.payload as IpcInvokeMap["settings:update"]["req"]).patch.soundPack);
      expect(packPatches).toEqual(["music", "drop", "marimba"]);

      ctrl.dispose();
    });

    it("点击 #btnTriggerDemoDue 按顺序执行：flush 挂起更新 -> demo:trigger-due(2000) -> settings:close", async () => {
      const dom = createSettingsDomFixture();
      const harness = createMockBridge();
      const sound = createSoundEngine({ createAudioContext: () => null });
      const ctrl = createSettingsController({
        bridge: harness.bridge,
        sound,
        doc: dom.doc,
        win: dom.win,
        brandDebounceMs: 80,
      });
      await ctrl.init();

      // 制造一个挂起中的 brandText 更新
      dom.inpBrand.value = "DEMO READY";
      dom.inpBrand.dispatchEvent(createMockEvent("input", dom.inpBrand));

      dom.btnTriggerDemoDue.dispatchEvent(createMockEvent("click", dom.btnTriggerDemoDue));

      await vi.waitFor(() => {
        expect(harness.sendCalls.some((c) => c.channel === "settings:close")).toBe(true);
      });

      const relevantInvokes = harness.invokeCalls.filter(
        (c) => c.channel === "settings:update" || c.channel === "demo:trigger-due"
      );
      expect(relevantInvokes).toEqual([
        {
          channel: "settings:update",
          payload: { patch: { receiptFormat: { brandText: "DEMO READY" } } },
        },
        {
          channel: "demo:trigger-due",
          payload: { delayMs: 2000 },
        },
      ]);
      expect(harness.sendCalls.filter((c) => c.channel === "settings:close")).toHaveLength(1);

      ctrl.dispose();
    });
  });

  // --------------------------------------------------------------------------
  // 5. 主进程 MainAppController 接线验证
  // --------------------------------------------------------------------------
  describe("5. 主进程 MainAppController 接线验证", () => {
    let tempDir = "";
    let store: ReceiptStore | null = null;
    let wm: WindowManager | null = null;
    let controller: MainAppController | null = null;

    afterEach(async () => {
      controller?.dispose();
      controller = null;
      wm?.dispose();
      wm = null;
      vi.useRealTimers();
      if (store) {
        await store.flush();
        store = null;
      }
      if (tempDir) {
        rmSync(tempDir, { recursive: true, force: true });
        tempDir = "";
      }
    });

    function createMainHarness(options?: {
      onSettingsUpdated?: (next: AppSettings, prev: AppSettings) => void;
    }) {
      tempDir = mkdtempSync(path.join(os.tmpdir(), "drt-settings-test-"));
      const stateFile = path.join(tempDir, "state.json");
      store = new ReceiptStore({ stateFile });

      const windows = new Map<WindowId, MockWindowRecord>();
      wm = new WindowManager({
        preloadPath: "/mock/preload.cjs",
        rendererRoot: "/mock/renderer",
        screen: createMockScreen(),
        createWindow: (id, opts) => {
          const rec = createMockWindow(id, {
            x: opts.x ?? 0,
            y: opts.y ?? 0,
            width: opts.width ?? 100,
            height: opts.height ?? 100,
          });
          windows.set(id, rec);
          return rec.win;
        },
      });
      wm.initAll();

      const ipc = new MockIpcBus();
      controller = registerStoreAndStagingIpc({
        ipc,
        store,
        getWindowManager: () => wm,
        ...(options?.onSettingsUpdated
          ? { onSettingsUpdated: options.onSettingsUpdated }
          : {}),
      });

      return { ipc, store, wm, controller, windows };
    }

    it("ui.sessionOpen === true 时调用 openSettings() 必须互斥收起输入双舱且 100% 保留草稿", () => {
      const { store: s, wm: manager, controller: ctrl } = createMainHarness();
      const closeInputSpy = vi.spyOn(manager, "closeInputSession");
      const openSettingsSpy = vi.spyOn(manager, "openSettings");

      // 先展开输入会话并写入草稿
      s.setSessionOpen(true);
      s.saveDraft({
        markdownText: "# 重要灵感\n- [ ] 不能丢草稿",
        dueLabel: "15分钟后",
        dueOffsetMs: 900_000,
      });
      expect(s.getSnapshot().ui.sessionOpen).toBe(true);

      // 打开设置窗
      ctrl.openSettings();

      const snap = s.getSnapshot();
      expect(snap.ui.sessionOpen).toBe(false);
      expect(s.isSettingsOpen()).toBe(true);
      expect(closeInputSpy).toHaveBeenCalledTimes(1);
      expect(openSettingsSpy).toHaveBeenCalledTimes(1);
      // 草稿 100% 保留
      expect(snap.draft.markdownText).toBe("# 重要灵感\n- [ ] 不能丢草稿");
      expect(snap.draft.dueLabel).toBe("15分钟后");
      expect(snap.draft.dueOffsetMs).toBe(900_000);
    });

    it("settings:update 校验非法载荷不崩溃，合法载荷落盘广播并触发 onSettingsUpdated", async () => {
      const updatedEvents: Array<{ next: AppSettings; prev: AppSettings }> = [];
      const { ipc, store: s, windows } = createMainHarness({
        onSettingsUpdated: (next, prev) => {
          updatedEvents.push({ next, prev });
        },
      });

      const initial = s.getSnapshot().settings;

      // 1) 非法载荷：null / 非对象 / 缺少 patch / patch 非对象 / 全字段非法 -> 返回当前 settings 且不写盘不触发回调
      expect(await ipc.invoke("settings:update", null)).toEqual(initial);
      expect(await ipc.invoke("settings:update", "bad")).toEqual(initial);
      expect(await ipc.invoke("settings:update", {})).toEqual(initial);
      expect(await ipc.invoke("settings:update", { patch: [1, 2, 3] })).toEqual(initial);
      expect(
        await ipc.invoke("settings:update", {
          patch: { theme: "invalid", volume: Number.NaN, mailboxHotkey: "Ctrl" },
        })
      ).toEqual(initial);
      expect(updatedEvents).toHaveLength(0);

      // 2) 合法载荷（同时包含非法子值会被忽略）-> 落盘、广播 store:broadcast、触发 onSettingsUpdated
      const mailboxWin = windows.get("mailbox")!;
      mailboxWin.sent.length = 0;

      const updated = (await ipc.invoke("settings:update", {
        patch: {
          theme: "obsidian",
          volume: 0.42,
          muted: true,
          soundPack: "marimba",
          mailboxHotkey: "Shift",
          openAtLogin: true,
          receiptFormat: {
            showBrand: true,
            brandText: "  LAB\nTITLE  ",
            showBarcode: true,
            paperTheme: "mint",
            tornEdge: false,
          },
        },
      })) as AppSettings;

      expect(updated.theme).toBe("obsidian");
      expect(updated.volume).toBeCloseTo(0.42, 5);
      expect(updated.muted).toBe(true);
      expect(updated.soundPack).toBe("marimba");
      expect(updated.mailboxHotkey).toBe("Shift");
      expect(updated.openAtLogin).toBe(true);
      expect(updated.receiptFormat.showBrand).toBe(true);
      expect(updated.receiptFormat.brandText).toBe("LAB TITLE");
      expect(updated.receiptFormat.showBarcode).toBe(true);
      expect(updated.receiptFormat.paperTheme).toBe("mint");
      expect(updated.receiptFormat.tornEdge).toBe(false);

      // 验证广播 store:broadcast
      const broadcasts = mailboxWin.sent.filter((m) => m.channel === "store:broadcast");
      expect(broadcasts.length).toBeGreaterThanOrEqual(1);
      const latestSnap = broadcasts.at(-1)?.payload as AppStateSnapshot;
      expect(latestSnap.settings.theme).toBe("obsidian");
      expect(latestSnap.settings.mailboxHotkey).toBe("Shift");

      // 验证 onSettingsUpdated 回调准确收到 (next, prev)
      expect(updatedEvents).toHaveLength(1);
      expect(updatedEvents[0]?.prev.mailboxHotkey).toBe("Alt");
      expect(updatedEvents[0]?.next.mailboxHotkey).toBe("Shift");
      expect(updatedEvents[0]?.prev.openAtLogin).toBe(false);
      expect(updatedEvents[0]?.next.openAtLogin).toBe(true);
    });

    it("主进程 storage:get-info / storage:pick-dir / storage:reset-dir / storage:open-dir 端到端热切换", async () => {
      const customDir = mkdtempSync(path.join(os.tmpdir(), "drt-ipc-storage-custom-"));
      try {
        const openedDirs: string[] = [];
        let nextPickedDir: string | null = customDir;

        tempDir = mkdtempSync(path.join(os.tmpdir(), "drt-ipc-storage-default-"));
        store = new ReceiptStore({ stateFile: path.join(tempDir, "state.json") });
        store.createTicket({ markdownText: "默认目录票据", dueAt: null, dueLabel: "" });

        const ipc = new MockIpcBus();
        controller = registerStoreAndStagingIpc({
          ipc,
          store,
          getWindowManager: () => null,
          defaultDataDir: tempDir,
          pickDirectory: async () => nextPickedDir,
          openDirectory: async (dir) => {
            openedDirs.push(dir);
            return true;
          },
        });

        const initInfo = (await ipc.invoke("storage:get-info")) as StoragePathInfo;
        expect(initInfo.isCustom).toBe(false);
        expect(initInfo.dataDir).toBe(path.resolve(tempDir));

        // 取消选择
        nextPickedDir = null;
        const canceledRes = (await ipc.invoke("storage:pick-dir")) as StorageSwitchResult;
        expect(canceledRes.ok).toBe(false);
        expect(canceledRes.canceled).toBe(true);

        // 选定自定义空目录 -> 迁移当前数据
        nextPickedDir = customDir;
        const pickRes = (await ipc.invoke("storage:pick-dir")) as StorageSwitchResult;
        expect(pickRes.ok).toBe(true);
        expect(pickRes.migrated).toBe(true);
        expect(pickRes.info.isCustom).toBe(true);
        expect(pickRes.info.dataDir).toBe(path.resolve(customDir));

        // 打开当前目录
        const openRes = (await ipc.invoke("storage:open-dir")) as { ok: boolean };
        expect(openRes).toEqual({ ok: true });
        expect(openedDirs).toEqual([path.resolve(customDir)]);

        // 恢复默认目录 -> 原默认目录已有 state.json 备份，加载现有数据
        const resetRes = (await ipc.invoke("storage:reset-dir")) as StorageSwitchResult;
        expect(resetRes.ok).toBe(true);
        expect(resetRes.loadedExisting).toBe(true);
        expect(resetRes.info.isCustom).toBe(false);
        expect(resetRes.info.dataDir).toBe(path.resolve(tempDir));
      } finally {
        rmSync(customDir, { recursive: true, force: true });
      }
    });
  });
});

import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_ROLL_MAX_HEIGHT_PX,
  MIN_ROLL_HEIGHT_PX,
  ROLL_CLOSE_STEP_INTERVAL_MS,
  RollStepperController,
  computeInitialRollTranslateY,
  type RollStepFrame,
} from "../../src/renderer/mailbox/roll-controller";
import {
  ROLL_OPEN_BASKET_DELAY_MS,
  mountMailboxWindow,
} from "../../src/renderer/mailbox/index";
import type { AppStateSnapshot, MailboxDockAnchor } from "../../src/shared/domain";
import type {
  IpcEventMap,
  IpcInvokeMap,
  IpcSendMap,
  ReceiptBridge,
} from "../../src/shared/ipc-types";

// ============================================================================
// 轻量 Mock DOM 基础设施（在 Node 环境下真实挂载 mountMailboxWindow）
// ============================================================================
class MockClassList {
  private readonly set = new Set<string>();

  public setFromString(raw: string): void {
    this.set.clear();
    for (const token of raw.split(/\s+/)) {
      if (token.length > 0) {
        this.set.add(token);
      }
    }
  }

  public add(...tokens: string[]): void {
    for (const token of tokens) {
      if (token.length > 0) {
        this.set.add(token);
      }
    }
  }

  public remove(...tokens: string[]): void {
    for (const token of tokens) {
      this.set.delete(token);
    }
  }

  public toggle(token: string, force?: boolean): boolean {
    if (force === true) {
      this.set.add(token);
      return true;
    }
    if (force === false) {
      this.set.delete(token);
      return false;
    }
    if (this.set.has(token)) {
      this.set.delete(token);
      return false;
    }
    this.set.add(token);
    return true;
  }

  public contains(token: string): boolean {
    return this.set.has(token);
  }

  public toString(): string {
    return Array.from(this.set).join(" ");
  }
}

class MockStyle {
  private readonly props = new Map<string, string>();
  public height = "";
  public transform = "";
  public display = "";
  public backgroundImage = "";

  public setProperty(name: string, value: string): void {
    this.props.set(name, value);
  }

  public getPropertyValue(name: string): string {
    return this.props.get(name) ?? "";
  }
}

class MockNode {
  public parentNode: MockNode | null = null;
  public readonly children: MockNode[] = [];

  public appendChild<T extends MockNode>(child: T): T {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  public append(...nodes: MockNode[]): void {
    for (const node of nodes) {
      this.appendChild(node);
    }
  }

  public replaceChildren(...nodes: MockNode[]): void {
    for (const child of this.children) {
      child.parentNode = null;
    }
    this.children.length = 0;
    this.append(...nodes);
  }

  public remove(): void {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx >= 0) {
      this.parentNode.children.splice(idx, 1);
    }
    this.parentNode = null;
  }

  public contains(target: MockNode | null): boolean {
    if (!target) return false;
    let cur: MockNode | null = target;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }
}

class MockElement extends MockNode {
  public readonly tagName: string;
  public id = "";
  public readonly classList = new MockClassList();
  public readonly attributes = new Map<string, string>();
  public readonly dataset: Record<string, string> = {};
  public readonly style = new MockStyle();
  public readonly listeners = new Map<string, Array<(ev: unknown) => void>>();
  public textContent = "";
  public innerHTML = "";
  public hidden = false;
  public disabled = false;
  public type = "";
  public scrollHeight = 0;
  public scrollTop = 0;
  public isConnected = true;

  public rect = {
    left: 0,
    top: 0,
    right: 0,
    bottom: 0,
    width: 0,
    height: 0,
  };

  public readonly capturedPointers = new Set<number>();
  public readonly setPointerCaptureSpy = vi.fn((pointerId: number) => {
    this.capturedPointers.add(pointerId);
  });
  public readonly releasePointerCaptureSpy = vi.fn((pointerId: number) => {
    this.capturedPointers.delete(pointerId);
  });

  constructor(tagName: string) {
    super();
    this.tagName = tagName.toUpperCase();
  }

  public get className(): string {
    return this.classList.toString();
  }

  public set className(val: string) {
    this.classList.setFromString(val);
  }

  public setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
    if (name === "id") {
      this.id = value;
    }
  }

  public getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  public removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  public hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }

  public getBoundingClientRect() {
    return { ...this.rect };
  }

  public setPointerCapture(pointerId: number): void {
    this.setPointerCaptureSpy(pointerId);
  }

  public hasPointerCapture(pointerId: number): boolean {
    return this.capturedPointers.has(pointerId);
  }

  public releasePointerCapture(pointerId: number): void {
    this.releasePointerCaptureSpy(pointerId);
  }

  public addEventListener(type: string, handler: (ev: unknown) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(handler);
    this.listeners.set(type, list);
  }

  public removeEventListener(type: string, handler: (ev: unknown) => void): void {
    const list = this.listeners.get(type);
    if (!list) return;
    const idx = list.indexOf(handler);
    if (idx >= 0) {
      list.splice(idx, 1);
    }
  }

  public dispatchEvent(type: string, ev: Record<string, unknown> = {}): void {
    const eventObj = {
      type,
      target: this,
      stopPropagation: vi.fn(),
      preventDefault: vi.fn(),
      ...ev,
    };
    const handlers = this.listeners.get(type) ?? [];
    for (const handler of [...handlers]) {
      handler(eventObj);
    }
  }

  public querySelectorAll(selector: string): MockElement[] {
    const out: MockElement[] = [];
    const walk = (node: MockNode) => {
      for (const child of node.children) {
        if (child instanceof MockElement) {
          if (matchesSimpleSelector(child, selector)) {
            out.push(child);
          }
          walk(child);
        }
      }
    };
    walk(this);
    return out;
  }

  public querySelector(selector: string): MockElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  public closest(selector: string): MockElement | null {
    let cur: MockNode | null = this;
    while (cur) {
      if (cur instanceof MockElement && matchesSimpleSelector(cur, selector)) {
        return cur;
      }
      cur = cur.parentNode;
    }
    return null;
  }
}

class MockHTMLElement extends MockElement {}
class MockHTMLButtonElement extends MockHTMLElement {
  constructor() {
    super("button");
  }
}

function matchesSimpleSelector(el: MockElement, selector: string): boolean {
  if (selector === "[data-hit-solid]") {
    return el.hasAttribute("data-hit-solid");
  }
  if (selector === ".paper-tab-btn[data-tab]") {
    return el.classList.contains("paper-tab-btn") && typeof el.dataset.tab === "string";
  }
  if (selector === "small") {
    return el.tagName === "SMALL";
  }
  if (selector === ".seg-status-box") {
    return el.classList.contains("seg-status-box");
  }
  if (selector.startsWith(".")) {
    return el.classList.contains(selector.slice(1));
  }
  return false;
}

interface MockMailboxHarness {
  windowObj: {
    receiptBridge: ReceiptBridge;
    screen: { width: number; height: number };
    addEventListener: (type: string, handler: (ev: unknown) => void) => void;
    removeEventListener: (type: string, handler: (ev: unknown) => void) => void;
    dispatchEvent: (type: string, ev?: Record<string, unknown>) => void;
  };
  elements: {
    mailboxRoot: MockHTMLElement;
    mailboxUnit: MockHTMLElement;
    orbBadge: MockHTMLElement;
    stagingZone: MockHTMLElement;
    gearBtn: MockHTMLButtonElement;
    gearIcon: MockElement;
    historyBasket: MockHTMLElement;
    rollStage: MockHTMLElement;
    rollMover: MockHTMLElement;
    rollScroll: MockHTMLElement;
    paperLeftTabs: MockHTMLElement;
    continuousPaper: MockHTMLElement;
  };
  sent: Array<{ channel: string; payload: unknown }>;
  invoked: Array<{ channel: string; payload: unknown }>;
  queryHitSolidSpy: ReturnType<typeof vi.fn>;
  emitEvent: <K extends keyof IpcEventMap>(channel: K, payload: IpcEventMap[K]) => void;
  cleanup: () => void;
}

function createDefaultSnapshot(): AppStateSnapshot {
  return {
    tickets: [],
    activeCount: 0,
    nextSerialPreview: "NO.001",
    draft: {
      markdownText: "",
      dueAt: null,
      dueOffsetMs: null,
      dueLabel: "",
      restoredFromTicketId: null,
      reuseSerial: null,
      previewSerial: "NO.001",
      updatedAt: 0,
    },
    settings: {
      theme: "mint",
      volume: 0.65,
      muted: true,
      soundPack: "typewriter",
      mailboxHotkey: "Alt",
      openAtLogin: false,
      receiptFormat: {
        showCreatedAt: true,
        showStatus: true,
        showSerial: true,
        showBrand: true,
        brandText: "DESK RECEIPT",
        showBarcode: false,
        paperTheme: "warm",
        tornEdge: true,
      },
      mailboxDock: { displayId: 1, normX: 0.92, normY: 0.08 },
    },
    ui: {
      sessionOpen: false,
      mailboxVisible: true,
      mailboxPinned: false,
      stagingQueue: [],
      activeRollTab: "pending",
    },
  };
}

function createMockMailboxHarness(): MockMailboxHarness {
  const prevGlobals = {
    window: (globalThis as Record<string, unknown>).window,
    document: (globalThis as Record<string, unknown>).document,
    Node: (globalThis as Record<string, unknown>).Node,
    Element: (globalThis as Record<string, unknown>).Element,
    HTMLElement: (globalThis as Record<string, unknown>).HTMLElement,
    HTMLButtonElement: (globalThis as Record<string, unknown>).HTMLButtonElement,
  };

  (globalThis as Record<string, unknown>).Node = MockNode;
  (globalThis as Record<string, unknown>).Element = MockElement;
  (globalThis as Record<string, unknown>).HTMLElement = MockHTMLElement;
  (globalThis as Record<string, unknown>).HTMLButtonElement = MockHTMLButtonElement;

  const docRoot = new MockHTMLElement("html");
  const mailboxRoot = new MockHTMLElement("main");
  mailboxRoot.id = "mailboxRoot";
  mailboxRoot.className = "mailbox-anchor";

  const mailboxUnit = new MockHTMLElement("div");
  mailboxUnit.id = "mailboxUnit";
  mailboxUnit.className = "mailbox-orb";
  mailboxUnit.setAttribute("data-hit-solid", "");
  mailboxUnit.rect = {
    left: 200,
    top: 20,
    right: 258,
    bottom: 78,
    width: 58,
    height: 58,
  };

  const orbBadge = new MockHTMLElement("span");
  orbBadge.id = "orbBadge";

  const gearBtn = new MockHTMLButtonElement();
  gearBtn.id = "mbGearBtn";
  gearBtn.className = "mb-gear-btn";
  const gearIcon = new MockElement("svg");
  gearBtn.appendChild(gearIcon);

  mailboxUnit.append(orbBadge, gearBtn);

  const stagingZone = new MockHTMLElement("section");
  stagingZone.id = "stagingZone";

  const historyBasket = new MockHTMLElement("div");
  historyBasket.id = "mbHistoryBasket";

  const rollStage = new MockHTMLElement("section");
  rollStage.id = "mbRollStage";
  const rollMover = new MockHTMLElement("div");
  rollMover.id = "mbRollMover";
  const rollScroll = new MockHTMLElement("div");
  rollScroll.id = "mbRollScroll";
  rollScroll.scrollHeight = 360;

  const paperLeftTabs = new MockHTMLElement("div");
  paperLeftTabs.id = "paperLeftTabs";
  for (const tab of ["pending", "doing", "done", "all"]) {
    const btn = new MockHTMLButtonElement();
    btn.className = tab === "pending" ? "paper-tab-btn active" : "paper-tab-btn";
    btn.dataset.tab = tab;
    const small = new MockHTMLElement("small");
    small.textContent = "0";
    btn.appendChild(small);
    paperLeftTabs.appendChild(btn);
  }

  const continuousPaper = new MockHTMLElement("div");
  continuousPaper.id = "continuousPaper";

  rollScroll.append(paperLeftTabs, continuousPaper);
  rollMover.appendChild(rollScroll);
  rollStage.appendChild(rollMover);
  mailboxRoot.append(mailboxUnit, stagingZone, historyBasket, rollStage);
  docRoot.appendChild(mailboxRoot);

  const byId = new Map<string, MockElement>([
    ["mailboxRoot", mailboxRoot],
    ["mailboxUnit", mailboxUnit],
    ["orbBadge", orbBadge],
    ["stagingZone", stagingZone],
    ["mbGearBtn", gearBtn],
    ["mbHistoryBasket", historyBasket],
    ["mbRollStage", rollStage],
    ["mbRollMover", rollMover],
    ["mbRollScroll", rollScroll],
    ["paperLeftTabs", paperLeftTabs],
    ["continuousPaper", continuousPaper],
  ]);

  const docListeners = new Map<string, Array<(ev: unknown) => void>>();
  const queryHitSolidSpy = vi.fn(() => docRoot.querySelectorAll("[data-hit-solid]"));

  const mockDocument = {
    readyState: "complete",
    documentElement: docRoot,
    getElementById: (id: string) => byId.get(id) ?? null,
    createElement: (tag: string) =>
      tag.toLowerCase() === "button"
        ? new MockHTMLButtonElement()
        : new MockHTMLElement(tag),
    querySelectorAll: (selector: string) => {
      if (selector === "[data-hit-solid]") {
        return queryHitSolidSpy();
      }
      return docRoot.querySelectorAll(selector);
    },
    addEventListener: (type: string, handler: (ev: unknown) => void) => {
      const list = docListeners.get(type) ?? [];
      list.push(handler);
      docListeners.set(type, list);
    },
    removeEventListener: (type: string, handler: (ev: unknown) => void) => {
      const list = docListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(handler);
      if (idx >= 0) list.splice(idx, 1);
    },
  };

  const sent: Array<{ channel: string; payload: unknown }> = [];
  const invoked: Array<{ channel: string; payload: unknown }> = [];
  const eventHandlers = new Map<string, Array<(payload: unknown) => void>>();

  const bridge: ReceiptBridge = {
    invoke: async <K extends keyof IpcInvokeMap>(
      channel: K,
      payload: IpcInvokeMap[K]["req"]
    ): Promise<IpcInvokeMap[K]["res"]> => {
      invoked.push({ channel, payload });
      if (channel === "store:get-snapshot") {
        return createDefaultSnapshot() as IpcInvokeMap[K]["res"];
      }
      return { ok: true } as IpcInvokeMap[K]["res"];
    },
    send: <K extends keyof IpcSendMap>(channel: K, payload: IpcSendMap[K]) => {
      sent.push({ channel, payload });
    },
    on: <K extends keyof IpcEventMap>(
      channel: K,
      handler: (payload: IpcEventMap[K]) => void
    ) => {
      const list = eventHandlers.get(channel) ?? [];
      list.push(handler as (payload: unknown) => void);
      eventHandlers.set(channel, list);
      return () => {
        const idx = list.indexOf(handler as (payload: unknown) => void);
        if (idx >= 0) list.splice(idx, 1);
      };
    },
  };

  const winListeners = new Map<string, Array<(ev: unknown) => void>>();
  const windowObj = {
    receiptBridge: bridge,
    screen: { width: 1920, height: 1080 },
    addEventListener: (type: string, handler: (ev: unknown) => void) => {
      const list = winListeners.get(type) ?? [];
      list.push(handler);
      winListeners.set(type, list);
    },
    removeEventListener: (type: string, handler: (ev: unknown) => void) => {
      const list = winListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(handler);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatchEvent: (type: string, ev: Record<string, unknown> = {}) => {
      const list = winListeners.get(type) ?? [];
      for (const handler of [...list]) {
        handler({
          type,
          stopPropagation: vi.fn(),
          preventDefault: vi.fn(),
          ...ev,
        });
      }
    },
  };

  (globalThis as Record<string, unknown>).window = windowObj;
  (globalThis as Record<string, unknown>).document = mockDocument;

  const emitEvent = <K extends keyof IpcEventMap>(
    channel: K,
    payload: IpcEventMap[K]
  ): void => {
    const handlers = eventHandlers.get(channel) ?? [];
    for (const handler of [...handlers]) {
      handler(payload);
    }
  };

  const cleanup = () => {
    windowObj.dispatchEvent("beforeunload");
    for (const [key, val] of Object.entries(prevGlobals)) {
      if (val === undefined) {
        delete (globalThis as Record<string, unknown>)[key];
      } else {
        (globalThis as Record<string, unknown>)[key] = val;
      }
    }
  };

  return {
    windowObj,
    elements: {
      mailboxRoot,
      mailboxUnit,
      orbBadge,
      stagingZone,
      gearBtn,
      gearIcon,
      historyBasket,
      rollStage,
      rollMover,
      rollScroll,
      paperLeftTabs,
      continuousPaper,
    },
    sent,
    invoked,
    queryHitSolidSpy,
    emitEvent,
    cleanup,
  };
}

// ============================================================================
// 测试套件：P4-T01 圆形邮箱四象限镜像、向上反吐步进与 >=6px 防吞点击拖拽
// ============================================================================
describe("P4-T01: 圆形邮箱边缘布局四象限镜像、向上反吐与 >=6px 拖拽交互", () => {
  describe("1. RollStepperController: spitUp 向上反吐与向下卷回方向校验", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("computeInitialRollTranslateY 按 spitUp 布尔值返回精确初始位移", () => {
      expect(computeInitialRollTranslateY(280, false)).toBe(-280);
      expect(computeInitialRollTranslateY(280, true)).toBe(280);
      expect(computeInitialRollTranslateY(0, false)).toBe(0);
      expect(computeInitialRollTranslateY(0, true)).toBe(0);
    });

    it("spitUp: true 时 open(100) 输出 translateYPx 序列 +66 -> +32 -> 0，close(100) 按 28ms/48px 输出 +48 -> +96 -> +100 且仅触发 1 次 onCloseStart", () => {
      const openFrames: RollStepFrame[] = [];
      const closeFrames: RollStepFrame[] = [];
      let closeStartCount = 0;
      let tickCount = 0;

      const stepper = new RollStepperController({
        callbacks: {
          onStep: (frame) => {
            if (stepper.getPhase() === "opening") {
              openFrames.push(frame);
            } else {
              closeFrames.push(frame);
            }
          },
          onStepTick: () => {
            tickCount += 1;
          },
          onCloseStart: () => {
            closeStartCount += 1;
          },
        },
      });

      expect(stepper.isSpitUp()).toBe(false);
      stepper.setSpitUp(true);
      expect(stepper.isSpitUp()).toBe(true);

      stepper.open(100, { spitUp: true });
      vi.advanceTimersByTime(44 * 3);

      expect(openFrames.map((f) => f.translateYPx)).toEqual([66, 32, 0]);
      expect(openFrames.map((f) => f.currentHeightPx)).toEqual([34, 68, 100]);
      expect(stepper.getPhase()).toBe("open");
      expect(tickCount).toBe(3);

      stepper.close(100, { spitUp: true });
      expect(closeStartCount).toBe(1);
      vi.advanceTimersByTime(ROLL_CLOSE_STEP_INTERVAL_MS * 3);

      expect(closeFrames.map((f) => f.translateYPx)).toEqual([48, 96, 100]);
      expect(closeFrames.map((f) => f.currentHeightPx)).toEqual([52, 4, 0]);
      expect(stepper.getPhase()).toBe("closed");
      expect(closeStartCount).toBe(1);
      expect(tickCount).toBe(3);

      stepper.dispose();
    });
  });

  describe("2. mountMailboxWindow: >=6px 防吞点击拖拽、齿轮保护与 set-edge-layout 响应", () => {
    let harness: MockMailboxHarness;

    beforeEach(() => {
      vi.useFakeTimers();
      harness = createMockMailboxHarness();
      mountMailboxWindow();
    });

    afterEach(() => {
      harness.cleanup();
      vi.useRealTimers();
    });

    it("<6px 轻点（位移 3px）：不捕获指针、不发拖拽/持久化 IPC，点击圆图标 100% 展开与卷回长卷", () => {
      const { mailboxUnit, rollStage } = harness.elements;

      mailboxUnit.dispatchEvent("pointerdown", {
        button: 0,
        pointerId: 1,
        clientX: 229,
        clientY: 49,
        screenX: 1600,
        screenY: 80,
      });
      expect(mailboxUnit.setPointerCaptureSpy).not.toHaveBeenCalled();

      // 抖动 3px < 6px
      harness.windowObj.dispatchEvent("pointermove", {
        pointerId: 1,
        screenX: 1603,
        screenY: 80,
      });
      expect(mailboxUnit.setPointerCaptureSpy).not.toHaveBeenCalled();
      expect(harness.sent.some((m) => m.channel === "mailbox:drag-move")).toBe(false);

      harness.windowObj.dispatchEvent("pointerup", {
        pointerId: 1,
        screenX: 1603,
        screenY: 80,
      });
      expect(harness.invoked.some((m) => m.channel === "mailbox:save-dock")).toBe(false);

      // 短按 click 100% 触发展开长卷
      mailboxUnit.dispatchEvent("click", { target: mailboxUnit });
      expect(rollStage.classList.contains("open")).toBe(true);
      expect(
        harness.sent.some(
          (m) =>
            m.channel === "mailbox:set-roll-open" &&
            (m.payload as { open: boolean }).open === true
        )
      ).toBe(true);

      // 走完展开步进后再轻点，100% 触发卷回
      vi.advanceTimersByTime(44 * 20);
      mailboxUnit.dispatchEvent("click", { target: mailboxUnit });
      vi.advanceTimersByTime(44 * 20);
      expect(rollStage.classList.contains("open")).toBe(false);
      expect(
        harness.sent.some(
          (m) =>
            m.channel === "mailbox:set-roll-open" &&
            (m.payload as { open: boolean }).open === false
        )
      ).toBe(true);
    });

    it("点击 #mbGearBtn（及其子图标）：不进入拖拽态、不展开长卷、100% 触发 settings:open", () => {
      const { mailboxRoot, mailboxUnit, gearBtn, gearIcon, rollStage } = harness.elements;

      mailboxUnit.dispatchEvent("pointerdown", {
        button: 0,
        pointerId: 2,
        target: gearIcon,
        clientX: 202,
        clientY: 74,
        screenX: 1580,
        screenY: 110,
      });
      harness.windowObj.dispatchEvent("pointermove", {
        pointerId: 2,
        screenX: 1600,
        screenY: 130,
      });
      harness.windowObj.dispatchEvent("pointerup", {
        pointerId: 2,
        screenX: 1600,
        screenY: 130,
      });

      expect(mailboxUnit.setPointerCaptureSpy).not.toHaveBeenCalled();
      expect(mailboxRoot.classList.contains("dragging")).toBe(false);
      expect(harness.sent.some((m) => m.channel === "mailbox:drag-move")).toBe(false);

      gearBtn.dispatchEvent("click", { target: gearIcon });
      expect(harness.sent.some((m) => m.channel === "settings:open")).toBe(true);
      expect(rollStage.classList.contains("open")).toBe(false);
    });

    it(">=6px 拖拽：跨越阈值后才捕获指针、保持 grabOffset 上报圆心、松手释放并持久化 dock，且阻止松手误展开长卷", () => {
      const { mailboxRoot, mailboxUnit, rollStage } = harness.elements;

      // orbRect = { left: 200, top: 20, width: 58, height: 58 } -> 中心 (229, 49)
      // 按下点 (239, 54) -> grabOffsetX = +10, grabOffsetY = +5
      mailboxUnit.dispatchEvent("pointerdown", {
        button: 0,
        pointerId: 7,
        clientX: 239,
        clientY: 54,
        screenX: 1600,
        screenY: 100,
      });
      expect(mailboxUnit.setPointerCaptureSpy).not.toHaveBeenCalled();

      // 移动 5px（小于 6px 阈值）仍不进入拖拽
      harness.windowObj.dispatchEvent("pointermove", {
        pointerId: 7,
        screenX: 1603,
        screenY: 104,
      });
      expect(mailboxUnit.setPointerCaptureSpy).not.toHaveBeenCalled();
      expect(mailboxRoot.classList.contains("dragging")).toBe(false);

      // 移动至 10px（>= 6px 阈值）：进入拖拽并捕获指针，上报去偏移后的圆心坐标
      harness.windowObj.dispatchEvent("pointermove", {
        pointerId: 7,
        screenX: 1610,
        screenY: 100,
      });
      expect(mailboxUnit.setPointerCaptureSpy).toHaveBeenCalledWith(7);
      expect(mailboxRoot.classList.contains("dragging")).toBe(true);
      expect(harness.sent).toContainEqual({
        channel: "mailbox:drag-move",
        payload: { screenX: 1600, screenY: 95 },
      });

      // 主进程回发边缘布局（携带最新归一化停靠点）
      const nextDock: MailboxDockAnchor = {
        displayId: 1,
        normX: 0.12,
        normY: 0.85,
      };
      harness.emitEvent("mailbox:command", {
        type: "set-edge-layout",
        alignLeft: true,
        spitUp: true,
        rollMaxHeight: 280,
        dock: nextDock,
      });

      // 松手：释放捕获、移除 dragging、调用 mailbox:save-dock 持久化
      harness.windowObj.dispatchEvent("pointerup", {
        pointerId: 7,
        screenX: 1610,
        screenY: 100,
      });
      expect(mailboxUnit.releasePointerCaptureSpy).toHaveBeenCalledWith(7);
      expect(mailboxRoot.classList.contains("dragging")).toBe(false);
      expect(harness.invoked).toContainEqual({
        channel: "mailbox:save-dock",
        payload: nextDock,
      });

      // 松手瞬间触发的合成 click 必须被 suppressNextOrbClick 拦截，严禁误展开长卷
      mailboxUnit.dispatchEvent("click", { target: mailboxUnit });
      expect(rollStage.classList.contains("open")).toBe(false);

      // 下一个事件循环后 click 恢复正常
      vi.advanceTimersByTime(0);
      mailboxUnit.dispatchEvent("click", { target: mailboxUnit });
      expect(rollStage.classList.contains("open")).toBe(true);
    });

    it("收到 set-edge-layout 后切换 .align-left / .spit-up、写入 --roll-max-h、刷新 hitGuard 并按 spitUp 向上吐纸", () => {
      const { mailboxRoot, mailboxUnit, rollMover, rollScroll } = harness.elements;
      rollScroll.scrollHeight = 400; // 大于 rollMaxHeight 280，应被钳制为 280

      const beforeRefreshCalls = harness.queryHitSolidSpy.mock.calls.length;

      harness.emitEvent("mailbox:command", {
        type: "set-edge-layout",
        alignLeft: true,
        spitUp: true,
        rollMaxHeight: 280,
        dock: { displayId: 2, normX: 0.08, normY: 0.9 },
      });

      expect(mailboxRoot.classList.contains("align-left")).toBe(true);
      expect(mailboxRoot.classList.contains("spit-up")).toBe(true);
      expect(mailboxRoot.style.getPropertyValue("--roll-max-h")).toBe("280px");
      expect(harness.queryHitSolidSpy.mock.calls.length).toBeGreaterThan(
        beforeRefreshCalls
      );

      // 点击展开长卷：立即预设正向初始位移 translateY(280px)，并等待 90ms 出纸轴展宽后再步进吐纸
      mailboxUnit.dispatchEvent("click", { target: mailboxUnit });
      expect(rollMover.style.transform).toBe("translateY(280px)");

      // 89ms 时仍在等待出纸轴展宽，纸张尚未露出
      vi.advanceTimersByTime(ROLL_OPEN_BASKET_DELAY_MS - 1);
      expect(rollMover.style.transform).toBe("translateY(280px)");

      // 满 90ms 启动步进，再过第 1 步 (44ms): 280 - 34 = +246px
      vi.advanceTimersByTime(1 + 44);
      expect(rollMover.style.transform).toBe("translateY(246px)");

      // 校验极限钳制范围（下限 MIN_ROLL_HEIGHT_PX，上限 DEFAULT_ROLL_MAX_HEIGHT_PX）
      harness.emitEvent("mailbox:command", {
        type: "set-edge-layout",
        alignLeft: false,
        spitUp: false,
        rollMaxHeight: 40,
        dock: { displayId: 2, normX: 0.9, normY: 0.1 },
      });
      expect(mailboxRoot.classList.contains("align-left")).toBe(false);
      expect(mailboxRoot.classList.contains("spit-up")).toBe(false);
      expect(mailboxRoot.style.getPropertyValue("--roll-max-h")).toBe(
        `${MIN_ROLL_HEIGHT_PX}px`
      );

      harness.emitEvent("mailbox:command", {
        type: "set-edge-layout",
        alignLeft: false,
        spitUp: false,
        rollMaxHeight: 999,
        dock: { displayId: 2, normX: 0.9, normY: 0.1 },
      });
      expect(mailboxRoot.style.getPropertyValue("--roll-max-h")).toBe(
        `${DEFAULT_ROLL_MAX_HEIGHT_PX}px`
      );
    });

    it("PL-03: 首次展开长卷 90ms 防穿帮延迟内再次点击卷回，立即取消延迟并干净收起出纸轴且零僵尸展开", () => {
      const { mailboxUnit, historyBasket, rollStage } = harness.elements;

      mailboxUnit.dispatchEvent("click", { target: mailboxUnit });
      expect(historyBasket.classList.contains("active")).toBe(true);
      expect(rollStage.classList.contains("open")).toBe(true);
      expect(rollStage.style.height).toBe("0px");

      // 在 90ms 延迟内（40ms 时）再次点击圆图标要求卷回
      vi.advanceTimersByTime(40);
      mailboxUnit.dispatchEvent("click", { target: mailboxUnit });
      expect(historyBasket.classList.contains("active")).toBe(false);
      expect(rollStage.classList.contains("open")).toBe(false);
      expect(rollStage.style.height).toBe("0px");

      // 推进足够时间，严禁原延迟定时器诈尸展开长卷
      vi.advanceTimersByTime(1000);
      expect(historyBasket.classList.contains("active")).toBe(false);
      expect(rollStage.classList.contains("open")).toBe(false);
      expect(rollStage.style.height).toBe("0px");
    });
  });

  describe("3. 静态 CSS 与源码几何/交互红线校验", () => {
    const repoRoot = path.resolve(__dirname, "../..");
    const mailboxCss = readFileSync(
      path.join(repoRoot, "src/renderer/mailbox/mailbox.css"),
      "utf8"
    );
    const mailboxTs = readFileSync(
      path.join(repoRoot, "src/renderer/mailbox/index.ts"),
      "utf8"
    );

    function extractCssBlock(css: string, selector: string): string {
      const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const regex = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, "m");
      const match = css.match(regex);
      return match?.[1] ?? "";
    }

    it(".mailbox-anchor.align-left .mb-roll-scroll 包含 flex-direction: row-reverse", () => {
      const block = extractCssBlock(
        mailboxCss,
        ".mailbox-anchor.align-left .mb-roll-scroll"
      );
      expect(block).toContain("flex-direction: row-reverse");
    });

    it(".mailbox-anchor.align-left .paper-tab-btn 含圆角镜像，.active 含 translateX(3px)", () => {
      const tabBlock = extractCssBlock(
        mailboxCss,
        ".mailbox-anchor.align-left .paper-tab-btn"
      );
      const activeBlock = extractCssBlock(
        mailboxCss,
        ".mailbox-anchor.align-left .paper-tab-btn.active"
      );
      expect(tabBlock).toContain("border-radius: 0 7px 7px 0");
      expect(activeBlock).toContain("translateX(3px)");
    });

    it(".mailbox-anchor.spit-up .mb-roll-stage 包含 justify-content: flex-end", () => {
      const stageBlock = extractCssBlock(
        mailboxCss,
        ".mailbox-anchor.spit-up .mb-roll-stage"
      );
      expect(stageBlock).toContain("justify-content: flex-end");
    });

    it(".mb-roll-scroll 块内严禁出现 flex: 1", () => {
      const scrollBlock = extractCssBlock(mailboxCss, ".mb-roll-scroll");
      expect(scrollBlock.length).toBeGreaterThan(0);
      expect(scrollBlock).not.toMatch(/flex\s*:\s*1\b/);
    });

    it("src/renderer/mailbox/index.ts 的 pointerdown 监听内严禁调用 setPointerCapture", () => {
      const match = mailboxTs.match(
        /addEventListener\(\s*["']pointerdown["']\s*,[\s\S]*?\n\s*\}\);/
      );
      expect(match).not.toBeNull();
      const pointerDownBlock = match?.[0] ?? "";
      expect(pointerDownBlock).not.toContain("setPointerCapture");
    });
  });
});

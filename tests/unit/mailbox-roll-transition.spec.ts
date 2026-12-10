import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderContinuousRoll } from "../../src/renderer/common/receipt-view";
import { mountMailboxWindow } from "../../src/renderer/mailbox/index";
import {
  ROLL_STEP_INTERVAL_MS,
  ROLL_STEP_SIZE_PX,
} from "../../src/renderer/mailbox/roll-controller";
import {
  STAMP_TRANSITION_MS,
  StampTransitionController,
  shouldDelayStampToDone,
} from "../../src/renderer/mailbox/stamp-transition";
import {
  DEFAULT_BRAND_TEXT,
  DEFAULT_VOLUME,
  type AppStateSnapshot,
  type PaperThemeId,
  type RollTabId,
  type TodoTicket,
} from "../../src/shared/domain";
import type {
  IpcEventMap,
  IpcInvokeMap,
  IpcSendMap,
  ReceiptBridge,
} from "../../src/shared/ipc-types";

// ============================================================================
// 轻量 Mock DOM 基础设施（在 Node 环境下端到端验证 mailbox/index.ts 与 receipt-view.ts）
// ============================================================================
class MockClassList {
  private readonly tokens = new Set<string>();

  public setFromString(raw: string): void {
    this.tokens.clear();
    for (const token of raw.split(/\s+/)) {
      if (token.length > 0) {
        this.tokens.add(token);
      }
    }
  }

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

  public toString(): string {
    return Array.from(this.tokens).join(" ");
  }
}

interface MockEvent {
  target: unknown;
  stopPropagation(): void;
  preventDefault(): void;
}

class MockNode {
  public parentNode: MockNode | null = null;
  public readonly children: MockElement[] = [];

  public contains(other: unknown): boolean {
    if (other === this) {
      return true;
    }
    for (const child of this.children) {
      if (child.contains(other)) {
        return true;
      }
    }
    return false;
  }
}

class MockElement extends MockNode {
  public readonly tagName: string;
  public readonly classList = new MockClassList();
  public readonly attributes = new Map<string, string>();
  public readonly dataset: Record<string, string | undefined> = {};
  public readonly style: Record<string, string> = {};
  public readonly listeners = new Map<string, Array<(ev: MockEvent) => void>>();
  public id = "";
  public type = "";
  public textContent = "";
  public innerHTML = "";
  public hidden = false;
  public disabled = false;
  public scrollTop = 0;
  public scrollHeight = 204;
  public offsetWidth = 58;
  public isConnected = true;

  constructor(tagName: string) {
    super();
    this.tagName = tagName.toUpperCase();
  }

  public get className(): string {
    return this.classList.toString();
  }

  public set className(value: string) {
    this.classList.setFromString(value);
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

  public hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }

  public removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  public appendChild(child: MockElement): MockElement {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  public append(...nodes: MockElement[]): void {
    for (const node of nodes) {
      this.appendChild(node);
    }
  }

  public replaceChildren(...nodes: MockElement[]): void {
    for (const child of this.children) {
      child.parentNode = null;
    }
    this.children.length = 0;
    this.append(...nodes);
  }

  public remove(): void {
    if (!this.parentNode) {
      return;
    }
    const idx = this.parentNode.children.indexOf(this);
    if (idx >= 0) {
      this.parentNode.children.splice(idx, 1);
    }
    this.parentNode = null;
  }

  public addEventListener(
    event: string,
    handler: (ev: MockEvent) => void
  ): void {
    const list = this.listeners.get(event) ?? [];
    list.push(handler);
    this.listeners.set(event, list);
  }

  public removeEventListener(
    event: string,
    handler: (ev: MockEvent) => void
  ): void {
    const list = this.listeners.get(event);
    if (!list) {
      return;
    }
    const idx = list.indexOf(handler);
    if (idx >= 0) {
      list.splice(idx, 1);
    }
  }

  public dispatchClick(target: MockElement = this): void {
    let stopped = false;
    const ev: MockEvent = {
      target,
      stopPropagation() {
        stopped = true;
      },
      preventDefault() {},
    };
    let cursor: MockNode | null = this;
    while (cursor && !stopped) {
      if (cursor instanceof MockElement) {
        const handlers = cursor.listeners.get("click") ?? [];
        for (const handler of handlers) {
          handler(ev);
        }
      }
      cursor = cursor.parentNode;
    }
  }

  public matches(selector: string): boolean {
    if (selector === "[data-hit-solid]") {
      return this.hasAttribute("data-hit-solid");
    }
    if (selector === ".paper-tab-btn[data-tab]") {
      return this.classList.contains("paper-tab-btn") && this.hasAttribute("data-tab");
    }
    if (selector === ".seg-status-box") {
      return this.classList.contains("seg-status-box");
    }
    if (selector === ".md-task.interactive[data-toggle-ticket][data-toggle-line]") {
      return (
        this.classList.contains("md-task") &&
        this.classList.contains("interactive") &&
        this.hasAttribute("data-toggle-ticket") &&
        this.hasAttribute("data-toggle-line")
      );
    }
    if (selector === "small") {
      return this.tagName === "SMALL";
    }
    if (selector.startsWith(".")) {
      const classes = selector.slice(1).split(".");
      return classes.every((cls) => this.classList.contains(cls));
    }
    return this.tagName === selector.toUpperCase();
  }

  public closest(selector: string): MockElement | null {
    let cursor: MockNode | null = this;
    while (cursor) {
      if (cursor instanceof MockElement && cursor.matches(selector)) {
        return cursor;
      }
      cursor = cursor.parentNode;
    }
    return null;
  }

  public querySelector(selector: string): MockElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  public querySelectorAll(selector: string): MockElement[] {
    const result: MockElement[] = [];
    const walk = (node: MockElement) => {
      for (const child of node.children) {
        if (child.matches(selector)) {
          result.push(child);
        }
        walk(child);
      }
    };
    walk(this);
    return result;
  }

  public getBoundingClientRect() {
    const parsedHeight = Number.parseFloat(this.style.height ?? "");
    const height = Number.isFinite(parsedHeight) ? parsedHeight : 140;
    return {
      left: 0,
      top: 0,
      right: 298,
      bottom: height,
      width: 298,
      height,
    };
  }
}

class MockButtonElement extends MockElement {
  constructor() {
    super("button");
  }
}

function makeTicket(overrides: Partial<TodoTicket> = {}): TodoTicket {
  return {
    id: overrides.id ?? "ticket-1",
    serial: overrides.serial ?? "NO.001",
    markdownText: overrides.markdownText ?? "整理小票归档",
    status: overrides.status ?? "pending",
    createdAt: overrides.createdAt ?? new Date(2026, 3, 9, 10, 30).getTime(),
    updatedAt: overrides.updatedAt ?? new Date(2026, 3, 9, 10, 30).getTime(),
    dueAt: overrides.dueAt ?? null,
    dueLabel: overrides.dueLabel ?? "",
    dueNotified: overrides.dueNotified ?? false,
    completedAt: overrides.completedAt ?? null,
    creaseSeed: overrides.creaseSeed ?? null,
  };
}

function makeSnapshot(overrides: {
  tickets?: TodoTicket[];
  activeRollTab?: RollTabId;
  paperTheme?: PaperThemeId;
  mailboxVisible?: boolean;
} = {}): AppStateSnapshot {
  const tickets = overrides.tickets ?? [];
  const activeCount = tickets.filter((t) => t.status !== "done").length;
  return {
    tickets,
    activeCount,
    nextSerialPreview: "NO.009",
    settings: {
      theme: "mint",
      volume: DEFAULT_VOLUME,
      muted: false,
      soundPack: "typewriter",
      mailboxHotkey: "Alt",
      openAtLogin: false,
      receiptFormat: {
        showCreatedAt: true,
        showStatus: true,
        showSerial: true,
        showBrand: false,
        brandText: DEFAULT_BRAND_TEXT,
        showBarcode: false,
        paperTheme: overrides.paperTheme ?? "warm",
        tornEdge: true,
      },
      mailboxDock: {
        displayId: null,
        normX: 0.94,
        normY: 0.08,
      },
    },
    draft: {
      markdownText: "",
      dueOffsetMs: null,
      dueAt: null,
      dueLabel: "",
      restoredFromTicketId: null,
      reuseSerial: null,
      previewSerial: "NO.009",
      updatedAt: 0,
    },
    ui: {
      sessionOpen: false,
      mailboxVisible: overrides.mailboxVisible ?? true,
      mailboxPinned: true,
      stagingQueue: [],
      activeRollTab: overrides.activeRollTab ?? "pending",
    },
  };
}

interface MailboxHarness {
  readonly root: MockElement;
  readonly orb: MockElement;
  readonly rollStage: MockElement;
  readonly rollMover: MockElement;
  readonly rollScroll: MockElement;
  readonly paperLeftTabs: MockElement;
  readonly continuousPaper: MockElement;
  readonly tabButtons: Record<RollTabId, MockButtonElement>;
  readonly documentElement: MockElement;
  readonly sentMessages: Array<{ channel: string; payload: unknown }>;
  readonly invokedMessages: Array<{ channel: string; payload: unknown }>;
  readonly ipcTimeline: Array<{
    kind: "send" | "invoke";
    channel: string;
    payload: unknown;
  }>;
  readonly hitRefreshSpy: ReturnType<typeof vi.fn>;
  broadcast(snapshot: AppStateSnapshot): void;
  dispatchBeforeUnload(): void;
  cleanup(): void;
}

function setupMailboxHarness(initialSnapshot: AppStateSnapshot): MailboxHarness {
  const savedGlobals = {
    window: globalThis.window,
    document: globalThis.document,
    Node: globalThis.Node,
    Element: globalThis.Element,
    HTMLElement: globalThis.HTMLElement,
    HTMLButtonElement: globalThis.HTMLButtonElement,
  };

  const documentElement = new MockElement("html");
  documentElement.dataset.theme = "mint";
  documentElement.dataset.paper = "warm";

  const body = new MockElement("body");
  const root = new MockElement("main");
  root.id = "mailboxRoot";

  const orb = new MockElement("div");
  orb.id = "mailboxUnit";
  orb.setAttribute("data-hit-solid", "");

  const orbBadge = new MockElement("span");
  orbBadge.id = "orbBadge";
  orb.appendChild(orbBadge);

  const gearBtn = new MockButtonElement();
  gearBtn.id = "mbGearBtn";
  orb.appendChild(gearBtn);

  const stagingZone = new MockElement("section");
  stagingZone.id = "stagingZone";

  const historyBasket = new MockElement("div");
  historyBasket.id = "mbHistoryBasket";

  const rollStage = new MockElement("section");
  rollStage.id = "mbRollStage";

  const rollMover = new MockElement("div");
  rollMover.id = "mbRollMover";

  const rollScroll = new MockElement("div");
  rollScroll.id = "mbRollScroll";
  rollScroll.scrollHeight = 136;

  const paperLeftTabs = new MockElement("div");
  paperLeftTabs.id = "paperLeftTabs";

  const createTabBtn = (tab: RollTabId, label: string): MockButtonElement => {
    const btn = new MockButtonElement();
    btn.className = tab === "pending" ? "paper-tab-btn active" : "paper-tab-btn";
    btn.setAttribute("data-tab", tab);
    const small = new MockElement("small");
    small.textContent = "0";
    btn.textContent = label;
    btn.appendChild(small);
    paperLeftTabs.appendChild(btn);
    return btn;
  };

  const tabButtons: Record<RollTabId, MockButtonElement> = {
    pending: createTabBtn("pending", "待办"),
    doing: createTabBtn("doing", "进行中"),
    done: createTabBtn("done", "已完成"),
    all: createTabBtn("all", "全部"),
  };

  const continuousPaper = new MockElement("div");
  continuousPaper.id = "continuousPaper";

  rollScroll.append(paperLeftTabs, continuousPaper);
  rollMover.appendChild(rollScroll);
  rollStage.appendChild(rollMover);
  root.append(orb, stagingZone, historyBasket, rollStage);
  body.appendChild(root);

  const byId = new Map<string, MockElement>([
    ["mailboxRoot", root],
    ["mailboxUnit", orb],
    ["orbBadge", orbBadge],
    ["mbGearBtn", gearBtn],
    ["stagingZone", stagingZone],
    ["mbHistoryBasket", historyBasket],
    ["mbRollStage", rollStage],
    ["mbRollMover", rollMover],
    ["mbRollScroll", rollScroll],
    ["paperLeftTabs", paperLeftTabs],
    ["continuousPaper", continuousPaper],
  ]);

  const hitRefreshSpy = vi.fn();
  const docListeners = new Map<string, Array<(ev: unknown) => void>>();
  const winListeners = new Map<string, Array<(ev: unknown) => void>>();

  const sentMessages: Array<{ channel: string; payload: unknown }> = [];
  const invokedMessages: Array<{ channel: string; payload: unknown }> = [];
  const ipcTimeline: Array<{
    kind: "send" | "invoke";
    channel: string;
    payload: unknown;
  }> = [];
  const bridgeReceiveHandlers = new Map<string, Set<(payload: unknown) => void>>();

  const mockBridge: ReceiptBridge = {
    send<K extends keyof IpcSendMap>(channel: K, payload: IpcSendMap[K]) {
      const ch = String(channel);
      sentMessages.push({ channel: ch, payload });
      ipcTimeline.push({ kind: "send", channel: ch, payload });
    },
    invoke<K extends keyof IpcInvokeMap>(
      channel: K,
      payload: IpcInvokeMap[K]["req"]
    ): Promise<IpcInvokeMap[K]["res"]> {
      const ch = String(channel);
      invokedMessages.push({ channel: ch, payload });
      ipcTimeline.push({ kind: "invoke", channel: ch, payload });
      if (channel === "store:get-snapshot") {
        return Promise.resolve(initialSnapshot as IpcInvokeMap[K]["res"]);
      }
      return Promise.resolve({ ok: true } as IpcInvokeMap[K]["res"]);
    },
    on<K extends keyof IpcEventMap>(
      channel: K,
      handler: (payload: IpcEventMap[K]) => void
    ) {
      const key = String(channel);
      let set = bridgeReceiveHandlers.get(key);
      if (!set) {
        set = new Set();
        bridgeReceiveHandlers.set(key, set);
      }
      const wrapped = handler as (payload: unknown) => void;
      set.add(wrapped);
      return () => {
        set?.delete(wrapped);
      };
    },
  };

  const mockDocument = {
    readyState: "complete",
    documentElement,
    body,
    getElementById(id: string) {
      return byId.get(id) ?? null;
    },
    createElement(tag: string) {
      return tag.toLowerCase() === "button"
        ? new MockButtonElement()
        : new MockElement(tag);
    },
    querySelectorAll(selector: string) {
      if (selector === "[data-hit-solid]") {
        hitRefreshSpy();
      }
      return body.querySelectorAll(selector);
    },
    addEventListener(type: string, listener: (ev: unknown) => void) {
      const list = docListeners.get(type) ?? [];
      list.push(listener);
      docListeners.set(type, list);
    },
    removeEventListener(type: string, listener: (ev: unknown) => void) {
      const list = docListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(listener);
      if (idx >= 0) list.splice(idx, 1);
    },
  };

  const mockWindow = {
    receiptBridge: mockBridge,
    addEventListener(type: string, listener: (ev: unknown) => void) {
      const list = winListeners.get(type) ?? [];
      list.push(listener);
      winListeners.set(type, list);
    },
    removeEventListener(type: string, listener: (ev: unknown) => void) {
      const list = winListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(listener);
      if (idx >= 0) list.splice(idx, 1);
    },
  };

  Object.defineProperty(globalThis, "Node", { value: MockNode, configurable: true });
  Object.defineProperty(globalThis, "Element", { value: MockElement, configurable: true });
  Object.defineProperty(globalThis, "HTMLElement", { value: MockElement, configurable: true });
  Object.defineProperty(globalThis, "HTMLButtonElement", {
    value: MockButtonElement,
    configurable: true,
  });
  Object.defineProperty(globalThis, "document", { value: mockDocument, configurable: true });
  Object.defineProperty(globalThis, "window", { value: mockWindow, configurable: true });

  mountMailboxWindow();

  return {
    root,
    orb,
    rollStage,
    rollMover,
    rollScroll,
    paperLeftTabs,
    continuousPaper,
    tabButtons,
    documentElement,
    sentMessages,
    invokedMessages,
    ipcTimeline,
    hitRefreshSpy,
    broadcast(snapshot: AppStateSnapshot) {
      const handlers = bridgeReceiveHandlers.get("store:broadcast");
      if (!handlers) return;
      for (const handler of handlers) {
        handler(snapshot);
      }
    },
    dispatchBeforeUnload() {
      const handlers = winListeners.get("beforeunload") ?? [];
      for (const handler of handlers) {
        handler({});
      }
    },
    cleanup() {
      const restore = (key: keyof typeof savedGlobals) => {
        if (savedGlobals[key] === undefined) {
          Reflect.deleteProperty(globalThis, key);
        } else {
          Object.defineProperty(globalThis, key, {
            value: savedGlobals[key],
            configurable: true,
          });
        }
      };
      restore("window");
      restore("document");
      restore("Node");
      restore("Element");
      restore("HTMLElement");
      restore("HTMLButtonElement");
    },
  };
}

// ============================================================================
// 测试套件：P2-T02 连续长卷 48px 物理分类书签 Tab 与原地盖红章状态流转过渡
// ============================================================================
describe("P2-T02: 连续长卷 48px 物理分类书签 Tab 与原地盖红章状态流转过渡", () => {
  describe("1. StampTransitionController & shouldDelayStampToDone 纯状态机", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("STAMP_TRANSITION_MS 为 520ms，且 shouldDelayStampToDone 仅在 pending/doing Tab 切为 done 且原状态非 done 时返回 true", () => {
      expect(STAMP_TRANSITION_MS).toBe(520);

      // 延迟盖章场景
      expect(shouldDelayStampToDone("pending", "pending", "done")).toBe(true);
      expect(shouldDelayStampToDone("pending", "due", "done")).toBe(true);
      expect(shouldDelayStampToDone("doing", "doing", "done")).toBe(true);

      // 不延迟场景：done / all Tab 或切向非 done 或本身已 done
      expect(shouldDelayStampToDone("done", "done", "done")).toBe(false);
      expect(shouldDelayStampToDone("all", "pending", "done")).toBe(false);
      expect(shouldDelayStampToDone("all", "doing", "done")).toBe(false);
      expect(shouldDelayStampToDone("pending", "pending", "doing")).toBe(false);
      expect(shouldDelayStampToDone("doing", "doing", "pending")).toBe(false);
      expect(shouldDelayStampToDone("pending", "done", "done")).toBe(false);
    });

    it("520ms 延迟提交与连点幂等拦截：期间重复 start 返回 false 且只提交 1 次", () => {
      const controller = new StampTransitionController();
      const committed: string[] = [];

      expect(controller.start("t-1", (id) => committed.push(id))).toBe(true);
      expect(controller.isStamping("t-1")).toBe(true);
      expect(controller.getPendingCount()).toBe(1);
      expect(controller.getStampingIds().has("t-1")).toBe(true);

      // 连续重复点击同一张小票：幂等拒绝
      expect(controller.start("t-1", (id) => committed.push(id))).toBe(false);
      expect(controller.getPendingCount()).toBe(1);

      vi.advanceTimersByTime(STAMP_TRANSITION_MS - 1);
      expect(committed).toEqual([]);
      expect(controller.isStamping("t-1")).toBe(true);

      vi.advanceTimersByTime(1);
      expect(committed).toEqual(["t-1"]);
      expect(controller.isStamping("t-1")).toBe(false);
      expect(controller.getPendingCount()).toBe(0);
    });

    it("reconcile 在外部广播已变为 done 或已删除时清理僵尸定时器，避免重复提交", () => {
      const controller = new StampTransitionController();
      const committed: string[] = [];

      controller.start("t-done-externally", (id) => committed.push(id));
      controller.start("t-deleted", (id) => committed.push(id));
      controller.start("t-still-pending", (id) => committed.push(id));

      const cleared = controller.reconcile([
        makeTicket({ id: "t-done-externally", status: "done" }),
        makeTicket({ id: "t-still-pending", status: "pending" }),
      ]);

      expect(cleared.sort()).toEqual(["t-deleted", "t-done-externally"]);
      expect(controller.isStamping("t-done-externally")).toBe(false);
      expect(controller.isStamping("t-deleted")).toBe(false);
      expect(controller.isStamping("t-still-pending")).toBe(true);
      expect(controller.getPendingCount()).toBe(1);

      vi.advanceTimersByTime(STAMP_TRANSITION_MS);
      expect(committed).toEqual(["t-still-pending"]);
    });

    it("flushAll 立即同步提交并清空定时器，cancelAll 静默清理所有定时器无僵尸回调", () => {
      const controller = new StampTransitionController();
      const committed: string[] = [];

      controller.start("t-a", (id) => committed.push(id));
      controller.start("t-b", (id) => committed.push(id));

      const flushed = controller.flushAll();
      expect(flushed).toEqual(["t-a", "t-b"]);
      expect(committed).toEqual(["t-a", "t-b"]);
      expect(controller.getPendingCount()).toBe(0);

      // 推进时间后不会再次触发
      vi.advanceTimersByTime(STAMP_TRANSITION_MS * 2);
      expect(committed).toEqual(["t-a", "t-b"]);

      // cancelAll 清理但不触发回调
      controller.start("t-c", (id) => committed.push(id));
      controller.cancelAll();
      expect(controller.getPendingCount()).toBe(0);
      vi.advanceTimersByTime(STAMP_TRANSITION_MS * 2);
      expect(committed).toEqual(["t-a", "t-b"]);
    });
  });

  describe("2. receipt-view.ts: stampingIds 渲染 .done-stamp.stamping 过渡态", () => {
    it("stampingIds 命中时即使 ticket.status 仍为 pending/due/doing 也渲染 .stamping 与 .done-stamp.stamping", () => {
      const doc = {
        createElement(tag: string) {
          return new MockElement(tag);
        },
      } as unknown as Document;
      const container = new MockElement("div");

      const tickets = [
        makeTicket({ id: "t-pending", status: "pending" }),
        makeTicket({ id: "t-done", status: "done" }),
      ];

      renderContinuousRoll(
        container as unknown as HTMLElement,
        tickets,
        { stampingIds: new Set(["t-pending"]) },
        doc
      );

      const segs = container.querySelectorAll(".roll-seg");
      expect(segs).toHaveLength(2);

      const segPending = segs[0]!;
      expect(segPending.classList.contains("stamping")).toBe(true);
      expect(segPending.getAttribute("data-stamping")).toBe("true");
      const stampingStamp = segPending.querySelector(".done-stamp.stamping");
      expect(stampingStamp).not.toBeNull();
      expect(stampingStamp?.textContent).toBe("已完成");

      const segDone = segs[1]!;
      expect(segDone.classList.contains("stamping")).toBe(false);
      expect(segDone.getAttribute("data-stamping")).toBeNull();
      const staticStamp = segDone.querySelector(".done-stamp");
      expect(staticStamp).not.toBeNull();
      expect(staticStamp?.classList.contains("stamping")).toBe(false);
    });
  });

  describe("3. mailbox/index.ts 端到端交互：切 Tab 重吐、同 Tab 防抖、520ms 盖红章、广播保活、flush 收口与纸张主题同步", () => {
    let harness: MailboxHarness | null = null;

    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      harness?.cleanup();
      harness = null;
      vi.useRealTimers();
    });

    it("切 Tab 归零 scrollTop、发送 mailbox:set-roll-tab、以 44ms/34px 重新步进吐纸并在完成后 refreshRects；同一 Tab 已 open 时防抖不重吐", async () => {
      const initial = makeSnapshot({
        activeRollTab: "pending",
        tickets: [
          makeTicket({ id: "t-1", status: "pending" }),
          makeTicket({ id: "t-2", status: "doing" }),
        ],
      });
      harness = setupMailboxHarness(initial);
      await Promise.resolve();

      // 先展开长卷并走完步进（90ms 出纸轴防穿帮延迟 + 136px = 4 * 34px -> 4 * 44ms = 176ms）
      harness.orb.dispatchClick();
      vi.advanceTimersByTime(90 + ROLL_STEP_INTERVAL_MS * 4);
      expect(harness.rollStage.style.height).toBe("auto");

      // 模拟用户已向下滚动，再点击同一 Tab (pending) -> 防抖，不重置 scrollTop 也不发 IPC
      harness.rollScroll.scrollTop = 120;
      const sentCountBeforeSameTab = harness.sentMessages.length;
      harness.tabButtons.pending.dispatchClick();
      expect(harness.rollScroll.scrollTop).toBe(120);
      expect(harness.sentMessages.length).toBe(sentCountBeforeSameTab);
      expect(harness.rollStage.style.height).toBe("auto");

      // 切换到 doing Tab：归零 scrollTop、发 mailbox:set-roll-tab、重置高度 0px 并按 44ms/34px 重新步进
      harness.hitRefreshSpy.mockClear();
      harness.tabButtons.doing.dispatchClick();

      expect(harness.rollScroll.scrollTop).toBe(0);
      expect(
        harness.sentMessages.some(
          (msg) =>
            msg.channel === "mailbox:set-roll-tab" &&
            (msg.payload as { tab: string }).tab === "doing"
        )
      ).toBe(true);
      expect(harness.rollStage.style.height).toBe("0px");
      expect(harness.rollMover.style.transform).toBe("translateY(-136px)");

      // 第 1 步（44ms -> 34px）
      vi.advanceTimersByTime(ROLL_STEP_INTERVAL_MS);
      expect(harness.rollStage.style.height).toBe(`${ROLL_STEP_SIZE_PX}px`);
      expect(harness.rollMover.style.transform).toBe(
        `translateY(-${136 - ROLL_STEP_SIZE_PX}px)`
      );

      // 走完剩余 3 步 -> 到位 auto 且调用 hitGuard.refreshRects()
      const refreshBeforeComplete = harness.hitRefreshSpy.mock.calls.length;
      vi.advanceTimersByTime(ROLL_STEP_INTERVAL_MS * 3);
      expect(harness.rollStage.style.height).toBe("auto");
      expect(harness.rollMover.style.transform).toBe("translateY(0px)");
      expect(harness.hitRefreshSpy.mock.calls.length).toBeGreaterThan(
        refreshBeforeComplete
      );
    });

    it("pending/due/doing Tab 切 done 触发 520ms 原地盖红章过渡，期间广播不冲掉红章，连点幂等，520ms 后精确提交；all Tab 或非 done 流转立即提交", async () => {
      const tickets = [
        makeTicket({ id: "t-due", status: "due", markdownText: "到期任务" }),
        makeTicket({ id: "t-doing", status: "doing", markdownText: "进行中任务" }),
      ];
      harness = setupMailboxHarness(
        makeSnapshot({ activeRollTab: "pending", tickets })
      );
      await Promise.resolve();

      // 展开长卷
      harness.orb.dispatchClick();
      vi.advanceTimersByTime(ROLL_STEP_INTERVAL_MS * 4);

      // 打开 t-due 状态菜单并点击「已完成」
      const statusBtn = harness.continuousPaper.querySelector(".seg-status-btn");
      expect(statusBtn).not.toBeNull();
      statusBtn?.dispatchClick();

      const doneMenuItem = harness.continuousPaper
        .querySelectorAll(".seg-menu-item")
        .find((el) => el.getAttribute("data-next-status") === "done");
      expect(doneMenuItem).not.toBeNull();
      doneMenuItem?.dispatchClick();

      // 立即出现 .done-stamp.stamping，但尚未调用 ticket:update-status
      expect(
        harness.continuousPaper.querySelector(".done-stamp.stamping")
      ).not.toBeNull();
      expect(
        harness.invokedMessages.filter((m) => m.channel === "ticket:update-status")
      ).toHaveLength(0);

      // 520ms 停留期间收到 store:broadcast（状态仍是 due），红章依然保留
      harness.broadcast(makeSnapshot({ activeRollTab: "pending", tickets }));
      expect(
        harness.continuousPaper.querySelector(".done-stamp.stamping")
      ).not.toBeNull();

      // 再次点击「已完成」连点测试：幂等不重复提交
      const menuItemAgain = harness.continuousPaper
        .querySelectorAll(".seg-menu-item")
        .find((el) => el.getAttribute("data-next-status") === "done");
      menuItemAgain?.dispatchClick();

      vi.advanceTimersByTime(STAMP_TRANSITION_MS - 1);
      expect(
        harness.invokedMessages.filter((m) => m.channel === "ticket:update-status")
      ).toHaveLength(0);

      vi.advanceTimersByTime(1);
      const statusUpdates = harness.invokedMessages.filter(
        (m) => m.channel === "ticket:update-status"
      );
      expect(statusUpdates).toEqual([
        {
          channel: "ticket:update-status",
          payload: { ticketId: "t-due", status: "done" },
        },
      ]);

      // 切到 all Tab 后切为 done：立即提交不延迟
      harness.tabButtons.all.dispatchClick();
      vi.advanceTimersByTime(ROLL_STEP_INTERVAL_MS * 4);

      const doingSeg = harness.continuousPaper
        .querySelectorAll(".roll-seg")
        .find((el) => el.getAttribute("data-ticket-id") === "t-doing");
      const allTabDoneItem = doingSeg
        ?.querySelectorAll(".seg-menu-item")
        .find((el) => el.getAttribute("data-next-status") === "done");
      allTabDoneItem?.dispatchClick();

      const afterAllTabUpdates = harness.invokedMessages.filter(
        (m) => m.channel === "ticket:update-status"
      );
      expect(afterAllTabUpdates).toHaveLength(2);
      expect(afterAllTabUpdates[1]?.payload).toEqual({
        ticketId: "t-doing",
        status: "done",
      });
    });

    it("切 Tab 与 closeRoll 立即 flush 未到期盖章定时无僵尸回调；beforeunload 清理定时器不触发提交", async () => {
      const tickets = [
        makeTicket({ id: "t-1", status: "pending" }),
        makeTicket({ id: "t-2", status: "pending" }),
        makeTicket({ id: "t-3", status: "doing" }),
      ];
      harness = setupMailboxHarness(
        makeSnapshot({ activeRollTab: "pending", tickets })
      );
      await Promise.resolve();

      harness.orb.dispatchClick();
      vi.advanceTimersByTime(ROLL_STEP_INTERVAL_MS * 4);

      // 触发 t-1 盖章后立刻切 Tab -> 立即 flush 提交 t-1
      const seg1 = harness.continuousPaper
        .querySelectorAll(".roll-seg")
        .find((el) => el.getAttribute("data-ticket-id") === "t-1");
      seg1
        ?.querySelectorAll(".seg-menu-item")
        .find((el) => el.getAttribute("data-next-status") === "done")
        ?.dispatchClick();

      harness.tabButtons.doing.dispatchClick();
      expect(
        harness.invokedMessages.filter((m) => m.channel === "ticket:update-status")
      ).toEqual([
        {
          channel: "ticket:update-status",
          payload: { ticketId: "t-1", status: "done" },
        },
      ]);

      // 等步进到位，在 doing Tab 触发 t-3 盖章后立刻点击圆图标卷回 closeRoll -> 立即 flush 提交 t-3
      vi.advanceTimersByTime(ROLL_STEP_INTERVAL_MS * 4);
      const seg3 = harness.continuousPaper
        .querySelectorAll(".roll-seg")
        .find((el) => el.getAttribute("data-ticket-id") === "t-3");
      seg3
        ?.querySelectorAll(".seg-menu-item")
        .find((el) => el.getAttribute("data-next-status") === "done")
        ?.dispatchClick();

      harness.orb.dispatchClick(); // closeRoll
      expect(
        harness.invokedMessages.filter((m) => m.channel === "ticket:update-status")
      ).toHaveLength(2);

      // 推进时间后无僵尸重复回调
      vi.advanceTimersByTime(STAMP_TRANSITION_MS * 2);
      expect(
        harness.invokedMessages.filter((m) => m.channel === "ticket:update-status")
      ).toHaveLength(2);

      // 重新展开后触发 t-2 盖章并派发 beforeunload -> cancelAll，推进时间不提交
      harness.tabButtons.pending.dispatchClick();
      harness.orb.dispatchClick();
      vi.advanceTimersByTime(ROLL_STEP_INTERVAL_MS * 4);

      const seg2 = harness.continuousPaper
        .querySelectorAll(".roll-seg")
        .find((el) => el.getAttribute("data-ticket-id") === "t-2");
      seg2
        ?.querySelectorAll(".seg-menu-item")
        .find((el) => el.getAttribute("data-next-status") === "done")
        ?.dispatchClick();

      harness.dispatchBeforeUnload();
      vi.advanceTimersByTime(STAMP_TRANSITION_MS * 2);
      expect(
        harness.invokedMessages.filter((m) => m.channel === "ticket:update-status")
      ).toHaveLength(2);
    });

    it("回归 B1：520ms 盖红章期间改选非 done（doing）立即清除红章并取消原定时器，到期后绝不覆盖为 done", async () => {
      const tickets = [makeTicket({ id: "t-b1", status: "pending" })];
      harness = setupMailboxHarness(
        makeSnapshot({ activeRollTab: "pending", tickets })
      );
      await Promise.resolve();

      harness.orb.dispatchClick();
      vi.advanceTimersByTime(ROLL_STEP_INTERVAL_MS * 4);

      // 1. 先点「已完成」进入 520ms 原地盖红章过渡
      const seg = harness.continuousPaper.querySelector(".roll-seg");
      seg
        ?.querySelectorAll(".seg-menu-item")
        .find((el) => el.getAttribute("data-next-status") === "done")
        ?.dispatchClick();

      expect(
        harness.continuousPaper.querySelector(".done-stamp.stamping")
      ).not.toBeNull();
      expect(
        harness.invokedMessages.filter((m) => m.channel === "ticket:update-status")
      ).toHaveLength(0);

      // 2. 200ms 后用户改主意改选「进行中 (doing)」
      vi.advanceTimersByTime(200);
      const segAfter = harness.continuousPaper.querySelector(".roll-seg");
      segAfter
        ?.querySelectorAll(".seg-menu-item")
        .find((el) => el.getAttribute("data-next-status") === "doing")
        ?.dispatchClick();

      // 红章过渡态必须立即移除，并立即提交 doing
      expect(
        harness.continuousPaper.querySelector(".done-stamp.stamping")
      ).toBeNull();
      expect(
        harness.invokedMessages.filter((m) => m.channel === "ticket:update-status")
      ).toEqual([
        {
          channel: "ticket:update-status",
          payload: { ticketId: "t-b1", status: "doing" },
        },
      ]);

      // 3. 推进超过 520ms 后绝不再触发僵尸 done 提交
      vi.advanceTimersByTime(STAMP_TRANSITION_MS * 2);
      expect(
        harness.invokedMessages.filter((m) => m.channel === "ticket:update-status")
      ).toEqual([
        {
          channel: "ticket:update-status",
          payload: { ticketId: "t-b1", status: "doing" },
        },
      ]);
    });

    it("回归 B2：520ms 盖红章期间切 Tab，mailbox:set-roll-tab 严格早于 flushAll 触发的 ticket:update-status 发出", async () => {
      const tickets = [
        makeTicket({ id: "t-b2", status: "pending" }),
        makeTicket({ id: "t-other", status: "doing" }),
      ];
      harness = setupMailboxHarness(
        makeSnapshot({ activeRollTab: "pending", tickets })
      );
      await Promise.resolve();

      harness.orb.dispatchClick();
      vi.advanceTimersByTime(ROLL_STEP_INTERVAL_MS * 4);

      const seg = harness.continuousPaper
        .querySelectorAll(".roll-seg")
        .find((el) => el.getAttribute("data-ticket-id") === "t-b2");
      seg
        ?.querySelectorAll(".seg-menu-item")
        .find((el) => el.getAttribute("data-next-status") === "done")
        ?.dispatchClick();

      const timelineStart = harness.ipcTimeline.length;
      harness.tabButtons.doing.dispatchClick();

      const slice = harness.ipcTimeline.slice(timelineStart);
      const tabEventIdx = slice.findIndex(
        (ev) =>
          ev.kind === "send" &&
          ev.channel === "mailbox:set-roll-tab" &&
          (ev.payload as { tab: string }).tab === "doing"
      );
      const statusEventIdx = slice.findIndex(
        (ev) =>
          ev.kind === "invoke" &&
          ev.channel === "ticket:update-status" &&
          (ev.payload as { ticketId: string; status: string }).ticketId === "t-b2" &&
          (ev.payload as { ticketId: string; status: string }).status === "done"
      );

      expect(tabEventIdx).toBeGreaterThanOrEqual(0);
      expect(statusEventIdx).toBeGreaterThanOrEqual(0);
      expect(tabEventIdx).toBeLessThan(statusEventIdx);
    });

    it("applySnapshot 正确同步 document.documentElement.dataset.paper 在 warm / pure / mint 间切换", async () => {
      harness = setupMailboxHarness(makeSnapshot({ paperTheme: "warm" }));
      await Promise.resolve();
      expect(harness.documentElement.dataset.paper).toBe("warm");

      harness.broadcast(makeSnapshot({ paperTheme: "pure" }));
      expect(harness.documentElement.dataset.paper).toBe("pure");

      harness.broadcast(makeSnapshot({ paperTheme: "mint" }));
      expect(harness.documentElement.dataset.paper).toBe("mint");

      harness.broadcast(makeSnapshot({ paperTheme: "warm" }));
      expect(harness.documentElement.dataset.paper).toBe("warm");
    });
  });

  describe("4. CSS 静态契约校验：tokens.css 三套纸张主题与 mailbox.css 书签/红章/防塌陷红线", () => {
    const tokensCssPath = path.resolve(
      process.cwd(),
      "src/renderer/common/tokens.css"
    );
    const mailboxCssPath = path.resolve(
      process.cwd(),
      "src/renderer/mailbox/mailbox.css"
    );

    it("tokens.css 完整定义 warm / pure / mint 三套纸张主题 Token 且未越界添加 P2-T05 外壳主题", () => {
      const tokensCss = readFileSync(tokensCssPath, "utf8");

      const warmBlock = tokensCss.match(
        /:root,\s*:root\[data-paper="warm"\]\s*\{[\s\S]*?\}/
      )?.[0];
      expect(warmBlock).toBeTruthy();
      expect(warmBlock).toContain("--paper-bg: var(--retro-cream-card);");
      expect(warmBlock).toContain("--tab-bg: var(--retro-beige);");
      expect(warmBlock).toContain("--tab-hover-bg: var(--retro-cream-card);");
      expect(warmBlock).toContain("--tab-fg: var(--retro-ink);");
      expect(warmBlock).toContain("--paper-stamp: var(--retro-red);");

      const pureBlock = tokensCss.match(
        /:root\[data-paper="pure"\]\s*\{[\s\S]*?\}/
      )?.[0];
      expect(pureBlock).toBeTruthy();
      expect(pureBlock).toContain("--paper-bg: #ffffff;");
      expect(pureBlock).toContain("--paper-ink: var(--retro-ink);");
      expect(pureBlock).toContain("--tab-bg: var(--retro-cream);");
      expect(pureBlock).toContain("--tab-hover-bg: #ffffff;");
      expect(pureBlock).toContain("--tab-fg: var(--retro-ink);");

      const mintBlock = tokensCss.match(
        /:root\[data-paper="mint"\]\s*\{[\s\S]*?\}/
      )?.[0];
      expect(mintBlock).toBeTruthy();
      expect(mintBlock).toContain("--paper-bg: #e8fbf7;");
      expect(mintBlock).toContain("--paper-ink: var(--retro-ink);");
      expect(mintBlock).toContain("--tab-bg: #cef3ec;");
      expect(mintBlock).toContain("--tab-hover-bg: #e8fbf7;");
      expect(mintBlock).toContain("--tab-fg: var(--retro-ink);");

      // 兼容旧 data-theme 属性全部统一映射到 90s Retro Pixel OS 5 色板
      expect(tokensCss).toContain('data-theme="braun"');
      expect(tokensCss).toContain('data-theme="obsidian"');
      expect(tokensCss).toContain('data-theme="chomp"');
    });

    it("mailbox.css 严格满足书签凸出融合、红章砸落 -14deg、298px 闭环及 .mb-roll-scroll 禁用 flex: 1", () => {
      const mailboxCss = readFileSync(mailboxCssPath, "utf8");
      const tokensCss = readFileSync(tokensCssPath, "utf8");

      const activeTabBlock = mailboxCss.match(
        /\.paper-tab-btn\.active\s*\{[\s\S]*?\}/
      )?.[0];
      expect(activeTabBlock).toBeTruthy();
      expect(activeTabBlock).toContain("background: var(--retro-purple);");
      expect(activeTabBlock).toContain("transform: translateX(-3px);");
      expect(activeTabBlock).toContain("-3px 3px 0 var(--retro-ink)");

      const alignLeftActiveBlock = mailboxCss.match(
        /\.mailbox-anchor\.align-left\s+\.paper-tab-btn\.active\s*\{[\s\S]*?\}/
      )?.[0];
      expect(alignLeftActiveBlock).toBeTruthy();
      expect(alignLeftActiveBlock).toContain("transform: translateX(3px);");
      expect(alignLeftActiveBlock).toContain("3px 3px 0 var(--retro-ink)");

      const stampBlock = mailboxCss.match(
        /\.roll-seg\s+\.done-stamp\s*\{[\s\S]*?\}/
      )?.[0];
      expect(stampBlock).toBeTruthy();
      expect(stampBlock).toContain("color: var(--paper-stamp);");
      expect(stampBlock).toContain("border-color: var(--paper-stamp);");
      expect(tokensCss).toContain("--paper-stamp: var(--retro-red);");

      const stampingBlock = mailboxCss.match(
        /\.done-stamp\.stamping\s*\{[\s\S]*?\}/
      )?.[0];
      expect(stampingBlock).toBeTruthy();
      expect(stampingBlock).toContain("doneStampSlam");

      const keyframesBlock = mailboxCss.match(
        /@keyframes\s+doneStampSlam\s*\{[\s\S]*?\n\}/
      )?.[0];
      expect(keyframesBlock).toBeTruthy();
      expect(keyframesBlock).toContain("rotate(-24deg) scale(2.4)");
      expect(keyframesBlock).toContain("rotate(-14deg) scale(1)");

      const rollScrollBlock = mailboxCss.match(
        /\.mb-roll-scroll\s*\{[\s\S]*?\}/
      )?.[0];
      expect(rollScrollBlock).toBeTruthy();
      expect(rollScrollBlock).not.toMatch(/\bflex\s*:\s*1\b/);
    });
  });
});

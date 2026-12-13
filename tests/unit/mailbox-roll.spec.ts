import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAILBOX_AUTO_HIDE_DONE_MS,
  MAILBOX_AUTO_HIDE_SWALLOW_MS,
  MainAppController,
  registerStoreAndStagingIpc,
  type IpcRegistrar,
} from "../../src/main/index";
import { ALLOWED_SEND } from "../../src/preload/index";
import { ReceiptStore } from "../../src/main/store";
import {
  WindowManager,
  type DisplayLike,
  type ManagedWindow,
  type ScreenLike,
  type WindowBounds,
} from "../../src/main/windows";
import {
  computeRollTabCounts,
  filterTicketsByRollTab,
  formatDoneFoot,
  formatTicketCreatedAt,
  getStatusMeta,
  isSafeCreaseBackground,
  renderContinuousRoll,
} from "../../src/renderer/common/receipt-view";
import {
  DEFAULT_ROLL_MAX_HEIGHT_PX,
  DRAG_THRESHOLD_PX,
  MIN_ROLL_HEIGHT_PX,
  ROLL_CLOSE_STEP_INTERVAL_MS,
  ROLL_CLOSE_STEP_SIZE_PX,
  ROLL_STEP_INTERVAL_MS,
  ROLL_STEP_SIZE_PX,
  RollStepperController,
  type RollStepFrame,
} from "../../src/renderer/mailbox/roll-controller";
import type { TodoStatus, TodoTicket } from "../../src/shared/domain";
import type { IpcInvokeMap, WindowId } from "../../src/shared/ipc-types";

// ============================================================================
// 轻量 Mock DOM（支持在 Node 环境零依赖测试 receipt-view.ts）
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

class MockElement {
  public readonly tagName: string;
  public readonly classList = new MockClassList();
  public readonly attributes = new Map<string, string>();
  public readonly style: Record<string, string> = {};
  public readonly children: MockElement[] = [];
  public readonly listeners = new Map<string, Array<(ev: { stopPropagation(): void }) => void>>();
  public type = "";
  public textContent = "";
  public innerHTML = "";

  constructor(tagName: string) {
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
  }

  public getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  public appendChild(child: MockElement): MockElement {
    this.children.push(child);
    return child;
  }

  public append(...nodes: MockElement[]): void {
    for (const node of nodes) {
      this.children.push(node);
    }
  }

  public replaceChildren(...nodes: MockElement[]): void {
    this.children.length = 0;
    this.append(...nodes);
  }

  public addEventListener(
    event: string,
    handler: (ev: { stopPropagation(): void }) => void
  ): void {
    const list = this.listeners.get(event) ?? [];
    list.push(handler);
    this.listeners.set(event, list);
  }

  public click(): void {
    const handlers = this.listeners.get("click") ?? [];
    for (const handler of handlers) {
      handler({ stopPropagation: () => {} });
    }
  }

  public findAll(predicate: (el: MockElement) => boolean): MockElement[] {
    const result: MockElement[] = [];
    const walk = (node: MockElement) => {
      for (const child of node.children) {
        if (predicate(child)) {
          result.push(child);
        }
        walk(child);
      }
    };
    walk(this);
    return result;
  }

  public findByClass(className: string): MockElement[] {
    return this.findAll((el) => el.classList.contains(className));
  }
}

function createMockDocument(): Document {
  return {
    createElement(tag: string) {
      return new MockElement(tag);
    },
  } as unknown as Document;
}

function makeTicket(overrides: Partial<TodoTicket> = {}): TodoTicket {
  return {
    id: overrides.id ?? "ticket-1",
    serial: overrides.serial ?? "NO.001",
    markdownText: overrides.markdownText ?? "买咖啡豆",
    status: overrides.status ?? "pending",
    createdAt: overrides.createdAt ?? new Date(2026, 3, 9, 14, 5).getTime(),
    updatedAt: overrides.updatedAt ?? new Date(2026, 3, 9, 14, 5).getTime(),
    dueAt: overrides.dueAt ?? null,
    dueLabel: overrides.dueLabel ?? "",
    dueNotified: overrides.dueNotified ?? false,
    completedAt: overrides.completedAt ?? null,
    creaseSeed: overrides.creaseSeed ?? null,
  };
}

// ============================================================================
// Mock Window / IPC 基础设施（用于主进程接线测试）
// ============================================================================
interface MockWindowRecord {
  id: WindowId;
  win: ManagedWindow;
  bounds: WindowBounds;
  visible: boolean;
  sent: Array<{ channel: string; payload: unknown }>;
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
    sent: [],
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
    },
    showInactive() {
      rec.visible = true;
    },
    hide() {
      rec.visible = false;
    },
    focus() {},
    isFocused: () => rec.visible,
    isDestroyed: () => false,
    isVisible: () => rec.visible,
    webContents: {
      send(channel: string, ...args: unknown[]) {
        rec.sent.push({ channel, payload: args[0] });
      },
    },
    loadFile: async () => {},
    destroy() {},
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

  public emit(channel: string, payload?: unknown): void {
    const listeners = this.onMap.get(channel);
    if (!listeners) return;
    for (const listener of listeners) {
      listener({}, payload);
    }
  }

  public async invoke<K extends keyof IpcInvokeMap>(
    channel: K,
    payload: IpcInvokeMap[K]["req"]
  ): Promise<IpcInvokeMap[K]["res"]> {
    const handler = this.handleMap.get(channel);
    if (!handler) {
      throw new Error(`No IPC handler registered for ${String(channel)}`);
    }
    return (await handler({}, payload)) as IpcInvokeMap[K]["res"];
  }
}

// ============================================================================
// 测试套件
// ============================================================================
describe("P1-T05: 58px 圆形邮箱召唤与 44ms/34px 步进式齿孔相连连续长卷（零抽屉）", () => {
  describe("1. RollStepperController: 44ms / 34px 棘轮步进吐纸、卷回与 animGen 防竞态", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("导出精确步进与拖拽防误触常量", () => {
      expect(ROLL_STEP_INTERVAL_MS).toBe(44);
      expect(ROLL_STEP_SIZE_PX).toBe(34);
      expect(ROLL_CLOSE_STEP_INTERVAL_MS).toBe(28);
      expect(ROLL_CLOSE_STEP_SIZE_PX).toBe(48);
      expect(DRAG_THRESHOLD_PX).toBe(6);
      expect(DEFAULT_ROLL_MAX_HEIGHT_PX).toBe(415);
      expect(MIN_ROLL_HEIGHT_PX).toBe(96);
    });

    it("展开步进输出精确高度与 translateY 位移序列，每步触发 stepTick 并在到位后释放 open 态", () => {
      const frames: RollStepFrame[] = [];
      let tickCount = 0;
      let openCompleteGen: number | null = null;

      const stepper = new RollStepperController({
        callbacks: {
          onStep: (frame) => frames.push(frame),
          onStepTick: () => {
            tickCount += 1;
          },
          onOpenComplete: (gen) => {
            openCompleteGen = gen;
          },
        },
      });

      const gen = stepper.open(100);
      expect(gen).toBe(1);
      expect(stepper.getPhase()).toBe("opening");
      expect(stepper.isExpanded()).toBe(true);

      // 44ms -> 34px, translateY = -66px
      vi.advanceTimersByTime(44);
      expect(frames).toHaveLength(1);
      expect(frames[0]).toEqual({
        currentHeightPx: 34,
        targetHeightPx: 100,
        translateYPx: -66,
        animGen: 1,
      });

      // 88ms -> 68px, translateY = -32px
      vi.advanceTimersByTime(44);
      expect(frames[1]).toEqual({
        currentHeightPx: 68,
        targetHeightPx: 100,
        translateYPx: -32,
        animGen: 1,
      });

      // 132ms -> 100px, translateY = 0px, 完成
      vi.advanceTimersByTime(44);
      expect(frames[2]).toEqual({
        currentHeightPx: 100,
        targetHeightPx: 100,
        translateYPx: 0,
        animGen: 1,
      });
      expect(tickCount).toBe(3);
      expect(stepper.getPhase()).toBe("open");
      expect(stepper.isExpanded()).toBe(true);
      expect(openCompleteGen).toBe(1);

      // 完成后不再多触发步进
      vi.advanceTimersByTime(200);
      expect(tickCount).toBe(3);
      stepper.dispose();
    });

    it("反向步进卷回使用 28ms / 48px 独立步频直至归零，起点单次触发 onCloseStart 且卷回期间零 onStepTick", () => {
      const openFrames: RollStepFrame[] = [];
      const closeFrames: RollStepFrame[] = [];
      let openCompleted = 0;
      let closeStarted = 0;
      let closeCompleted = 0;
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
          onOpenComplete: () => {
            openCompleted += 1;
          },
          onCloseStart: () => {
            closeStarted += 1;
          },
          onCloseComplete: () => {
            closeCompleted += 1;
          },
        },
      });

      // 开始展开 140px，走 2 步 (68px) 后用户立刻连点卷回
      const gen1 = stepper.open(140);
      vi.advanceTimersByTime(88);
      expect(stepper.getCurrentHeightPx()).toBe(68);
      expect(openFrames).toHaveLength(2);
      expect(openCompleted).toBe(0);
      expect(tickCount).toBe(2);

      // 中途打断并卷回
      const gen2 = stepper.close();
      expect(gen2).toBe(gen1 + 1);
      expect(stepper.getAnimGen()).toBe(gen2);
      expect(stepper.getPhase()).toBe("closing");
      expect(stepper.isExpanded()).toBe(false);
      expect(closeStarted).toBe(1);

      // 68 -> 20 -> 0（每步 28ms 减 48px，2 步完成）
      vi.advanceTimersByTime(28);
      expect(closeFrames[0]).toEqual({
        currentHeightPx: 20,
        targetHeightPx: 68,
        translateYPx: -48,
        animGen: gen2,
      });

      vi.advanceTimersByTime(28);
      expect(closeFrames[1]).toEqual({
        currentHeightPx: 0,
        targetHeightPx: 68,
        translateYPx: -68,
        animGen: gen2,
      });

      expect(stepper.getPhase()).toBe("closed");
      expect(stepper.isExpanded()).toBe(false);
      expect(openCompleted).toBe(0);
      expect(closeStarted).toBe(1);
      expect(closeCompleted).toBe(1);
      // 仅展开阶段触发了 2 次 onStepTick，卷回阶段零触发
      expect(tickCount).toBe(2);
      stepper.dispose();
    });

    it("MF-03 量化卷回步频：空卷 96px/56ms(2步)、1节 155px/112ms(4步)、2节 304px/196ms(7步)、满卷 415px/252ms(9步)", () => {
      const cases = [
        { heightPx: 96, expectedSteps: 2, expectedMs: 56 },
        { heightPx: 155, expectedSteps: 4, expectedMs: 112 },
        { heightPx: 304, expectedSteps: 7, expectedMs: 196 },
        { heightPx: 415, expectedSteps: 9, expectedMs: 252 },
      ] as const;

      for (const { heightPx, expectedSteps, expectedMs } of cases) {
        const frames: RollStepFrame[] = [];
        let closeStartCount = 0;
        let closeCompleteCount = 0;
        let tickCount = 0;

        const stepper = new RollStepperController({
          callbacks: {
            onStep: (frame) => frames.push(frame),
            onStepTick: () => {
              tickCount += 1;
            },
            onCloseStart: () => {
              closeStartCount += 1;
            },
            onCloseComplete: () => {
              closeCompleteCount += 1;
            },
          },
        });

        stepper.close(heightPx);
        expect(closeStartCount).toBe(1);
        expect(closeCompleteCount).toBe(0);

        vi.advanceTimersByTime(expectedMs - 1);
        expect(stepper.getPhase()).toBe("closing");
        expect(closeCompleteCount).toBe(0);

        vi.advanceTimersByTime(1);
        expect(stepper.getPhase()).toBe("closed");
        expect(frames).toHaveLength(expectedSteps);
        expect(frames[frames.length - 1]?.currentHeightPx).toBe(0);
        expect(closeStartCount).toBe(1);
        expect(closeCompleteCount).toBe(1);
        expect(tickCount).toBe(0);
        stepper.dispose();
      }
    });
  });

  describe("2. receipt-view.ts: 分类过滤、N 节小票 + N-1 齿孔虚线、状态菜单净空与 XSS 安全", () => {
    it("filterTicketsByRollTab 与 computeRollTabCounts 正确归类 pending/due/doing/done/all", () => {
      const tickets: TodoTicket[] = [
        makeTicket({ id: "t1", status: "pending" }),
        makeTicket({ id: "t2", status: "due" }),
        makeTicket({ id: "t3", status: "doing" }),
        makeTicket({ id: "t4", status: "done" }),
      ];

      expect(filterTicketsByRollTab(tickets, "pending").map((t) => t.id)).toEqual([
        "t1",
        "t2",
      ]);
      expect(filterTicketsByRollTab(tickets, "doing").map((t) => t.id)).toEqual(["t3"]);
      expect(filterTicketsByRollTab(tickets, "done").map((t) => t.id)).toEqual(["t4"]);
      expect(filterTicketsByRollTab(tickets, "all").map((t) => t.id)).toEqual([
        "t1",
        "t2",
        "t3",
        "t4",
      ]);

      expect(computeRollTabCounts(tickets)).toEqual({
        pending: 2,
        doing: 1,
        done: 1,
        all: 4,
      });

      expect(formatTicketCreatedAt(new Date(2026, 3, 9, 8, 7).getTime())).toBe(
        "04/09 08:07"
      );
      expect(
        formatDoneFoot(
          new Date(2026, 11, 10, 14, 15).getTime(),
          new Date(2026, 11, 10, 14, 30).getTime()
        )
      ).toBe("✓ 完成于 12-10 14:30 · 历时 15m");
      expect(formatDoneFoot(Date.now(), null)).toBe("✓ 已完成");
      expect(
        isSafeCreaseBackground(
          "linear-gradient(120deg, transparent 30%, rgba(0,0,0,0.1) 31%)"
        )
      ).toBe(true);
      expect(
        isSafeCreaseBackground(
          "conic-gradient(from 45deg at 50% 50%, rgba(0,0,0,0.08), transparent)"
        )
      ).toBe(true);
      expect(isSafeCreaseBackground("url(https://evil.example/x.png)")).toBe(false);
      expect(
        isSafeCreaseBackground("linear-gradient(red, blue); background: url(x)")
      ).toBe(false);
      expect(isSafeCreaseBackground("expression(alert(1))")).toBe(false);
      expect(getStatusMeta("due")).toEqual({ label: "已到期", badgeClass: "st-due" });
    });

    it("空列表渲染 .roll-empty 并清除 .menu-open", () => {
      const doc = createMockDocument();
      const container = new MockElement("div");
      container.classList.add("menu-open");

      renderContinuousRoll(container as unknown as HTMLElement, [], {}, doc);

      expect(container.classList.contains("menu-open")).toBe(false);
      expect(container.children).toHaveLength(1);
      expect(container.children[0]?.classList.contains("roll-empty")).toBe(true);
      expect(container.children[0]?.textContent).toBe("暂无小票记录");
    });

    it("N 张小票精确渲染 N 个 .roll-seg 与 N-1 个 .perf-join，任意节打开菜单均叠加 .menu-open", () => {
      const doc = createMockDocument();
      const container = new MockElement("div");
      const toggledIds: string[] = [];
      const selectedEvents: Array<{ id: string; status: TodoStatus }> = [];

      const tickets: TodoTicket[] = [
        makeTicket({ id: "t1", serial: "NO.001", status: "pending", markdownText: "第一张" }),
        makeTicket({
          id: "t2",
          serial: "NO.002",
          status: "done",
          markdownText: "第二张已完成",
          dueLabel: "15:30",
          creaseSeed: "linear-gradient(120deg, transparent 30%, rgba(0,0,0,0.1) 31%)",
        }),
        makeTicket({ id: "t3", serial: "NO.003", status: "doing", markdownText: "第三张进行中" }),
      ];

      renderContinuousRoll(
        container as unknown as HTMLElement,
        tickets,
        {
          openStatusMenuId: "t3",
          onToggleStatusMenu: (id) => toggledIds.push(id),
          onSelectStatus: (id, status) => selectedEvents.push({ id, status }),
        },
        doc
      );

      const segments = container.findByClass("roll-seg");
      const perfJoins = container.findByClass("perf-join");
      expect(segments).toHaveLength(3);
      expect(perfJoins).toHaveLength(2);

      for (const join of perfJoins) {
        expect(join.findByClass("perf-dashes")).toHaveLength(1);
        expect(join.findByClass("left")).toHaveLength(1);
        expect(join.findByClass("right")).toHaveLength(1);
      }

      // 末节 t3 打开菜单 -> container 必须叠加 .menu-open 预留 92px 净空
      expect(container.classList.contains("menu-open")).toBe(true);

      // 第二张 done 态包含红色已完成印章、折痕层与 .done-foot
      const seg2 = segments[1]!;
      expect(seg2.findByClass("done-stamp")[0]?.textContent).toBe("已完成");
      expect(seg2.findByClass("done-foot")).toHaveLength(1);
      expect(seg2.findByClass("crease-layer")[0]?.style.backgroundImage).toContain(
        "linear-gradient"
      );

      // 点击状态按钮与菜单项触发回调
      const seg3 = segments[2]!;
      seg3.findByClass("seg-status-btn")[0]?.click();
      expect(toggledIds).toEqual(["t3"]);

      const menuItems = seg3.findByClass("seg-menu-item");
      expect(menuItems).toHaveLength(3);
      menuItems[2]?.click(); // done
      expect(selectedEvents).toEqual([{ id: "t3", status: "done" }]);

      const quickBtns = seg3.findByClass("seg-quick-btn");
      expect(quickBtns).toHaveLength(2);
      expect(quickBtns[0]?.textContent).toBe("✎");
      expect(quickBtns[1]?.textContent).toBe("✕");

      // 任意有效节（含非末节 t1）打开菜单均叠加 .menu-open（E-03：预留 92px 菜单舒展空间）
      renderContinuousRoll(
        container as unknown as HTMLElement,
        tickets,
        { openStatusMenuId: "t1" },
        doc
      );
      expect(container.classList.contains("menu-open")).toBe(true);

      // 关闭菜单或传入不存在的 ticketId 时移除 .menu-open
      renderContinuousRoll(
        container as unknown as HTMLElement,
        tickets,
        { openStatusMenuId: null },
        doc
      );
      expect(container.classList.contains("menu-open")).toBe(false);

      renderContinuousRoll(
        container as unknown as HTMLElement,
        tickets,
        { openStatusMenuId: "non-existent" },
        doc
      );
      expect(container.classList.contains("menu-open")).toBe(false);
    });

    it("XSS 安全渲染：正文经 Escape-First Markdown 转义，元数据仍仅写入 textContent", () => {
      const doc = createMockDocument();
      const container = new MockElement("div");
      const xssPayload = `<img src=x onerror="alert(1)"><script>window.__xss=1</script>`;

      renderContinuousRoll(
        container as unknown as HTMLElement,
        [makeTicket({ id: "xss-1", markdownText: xssPayload })],
        {
          receiptFormat: {
            showCreatedAt: true,
            showStatus: true,
            showSerial: true,
            showBrand: true,
            brandText: "<b>BRAND</b>",
            showBarcode: false,
            paperTheme: "warm",
            tornEdge: true,
          },
        },
        doc
      );

      expect(container.findAll((el) => el.tagName === "IMG" || el.tagName === "SCRIPT")).toHaveLength(
        0
      );
      const bodyHtml = container.findByClass("roll-seg-body")[0]?.innerHTML ?? "";
      expect(bodyHtml).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
      expect(bodyHtml).toContain("&lt;script&gt;window.__xss=1&lt;/script&gt;");
      expect(bodyHtml).not.toContain("<img");
      expect(bodyHtml).not.toContain("<script");
      expect(container.findByClass("roll-seg-brand")[0]?.textContent).toBe("<b>BRAND</b>");
    });
  });

  describe("3. 主进程 IPC 与热键联动：ticket:update-status / mailbox:set-roll-tab / toggleMailboxPin", () => {
    let tmpDir: string;
    let nowMs: number;
    let store: ReceiptStore;
    let windowManager: WindowManager;
    let windows: Map<WindowId, MockWindowRecord>;
    let ipc: MockIpcBus;
    let controller: MainAppController;

    beforeEach(() => {
      vi.useFakeTimers();
      nowMs = 1_760_000_000_000;
      tmpDir = mkdtempSync(path.join(os.tmpdir(), "drt-mailbox-roll-"));
      windows = new Map<WindowId, MockWindowRecord>();

      store = new ReceiptStore({
        stateFile: path.join(tmpDir, "state.json"),
        now: () => nowMs,
      });

      windowManager = new WindowManager({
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
      windowManager.initAll();

      ipc = new MockIpcBus();
      controller = registerStoreAndStagingIpc({
        ipc,
        store,
        getWindowManager: () => windowManager,
      });
    });

    afterEach(async () => {
      controller.dispose();
      windowManager.dispose();
      vi.useRealTimers();
      await store.flush();
      rmSync(tmpDir, { recursive: true, force: true });
    });

    it("ticket:update-status 支持 pending -> doing -> done -> pending 状态流转与 activeCount 同步", async () => {
      const created = await ipc.invoke("ticket:create", {
        markdownText: "验证状态流转",
        dueAt: null,
        dueOffsetMs: null,
        dueLabel: "",
      });
      expect(created.ok).toBe(true);
      if (!created.ok) return;

      const id = created.ticket.id;
      expect(store.getSnapshot().activeCount).toBe(1);

      const toDoing = await ipc.invoke("ticket:update-status", {
        ticketId: id,
        status: "doing",
      });
      expect(toDoing.ok).toBe(true);
      expect(toDoing.ticket?.status).toBe("doing");
      expect(store.getSnapshot().activeCount).toBe(1);

      const toDone = await ipc.invoke("ticket:update-status", {
        ticketId: id,
        status: "done",
      });
      expect(toDone.ok).toBe(true);
      expect(toDone.ticket?.status).toBe("done");
      expect(toDone.ticket?.completedAt).not.toBeNull();
      expect(toDone.ticket?.creaseSeed).toBeTruthy();
      expect(store.getSnapshot().activeCount).toBe(0);

      const toPending = await ipc.invoke("ticket:update-status", {
        ticketId: id,
        status: "pending",
      });
      expect(toPending.ok).toBe(true);
      expect(toPending.ticket?.status).toBe("pending");
      expect(toPending.ticket?.completedAt).toBeNull();
      expect(store.getSnapshot().activeCount).toBe(1);
    });

    it("mailbox:set-roll-tab 同步切换 activeRollTab 并忽略非法值", () => {
      ipc.emit("mailbox:set-roll-tab", { tab: "doing" });
      expect(store.getSnapshot().ui.activeRollTab).toBe("doing");

      ipc.emit("mailbox:set-roll-tab", { tab: "done" });
      expect(store.getSnapshot().ui.activeRollTab).toBe("done");

      ipc.emit("mailbox:set-roll-tab", { tab: "invalid-tab" });
      expect(store.getSnapshot().ui.activeRollTab).toBe("done");
    });

    it("toggleMailboxPin 支持双击 Alt 召唤常驻与取消常驻后下发 hide-if-unpinned 并自动隐身", () => {
      const mailboxRec = windows.get("mailbox")!;
      expect(mailboxRec.visible).toBe(false);

      // 第一次双击 Alt：召唤常驻
      expect(controller.toggleMailboxPin()).toBe(true);
      expect(store.getSnapshot().ui.mailboxPinned).toBe(true);
      expect(store.getSnapshot().ui.mailboxVisible).toBe(true);
      expect(mailboxRec.visible).toBe(true);

      // 常驻期间绝不自动隐藏
      vi.advanceTimersByTime(5000);
      expect(mailboxRec.visible).toBe(true);

      // 第二次双击 Alt：取消常驻并下发 hide-if-unpinned，1200ms 后自动隐身
      expect(controller.toggleMailboxPin()).toBe(false);
      expect(store.getSnapshot().ui.mailboxPinned).toBe(false);
      expect(
        mailboxRec.sent.some(
          (m) =>
            m.channel === "mailbox:command" &&
            (m.payload as { type: string }).type === "hide-if-unpinned"
        )
      ).toBe(true);

      vi.advanceTimersByTime(MAILBOX_AUTO_HIDE_SWALLOW_MS);
      expect(mailboxRec.visible).toBe(false);
      expect(store.getSnapshot().ui.mailboxVisible).toBe(false);
    });

    it("回归(a)：3s 悬停期间展开长卷 (mailbox:set-roll-open true)，吸入后 1200ms 严禁误隐，卷回后再 1200ms 自动隐藏", async () => {
      expect(ALLOWED_SEND.has("mailbox:set-roll-open")).toBe(true);

      const created = await ipc.invoke("ticket:create", {
        markdownText: "悬停期间展开长卷",
        dueAt: null,
        dueOffsetMs: null,
        dueLabel: "",
      });
      expect(created.ok).toBe(true);
      if (!created.ok) return;

      const mailboxRec = windows.get("mailbox")!;
      controller.toggleMailboxPin(true);
      controller.toggleMailboxPin(false);
      expect(mailboxRec.visible).toBe(true);

      // 渲染层通知长卷展开
      ipc.emit("mailbox:set-roll-open", { open: true });
      expect(store.isRollOpen()).toBe(true);

      // 3s 悬停吸入完成
      ipc.emit("staging:dismiss", {
        ticketId: created.ticket.id,
        reason: "swallowed-3s",
      });

      // 推进 1200ms：因长卷仍展开，邮箱必须保持可见
      vi.advanceTimersByTime(MAILBOX_AUTO_HIDE_SWALLOW_MS);
      expect(mailboxRec.visible).toBe(true);
      expect(store.getSnapshot().ui.mailboxVisible).toBe(true);

      // 长卷卷回完成后，通知主进程并等待 1200ms 自动隐藏
      ipc.emit("mailbox:set-roll-open", { open: false });
      expect(store.isRollOpen()).toBe(false);

      vi.advanceTimersByTime(MAILBOX_AUTO_HIDE_SWALLOW_MS - 1);
      expect(mailboxRec.visible).toBe(true);

      vi.advanceTimersByTime(1);
      expect(mailboxRec.visible).toBe(false);
      expect(store.getSnapshot().ui.mailboxVisible).toBe(false);
    });

    it("回归(b)：常驻态展开长卷后取消常驻，1200ms 严禁误隐，长卷卷回后再 1200ms 自动隐藏", () => {
      const mailboxRec = windows.get("mailbox")!;

      expect(controller.toggleMailboxPin(true)).toBe(true);
      expect(mailboxRec.visible).toBe(true);

      ipc.emit("mailbox:set-roll-open", { open: true });
      expect(store.isRollOpen()).toBe(true);

      expect(controller.toggleMailboxPin(false)).toBe(false);
      vi.advanceTimersByTime(MAILBOX_AUTO_HIDE_SWALLOW_MS);
      expect(mailboxRec.visible).toBe(true);
      expect(store.getSnapshot().ui.mailboxVisible).toBe(true);

      ipc.emit("mailbox:set-roll-open", { open: false });
      expect(store.isRollOpen()).toBe(false);

      vi.advanceTimersByTime(MAILBOX_AUTO_HIDE_SWALLOW_MS);
      expect(mailboxRec.visible).toBe(false);
      expect(store.getSnapshot().ui.mailboxVisible).toBe(false);
    });

    it("P2-T04 回归：ticket:update-status 置为 done 且无挂起队列时，1100ms 自动隐藏未常驻邮箱", async () => {
      const created = await ipc.invoke("ticket:create", {
        markdownText: "到期仪式完成自动隐藏",
        dueAt: null,
        dueOffsetMs: null,
        dueLabel: "",
      });
      expect(created.ok).toBe(true);
      if (!created.ok) return;

      const mailboxRec = windows.get("mailbox")!;
      controller.toggleMailboxPin(true);
      controller.toggleMailboxPin(false);
      expect(mailboxRec.visible).toBe(true);

      // 先清掉 stagingQueue，模拟到期卡收起后提交 done
      ipc.emit("staging:dismiss", {
        ticketId: created.ticket.id,
        reason: "manual-collapse",
      });
      await ipc.invoke("ticket:update-status", {
        ticketId: created.ticket.id,
        status: "done",
      });

      vi.advanceTimersByTime(MAILBOX_AUTO_HIDE_DONE_MS - 1);
      expect(mailboxRec.visible).toBe(true);

      vi.advanceTimersByTime(1);
      expect(mailboxRec.visible).toBe(false);
      expect(store.getSnapshot().ui.mailboxVisible).toBe(false);
    });
  });

  describe("4. 工程红线静态守卫（零抽屉 / 零 flex:1 / 零硬编码主题色 / 零 innerHTML / 6px 防误触）", () => {
    const ROOT = path.resolve(__dirname, "..", "..");
    const mailboxCss = readFileSync(
      path.join(ROOT, "src/renderer/mailbox/mailbox.css"),
      "utf8"
    );
    const mailboxTs = readFileSync(
      path.join(ROOT, "src/renderer/mailbox/index.ts"),
      "utf8"
    );
    const receiptViewTs = readFileSync(
      path.join(ROOT, "src/renderer/common/receipt-view.ts"),
      "utf8"
    );

    it("mailbox.css 严禁抽屉、严禁 .mb-roll-scroll flex:1、严禁硬编码主题色 hex", () => {
      const cleanCss = mailboxCss.replace(/\/\*[\s\S]*?\*\//g, "");
      expect(cleanCss.toLowerCase()).not.toContain("drawer");

      const rollScrollMatch = cleanCss.match(/\.mb-roll-scroll\s*\{[^}]*\}/);
      expect(rollScrollMatch?.[0] ?? "").not.toMatch(/flex\s*:\s*1\b/);
      expect(rollScrollMatch?.[0] ?? "").toContain("flex: 0 0 auto;");

      const allowedPhysicalBlackHex = new Set(["#0a0c0e", "#000", "#000000"]);
      const propHexMatches = [...cleanCss.matchAll(/:\s*[^;{}]*?(#[0-9a-fA-F]{3,8})\b/g)];
      const forbidden = propHexMatches
        .map((m) => (m[1] ?? "").toLowerCase())
        .filter((hex) => hex.length > 0 && !allowedPhysicalBlackHex.has(hex));
      expect(forbidden).toEqual([]);
    });

    it("mailbox/index.ts 与 receipt-view.ts 所有 innerHTML 仅经 renderReceiptMarkdown 且零 insertAdjacentHTML", () => {
      for (const [name, src] of [
        ["mailbox/index.ts", mailboxTs],
        ["receipt-view.ts", receiptViewTs],
      ] as const) {
        const assignments = [...src.matchAll(/\.innerHTML\s*=\s*([^\n;]+)/g)];
        expect(assignments.length, `${name} should use renderReceiptMarkdown`).toBeGreaterThan(0);
        for (const match of assignments) {
          expect(
            match[1],
            `${name} innerHTML must exclusively come from renderReceiptMarkdown`
          ).toMatch(/^renderReceiptMarkdown\(/);
        }
        expect(src, `${name} must not use insertAdjacentHTML`).not.toMatch(
          /insertAdjacentHTML/
        );
      }
    });

    it("mailbox/index.ts 严禁在 pointerdown 中立即调用 setPointerCapture", () => {
      const pointerDownMatch = mailboxTs.match(
        /addEventListener\("pointerdown",[\s\S]*?\n\s*\}\);/
      );
      expect(pointerDownMatch).not.toBeNull();
      expect(pointerDownMatch?.[0] ?? "").not.toContain("setPointerCapture");

      const pointerMoveMatch = mailboxTs.match(
        /addEventListener\("pointermove",[\s\S]*?\n\s*\}\);/
      );
      expect(pointerMoveMatch).not.toBeNull();
      expect(pointerMoveMatch?.[0] ?? "").toContain("DRAG_THRESHOLD_PX");
      expect(pointerMoveMatch?.[0] ?? "").toContain("setPointerCapture");
    });
  });
});

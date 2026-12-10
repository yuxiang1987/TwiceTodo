import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAILBOX_AUTO_HIDE_SWALLOW_MS,
  MainAppController,
  registerStoreAndStagingIpc,
  type IpcRegistrar,
} from "../../src/main/index";
import { ReceiptStore } from "../../src/main/store";
import {
  WindowManager,
  type DisplayLike,
  type ManagedWindow,
  type ScreenLike,
  type WindowBounds,
} from "../../src/main/windows";
import { renderContinuousRoll } from "../../src/renderer/common/receipt-view";
import { ensureOpenStatusMenuVisible } from "../../src/renderer/mailbox/index";
import {
  ROLL_STEP_INTERVAL_MS,
  RollStepperController,
  type RollStepFrame,
} from "../../src/renderer/mailbox/roll-controller";
import {
  STAGING_DURATION_MS,
  StagingQueueController,
} from "../../src/renderer/mailbox/staging-controller";
import type { TodoTicket } from "../../src/shared/domain";
import type { IpcInvokeMap, WindowId } from "../../src/shared/ipc-types";

const ROOT = path.resolve(__dirname, "..", "..");

// ============================================================================
// 轻量 Mock DOM（零外部依赖，Node 环境可测 receipt-view / ensureOpenStatusMenuVisible）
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

  public addEventListener(): void {}
}

function createMockDocument(): Document {
  return {
    createElement(tag: string) {
      return new MockElement(tag);
    },
  } as unknown as Document;
}

function makeTicket(overrides: Partial<TodoTicket> = {}): TodoTicket {
  const now = new Date(2026, 3, 10, 10, 0).getTime();
  return {
    id: overrides.id ?? "t1",
    serial: overrides.serial ?? "NO.001",
    markdownText: overrides.markdownText ?? "压测小票",
    status: overrides.status ?? "pending",
    createdAt: overrides.createdAt ?? now,
    updatedAt: overrides.updatedAt ?? now,
    dueAt: overrides.dueAt ?? null,
    dueLabel: overrides.dueLabel ?? "",
    dueNotified: overrides.dueNotified ?? false,
    completedAt: overrides.completedAt ?? null,
    creaseSeed: overrides.creaseSeed ?? null,
  };
}

// ============================================================================
// Mock Window / IPC 基础设施（验证 MainAppController 多卡并发不提前隐身）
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

function createMockScreen(
  display: DisplayLike = createPrimaryDisplay()
): ScreenLike {
  return {
    getPrimaryDisplay: () => display,
    getAllDisplays: () => [display],
    getCursorScreenPoint: () => ({ x: 960, y: 520 }),
    getDisplayNearestPoint: () => display,
    on: () => {},
    removeListener: () => {},
  };
}

function createMockWindow(
  id: WindowId,
  initialBounds: WindowBounds
): MockWindowRecord {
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
  private readonly onMap = new Map<
    string,
    Set<(ev: unknown, payload: unknown) => void>
  >();
  private readonly handleMap = new Map<
    string,
    (ev: unknown, payload: unknown) => unknown | Promise<unknown>
  >();

  public on(
    channel: string,
    listener: (ev: unknown, payload: unknown) => void
  ): void {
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
// P4-T02 专项压测：E-02 ~ E-05
// ============================================================================
describe("P4-T02: 边界防裁切、多卡并发防误隐与高频连击防竞态压测（E-02 ~ E-05）", () => {
  describe("E-02: 超长 Markdown 视口上限与零残纸边 / 滚动区禁 flex:1", () => {
    const islandCss = readFileSync(
      path.join(ROOT, "src/renderer/island/island.css"),
      "utf8"
    ).replace(/\/\*[\s\S]*?\*\//g, "");

    const mailboxCss = readFileSync(
      path.join(ROOT, "src/renderer/mailbox/mailbox.css"),
      "utf8"
    ).replace(/\/\*[\s\S]*?\*\//g, "");

    it("island.css .ticket-feeder-viewport.open 包含 max-height: 65vh 与 overflow-y: auto，关闭态保持零残纸边", () => {
      const closedBlock = islandCss.match(
        /#feederViewport,\s*\.ticket-feeder-viewport\s*\{[^}]*\}/
      )?.[0];
      expect(closedBlock).toBeTruthy();
      expect(closedBlock).toMatch(/max-height\s*:\s*0\s*;/);
      expect(closedBlock).toMatch(/padding\s*:\s*0\s+20px\s+0\s*;/);
      expect(closedBlock).toMatch(/overflow\s*:\s*hidden\s*;/);
      expect(closedBlock).toMatch(/opacity\s*:\s*0\s*;/);

      const openBlock = islandCss.match(
        /#feederViewport\.open,\s*\.ticket-feeder-viewport\.open\s*\{[^}]*\}/
      )?.[0];
      expect(openBlock).toBeTruthy();
      expect(openBlock).toMatch(/max-height\s*:\s*65vh\s*;/);
      expect(openBlock).toMatch(/overflow-y\s*:\s*auto\s*;/);
    });

    it("mailbox.css .mb-roll-scroll 严禁 flex: 1 且显式声明 flex: 0 0 auto", () => {
      const scrollBlock = mailboxCss.match(/\.mb-roll-scroll\s*\{[^}]*\}/)?.[0];
      expect(scrollBlock).toBeTruthy();
      expect(scrollBlock).not.toMatch(/flex\s*:\s*1\b/);
      expect(scrollBlock).toMatch(/flex\s*:\s*0\s+0\s+auto\s*;/);
    });
  });

  describe("E-03: 任意节/末节状态菜单 92px 净空防裁切与步进 overflow 切换", () => {
    const mailboxCss = readFileSync(
      path.join(ROOT, "src/renderer/mailbox/mailbox.css"),
      "utf8"
    ).replace(/\/\*[\s\S]*?\*\//g, "");

    const mailboxTs = readFileSync(
      path.join(ROOT, "src/renderer/mailbox/index.ts"),
      "utf8"
    );

    it("任意有效节（首节/中节/末节）展开状态菜单均追加 .menu-open，关闭或无效 ID 时移除", () => {
      const doc = createMockDocument();
      const container = new MockElement("div");
      const tickets: TodoTicket[] = [
        makeTicket({ id: "t1", serial: "NO.001" }),
        makeTicket({ id: "t2", serial: "NO.002" }),
        makeTicket({ id: "t3", serial: "NO.003" }),
      ];

      for (const id of ["t1", "t2", "t3"]) {
        renderContinuousRoll(
          container as unknown as HTMLElement,
          tickets,
          { openStatusMenuId: id },
          doc
        );
        expect(
          container.classList.contains("menu-open"),
          `opening menu on ${id} should add .menu-open`
        ).toBe(true);
      }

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
        { openStatusMenuId: "missing-id" },
        doc
      );
      expect(container.classList.contains("menu-open")).toBe(false);

      const menuOpenRule = mailboxCss.match(
        /\.continuous-paper\.menu-open\s*\{[^}]*\}/
      )?.[0];
      expect(menuOpenRule).toBeTruthy();
      expect(menuOpenRule).toMatch(/padding-bottom\s*:\s*92px\s*;/);
    });

    it("ensureOpenStatusMenuVisible 在菜单底边或顶边超出滚动视口时自动校正 scrollTop", () => {
      // 场景 1：菜单底边超出 rollScroll 底边 -> 增加 scrollTop
      const rollScrollBottom = {
        scrollTop: 40,
        getBoundingClientRect: () => ({
          top: 100,
          bottom: 400,
          height: 300,
        }),
      } as unknown as HTMLElement;

      const paperBottom = {
        querySelector: (selector: string) =>
          selector === ".seg-status-menu.open"
            ? {
                getBoundingClientRect: () => ({
                  top: 350,
                  bottom: 446.2,
                  height: 96.2,
                }),
              }
            : null,
      } as unknown as HTMLElement;

      expect(ensureOpenStatusMenuVisible(rollScrollBottom, paperBottom)).toBe(
        true
      );
      // 40 + ceil(446.2 - 400 + 8) = 40 + 55 = 95
      expect(rollScrollBottom.scrollTop).toBe(95);

      // 场景 2：菜单顶边超出 rollScroll 顶边 -> 减小 scrollTop（不低于 0）
      const rollScrollTop = {
        scrollTop: 120,
        getBoundingClientRect: () => ({
          top: 100,
          bottom: 400,
          height: 300,
        }),
      } as unknown as HTMLElement;

      const paperTop = {
        querySelector: (selector: string) =>
          selector === ".seg-status-menu.open"
            ? {
                getBoundingClientRect: () => ({
                  top: 72.5,
                  bottom: 162.5,
                  height: 90,
                }),
              }
            : null,
      } as unknown as HTMLElement;

      expect(ensureOpenStatusMenuVisible(rollScrollTop, paperTop)).toBe(true);
      // 120 - ceil(100 - 72.5 + 8) = 120 - 36 = 84
      expect(rollScrollTop.scrollTop).toBe(84);

      // 场景 3：菜单完整位于视口内 -> 不滚动且返回 false
      const rollScrollOk = {
        scrollTop: 30,
        getBoundingClientRect: () => ({
          top: 100,
          bottom: 400,
          height: 300,
        }),
      } as unknown as HTMLElement;

      const paperOk = {
        querySelector: () => ({
          getBoundingClientRect: () => ({
            top: 150,
            bottom: 240,
            height: 90,
          }),
        }),
      } as unknown as HTMLElement;

      expect(ensureOpenStatusMenuVisible(rollScrollOk, paperOk)).toBe(false);
      expect(rollScrollOk.scrollTop).toBe(30);

      // 场景 4：无打开菜单或参数为空 -> 返回 false
      expect(ensureOpenStatusMenuVisible(null, paperOk)).toBe(false);
      expect(
        ensureOpenStatusMenuVisible(rollScrollOk, {
          querySelector: () => null,
        } as unknown as HTMLElement)
      ).toBe(false);
    });

    it("mailbox/index.ts 步进中锁定 overflow=hidden，展开完成后切换 overflow=visible", () => {
      expect(mailboxTs).toContain('rollStage.style.overflow = "hidden"');
      expect(mailboxTs).toContain('rollStage.style.overflow = "visible"');
      expect(mailboxTs).toContain("ensureOpenStatusMenuVisible(");
    });
  });

  describe("E-04: 多卡并发悬停确认队列独立倒计时与防提前隐身", () => {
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
      tmpDir = mkdtempSync(path.join(os.tmpdir(), "drt-p4-e04-"));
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

    it("5 张小票并发进入 StagingQueueController：独立倒计时、单卡暂停、撤回隔离与恢复续算", () => {
      const queue = new StagingQueueController();
      const ids = ["t1", "t2", "t3", "t4", "t5"];

      for (const id of ids) {
        const card = queue.ensureCard(id);
        expect(card.remainingMs).toBe(STAGING_DURATION_MS);
        expect(card.paused).toBe(false);
        expect(card.swallowing).toBe(false);
      }
      expect(queue.getAllCards()).toHaveLength(5);

      // 暂停第 2 张，推进 1500ms
      expect(queue.setPaused("t2", true)).toBe(true);
      const expired1 = queue.tick(1500);
      expect(expired1).toEqual([]);

      expect(queue.getCard("t1")?.remainingMs).toBe(1500);
      expect(queue.getCard("t2")?.remainingMs).toBe(3000);
      expect(queue.getCard("t2")?.paused).toBe(true);
      expect(queue.getCard("t3")?.remainingMs).toBe(1500);
      expect(queue.getCard("t4")?.remainingMs).toBe(1500);
      expect(queue.getCard("t5")?.remainingMs).toBe(1500);

      // 撤回/移除第 3 张，不影响其余 4 张
      expect(queue.remove("t3")).toBe(true);
      expect(queue.getCard("t3")).toBeUndefined();
      expect(queue.getAllCards()).toHaveLength(4);
      expect(queue.getCard("t1")?.remainingMs).toBe(1500);
      expect(queue.getCard("t2")?.remainingMs).toBe(3000);
      expect(queue.getCard("t4")?.remainingMs).toBe(1500);
      expect(queue.getCard("t5")?.remainingMs).toBe(1500);

      // 再推进 1500ms：t1/t4/t5 归零吸入互不覆盖，t2 保持暂停不动
      const expired2 = queue.tick(1500);
      expect(expired2).toEqual(["t1", "t4", "t5"]);
      expect(queue.getCard("t1")?.swallowing).toBe(true);
      expect(queue.getCard("t4")?.swallowing).toBe(true);
      expect(queue.getCard("t5")?.swallowing).toBe(true);
      expect(queue.getCard("t2")?.remainingMs).toBe(3000);
      expect(queue.getCard("t2")?.swallowing).toBe(false);
      expect(queue.hasActiveTicking()).toBe(false);

      // 吸入完成移除 t1/t4/t5 后恢复 t2，从 3000ms 无缝续算至归零
      queue.remove("t1");
      queue.remove("t4");
      queue.remove("t5");
      expect(queue.setPaused("t2", false)).toBe(true);
      expect(queue.hasActiveTicking()).toBe(true);

      expect(queue.tick(1200)).toEqual([]);
      expect(queue.getCard("t2")?.remainingMs).toBe(1800);

      expect(queue.tick(1800)).toEqual(["t2"]);
      expect(queue.getCard("t2")?.remainingMs).toBe(0);
      expect(queue.getCard("t2")?.swallowing).toBe(true);
      expect(queue.hasActiveTicking()).toBe(false);
    });

    it("结合 MainAppController：5 张小票并发投递，在全部卡片 dismiss 前邮箱严禁提前隐身", async () => {
      const createdIds: string[] = [];
      for (let i = 1; i <= 5; i += 1) {
        const res = await ipc.invoke("ticket:create", {
          markdownText: `并发小票 #${i}`,
          dueAt: null,
          dueOffsetMs: null,
          dueLabel: "",
        });
        expect(res.ok).toBe(true);
        if (res.ok) {
          createdIds.push(res.ticket.id);
        }
      }

      const mailboxRec = windows.get("mailbox")!;
      expect(mailboxRec.visible).toBe(true);
      expect(store.getSnapshot().ui.stagingQueue).toHaveLength(5);

      // 依次 dismiss 前 4 张（模拟第 2 张仍悬停暂停）
      for (const idx of [0, 2, 3, 4]) {
        ipc.emit("staging:dismiss", {
          ticketId: createdIds[idx],
          reason: "swallowed-3s",
        });
        vi.advanceTimersByTime(MAILBOX_AUTO_HIDE_SWALLOW_MS * 2);
        expect(
          mailboxRec.visible,
          `mailbox must stay visible while card #2 is still staged (after dismissing index ${idx})`
        ).toBe(true);
        expect(store.getSnapshot().ui.mailboxVisible).toBe(true);
      }

      // 最后一张 dismiss 后，等待 1200ms 才允许自动隐身
      ipc.emit("staging:dismiss", {
        ticketId: createdIds[1],
        reason: "swallowed-3s",
      });
      vi.advanceTimersByTime(MAILBOX_AUTO_HIDE_SWALLOW_MS - 1);
      expect(mailboxRec.visible).toBe(true);

      vi.advanceTimersByTime(1);
      expect(mailboxRec.visible).toBe(false);
      expect(store.getSnapshot().ui.mailboxVisible).toBe(false);
    });
  });

  describe("E-05: RollStepperController 20 次高频交替连击防竞态与零僵尸定时器压测", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("20 次高频交替打断（吐纸中途反卷/10ms重开/连切4次Tab/spitUp切换/resetToClosed）严守 animGen 递增、精准收敛且零僵尸回调", () => {
      const receivedFrames: RollStepFrame[] = [];
      const openCompleteGens: number[] = [];
      const closeCompleteGens: number[] = [];

      const stepper = new RollStepperController({
        callbacks: {
          onStep: (frame) => {
            receivedFrames.push(frame);
          },
          onOpenComplete: (gen) => {
            openCompleteGens.push(gen);
          },
          onCloseComplete: (gen) => {
            closeCompleteGens.push(gen);
          },
        },
      });

      let lastGen = stepper.getAnimGen();
      const assertGenIncreased = (nextGen: number) => {
        expect(nextGen).toBeGreaterThan(lastGen);
        expect(stepper.getAnimGen()).toBe(nextGen);
        lastGen = nextGen;
      };

      // 阶段 1：12 次高频交替吐纸/中途反卷/10ms 后重开（穿插 spitUp 切换）
      for (let i = 0; i < 6; i += 1) {
        const spitUp = i % 2 === 1;
        const gOpen = stepper.open(180 + i * 20, { spitUp });
        assertGenIncreased(gOpen);
        expect(stepper.hasActiveTimer()).toBe(true);

        // 走 1 步后中途反卷
        vi.advanceTimersByTime(ROLL_STEP_INTERVAL_MS);
        const gClose = stepper.close(undefined, { spitUp });
        assertGenIncreased(gClose);
        expect(stepper.getPhase()).toBe("closing");

        // 10ms 后立刻打断并重开（模拟连击）
        vi.advanceTimersByTime(10);
      }

      // 阶段 2：连续切换 4 次 Tab 重开不同高度
      const tabHeights = [140, 260, 96, 310];
      for (let i = 0; i < tabHeights.length; i += 1) {
        const h = tabHeights[i]!;
        const gTab = stepper.open(h, { spitUp: i === 2 });
        assertGenIncreased(gTab);
        vi.advanceTimersByTime(15);
      }

      // 阶段 3：再来 4 次极速 open/close/open/open，最终目标 240px (spitUp = false)
      assertGenIncreased(stepper.close(undefined, { spitUp: true }));
      vi.advanceTimersByTime(8);
      assertGenIncreased(stepper.open(200, { spitUp: true }));
      vi.advanceTimersByTime(22);
      assertGenIncreased(stepper.close(undefined, { spitUp: false }));
      vi.advanceTimersByTime(5);
      const finalOpenGen = stepper.open(240, { spitUp: false });
      assertGenIncreased(finalOpenGen);

      // 推进足够时间让最终一次展开完整收敛
      const frameCountBeforeFinal = receivedFrames.length;
      vi.advanceTimersByTime(ROLL_STEP_INTERVAL_MS * 20);

      expect(stepper.getPhase()).toBe("open");
      expect(stepper.getCurrentHeightPx()).toBe(240);
      expect(stepper.getTargetHeightPx()).toBe(240);
      expect(stepper.hasActiveTimer()).toBe(false);
      expect(openCompleteGens).toEqual([finalOpenGen]);
      expect(closeCompleteGens).toEqual([]);

      const finalFrames = receivedFrames.slice(frameCountBeforeFinal);
      expect(finalFrames.length).toBeGreaterThan(0);
      for (const frame of finalFrames) {
        expect(frame.animGen).toBe(finalOpenGen);
      }
      const lastFrame = finalFrames[finalFrames.length - 1]!;
      expect(lastFrame.currentHeightPx).toBe(240);
      expect(lastFrame.targetHeightPx).toBe(240);
      expect(lastFrame.translateYPx).toBe(0);

      // 完成后再推进 5000ms，严禁出现任何僵尸回调
      const framesAfterOpen = receivedFrames.length;
      vi.advanceTimersByTime(5000);
      expect(receivedFrames.length).toBe(framesAfterOpen);
      expect(openCompleteGens).toEqual([finalOpenGen]);

      // 阶段 4：再次展开中途调用 resetToClosed() 强制隐藏
      const genBeforeReset = stepper.open(300, { spitUp: true });
      assertGenIncreased(genBeforeReset);
      vi.advanceTimersByTime(ROLL_STEP_INTERVAL_MS);
      expect(stepper.hasActiveTimer()).toBe(true);

      const resetGen = stepper.resetToClosed();
      assertGenIncreased(resetGen);
      expect(stepper.getPhase()).toBe("closed");
      expect(stepper.getCurrentHeightPx()).toBe(0);
      expect(stepper.getTargetHeightPx()).toBe(0);
      expect(stepper.hasActiveTimer()).toBe(false);

      // 推进 5000ms：零僵尸帧与零完成回调
      const framesAfterReset = receivedFrames.length;
      vi.advanceTimersByTime(5000);
      expect(receivedFrames.length).toBe(framesAfterReset);
      expect(openCompleteGens).toEqual([finalOpenGen]);
      expect(closeCompleteGens).toEqual([]);

      // 阶段 5：dispose() 后再调用 open/close 无效且零定时器
      stepper.dispose();
      stepper.open(150);
      expect(stepper.hasActiveTimer()).toBe(false);
      vi.advanceTimersByTime(5000);
      expect(receivedFrames.length).toBe(framesAfterReset);
    });
  });
});

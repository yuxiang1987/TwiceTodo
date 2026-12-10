// tests/unit/demo-seed.spec.ts
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAILBOX_AUTO_HIDE_DONE_MS,
  MAILBOX_AUTO_HIDE_SWALLOW_MS,
  MainAppController,
  registerStoreAndStagingIpc,
  registerWindowAndSessionIpc,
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
import { renderReceiptMarkdown } from "../../src/renderer/common/markdown";
import {
  computeRollTabCounts,
  filterTicketsByRollTab,
  isSafeCreaseBackground,
} from "../../src/renderer/common/receipt-view";
import {
  MAX_BRAND_TEXT_LENGTH,
  PAPER_THEME_IDS,
  SOUND_PACK_IDS,
  THEME_IDS,
  type PersistedStoreSchemaV1,
} from "../../src/shared/domain";
import type { IpcInvokeMap, WindowId } from "../../src/shared/ipc-types";

interface SeedDemoModule {
  buildDemoSeedState: (nowMs?: number) => PersistedStoreSchemaV1;
  buildDeterministicCreaseSeed: (seedNumber: number) => string;
  resolveDefaultStatePath: (
    platform?: NodeJS.Platform,
    env?: NodeJS.ProcessEnv,
    homeDir?: string
  ) => string;
}

const REPO_ROOT = path.resolve(__dirname, "..", "..");
const SEED_SCRIPT_PATH = path.join(REPO_ROOT, "scripts", "seed-demo.mjs");
const RUNBOOK_PATH = path.join(REPO_ROOT, "docs", "DEMO_RUNBOOK.md");

async function loadSeedModule(): Promise<SeedDemoModule> {
  return (await import(pathToFileURL(SEED_SCRIPT_PATH).href)) as SeedDemoModule;
}

interface MockWindowRecord {
  id: WindowId;
  win: ManagedWindow;
  bounds: WindowBounds;
  visible: boolean;
  focused: boolean;
  destroyed: boolean;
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
    focused: false,
    destroyed: false,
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
      rec.focused = true;
    },
    showInactive() {
      rec.visible = true;
    },
    hide() {
      rec.visible = false;
      rec.focused = false;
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

  public emit(channel: string, payload?: unknown): void {
    const listeners = this.onMap.get(channel);
    if (!listeners) {
      return;
    }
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

describe("P3-T01: 演示种子数据集与五大用户旅程（A~E）自动化冒烟验证", () => {
  let tmpDir: string;
  let nowMs: number;
  let seedMod: SeedDemoModule;

  beforeEach(async () => {
    vi.useFakeTimers();
    nowMs = 1_765_000_000_000;
    tmpDir = mkdtempSync(path.join(os.tmpdir(), "drt-demo-seed-"));
    seedMod = await loadSeedModule();
  });

  afterEach(() => {
    vi.useRealTimers();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("buildDemoSeedState() 写入临时 state.json 后可被 ReceiptStore 100% 无损加载并覆盖全量 Markdown 与折痕校验", () => {
    const seed = seedMod.buildDemoSeedState(nowMs);
    const stateFile = path.join(tmpDir, "state.json");
    writeFileSync(stateFile, `${JSON.stringify(seed, null, 2)}\n`, "utf8");

    const store = new ReceiptStore({
      stateFile,
      now: () => nowMs,
    });
    const snapshot = store.getSnapshot();

    expect(store.getCorruptBackupPath()).toBeNull();
    expect(seed.schemaVersion).toBe(1);
    expect(seed.serialCounter).toBe(6);
    expect(snapshot.tickets).toHaveLength(6);
    expect(snapshot.tickets).toEqual(seed.tickets);
    expect(snapshot.nextSerialPreview).toBe("NO.007");
    expect(snapshot.draft).toEqual(seed.draft);
    expect(snapshot.settings).toEqual(seed.settings);

    // 设置字段与约束核验
    expect(snapshot.settings.theme).toBe("mint");
    expect(snapshot.settings.volume).toBe(0.65);
    expect(snapshot.settings.muted).toBe(false);
    expect(snapshot.settings.soundPack).toBe("typewriter");
    expect(snapshot.settings.mailboxHotkey).toBe("Alt");
    expect(snapshot.settings.openAtLogin).toBe(false);
    expect(snapshot.settings.receiptFormat.brandText).toBe("✦ IDEA & TODO LAB ✦");
    expect(snapshot.settings.receiptFormat.brandText.length).toBeLessThanOrEqual(
      MAX_BRAND_TEXT_LENGTH
    );
    expect(snapshot.settings.mailboxDock).toEqual({
      displayId: null,
      normX: 0.94,
      normY: 0.08,
    });

    // 状态覆盖与已完成小票折痕 / completedAt 校验
    const statuses = new Set(snapshot.tickets.map((t) => t.status));
    expect(statuses.has("pending")).toBe(true);
    expect(statuses.has("doing")).toBe(true);
    expect(statuses.has("done")).toBe(true);

    const upcomingPending = snapshot.tickets.filter(
      (t) => t.status === "pending" && t.dueAt !== null && t.dueAt > nowMs && !t.dueNotified
    );
    expect(upcomingPending.length).toBeGreaterThanOrEqual(1);

    const doneTickets = snapshot.tickets.filter((t) => t.status === "done");
    expect(doneTickets.length).toBeGreaterThanOrEqual(1);
    for (const doneTicket of doneTickets) {
      expect(doneTicket.completedAt).not.toBeNull();
      expect(doneTicket.completedAt as number).toBeGreaterThan(doneTicket.createdAt);
      expect(doneTicket.creaseSeed).not.toBeNull();
      expect(isSafeCreaseBackground(doneTicket.creaseSeed as string)).toBe(true);
    }

    // 全部 6 张小票经 renderReceiptMarkdown 渲染无报错且无未转义脚本，同时覆盖全量语法
    const allHtml = snapshot.tickets
      .map((t) => renderReceiptMarkdown(t.markdownText, { interactiveTicketId: t.id }))
      .join("\n");

    expect(allHtml).not.toMatch(/<script/i);
    expect(allHtml).not.toMatch(/onerror=/i);
    expect(allHtml).not.toMatch(/javascript:/i);
    expect(allHtml).toContain("md-h1");
    expect(allHtml).toContain("md-h2");
    expect(allHtml).toContain("md-h3");
    expect(allHtml).toContain("md-bold");
    expect(allHtml).toContain("md-em");
    expect(allHtml).toContain("md-del");
    expect(allHtml).toContain("md-inline-code");
    expect(allHtml).toContain("md-code");
    expect(allHtml).toContain("md-quote");
    expect(allHtml).toContain("md-hr");
    expect(allHtml).toContain("md-task");
    expect(allHtml).toContain("md-task checked");
  });

  it("在 MainAppController + ReceiptStore 上完整串联五大核心用户旅程（A~E）端到端状态流", async () => {
    const seed = seedMod.buildDemoSeedState(nowMs);
    const stateFile = path.join(tmpDir, "state.json");
    writeFileSync(stateFile, `${JSON.stringify(seed, null, 2)}\n`, "utf8");

    const windows = new Map<WindowId, MockWindowRecord>();
    const store = new ReceiptStore({
      stateFile,
      now: () => nowMs,
      draftDebounceMs: 120,
    });
    const windowManager = new WindowManager({
      preloadPath: "/mock/preload.cjs",
      rendererRoot: "/mock/renderer",
      screen: createMockScreen(),
      initialMailboxDock: store.getSnapshot().settings.mailboxDock,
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

    const ipc = new MockIpcBus();
    registerWindowAndSessionIpc(
      ipc,
      () => windowManager,
      () => store
    );
    const controller: MainAppController = registerStoreAndStagingIpc({
      ipc,
      store,
      getWindowManager: () => windowManager,
      now: () => nowMs,
    });

    try {
      // ================= 旅程 A：双舱唤起、草稿保存与 Esc 退场无损恢复、建票 =================
      expect(controller.toggleInputSession()).toBe(true);
      expect(store.getSnapshot().ui.sessionOpen).toBe(true);

      const draftText = "# 今日上线检查\n- [ ] 核验 **透传窗口** 与 `双击 Ctrl`";
      await ipc.invoke("draft:save", {
        markdownText: draftText,
        dueOffsetMs: 30 * 60_000,
        dueAt: nowMs + 30 * 60_000,
        dueLabel: "30分钟后",
      });

      ipc.emit("session:close", {
        preserveDraft: true,
        finalDraft: {
          markdownText: draftText,
          dueOffsetMs: 30 * 60_000,
          dueAt: nowMs + 30 * 60_000,
          dueLabel: "30分钟后",
        },
      });
      expect(store.getSnapshot().ui.sessionOpen).toBe(false);
      expect(store.getSnapshot().draft.markdownText).toBe(draftText);
      expect(store.getSnapshot().draft.dueLabel).toBe("30分钟后");

      // 二次唤起并投递建票 NO.007
      expect(controller.toggleInputSession()).toBe(true);
      const createRes1 = await ipc.invoke("ticket:create", {
        markdownText: draftText,
        dueOffsetMs: 30 * 60_000,
        dueAt: nowMs + 30 * 60_000,
        dueLabel: "30分钟后",
        reuseSerial: null,
      });
      expect(createRes1.ok).toBe(true);
      if (!createRes1.ok) {
        throw new Error("Expected ticket:create to succeed");
      }
      expect(createRes1.ticket.serial).toBe("NO.007");
      ipc.emit("session:close", { preserveDraft: false });
      expect(store.getSnapshot().ui.sessionOpen).toBe(false);
      expect(store.getSnapshot().ui.mailboxVisible).toBe(true);
      expect(store.getSnapshot().ui.stagingQueue).toHaveLength(1);

      // ================= 旅程 B：3s 悬停暂停、撤回恢复原草稿及流水号、再投递自动隐身 =================
      nowMs += 800;
      ipc.emit("staging:set-paused", { ticketId: createRes1.ticket.id, paused: true });
      const pausedEntry = store.getSnapshot().ui.stagingQueue[0];
      expect(pausedEntry?.paused).toBe(true);
      expect(pausedEntry?.remainingMs).toBe(2200);

      const undoRes = await ipc.invoke("ticket:undo-staging", {
        ticketId: createRes1.ticket.id,
      });
      expect(undoRes.ok).toBe(true);
      if (!undoRes.ok || !undoRes.restoredDraft) {
        throw new Error("Expected ticket:undo-staging to succeed");
      }
      expect(undoRes.restoredDraft.markdownText).toBe(draftText);
      expect(undoRes.restoredDraft.reuseSerial).toBe("NO.007");
      expect(store.getSnapshot().nextSerialPreview).toBe("NO.007");
      expect(store.getSnapshot().tickets).toHaveLength(6);

      // 重新投递复用 NO.007，随后模拟 3s 吸入与 1.2s 自动隐身
      const createRes2 = await ipc.invoke("ticket:create", {
        markdownText: `${draftText}\n- [ ] 二次投递确认`,
        dueOffsetMs: 30 * 60_000,
        dueAt: nowMs + 30 * 60_000,
        dueLabel: "30分钟后",
        reuseSerial: "NO.007",
      });
      expect(createRes2.ok).toBe(true);
      if (!createRes2.ok) {
        throw new Error("Expected second ticket:create to succeed");
      }
      expect(createRes2.ticket.serial).toBe("NO.007");
      ipc.emit("session:close", { preserveDraft: false });
      expect(store.getSnapshot().ui.sessionOpen).toBe(false);
      expect(store.getSnapshot().tickets).toHaveLength(7);

      ipc.emit("staging:dismiss", {
        ticketId: createRes2.ticket.id,
        reason: "swallowed-3s",
      });
      expect(store.getSnapshot().ui.stagingQueue).toHaveLength(0);
      vi.advanceTimersByTime(MAILBOX_AUTO_HIDE_SWALLOW_MS);
      expect(store.getSnapshot().ui.mailboxVisible).toBe(false);

      // ================= 旅程 C：双击 Alt 召唤常驻、长卷分类过滤、子任务勾选与状态流转 =================
      expect(controller.toggleMailboxPin(true)).toBe(true);
      expect(store.getSnapshot().ui.mailboxPinned).toBe(true);
      expect(store.getSnapshot().ui.mailboxVisible).toBe(true);

      const countsBefore = computeRollTabCounts(store.getSnapshot().tickets);
      expect(countsBefore).toEqual({ pending: 3, doing: 2, done: 2, all: 7 });

      ipc.emit("mailbox:set-roll-tab", { tab: "doing" });
      expect(store.getSnapshot().ui.activeRollTab).toBe("doing");
      expect(filterTicketsByRollTab(store.getSnapshot().tickets, "doing")).toHaveLength(2);

      // 在 NO.006 上勾选第 2 行（索引 2："- [ ] 演练 `双击 Ctrl` 同进同退与中文 IME 吐纸"）
      const ticket6 = store.getSnapshot().tickets.find((t) => t.serial === "NO.006");
      expect(ticket6).toBeDefined();
      const toggleRes = await ipc.invoke("ticket:toggle-task-line", {
        ticketId: ticket6!.id,
        lineIndex: 2,
      });
      expect(toggleRes.ok).toBe(true);
      expect(toggleRes.ticket?.markdownText.split("\n")[2]).toContain("- [x]");

      // 状态流转 pending -> doing -> done
      nowMs += 60_000;
      const doingRes = await ipc.invoke("ticket:update-status", {
        ticketId: ticket6!.id,
        status: "doing",
      });
      expect(doingRes.ok).toBe(true);
      expect(doingRes.ticket?.status).toBe("doing");

      nowMs += 60_000;
      const doneRes = await ipc.invoke("ticket:update-status", {
        ticketId: ticket6!.id,
        status: "done",
      });
      expect(doneRes.ok).toBe(true);
      expect(doneRes.ticket?.completedAt).toBe(nowMs);
      expect(doneRes.ticket?.creaseSeed).not.toBeNull();
      expect(isSafeCreaseBackground(doneRes.ticket!.creaseSeed!)).toBe(true);

      // 取消常驻准备演示旅程 D 自动现身与隐身
      controller.toggleMailboxPin(false);
      vi.advanceTimersByTime(MAILBOX_AUTO_HIDE_SWALLOW_MS);
      expect(store.getSnapshot().ui.mailboxVisible).toBe(false);

      // ================= 旅程 D：demo:trigger-due 2 秒到期唤醒与完成盖章固化 =================
      const dueRes = await ipc.invoke("demo:trigger-due", { delayMs: 2000 });
      expect(dueRes.ok).toBe(true);

      nowMs += 2000;
      vi.advanceTimersByTime(2000);

      const dueSnap = store.getSnapshot();
      const dueEntry = dueSnap.ui.stagingQueue.find((e) => e.mode === "due-reminder");
      expect(dueEntry).toBeDefined();
      expect(dueSnap.ui.mailboxVisible).toBe(true);

      const dueTicket = dueSnap.tickets.find((t) => t.id === dueEntry!.ticketId);
      expect(dueTicket?.status).toBe("due");
      expect(dueTicket?.dueNotified).toBe(true);

      const mailboxRec = windows.get("mailbox");
      expect(
        mailboxRec?.sent.some(
          (m) =>
            m.channel === "mailbox:command" &&
            (m.payload as { type?: string }).type === "show-due-reminder"
        )
      ).toBe(true);

      // 完成到期提醒票：固化 completedAt 与安全 creaseSeed，dismiss 后 1.1s 自动隐身
      nowMs += 5000;
      const customCrease = seedMod.buildDeterministicCreaseSeed(20269999);
      const finishDueRes = await ipc.invoke("ticket:update-status", {
        ticketId: dueTicket!.id,
        status: "done",
        creaseSeed: customCrease,
      });
      expect(finishDueRes.ok).toBe(true);
      expect(finishDueRes.ticket?.completedAt).toBe(nowMs);
      expect(finishDueRes.ticket?.creaseSeed).toBe(customCrease);
      expect(isSafeCreaseBackground(finishDueRes.ticket!.creaseSeed!)).toBe(true);

      ipc.emit("staging:dismiss", {
        ticketId: dueTicket!.id,
        reason: "manual-collapse",
      });
      vi.advanceTimersByTime(Math.max(MAILBOX_AUTO_HIDE_DONE_MS, MAILBOX_AUTO_HIDE_SWALLOW_MS));
      expect(store.getSnapshot().ui.mailboxVisible).toBe(false);

      // ================= 旅程 E：openSettings() 互斥收起保草稿 + 4 主题/4 音色/静音与版式同步 =================
      controller.toggleInputSession();
      await ipc.invoke("draft:save", { markdownText: "设置窗互斥保护草稿" });
      expect(store.getSnapshot().ui.sessionOpen).toBe(true);

      controller.openSettings();
      expect(store.getSnapshot().ui.sessionOpen).toBe(false);
      expect(store.getSnapshot().draft.markdownText).toBe("设置窗互斥保护草稿");
      expect(windows.get("settings")?.visible).toBe(true);

      for (const theme of THEME_IDS) {
        const updated = await ipc.invoke("settings:update", { patch: { theme } });
        expect(updated.theme).toBe(theme);
      }

      for (const soundPack of SOUND_PACK_IDS) {
        const updated = await ipc.invoke("settings:update", { patch: { soundPack } });
        expect(updated.soundPack).toBe(soundPack);
      }

      for (const paperTheme of PAPER_THEME_IDS) {
        const updated = await ipc.invoke("settings:update", {
          patch: { receiptFormat: { paperTheme } },
        });
        expect(updated.receiptFormat.paperTheme).toBe(paperTheme);
      }

      const mutedSettings = await ipc.invoke("settings:update", {
        patch: {
          muted: true,
          openAtLogin: true,
          mailboxHotkey: "Shift",
          receiptFormat: {
            paperTheme: "mint",
            showBrand: true,
            brandText: "A".repeat(48),
            showBarcode: true,
            tornEdge: false,
          },
        },
      });
      expect(mutedSettings.muted).toBe(true);
      expect(mutedSettings.openAtLogin).toBe(true);
      expect(mutedSettings.mailboxHotkey).toBe("Shift");
      expect(mutedSettings.receiptFormat.paperTheme).toBe("mint");
      expect(mutedSettings.receiptFormat.brandText.length).toBe(MAX_BRAND_TEXT_LENGTH);
      expect(mutedSettings.receiptFormat.showBarcode).toBe(true);
      expect(mutedSettings.receiptFormat.tornEdge).toBe(false);

      controller.closeSettings();
    } finally {
      controller.dispose();
      windowManager.dispose();
      vi.useRealTimers();
      await store.flush();
    }
  });

  it("docs/DEMO_RUNBOOK.md 存在且完整覆盖 A~E 五大旅程、种子注入指引与 P3-T02 校准表", () => {
    expect(existsSync(RUNBOOK_PATH)).toBe(true);
    const content = readFileSync(RUNBOOK_PATH, "utf8");

    expect(content).toContain("scripts/seed-demo.mjs");
    expect(content).toContain("旅程 A");
    expect(content).toContain("旅程 B");
    expect(content).toContain("旅程 C");
    expect(content).toContain("旅程 D");
    expect(content).toContain("旅程 E");
    expect(content).toContain("P3-T02");
  });
});

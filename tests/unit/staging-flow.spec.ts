import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAILBOX_AUTO_HIDE_SWALLOW_MS,
  MAILBOX_AUTO_HIDE_UNDO_MS,
  MainAppController,
  STAGING_FLIGHT_DELAY_MS,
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
import type { AppStateSnapshot } from "../../src/shared/domain";
import type { IpcInvokeMap, WindowId } from "../../src/shared/ipc-types";
import {
  STAGING_DURATION_MS,
  StagingQueueController,
  formatCountdownLabel,
} from "../../src/renderer/mailbox/staging-controller";

interface MockWindowRecord {
  id: WindowId;
  win: ManagedWindow;
  bounds: WindowBounds;
  visible: boolean;
  focused: boolean;
  destroyed: boolean;
  ignoreHistory: Array<{ ignore: boolean; forward: boolean | undefined }>;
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
    ignoreHistory: [],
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
    setIgnoreMouseEvents(ignore: boolean, options?: { forward?: boolean }) {
      rec.ignoreHistory.push({ ignore, forward: options?.forward });
    },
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

describe("P1-T04: 撕票退场、stagingQueue 3.0s 悬停确认队列与撤回闭环", () => {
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
    tmpDir = mkdtempSync(path.join(os.tmpdir(), "drt-staging-flow-"));
    windows = new Map<WindowId, MockWindowRecord>();

    store = new ReceiptStore({
      stateFile: path.join(tmpDir, "state.json"),
      now: () => nowMs,
      draftDebounceMs: 120,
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
    registerWindowAndSessionIpc(
      ipc,
      () => windowManager,
      () => store
    );
    controller = registerStoreAndStagingIpc({
      ipc,
      store,
      getWindowManager: () => windowManager,
      now: () => nowMs,
    });
  });

  afterEach(async () => {
    controller.dispose();
    windowManager.dispose();
    vi.useRealTimers();
    await store.flush();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("空票拦截：空白文本提交返回 EMPTY_TEXT，不入库、不递增流水号、不唤起邮箱", async () => {
    const res = await ipc.invoke("ticket:create", {
      markdownText: "   \n\t  ",
      dueAt: null,
      dueOffsetMs: null,
      dueLabel: "",
    });

    expect(res).toEqual({ ok: false, reason: "EMPTY_TEXT" });
    const snap = await ipc.invoke("store:get-snapshot", undefined);
    expect(snap.tickets).toHaveLength(0);
    expect(snap.activeCount).toBe(0);
    expect(snap.nextSerialPreview).toBe("NO.001");
    expect(snap.ui.mailboxVisible).toBe(false);
    expect(windows.get("mailbox")?.visible).toBe(false);
  });

  it("非空提交递增流水号 NO.001 / NO.002，入队 3.0s 悬停队列、唤起邮箱并广播快照", async () => {
    const res1 = await ipc.invoke("ticket:create", {
      markdownText: "买咖啡豆",
      dueAt: null,
      dueOffsetMs: null,
      dueLabel: "",
    });
    expect(res1.ok).toBe(true);
    if (!res1.ok) return;
    expect(res1.ticket.serial).toBe("NO.001");

    const mailboxRec = windows.get("mailbox")!;
    expect(mailboxRec.visible).toBe(true);
    // PL-04: 飞票 380ms 落地前不提前下发 show-staging-3s
    vi.advanceTimersByTime(STAGING_FLIGHT_DELAY_MS - 1);
    expect(
      mailboxRec.sent.some(
        (m) =>
          m.channel === "mailbox:command" &&
          (m.payload as { type: string; ticket: { id: string } }).type ===
            "show-staging-3s" &&
          (m.payload as { ticket: { id: string } }).ticket.id === res1.ticket.id
      )
    ).toBe(false);
    vi.advanceTimersByTime(1);
    expect(
      mailboxRec.sent.some(
        (m) =>
          m.channel === "mailbox:command" &&
          (m.payload as { type: string; ticket: { id: string } }).type ===
            "show-staging-3s" &&
          (m.payload as { ticket: { id: string } }).ticket.id === res1.ticket.id
      )
    ).toBe(true);
    expect(mailboxRec.sent.some((m) => m.channel === "store:broadcast")).toBe(true);

    const res2 = await ipc.invoke("ticket:create", {
      markdownText: "写周报",
      dueAt: nowMs + 15 * 60_000,
      dueOffsetMs: 15 * 60_000,
      dueLabel: "15分钟后",
    });
    expect(res2.ok).toBe(true);
    if (!res2.ok) return;
    expect(res2.ticket.serial).toBe("NO.002");

    const snap = await ipc.invoke("store:get-snapshot", undefined);
    expect(snap.activeCount).toBe(2);
    expect(snap.ui.stagingQueue).toHaveLength(2);
    expect(snap.ui.stagingQueue[0]?.remainingMs).toBe(3000);
    expect(snap.nextSerialPreview).toBe("NO.003");
  });

  it("撤回修改完整恢复草稿、提醒时间与原流水号 reuseSerial，重开双舱且重投不跳号", async () => {
    const dueAt = nowMs + 30 * 60_000;
    const created = await ipc.invoke("ticket:create", {
      markdownText: "# 重要会议\n- [ ] 准备 PPT",
      dueAt,
      dueOffsetMs: 30 * 60_000,
      dueLabel: "30分钟后",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.ticket.serial).toBe("NO.001");

    const undoRes = await ipc.invoke("ticket:undo-staging", {
      ticketId: created.ticket.id,
    });
    expect(undoRes.ok).toBe(true);
    expect(undoRes.restoredDraft).toMatchObject({
      markdownText: "# 重要会议\n- [ ] 准备 PPT",
      dueAt,
      dueLabel: "30分钟后",
      reuseSerial: "NO.001",
      previewSerial: "NO.001",
      restoredFromTicketId: created.ticket.id,
    });

    const snapAfterUndo = await ipc.invoke("store:get-snapshot", undefined);
    expect(snapAfterUndo.tickets).toHaveLength(0);
    expect(snapAfterUndo.activeCount).toBe(0);
    expect(snapAfterUndo.ui.stagingQueue).toHaveLength(0);
    expect(snapAfterUndo.ui.sessionOpen).toBe(true);
    expect(snapAfterUndo.nextSerialPreview).toBe("NO.001");
    expect(windows.get("island")?.visible).toBe(true);
    expect(windows.get("typewriter")?.visible).toBe(true);

    // 单快捷键模式下：撤回后重开输入双舱（sessionOpen=true），圆形邮箱随输入会话保持可见不误隐藏
    vi.advanceTimersByTime(MAILBOX_AUTO_HIDE_UNDO_MS + 100);
    expect(windows.get("mailbox")?.visible).toBe(true);

    // 修改并重新提交：传入 reuseSerial，流水号仍为 NO.001（严禁跳成 NO.002）
    const recreated = await ipc.invoke("ticket:create", {
      markdownText: "# 重要会议（修订版）\n- [ ] 准备 PPT",
      dueAt,
      dueOffsetMs: 30 * 60_000,
      dueLabel: "30分钟后",
      reuseSerial: undoRes.restoredDraft?.reuseSerial ?? null,
    });
    expect(recreated.ok).toBe(true);
    if (!recreated.ok) return;
    expect(recreated.ticket.serial).toBe("NO.001");
    expect(store.getSnapshot().nextSerialPreview).toBe("NO.002");
  });

  it("3.0s 悬停倒计时：移入立即暂停、移出从剩余毫秒无缝续算直至归零吸入", () => {
    const queue = new StagingQueueController();
    const snap: AppStateSnapshot = {
      ...store.getSnapshot(),
      ui: {
        ...store.getSnapshot().ui,
        stagingQueue: [
          {
            ticketId: "t-1",
            mode: "confirm-3s",
            remainingMs: STAGING_DURATION_MS,
            lastTickAt: nowMs,
            paused: false,
          },
        ],
      },
    };

    queue.syncFromSnapshot(snap);
    expect(queue.hasActiveTicking()).toBe(true);
    expect(formatCountdownLabel(3000, false)).toBe("3.0s 后自动收进邮箱");

    // 经过 1200ms -> 剩余 1800ms
    expect(queue.tick(1200)).toEqual([]);
    expect(queue.getCard("t-1")?.remainingMs).toBe(1800);
    expect(formatCountdownLabel(1800, false)).toBe("1.8s 后自动收进邮箱");

    // mouseenter 暂停 -> 期间经过 5000ms 仍保持 1800ms 且不触发吸入
    expect(queue.setPaused("t-1", true)).toBe(true);
    expect(queue.hasActiveTicking()).toBe(false);
    expect(formatCountdownLabel(1800, true)).toBe("已暂停 · 移开鼠标收入邮箱");
    expect(queue.tick(5000)).toEqual([]);
    expect(queue.getCard("t-1")?.remainingMs).toBe(1800);

    // mouseleave 恢复 -> 从 1800ms 续算
    expect(queue.setPaused("t-1", false)).toBe(true);
    expect(queue.hasActiveTicking()).toBe(true);
    expect(queue.tick(1000)).toEqual([]);
    expect(queue.getCard("t-1")?.remainingMs).toBe(800);

    // 再经过 800ms -> 归零并触发吸入，仅触发一次
    expect(queue.tick(800)).toEqual(["t-1"]);
    expect(queue.getCard("t-1")?.swallowing).toBe(true);
    expect(queue.hasActiveTicking()).toBe(false);
    expect(queue.tick(500)).toEqual([]);
  });

  it("非常驻态吸入完成 1200ms 后自动隐身恢复 100% 零遮挡；期间新票/钉住/长卷/设置打开时严禁误隐", async () => {
    const res1 = await ipc.invoke("ticket:create", {
      markdownText: "第一张小票",
      dueAt: null,
      dueOffsetMs: null,
      dueLabel: "",
    });
    expect(res1.ok).toBe(true);
    if (!res1.ok) return;

    // 通知主进程暂停再恢复
    nowMs += 1000;
    ipc.emit("staging:set-paused", { ticketId: res1.ticket.id, paused: true });
    expect(store.getSnapshot().ui.stagingQueue[0]?.paused).toBe(true);
    expect(store.getSnapshot().ui.stagingQueue[0]?.remainingMs).toBe(2000);

    nowMs += 2000;
    ipc.emit("staging:set-paused", { ticketId: res1.ticket.id, paused: false });
    expect(store.getSnapshot().ui.stagingQueue[0]?.paused).toBe(false);

    // 吸入完成 -> 触发 1200ms 自动隐藏倒计时
    ipc.emit("staging:dismiss", {
      ticketId: res1.ticket.id,
      reason: "swallowed-3s",
    });
    expect(store.getSnapshot().ui.stagingQueue).toHaveLength(0);
    expect(windows.get("mailbox")?.visible).toBe(true);

    // 1199ms 时依然可见
    vi.advanceTimersByTime(MAILBOX_AUTO_HIDE_SWALLOW_MS - 1);
    expect(windows.get("mailbox")?.visible).toBe(true);

    // 到达 1200ms -> 自动隐藏且恢复全穿透 (ignore: true, forward: false)
    vi.advanceTimersByTime(1);
    const mailboxRec = windows.get("mailbox")!;
    expect(mailboxRec.visible).toBe(false);
    expect(store.getSnapshot().ui.mailboxVisible).toBe(false);
    expect(mailboxRec.ignoreHistory.at(-1)).toEqual({
      ignore: true,
      forward: false,
    });

    // 竞态门禁 1：1200ms 内新票入队取消未到期隐藏定时器
    const res2 = await ipc.invoke("ticket:create", {
      markdownText: "第二张小票",
      dueAt: null,
      dueOffsetMs: null,
      dueLabel: "",
    });
    if (!res2.ok) return;
    ipc.emit("staging:dismiss", {
      ticketId: res2.ticket.id,
      reason: "swallowed-3s",
    });
    vi.advanceTimersByTime(600);
    const res3 = await ipc.invoke("ticket:create", {
      markdownText: "第三张抢占小票",
      dueAt: null,
      dueOffsetMs: null,
      dueLabel: "",
    });
    if (!res3.ok) return;
    vi.advanceTimersByTime(2000);
    expect(mailboxRec.visible).toBe(true);

    // 竞态门禁 2：mailboxPinned = true 时严禁自动隐藏
    ipc.emit("mailbox:toggle-pin", { pinned: true });
    ipc.emit("staging:dismiss", {
      ticketId: res3.ticket.id,
      reason: "swallowed-3s",
    });
    vi.advanceTimersByTime(2000);
    expect(mailboxRec.visible).toBe(true);

    // 竞态门禁 3：取消钉住但 rollOpen = true 时严禁自动隐藏
    store.setRollOpen(true);
    ipc.emit("mailbox:toggle-pin", { pinned: false });
    vi.advanceTimersByTime(2000);
    expect(mailboxRec.visible).toBe(true);

    // 竞态门禁 4：关闭长卷但 settingsOpen = true 时严禁自动隐藏
    store.setRollOpen(false);
    ipc.emit("settings:open");
    controller.scheduleMailboxAutoHideIfEligible(MAILBOX_AUTO_HIDE_SWALLOW_MS);
    vi.advanceTimersByTime(2000);
    expect(mailboxRec.visible).toBe(true);

    // 关闭设置窗后 1200ms 正常自动隐藏
    ipc.emit("settings:close");
    vi.advanceTimersByTime(MAILBOX_AUTO_HIDE_SWALLOW_MS);
    expect(mailboxRec.visible).toBe(false);
  });

  it("session:close 带 finalDraft 同步保存草稿消除 120ms 防抖丢字，preserveDraft=false 清空草稿", async () => {
    ipc.emit("session:close", {
      preserveDraft: true,
      finalDraft: {
        markdownText: "按 Esc 前最后一秒敲的字",
        dueOffsetMs: 900_000,
        dueAt: nowMs + 900_000,
        dueLabel: "15分钟后",
      },
    });

    const snap = await ipc.invoke("store:get-snapshot", undefined);
    expect(snap.ui.sessionOpen).toBe(false);
    expect(snap.draft.markdownText).toBe("按 Esc 前最后一秒敲的字");
    expect(snap.draft.dueLabel).toBe("15分钟后");

    ipc.emit("session:close", { preserveDraft: false });
    const clearedSnap = await ipc.invoke("store:get-snapshot", undefined);
    expect(clearedSnap.draft.markdownText).toBe("");
    expect(clearedSnap.draft.dueLabel).toBe("");
  });

  it("XSS 安全门禁：mailbox 渲染层零 insertAdjacentHTML，所有 innerHTML 仅经 Escape-First renderReceiptMarkdown", () => {
    const mailboxSource = readFileSync(
      path.resolve("src/renderer/mailbox/index.ts"),
      "utf8"
    );
    const assignments = [...mailboxSource.matchAll(/\.innerHTML\s*=\s*([^\n;]+)/g)];
    expect(assignments.length).toBeGreaterThan(0);
    for (const match of assignments) {
      expect(match[1]).toMatch(/^renderReceiptMarkdown\(/);
    }
    expect(mailboxSource).not.toMatch(/insertAdjacentHTML/);
    expect(mailboxSource).toMatch(/\.textContent\s*=/);
  });

  it("P2-T03: markTicketsDue 原子批量跃迁去重、单次 notify 并入队 due-reminder", async () => {
    const r1 = await ipc.invoke("ticket:create", {
      markdownText: "提醒票 A",
      dueAt: nowMs + 60_000,
      dueOffsetMs: 60_000,
      dueLabel: "1分钟后",
    });
    const r2 = await ipc.invoke("ticket:create", {
      markdownText: "提醒票 B",
      dueAt: nowMs + 60_000,
      dueOffsetMs: 60_000,
      dueLabel: "1分钟后",
    });
    const r3 = await ipc.invoke("ticket:create", {
      markdownText: "已完成票 C",
      dueAt: nowMs + 60_000,
      dueOffsetMs: 60_000,
      dueLabel: "1分钟后",
    });
    if (!r1.ok || !r2.ok || !r3.ok) return;

    await ipc.invoke("ticket:update-status", {
      ticketId: r3.ticket.id,
      status: "done",
    });

    const snapshots: AppStateSnapshot[] = [];
    const unsubscribe = store.subscribe((snap) => snapshots.push(snap));

    const transitioned = store.markTicketsDue([
      r1.ticket.id,
      r1.ticket.id,
      r2.ticket.id,
      r3.ticket.id,
      "non-existent-id",
    ]);

    unsubscribe();

    expect(transitioned.map((t) => t.id)).toEqual([r1.ticket.id, r2.ticket.id]);
    expect(transitioned.every((t) => t.status === "due" && t.dueNotified)).toBe(true);
    expect(snapshots).toHaveLength(1);

    const dueEntries = store
      .getSnapshot()
      .ui.stagingQueue.filter((entry) => entry.mode === "due-reminder");
    expect(dueEntries.map((entry) => entry.ticketId)).toEqual([
      r1.ticket.id,
      r2.ticket.id,
    ]);
    expect(dueEntries.every((entry) => entry.remainingMs === 0 && !entry.paused)).toBe(
      true
    );
    expect(store.getSnapshot().ui.mailboxVisible).toBe(true);

    // 重复调用已提醒票据返回空数组且不触发额外 notify
    const secondNotify = vi.fn();
    const unsub2 = store.subscribe(secondNotify);
    expect(store.markTicketsDue([r1.ticket.id, r2.ticket.id])).toEqual([]);
    expect(secondNotify).not.toHaveBeenCalled();
    unsub2();
  });

  it("P2-T03: DueScheduler 与 MainAppController 接线——到期广播 mailbox:command + ticket:due-alert，并在 delete/done/undo 时同步 reschedule", async () => {
    const r1 = await ipc.invoke("ticket:create", {
      markdownText: "5秒后到期 A",
      dueAt: nowMs + 5000,
      dueOffsetMs: 5000,
      dueLabel: "5秒后",
    });
    const r2 = await ipc.invoke("ticket:create", {
      markdownText: "5秒后到期 B",
      dueAt: nowMs + 5000,
      dueOffsetMs: 5000,
      dueLabel: "5秒后",
    });
    if (!r1.ok || !r2.ok) return;

    expect(controller.getDueScheduler().hasActiveTimer()).toBe(true);
    expect(controller.getDueScheduler().getNextDueAt()).toBe(nowMs + 5000);

    // 删除 B 后仅剩 A 待触发
    const delRes = await ipc.invoke("ticket:delete", { ticketId: r2.ticket.id });
    expect(delRes).toEqual({ ok: true });
    expect(store.getSnapshot().tickets.map((t) => t.id)).toEqual([r1.ticket.id]);

    // 先把邮箱手动隐藏，验证到期时能自动拉起邮箱并取消隐藏
    ipc.emit("staging:dismiss", { ticketId: r1.ticket.id, reason: "swallowed-3s" });
    nowMs += MAILBOX_AUTO_HIDE_SWALLOW_MS;
    vi.advanceTimersByTime(MAILBOX_AUTO_HIDE_SWALLOW_MS);
    expect(windows.get("mailbox")?.visible).toBe(false);

    // 推进到 5000ms 到期点
    const remaining = 5000 - MAILBOX_AUTO_HIDE_SWALLOW_MS;
    nowMs += remaining;
    vi.advanceTimersByTime(remaining);

    const mailboxRec = windows.get("mailbox")!;
    expect(mailboxRec.visible).toBe(true);
    expect(
      mailboxRec.sent.some(
        (m) =>
          m.channel === "mailbox:command" &&
          (m.payload as { type: string; ticket: { id: string }; extraDueCount: number })
            .type === "show-due-reminder" &&
          (m.payload as { ticket: { id: string } }).ticket.id === r1.ticket.id &&
          (m.payload as { extraDueCount: number }).extraDueCount === 0
      )
    ).toBe(true);
    expect(
      mailboxRec.sent.some(
        (m) =>
          m.channel === "ticket:due-alert" &&
          (m.payload as { ticket: { id: string }; extraDueCount: number }).ticket.id ===
            r1.ticket.id
      )
    ).toBe(true);
    expect(controller.getDueScheduler().hasActiveTimer()).toBe(false);
  });

  it("P2-T03: demo:trigger-due 支持延迟演示与 delayMs <= 0 立即触发提醒", async () => {
    const delayedRes = await ipc.invoke("demo:trigger-due", { delayMs: 2000 });
    expect(delayedRes).toEqual({ ok: true });

    const snapBefore = store.getSnapshot();
    expect(snapBefore.tickets).toHaveLength(1);
    expect(snapBefore.tickets[0]?.status).toBe("pending");
    expect(snapBefore.tickets[0]?.dueLabel).toBe("2秒后（演示）");
    expect(snapBefore.ui.stagingQueue).toHaveLength(0);
    expect(controller.getDueScheduler().getNextDueAt()).toBe(nowMs + 2000);

    nowMs += 2000;
    vi.advanceTimersByTime(2000);

    const snapAfterDelay = store.getSnapshot();
    expect(snapAfterDelay.tickets[0]?.status).toBe("due");
    expect(snapAfterDelay.tickets[0]?.dueNotified).toBe(true);

    // delayMs <= 0 立即扫描并触发
    const immediateRes = await ipc.invoke("demo:trigger-due", { delayMs: 0 });
    expect(immediateRes).toEqual({ ok: true });

    const snapAfterImmediate = store.getSnapshot();
    const newest = snapAfterImmediate.tickets[0];
    expect(newest?.dueLabel).toBe("立即提醒（演示）");
    expect(newest?.status).toBe("due");
    expect(newest?.dueNotified).toBe(true);
    expect(windows.get("mailbox")?.visible).toBe(true);
  });

  it("PL-04: 飞票与悬停卡 380ms 衔接——不提前弹出、连投两票独立计时不丢卡不串号、380ms 内撤回取消发送且 dispose 清理全部定时器", async () => {
    expect(STAGING_FLIGHT_DELAY_MS).toBe(380);
    const mailboxRec = windows.get("mailbox")!;
    const getShowStagingIds = () =>
      mailboxRec.sent
        .filter(
          (m) =>
            m.channel === "mailbox:command" &&
            (m.payload as { type: string }).type === "show-staging-3s"
        )
        .map((m) => (m.payload as { ticket: { id: string } }).ticket.id);

    // 1. 连续快速投递两张票（间隔 120ms），各自独立计时 380ms
    const r1 = await ipc.invoke("ticket:create", {
      markdownText: "连投第一票",
      dueAt: null,
      dueOffsetMs: null,
      dueLabel: "",
    });
    expect(r1.ok).toBe(true);
    if (!r1.ok) return;

    vi.advanceTimersByTime(120);
    const r2 = await ipc.invoke("ticket:create", {
      markdownText: "连投第二票",
      dueAt: null,
      dueOffsetMs: null,
      dueLabel: "",
    });
    expect(r2.ok).toBe(true);
    if (!r2.ok) return;

    // t = 379ms (距第一票 379ms, 距第二票 259ms)：均未发送
    vi.advanceTimersByTime(259);
    expect(getShowStagingIds()).toEqual([]);

    // t = 380ms：第一票准时发送，第二票尚未发送
    vi.advanceTimersByTime(1);
    expect(getShowStagingIds()).toEqual([r1.ticket.id]);

    // t = 499ms：第二票仍未发送
    vi.advanceTimersByTime(119);
    expect(getShowStagingIds()).toEqual([r1.ticket.id]);

    // t = 500ms：第二票准时发送，互不覆盖不串号
    vi.advanceTimersByTime(1);
    expect(getShowStagingIds()).toEqual([r1.ticket.id, r2.ticket.id]);

    // 2. 380ms 内撤回修改：取消待发 show-staging-3s，杜绝已撤回票据诈尸弹出
    const r3 = await ipc.invoke("ticket:create", {
      markdownText: "待撤回票据",
      dueAt: null,
      dueOffsetMs: null,
      dueLabel: "",
    });
    expect(r3.ok).toBe(true);
    if (!r3.ok) return;

    vi.advanceTimersByTime(200);
    const undoRes = await ipc.invoke("ticket:undo-staging", {
      ticketId: r3.ticket.id,
    });
    expect(undoRes.ok).toBe(true);

    vi.advanceTimersByTime(STAGING_FLIGHT_DELAY_MS * 2);
    expect(getShowStagingIds()).toEqual([r1.ticket.id, r2.ticket.id]);

    // 3. dispose() 清理所有待发定时器，之后不再下发 show-staging-3s
    const r4 = await ipc.invoke("ticket:create", {
      markdownText: "销毁前投递票据",
      dueAt: null,
      dueOffsetMs: null,
      dueLabel: "",
    });
    expect(r4.ok).toBe(true);
    if (!r4.ok) return;

    controller.dispose();
    vi.advanceTimersByTime(STAGING_FLIGHT_DELAY_MS * 2);
    expect(getShowStagingIds()).toEqual([r1.ticket.id, r2.ticket.id]);
  });
});

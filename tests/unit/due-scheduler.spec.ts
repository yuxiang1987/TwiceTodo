import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TodoTicket } from "../../src/shared/domain";
import {
  DueScheduler,
  MAX_TIMEOUT_MS,
  type DueBatchPayload,
  type PowerMonitorEventName,
  type PowerMonitorLike,
} from "../../src/main/due-scheduler";

const BASE_TIME = Date.UTC(2026, 5, 1, 9, 0, 0); // 2026-06-01T09:00:00.000Z
const DAY_MS = 24 * 60 * 60 * 1000;

class FakePowerMonitor implements PowerMonitorLike {
  private readonly listeners = new Map<PowerMonitorEventName, Set<() => void>>();

  public on(event: PowerMonitorEventName, listener: () => void): this {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener);
    return this;
  }

  public removeListener(
    event: PowerMonitorEventName,
    listener: () => void
  ): this {
    this.listeners.get(event)?.delete(listener);
    return this;
  }

  public emit(event: PowerMonitorEventName): void {
    const set = this.listeners.get(event);
    if (!set) {
      return;
    }
    for (const listener of [...set]) {
      listener();
    }
  }

  public listenerCount(event: PowerMonitorEventName): number {
    return this.listeners.get(event)?.size ?? 0;
  }
}

function makeTicket(
  overrides: Partial<TodoTicket> & { readonly id: string }
): TodoTicket {
  return {
    serial: "NO.001",
    markdownText: "Test ticket",
    status: "pending",
    createdAt: BASE_TIME,
    updatedAt: BASE_TIME,
    dueAt: null,
    dueLabel: "",
    dueNotified: false,
    completedAt: null,
    creaseSeed: null,
    ...overrides,
  };
}

function createTicketStore(initialTickets: TodoTicket[] = []) {
  let tickets = [...initialTickets];

  const getTickets = (): readonly TodoTicket[] => tickets;

  const markTicketsDue = (ticketIds: readonly string[]): readonly TodoTicket[] => {
    const idSet = new Set(ticketIds);
    const markedById = new Map<string, TodoTicket>();

    tickets = tickets.map((ticket) => {
      if (!idSet.has(ticket.id) || ticket.status === "done" || ticket.dueNotified) {
        return ticket;
      }
      const updated: TodoTicket = {
        ...ticket,
        status: "due",
        dueNotified: true,
        updatedAt: Date.now(),
      };
      markedById.set(updated.id, updated);
      return updated;
    });

    const orderedMarked: TodoTicket[] = [];
    for (const id of ticketIds) {
      const found = markedById.get(id);
      if (found) {
        orderedMarked.push(found);
      }
    }
    return orderedMarked;
  };

  return {
    getTickets,
    markTicketsDue,
    setTickets(next: TodoTicket[]) {
      tickets = [...next];
    },
    addTicket(ticket: TodoTicket) {
      tickets = [...tickets, ticket];
    },
    removeTicket(id: string) {
      tickets = tickets.filter((ticket) => ticket.id !== id);
    },
    updateTicket(id: string, patch: Partial<TodoTicket>) {
      tickets = tickets.map((ticket) =>
        ticket.id === id ? { ...ticket, ...patch } : ticket
      );
    },
  };
}

describe("DueScheduler", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(BASE_TIME);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps 0 active timers when no due tickets exist and switches cleanly on add/remove/complete", () => {
    const store = createTicketStore([
      makeTicket({ id: "no-due", dueAt: null }),
      makeTicket({ id: "already-done", status: "done", dueAt: BASE_TIME + 5_000 }),
      makeTicket({ id: "invalid-due", dueAt: Number.NaN }),
    ]);

    const onDueBatch = vi.fn<(batch: DueBatchPayload) => void>();
    const setTimerSpy = vi.fn((fn: () => void, delayMs: number) =>
      setTimeout(fn, delayMs)
    );
    const clearTimerSpy = vi.fn((timer: ReturnType<typeof setTimeout>) =>
      clearTimeout(timer)
    );

    const scheduler = new DueScheduler({
      getTickets: store.getTickets,
      markTicketsDue: store.markTicketsDue,
      onDueBatch,
      setTimer: setTimerSpy,
      clearTimer: clearTimerSpy,
    });

    scheduler.start();
    expect(scheduler.hasActiveTimer()).toBe(false);
    expect(scheduler.getNextDueAt()).toBeNull();
    expect(setTimerSpy).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);

    // 新增第 1 张未来票据（60s 后）
    store.addTicket(makeTicket({ id: "t-60s", dueAt: BASE_TIME + 60_000 }));
    scheduler.reschedule();
    expect(scheduler.hasActiveTimer()).toBe(true);
    expect(scheduler.getNextDueAt()).toBe(BASE_TIME + 60_000);
    expect(setTimerSpy).toHaveBeenCalledTimes(1);
    expect(setTimerSpy).toHaveBeenLastCalledWith(expect.any(Function), 60_000);
    expect(vi.getTimerCount()).toBe(1);

    // 新增更近的票据（10s 后）：旧定时器必须被清理，仅保留 1 个最近定时器
    store.addTicket(makeTicket({ id: "t-10s", dueAt: BASE_TIME + 10_000 }));
    scheduler.reschedule();
    expect(clearTimerSpy).toHaveBeenCalledTimes(1);
    expect(setTimerSpy).toHaveBeenCalledTimes(2);
    expect(setTimerSpy).toHaveBeenLastCalledWith(expect.any(Function), 10_000);
    expect(scheduler.getNextDueAt()).toBe(BASE_TIME + 10_000);
    expect(vi.getTimerCount()).toBe(1);

    // 完成 t-10s 后，自动切换回 t-60s 且清理旧定时器
    store.updateTicket("t-10s", { status: "done", completedAt: BASE_TIME + 1_000 });
    scheduler.reschedule();
    expect(clearTimerSpy).toHaveBeenCalledTimes(2);
    expect(scheduler.getNextDueAt()).toBe(BASE_TIME + 60_000);
    expect(vi.getTimerCount()).toBe(1);

    // 删除最后一张待提醒票据，回归 0 活跃定时器
    store.removeTicket("t-60s");
    scheduler.reschedule();
    expect(clearTimerSpy).toHaveBeenCalledTimes(3);
    expect(scheduler.hasActiveTimer()).toBe(false);
    expect(scheduler.getNextDueAt()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    expect(onDueBatch).not.toHaveBeenCalled();

    scheduler.dispose();
  });

  it("clamps delays over 25 days to MAX_TIMEOUT_MS and fires accurately without early false alarms", () => {
    const dueAt = BASE_TIME + 60 * DAY_MS;
    const store = createTicketStore([
      makeTicket({ id: "long-60d", serial: "NO.060", dueAt }),
    ]);

    const observedDelays: number[] = [];
    const setTimerSpy = vi.fn((fn: () => void, delayMs: number) => {
      observedDelays.push(delayMs);
      return setTimeout(fn, delayMs);
    });
    const firedAtTimes: number[] = [];
    const onDueBatch = vi.fn<(batch: DueBatchPayload) => void>(() => {
      firedAtTimes.push(Date.now());
    });

    const scheduler = new DueScheduler({
      getTickets: store.getTickets,
      markTicketsDue: store.markTicketsDue,
      onDueBatch,
      setTimer: setTimerSpy,
    });

    scheduler.start();
    expect(scheduler.hasActiveTimer()).toBe(true);
    expect(scheduler.getNextDueAt()).toBe(dueAt);
    expect(observedDelays).toEqual([MAX_TIMEOUT_MS]);

    // 推进到第 25 天：跨越第一次 MAX_TIMEOUT_MS 钳位唤醒，但绝不能提前误报
    vi.advanceTimersByTime(25 * DAY_MS);
    expect(onDueBatch).not.toHaveBeenCalled();
    expect(scheduler.hasActiveTimer()).toBe(true);
    expect(observedDelays[1]).toBe(MAX_TIMEOUT_MS);

    // 推进到第 50 天：跨越第二次钳位唤醒，仍不能误报
    vi.advanceTimersByTime(25 * DAY_MS);
    expect(onDueBatch).not.toHaveBeenCalled();
    expect(scheduler.hasActiveTimer()).toBe(true);
    const lastDelay = observedDelays[observedDelays.length - 1];
    expect(lastDelay).toBeDefined();
    expect(lastDelay!).toBeLessThanOrEqual(MAX_TIMEOUT_MS);
    expect(lastDelay!).toBeGreaterThan(0);

    // 推进最后 10 天到达真实到期时刻
    vi.advanceTimersByTime(10 * DAY_MS);
    expect(onDueBatch).toHaveBeenCalledTimes(1);
    const batch = onDueBatch.mock.calls[0]?.[0];
    expect(batch?.primary.id).toBe("long-60d");
    expect(batch?.extraDueCount).toBe(0);
    expect(firedAtTimes[0]).toBeDefined();
    expect(Math.abs(firedAtTimes[0]! - dueAt)).toBeLessThan(1_000);
    expect(scheduler.hasActiveTimer()).toBe(false);

    scheduler.dispose();
  });

  it("prevents delay=0 infinite loops via dueNotified idempotency and re-schedules when reopened", () => {
    const store = createTicketStore([
      makeTicket({
        id: "t-due",
        serial: "NO.010",
        status: "pending",
        dueAt: BASE_TIME + 5_000,
        dueNotified: false,
      }),
    ]);

    const onDueBatch = vi.fn<(batch: DueBatchPayload) => void>();
    const setTimerSpy = vi.fn((fn: () => void, delayMs: number) =>
      setTimeout(fn, delayMs)
    );

    const scheduler = new DueScheduler({
      getTickets: store.getTickets,
      markTicketsDue: store.markTicketsDue,
      onDueBatch,
      setTimer: setTimerSpy,
    });

    scheduler.start();
    vi.advanceTimersByTime(5_000);

    // 到期后状态变为 due 且 dueNotified=true，必须停止挂定时器，不能陷入 0ms 死循环
    expect(onDueBatch).toHaveBeenCalledTimes(1);
    expect(store.getTickets()[0]?.status).toBe("due");
    expect(store.getTickets()[0]?.dueNotified).toBe(true);
    expect(scheduler.hasActiveTimer()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);

    // 即使手动再次 reschedule / scanAndFireNow，也不会再次触发或挂 0ms 定时器
    scheduler.reschedule();
    scheduler.scanAndFireNow();
    vi.advanceTimersByTime(60_000);
    expect(onDueBatch).toHaveBeenCalledTimes(1);
    expect(setTimerSpy).toHaveBeenCalledTimes(1);

    // 标记为 done，再退回 pending 并重设未来提醒且重置 dueNotified=false 后可重新调度
    store.updateTicket("t-due", { status: "done", completedAt: Date.now() });
    scheduler.reschedule();
    expect(scheduler.hasActiveTimer()).toBe(false);

    const nextDue = Date.now() + 15_000;
    store.updateTicket("t-due", {
      status: "pending",
      completedAt: null,
      dueAt: nextDue,
      dueNotified: false,
    });
    scheduler.reschedule();
    expect(scheduler.hasActiveTimer()).toBe(true);
    expect(scheduler.getNextDueAt()).toBe(nextDue);

    vi.advanceTimersByTime(15_000);
    expect(onDueBatch).toHaveBeenCalledTimes(2);
    expect(onDueBatch.mock.calls[1]?.[0].primary.id).toBe("t-due");
    expect(scheduler.hasActiveTimer()).toBe(false);

    scheduler.dispose();
  });

  it("merges multiple tickets due in the same second into a single batch ordered by dueAt then createdAt", () => {
    const dueAt = BASE_TIME + 30_000;
    const store = createTicketStore([
      makeTicket({
        id: "t-third",
        serial: "NO.003",
        createdAt: BASE_TIME + 300,
        dueAt,
      }),
      makeTicket({
        id: "t-first",
        serial: "NO.001",
        createdAt: BASE_TIME + 100,
        dueAt,
      }),
      makeTicket({
        id: "t-second",
        serial: "NO.002",
        createdAt: BASE_TIME + 200,
        dueAt,
      }),
    ]);

    const onDueBatch = vi.fn<(batch: DueBatchPayload) => void>();

    const scheduler = new DueScheduler({
      getTickets: store.getTickets,
      markTicketsDue: store.markTicketsDue,
      onDueBatch,
    });

    scheduler.start();
    vi.advanceTimersByTime(30_000);

    expect(onDueBatch).toHaveBeenCalledTimes(1);
    const batch = onDueBatch.mock.calls[0]?.[0];
    expect(batch).toBeDefined();
    expect(batch?.primary.id).toBe("t-first");
    expect(batch?.extraDueCount).toBe(2);
    expect(batch?.tickets.length).toBe(3);
    expect(batch?.tickets.map((t) => t.id)).toEqual([
      "t-first",
      "t-second",
      "t-third",
    ]);
    expect(scheduler.hasActiveTimer()).toBe(false);

    scheduler.dispose();
  });

  it("fires one atomic merged batch on sleep/resume wall-clock jump, schedules next future ticket, and stays idempotent on unlock-screen", () => {
    const powerMonitor = new FakePowerMonitor();
    let wallClock = BASE_TIME;

    const store = createTicketStore([
      makeTicket({
        id: "t-2",
        serial: "NO.002",
        createdAt: BASE_TIME + 20,
        dueAt: BASE_TIME + 20 * 60_000,
      }),
      makeTicket({
        id: "t-1",
        serial: "NO.001",
        createdAt: BASE_TIME + 10,
        dueAt: BASE_TIME + 10 * 60_000,
      }),
      makeTicket({
        id: "t-3",
        serial: "NO.003",
        createdAt: BASE_TIME + 30,
        dueAt: BASE_TIME + 30 * 60_000,
      }),
      makeTicket({
        id: "t-future",
        serial: "NO.004",
        createdAt: BASE_TIME + 40,
        dueAt: BASE_TIME + 90 * 60_000,
      }),
    ]);

    const markSpy = vi.fn((ids: readonly string[]) => store.markTicketsDue(ids));
    const onDueBatch = vi.fn<(batch: DueBatchPayload) => void>();

    const scheduler = new DueScheduler({
      getTickets: store.getTickets,
      markTicketsDue: markSpy,
      onDueBatch,
      powerMonitor,
      now: () => wallClock,
    });

    scheduler.start();
    expect(scheduler.getNextDueAt()).toBe(BASE_TIME + 10 * 60_000);
    expect(powerMonitor.listenerCount("resume")).toBe(1);
    expect(powerMonitor.listenerCount("unlock-screen")).toBe(1);

    // 模拟系统休眠 45 分钟（定时器未推进，但挂钟直接跳跃跨过 3 张票据）
    wallClock = BASE_TIME + 45 * 60_000;
    powerMonitor.emit("resume");

    expect(markSpy).toHaveBeenCalledTimes(1);
    expect(markSpy).toHaveBeenCalledWith(["t-1", "t-2", "t-3"]);
    expect(onDueBatch).toHaveBeenCalledTimes(1);
    const batch = onDueBatch.mock.calls[0]?.[0];
    expect(batch?.primary.id).toBe("t-1");
    expect(batch?.extraDueCount).toBe(2);
    expect(batch?.tickets.map((t) => t.id)).toEqual(["t-1", "t-2", "t-3"]);

    // 自动重排下一张未来票据 t-future
    expect(scheduler.hasActiveTimer()).toBe(true);
    expect(scheduler.getNextDueAt()).toBe(BASE_TIME + 90 * 60_000);

    // 紧接着触发 unlock-screen，不得重复响铃
    powerMonitor.emit("unlock-screen");
    expect(markSpy).toHaveBeenCalledTimes(1);
    expect(onDueBatch).toHaveBeenCalledTimes(1);

    scheduler.dispose();
  });

  it("clears timer and unsubscribes powerMonitor listeners on dispose (including off fallback)", () => {
    const powerMonitor = new FakePowerMonitor();
    const store = createTicketStore([
      makeTicket({ id: "t-pending", dueAt: BASE_TIME + 10_000 }),
    ]);

    const onDueBatch = vi.fn<(batch: DueBatchPayload) => void>();
    const clearTimerSpy = vi.fn((timer: ReturnType<typeof setTimeout>) =>
      clearTimeout(timer)
    );

    const scheduler = new DueScheduler({
      getTickets: store.getTickets,
      markTicketsDue: store.markTicketsDue,
      onDueBatch,
      powerMonitor,
      clearTimer: clearTimerSpy,
    });

    scheduler.start();
    expect(scheduler.hasActiveTimer()).toBe(true);
    expect(powerMonitor.listenerCount("resume")).toBe(1);
    expect(powerMonitor.listenerCount("unlock-screen")).toBe(1);

    scheduler.dispose();
    // 幂等二次 dispose
    scheduler.dispose();

    expect(scheduler.hasActiveTimer()).toBe(false);
    expect(scheduler.getNextDueAt()).toBeNull();
    expect(clearTimerSpy).toHaveBeenCalledTimes(1);
    expect(powerMonitor.listenerCount("resume")).toBe(0);
    expect(powerMonitor.listenerCount("unlock-screen")).toBe(0);
    expect(vi.getTimerCount()).toBe(0);

    // 后续推进时间与发送电源事件都不应触发回调
    vi.advanceTimersByTime(60_000);
    powerMonitor.emit("resume");
    powerMonitor.emit("unlock-screen");
    scheduler.reschedule();
    expect(scheduler.scanAndFireNow()).toEqual([]);
    expect(onDueBatch).not.toHaveBeenCalled();

    // 验证仅有 off() 没有 removeListener() 时的回退注销
    const offSpy = vi.fn();
    const offOnlyMonitor: PowerMonitorLike = {
      on: vi.fn(),
      off: offSpy,
    };
    const scheduler2 = new DueScheduler({
      getTickets: store.getTickets,
      markTicketsDue: store.markTicketsDue,
      onDueBatch,
      powerMonitor: offOnlyMonitor,
    });
    scheduler2.start();
    scheduler2.dispose();
    expect(offSpy).toHaveBeenCalledTimes(2);
    expect(offSpy).toHaveBeenCalledWith("resume", expect.any(Function));
    expect(offSpy).toHaveBeenCalledWith("unlock-screen", expect.any(Function));
  });
});

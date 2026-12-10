import type { TodoTicket } from "../shared/domain";

export const MAX_TIMEOUT_MS = 0x7fffffff; // 2147483647ms (~24.85 天)

export type PowerMonitorEventName = "resume" | "unlock-screen";

export interface PowerMonitorLike {
  on(event: PowerMonitorEventName, listener: () => void): unknown;
  removeListener?(event: PowerMonitorEventName, listener: () => void): unknown;
  off?(event: PowerMonitorEventName, listener: () => void): unknown;
}

export interface DueBatchPayload {
  readonly primary: TodoTicket;
  readonly tickets: readonly TodoTicket[];
  readonly extraDueCount: number;
}

export interface DueSchedulerOptions {
  readonly getTickets: () => readonly TodoTicket[];
  readonly markTicketsDue: (ticketIds: readonly string[]) => readonly TodoTicket[];
  readonly onDueBatch: (batch: DueBatchPayload) => void;
  readonly powerMonitor?: PowerMonitorLike | null;
  readonly now?: () => number;
  readonly setTimer?: (
    fn: () => void,
    delayMs: number
  ) => ReturnType<typeof setTimeout>;
  readonly clearTimer?: (timer: ReturnType<typeof setTimeout>) => void;
}

const POWER_WAKE_EVENTS: readonly PowerMonitorEventName[] = [
  "resume",
  "unlock-screen",
];

type EligibleTicket = TodoTicket & { readonly dueAt: number };

function isEligibleForDue(ticket: TodoTicket): ticket is EligibleTicket {
  return (
    ticket.status !== "done" &&
    ticket.dueAt !== null &&
    Number.isFinite(ticket.dueAt) &&
    !ticket.dueNotified
  );
}

/**
 * 主进程高精度到期提醒调度器：
 * - 单最近到期 setTimeout（0 活跃定时器待机，严禁 setInterval 轮询）
 * - 0x7fffffff ms 防 32 位整数溢出钳位，超长周期静默续挂不提前误报
 * - 监听 powerMonitor 的 resume / unlock-screen，休眠跨期唤醒原子批量合并通知
 */
export class DueScheduler {
  private readonly getTickets: () => readonly TodoTicket[];
  private readonly markTicketsDue: (
    ticketIds: readonly string[]
  ) => readonly TodoTicket[];
  private readonly onDueBatch: (batch: DueBatchPayload) => void;
  private readonly powerMonitor: PowerMonitorLike | null;
  private readonly now: () => number;
  private readonly setTimer: (
    fn: () => void,
    delayMs: number
  ) => ReturnType<typeof setTimeout>;
  private readonly clearTimer: (timer: ReturnType<typeof setTimeout>) => void;

  private timer: ReturnType<typeof setTimeout> | null = null;
  private nextDueAt: number | null = null;
  private powerMonitorBound = false;
  private disposed = false;

  private readonly handlePowerWake = (): void => {
    this.scanAndFireNow();
  };

  constructor(options: DueSchedulerOptions) {
    this.getTickets = options.getTickets;
    this.markTicketsDue = options.markTicketsDue;
    this.onDueBatch = options.onDueBatch;
    this.powerMonitor = options.powerMonitor ?? null;
    this.now = options.now ?? (() => Date.now());
    this.setTimer =
      options.setTimer ?? ((fn, delayMs) => setTimeout(fn, delayMs));
    this.clearTimer = options.clearTimer ?? ((timer) => clearTimeout(timer));
  }

  public start(): this {
    if (this.disposed) {
      return this;
    }

    if (this.powerMonitor !== null && !this.powerMonitorBound) {
      for (const eventName of POWER_WAKE_EVENTS) {
        this.powerMonitor.on(eventName, this.handlePowerWake);
      }
      this.powerMonitorBound = true;
    }

    this.scanAndFireNow();
    return this;
  }

  public reschedule(): void {
    this.clearPendingTimer();

    if (this.disposed) {
      return;
    }

    let minDueAt: number | null = null;
    for (const ticket of this.getTickets()) {
      if (!isEligibleForDue(ticket)) {
        continue;
      }
      if (minDueAt === null || ticket.dueAt < minDueAt) {
        minDueAt = ticket.dueAt;
      }
    }

    if (minDueAt === null) {
      return;
    }

    const delay = Math.min(Math.max(0, minDueAt - this.now()), MAX_TIMEOUT_MS);
    this.nextDueAt = minDueAt;
    this.timer = this.setTimer(() => {
      this.timer = null;
      this.nextDueAt = null;
      this.scanAndFireNow();
    }, delay);
  }

  public scanAndFireNow(): readonly TodoTicket[] {
    if (this.disposed) {
      return [];
    }

    let marked: readonly TodoTicket[] = [];
    try {
      const currentNow = this.now();
      const overdue = this.getTickets()
        .filter(
          (ticket): ticket is EligibleTicket =>
            isEligibleForDue(ticket) && ticket.dueAt <= currentNow
        )
        .sort((a, b) => a.dueAt - b.dueAt || a.createdAt - b.createdAt);

      if (overdue.length > 0) {
        marked = this.markTicketsDue(overdue.map((ticket) => ticket.id));
        const primary = marked[0];
        if (primary !== undefined) {
          this.onDueBatch({
            primary,
            tickets: marked,
            extraDueCount: marked.length - 1,
          });
        }
      }
    } finally {
      this.reschedule();
    }

    return marked;
  }

  public hasActiveTimer(): boolean {
    return this.timer !== null;
  }

  public getNextDueAt(): number | null {
    return this.nextDueAt;
  }

  public dispose(): void {
    this.disposed = true;
    this.clearPendingTimer();

    if (this.powerMonitor !== null && this.powerMonitorBound) {
      for (const eventName of POWER_WAKE_EVENTS) {
        if (typeof this.powerMonitor.removeListener === "function") {
          this.powerMonitor.removeListener(eventName, this.handlePowerWake);
        } else if (typeof this.powerMonitor.off === "function") {
          this.powerMonitor.off(eventName, this.handlePowerWake);
        }
      }
      this.powerMonitorBound = false;
    }
  }

  private clearPendingTimer(): void {
    if (this.timer !== null) {
      const activeTimer = this.timer;
      this.timer = null;
      this.clearTimer(activeTimer);
    }
    this.nextDueAt = null;
  }
}

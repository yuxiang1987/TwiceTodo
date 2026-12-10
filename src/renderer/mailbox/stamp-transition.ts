// src/renderer/mailbox/stamp-transition.ts
import type { RollTabId, TodoStatus, TodoTicket } from "../../shared/domain";

/** 切为「已完成」时在原列表就地盖红章的停留过渡时长（ms） */
export const STAMP_TRANSITION_MS = 520;

export interface StampTransitionOptions {
  readonly delayMs?: number;
}

/**
 * 判断状态流转是否需要触发 520ms 原地盖红章停留过渡：
 * 仅在待办（pending，含 due）或进行中（doing）书签视图下，
 * 将未完成小票切换为已完成（done）时延迟提交，让用户看到红章砸落定格后再移出原分类。
 */
export function shouldDelayStampToDone(
  activeRollTab: RollTabId,
  currentStatus: TodoStatus,
  nextStatus: TodoStatus
): boolean {
  return (
    (activeRollTab === "pending" || activeRollTab === "doing") &&
    nextStatus === "done" &&
    currentStatus !== "done"
  );
}

/**
 * 脱离浏览器 DOM 可单测的原地盖红章状态过渡控制器。
 * 负责 520ms 定时调度、连点幂等拦截、外部广播对账防重复提交，以及切 Tab / 卷回安全 flush 收口。
 */
export class StampTransitionController {
  private readonly delayMs: number;
  private readonly stampingTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly pendingCommits = new Map<string, (ticketId: string) => void>();
  private readonly stampingIds = new Set<string>();

  constructor(options: StampTransitionOptions = {}) {
    this.delayMs =
      typeof options.delayMs === "number" &&
      Number.isFinite(options.delayMs) &&
      options.delayMs > 0
        ? options.delayMs
        : STAMP_TRANSITION_MS;
  }

  /**
   * 为指定小票启动原地盖章过渡定时。
   * 若该小票已在盖章过渡中，则幂等返回 false（不重复计时、不重复提交）。
   */
  public start(
    ticketId: string,
    onCommit: (ticketId: string) => void
  ): boolean {
    if (this.stampingIds.has(ticketId)) {
      return false;
    }

    this.stampingIds.add(ticketId);
    this.pendingCommits.set(ticketId, onCommit);

    const timer = setTimeout(() => {
      this.stampingTimers.delete(ticketId);
      this.stampingIds.delete(ticketId);
      const commit = this.pendingCommits.get(ticketId);
      this.pendingCommits.delete(ticketId);
      commit?.(ticketId);
    }, this.delayMs);

    this.stampingTimers.set(ticketId, timer);
    return true;
  }

  public isStamping(ticketId: string): boolean {
    return this.stampingIds.has(ticketId);
  }

  public getStampingIds(): ReadonlySet<string> {
    return this.stampingIds;
  }

  public getPendingCount(): number {
    return this.stampingIds.size;
  }

  /**
   * 与外部 store:broadcast 快照对账：
   * 若某张正在盖章过渡的小票已变为 done 或已被删除，则立即清理对应僵尸定时器与状态，避免重复提交。
   */
  public reconcile(tickets: readonly TodoTicket[]): string[] {
    if (this.stampingIds.size === 0) {
      return [];
    }

    const byId = new Map<string, TodoTicket>();
    for (const ticket of tickets) {
      byId.set(ticket.id, ticket);
    }

    const cleared: string[] = [];
    for (const ticketId of Array.from(this.stampingIds)) {
      const ticket = byId.get(ticketId);
      if (ticket === undefined || ticket.status === "done") {
        this.cancel(ticketId);
        cleared.push(ticketId);
      }
    }
    return cleared;
  }

  /**
   * 立即清理所有未到期定时器与盖章态，并同步执行各自的提交回调（供 switchRollTab / closeRoll 安全收口）。
   */
  public flushAll(): string[] {
    if (this.pendingCommits.size === 0 && this.stampingTimers.size === 0) {
      this.stampingIds.clear();
      return [];
    }

    const entries = Array.from(this.pendingCommits.entries());
    for (const timer of this.stampingTimers.values()) {
      clearTimeout(timer);
    }
    this.stampingTimers.clear();
    this.pendingCommits.clear();
    this.stampingIds.clear();

    const flushedIds: string[] = [];
    for (const [ticketId, commit] of entries) {
      flushedIds.push(ticketId);
      commit(ticketId);
    }
    return flushedIds;
  }

  /**
   * 取消指定小票的盖章过渡定时（不触发提交回调）。
   */
  public cancel(ticketId: string): boolean {
    const timer = this.stampingTimers.get(ticketId);
    const existed =
      timer !== undefined ||
      this.stampingIds.has(ticketId) ||
      this.pendingCommits.has(ticketId);

    if (timer !== undefined) {
      clearTimeout(timer);
      this.stampingTimers.delete(ticketId);
    }
    this.stampingIds.delete(ticketId);
    this.pendingCommits.delete(ticketId);
    return existed;
  }

  /**
   * 取消所有盖章过渡定时且不触发提交回调（供 beforeunload / dispose 使用）。
   */
  public cancelAll(): void {
    for (const timer of this.stampingTimers.values()) {
      clearTimeout(timer);
    }
    this.stampingTimers.clear();
    this.pendingCommits.clear();
    this.stampingIds.clear();
  }
}

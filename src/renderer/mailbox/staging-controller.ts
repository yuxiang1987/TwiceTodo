// src/renderer/mailbox/staging-controller.ts
import type { AppStateSnapshot } from "../../shared/domain";

export const STAGING_DURATION_MS = 3000;
export const SWALLOW_ANIM_MS = 330;
export const ORB_BOUNCE_MS = 420;

export interface StagingCardState {
  readonly ticketId: string;
  readonly remainingMs: number;
  readonly paused: boolean;
  readonly swallowing: boolean;
  readonly progressRatio: number;
}

interface MutableStagingCardState {
  ticketId: string;
  remainingMs: number;
  paused: boolean;
  swallowing: boolean;
  progressRatio: number;
}

function clampRatio(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(1, value));
}

function clampRemainingMs(value: number): number {
  if (!Number.isFinite(value)) {
    return STAGING_DURATION_MS;
  }
  return Math.max(0, Math.min(STAGING_DURATION_MS, value));
}

/**
 * 格式化 3 秒悬停确认卡倒计时文案：
 * - 暂停态：「已暂停 · 移开鼠标收入邮箱」
 * - 运行态：「X.Xs 后自动收进邮箱」
 */
export function formatCountdownLabel(remainingMs: number, paused: boolean): string {
  if (paused) {
    return "已暂停 · 移开鼠标收入邮箱";
  }
  const safeMs = Number.isFinite(remainingMs) ? Math.max(0, remainingMs) : 0;
  const seconds = (safeMs / 1000).toFixed(1);
  return `${seconds}s 后自动收进邮箱`;
}

/**
 * 3 秒悬停确认队列纯逻辑控制器（零 DOM 依赖，100% 可单测）：
 * - 每张悬停卡拥有独立剩余毫秒、暂停态、吸入动画态与进度比例；
 * - 增量同步主进程快照时，保留正在倒计时与 swallowing 卡的本地状态，不重置进度；
 * - 通过 hasActiveTicking() 支持按需启停 rAF，空闲 0 CPU。
 */
export class StagingQueueController {
  private readonly cards = new Map<string, MutableStagingCardState>();

  /** 同步快照中的 confirm-3s 队列，保留正在运行/吸入卡片的本地倒计时状态 */
  public syncFromSnapshot(snapshot: AppStateSnapshot): void {
    const confirmEntries = snapshot.ui.stagingQueue.filter(
      (entry) => entry.mode === "confirm-3s"
    );
    const activeIds = new Set<string>();

    for (const entry of confirmEntries) {
      activeIds.add(entry.ticketId);
      const existing = this.cards.get(entry.ticketId);
      if (existing) {
        continue;
      }
      const initialMs =
        entry.remainingMs > 0
          ? clampRemainingMs(entry.remainingMs)
          : STAGING_DURATION_MS;
      this.cards.set(entry.ticketId, {
        ticketId: entry.ticketId,
        remainingMs: initialMs,
        paused: Boolean(entry.paused),
        swallowing: false,
        progressRatio: clampRatio(initialMs / STAGING_DURATION_MS),
      });
    }

    for (const [ticketId, card] of this.cards.entries()) {
      if (!activeIds.has(ticketId) && !card.swallowing) {
        this.cards.delete(ticketId);
      }
    }
  }

  /** 确保指定 ticketId 存在本地悬停卡状态（供 mailbox:command 立即响应） */
  public ensureCard(
    ticketId: string,
    initialRemainingMs: number = STAGING_DURATION_MS
  ): StagingCardState {
    const existing = this.cards.get(ticketId);
    if (existing) {
      return { ...existing };
    }
    const clampedMs =
      initialRemainingMs > 0
        ? clampRemainingMs(initialRemainingMs)
        : STAGING_DURATION_MS;
    const created: MutableStagingCardState = {
      ticketId,
      remainingMs: clampedMs,
      paused: false,
      swallowing: false,
      progressRatio: clampRatio(clampedMs / STAGING_DURATION_MS),
    };
    this.cards.set(ticketId, created);
    return { ...created };
  }

  /** 切换单卡暂停/恢复状态，返回状态是否发生变化 */
  public setPaused(ticketId: string, paused: boolean): boolean {
    const card = this.cards.get(ticketId);
    if (!card || card.swallowing) {
      return false;
    }
    if (card.paused === paused) {
      return false;
    }
    card.paused = paused;
    return true;
  }

  /**
   * 推进所有运行中悬停卡的倒计时，返回本帧归零需要触发吸入的 ticketId 列表
   * （同时将其标记为 swallowing = true 防止重复触发）
   */
  public tick(deltaMs: number): string[] {
    if (!Number.isFinite(deltaMs) || deltaMs <= 0) {
      return [];
    }
    const expiredIds: string[] = [];
    for (const card of this.cards.values()) {
      if (card.paused || card.swallowing) {
        continue;
      }
      card.remainingMs = Math.max(0, card.remainingMs - deltaMs);
      card.progressRatio = clampRatio(card.remainingMs / STAGING_DURATION_MS);
      if (card.remainingMs <= 0) {
        card.swallowing = true;
        card.progressRatio = 0;
        expiredIds.push(card.ticketId);
      }
    }
    return expiredIds;
  }

  /** 移除指定卡片状态 */
  public remove(ticketId: string): boolean {
    return this.cards.delete(ticketId);
  }

  /** 是否存在未暂停且未进入 swallowing 的卡片（驱动 rAF 按需启停） */
  public hasActiveTicking(): boolean {
    for (const card of this.cards.values()) {
      if (!card.paused && !card.swallowing) {
        return true;
      }
    }
    return false;
  }

  public getCard(ticketId: string): StagingCardState | undefined {
    const card = this.cards.get(ticketId);
    return card ? { ...card } : undefined;
  }

  public getAllCards(): StagingCardState[] {
    return Array.from(this.cards.values(), (card) => ({ ...card }));
  }
}

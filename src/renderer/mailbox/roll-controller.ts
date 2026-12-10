// src/renderer/mailbox/roll-controller.ts

/** 44ms 棘轮步进间隔（拟物 POS / 热敏打印机节奏） */
export const ROLL_STEP_INTERVAL_MS = 44;

/** 每次步进位移 34px */
export const ROLL_STEP_SIZE_PX = 34;

/** 卷回独立步进间隔 28ms（收卷利落不拖沓） */
export const ROLL_CLOSE_STEP_INTERVAL_MS = 28;

/** 卷回单步位移 48px */
export const ROLL_CLOSE_STEP_SIZE_PX = 48;

/** 圆形邮箱拖拽防误触阈值（位移 >= 6px 才进入拖拽并捕获指针） */
export const DRAG_THRESHOLD_PX = 6;

/** 连续长卷视口默认最大高度 */
export const DEFAULT_ROLL_MAX_HEIGHT_PX = 415;

/** 连续长卷最小展开高度 */
export const MIN_ROLL_HEIGHT_PX = 96;

export type RollPhase = "closed" | "opening" | "open" | "closing";

export interface RollStepFrame {
  readonly currentHeightPx: number;
  readonly targetHeightPx: number;
  readonly translateYPx: number;
  readonly animGen: number;
}

export interface RollStepperCallbacks {
  readonly onStep?: (frame: RollStepFrame) => void;
  readonly onStepTick?: () => void;
  readonly onOpenComplete?: (animGen: number) => void;
  readonly onCloseStart?: (animGen: number) => void;
  readonly onCloseComplete?: (animGen: number) => void;
}

export interface RollStepperOptions {
  readonly stepIntervalMs?: number;
  readonly stepSizePx?: number;
  readonly closeStepIntervalMs?: number;
  readonly closeStepSizePx?: number;
  readonly callbacks?: RollStepperCallbacks;
}

/**
 * 计算长卷展开初始位移：
 * - 常规向下吐纸（spitUp = false）：-targetHeightPx -> 0
 * - 底部向上反吐（spitUp = true）：+targetHeightPx -> 0
 */
export function computeInitialRollTranslateY(
  targetHeightPx: number,
  spitUp: boolean
): number {
  const safeHeight = Math.max(
    0,
    Number.isFinite(targetHeightPx) ? Math.round(targetHeightPx) : 0
  );
  if (safeHeight === 0) {
    return 0;
  }
  return spitUp ? safeHeight : -safeHeight;
}

/**
 * 脱离浏览器 DOM 可单测的 44ms / 34px 棘轮步进吐纸与卷回控制器。
 * 每次 open/close 递增 animGen 并立即清理旧定时器，防止快速连续点击产生竞态卡死。
 */
export class RollStepperController {
  private readonly stepIntervalMs: number;
  private readonly stepSizePx: number;
  private readonly closeStepIntervalMs: number;
  private readonly closeStepSizePx: number;
  private readonly callbacks: RollStepperCallbacks;

  private phase: RollPhase = "closed";
  private animGen = 0;
  private currentHeightPx = 0;
  private targetHeightPx = 0;
  private spitUp = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private disposed = false;

  constructor(options: RollStepperOptions = {}) {
    this.stepIntervalMs =
      typeof options.stepIntervalMs === "number" &&
      Number.isFinite(options.stepIntervalMs) &&
      options.stepIntervalMs > 0
        ? options.stepIntervalMs
        : ROLL_STEP_INTERVAL_MS;
    this.stepSizePx =
      typeof options.stepSizePx === "number" &&
      Number.isFinite(options.stepSizePx) &&
      options.stepSizePx > 0
        ? options.stepSizePx
        : ROLL_STEP_SIZE_PX;
    this.closeStepIntervalMs =
      typeof options.closeStepIntervalMs === "number" &&
      Number.isFinite(options.closeStepIntervalMs) &&
      options.closeStepIntervalMs > 0
        ? options.closeStepIntervalMs
        : ROLL_CLOSE_STEP_INTERVAL_MS;
    this.closeStepSizePx =
      typeof options.closeStepSizePx === "number" &&
      Number.isFinite(options.closeStepSizePx) &&
      options.closeStepSizePx > 0
        ? options.closeStepSizePx
        : ROLL_CLOSE_STEP_SIZE_PX;
    this.callbacks = options.callbacks ?? {};
  }

  public getPhase(): RollPhase {
    return this.phase;
  }

  public getAnimGen(): number {
    return this.animGen;
  }

  public getCurrentHeightPx(): number {
    return this.currentHeightPx;
  }

  public getTargetHeightPx(): number {
    return this.targetHeightPx;
  }

  public setSpitUp(spitUp: boolean): void {
    this.spitUp = Boolean(spitUp);
  }

  public isSpitUp(): boolean {
    return this.spitUp;
  }

  public isExpanded(): boolean {
    return this.phase === "opening" || this.phase === "open";
  }

  public hasActiveTimer(): boolean {
    return this.timer !== null;
  }

  public resetToClosed(): number {
    this.animGen += 1;
    this.clearTimer();
    this.phase = "closed";
    this.currentHeightPx = 0;
    this.targetHeightPx = 0;
    return this.animGen;
  }

  /**
   * 从 0px 向上/向下步进吐纸至 targetHeightPx：
   * - spitUp === false：每 stepIntervalMs (44ms) 推进 +stepSizePx (34px)，translateY = curH - targetH（-targetH -> 0）
   * - spitUp === true：每 stepIntervalMs (44ms) 推进 +stepSizePx (34px)，translateY = targetH - curH（+targetH -> 0）
   */
  public open(
    targetHeightPx: number,
    options?: { spitUp?: boolean }
  ): number {
    if (this.disposed) {
      return this.animGen;
    }

    if (typeof options?.spitUp === "boolean") {
      this.spitUp = options.spitUp;
    }

    this.clearTimer();
    this.animGen += 1;
    const expectedGen = this.animGen;
    const spitUp = this.spitUp;

    const safeTarget = Math.max(
      1,
      Math.round(
        Number.isFinite(targetHeightPx) && targetHeightPx > 0
          ? targetHeightPx
          : MIN_ROLL_HEIGHT_PX
      )
    );

    this.phase = "opening";
    this.currentHeightPx = 0;
    this.targetHeightPx = safeTarget;

    this.timer = setInterval(() => {
      if (this.disposed || this.animGen !== expectedGen) {
        this.clearTimer();
        return;
      }

      this.currentHeightPx = Math.min(
        safeTarget,
        this.currentHeightPx + this.stepSizePx
      );
      const translateYPx = spitUp
        ? safeTarget - this.currentHeightPx
        : this.currentHeightPx - safeTarget;

      this.callbacks.onStep?.({
        currentHeightPx: this.currentHeightPx,
        targetHeightPx: safeTarget,
        translateYPx,
        animGen: expectedGen,
      });
      this.callbacks.onStepTick?.();

      if (this.currentHeightPx >= safeTarget) {
        this.clearTimer();
        this.phase = "open";
        this.callbacks.onOpenComplete?.(expectedGen);
      }
    }, this.stepIntervalMs);

    return expectedGen;
  }

  /**
   * 从当前高度反向步进卷回至 0px：
   * - spitUp === false：每 closeStepIntervalMs (28ms) 退回 -closeStepSizePx (48px)，translateY = curH - startH（0 -> -startH）
   * - spitUp === true：每 closeStepIntervalMs (28ms) 退回 -closeStepSizePx (48px)，translateY = startH - curH（0 -> +startH）
   * - 卷回起点单次触发 onCloseStart，步进循环内不再触发 onStepTick
   */
  public close(
    startHeightPx?: number,
    options?: { spitUp?: boolean }
  ): number {
    if (this.disposed) {
      return this.animGen;
    }

    if (typeof options?.spitUp === "boolean") {
      this.spitUp = options.spitUp;
    }

    this.clearTimer();
    this.animGen += 1;
    const expectedGen = this.animGen;
    const spitUp = this.spitUp;

    const resolvedStart =
      typeof startHeightPx === "number" &&
      Number.isFinite(startHeightPx) &&
      startHeightPx > 0
        ? Math.round(startHeightPx)
        : this.currentHeightPx > 0
          ? this.currentHeightPx
          : this.targetHeightPx;

    if (resolvedStart <= 0) {
      this.phase = "closed";
      this.currentHeightPx = 0;
      this.targetHeightPx = 0;
      this.callbacks.onCloseComplete?.(expectedGen);
      return expectedGen;
    }

    this.phase = "closing";
    this.currentHeightPx = resolvedStart;
    this.targetHeightPx = resolvedStart;
    this.callbacks.onCloseStart?.(expectedGen);

    this.timer = setInterval(() => {
      if (this.disposed || this.animGen !== expectedGen) {
        this.clearTimer();
        return;
      }

      this.currentHeightPx = Math.max(
        0,
        this.currentHeightPx - this.closeStepSizePx
      );
      const translateYPx = spitUp
        ? resolvedStart - this.currentHeightPx
        : this.currentHeightPx - resolvedStart;

      this.callbacks.onStep?.({
        currentHeightPx: this.currentHeightPx,
        targetHeightPx: resolvedStart,
        translateYPx,
        animGen: expectedGen,
      });

      if (this.currentHeightPx <= 0) {
        this.clearTimer();
        this.phase = "closed";
        this.targetHeightPx = 0;
        this.callbacks.onCloseComplete?.(expectedGen);
      }
    }, this.closeStepIntervalMs);

    return expectedGen;
  }

  public cancel(): void {
    this.animGen += 1;
    this.clearTimer();
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.cancel();
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

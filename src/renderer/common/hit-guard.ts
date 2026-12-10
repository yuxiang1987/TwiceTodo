// src/renderer/common/hit-guard.ts
import type { ReceiptBridge, WindowId } from "../../shared/ipc-types";

export interface HitRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export interface RectLike {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

export interface HitTargetElement {
  getBoundingClientRect(): RectLike;
  readonly isConnected?: boolean;
}

export interface ResizeObserverLike {
  observe(target: HitTargetElement): void;
  unobserve(target: HitTargetElement): void;
  disconnect(): void;
}

export interface PointerCoordinateEvent {
  readonly clientX: number;
  readonly clientY: number;
}

export interface HitGuardEventTarget {
  addEventListener(type: string, listener: (event: unknown) => void): void;
  removeEventListener(type: string, listener: (event: unknown) => void): void;
}

export interface HitGuardOptions {
  win: WindowId;
  bridge: Pick<ReceiptBridge, "send">;
  targets?: Iterable<HitTargetElement>;
  getTargets?: () => Iterable<HitTargetElement>;
  eventTarget?: HitGuardEventTarget;
  createResizeObserver?: (callback: () => void) => ResizeObserverLike;
  /** 窗口唤起后的穿透初态，默认 true（与 WindowManager.showWindow 对齐） */
  initialIgnore?: boolean;
}

/**
 * 纯数值 AABB 碰撞判定（严禁调用 elementFromPoint）
 */
export function hitTestRects(
  x: number,
  y: number,
  rects: readonly HitRect[]
): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return false;
  }
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    if (!r) continue;
    if (r.right <= r.left || r.bottom <= r.top) continue;
    if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
      return true;
    }
  }
  return false;
}

function isElementVisible(target: HitTargetElement): boolean {
  if (target.isConnected === false) {
    return false;
  }
  if (
    typeof Element !== "undefined" &&
    typeof getComputedStyle === "function" &&
    target instanceof Element
  ) {
    const style = getComputedStyle(target);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      style.pointerEvents === "none"
    ) {
      return false;
    }
  }
  return true;
}

function createDefaultResizeObserver(
  callback: () => void
): ResizeObserverLike | null {
  if (typeof ResizeObserver === "undefined") {
    return null;
  }
  const ro = new ResizeObserver(() => {
    callback();
  });
  return {
    observe(target: HitTargetElement): void {
      if (typeof Element !== "undefined" && target instanceof Element) {
        ro.observe(target);
      }
    },
    unobserve(target: HitTargetElement): void {
      if (typeof Element !== "undefined" && target instanceof Element) {
        ro.unobserve(target);
      }
    },
    disconnect(): void {
      ro.disconnect();
    },
  };
}

function isPointerCoordinateEvent(value: unknown): value is PointerCoordinateEvent {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate["clientX"] === "number" &&
    typeof candidate["clientY"] === "number"
  );
}

/**
 * 渲染层像素级动态鼠标穿透守卫（TDD §2.3）：
 * - ResizeObserver 缓存可见实体 AABB HitRect[]，严禁在 mousemove 中调用 elementFromPoint；
 * - 仅在布尔穿透状态翻转时发送去重 IPC；
 * - 拖拽期间锁定 ignore = false，pointerup / pointercancel 自动释放并重评估；
 * - 严禁 blur 时无条件穿透：指针仍在实体 HitRect 内或处于拖拽态时必须保持捕获。
 */
export class HitGuard {
  private readonly win: WindowId;
  private readonly bridge: Pick<ReceiptBridge, "send">;
  private readonly eventTarget: HitGuardEventTarget | null;
  private readonly resizeObserverFactory:
    | ((callback: () => void) => ResizeObserverLike)
    | undefined;

  private getTargetsFn: (() => Iterable<HitTargetElement>) | undefined;
  private explicitTargets: HitTargetElement[] = [];
  private observedTargets = new Set<HitTargetElement>();
  private resizeObserver: ResizeObserverLike | null = null;

  private cachedRects: HitRect[] = [];
  private lastIgnoreState: boolean;
  private isDragging = false;
  private lastPointer: { x: number; y: number } | null = null;
  private attached = false;
  private disposed = false;

  private readonly handleMouseMove: (event: unknown) => void;
  private readonly handlePointerUp: (event: unknown) => void;
  private readonly handlePointerCancel: (event: unknown) => void;
  private readonly handleBlur: (event: unknown) => void;
  private readonly handleMouseLeave: (event: unknown) => void;
  private readonly handleViewportChange: (event: unknown) => void;

  constructor(options: HitGuardOptions) {
    this.win = options.win;
    this.bridge = options.bridge;
    this.eventTarget =
      options.eventTarget ??
      (typeof window !== "undefined"
        ? (window as unknown as HitGuardEventTarget)
        : null);
    this.resizeObserverFactory = options.createResizeObserver;
    this.getTargetsFn = options.getTargets;
    if (options.targets) {
      this.explicitTargets = Array.from(options.targets);
    }
    this.lastIgnoreState = options.initialIgnore ?? true;

    this.handleMouseMove = (event: unknown) => {
      if (!isPointerCoordinateEvent(event)) return;
      this.lastPointer = { x: event.clientX, y: event.clientY };
      this.evaluatePointer(event.clientX, event.clientY);
    };

    this.handlePointerUp = (event: unknown) => {
      if (isPointerCoordinateEvent(event)) {
        this.lastPointer = { x: event.clientX, y: event.clientY };
      }
      if (this.isDragging) {
        this.setDragging(false);
      }
    };

    this.handlePointerCancel = (event: unknown) => {
      if (isPointerCoordinateEvent(event)) {
        this.lastPointer = { x: event.clientX, y: event.clientY };
      }
      if (this.isDragging) {
        this.setDragging(false);
      }
    };

    this.handleBlur = () => {
      // 严禁在 blur 时无条件穿透：拖拽中或指针仍停留在实体 HitRect 内必须维持捕获
      if (this.isDragging) {
        return;
      }
      if (
        this.lastPointer !== null &&
        hitTestRects(this.lastPointer.x, this.lastPointer.y, this.cachedRects)
      ) {
        this.applyIgnoreState(false);
        return;
      }
      this.applyIgnoreState(true);
    };

    this.handleMouseLeave = () => {
      this.lastPointer = null;
      if (!this.isDragging) {
        this.applyIgnoreState(true);
      }
    };

    this.handleViewportChange = () => {
      this.refreshRects();
      if (!this.isDragging && this.lastPointer !== null) {
        this.evaluatePointer(this.lastPointer.x, this.lastPointer.y);
      }
    };
  }

  /** 绑定事件与 ResizeObserver，并执行首次 HitRect 缓存采样 */
  public attach(): void {
    if (this.disposed || this.attached) {
      return;
    }
    this.attached = true;

    if (this.eventTarget) {
      this.eventTarget.addEventListener("mousemove", this.handleMouseMove);
      this.eventTarget.addEventListener("pointerup", this.handlePointerUp);
      this.eventTarget.addEventListener("pointercancel", this.handlePointerCancel);
      this.eventTarget.addEventListener("blur", this.handleBlur);
      this.eventTarget.addEventListener("mouseleave", this.handleMouseLeave);
      this.eventTarget.addEventListener("resize", this.handleViewportChange);
      this.eventTarget.addEventListener("animationend", this.handleViewportChange);
      this.eventTarget.addEventListener("transitionend", this.handleViewportChange);
    }

    this.resizeObserver = this.resizeObserverFactory
      ? this.resizeObserverFactory(() => {
          this.refreshRects();
          if (!this.isDragging && this.lastPointer !== null) {
            this.evaluatePointer(this.lastPointer.x, this.lastPointer.y);
          }
        })
      : createDefaultResizeObserver(() => {
          this.refreshRects();
          if (!this.isDragging && this.lastPointer !== null) {
            this.evaluatePointer(this.lastPointer.x, this.lastPointer.y);
          }
        });

    this.syncObservedTargets();
    this.refreshRects();
  }

  /** 动态更新受守卫保护的实体 DOM 元素列表并刷新 AABB 缓存 */
  public setTargets(targets: Iterable<HitTargetElement>): void {
    if (this.disposed) {
      return;
    }
    this.getTargetsFn = undefined;
    this.explicitTargets = Array.from(targets);
    this.syncObservedTargets();
    this.refreshRects();
    if (!this.isDragging && this.lastPointer !== null) {
      this.evaluatePointer(this.lastPointer.x, this.lastPointer.y);
    }
  }

  /** 重新采样所有可见实体元素的 AABB 矩形（自动过滤零尺寸与不可见节点） */
  public refreshRects(): readonly HitRect[] {
    if (this.disposed) {
      return [];
    }

    const targets = this.resolveCurrentTargets();
    if (this.getTargetsFn) {
      this.syncObservedTargets(targets);
    }

    const nextRects: HitRect[] = [];
    for (const el of targets) {
      if (!isElementVisible(el)) {
        continue;
      }
      const rect = el.getBoundingClientRect();
      if (
        !Number.isFinite(rect.width) ||
        !Number.isFinite(rect.height) ||
        rect.width <= 0 ||
        rect.height <= 0 ||
        rect.right <= rect.left ||
        rect.bottom <= rect.top
      ) {
        continue;
      }
      nextRects.push({
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
      });
    }

    this.cachedRects = nextRects;
    return this.cachedRects;
  }

  /** 拖拽锁定开关：拖拽期间强制关闭穿透，释放后立即按最新坐标重评估 */
  public setDragging(dragging: boolean): void {
    if (this.disposed) {
      return;
    }
    this.isDragging = dragging;
    if (dragging) {
      this.applyIgnoreState(false);
      return;
    }
    if (this.lastPointer !== null) {
      this.evaluatePointer(this.lastPointer.x, this.lastPointer.y);
    } else {
      this.applyIgnoreState(true);
    }
  }

  /**
   * 窗口隐藏并重新唤起时复位本地穿透去重状态与指针/拖拽残留，
   * 避免 lastIgnoreState 与主进程 showWindow 初态失步导致首次移入漏发 IPC。
   */
  public resetState(initialIgnore = true): void {
    if (this.disposed) {
      return;
    }
    this.lastIgnoreState = initialIgnore;
    this.lastPointer = null;
    this.isDragging = false;
  }

  public getRects(): readonly HitRect[] {
    return this.cachedRects;
  }

  public getLastIgnoreState(): boolean {
    return this.lastIgnoreState;
  }

  public getIsDragging(): boolean {
    return this.isDragging;
  }

  /** 解绑所有监听与 ResizeObserver（可重新 attach） */
  public detach(): void {
    if (!this.attached) {
      return;
    }
    this.attached = false;

    if (this.eventTarget) {
      this.eventTarget.removeEventListener("mousemove", this.handleMouseMove);
      this.eventTarget.removeEventListener("pointerup", this.handlePointerUp);
      this.eventTarget.removeEventListener("pointercancel", this.handlePointerCancel);
      this.eventTarget.removeEventListener("blur", this.handleBlur);
      this.eventTarget.removeEventListener("mouseleave", this.handleMouseLeave);
      this.eventTarget.removeEventListener("resize", this.handleViewportChange);
      this.eventTarget.removeEventListener("animationend", this.handleViewportChange);
      this.eventTarget.removeEventListener("transitionend", this.handleViewportChange);
    }

    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    this.observedTargets.clear();
    this.lastPointer = null;
    this.isDragging = false;
  }

  /** 彻底销毁实例并释放全部引用 */
  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.detach();
    this.disposed = true;
    this.cachedRects = [];
    this.explicitTargets = [];
    this.getTargetsFn = undefined;
    this.lastPointer = null;
    this.isDragging = false;
  }

  private resolveCurrentTargets(): HitTargetElement[] {
    if (this.getTargetsFn) {
      return Array.from(this.getTargetsFn());
    }
    return this.explicitTargets;
  }

  private syncObservedTargets(preResolved?: readonly HitTargetElement[]): void {
    if (!this.resizeObserver) {
      return;
    }
    const current = new Set<HitTargetElement>(
      preResolved ?? this.resolveCurrentTargets()
    );

    for (const oldTarget of this.observedTargets) {
      if (!current.has(oldTarget)) {
        this.resizeObserver.unobserve(oldTarget);
        this.observedTargets.delete(oldTarget);
      }
    }

    for (const nextTarget of current) {
      if (!this.observedTargets.has(nextTarget)) {
        this.resizeObserver.observe(nextTarget);
        this.observedTargets.add(nextTarget);
      }
    }
  }

  private evaluatePointer(x: number, y: number): void {
    const wantCapture =
      this.isDragging || hitTestRects(x, y, this.cachedRects);
    this.applyIgnoreState(!wantCapture);
  }

  private applyIgnoreState(wantIgnore: boolean): void {
    if (wantIgnore === this.lastIgnoreState) {
      return;
    }
    this.lastIgnoreState = wantIgnore;
    this.bridge.send("window:set-mouse-ignore", {
      win: this.win,
      ignore: wantIgnore,
    });
  }
}

export function createHitGuard(options: HitGuardOptions): HitGuard {
  return new HitGuard(options);
}

// src/renderer/fx/index.ts
import type { FlightPayload, ScreenPoint } from "../../shared/ipc-types";
import {
  CRUMPLE_TARGET_DIAMETER_PX,
  TEAR_FLIGHT_DURATION_MS,
  TOSS_FLIGHT_DURATION_MS,
  makeCreaseBackground,
  sampleCrumpleTossPose,
  sampleTearFlightPose,
} from "../common/paper-fx";

export interface FxFlightBridge {
  send(channel: "fx:flight-done", payload: { flightId: string }): void;
}

export type FxFlightRunner = (
  payload: FlightPayload,
  signal?: AbortSignal
) => Promise<void>;

export interface FxFlightQueueOptions {
  readonly bridge: FxFlightBridge;
  readonly runner: FxFlightRunner;
}

const MAX_COMPLETED_FLIGHTS = 200;

/**
 * 跨窗口飞行特效队列控制器：
 * - 跟踪并发活跃 flightId，支持多张小票/纸团并行飞行；
 * - 无论动画正常完成、异常抛出或控制器 dispose，均在 finally 中可靠发送且仅发送一次 `fx:flight-done`，绝不卡死队列。
 */
export class FxFlightQueueController {
  private readonly bridge: FxFlightBridge;
  private readonly runner: FxFlightRunner;
  private readonly activeFlights = new Set<string>();
  private readonly completedFlights = new Set<string>();
  private readonly abortController: AbortController | null =
    typeof AbortController === "function" ? new AbortController() : null;
  private disposed = false;

  constructor(options: FxFlightQueueOptions) {
    this.bridge = options.bridge;
    this.runner = options.runner;
  }

  getActiveCount(): number {
    return this.activeFlights.size;
  }

  hasActive(flightId: string): boolean {
    return this.activeFlights.has(flightId);
  }

  isDisposed(): boolean {
    return this.disposed;
  }

  private completeFlight(flightId: string): void {
    this.activeFlights.delete(flightId);
    if (this.completedFlights.has(flightId)) {
      return;
    }
    this.completedFlights.add(flightId);
    while (this.completedFlights.size > MAX_COMPLETED_FLIGHTS) {
      const oldest = this.completedFlights.values().next().value;
      if (oldest === undefined) {
        break;
      }
      this.completedFlights.delete(oldest);
    }
    try {
      this.bridge.send("fx:flight-done", { flightId });
    } catch {
      // 静默兜底：防止主进程窗口销毁时 IPC 异常影响其他并发飞行任务
    }
  }

  async enqueue(payload: FlightPayload): Promise<void> {
    const flightId = payload.flightId;
    if (
      this.disposed ||
      !flightId ||
      this.activeFlights.has(flightId) ||
      this.completedFlights.has(flightId)
    ) {
      return;
    }

    this.activeFlights.add(flightId);
    try {
      await this.runner(payload, this.abortController?.signal);
    } catch {
      // 动画异常不阻塞队列，统一在 finally 中发送回执
    } finally {
      this.completeFlight(flightId);
    }
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    try {
      this.abortController?.abort();
    } catch {
      // 静默兜底
    }
    const pendingIds = [...this.activeFlights];
    for (const flightId of pendingIds) {
      this.completeFlight(flightId);
    }
  }
}

const TEAR_GHOST_WIDTH = 264;
const TEAR_GHOST_HEIGHT = 112;
const TOSS_LIFT_PX = 40;

function toLocalPoint(point: ScreenPoint, origin: ScreenPoint): ScreenPoint {
  return {
    x: point.x - origin.x,
    y: point.y - origin.y,
  };
}

function createTearGhostElement(
  payload: FlightPayload,
  doc: Document
): HTMLDivElement {
  const ghost = doc.createElement("div");
  ghost.className = "fx-tear-ghost";
  ghost.setAttribute("data-paper", payload.paperTheme);
  ghost.setAttribute("data-flight-id", payload.flightId);

  const head = doc.createElement("div");
  head.className = "fx-tear-ghost-head";

  const label = doc.createElement("span");
  label.textContent = "RECEIPT";
  const tag = doc.createElement("span");
  tag.textContent = "DELIVERING";
  head.append(label, tag);

  const lines = doc.createElement("div");
  lines.className = "fx-tear-ghost-lines";
  for (let i = 0; i < 3; i += 1) {
    const line = doc.createElement("div");
    line.className = i === 2 ? "fx-tear-ghost-line short" : "fx-tear-ghost-line";
    lines.appendChild(line);
  }

  ghost.append(head, lines);
  return ghost;
}

function createPaperBallElement(
  payload: FlightPayload,
  doc: Document
): HTMLDivElement {
  const ball = doc.createElement("div");
  ball.className = "fx-paper-ball";
  ball.setAttribute("data-paper", payload.paperTheme);
  ball.setAttribute("data-flight-id", payload.flightId);

  const crease = doc.createElement("div");
  crease.className = "crease-layer";
  crease.setAttribute("aria-hidden", "true");
  crease.style.backgroundImage = makeCreaseBackground(16);
  ball.appendChild(crease);

  return ball;
}

function poseToTransform(
  x: number,
  y: number,
  halfW: number,
  halfH: number,
  rotateDeg: number,
  scale: number
): string {
  return `translate3d(${(x - halfW).toFixed(2)}px, ${(y - halfH).toFixed(2)}px, 0) rotate(${rotateDeg.toFixed(2)}deg) scale(${scale.toFixed(3)})`;
}

async function awaitTrackedAnimation(
  anim: Animation | null | undefined,
  activeAnimations: Set<Animation>,
  signal?: AbortSignal
): Promise<void> {
  if (!anim) {
    return;
  }
  activeAnimations.add(anim);
  const cancelAnim = () => {
    try {
      if (typeof anim.cancel === "function") {
        anim.cancel();
      }
    } catch {
      // 静默兜底
    }
  };

  if (signal?.aborted) {
    cancelAnim();
    activeAnimations.delete(anim);
    return;
  }

  signal?.addEventListener("abort", cancelAnim, { once: true });
  try {
    if (anim.finished && typeof anim.finished.then === "function") {
      await anim.finished;
    }
  } catch {
    // 动画被 cancel/abort 时静默收口
  } finally {
    signal?.removeEventListener("abort", cancelAnim);
    activeAnimations.delete(anim);
  }
}

async function runTearFlightAnimation(
  el: HTMLElement,
  from: ScreenPoint,
  to: ScreenPoint,
  activeAnimations: Set<Animation>,
  signal?: AbortSignal
): Promise<void> {
  if (signal?.aborted) {
    return;
  }
  const halfW = TEAR_GHOST_WIDTH / 2;
  const halfH = TEAR_GHOST_HEIGHT / 2;
  const p0 = sampleTearFlightPose(from, to, 0);
  const pMid = sampleTearFlightPose(from, to, 0.5);
  const pEnd = sampleTearFlightPose(from, to, 1);

  const keyframes: Keyframe[] = [
    {
      offset: 0,
      transform: poseToTransform(p0.x, p0.y, halfW, halfH, p0.rotateDeg, p0.scale),
      opacity: p0.opacity,
    },
    {
      offset: 0.5,
      transform: poseToTransform(pMid.x, pMid.y, halfW, halfH, pMid.rotateDeg, pMid.scale),
      opacity: pMid.opacity,
    },
    {
      offset: 1,
      transform: poseToTransform(pEnd.x, pEnd.y, halfW, halfH, pEnd.rotateDeg, pEnd.scale),
      opacity: pEnd.opacity,
    },
  ];

  if (typeof el.animate === "function") {
    const anim = el.animate(keyframes, {
      duration: TEAR_FLIGHT_DURATION_MS,
      easing: "cubic-bezier(0.22, 1, 0.36, 1)",
      fill: "forwards",
    });
    await awaitTrackedAnimation(anim, activeAnimations, signal);
    return;
  }

  if (el.style) {
    el.style.transform = poseToTransform(
      pEnd.x,
      pEnd.y,
      halfW,
      halfH,
      pEnd.rotateDeg,
      pEnd.scale
    );
    el.style.opacity = String(pEnd.opacity);
  }
}

async function runCrumpleTossAnimation(
  el: HTMLElement,
  from: ScreenPoint,
  to: ScreenPoint,
  activeAnimations: Set<Animation>,
  signal?: AbortSignal
): Promise<void> {
  if (signal?.aborted) {
    return;
  }
  const half = CRUMPLE_TARGET_DIAMETER_PX / 2;
  const steps = 16;
  const keyframes: Keyframe[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const pose = sampleCrumpleTossPose(from, to, t, TOSS_LIFT_PX, 1);
    keyframes.push({
      offset: t,
      transform: poseToTransform(
        pose.x,
        pose.y,
        half,
        half,
        pose.rotateDeg,
        pose.scale
      ),
      opacity: pose.opacity,
    });
  }

  if (typeof el.animate === "function") {
    const anim = el.animate(keyframes, {
      duration: TOSS_FLIGHT_DURATION_MS,
      easing: "linear",
      fill: "forwards",
    });
    await awaitTrackedAnimation(anim, activeAnimations, signal);
    return;
  }

  const endPose = sampleCrumpleTossPose(from, to, 1, TOSS_LIFT_PX, 1);
  if (el.style) {
    el.style.transform = poseToTransform(
      endPose.x,
      endPose.y,
      half,
      half,
      endPose.rotateDeg,
      endPose.scale
    );
    el.style.opacity = String(endPose.opacity);
  }
}

function removeGhostNode(ghost: HTMLElement): void {
  if (typeof ghost.remove === "function") {
    ghost.remove();
  } else if (ghost.parentNode && typeof ghost.parentNode.removeChild === "function") {
    ghost.parentNode.removeChild(ghost);
  }
}

/**
 * 创建 DOM 飞行动画执行器：追踪活跃 WAAPI 动画与幽灵节点，无论成功、异常或 abort/dispose，均取消动画并清理幽灵节点。
 */
export function createDomFlightRunner(
  stageEl: HTMLElement,
  doc: Document = document
): FxFlightRunner {
  const activeAnimations = new Set<Animation>();
  const activeGhosts = new Set<HTMLElement>();

  return async (payload: FlightPayload, signal?: AbortSignal): Promise<void> => {
    if (signal?.aborted) {
      return;
    }
    const from = toLocalPoint(payload.fromScreen, payload.displayOrigin);
    const to = toLocalPoint(payload.toScreen, payload.displayOrigin);

    const ghost =
      payload.kind === "crumple-to-done"
        ? createPaperBallElement(payload, doc)
        : createTearGhostElement(payload, doc);

    const cleanupGhost = () => {
      if (activeGhosts.delete(ghost)) {
        removeGhostNode(ghost);
      }
    };

    activeGhosts.add(ghost);
    stageEl.appendChild(ghost);
    signal?.addEventListener("abort", cleanupGhost, { once: true });

    try {
      if (payload.kind === "crumple-to-done") {
        await runCrumpleTossAnimation(ghost, from, to, activeAnimations, signal);
      } else {
        await runTearFlightAnimation(ghost, from, to, activeAnimations, signal);
      }
    } finally {
      signal?.removeEventListener("abort", cleanupGhost);
      cleanupGhost();
    }
  };
}

function bootstrapFxWindow(): void {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return;
  }

  document.documentElement.dataset.window = "fx";
  const stageEl = document.getElementById("fxStage");
  const bridge = window.receiptBridge;
  if (!stageEl || !bridge) {
    return;
  }

  const controller = new FxFlightQueueController({
    bridge,
    runner: createDomFlightRunner(stageEl, document),
  });

  const unsubscribe = bridge.on("fx:play-flight", (payload) => {
    void controller.enqueue(payload);
  });

  window.addEventListener("beforeunload", () => {
    unsubscribe();
    controller.dispose();
  });
}

bootstrapFxWindow();

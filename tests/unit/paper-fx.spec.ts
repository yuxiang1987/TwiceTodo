// tests/unit/paper-fx.spec.ts
import { describe, expect, it, vi } from "vitest";
import type { FlightPayload } from "../../src/shared/ipc-types";
import {
  CRUMPLE_DURATION_MS,
  CRUMPLE_POLYGON_VERTICES,
  CRUMPLE_TARGET_DIAMETER_PX,
  DUE_RING_DURATION_MS,
  DUE_SPIT_DURATION_MS,
  MAILBOX_AUTO_HIDE_AFTER_DONE_MS,
  ORB_SWALLOW_BOUNCE_MS,
  STAMP_HOLD_TOTAL_MS,
  STAMP_SLAM_DURATION_MS,
  TEAR_FLIGHT_DURATION_MS,
  TOSS_FLIGHT_DURATION_MS,
  animateTossToTarget,
  ballPoints,
  interpolateMidPoints,
  makeCreaseBackground,
  rectPoints,
  runCrumpleAnimation,
  sampleCrumpleTossPose,
  sampleQuadraticBezier,
  sampleTearFlightPose,
  toCssPolygon,
  type Point2D,
} from "../../src/renderer/common/paper-fx";
import {
  createSoundEngine,
  type AudioBufferLike,
  type AudioBufferSourceNodeLike,
  type AudioContextLike,
  type AudioNodeLike,
  type AudioParamLike,
  type BiquadFilterNodeLike,
  type GainNodeLike,
  type OscillatorNodeLike,
} from "../../src/renderer/common/sound";
import { FxFlightQueueController } from "../../src/renderer/fx/index";

function createSeededRandom(seed = 42): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function polarAngle(pt: Point2D, cx: number, cy: number): number {
  const angle = Math.atan2(pt[1] - cy, pt[0] - cx);
  return angle < -1e-9 ? angle + Math.PI * 2 : Math.abs(angle) < 1e-9 ? 0 : angle;
}

interface MockStyle {
  visibility: string;
  backgroundImage: string;
  clipPath: string;
  transform: string;
  filter: string;
  opacity: string;
  [key: string]: string;
}

function createMockElement(
  rect = { left: 100, top: 80, width: 264, height: 160 },
  ownerDoc?: unknown
): HTMLElement & {
  style: MockStyle;
  childrenList: HTMLElement[];
  animateCalls: Array<{ keyframes: Keyframe[]; options?: KeyframeAnimationOptions }>;
} {
  const childrenList: HTMLElement[] = [];
  const animateCalls: Array<{
    keyframes: Keyframe[];
    options?: KeyframeAnimationOptions;
  }> = [];

  const el = {
    className: "",
    textContent: "NO.001\n# Test Receipt",
    style: {
      visibility: "visible",
      backgroundImage: "",
      clipPath: "",
      transform: "",
      filter: "",
      opacity: "1",
    } as MockStyle,
    ownerDocument: ownerDoc ?? null,
    childrenList,
    animateCalls,
    getBoundingClientRect: () => ({
      ...rect,
      right: rect.left + rect.width,
      bottom: rect.top + rect.height,
      x: rect.left,
      y: rect.top,
      toJSON: () => rect,
    }),
    querySelector: (selector: string) => {
      if (selector === ".crease-layer") {
        return childrenList.find((c) => c.className === "crease-layer") ?? null;
      }
      return null;
    },
    setAttribute: () => {},
    appendChild: (child: HTMLElement) => {
      childrenList.push(child);
      return child;
    },
    animate: (keyframes: Keyframe[], options?: KeyframeAnimationOptions) => {
      animateCalls.push({
        keyframes,
        ...(options !== undefined ? { options } : {}),
      });
      return {
        finished: Promise.resolve(),
      } as unknown as Animation;
    },
  };

  return el as unknown as HTMLElement & {
    style: MockStyle;
    childrenList: HTMLElement[];
    animateCalls: Array<{ keyframes: Keyframe[]; options?: KeyframeAnimationOptions }>;
  };
}

function createMockWebGL2Env(options?: { failCompile?: boolean }) {
  const gl = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    ARRAY_BUFFER: 0x8892,
    STATIC_DRAW: 0x88e4,
    FLOAT: 0x1406,
    TEXTURE_2D: 0x0de1,
    RGBA: 0x1908,
    UNSIGNED_BYTE: 0x1401,
    TEXTURE_MIN_FILTER: 0x2801,
    LINEAR_MIPMAP_LINEAR: 0x2703,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    CLAMP_TO_EDGE: 0x812f,
    DEPTH_TEST: 0x0b71,
    COLOR_BUFFER_BIT: 0x4000,
    DEPTH_BUFFER_BIT: 0x0100,
    TRIANGLES: 0x0004,
    createShader: vi.fn((type: number) => ({ kind: "shader", type })),
    shaderSource: vi.fn(),
    compileShader: vi.fn(),
    getShaderParameter: vi.fn(() => !options?.failCompile),
    getShaderInfoLog: vi.fn(() => "mock compile error"),
    createProgram: vi.fn(() => ({ kind: "program" })),
    attachShader: vi.fn(),
    linkProgram: vi.fn(),
    getProgramParameter: vi.fn(() => true),
    getProgramInfoLog: vi.fn(() => ""),
    useProgram: vi.fn(),
    createBuffer: vi.fn(() => ({ kind: "buffer" })),
    bindBuffer: vi.fn(),
    bufferData: vi.fn(),
    getAttribLocation: vi.fn(() => 0),
    enableVertexAttribArray: vi.fn(),
    vertexAttribPointer: vi.fn(),
    createTexture: vi.fn(() => ({ kind: "texture" })),
    bindTexture: vi.fn(),
    texImage2D: vi.fn(),
    generateMipmap: vi.fn(),
    texParameteri: vi.fn(),
    getUniformLocation: vi.fn((_p: unknown, name: string) => ({ uniform: name })),
    uniform2f: vi.fn(),
    uniform1f: vi.fn(),
    uniform1i: vi.fn(),
    uniformMatrix4fv: vi.fn(),
    viewport: vi.fn(),
    enable: vi.fn(),
    clearColor: vi.fn(),
    clear: vi.fn(),
    drawArrays: vi.fn(),
    isContextLost: vi.fn(() => false),
    deleteTexture: vi.fn(),
    deleteBuffer: vi.fn(),
    deleteProgram: vi.fn(),
    deleteShader: vi.fn(),
  };

  const removedCanvases: unknown[] = [];
  const appendedNodes: unknown[] = [];

  const mockDoc = {
    body: {
      appendChild: vi.fn((node: unknown) => {
        appendedNodes.push(node);
        return node;
      }),
    },
    createElement: vi.fn((tag: string) => {
      if (tag === "canvas") {
        const canvas = {
          width: 0,
          height: 0,
          style: {} as Record<string, string>,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          remove: vi.fn(() => {
            removedCanvases.push(canvas);
          }),
          getContext: vi.fn((type: string) => {
            if (type === "webgl2") {
              return gl;
            }
            return null;
          }),
        };
        return canvas;
      }
      return createMockElement(undefined, mockDoc);
    }),
  };

  return { gl, mockDoc, removedCanvases, appendedNodes };
}

class MockParam implements AudioParamLike {
  value = 0;
  readonly calls: Array<{ kind: string; value: number; time: number }> = [];
  setValueAtTime(value: number, startTime: number): void {
    this.value = value;
    this.calls.push({ kind: "set", value, time: startTime });
  }
  exponentialRampToValueAtTime(value: number, endTime: number): void {
    this.value = value;
    this.calls.push({ kind: "exp", value, time: endTime });
  }
}

class MockNode implements AudioNodeLike {
  connect(dest: AudioNodeLike): AudioNodeLike {
    return dest;
  }
  disconnect(): void {}
}

class MockGain extends MockNode implements GainNodeLike {
  readonly gain = new MockParam();
}

class MockFilter extends MockNode implements BiquadFilterNodeLike {
  type: BiquadFilterType = "bandpass";
  readonly frequency = new MockParam();
  readonly Q = new MockParam();
}

class MockBuffer implements AudioBufferLike {
  readonly data: Float32Array;
  constructor(length: number) {
    this.data = new Float32Array(length);
  }
  getChannelData(): Float32Array {
    return this.data;
  }
}

class MockBufferSource extends MockNode implements AudioBufferSourceNodeLike {
  buffer: AudioBufferLike | null = null;
  onended: (() => void) | null = null;
  startedAt: number | null = null;
  start(when = 0): void {
    this.startedAt = when;
  }
}

class MockOscillator extends MockNode implements OscillatorNodeLike {
  type: OscillatorType = "sine";
  readonly frequency = new MockParam();
  onended: (() => void) | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  start(when = 0): void {
    this.startedAt = when;
  }
  stop(when = 0): void {
    this.stoppedAt = when;
  }
}

class MockAudioCtx implements AudioContextLike {
  state: AudioContextState = "running";
  currentTime = 10.0;
  sampleRate = 48000;
  readonly destination: AudioNodeLike = new MockNode();
  readonly gains: MockGain[] = [];
  readonly filters: MockFilter[] = [];
  readonly oscillators: MockOscillator[] = [];
  readonly bufferSources: MockBufferSource[] = [];
  resume(): Promise<void> {
    return Promise.resolve();
  }
  createGain(): GainNodeLike {
    const g = new MockGain();
    this.gains.push(g);
    return g;
  }
  createBiquadFilter(): BiquadFilterNodeLike {
    const f = new MockFilter();
    this.filters.push(f);
    return f;
  }
  createOscillator(): OscillatorNodeLike {
    const o = new MockOscillator();
    this.oscillators.push(o);
    return o;
  }
  createBuffer(_ch: number, length: number): AudioBufferLike {
    return new MockBuffer(length);
  }
  createBufferSource(): AudioBufferSourceNodeLike {
    const s = new MockBufferSource();
    this.bufferSources.push(s);
    return s;
  }
}

describe("paper-fx constants & geometry (P2-T04)", () => {
  it("exports exact timing and geometric constants", () => {
    expect(TEAR_FLIGHT_DURATION_MS).toBe(460);
    expect(STAMP_SLAM_DURATION_MS).toBe(340);
    expect(STAMP_HOLD_TOTAL_MS).toBe(600);
    expect(CRUMPLE_DURATION_MS).toBe(540);
    expect(CRUMPLE_TARGET_DIAMETER_PX).toBe(50);
    expect(TOSS_FLIGHT_DURATION_MS).toBe(440);
    expect(ORB_SWALLOW_BOUNCE_MS).toBe(420);
    expect(MAILBOX_AUTO_HIDE_AFTER_DONE_MS).toBe(1100);
    expect(DUE_RING_DURATION_MS).toBe(520);
    expect(DUE_SPIT_DURATION_MS).toBe(520);
    expect(CRUMPLE_POLYGON_VERTICES).toBe(36);
  });

  it("generates 36 polar-aligned vertices for rectPoints, ballPoints, interpolateMidPoints, and valid CSS polygon", () => {
    const w = 264;
    const h = 160;
    const cx = w / 2;
    const cy = h / 2;
    const maxBallR = Math.min(w, h) * 0.5;
    const rand = createSeededRandom(12345);

    const rPts = rectPoints(w, h, 36);
    const bPts = ballPoints(w, h, 36, 0.16, rand);
    const mPts = interpolateMidPoints(rPts, bPts, w, h, rand);

    expect(rPts).toHaveLength(36);
    expect(bPts).toHaveLength(36);
    expect(mPts).toHaveLength(36);

    let prevAngle = -1;
    for (let i = 0; i < 36; i += 1) {
      const rp = rPts[i]!;
      const bp = bPts[i]!;
      const mp = mPts[i]!;

      // 均在矩形范围 [0, w] x [0, h] 内
      expect(rp[0]).toBeGreaterThanOrEqual(0);
      expect(rp[0]).toBeLessThanOrEqual(w);
      expect(rp[1]).toBeGreaterThanOrEqual(0);
      expect(rp[1]).toBeLessThanOrEqual(h);

      // 矩形点落在四条边之一
      const onRectEdge =
        Math.abs(rp[0]) < 1e-6 ||
        Math.abs(rp[0] - w) < 1e-6 ||
        Math.abs(rp[1]) < 1e-6 ||
        Math.abs(rp[1] - h) < 1e-6;
      expect(onRectEdge).toBe(true);

      // 纸团点落在内切圆内且保留锯齿最小半径
      const distBall = Math.hypot(bp[0] - cx, bp[1] - cy);
      expect(distBall).toBeLessThanOrEqual(maxBallR + 1e-6);
      expect(distBall).toBeGreaterThanOrEqual(maxBallR * 0.84 - 1e-6);

      // 中间点位于矩形点与纸团点之间
      expect(mp[0]).toBeGreaterThanOrEqual(0);
      expect(mp[0]).toBeLessThanOrEqual(w);
      expect(mp[1]).toBeGreaterThanOrEqual(0);
      expect(mp[1]).toBeLessThanOrEqual(h);

      // 极角严格单调递增且三组点极角 1:1 对齐
      const rAngle = polarAngle(rp, cx, cy);
      const bAngle = polarAngle(bp, cx, cy);
      const mAngle = polarAngle(mp, cx, cy);
      expect(rAngle).toBeGreaterThan(prevAngle);
      expect(bAngle).toBeCloseTo(rAngle, 5);
      expect(mAngle).toBeCloseTo(rAngle, 5);
      prevAngle = rAngle;
    }

    const cssPoly = toCssPolygon(bPts);
    expect(cssPoly.startsWith("polygon(")).toBe(true);
    expect(cssPoly.endsWith(")")).toBe(true);
    expect(cssPoly.split(",")).toHaveLength(36);
    expect(cssPoly).not.toContain(";");
  });

  it("makeCreaseBackground(16) generates 16 linear-gradients + 4 conic-gradients without semicolons or unsafe chars", () => {
    const crease = makeCreaseBackground(16, createSeededRandom(99));
    const linearMatches = crease.match(/linear-gradient\(/g) ?? [];
    const conicMatches = crease.match(/conic-gradient\(/g) ?? [];

    expect(linearMatches).toHaveLength(16);
    expect(conicMatches).toHaveLength(4);
    expect(crease).not.toContain(";");
    expect(crease).not.toMatch(/[<>"'`]|javascript:|url\(/i);
    expect(crease).not.toContain("NaN");
    expect(crease).not.toContain("Infinity");
  });

  it("samples quadratic bezier, tear flight pose, and crumple toss pose accurately", () => {
    expect(sampleQuadraticBezier(0, 100, 200, 0)).toBeCloseTo(0, 6);
    expect(sampleQuadraticBezier(0, 100, 200, 0.5)).toBeCloseTo(100, 6);
    expect(sampleQuadraticBezier(0, 100, 200, 1)).toBeCloseTo(200, 6);
    expect(sampleQuadraticBezier(10, 50, 30, 0.25)).toBeCloseTo(
      0.5625 * 10 + 0.375 * 50 + 0.0625 * 30,
      6
    );

    const from = { x: 400, y: 100 };
    const to = { x: 1000, y: 200 };

    const tear0 = sampleTearFlightPose(from, to, 0);
    expect(tear0).toEqual({ x: 400, y: 100, scale: 1, rotateDeg: 0, opacity: 1 });

    const tearMid = sampleTearFlightPose(from, to, 0.5);
    expect(tearMid.x).toBeCloseTo(700, 6);
    expect(tearMid.y).toBeCloseTo(150 + 18, 6);
    expect(tearMid.scale).toBeCloseTo(1.02, 6);
    expect(tearMid.rotateDeg).toBeCloseTo(4, 6);

    const tearEnd = sampleTearFlightPose(from, to, 1);
    expect(tearEnd.x).toBeCloseTo(1000, 6);
    expect(tearEnd.y).toBeCloseTo(200, 6);
    expect(tearEnd.scale).toBeCloseTo(1, 6);
    expect(tearEnd.rotateDeg).toBeCloseTo(-1.5, 6);

    const tossFrom = { x: 600, y: 300 };
    const tossTo = { x: 1100, y: 300 };
    const toss0 = sampleCrumpleTossPose(tossFrom, tossTo, 0, 40, 0.8);
    expect(toss0.x).toBeCloseTo(600, 6);
    expect(toss0.y).toBeCloseTo(300, 6);
    expect(toss0.rotateDeg).toBeCloseTo(0, 6);
    expect(toss0.scale).toBeCloseTo(0.8, 6);

    const tossMid = sampleCrumpleTossPose(tossFrom, tossTo, 0.5, 40, 0.8);
    expect(tossMid.x).toBeCloseTo(850, 6);
    expect(tossMid.y).toBeLessThan(300); // 抬升到基线之上
    expect(tossMid.y).toBeCloseTo(280, 6);
    expect(tossMid.rotateDeg).toBeCloseTo(135, 6);

    const tossEnd = sampleCrumpleTossPose(tossFrom, tossTo, 1, 40, 0.8);
    expect(tossEnd.x).toBeCloseTo(1100, 6);
    expect(tossEnd.y).toBeCloseTo(300, 6);
    expect(tossEnd.rotateDeg).toBeCloseTo(270, 6);
    expect(tossEnd.scale).toBeCloseTo(0.8 * 0.35, 6);
  });
});

describe("dual-mode crumple engine & toss animation (P2-T04)", () => {
  it("falls back seamlessly to polygon36 when WebGL2 is unavailable and returns valid creaseSeed", async () => {
    const el = createMockElement({ left: 100, top: 80, width: 264, height: 160 });
    const frames: number[] = [];

    const result = await runCrumpleAnimation(el, {
      durationMs: 540,
      targetDiameterPx: 50,
      preferWebGL2: true,
      random: createSeededRandom(7),
      onFrame: (p) => frames.push(p),
    });

    expect(result.mode).toBe("polygon36");
    expect(result.finalScale).toBeCloseTo(50 / 160, 5);
    expect(result.creaseSeed.match(/linear-gradient\(/g)?.length).toBe(16);
    expect(result.creaseSeed.match(/conic-gradient\(/g)?.length).toBe(4);
    expect(el.animateCalls).toHaveLength(1);
    expect(el.animateCalls[0]!.options?.duration).toBe(540);
    expect(el.animateCalls[0]!.options?.easing).toBe("cubic-bezier(.45,.05,.3,1)");
    expect(el.style.clipPath.startsWith("polygon(")).toBe(true);
    expect(el.style.filter).toBe("brightness(0.92)");
    expect(frames[0]).toBe(0);
    expect(frames[frames.length - 1]).toBe(1);
  });

  it("uses webgl2 when available and releases texture, buffer, shaders, program, and removes canvas in finally", async () => {
    const { gl, mockDoc, removedCanvases } = createMockWebGL2Env();
    const el = createMockElement(
      { left: 120, top: 90, width: 264, height: 160 },
      mockDoc
    );

    const result = await runCrumpleAnimation(el, {
      durationMs: 0,
      targetDiameterPx: 50,
      preferWebGL2: true,
      random: createSeededRandom(11),
    });

    expect(result.mode).toBe("webgl2");
    expect(gl.drawArrays).toHaveBeenCalled();
    expect(gl.deleteTexture).toHaveBeenCalledTimes(1);
    expect(gl.deleteBuffer).toHaveBeenCalledTimes(1);
    expect(gl.deleteProgram).toHaveBeenCalledTimes(1);
    expect(gl.deleteShader).toHaveBeenCalledTimes(2);
    expect(removedCanvases).toHaveLength(1);
    expect(el.style.visibility).toBe("visible");
    // 校验 WebGL2 卸载后 el 已定格为 50px 纸团终态，与 Step 4 高抛无缝衔接
    expect(el.style.clipPath.startsWith("polygon(")).toBe(true);
    expect(el.style.transform).toContain(`scale(${result.finalScale.toFixed(3)})`);
    expect(el.style.filter).toBe("brightness(0.92)");
    const creaseLayer = el.querySelector(".crease-layer") as HTMLElement | null;
    expect(creaseLayer).not.toBeNull();
    expect(creaseLayer?.style.backgroundImage).toBe(result.creaseSeed);
  });

  it("falls back to polygon36 and still cleans up canvas when WebGL2 shader compilation fails", async () => {
    const { gl, mockDoc, removedCanvases } = createMockWebGL2Env({
      failCompile: true,
    });
    const el = createMockElement(
      { left: 120, top: 90, width: 264, height: 160 },
      mockDoc
    );

    const result = await runCrumpleAnimation(el, {
      durationMs: 540,
      preferWebGL2: true,
      random: createSeededRandom(19),
    });

    expect(result.mode).toBe("polygon36");
    expect(gl.deleteShader).toHaveBeenCalled();
    expect(removedCanvases).toHaveLength(1);
  });

  it("animateTossToTarget completes cleanly without rAF and applies final transformed pose", async () => {
    const el = createMockElement({ left: 200, top: 200, width: 50, height: 50 });
    const target = createMockElement({ left: 800, top: 120, width: 58, height: 58 });
    const samples: number[] = [];

    await animateTossToTarget(el, target, {
      durationMs: 0,
      liftPx: 40,
      initialScale: 1,
      onFrame: (_pose, progress) => samples.push(progress),
    });

    expect(samples).toEqual([0, 0.5, 1]);
    expect(el.style.transform).toContain("rotate(270.00deg)");
    expect(el.style.transform).toContain("scale(0.350)");
  });
});

describe("FxFlightQueueController (P2-T04)", () => {
  function makePayload(
    flightId: string,
    kind: FlightPayload["kind"] = "tear-to-mailbox"
  ): FlightPayload {
    return {
      flightId,
      kind,
      fromScreen: { x: 640, y: 120 },
      toScreen: { x: 1200, y: 100 },
      displayOrigin: { x: 0, y: 0 },
      paperTheme: "warm",
    };
  }

  it("tracks concurrent flights, sends fx:flight-done individually, and prevents duplicate completion", async () => {
    const doneIds: string[] = [];
    const resolvers = new Map<string, () => void>();

    const controller = new FxFlightQueueController({
      bridge: {
        send: (_channel, payload) => {
          doneIds.push(payload.flightId);
        },
      },
      runner: (payload) =>
        new Promise<void>((resolve) => {
          resolvers.set(payload.flightId, resolve);
        }),
    });

    const p1 = controller.enqueue(makePayload("flight-1", "tear-to-mailbox"));
    const p2 = controller.enqueue(makePayload("flight-2", "crumple-to-done"));
    // 重复入队同一 flightId 应被忽略
    const p1Dup = controller.enqueue(makePayload("flight-1", "tear-to-mailbox"));

    expect(controller.getActiveCount()).toBe(2);
    expect(controller.hasActive("flight-1")).toBe(true);
    expect(controller.hasActive("flight-2")).toBe(true);

    resolvers.get("flight-2")?.();
    await p2;
    expect(doneIds).toEqual(["flight-2"]);
    expect(controller.getActiveCount()).toBe(1);

    resolvers.get("flight-1")?.();
    await Promise.all([p1, p1Dup]);
    expect(doneIds).toEqual(["flight-2", "flight-1"]);
    expect(controller.getActiveCount()).toBe(0);

    // 已完成的 flightId 再次入队不会重复触发 fx:flight-done
    await controller.enqueue(makePayload("flight-1", "tear-to-mailbox"));
    expect(doneIds).toEqual(["flight-2", "flight-1"]);
  });

  it("always sends fx:flight-done in finally even when runner throws, and flushes on dispose()", async () => {
    const doneIds: string[] = [];
    const releaseRef: { current: (() => void) | null } = { current: null };

    const controller = new FxFlightQueueController({
      bridge: {
        send: (_channel, payload) => {
          doneIds.push(payload.flightId);
        },
      },
      runner: async (payload) => {
        if (payload.flightId === "boom") {
          throw new Error("animation crashed");
        }
        await new Promise<void>((resolve) => {
          releaseRef.current = resolve;
        });
      },
    });

    await controller.enqueue(makePayload("boom", "tear-to-mailbox"));
    expect(doneIds).toEqual(["boom"]);
    expect(controller.getActiveCount()).toBe(0);

    const pendingPromise = controller.enqueue(makePayload("inflight", "crumple-to-done"));
    expect(controller.getActiveCount()).toBe(1);

    controller.dispose();
    expect(doneIds).toEqual(["boom", "inflight"]);
    expect(controller.getActiveCount()).toBe(0);

    // 即使原 runner 稍后 resolve，也不会重复发送 fx:flight-done
    releaseRef.current?.();
    await pendingPromise;
    expect(doneIds).toEqual(["boom", "inflight"]);
  });
});

describe("sound.ts P2-T04 additions: stamp(), crumple(), mailboxAlert()", () => {
  it("allocates zero nodes when muted or volume === 0", () => {
    const ctx = new MockAudioCtx();
    const factory = vi.fn(() => ctx);
    const engine = createSoundEngine({ createAudioContext: factory });

    engine.setMuted(true);
    engine.stamp();
    engine.crumple();
    engine.mailboxAlert();

    engine.setMuted(false);
    engine.setVolume(0);
    engine.stamp();
    engine.crumple();
    engine.mailboxAlert();

    expect(factory).not.toHaveBeenCalled();
    expect(ctx.gains).toHaveLength(0);
    expect(ctx.filters).toHaveLength(0);
    expect(ctx.oscillators).toHaveLength(0);
    expect(ctx.bufferSources).toHaveLength(0);
  });

  it("synthesizes stamp(), crumple(), and mailboxAlert() on the WebAudio timeline without setTimeout", () => {
    const ctx = new MockAudioCtx();
    ctx.currentTime = 5.0;
    let randIdx = 0;
    const randSeq = [0, 0.2, 0.4, 0.6, 0.8, 1];
    const engine = createSoundEngine({
      createAudioContext: () => ctx,
      random: () => randSeq[randIdx++ % randSeq.length]!,
    });

    // 1. stamp(): 110ms 190Hz 低频冲击 + 1600Hz 木柄瞬态
    engine.stamp();
    expect(ctx.bufferSources).toHaveLength(2);
    expect(ctx.filters[0]!.frequency.value).toBeCloseTo(190, 5);
    expect(ctx.filters[1]!.frequency.value).toBeCloseTo(1600, 5);
    expect(ctx.oscillators).toHaveLength(1);

    // 2. crumple(): 7 段非均匀带通折皱声 (1050~2950Hz)，时间轴 [0, 0.048, 0.104, 0.172, 0.258, 0.352, 0.436]s
    const beforeCrumple = ctx.bufferSources.length;
    const expectedOffsets = [0, 0.048, 0.104, 0.172, 0.258, 0.352, 0.436];
    engine.crumple();
    expect(ctx.bufferSources).toHaveLength(beforeCrumple + 7);
    for (let i = 0; i < 7; i += 1) {
      const src = ctx.bufferSources[beforeCrumple + i]!;
      const filter = ctx.filters[beforeCrumple + i]!;
      expect(src.startedAt).toBeCloseTo(5.0 + expectedOffsets[i]!, 6);
      expect(filter.frequency.value).toBeGreaterThanOrEqual(1050);
      expect(filter.frequency.value).toBeLessThanOrEqual(2950);
    }

    // 3. mailboxAlert(): t=0ms E6(1318.5Hz) + 2x泛音(2637Hz) -> t=130ms A6(1760Hz) + 2x泛音(3520Hz) -> t=240ms 走纸声
    const beforeAlertOsc = ctx.oscillators.length;
    const beforeAlertSrc = ctx.bufferSources.length;
    engine.mailboxAlert();

    expect(ctx.oscillators).toHaveLength(beforeAlertOsc + 4);
    expect(ctx.oscillators[beforeAlertOsc]!.startedAt).toBeCloseTo(5.0, 6);
    expect(ctx.oscillators[beforeAlertOsc]!.frequency.calls[0]?.value).toBeCloseTo(
      1318.5,
      5
    );
    expect(ctx.oscillators[beforeAlertOsc + 1]!.startedAt).toBeCloseTo(5.0, 6);
    expect(ctx.oscillators[beforeAlertOsc + 1]!.frequency.calls[0]?.value).toBeCloseTo(
      2637,
      5
    );
    expect(ctx.oscillators[beforeAlertOsc + 2]!.startedAt).toBeCloseTo(5.13, 6);
    expect(ctx.oscillators[beforeAlertOsc + 2]!.frequency.calls[0]?.value).toBeCloseTo(
      1760,
      5
    );
    expect(ctx.oscillators[beforeAlertOsc + 3]!.startedAt).toBeCloseTo(5.13, 6);
    expect(ctx.oscillators[beforeAlertOsc + 3]!.frequency.calls[0]?.value).toBeCloseTo(
      3520,
      5
    );

    expect(ctx.bufferSources).toHaveLength(beforeAlertSrc + 2);
    expect(ctx.bufferSources[beforeAlertSrc]!.startedAt).toBeCloseTo(5.24, 6);
    expect(ctx.bufferSources[beforeAlertSrc + 1]!.startedAt).toBeCloseTo(5.26, 6);
  });
});

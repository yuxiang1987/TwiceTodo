// tests/unit/perf-resource.spec.ts
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_BRAND_TEXT,
  DEFAULT_VOLUME,
  type AppStateSnapshot,
  type TodoStatus,
  type TodoTicket,
} from "../../src/shared/domain";
import type {
  FlightPayload,
  IpcEventMap,
  IpcInvokeMap,
  ReceiptBridge,
} from "../../src/shared/ipc-types";
import {
  animateTossToTarget,
  makeCreaseBackground,
  runCrumpleAnimation,
} from "../../src/renderer/common/paper-fx";
import { renderContinuousRoll } from "../../src/renderer/common/receipt-view";
import {
  DEFAULT_IDLE_SUSPEND_MS,
  createSoundEngine,
  sfx,
  type AudioBufferLike,
  type AudioBufferSourceNodeLike,
  type AudioContextLike,
  type AudioNodeLike,
  type AudioParamLike,
  type BiquadFilterNodeLike,
  type ConvolverNodeLike,
  type GainNodeLike,
  type OscillatorNodeLike,
} from "../../src/renderer/common/sound";
import {
  FxFlightQueueController,
  createDomFlightRunner,
} from "../../src/renderer/fx/index";
import { mountIslandWindow } from "../../src/renderer/island/index";
import { mountMailboxWindow } from "../../src/renderer/mailbox/index";

// ============================================================================
// 通用 Mock 工具：WebGL2 / DOM / WebAudio / Bridge / rAF
// ============================================================================
class MockClassList {
  private readonly set = new Set<string>();

  setFromString(raw: string): void {
    this.set.clear();
    for (const token of raw.split(/\s+/)) {
      if (token.length > 0) {
        this.set.add(token);
      }
    }
  }

  add(...tokens: string[]): void {
    for (const token of tokens) {
      if (token.length > 0) {
        this.set.add(token);
      }
    }
  }

  remove(...tokens: string[]): void {
    for (const token of tokens) {
      this.set.delete(token);
    }
  }

  toggle(token: string, force?: boolean): boolean {
    if (force === true) {
      this.set.add(token);
      return true;
    }
    if (force === false) {
      this.set.delete(token);
      return false;
    }
    if (this.set.has(token)) {
      this.set.delete(token);
      return false;
    }
    this.set.add(token);
    return true;
  }

  contains(token: string): boolean {
    return this.set.has(token);
  }

  toString(): string {
    return Array.from(this.set).join(" ");
  }
}

class MockDocumentFragment {
  readonly isFragment = true;
  readonly children: MockDomElement[] = [];

  appendChild(child: MockDomElement): MockDomElement {
    this.children.push(child);
    return child;
  }

  append(...nodes: MockDomElement[]): void {
    for (const node of nodes) {
      this.children.push(node);
    }
  }
}

class MockDomElement {
  readonly tagName: string;
  readonly classList = new MockClassList();
  readonly attributes = new Map<string, string>();
  readonly dataset: Record<string, string> = {};
  readonly style: Record<string, string> & {
    setProperty?: (prop: string, val: string) => void;
  };
  readonly children: MockDomElement[] = [];
  readonly listeners = new Map<string, Array<(ev: unknown) => void>>();
  parentNode: MockDomElement | null = null;
  type = "";
  value = "";
  textContent = "";
  innerHTML = "";
  hidden = false;
  disabled = false;
  scrollTop = 0;
  scrollHeight = 100;
  clientHeight = 100;
  offsetWidth = 232;
  replaceChildrenCalls = 0;

  constructor(tagName: string) {
    this.tagName = tagName.toUpperCase();
    const styleObj: Record<string, string> & {
      setProperty?: (prop: string, val: string) => void;
    } = {};
    styleObj.setProperty = (prop: string, val: string) => {
      styleObj[prop] = val;
    };
    this.style = styleObj;
  }

  get className(): string {
    return this.classList.toString();
  }

  set className(val: string) {
    this.classList.setFromString(val);
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  appendChild(child: MockDomElement | MockDocumentFragment): MockDomElement | MockDocumentFragment {
    if (child instanceof MockDocumentFragment) {
      for (const item of child.children) {
        item.parentNode = this;
        this.children.push(item);
      }
      child.children.length = 0;
      return child;
    }
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  removeChild(child: MockDomElement): MockDomElement {
    const idx = this.children.indexOf(child);
    if (idx >= 0) {
      this.children.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }

  remove(): void {
    if (this.parentNode) {
      this.parentNode.removeChild(this);
    }
  }

  append(...nodes: Array<MockDomElement | MockDocumentFragment>): void {
    for (const node of nodes) {
      this.appendChild(node);
    }
  }

  replaceChildren(...nodes: Array<MockDomElement | MockDocumentFragment>): void {
    this.replaceChildrenCalls += 1;
    for (const child of this.children) {
      child.parentNode = null;
    }
    this.children.length = 0;
    this.append(...nodes);
  }

  addEventListener(event: string, handler: (ev: unknown) => void): void {
    const list = this.listeners.get(event) ?? [];
    list.push(handler);
    this.listeners.set(event, list);
  }

  removeEventListener(event: string, handler: (ev: unknown) => void): void {
    const list = this.listeners.get(event);
    if (!list) {
      return;
    }
    const idx = list.indexOf(handler);
    if (idx >= 0) {
      list.splice(idx, 1);
    }
  }

  focus(): void {}
  blur(): void {}
  setSelectionRange(): void {}
  contains(node: unknown): boolean {
    if (node === this) {
      return true;
    }
    return this.children.some((child) => child.contains(node));
  }

  getBoundingClientRect() {
    return {
      left: 100,
      top: 80,
      width: 264,
      height: 160,
      right: 364,
      bottom: 240,
      x: 100,
      y: 80,
      toJSON: () => ({}),
    };
  }

  querySelector(selector: string): MockDomElement | null {
    const matches = this.findAll((el) => matchesSimpleSelector(el, selector));
    return matches[0] ?? null;
  }

  querySelectorAll(selector: string): MockDomElement[] {
    return this.findAll((el) => matchesSimpleSelector(el, selector));
  }

  findAll(predicate: (el: MockDomElement) => boolean): MockDomElement[] {
    const result: MockDomElement[] = [];
    const walk = (node: MockDomElement) => {
      for (const child of node.children) {
        if (predicate(child)) {
          result.push(child);
        }
        walk(child);
      }
    };
    walk(this);
    return result;
  }
}

class MockTextAreaElement extends MockDomElement {
  constructor() {
    super("textarea");
  }
}

class MockButtonElement extends MockDomElement {
  constructor() {
    super("button");
  }
}

function matchesSimpleSelector(el: MockDomElement, selector: string): boolean {
  const trimmed = selector.trim();
  if (trimmed === "[data-hit-solid]") {
    return el.getAttribute("data-hit-solid") !== null;
  }
  if (trimmed.startsWith(".")) {
    const classes = trimmed
      .split(".")
      .map((c) => c.trim())
      .filter((c) => c.length > 0 && !c.includes("["));
    return classes.every((cls) => el.classList.contains(cls));
  }
  return el.tagName.toLowerCase() === trimmed.toLowerCase();
}

function createManualRafEnv() {
  let nextId = 1;
  const pending = new Map<number, FrameRequestCallback>();
  const requestAnimationFrame = vi.fn((cb: FrameRequestCallback) => {
    const id = nextId++;
    pending.set(id, cb);
    return id;
  });
  const cancelAnimationFrame = vi.fn((id: number) => {
    pending.delete(id);
  });
  return {
    pending,
    requestAnimationFrame,
    cancelAnimationFrame,
  };
}

function createStressWebGL2Env() {
  const loseContext = vi.fn();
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
    getShaderParameter: vi.fn(() => true),
    getShaderInfoLog: vi.fn(() => ""),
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
    getExtension: vi.fn((name: string) => {
      if (name === "WEBGL_lose_context") {
        return { loseContext };
      }
      return null;
    }),
  };

  interface MockCanvas {
    width: number;
    height: number;
    style: Record<string, string>;
    parentNode: { removeChild: (node: MockCanvas) => MockCanvas } | null;
    addEventListener: ReturnType<typeof vi.fn>;
    removeEventListener: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
    getContext: ReturnType<typeof vi.fn>;
  }

  const bodyChildren: MockCanvas[] = [];
  const createdWebGLCanvases: MockCanvas[] = [];

  const mockDoc = {
    body: {
      children: bodyChildren,
      appendChild: vi.fn((node: MockCanvas) => {
        node.parentNode = mockDoc.body;
        bodyChildren.push(node);
        return node;
      }),
      removeChild: vi.fn((node: MockCanvas) => {
        const idx = bodyChildren.indexOf(node);
        if (idx >= 0) {
          bodyChildren.splice(idx, 1);
        }
        node.parentNode = null;
        return node;
      }),
    },
    createElement: vi.fn((tag: string) => {
      if (tag === "canvas") {
        const canvas: MockCanvas = {
          width: 0,
          height: 0,
          style: {},
          parentNode: null,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          remove: vi.fn(() => {
            const idx = bodyChildren.indexOf(canvas);
            if (idx >= 0) {
              bodyChildren.splice(idx, 1);
            }
            canvas.parentNode = null;
          }),
          getContext: vi.fn((type: string) => {
            if (type === "webgl2") {
              createdWebGLCanvases.push(canvas);
              return gl;
            }
            return null;
          }),
        };
        return canvas;
      }
      const el = new MockDomElement(tag);
      return el;
    }),
  };

  const receiptEl = {
    className: "rcp-paper",
    textContent: "NO.001\n# Receipt Crumple Stress Test",
    style: {
      visibility: "visible",
      backgroundImage: "",
      clipPath: "",
      transform: "",
      filter: "",
      opacity: "1",
    },
    ownerDocument: mockDoc,
    getBoundingClientRect: () => ({
      left: 100,
      top: 80,
      width: 264,
      height: 160,
      right: 364,
      bottom: 240,
      x: 100,
      y: 80,
      toJSON: () => ({}),
    }),
    querySelector: () => null,
    appendChild: () => {},
  } as unknown as HTMLElement;

  return { gl, loseContext, mockDoc, bodyChildren, createdWebGLCanvases, receiptEl };
}

class MockAudioParam implements AudioParamLike {
  value = 0;
  setValueAtTime(value: number): void {
    this.value = value;
  }
  exponentialRampToValueAtTime(value: number): void {
    this.value = value;
  }
}

class MockAudioNode implements AudioNodeLike {
  connect(dest: AudioNodeLike): AudioNodeLike {
    return dest;
  }
  disconnect(): void {}
}

class MockGainNode extends MockAudioNode implements GainNodeLike {
  readonly gain = new MockAudioParam();
}

class MockFilterNode extends MockAudioNode implements BiquadFilterNodeLike {
  type: BiquadFilterType = "bandpass";
  readonly frequency = new MockAudioParam();
  readonly Q = new MockAudioParam();
}

class MockBuffer implements AudioBufferLike {
  private readonly data: Float32Array[];
  constructor(channels: number, length: number) {
    this.data = Array.from({ length: channels }, () => new Float32Array(length));
  }
  getChannelData(channel: number): Float32Array {
    return this.data[channel]!;
  }
}

class MockBufferSource extends MockAudioNode implements AudioBufferSourceNodeLike {
  buffer: AudioBufferLike | null = null;
  onended: (() => void) | null = null;
  start(): void {}
  stop(): void {}
}

class MockOscillator extends MockAudioNode implements OscillatorNodeLike {
  type: OscillatorType = "sine";
  readonly frequency = new MockAudioParam();
  onended: (() => void) | null = null;
  start(): void {}
  stop(): void {}
}

class MockConvolver extends MockAudioNode implements ConvolverNodeLike {
  buffer: AudioBufferLike | null = null;
}

class MockSuspendableAudioContext implements AudioContextLike {
  state: AudioContextState = "running";
  currentTime = 0;
  sampleRate = 48000;
  readonly destination: AudioNodeLike = new MockAudioNode();

  readonly resume = vi.fn(async () => {
    this.state = "running";
  });

  readonly suspend = vi.fn(async () => {
    this.state = "suspended";
  });

  readonly close = vi.fn(async () => {
    this.state = "closed";
  });

  createGain(): GainNodeLike {
    return new MockGainNode();
  }
  createBiquadFilter(): BiquadFilterNodeLike {
    return new MockFilterNode();
  }
  createOscillator(): OscillatorNodeLike {
    return new MockOscillator();
  }
  createBuffer(channels: number, length: number): AudioBufferLike {
    return new MockBuffer(channels, length);
  }
  createBufferSource(): AudioBufferSourceNodeLike {
    return new MockBufferSource();
  }
  createConvolver(): ConvolverNodeLike {
    return new MockConvolver();
  }
}

function makeTicket(index: number, status: TodoStatus): TodoTicket {
  const baseTs = new Date(2026, 3, 10, 9, 0).getTime() + index * 60_000;
  const serial = `NO.${String(index + 1).padStart(3, "0")}`;
  return {
    id: `ticket-${index + 1}`,
    serial,
    markdownText:
      `# 待办事项 ${index + 1}\n` +
      `- [ ] 检查子任务 A${index}\n` +
      `- [x] 已完成子任务 B${index}\n` +
      `**关键路径** \`perf-${index}\``,
    status,
    createdAt: baseTs,
    updatedAt: baseTs,
    dueAt: status === "due" ? baseTs - 5000 : null,
    dueLabel: status === "due" ? "已到期" : "",
    dueNotified: status === "due",
    completedAt: status === "done" ? baseTs + 120_000 : null,
    creaseSeed: status === "done" ? makeCreaseBackground(8, () => 0.42) : null,
  };
}

function createEmptySnapshot(overrides?: Partial<AppStateSnapshot["ui"]>): AppStateSnapshot {
  return {
    tickets: [],
    activeCount: 0,
    nextSerialPreview: "NO.001",
    settings: {
      theme: "mint",
      volume: DEFAULT_VOLUME,
      muted: false,
      soundPack: "typewriter",
      mailboxHotkey: "Alt",
      openAtLogin: false,
      receiptFormat: {
        showCreatedAt: true,
        showStatus: true,
        showSerial: true,
        showBrand: false,
        brandText: DEFAULT_BRAND_TEXT,
        showBarcode: false,
        paperTheme: "warm",
        tornEdge: true,
      },
      mailboxDock: {
        displayId: null,
        normX: 0.94,
        normY: 0.08,
      },
    },
    draft: {
      markdownText: "",
      dueOffsetMs: null,
      dueAt: null,
      dueLabel: "",
      restoredFromTicketId: null,
      reuseSerial: null,
      previewSerial: "NO.001",
      updatedAt: 0,
    },
    ui: {
      sessionOpen: false,
      mailboxVisible: false,
      mailboxPinned: false,
      stagingQueue: [],
      activeRollTab: "pending",
      ...overrides,
    },
  };
}

function createMockBridge(initialSnapshot: AppStateSnapshot) {
  const listeners = new Map<string, Array<(payload: unknown) => void>>();
  const sent: Array<{ channel: string; payload: unknown }> = [];

  const bridge: ReceiptBridge = {
    invoke: vi.fn(async (channel: keyof IpcInvokeMap) => {
      if (channel === "store:get-snapshot") {
        return initialSnapshot as never;
      }
      return { ok: true } as never;
    }) as ReceiptBridge["invoke"],
    send: vi.fn((channel: string, payload: unknown) => {
      sent.push({ channel, payload });
    }) as ReceiptBridge["send"],
    on: vi.fn((channel: keyof IpcEventMap, handler: (payload: never) => void) => {
      const list = listeners.get(channel) ?? [];
      list.push(handler as (payload: unknown) => void);
      listeners.set(channel, list);
      return () => {
        const current = listeners.get(channel);
        if (!current) {
          return;
        }
        const idx = current.indexOf(handler as (payload: unknown) => void);
        if (idx >= 0) {
          current.splice(idx, 1);
        }
      };
    }) as ReceiptBridge["on"],
  };

  function emit<K extends keyof IpcEventMap>(channel: K, payload: IpcEventMap[K]): void {
    const list = listeners.get(channel) ?? [];
    for (const handler of [...list]) {
      handler(payload);
    }
  }

  return { bridge, emit, sent };
}

function extractCssBlock(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([\\s\\S]*?)\\}`, "m");
  const match = css.match(regex);
  return match?.[1] ?? "";
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// ============================================================================
// 1. 连续 50 次 WebGL2 揉纸资源回收压测 + AbortController 中途取消
// ============================================================================
describe("P4-T03 · WebGL2 crumple 50x stress & AbortController cleanup", () => {
  it("reclaims all WebGL2 resources, unbinds targets, loses context, and zeroes canvas across 50 consecutive runs", async () => {
    const {
      gl,
      loseContext,
      bodyChildren,
      createdWebGLCanvases,
      receiptEl,
    } = createStressWebGL2Env();

    for (let i = 0; i < 50; i += 1) {
      const res = await runCrumpleAnimation(receiptEl, {
        durationMs: 0,
        preferWebGL2: true,
        random: () => 0.5,
      });
      expect(res.mode).toBe("webgl2");
    }

    expect(gl.deleteTexture).toHaveBeenCalledTimes(50);
    expect(gl.deleteBuffer).toHaveBeenCalledTimes(50);
    expect(gl.deleteShader).toHaveBeenCalledTimes(100);
    expect(gl.deleteProgram).toHaveBeenCalledTimes(50);
    expect(loseContext).toHaveBeenCalledTimes(50);

    const nullBindTextureCount = gl.bindTexture.mock.calls.filter(
      ([target, tex]) => target === gl.TEXTURE_2D && tex === null
    ).length;
    const nullBindBufferCount = gl.bindBuffer.mock.calls.filter(
      ([target, buf]) => target === gl.ARRAY_BUFFER && buf === null
    ).length;
    const nullUseProgramCount = gl.useProgram.mock.calls.filter(
      ([prog]) => prog === null
    ).length;

    expect(nullBindTextureCount).toBeGreaterThanOrEqual(50);
    expect(nullBindBufferCount).toBeGreaterThanOrEqual(50);
    expect(nullUseProgramCount).toBeGreaterThanOrEqual(50);

    expect(bodyChildren.length).toBe(0);
    expect(createdWebGLCanvases.length).toBe(50);
    for (const canvas of createdWebGLCanvases) {
      expect(canvas.width).toBe(0);
      expect(canvas.height).toBe(0);
    }
  });

  it("cancels pending rAF immediately when AbortController aborts runCrumpleAnimation and animateTossToTarget", async () => {
    const prevRaf = globalThis.requestAnimationFrame;
    const prevCancelRaf = globalThis.cancelAnimationFrame;
    const rafEnv = createManualRafEnv();
    globalThis.requestAnimationFrame = rafEnv.requestAnimationFrame;
    globalThis.cancelAnimationFrame = rafEnv.cancelAnimationFrame;

    try {
      const { receiptEl, bodyChildren } = createStressWebGL2Env();
      const crumpleAbort = new AbortController();
      const crumplePromise = runCrumpleAnimation(receiptEl, {
        durationMs: 540,
        preferWebGL2: true,
        signal: crumpleAbort.signal,
      });

      expect(rafEnv.pending.size).toBe(1);
      crumpleAbort.abort();
      await crumplePromise;

      expect(rafEnv.cancelAnimationFrame).toHaveBeenCalledTimes(1);
      expect(rafEnv.pending.size).toBe(0);
      expect(bodyChildren.length).toBe(0);

      const targetEl = new MockDomElement("div") as unknown as HTMLElement;
      const tossAbort = new AbortController();
      const tossPromise = animateTossToTarget(receiptEl, targetEl, {
        durationMs: 440,
        signal: tossAbort.signal,
      });

      expect(rafEnv.pending.size).toBe(1);
      tossAbort.abort();
      await tossPromise;

      expect(rafEnv.cancelAnimationFrame).toHaveBeenCalledTimes(2);
      expect(rafEnv.pending.size).toBe(0);
    } finally {
      globalThis.requestAnimationFrame = prevRaf;
      globalThis.cancelAnimationFrame = prevCancelRaf;
    }
  });
});

// ============================================================================
// 2. WebAudio SoundEngine 零功耗与自动挂起验证
// ============================================================================
describe("P4-T03 · WebAudio SoundEngine zero-power & auto-suspend", () => {
  it("creates zero AudioContext/nodes when muted or at 0% volume", () => {
    const factory = vi.fn(() => new MockSuspendableAudioContext());
    const engine = createSoundEngine({ createAudioContext: factory });

    engine.setMuted(true);
    engine.key("A");
    engine.space();
    engine.feed();
    engine.stepTick();
    engine.tear();
    engine.swallow();
    engine.stamp();
    engine.crumple();
    engine.mailboxAlert();
    engine.previewPack();
    expect(factory).not.toHaveBeenCalled();

    engine.setMuted(false);
    engine.setVolume(0);
    engine.key("B");
    engine.tear();
    engine.stamp();
    expect(factory).not.toHaveBeenCalled();
  });

  it("auto-suspends AudioContext after idleSuspendMs without closing, resumes on next cue, and suspends on mute/zero-volume", async () => {
    vi.useFakeTimers();
    const ctx = new MockSuspendableAudioContext();
    const engine = createSoundEngine({
      createAudioContext: () => ctx,
      idleSuspendMs: DEFAULT_IDLE_SUSPEND_MS,
    });

    engine.key("A");
    expect(ctx.suspend).not.toHaveBeenCalled();
    expect(ctx.close).not.toHaveBeenCalled();

    vi.advanceTimersByTime(DEFAULT_IDLE_SUSPEND_MS - 100);
    expect(ctx.suspend).not.toHaveBeenCalled();

    vi.advanceTimersByTime(200);
    expect(ctx.suspend).toHaveBeenCalledTimes(1);
    expect(ctx.close).not.toHaveBeenCalled();
    expect(ctx.state).toBe("suspended");

    // 再次发声自动 resume
    engine.key("B");
    expect(ctx.resume).toHaveBeenCalledTimes(1);
    expect(ctx.state).toBe("running");

    // 手动 suspend 后再次发声自动 resume
    await engine.suspend();
    expect(ctx.suspend).toHaveBeenCalledTimes(2);
    expect(ctx.state).toBe("suspended");

    engine.space();
    expect(ctx.resume).toHaveBeenCalledTimes(2);
    expect(ctx.state).toBe("running");

    // 运行态静音立即 suspend
    engine.setMuted(true);
    expect(ctx.suspend).toHaveBeenCalledTimes(3);
    expect(ctx.state).toBe("suspended");

    // 解除静音并恢复运行后，0% 音量立即 suspend
    engine.setMuted(false);
    engine.key("C");
    expect(ctx.state).toBe("running");

    engine.setVolume(0);
    expect(ctx.suspend).toHaveBeenCalledTimes(4);
    expect(ctx.state).toBe("suspended");

    // dispose 调用 close
    engine.dispose();
    expect(ctx.close).toHaveBeenCalledTimes(1);
  });
});

// ============================================================================
// 3. 200+ 条历史小票连续长卷渲染与几何红线验证
// ============================================================================
describe("P4-T03 · 220-ticket continuous roll batch render & CSS geometry guardrails", () => {
  it("renders 220 mixed-status tickets in a single DocumentFragment batch within 500ms and preserves menu-open state", () => {
    const statuses: TodoStatus[] = ["pending", "doing", "done", "due"];
    const tickets: TodoTicket[] = Array.from({ length: 220 }, (_, i) =>
      makeTicket(i, statuses[i % statuses.length]!)
    );
    const lastTicketId = tickets[tickets.length - 1]!.id;

    let fragmentCreations = 0;
    const mockDoc = {
      createElement(tag: string) {
        return new MockDomElement(tag);
      },
      createDocumentFragment() {
        fragmentCreations += 1;
        return new MockDocumentFragment();
      },
    } as unknown as Document;

    const container = new MockDomElement("div");

    const t0 = performance.now();
    renderContinuousRoll(
      container as unknown as HTMLElement,
      tickets,
      { openStatusMenuId: lastTicketId },
      mockDoc
    );
    const elapsedMs = performance.now() - t0;

    expect(fragmentCreations).toBe(1);
    expect(container.replaceChildrenCalls).toBe(1);

    const segments = container.findAll((el) => el.classList.contains("roll-seg"));
    const joins = container.findAll((el) => el.classList.contains("perf-join"));
    expect(segments.length).toBe(220);
    expect(joins.length).toBe(219);
    expect(elapsedMs).toBeLessThan(500);

    expect(container.classList.contains("menu-open")).toBe(true);
    const openMenus = container.findAll(
      (el) => el.classList.contains("seg-status-menu") && el.classList.contains("open")
    );
    expect(openMenus.length).toBe(1);

    const menuOpenSegments = segments.filter((seg) =>
      seg.classList.contains("menu-open")
    );
    expect(menuOpenSegments.length).toBe(1);
    expect(menuOpenSegments[0]?.getAttribute("data-ticket-id")).toBe(lastTicketId);
  });

  it("enforces mailbox.css containment & anti-collapse geometry rules", () => {
    const cssPath = path.resolve(process.cwd(), "src/renderer/mailbox/mailbox.css");
    const css = readFileSync(cssPath, "utf8");

    const scrollBlock = extractCssBlock(css, ".mb-roll-scroll");
    expect(scrollBlock.length).toBeGreaterThan(0);
    expect(scrollBlock).not.toMatch(/\bflex\s*:\s*1\b/);
    expect(scrollBlock).toMatch(/\bflex\s*:\s*0\s+0\s+auto\s*;/);
    expect(scrollBlock).toMatch(/\bmax-height\s*:/);

    const segBlock = extractCssBlock(css, ".roll-seg");
    expect(segBlock.length).toBeGreaterThan(0);
    expect(segBlock).toMatch(/\bcontain\s*:\s*layout\s+style\s*;/);
    expect(segBlock).not.toMatch(/\bcontain\s*:[^;]*\bpaint\b/);
    expect(segBlock).not.toMatch(/\boverflow\s*:\s*hidden\b/);
    expect(segBlock).not.toMatch(/\bwill-change\s*:/);

    expect(css).toMatch(
      /\.roll-seg\.menu-open[\s\S]*?\{[\s\S]*?\bz-index\s*:\s*[1-9]\d*\s*;/
    );

    const joinBlock = extractCssBlock(css, ".perf-join");
    expect(joinBlock.length).toBeGreaterThan(0);
    expect(joinBlock).toMatch(/\bcontain\s*:\s*layout\s+style\s*;/);
  });
});

// ============================================================================
// 4. 待机隐藏态零定时轮询、零 rAF 泄漏与 fx 队列 dispose 清理验证
// ============================================================================
describe("P4-T03 · Idle standby zero timers/rAF & fx dispose cleanup", () => {
  it("mountIslandWindow starts no setInterval in standby, polls only when visible, and suspends sfx on hide", () => {
    const prevGlobals = {
      window: globalThis.window,
      document: globalThis.document,
      HTMLElement: globalThis.HTMLElement,
      HTMLTextAreaElement: globalThis.HTMLTextAreaElement,
      HTMLButtonElement: globalThis.HTMLButtonElement,
      Element: globalThis.Element,
      Node: globalThis.Node,
    };

    const windowListeners = new Map<string, Array<(ev: unknown) => void>>();
    const docRoot = new MockDomElement("html");
    const elements = new Map<string, MockDomElement>([
      ["imeInput", new MockTextAreaElement()],
      ["islandRoot", new MockDomElement("div")],
      ["islandCapsule", new MockDomElement("div")],
      ["islandStatus", new MockDomElement("div")],
      ["feederViewport", new MockDomElement("div")],
      ["islandClock", new MockDomElement("span")],
      ["islandEq", new MockDomElement("div")],
    ]);

    const { bridge, emit } = createMockBridge(createEmptySnapshot());

    const mockDoc = {
      readyState: "complete",
      documentElement: docRoot,
      getElementById: (id: string) => elements.get(id) ?? null,
      createElement: (tag: string) => new MockDomElement(tag),
      querySelectorAll: () => [],
      addEventListener: vi.fn(),
    };
    const mockWin = {
      receiptBridge: bridge,
      innerWidth: 1920,
      innerHeight: 1080,
      screenX: 0,
      screenY: 0,
      addEventListener: (event: string, handler: (ev: unknown) => void) => {
        const list = windowListeners.get(event) ?? [];
        list.push(handler);
        windowListeners.set(event, list);
      },
      removeEventListener: vi.fn(),
    };

    const setIntervalSpy = vi.spyOn(globalThis, "setInterval");
    const clearIntervalSpy = vi.spyOn(globalThis, "clearInterval");
    const suspendSpy = vi.spyOn(sfx, "suspend").mockResolvedValue();
    const disposeSpy = vi.spyOn(sfx, "dispose").mockImplementation(() => {});

    Object.assign(globalThis, {
      window: mockWin,
      document: mockDoc,
      HTMLElement: MockDomElement,
      HTMLTextAreaElement: MockTextAreaElement,
      HTMLButtonElement: MockButtonElement,
      Element: MockDomElement,
      Node: MockDomElement,
    });

    try {
      mountIslandWindow();

      // 初始待机态：零 setInterval
      expect(setIntervalSpy).not.toHaveBeenCalled();

      // 唤出后启动时钟轮询
      emit("session:visibility", { open: true, focusIme: true });
      expect(setIntervalSpy).toHaveBeenCalledTimes(1);

      // 隐藏后清除时钟轮询并主动 suspend sfx
      emit("session:visibility", { open: false, focusIme: false });
      expect(clearIntervalSpy).toHaveBeenCalledTimes(1);
      expect(suspendSpy).toHaveBeenCalledTimes(1);

      // beforeunload 卸载
      for (const handler of windowListeners.get("beforeunload") ?? []) {
        handler({});
      }
      expect(disposeSpy).toHaveBeenCalledTimes(1);
    } finally {
      Object.assign(globalThis, prevGlobals);
    }
  });

  it("mountMailboxWindow suspends sfx and leaves zero active rAF/intervals in hidden standby", () => {
    const prevGlobals = {
      window: globalThis.window,
      document: globalThis.document,
      HTMLElement: globalThis.HTMLElement,
      HTMLTextAreaElement: globalThis.HTMLTextAreaElement,
      HTMLButtonElement: globalThis.HTMLButtonElement,
      Element: globalThis.Element,
      Node: globalThis.Node,
      requestAnimationFrame: globalThis.requestAnimationFrame,
      cancelAnimationFrame: globalThis.cancelAnimationFrame,
    };

    const windowListeners = new Map<string, Array<(ev: unknown) => void>>();
    const docRoot = new MockDomElement("html");
    const elements = new Map<string, MockDomElement>([
      ["mailboxRoot", new MockDomElement("div")],
      ["mailboxUnit", new MockDomElement("div")],
      ["orbBadge", new MockDomElement("span")],
      ["stagingZone", new MockDomElement("div")],
      ["mbGearBtn", new MockButtonElement()],
      ["mbHistoryBasket", new MockDomElement("div")],
      ["mbRollStage", new MockDomElement("div")],
      ["mbRollMover", new MockDomElement("div")],
      ["mbRollScroll", new MockDomElement("div")],
      ["paperLeftTabs", new MockDomElement("div")],
      ["continuousPaper", new MockDomElement("div")],
    ]);

    const { bridge, emit } = createMockBridge(createEmptySnapshot());
    const rafEnv = createManualRafEnv();

    const mockDoc = {
      readyState: "complete",
      documentElement: docRoot,
      getElementById: (id: string) => elements.get(id) ?? null,
      createElement: (tag: string) => new MockDomElement(tag),
      createDocumentFragment: () => new MockDocumentFragment(),
      querySelectorAll: () => [],
      addEventListener: vi.fn(),
    };
    const mockWin = {
      receiptBridge: bridge,
      screen: { width: 1920, height: 1080 },
      addEventListener: (event: string, handler: (ev: unknown) => void) => {
        const list = windowListeners.get(event) ?? [];
        list.push(handler);
        windowListeners.set(event, list);
      },
      removeEventListener: vi.fn(),
    };

    const setIntervalSpy = vi.spyOn(globalThis, "setInterval");
    const suspendSpy = vi.spyOn(sfx, "suspend").mockResolvedValue();
    const disposeSpy = vi.spyOn(sfx, "dispose").mockImplementation(() => {});

    Object.assign(globalThis, {
      window: mockWin,
      document: mockDoc,
      HTMLElement: MockDomElement,
      HTMLTextAreaElement: MockTextAreaElement,
      HTMLButtonElement: MockButtonElement,
      Element: MockDomElement,
      Node: MockDomElement,
      requestAnimationFrame: rafEnv.requestAnimationFrame,
      cancelAnimationFrame: rafEnv.cancelAnimationFrame,
    });

    try {
      mountMailboxWindow();

      // 广播隐藏态快照：触发 setMailboxVisibility(false) -> sfx.suspend() 且零 rAF/定时器
      emit("store:broadcast", createEmptySnapshot({ mailboxVisible: false }));
      expect(suspendSpy).toHaveBeenCalled();
      expect(rafEnv.pending.size).toBe(0);
      expect(setIntervalSpy).not.toHaveBeenCalled();

      // beforeunload 卸载
      for (const handler of windowListeners.get("beforeunload") ?? []) {
        handler({});
      }
      expect(disposeSpy).toHaveBeenCalledTimes(1);
      expect(rafEnv.pending.size).toBe(0);
    } finally {
      Object.assign(globalThis, prevGlobals);
    }
  });

  it("FxFlightQueueController.dispose cancels active WAAPI animations and removes ghost DOM nodes", async () => {
    const stage = new MockDomElement("div");
    const cancelSpy = vi.fn();
    let rejectFinished!: () => void;

    const mockDoc = {
      createElement: (tag: string) => {
        const el = new MockDomElement(tag) as MockDomElement & {
          animate?: () => Animation;
        };
        el.animate = () =>
          ({
            cancel: () => {
              cancelSpy();
              rejectFinished();
            },
            finished: new Promise<void>((_res, rej) => {
              rejectFinished = () => rej(new Error("aborted"));
            }),
          }) as unknown as Animation;
        return el;
      },
    } as unknown as Document;

    const doneCalls: string[] = [];
    const controller = new FxFlightQueueController({
      bridge: {
        send: (_channel, payload) => {
          doneCalls.push(payload.flightId);
        },
      },
      runner: createDomFlightRunner(stage as unknown as HTMLElement, mockDoc),
    });

    const payload: FlightPayload = {
      flightId: "flight-dispose-1",
      kind: "tear-to-mailbox",
      fromScreen: { x: 400, y: 120 },
      toScreen: { x: 1800, y: 80 },
      displayOrigin: { x: 0, y: 0 },
      paperTheme: "warm",
    };

    const runPromise = controller.enqueue(payload);
    expect(stage.children.length).toBe(1);
    expect(controller.getActiveCount()).toBe(1);

    controller.dispose();
    await runPromise;

    expect(cancelSpy).toHaveBeenCalledTimes(1);
    expect(stage.children.length).toBe(0);
    expect(controller.getActiveCount()).toBe(0);
    expect(doneCalls).toEqual(["flight-dispose-1"]);
  });
});

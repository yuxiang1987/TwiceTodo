// tests/unit/sound.spec.ts
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_VOLUME } from "../../src/shared/domain";
import {
  clampVolume,
  createSoundEngine,
  sfx,
  type AudioBufferLike,
  type AudioBufferSourceNodeLike,
  type AudioContextLike,
  type AudioNodeLike,
  type AudioParamLike,
  type BiquadFilterNodeLike,
  type ConvolverNodeLike,
  type DynamicsCompressorNodeLike,
  type GainNodeLike,
  type OscillatorNodeLike,
} from "../../src/renderer/common/sound";
import { resolvePhysicalKeyLabel } from "../../src/renderer/island/ime-session";

interface ParamCall {
  readonly kind: "setValueAtTime" | "exponentialRampToValueAtTime";
  readonly value: number;
  readonly time: number;
}

class MockAudioParam implements AudioParamLike {
  value: number;
  readonly calls: ParamCall[] = [];

  constructor(initial = 0) {
    this.value = initial;
  }

  setValueAtTime(value: number, startTime: number): void {
    this.value = value;
    this.calls.push({ kind: "setValueAtTime", value, time: startTime });
  }

  exponentialRampToValueAtTime(value: number, endTime: number): void {
    this.value = value;
    this.calls.push({
      kind: "exponentialRampToValueAtTime",
      value,
      time: endTime,
    });
  }
}

class MockAudioNode implements AudioNodeLike {
  readonly connections: AudioNodeLike[] = [];
  disconnected = false;

  connect(destinationNode: AudioNodeLike): AudioNodeLike {
    this.connections.push(destinationNode);
    return destinationNode;
  }

  disconnect(): void {
    this.disconnected = true;
  }
}

class MockGainNode extends MockAudioNode implements GainNodeLike {
  readonly gain = new MockAudioParam(1);
}

class MockBiquadFilterNode
  extends MockAudioNode
  implements BiquadFilterNodeLike
{
  type: BiquadFilterType = "lowpass";
  readonly frequency = new MockAudioParam(350);
  readonly Q = new MockAudioParam(1);
}

class MockAudioBuffer implements AudioBufferLike {
  readonly numberOfChannels: number;
  readonly length: number;
  readonly sampleRate: number;
  readonly channels: Float32Array[];

  constructor(numberOfChannels: number, length: number, sampleRate: number) {
    this.numberOfChannels = numberOfChannels;
    this.length = length;
    this.sampleRate = sampleRate;
    this.channels = Array.from(
      { length: numberOfChannels },
      () => new Float32Array(length)
    );
  }

  getChannelData(channel: number): Float32Array {
    const data = this.channels[channel];
    if (!data) {
      throw new Error(`Invalid channel index: ${channel}`);
    }
    return data;
  }
}

class MockBufferSourceNode
  extends MockAudioNode
  implements AudioBufferSourceNodeLike
{
  buffer: AudioBufferLike | null = null;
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

class MockOscillatorNode extends MockAudioNode implements OscillatorNodeLike {
  type: OscillatorType = "sine";
  readonly frequency = new MockAudioParam(440);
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

class MockConvolverNode extends MockAudioNode implements ConvolverNodeLike {
  buffer: AudioBufferLike | null = null;
}

class MockDynamicsCompressorNode
  extends MockAudioNode
  implements DynamicsCompressorNodeLike
{
  readonly threshold = new MockAudioParam(-24);
  readonly knee = new MockAudioParam(30);
  readonly ratio = new MockAudioParam(12);
  readonly attack = new MockAudioParam(0.003);
  readonly release = new MockAudioParam(0.25);
}

class MockAudioContext implements AudioContextLike {
  state: AudioContextState = "running";
  currentTime = 1.0;
  sampleRate = 48000;
  readonly destination: AudioNodeLike = new MockAudioNode();

  readonly gains: MockGainNode[] = [];
  readonly filters: MockBiquadFilterNode[] = [];
  readonly oscillators: MockOscillatorNode[] = [];
  readonly buffers: MockAudioBuffer[] = [];
  readonly bufferSources: MockBufferSourceNode[] = [];
  readonly convolvers: MockConvolverNode[] = [];
  readonly compressors: MockDynamicsCompressorNode[] = [];

  resumeCalls = 0;
  closeCalls = 0;
  shouldRejectResume = false;
  shouldThrowOnCreateConvolver = false;
  shouldThrowOnCreateCompressor = false;

  resume(): Promise<void> {
    this.resumeCalls += 1;
    if (this.shouldRejectResume) {
      return Promise.reject(new Error("resume blocked"));
    }
    this.state = "running";
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.closeCalls += 1;
    this.state = "closed";
    return Promise.resolve();
  }

  createGain(): GainNodeLike {
    const node = new MockGainNode();
    this.gains.push(node);
    return node;
  }

  createBiquadFilter(): BiquadFilterNodeLike {
    const node = new MockBiquadFilterNode();
    this.filters.push(node);
    return node;
  }

  createOscillator(): OscillatorNodeLike {
    const node = new MockOscillatorNode();
    this.oscillators.push(node);
    return node;
  }

  createBuffer(
    numberOfChannels: number,
    length: number,
    sampleRate: number
  ): AudioBufferLike {
    const buf = new MockAudioBuffer(numberOfChannels, length, sampleRate);
    this.buffers.push(buf);
    return buf;
  }

  createBufferSource(): AudioBufferSourceNodeLike {
    const src = new MockBufferSourceNode();
    this.bufferSources.push(src);
    return src;
  }

  createConvolver(): ConvolverNodeLike {
    if (this.shouldThrowOnCreateConvolver) {
      throw new Error("convolver unavailable");
    }
    const conv = new MockConvolverNode();
    this.convolvers.push(conv);
    return conv;
  }

  createDynamicsCompressor(): DynamicsCompressorNodeLike {
    if (this.shouldThrowOnCreateCompressor) {
      throw new Error("compressor unavailable");
    }
    const comp = new MockDynamicsCompressorNode();
    this.compressors.push(comp);
    return comp;
  }

  getAllExponentialRampCalls(): ParamCall[] {
    const calls: ParamCall[] = [];
    for (const gain of this.gains) {
      for (const call of gain.gain.calls) {
        if (call.kind === "exponentialRampToValueAtTime") {
          calls.push(call);
        }
      }
    }
    for (const osc of this.oscillators) {
      for (const call of osc.frequency.calls) {
        if (call.kind === "exponentialRampToValueAtTime") {
          calls.push(call);
        }
      }
    }
    return calls;
  }
}

describe("sound engine (P1-T03 & P2-T05)", () => {
  it("exposes expected defaults and does not eagerly create AudioContext on import/creation", () => {
    const factory = vi.fn(() => new MockAudioContext());
    const engine = createSoundEngine({ createAudioContext: factory });

    expect(engine.getVolume()).toBe(DEFAULT_VOLUME);
    expect(engine.getVolume()).toBe(0.65);
    expect(engine.isMuted()).toBe(false);
    expect(engine.getSoundPack()).toBe("typewriter");
    expect(engine.isAudible()).toBe(true);
    expect(factory).not.toHaveBeenCalled();

    // 默认导出单例也具备相同初始配置
    expect(sfx.getVolume()).toBe(0.65);
    expect(sfx.isMuted()).toBe(false);
    expect(sfx.getSoundPack()).toBe("typewriter");
  });

  it("hard short-circuits when volume === 0 or muted === true without creating AudioContext or any nodes", () => {
    const ctx = new MockAudioContext();
    const factory = vi.fn(() => ctx);
    const engine = createSoundEngine({ createAudioContext: factory });

    engine.setVolume(0);
    expect(engine.isAudible()).toBe(false);
    engine.key("a");
    engine.previewPack("music");
    engine.space();
    engine.feed();
    engine.stepTick();
    engine.tear();
    engine.swallow();
    engine.stamp();
    engine.crumple();
    engine.mailboxAlert();

    expect(factory).toHaveBeenCalledTimes(0);
    expect(ctx.gains).toHaveLength(0);
    expect(ctx.filters).toHaveLength(0);
    expect(ctx.oscillators).toHaveLength(0);
    expect(ctx.bufferSources).toHaveLength(0);
    expect(ctx.convolvers).toHaveLength(0);

    engine.setVolume(0.65);
    engine.setMuted(true);
    expect(engine.isAudible()).toBe(false);
    engine.key("b");
    engine.previewPack("drop");
    engine.space();
    engine.feed();
    engine.stepTick();
    engine.tear();
    engine.swallow();
    engine.stamp();
    engine.crumple();
    engine.mailboxAlert();

    expect(factory).toHaveBeenCalledTimes(0);
    expect(ctx.gains).toHaveLength(0);
    expect(ctx.filters).toHaveLength(0);
    expect(ctx.oscillators).toHaveLength(0);
    expect(ctx.bufferSources).toHaveLength(0);
    expect(ctx.convolvers).toHaveLength(0);
  });

  it("updates masterGain on mute/unmute, clamps invalid volumes, syncs from settings, and supports dispose", () => {
    const contexts: MockAudioContext[] = [];
    const factory = vi.fn(() => {
      const ctx = new MockAudioContext();
      contexts.push(ctx);
      return ctx;
    });
    const engine = createSoundEngine({ createAudioContext: factory });

    expect(clampVolume(Number.NaN)).toBe(DEFAULT_VOLUME);
    expect(clampVolume(Number.POSITIVE_INFINITY)).toBe(DEFAULT_VOLUME);
    expect(clampVolume(Number.NEGATIVE_INFINITY)).toBe(DEFAULT_VOLUME);
    expect(clampVolume(-1)).toBe(0);
    expect(clampVolume(2)).toBe(1);
    expect(clampVolume(0.42)).toBe(0.42);

    engine.space();
    expect(factory).toHaveBeenCalledTimes(1);
    const ctx = contexts[0]!;
    const masterGain = ctx.gains[0]!;
    const compressor = ctx.compressors[0]!;
    expect(masterGain.gain.value).toBe(0.65);
    expect(masterGain.connections).toContain(compressor);
    expect(compressor.connections).toContain(ctx.destination);
    expect(compressor.threshold.value).toBe(-8);
    expect(compressor.knee.value).toBe(12);
    expect(compressor.ratio.value).toBe(6);
    expect(compressor.attack.value).toBe(0.002);
    expect(compressor.release.value).toBe(0.08);

    const sourcesBeforeMute = ctx.bufferSources.length;
    const gainsBeforeMute = ctx.gains.length;

    engine.setMuted(true);
    expect(masterGain.gain.value).toBe(0);
    expect(engine.isAudible()).toBe(false);

    engine.key("x");
    engine.swallow();
    expect(ctx.bufferSources).toHaveLength(sourcesBeforeMute);
    expect(ctx.gains).toHaveLength(gainsBeforeMute);
    expect(ctx.oscillators).toHaveLength(0);

    engine.setMuted(false);
    expect(masterGain.gain.value).toBe(0.65);
    expect(engine.isAudible()).toBe(true);

    engine.setVolume(Number.NaN);
    expect(engine.getVolume()).toBe(DEFAULT_VOLUME);
    engine.setVolume(-1);
    expect(engine.getVolume()).toBe(0);
    expect(masterGain.gain.value).toBe(0);
    engine.setVolume(2);
    expect(engine.getVolume()).toBe(1);
    expect(masterGain.gain.value).toBe(1);
    engine.setVolume(Number.POSITIVE_INFINITY);
    expect(engine.getVolume()).toBe(DEFAULT_VOLUME);
    expect(masterGain.gain.value).toBe(DEFAULT_VOLUME);

    engine.syncFromSettings({
      volume: 0.35,
      muted: true,
      soundPack: "marimba",
    });
    expect(engine.getVolume()).toBe(0.35);
    expect(engine.isMuted()).toBe(true);
    expect(engine.getSoundPack()).toBe("marimba");
    expect(masterGain.gain.value).toBe(0);

    engine.syncFromSettings({
      volume: 0.5,
      muted: false,
      soundPack: "typewriter",
    });
    expect(engine.getVolume()).toBe(0.5);
    expect(engine.isMuted()).toBe(false);
    expect(masterGain.gain.value).toBe(0.5);

    engine.dispose();
    expect(ctx.closeCalls).toBe(1);
    expect(masterGain.disconnected).toBe(true);
    expect(compressor.disconnected).toBe(true);
    expect(ctx.convolvers[0]!.disconnected).toBe(true);
    expect(ctx.gains[1]!.disconnected).toBe(true);
    engine.space();
    expect(factory).toHaveBeenCalledTimes(2);
  });

  it("initializes 1.45s stereo ConvolverNode reverb bus, DynamicsCompressorNode limiter, and gracefully degrades when absent or throwing", () => {
    const ctx = new MockAudioContext();
    ctx.sampleRate = 48000;
    const engine = createSoundEngine({
      createAudioContext: () => ctx,
      random: () => 1,
    });

    engine.setSoundPack("music");
    engine.key("A");

    expect(ctx.convolvers).toHaveLength(1);
    expect(ctx.compressors).toHaveLength(1);
    const masterGain = ctx.gains[0]!;
    const reverbSend = ctx.gains[1]!;
    const convolver = ctx.convolvers[0]!;
    const compressor = ctx.compressors[0]!;
    expect(reverbSend.gain.value).toBeCloseTo(0.22, 6);
    expect(reverbSend.connections).toContain(convolver);
    expect(convolver.connections).toContain(masterGain);
    expect(masterGain.connections).toContain(compressor);
    expect(compressor.connections).toContain(ctx.destination);

    const irBuf = convolver.buffer as MockAudioBuffer;
    expect(irBuf).not.toBeNull();
    expect(irBuf.numberOfChannels).toBe(2);
    expect(irBuf.length).toBe(Math.floor(48000 * 1.45));
    const ch0 = irBuf.getChannelData(0);
    const ch1 = irBuf.getChannelData(1);
    // random() === 1 => (1 * 2 - 1) = +1，验证 (1 - i/len)^3 指数衰减包络
    expect(ch0[0]).toBeCloseTo(1, 5);
    expect(ch1[0]).toBeCloseTo(1, 5);
    expect(ch0[Math.floor(irBuf.length / 2)]).toBeCloseTo(Math.pow(0.5, 3), 4);
    expect(ch0[irBuf.length - 1]).toBeLessThan(0.0001);

    // 1. 兼容未提供 createConvolver() / createDynamicsCompressor() 的旧 Mock：优雅降级直连 destination
    const legacyCtx = new MockAudioContext();
    const legacyWithoutOptionalNodes: AudioContextLike = {
      get state() {
        return legacyCtx.state;
      },
      get currentTime() {
        return legacyCtx.currentTime;
      },
      get sampleRate() {
        return legacyCtx.sampleRate;
      },
      destination: legacyCtx.destination,
      resume: () => legacyCtx.resume(),
      close: () => legacyCtx.close(),
      createGain: () => legacyCtx.createGain(),
      createBiquadFilter: () => legacyCtx.createBiquadFilter(),
      createOscillator: () => legacyCtx.createOscillator(),
      createBuffer: (ch, len, sr) => legacyCtx.createBuffer(ch, len, sr),
      createBufferSource: () => legacyCtx.createBufferSource(),
    };
    const legacyEngine = createSoundEngine({
      createAudioContext: () => legacyWithoutOptionalNodes,
    });
    legacyEngine.setSoundPack("drop");
    expect(() => legacyEngine.key("H")).not.toThrow();
    expect(legacyCtx.oscillators).toHaveLength(1);
    expect(legacyCtx.compressors).toHaveLength(0);
    expect(legacyCtx.gains[0]!.connections).toEqual([legacyCtx.destination]);
    const legacyEnv = legacyCtx.oscillators[0]!.connections[0] as MockGainNode;
    expect(legacyEnv.connections).toEqual([legacyCtx.gains[0]]);

    // 2. createConvolver() & createDynamicsCompressor() 抛错时同样安全降级直通干声与 destination
    const throwingCtx = new MockAudioContext();
    throwingCtx.shouldThrowOnCreateConvolver = true;
    throwingCtx.shouldThrowOnCreateCompressor = true;
    const throwingEngine = createSoundEngine({
      createAudioContext: () => throwingCtx,
    });
    throwingEngine.setSoundPack("marimba");
    expect(() => throwingEngine.key("E")).not.toThrow();
    expect(throwingCtx.oscillators).toHaveLength(2);
    expect(throwingCtx.convolvers).toHaveLength(0);
    expect(throwingCtx.compressors).toHaveLength(0);
    expect(throwingCtx.gains[0]!.connections).toEqual([throwingCtx.destination]);
  });

  it("synthesizes all 4 key() sound packs with deterministic pentatonic mapping and wet reverb routing", () => {
    const PENTA = [0, 2, 4, 7, 9];
    const calcPenta = (ch: string | undefined, base: number, octaves: number) => {
      const cp = ch && ch.length > 0 ? (ch.codePointAt(0) ?? 65) : 65;
      const idx = cp % (octaves * 5);
      const oct = Math.floor(idx / 5);
      const semi = PENTA[idx % 5]! + oct * 12;
      return base * Math.pow(2, semi / 12);
    };

    // 1. typewriter（纯干声，无混响，随机频偏 [1750, 2430]）
    const ctxMin = new MockAudioContext();
    const engineMin = createSoundEngine({
      createAudioContext: () => ctxMin,
      random: () => 0,
    });
    engineMin.key("a");

    expect(ctxMin.oscillators).toHaveLength(0);
    expect(ctxMin.bufferSources).toHaveLength(2);
    expect((ctxMin.bufferSources[0]!.buffer as MockAudioBuffer).length).toBe(
      Math.floor(48000 * 0.042)
    );
    expect(ctxMin.filters[0]!.type).toBe("bandpass");
    expect(ctxMin.filters[0]!.frequency.value).toBeCloseTo(1750, 6);
    expect(ctxMin.filters[0]!.Q.value).toBeCloseTo(1.35, 6);
    const twGain0 = ctxMin.filters[0]!.connections[0] as MockGainNode;
    expect(twGain0.gain.value).toBeCloseTo(0.82, 6);
    expect(twGain0.connections).toEqual([ctxMin.gains[0]]);

    expect((ctxMin.bufferSources[1]!.buffer as MockAudioBuffer).length).toBe(
      Math.floor(48000 * 0.02)
    );
    expect(ctxMin.filters[1]!.type).toBe("bandpass");
    expect(ctxMin.filters[1]!.frequency.value).toBeCloseTo(310, 6);
    expect(ctxMin.filters[1]!.Q.value).toBeCloseTo(1.0, 6);
    const twGain1 = ctxMin.filters[1]!.connections[0] as MockGainNode;
    expect(twGain1.gain.value).toBeCloseTo(0.36, 6);
    expect(twGain1.connections).toEqual([ctxMin.gains[0]]);

    const ctxMax = new MockAudioContext();
    const engineMax = createSoundEngine({
      createAudioContext: () => ctxMax,
      random: () => 1,
    });
    engineMax.key("z");
    expect(ctxMax.filters[0]!.frequency.value).toBeCloseTo(2430, 6);

    // 2. music（3 八度 C4=261.63Hz 五声音阶 + 2x泛音 + 3000Hz 10ms 琴槌噪声 + 湿声混响）
    const ctxMusic = new MockAudioContext();
    const engineMusic = createSoundEngine({ createAudioContext: () => ctxMusic });
    engineMusic.setSoundPack("music");
    engineMusic.key("H");

    const musicFreq = calcPenta("H", 261.63, 3);
    const musicMaster = ctxMusic.gains[0]!;
    const musicReverbSend = ctxMusic.gains[1]!;
    expect(ctxMusic.oscillators).toHaveLength(2);
    expect(ctxMusic.oscillators[0]!.frequency.calls[0]?.value).toBeCloseTo(
      musicFreq,
      5
    );
    expect(ctxMusic.oscillators[1]!.frequency.calls[0]?.value).toBeCloseTo(
      musicFreq * 2,
      5
    );
    const mEnv0 = ctxMusic.oscillators[0]!.connections[0] as MockGainNode;
    const mEnv1 = ctxMusic.oscillators[1]!.connections[0] as MockGainNode;
    expect(mEnv0.gain.calls[1]?.value).toBeCloseTo(0.17, 6);
    expect(mEnv0.gain.calls[2]?.time).toBeCloseTo(1.0 + 0.003 + 0.72, 6);
    expect(mEnv0.connections).toEqual([musicMaster, musicReverbSend]);
    expect(mEnv1.gain.calls[1]?.value).toBeCloseTo(0.05, 6);
    expect(mEnv1.gain.calls[2]?.time).toBeCloseTo(1.0 + 0.003 + 0.32, 6);
    expect(mEnv1.connections).toEqual([musicMaster, musicReverbSend]);

    expect(ctxMusic.bufferSources).toHaveLength(1);
    expect((ctxMusic.bufferSources[0]!.buffer as MockAudioBuffer).length).toBe(
      Math.floor(48000 * 0.01)
    );
    expect(ctxMusic.filters[0]!.frequency.value).toBeCloseTo(3000, 6);
    expect((ctxMusic.filters[0]!.connections[0] as MockGainNode).gain.value).toBeCloseTo(
      0.06,
      6
    );

    // 3. drop（2 八度 A4=440Hz + 0.55f->1.5f 55ms 指数上滑 150ms + 湿声混响）
    const ctxDrop = new MockAudioContext();
    const engineDrop = createSoundEngine({ createAudioContext: () => ctxDrop });
    engineDrop.setSoundPack("drop");
    engineDrop.key("灵");

    const dropFreq = calcPenta("灵", 440, 2);
    expect(ctxDrop.bufferSources).toHaveLength(0);
    expect(ctxDrop.oscillators).toHaveLength(1);
    const dropOsc = ctxDrop.oscillators[0]!;
    expect(dropOsc.frequency.calls[0]?.value).toBeCloseTo(dropFreq * 0.55, 5);
    expect(dropOsc.frequency.calls[1]).toEqual({
      kind: "exponentialRampToValueAtTime",
      value: expect.closeTo(dropFreq * 1.5, 5),
      time: 1.0 + 0.055,
    });
    const dropEnv = dropOsc.connections[0] as MockGainNode;
    expect(dropEnv.gain.calls[1]?.value).toBeCloseTo(0.25, 6);
    expect(dropEnv.gain.calls[2]?.time).toBeCloseTo(1.0 + 0.003 + 0.15, 6);
    expect(dropEnv.connections).toEqual([ctxDrop.gains[0], ctxDrop.gains[1]]);

    // 4. marimba（2 八度 C4=261.63Hz + 4x木质泛音 + 900Hz 10ms 槌击噪声 + 湿声混响）
    const ctxMarimba = new MockAudioContext();
    const engineMarimba = createSoundEngine({
      createAudioContext: () => ctxMarimba,
    });
    engineMarimba.setSoundPack("marimba");
    engineMarimba.key(undefined); // 默认按 cp=65('A') 确定性映射

    const marimbaFreq = calcPenta(undefined, 261.63, 2);
    expect(ctxMarimba.oscillators).toHaveLength(2);
    expect(ctxMarimba.oscillators[0]!.frequency.calls[0]?.value).toBeCloseTo(
      marimbaFreq,
      5
    );
    expect(ctxMarimba.oscillators[1]!.frequency.calls[0]?.value).toBeCloseTo(
      marimbaFreq * 4,
      5
    );
    const marEnv0 = ctxMarimba.oscillators[0]!.connections[0] as MockGainNode;
    const marEnv1 = ctxMarimba.oscillators[1]!.connections[0] as MockGainNode;
    expect(marEnv0.gain.calls[1]?.value).toBeCloseTo(0.21, 6);
    expect(marEnv0.gain.calls[2]?.time).toBeCloseTo(1.0 + 0.003 + 0.38, 6);
    expect(marEnv0.connections).toEqual([ctxMarimba.gains[0], ctxMarimba.gains[1]]);
    expect(marEnv1.gain.calls[1]?.value).toBeCloseTo(0.06, 6);
    expect(marEnv1.gain.calls[2]?.time).toBeCloseTo(1.0 + 0.003 + 0.1, 6);
    expect(marEnv1.connections).toEqual([ctxMarimba.gains[0], ctxMarimba.gains[1]]);

    expect(ctxMarimba.bufferSources).toHaveLength(1);
    expect((ctxMarimba.bufferSources[0]!.buffer as MockAudioBuffer).length).toBe(
      Math.floor(48000 * 0.01)
    );
    expect(ctxMarimba.filters[0]!.frequency.value).toBeCloseTo(900, 6);
    expect(
      (ctxMarimba.filters[0]!.connections[0] as MockGainNode).gain.value
    ).toBeCloseTo(0.08, 6);
  });

  it('plays "H"-"E"-"Y" arpeggio on WebAudio timeline via previewPack() at 110ms steps without mutating soundPack', () => {
    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
    try {
      const ctx = new MockAudioContext();
      ctx.currentTime = 3.0;
      const engine = createSoundEngine({ createAudioContext: () => ctx });

      expect(engine.getSoundPack()).toBe("typewriter");
      engine.previewPack("drop");

      // 不污染当前持久化 soundPack 状态，且零 setTimeout 调度
      expect(engine.getSoundPack()).toBe("typewriter");
      expect(setTimeoutSpy).not.toHaveBeenCalled();

      expect(ctx.oscillators).toHaveLength(3);
      expect(ctx.oscillators[0]!.startedAt).toBeCloseTo(3.0, 6);
      expect(ctx.oscillators[1]!.startedAt).toBeCloseTo(3.11, 6);
      expect(ctx.oscillators[2]!.startedAt).toBeCloseTo(3.22, 6);

      // 不传参数时预览当前 soundPack（typewriter：每音 2 个 noise，共 6 个 bufferSource）
      engine.previewPack();
      expect(ctx.bufferSources).toHaveLength(6);
      expect(ctx.bufferSources[0]!.startedAt).toBeCloseTo(3.0, 6);
      expect(ctx.bufferSources[2]!.startedAt).toBeCloseTo(3.11, 6);
      expect(ctx.bufferSources[4]!.startedAt).toBeCloseTo(3.22, 6);
    } finally {
      setTimeoutSpy.mockRestore();
    }
  });

  it("synthesizes space(), feed(), stepTick(), tear(), swallow(), stamp(), crumple(), and mailboxAlert() with exact parameters and timing offsets", () => {
    const ctx = new MockAudioContext();
    ctx.currentTime = 2.5;
    let randVal = 0.5;
    const engine = createSoundEngine({
      createAudioContext: () => ctx,
      random: () => randVal,
    });

    const gainOfNoise = (srcIdx: number) =>
      ctx.filters[srcIdx]!.connections[0] as MockGainNode;
    const lenOfNoise = (srcIdx: number) =>
      (ctx.bufferSources[srcIdx]!.buffer as MockAudioBuffer).length;

    // 1. space()
    engine.space();
    expect(ctx.bufferSources).toHaveLength(1);
    expect(lenOfNoise(0)).toBe(Math.floor(48000 * 0.036));
    expect(ctx.filters[0]!.frequency.value).toBeCloseTo(960, 6);
    expect(ctx.filters[0]!.Q.value).toBeCloseTo(0.9, 6);
    expect(gainOfNoise(0).gain.value).toBeCloseTo(0.46, 6);
    expect(ctx.bufferSources[0]!.startedAt).toBeCloseTo(2.5, 6);

    // 2. feed()
    const feedStartIdx = ctx.bufferSources.length;
    engine.feed();
    expect(ctx.bufferSources).toHaveLength(feedStartIdx + 2);
    expect(lenOfNoise(feedStartIdx)).toBe(Math.floor(48000 * 0.075));
    expect(ctx.filters[feedStartIdx]!.frequency.value).toBeCloseTo(560, 6);
    expect(ctx.filters[feedStartIdx]!.Q.value).toBeCloseTo(0.9, 6);
    expect(gainOfNoise(feedStartIdx).gain.value).toBeCloseTo(0.52, 6);
    expect(ctx.bufferSources[feedStartIdx]!.startedAt).toBeCloseTo(2.5, 6);

    expect(lenOfNoise(feedStartIdx + 1)).toBe(Math.floor(48000 * 0.025));
    expect(ctx.filters[feedStartIdx + 1]!.frequency.value).toBeCloseTo(2400, 6);
    expect(ctx.filters[feedStartIdx + 1]!.Q.value).toBeCloseTo(2.0, 6);
    expect(gainOfNoise(feedStartIdx + 1).gain.value).toBeCloseTo(0.22, 6);
    expect(ctx.bufferSources[feedStartIdx + 1]!.startedAt).toBeCloseTo(
      2.52,
      6
    );

    // 3. stepTick() (r = 0.5 -> 680 + 70 = 750Hz; r = 0 -> 680Hz; r = 1 -> 820Hz)
    const tickStartIdx = ctx.bufferSources.length;
    randVal = 0.5;
    engine.stepTick();
    expect(ctx.bufferSources).toHaveLength(tickStartIdx + 2);
    expect(lenOfNoise(tickStartIdx)).toBe(Math.floor(48000 * 0.036));
    expect(ctx.filters[tickStartIdx]!.frequency.value).toBeCloseTo(750, 6);
    expect(ctx.filters[tickStartIdx]!.Q.value).toBeCloseTo(1.1, 6);
    expect(gainOfNoise(tickStartIdx).gain.value).toBeCloseTo(0.36, 6);
    expect(ctx.bufferSources[tickStartIdx]!.startedAt).toBeCloseTo(2.5, 6);

    expect(lenOfNoise(tickStartIdx + 1)).toBe(Math.floor(48000 * 0.014));
    expect(ctx.filters[tickStartIdx + 1]!.frequency.value).toBeCloseTo(2450, 6);
    expect(ctx.filters[tickStartIdx + 1]!.Q.value).toBeCloseTo(2.2, 6);
    expect(gainOfNoise(tickStartIdx + 1).gain.value).toBeCloseTo(0.16, 6);
    expect(ctx.bufferSources[tickStartIdx + 1]!.startedAt).toBeCloseTo(
      2.51,
      6
    );

    // 4. tear()
    const tearStartIdx = ctx.bufferSources.length;
    engine.tear();
    expect(ctx.bufferSources).toHaveLength(tearStartIdx + 2);
    expect(lenOfNoise(tearStartIdx)).toBe(Math.floor(48000 * 0.24));
    expect(ctx.filters[tearStartIdx]!.frequency.value).toBeCloseTo(2700, 6);
    expect(ctx.filters[tearStartIdx]!.Q.value).toBeCloseTo(0.85, 6);
    expect(gainOfNoise(tearStartIdx).gain.value).toBeCloseTo(0.62, 6);
    expect(ctx.bufferSources[tearStartIdx]!.startedAt).toBeCloseTo(2.5, 6);

    expect(lenOfNoise(tearStartIdx + 1)).toBe(Math.floor(48000 * 0.12));
    expect(ctx.filters[tearStartIdx + 1]!.frequency.value).toBeCloseTo(1200, 6);
    expect(ctx.filters[tearStartIdx + 1]!.Q.value).toBeCloseTo(0.8, 6);
    expect(gainOfNoise(tearStartIdx + 1).gain.value).toBeCloseTo(0.32, 6);
    expect(ctx.bufferSources[tearStartIdx + 1]!.startedAt).toBeCloseTo(
      2.55,
      6
    );

    // 5. swallow()
    const swallowNoiseIdx = ctx.bufferSources.length;
    engine.swallow();
    expect(ctx.oscillators).toHaveLength(1);
    const osc = ctx.oscillators[0]!;
    expect(osc.type).toBe("sine");
    expect(osc.startedAt).toBeCloseTo(2.5, 6);
    expect(osc.stoppedAt).toBeCloseTo(2.5 + 0.003 + 0.14 + 0.04, 6);
    expect(osc.frequency.calls).toEqual([
      { kind: "setValueAtTime", value: 320, time: 2.5 },
      { kind: "exponentialRampToValueAtTime", value: 640, time: 2.5 + 0.11 },
    ]);

    const oscEnv = osc.connections[0] as MockGainNode;
    expect(oscEnv.gain.calls[0]).toEqual({
      kind: "setValueAtTime",
      value: 0.0001,
      time: 2.5,
    });
    expect(oscEnv.gain.calls[1]).toEqual({
      kind: "exponentialRampToValueAtTime",
      value: 0.18,
      time: 2.5 + 0.003,
    });
    expect(oscEnv.gain.calls[2]).toEqual({
      kind: "exponentialRampToValueAtTime",
      value: 0.0001,
      time: 2.5 + 0.003 + 0.14,
    });

    expect(ctx.bufferSources).toHaveLength(swallowNoiseIdx + 1);
    expect(lenOfNoise(swallowNoiseIdx)).toBe(Math.floor(48000 * 0.09));
    expect(ctx.filters[swallowNoiseIdx]!.frequency.value).toBeCloseTo(420, 6);
    expect(ctx.filters[swallowNoiseIdx]!.Q.value).toBeCloseTo(0.9, 6);
    expect(ctx.bufferSources[swallowNoiseIdx]!.startedAt).toBeCloseTo(2.5, 6);

    // 6. stamp() (MF-02 校准参数)
    const stampNoiseIdx = ctx.bufferSources.length;
    const stampOscIdx = ctx.oscillators.length;
    engine.stamp();
    expect(ctx.bufferSources).toHaveLength(stampNoiseIdx + 2);
    expect(lenOfNoise(stampNoiseIdx)).toBe(Math.floor(48000 * 0.11));
    expect(ctx.filters[stampNoiseIdx]!.frequency.value).toBeCloseTo(190, 6);
    expect(ctx.filters[stampNoiseIdx]!.Q.value).toBeCloseTo(0.7, 6);
    expect(gainOfNoise(stampNoiseIdx).gain.value).toBeCloseTo(0.72, 6);

    expect(lenOfNoise(stampNoiseIdx + 1)).toBe(Math.floor(48000 * 0.045));
    expect(ctx.filters[stampNoiseIdx + 1]!.frequency.value).toBeCloseTo(1600, 6);
    expect(ctx.filters[stampNoiseIdx + 1]!.Q.value).toBeCloseTo(1.1, 6);
    expect(gainOfNoise(stampNoiseIdx + 1).gain.value).toBeCloseTo(0.4, 6);
    expect(ctx.bufferSources[stampNoiseIdx + 1]!.startedAt).toBeCloseTo(
      2.506,
      6
    );
    expect(ctx.oscillators).toHaveLength(stampOscIdx + 1);
    const stampOscEnv = ctx.oscillators[stampOscIdx]!.connections[0] as MockGainNode;
    expect(stampOscEnv.gain.calls[1]?.value).toBeCloseTo(0.18, 6);

    // 7. crumple() (PL-02: 7 段非均匀纯 WebAudio 时间轴覆盖 494ms 匹配 540ms 揉团动画)
    const crumpleStartIdx = ctx.bufferSources.length;
    const expectedCrumpleOffsets = [0, 0.048, 0.104, 0.172, 0.258, 0.352, 0.436];
    randVal = 0.5;
    engine.crumple();
    expect(ctx.bufferSources).toHaveLength(
      crumpleStartIdx + expectedCrumpleOffsets.length
    );
    for (let i = 0; i < expectedCrumpleOffsets.length; i += 1) {
      const idx = crumpleStartIdx + i;
      expect(lenOfNoise(idx)).toBe(Math.floor(48000 * 0.058));
      expect(ctx.filters[idx]!.frequency.value).toBeCloseTo(
        1050 + 0.5 * 1900,
        6
      );
      expect(ctx.filters[idx]!.Q.value).toBeCloseTo(1.0, 6);
      expect(gainOfNoise(idx).gain.value).toBeCloseTo(
        i === expectedCrumpleOffsets.length - 1 ? 0.36 : 0.42,
        6
      );
      expect(ctx.bufferSources[idx]!.startedAt).toBeCloseTo(
        2.5 + expectedCrumpleOffsets[i]!,
        6
      );
    }

    // 8. mailboxAlert() (PL-01: t=0 E6+2x 220ms, t=0.13 A6+2x 380ms, attack=0.006, t=0.24/0.26 feed)
    const alertOscIdx = ctx.oscillators.length;
    const alertNoiseIdx = ctx.bufferSources.length;
    engine.mailboxAlert();
    expect(ctx.oscillators).toHaveLength(alertOscIdx + 4);
    expect(ctx.oscillators[alertOscIdx]!.startedAt).toBeCloseTo(2.5, 6);
    expect(ctx.oscillators[alertOscIdx]!.frequency.calls[0]?.value).toBeCloseTo(
      1318.5,
      5
    );
    expect(ctx.oscillators[alertOscIdx + 1]!.startedAt).toBeCloseTo(2.5, 6);
    expect(ctx.oscillators[alertOscIdx + 1]!.frequency.calls[0]?.value).toBeCloseTo(
      2637,
      5
    );
    expect(ctx.oscillators[alertOscIdx + 2]!.startedAt).toBeCloseTo(2.63, 6);
    expect(ctx.oscillators[alertOscIdx + 2]!.frequency.calls[0]?.value).toBeCloseTo(
      1760,
      5
    );
    expect(ctx.oscillators[alertOscIdx + 3]!.startedAt).toBeCloseTo(2.63, 6);
    expect(ctx.oscillators[alertOscIdx + 3]!.frequency.calls[0]?.value).toBeCloseTo(
      3520,
      5
    );
    const alertEnv0 = ctx.oscillators[alertOscIdx]!.connections[0] as MockGainNode;
    const alertEnv1 = ctx.oscillators[alertOscIdx + 1]!.connections[0] as MockGainNode;
    const alertEnv2 = ctx.oscillators[alertOscIdx + 2]!.connections[0] as MockGainNode;
    const alertEnv3 = ctx.oscillators[alertOscIdx + 3]!.connections[0] as MockGainNode;
    expect(alertEnv0.gain.calls[1]?.value).toBeCloseTo(0.18, 6);
    expect(alertEnv0.gain.calls[1]?.time).toBeCloseTo(2.5 + 0.006, 6);
    expect(alertEnv0.gain.calls[2]?.time).toBeCloseTo(2.5 + 0.006 + 0.22, 6);
    expect(alertEnv0.connections).toEqual([ctx.gains[0], ctx.gains[1]]);
    expect(alertEnv1.gain.calls[1]?.value).toBeCloseTo(0.06, 6);
    expect(alertEnv2.gain.calls[1]?.value).toBeCloseTo(0.19, 6);
    expect(alertEnv2.gain.calls[1]?.time).toBeCloseTo(2.63 + 0.006, 6);
    expect(alertEnv2.gain.calls[2]?.time).toBeCloseTo(2.63 + 0.006 + 0.38, 6);
    expect(alertEnv2.connections).toEqual([ctx.gains[0], ctx.gains[1]]);
    expect(alertEnv3.gain.calls[1]?.value).toBeCloseTo(0.06, 6);

    expect(ctx.bufferSources).toHaveLength(alertNoiseIdx + 2);
    expect(ctx.bufferSources[alertNoiseIdx]!.startedAt).toBeCloseTo(2.74, 6);
    expect(gainOfNoise(alertNoiseIdx).gain.value).toBeCloseTo(0.48, 6);
    expect(ctx.bufferSources[alertNoiseIdx + 1]!.startedAt).toBeCloseTo(2.76, 6);
    expect(gainOfNoise(alertNoiseIdx + 1).gain.value).toBeCloseTo(0.2, 6);
  });

  it("resumes suspended context safely, degrades when AudioContext is missing, disconnects onended, and triggers within 5ms", async () => {
    const ctx = new MockAudioContext();
    ctx.state = "suspended";
    ctx.shouldRejectResume = true;

    const engine = createSoundEngine({ createAudioContext: () => ctx });
    expect(() => engine.swallow()).not.toThrow();
    expect(ctx.resumeCalls).toBeGreaterThanOrEqual(1);

    // 等待微任务确认 rejected resume 已被内部 catch，无未捕获异常
    await Promise.resolve();

    // 再次触发时 state 仍为 suspended，继续安全尝试 resume
    ctx.shouldRejectResume = false;
    engine.key("k");
    expect(ctx.state).toBe("running");

    // 校验 onended 自动断开释放所有中间节点
    const src = ctx.bufferSources[0]!;
    const filter = src.connections[0] as MockBiquadFilterNode;
    const gain = filter.connections[0] as MockGainNode;
    expect(src.onended).toBeTypeOf("function");
    src.onended?.();
    expect(src.disconnected).toBe(true);
    expect(filter.disconnected).toBe(true);
    expect(gain.disconnected).toBe(true);

    const osc = ctx.oscillators[0]!;
    const oscEnv = osc.connections[0] as MockGainNode;
    expect(osc.onended).toBeTypeOf("function");
    osc.onended?.();
    expect(osc.disconnected).toBe(true);
    expect(oscEnv.disconnected).toBe(true);

    // 无 AudioContext 时静默降级不抛错
    const noopEngine = createSoundEngine({ createAudioContext: () => null });
    expect(() => {
      noopEngine.key("a");
      noopEngine.space();
      noopEngine.feed();
      noopEngine.stepTick();
      noopEngine.tear();
      noopEngine.swallow();
    }).not.toThrow();

    // 触发延迟 < 5ms 断言（热路径）
    const startMs = performance.now();
    engine.key("a");
    const elapsedMs = performance.now() - startMs;
    expect(elapsedMs).toBeLessThan(5);
  });

  it("never passes <= 0 to exponentialRampToValueAtTime even under edge inputs", () => {
    const ctx = new MockAudioContext();
    const engine = createSoundEngine({ createAudioContext: () => ctx });

    engine.swallow();
    engine.stamp();
    engine.mailboxAlert();
    engine.previewPack("music");
    engine.previewPack("drop");
    engine.previewPack("marimba");
    engine.partial(440, 0.1, 0, { glideTo: 0, glide: 0.05 });
    engine.partial(440, 0.1, -0.5, { glideTo: -100, glide: 0.05 });
    engine.partial(0, 0.05, Number.NaN, { glideTo: 880, glide: 0.04 });

    const rampCalls = ctx.getAllExponentialRampCalls();
    expect(rampCalls.length).toBeGreaterThan(0);
    for (const call of rampCalls) {
      expect(call.value).toBeGreaterThan(0);
    }
    for (const osc of ctx.oscillators) {
      expect(osc.stoppedAt).not.toBeNull();
      expect(osc.stoppedAt!).toBeGreaterThan(osc.startedAt ?? 0);
    }
  });

  it("MF-01: maps distinct physical keys (KeyA/KeyS/KeyD/KeyF) via resolvePhysicalKeyLabel to distinct pentatonic pitches in music/drop/marimba", () => {
    const codes = ["KeyA", "KeyS", "KeyD", "KeyF"] as const;
    for (const pack of ["music", "drop", "marimba"] as const) {
      const freqs = codes.map((code) => {
        const ctx = new MockAudioContext();
        const engine = createSoundEngine({ createAudioContext: () => ctx });
        engine.setSoundPack(pack);
        engine.key(resolvePhysicalKeyLabel(code) ?? code);
        return Math.round((ctx.oscillators[0]?.frequency.calls[0]?.value ?? 0) * 100) / 100;
      });
      // 不再恒为 cp=65('A')，至少映射出 >= 3 个互异五声音阶频率（且 KeyA/KeyB/KeyC/KeyD 4 键全互异）
      expect(new Set(freqs).size).toBeGreaterThanOrEqual(3);
      expect(freqs.some((f) => f !== freqs[0])).toBe(true);

      const distinctCodes = ["KeyA", "KeyB", "KeyC", "KeyD"] as const;
      const distinctFreqs = distinctCodes.map((code) => {
        const ctx = new MockAudioContext();
        const engine = createSoundEngine({ createAudioContext: () => ctx });
        engine.setSoundPack(pack);
        engine.key(resolvePhysicalKeyLabel(code) ?? code);
        return Math.round((ctx.oscillators[0]?.frequency.calls[0]?.value ?? 0) * 100) / 100;
      });
      expect(new Set(distinctFreqs).size).toBe(distinctCodes.length);
    }
  });
});

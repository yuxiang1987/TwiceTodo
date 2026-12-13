// src/renderer/common/sound.ts
import {
  DEFAULT_VOLUME,
  type AppSettings,
  type SoundPackId,
} from "../../shared/domain";

export const DEFAULT_IDLE_SUSPEND_MS = 2800;

const MIN_EXP_RAMP_VALUE = 0.0001;
const MIN_PEAK_GAIN = 0.0002;
const DEFAULT_DECAY_POWER = 4;
const DEFAULT_ATTACK_SEC = 0.003;
const DEFAULT_GLIDE_SEC = 0.05;
const OSC_STOP_TAIL_SEC = 0.04;
const DEFAULT_SAMPLE_RATE = 44100;
const REVERB_IR_DURATION_SEC = 1.45;
const REVERB_SEND_GAIN = 0.22;
const COMPRESSOR_THRESHOLD_DB = -8;
const COMPRESSOR_KNEE_DB = 12;
const COMPRESSOR_RATIO = 6;
const COMPRESSOR_ATTACK_SEC = 0.002;
const COMPRESSOR_RELEASE_SEC = 0.08;
const CRUMPLE_OFFSETS_SEC: readonly number[] = [
  0, 0.048, 0.104, 0.172, 0.258, 0.352, 0.436,
];
const PENTA: readonly number[] = [0, 2, 4, 7, 9];
const PREVIEW_CHARS: readonly string[] = ["H", "E", "Y"];
const PREVIEW_STEP_SEC = 0.11;

export interface AudioParamLike {
  value: number;
  setValueAtTime(value: number, startTime: number): unknown;
  exponentialRampToValueAtTime(value: number, endTime: number): unknown;
}

export interface AudioNodeLike {
  connect(destinationNode: AudioNodeLike): unknown;
  disconnect(): void;
}

export interface GainNodeLike extends AudioNodeLike {
  readonly gain: AudioParamLike;
}

export interface BiquadFilterNodeLike extends AudioNodeLike {
  type: BiquadFilterType;
  readonly frequency: AudioParamLike;
  readonly Q: AudioParamLike;
}

export interface AudioBufferLike {
  getChannelData(channel: number): Float32Array;
}

export interface AudioBufferSourceNodeLike extends AudioNodeLike {
  buffer: AudioBufferLike | null;
  onended: (() => void) | null;
  start(when?: number): void;
  stop?(when?: number): void;
}

export interface OscillatorNodeLike extends AudioNodeLike {
  type: OscillatorType;
  readonly frequency: AudioParamLike;
  onended: (() => void) | null;
  start(when?: number): void;
  stop(when?: number): void;
}

export interface ConvolverNodeLike extends AudioNodeLike {
  buffer: AudioBufferLike | null;
}

export interface DynamicsCompressorNodeLike extends AudioNodeLike {
  readonly threshold: AudioParamLike;
  readonly knee: AudioParamLike;
  readonly ratio: AudioParamLike;
  readonly attack: AudioParamLike;
  readonly release: AudioParamLike;
}

export interface AudioContextLike {
  readonly state: AudioContextState | string;
  readonly currentTime: number;
  readonly sampleRate: number;
  readonly destination: AudioNodeLike;
  resume(): Promise<void>;
  suspend?(): Promise<void>;
  close?(): Promise<void>;
  createGain(): GainNodeLike;
  createBiquadFilter(): BiquadFilterNodeLike;
  createOscillator(): OscillatorNodeLike;
  createBuffer(
    numberOfChannels: number,
    length: number,
    sampleRate: number
  ): AudioBufferLike;
  createBufferSource(): AudioBufferSourceNodeLike;
  createConvolver?(): ConvolverNodeLike;
  createDynamicsCompressor?(): DynamicsCompressorNodeLike;
}

export interface NoiseOptions {
  readonly at?: number;
  readonly filterType?: BiquadFilterType;
  readonly decayPower?: number;
}

export interface PartialOptions {
  readonly at?: number;
  readonly type?: OscillatorType;
  readonly attack?: number;
  readonly glideTo?: number;
  readonly glide?: number;
  readonly reverb?: boolean;
}

export interface SoundEngineOptions {
  readonly createAudioContext?: () => AudioContextLike | null;
  readonly random?: () => number;
  readonly idleSuspendMs?: number;
}

export interface SoundEngine {
  getVolume(): number;
  setVolume(value: number): void;
  isMuted(): boolean;
  setMuted(muted: boolean): void;
  getSoundPack(): SoundPackId;
  setSoundPack(pack: SoundPackId): void;
  syncFromSettings(
    settings: Pick<AppSettings, "volume" | "muted" | "soundPack">
  ): void;
  isAudible(): boolean;
  suspend(): Promise<void>;
  dispose(): void;
  noise(
    dur: number,
    freq: number,
    q: number,
    gain: number,
    opts?: NoiseOptions
  ): void;
  partial(
    freq: number,
    dur: number,
    gain: number,
    opts?: PartialOptions
  ): void;
  key(ch?: string): void;
  previewPack(pack?: SoundPackId): void;
  space(): void;
  feed(): void;
  stepTick(): void;
  tear(): void;
  swallow(): void;
  stamp(): void;
  crumple(): void;
  deletePop(): void;
  mailboxAlert(): void;
}

export function clampVolume(value: number): number {
  if (!Number.isFinite(value)) {
    return DEFAULT_VOLUME;
  }
  return Math.max(0, Math.min(1, value));
}

type AudioContextConstructor = new () => AudioContextLike;

interface GlobalWithAudioContext {
  AudioContext?: AudioContextConstructor;
  webkitAudioContext?: AudioContextConstructor;
}

function createDefaultAudioContext(): AudioContextLike | null {
  const scope = globalThis as unknown as GlobalWithAudioContext;
  const Ctor = scope.AudioContext ?? scope.webkitAudioContext;
  if (typeof Ctor !== "function") {
    return null;
  }
  try {
    return new Ctor();
  } catch {
    return null;
  }
}

export function createSoundEngine(options?: SoundEngineOptions): SoundEngine {
  const createAudioContext =
    options?.createAudioContext ?? createDefaultAudioContext;
  const random = options?.random ?? Math.random;
  const rawIdleSuspendMs = options?.idleSuspendMs;
  const idleSuspendMs: number | null =
    rawIdleSuspendMs === undefined
      ? DEFAULT_IDLE_SUSPEND_MS
      : Number.isFinite(rawIdleSuspendMs) && rawIdleSuspendMs >= 0
        ? rawIdleSuspendMs
        : null;

  let volume = DEFAULT_VOLUME;
  let muted = false;
  let soundPack: SoundPackId = "typewriter";
  let audioCtx: AudioContextLike | null = null;
  let masterGain: GainNodeLike | null = null;
  let compressor: DynamicsCompressorNodeLike | null = null;
  let reverbSend: GainNodeLike | null = null;
  let convolver: ConvolverNodeLike | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let latestAudioEndAtMs = 0;

  function clearIdleTimer(): void {
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  }

  function getEffectiveGain(): number {
    return muted ? 0 : volume;
  }

  function syncMasterGain(): void {
    if (masterGain !== null) {
      masterGain.gain.value = getEffectiveGain();
    }
    if (getEffectiveGain() <= 0) {
      clearIdleTimer();
      void suspend();
    }
  }

  async function suspend(): Promise<void> {
    clearIdleTimer();
    latestAudioEndAtMs = 0;
    const ctx = audioCtx;
    if (
      ctx !== null &&
      ctx.state === "running" &&
      typeof ctx.suspend === "function"
    ) {
      try {
        await Promise.resolve(ctx.suspend()).catch(() => {
          // 静默兜底：忽略挂起态异常
        });
      } catch {
        // 静默兜底
      }
    }
  }

  function scheduleIdleSuspend(tailSec: number): void {
    if (
      idleSuspendMs === null ||
      audioCtx === null ||
      typeof audioCtx.suspend !== "function"
    ) {
      return;
    }
    const now = Date.now();
    const safeTailMs =
      Number.isFinite(tailSec) && tailSec > 0 ? tailSec * 1000 : 0;
    const candidateEndAtMs = now + safeTailMs;
    if (candidateEndAtMs > latestAudioEndAtMs) {
      latestAudioEndAtMs = candidateEndAtMs;
    }
    const delayMs = Math.max(
      idleSuspendMs,
      Math.ceil(latestAudioEndAtMs - now + idleSuspendMs)
    );
    clearIdleTimer();
    idleTimer = setTimeout(() => {
      idleTimer = null;
      void suspend();
    }, delayMs);
  }

  function resumeIfSuspended(ctx: AudioContextLike): void {
    if (ctx.state === "suspended") {
      try {
        void Promise.resolve(ctx.resume()).catch(() => {
          // 静默兜底：忽略未解锁或关闭态导致的 resume 异常
        });
      } catch {
        // 静默兜底
      }
    }
  }

  function ensureContext(): AudioContextLike | null {
    const effectiveGain = getEffectiveGain();
    if (effectiveGain <= 0) {
      return null;
    }

    if (audioCtx !== null && masterGain !== null) {
      clearIdleTimer();
      resumeIfSuspended(audioCtx);
      masterGain.gain.value = effectiveGain;
      return audioCtx;
    }

    let created: AudioContextLike | null = null;
    try {
      created = createAudioContext();
    } catch {
      return null;
    }
    if (created === null) {
      return null;
    }

    const gainNode = created.createGain();
    gainNode.gain.value = effectiveGain;

    let nextCompressor: DynamicsCompressorNodeLike | null = null;
    if (typeof created.createDynamicsCompressor === "function") {
      try {
        const compNode = created.createDynamicsCompressor();
        compNode.threshold.value = COMPRESSOR_THRESHOLD_DB;
        compNode.knee.value = COMPRESSOR_KNEE_DB;
        compNode.ratio.value = COMPRESSOR_RATIO;
        compNode.attack.value = COMPRESSOR_ATTACK_SEC;
        compNode.release.value = COMPRESSOR_RELEASE_SEC;
        gainNode.connect(compNode);
        compNode.connect(created.destination);
        nextCompressor = compNode;
      } catch {
        // 优雅降级：压缩器创建或连接失败时直连 destination
        nextCompressor = null;
        gainNode.connect(created.destination);
      }
    } else {
      gainNode.connect(created.destination);
    }

    let nextReverbSend: GainNodeLike | null = null;
    let nextConvolver: ConvolverNodeLike | null = null;
    if (typeof created.createConvolver === "function") {
      try {
        const sampleRate =
          Number.isFinite(created.sampleRate) && created.sampleRate > 0
            ? created.sampleRate
            : DEFAULT_SAMPLE_RATE;
        const irLen = Math.max(
          1,
          Math.floor(sampleRate * REVERB_IR_DURATION_SEC)
        );
        const irBuf = created.createBuffer(2, irLen, sampleRate);
        for (let ch = 0; ch < 2; ch += 1) {
          const channelData = irBuf.getChannelData(ch);
          for (let i = 0; i < irLen; i += 1) {
            const decay = 1 - i / irLen;
            channelData[i] = (random() * 2 - 1) * (decay * decay * decay);
          }
        }
        const convNode = created.createConvolver();
        convNode.buffer = irBuf;
        const sendNode = created.createGain();
        sendNode.gain.value = REVERB_SEND_GAIN;
        sendNode.connect(convNode);
        convNode.connect(gainNode);
        nextReverbSend = sendNode;
        nextConvolver = convNode;
      } catch {
        // 优雅降级：混响创建失败时安全直通干声
        nextReverbSend = null;
        nextConvolver = null;
      }
    }

    audioCtx = created;
    masterGain = gainNode;
    compressor = nextCompressor;
    reverbSend = nextReverbSend;
    convolver = nextConvolver;
    clearIdleTimer();
    resumeIfSuspended(audioCtx);
    return audioCtx;
  }

  function noise(
    dur: number,
    freq: number,
    q: number,
    gain: number,
    opts?: NoiseOptions
  ): void {
    const c = ensureContext();
    if (c === null || masterGain === null) {
      return;
    }

    const safeDur = Number.isFinite(dur) && dur > 0 ? dur : 0.01;
    const sampleRate =
      Number.isFinite(c.sampleRate) && c.sampleRate > 0
        ? c.sampleRate
        : DEFAULT_SAMPLE_RATE;
    const len = Math.max(1, Math.floor(sampleRate * safeDur));
    const buf = c.createBuffer(1, len, sampleRate);
    const data = buf.getChannelData(0);
    const decayPower = opts?.decayPower ?? DEFAULT_DECAY_POWER;

    for (let i = 0; i < len; i += 1) {
      data[i] = (random() * 2 - 1) * Math.pow(1 - i / len, decayPower);
    }

    const t = c.currentTime + (opts?.at ?? 0);
    const src = c.createBufferSource();
    src.buffer = buf;

    const filter = c.createBiquadFilter();
    filter.type = opts?.filterType ?? "bandpass";
    filter.frequency.value = freq;
    filter.Q.value = q;

    const g = c.createGain();
    g.gain.value = gain;

    src.connect(filter);
    filter.connect(g);
    g.connect(masterGain);

    src.onended = () => {
      try {
        src.disconnect();
        filter.disconnect();
        g.disconnect();
      } catch {
        // 静默兜底
      }
    };

    src.start(t);
    scheduleIdleSuspend((opts?.at ?? 0) + safeDur);
  }

  function partial(
    freq: number,
    dur: number,
    gain: number,
    opts?: PartialOptions
  ): void {
    const c = ensureContext();
    if (c === null || masterGain === null) {
      return;
    }

    const safeFreq = Number.isFinite(freq) && freq > 0 ? Math.max(1, freq) : 1;
    const safeDur = Number.isFinite(dur) && dur > 0 ? dur : 0.01;
    const attack =
      opts?.attack !== undefined &&
      Number.isFinite(opts.attack) &&
      opts.attack >= 0
        ? opts.attack
        : DEFAULT_ATTACK_SEC;
    const t = c.currentTime + (opts?.at ?? 0);

    const osc = c.createOscillator();
    osc.type = opts?.type ?? "sine";
    osc.frequency.setValueAtTime(safeFreq, t);

    if (
      opts?.glideTo !== undefined &&
      Number.isFinite(opts.glideTo) &&
      opts.glideTo > 0
    ) {
      const glideDur =
        opts.glide !== undefined &&
        Number.isFinite(opts.glide) &&
        opts.glide > 0
          ? opts.glide
          : DEFAULT_GLIDE_SEC;
      osc.frequency.exponentialRampToValueAtTime(opts.glideTo, t + glideDur);
    }

    const env = c.createGain();
    const peakGain =
      Number.isFinite(gain) && gain > MIN_PEAK_GAIN ? gain : MIN_PEAK_GAIN;
    env.gain.setValueAtTime(MIN_EXP_RAMP_VALUE, t);
    env.gain.exponentialRampToValueAtTime(peakGain, t + attack);
    env.gain.exponentialRampToValueAtTime(
      MIN_EXP_RAMP_VALUE,
      t + attack + safeDur
    );

    osc.connect(env);
    env.connect(masterGain);
    if (opts?.reverb === true && reverbSend !== null) {
      env.connect(reverbSend);
    }

    osc.onended = () => {
      try {
        osc.disconnect();
        env.disconnect();
      } catch {
        // 静默兜底
      }
    };

    osc.start(t);
    osc.stop(t + attack + safeDur + OSC_STOP_TAIL_SEC);
    const reverbTailSec =
      opts?.reverb === true && reverbSend !== null ? REVERB_IR_DURATION_SEC : 0;
    scheduleIdleSuspend(
      (opts?.at ?? 0) + attack + safeDur + OSC_STOP_TAIL_SEC + reverbTailSec
    );
  }

  function pentatonicFreq(
    ch: string | undefined,
    baseFreq: number,
    octaves: number
  ): number {
    const cp = ch && ch.length > 0 ? (ch.codePointAt(0) ?? 65) : 65;
    const idx = cp % (octaves * PENTA.length);
    const oct = Math.floor(idx / PENTA.length);
    const semi = PENTA[idx % PENTA.length]! + oct * 12;
    return baseFreq * Math.pow(2, semi / 12);
  }

  function playKeyForPack(
    pack: SoundPackId,
    ch?: string,
    at = 0
  ): void {
    if (ensureContext() === null) {
      return;
    }
    switch (pack) {
      case "typewriter":
        noise(0.042, 1750 + random() * 680, 1.35, 0.82, { at });
        noise(0.02, 310, 1.0, 0.36, { at });
        break;
      case "music": {
        const f = pentatonicFreq(ch, 261.63, 3);
        partial(f, 0.72, 0.17, { at, type: "sine", reverb: true });
        partial(f * 2, 0.32, 0.05, { at, type: "sine", reverb: true });
        noise(0.01, 3000, 1.2, 0.06, { at });
        break;
      }
      case "drop": {
        const f = pentatonicFreq(ch, 440, 2);
        partial(f * 0.55, 0.15, 0.25, {
          at,
          type: "sine",
          glideTo: f * 1.5,
          glide: 0.055,
          reverb: true,
        });
        break;
      }
      case "marimba": {
        const f = pentatonicFreq(ch, 261.63, 2);
        partial(f, 0.38, 0.21, { at, type: "sine", reverb: true });
        partial(f * 4, 0.1, 0.06, { at, type: "sine", reverb: true });
        noise(0.01, 900, 1.2, 0.08, { at });
        break;
      }
    }
  }

  function key(ch?: string): void {
    playKeyForPack(soundPack, ch);
  }

  function previewPack(pack?: SoundPackId): void {
    if (ensureContext() === null) {
      return;
    }
    const targetPack = pack ?? soundPack;
    for (let i = 0; i < PREVIEW_CHARS.length; i += 1) {
      playKeyForPack(targetPack, PREVIEW_CHARS[i], i * PREVIEW_STEP_SEC);
    }
  }

  function space(): void {
    noise(0.036, 960, 0.9, 0.46);
  }

  function feed(): void {
    noise(0.075, 560, 0.9, 0.52);
    noise(0.025, 2400, 2.0, 0.22, { at: 0.02 });
  }

  function stepTick(): void {
    noise(0.036, 680 + random() * 140, 1.1, 0.36);
    noise(0.014, 2450, 2.2, 0.16, { at: 0.01 });
  }

  function tear(): void {
    noise(0.24, 2700, 0.85, 0.62);
    noise(0.12, 1200, 0.8, 0.32, { at: 0.05 });
  }

  function swallow(): void {
    partial(320, 0.14, 0.18, { glideTo: 640, glide: 0.11 });
    noise(0.09, 420, 0.9, 0.45);
  }

  function stamp(): void {
    if (ensureContext() === null) {
      return;
    }
    // 110ms 190Hz Q=0.7 gain=0.72 低频桌面冲击 + 190->72Hz 低频顿击(0.18) + 45ms 1600Hz Q=1.1 gain=0.4 木柄瞬态
    noise(0.11, 190, 0.7, 0.72);
    partial(190, 0.11, 0.18, { glideTo: 72, glide: 0.075 });
    noise(0.045, 1600, 1.1, 0.4, { at: 0.006 });
  }

  function crumple(): void {
    if (ensureContext() === null) {
      return;
    }
    // 7 段非均匀纯 WebAudio 时间轴（覆盖 494ms 匹配 540ms 揉团动画），零 setTimeout
    for (let i = 0; i < CRUMPLE_OFFSETS_SEC.length; i += 1) {
      const freq = 1050 + random() * 1900;
      const gain = i === CRUMPLE_OFFSETS_SEC.length - 1 ? 0.36 : 0.42;
      noise(0.058, freq, 1.0, gain, { at: CRUMPLE_OFFSETS_SEC[i]! });
    }
  }

  function deletePop(): void {
    if (ensureContext() === null) {
      return;
    }
    // 85ms 极简清脆删除轻弹音（440Hz -> 190Hz 柔滑下降 + 18ms 轻微气声）
    partial(440, 0.085, 0.16, {
      at: 0,
      type: "sine",
      attack: 0.004,
      glideTo: 190,
      glide: 0.068,
    });
    noise(0.018, 2200, 1.4, 0.12, { at: 0 });
  }

  function mailboxAlert(): void {
    if (ensureContext() === null) {
      return;
    }
    // t=0ms E6(1318.5Hz) + 2x泛音 220ms -> t=130ms A6(1760Hz) + 2x泛音 380ms -> t=240ms 衔接步进走纸声
    partial(1318.5, 0.22, 0.18, {
      at: 0,
      type: "sine",
      attack: 0.006,
      reverb: true,
    });
    partial(1318.5 * 2, 0.22, 0.06, {
      at: 0,
      type: "sine",
      attack: 0.006,
      reverb: true,
    });
    partial(1760, 0.38, 0.19, {
      at: 0.13,
      type: "sine",
      attack: 0.006,
      reverb: true,
    });
    partial(1760 * 2, 0.38, 0.06, {
      at: 0.13,
      type: "sine",
      attack: 0.006,
      reverb: true,
    });
    noise(0.075, 560, 0.9, 0.48, { at: 0.24 });
    noise(0.025, 2400, 2.0, 0.2, { at: 0.26 });
  }

  function dispose(): void {
    clearIdleTimer();
    latestAudioEndAtMs = 0;
    const ctx = audioCtx;
    const prevMaster = masterGain;
    const prevCompressor = compressor;
    const prevSend = reverbSend;
    const prevConvolver = convolver;
    audioCtx = null;
    masterGain = null;
    compressor = null;
    reverbSend = null;
    convolver = null;
    try {
      prevSend?.disconnect();
    } catch {
      // 静默兜底
    }
    try {
      prevConvolver?.disconnect();
    } catch {
      // 静默兜底
    }
    try {
      prevMaster?.disconnect();
    } catch {
      // 静默兜底
    }
    try {
      prevCompressor?.disconnect();
    } catch {
      // 静默兜底
    }
    if (ctx !== null && typeof ctx.close === "function") {
      try {
        void Promise.resolve(ctx.close()).catch(() => {
          // 静默兜底
        });
      } catch {
        // 静默兜底
      }
    }
  }

  return {
    getVolume: () => volume,
    setVolume(value: number) {
      volume = clampVolume(value);
      syncMasterGain();
    },
    isMuted: () => muted,
    setMuted(nextMuted: boolean) {
      muted = Boolean(nextMuted);
      syncMasterGain();
    },
    getSoundPack: () => soundPack,
    setSoundPack(pack: SoundPackId) {
      soundPack = pack;
    },
    syncFromSettings(
      settings: Pick<AppSettings, "volume" | "muted" | "soundPack">
    ) {
      volume = clampVolume(settings.volume);
      muted = Boolean(settings.muted);
      soundPack = settings.soundPack;
      syncMasterGain();
    },
    isAudible: () => !muted && volume > 0,
    suspend,
    dispose,
    noise,
    partial,
    key,
    previewPack,
    space,
    feed,
    stepTick,
    tear,
    swallow,
    stamp,
    crumple,
    deletePop,
    mailboxAlert,
  };
}

export const sfx: SoundEngine = createSoundEngine();

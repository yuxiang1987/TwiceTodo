// src/main/hotkey-fsm.ts

export type ModifierGroup = "Ctrl" | "Alt" | "Shift";
export type DoubleTapKey = string;

export type FsmPhase =
  | "IDLE"
  | "FIRST_DOWN"
  | "WAIT_SECOND_DOWN"
  | "SECOND_DOWN"
  | "POISONED";

export interface RawKeySignal {
  type: "keydown" | "keyup";
  /** 统一采用物理键位 code，彻底免疫 Windows 中文输入法 e.key === "Process" 污染 */
  code: string;
  timestamp: number;
  repeat?: boolean;
}

export interface DoubleTapFsmOptions<K extends DoubleTapKey = ModifierGroup> {
  /** 两次独立点按间隔最大时间窗（与 PRD/TDD 统一对齐为 450ms） */
  maxGapMs?: number;
  /** 单次点按（按下到抬起）最大允许驻留时长，超过视为长按抑制，默认 250ms */
  maxHoldMs?: number;
  /** 允许触发双击的键集合；默认仅 Ctrl/Alt/Shift，避免普通打字误触发 */
  allowedKeys?: Iterable<K>;
  onTrigger: (key: K) => void;
}

export const DEFAULT_MAX_GAP_MS = 450;
export const DEFAULT_MAX_HOLD_MS = 250;

export function normalizeModifierCode(code: string): ModifierGroup | null {
  if (code === "ControlLeft" || code === "ControlRight") return "Ctrl";
  if (code === "AltLeft" || code === "AltRight") return "Alt";
  if (code === "ShiftLeft" || code === "ShiftRight") return "Shift";
  return null;
}

const DOUBLE_TAP_CODE_SET = new Set<string>(["Tab", "Space", "Enter", "Backspace"]);

/** 将物理键码归一化为双击监听键标识（支持修饰键与常规字母/数字/功能键） */
export function normalizeDoubleTapKey(code: string): DoubleTapKey | null {
  const mod = normalizeModifierCode(code);
  if (mod) return mod;
  if (code === "MetaLeft" || code === "MetaRight") return "Meta";
  if (/^Key[A-Z]$/.test(code) || /^Digit[0-9]$/.test(code)) return code;
  if (DOUBLE_TAP_CODE_SET.has(code)) return code;
  return null;
}

export class ModifierDoubleTapDetector<K extends DoubleTapKey = ModifierGroup> {
  private phase: FsmPhase = "IDLE";
  private targetMod: K | null = null;
  private downAt = 0;
  private firstUpAt = 0;
  private readonly pressedCodes = new Set<string>();
  private allowedKeys: Set<string>;
  private readonly maxGapMs: number;
  private readonly maxHoldMs: number;
  private readonly onTrigger: (key: K) => void;

  constructor(opts: DoubleTapFsmOptions<K>) {
    this.maxGapMs = opts.maxGapMs ?? DEFAULT_MAX_GAP_MS;
    this.maxHoldMs = opts.maxHoldMs ?? DEFAULT_MAX_HOLD_MS;
    this.allowedKeys = new Set<string>(
      opts.allowedKeys ?? ["Ctrl", "Alt", "Shift"]
    );
    this.onTrigger = opts.onTrigger;
  }

  public setAllowedKeys(keys: Iterable<K>): void {
    this.allowedKeys = new Set<string>(keys);
    if (this.targetMod !== null && !this.allowedKeys.has(this.targetMod)) {
      this.reset();
    }
  }

  public getPhase(): FsmPhase {
    return this.phase;
  }

  public getPressedCount(): number {
    return this.pressedCodes.size;
  }

  /**
   * 全局离散鼠标按键按下或滚轮滚动时由 drt-hook ("ev":"ptr") 调用，
   * 抑制 Ctrl+左键多选 / Ctrl+滚轮缩放 及两次点按间穿插鼠标操作。
   */
  public poisonByPointer(): void {
    if (this.pressedCodes.size > 0 || this.phase !== "IDLE") {
      this.phase = this.pressedCodes.size > 0 ? "POISONED" : "IDLE";
      this.targetMod = null;
      this.downAt = 0;
      this.firstUpAt = 0;
    }
  }

  public feed(sig: RawKeySignal): void {
    const normalized = normalizeDoubleTapKey(sig.code);
    const mod = (normalized && this.allowedKeys.has(normalized) ? normalized : null) as K | null;

    if (sig.type === "keydown") {
      const isAutoRepeat = Boolean(sig.repeat) || this.pressedCodes.has(sig.code);
      this.pressedCodes.add(sig.code);

      // 任何长按自动重复，或非目标修饰键按下，立即打入 POISONED 污染锁定态
      if (isAutoRepeat || !mod) {
        this.phase = "POISONED";
        return;
      }

      // 同时按下了两个不同修饰键（如 Ctrl+Alt / Ctrl+Shift 切输入法），立即抑制
      if (this.pressedCodes.size > 1) {
        this.phase = "POISONED";
        return;
      }

      if (this.phase === "IDLE") {
        this.phase = "FIRST_DOWN";
        this.targetMod = mod;
        this.downAt = sig.timestamp;
        return;
      }

      if (this.phase === "WAIT_SECOND_DOWN") {
        if (mod === this.targetMod && sig.timestamp - this.firstUpAt <= this.maxGapMs) {
          this.phase = "SECOND_DOWN";
          this.downAt = sig.timestamp;
        } else {
          // 换了另一个修饰键或已超 maxGapMs，重置并作为新一次 FIRST_DOWN 起点
          this.phase = "FIRST_DOWN";
          this.targetMod = mod;
          this.downAt = sig.timestamp;
        }
        return;
      }

      this.phase = "POISONED";
      return;
    }

    // keyup 分支
    this.pressedCodes.delete(sig.code);

    if (this.phase === "POISONED") {
      if (this.pressedCodes.size === 0) {
        this.reset();
      }
      return;
    }

    if (!mod || mod !== this.targetMod) {
      if (this.pressedCodes.size === 0) {
        this.reset();
      } else {
        this.phase = "POISONED";
      }
      return;
    }

    const holdDuration = sig.timestamp - this.downAt;
    if (holdDuration > this.maxHoldMs) {
      // 单次按住超过 maxHoldMs 视为长按，不计入双击
      this.reset();
      return;
    }

    if (this.phase === "FIRST_DOWN") {
      this.phase = "WAIT_SECOND_DOWN";
      this.firstUpAt = sig.timestamp;
    } else if (this.phase === "SECOND_DOWN") {
      // 严格校验两次点按 keyup 间隔 <= maxGapMs，且期间未穿插任何其他键或鼠标事件
      if (sig.timestamp - this.firstUpAt <= this.maxGapMs) {
        const triggered = this.targetMod;
        this.reset();
        this.onTrigger(triggered);
      } else {
        this.reset();
      }
    }
  }

  public reset(): void {
    this.phase = "IDLE";
    this.targetMod = null;
    this.downAt = 0;
    this.firstUpAt = 0;
  }

  /** 子进程停止或重启时清空所有按下键位与状态，防止丢失 keyup 导致永久卡键 */
  public clearAll(): void {
    this.pressedCodes.clear();
    this.reset();
  }
}

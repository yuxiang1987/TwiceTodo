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
/** 超过此毫秒数未再收到 keydown 续期的按键视为切窗/系统吞掉 keyup 的幽灵键，自动清理 */
export const DEFAULT_STALE_KEY_TIMEOUT_MS = 1000;
/** 切窗组合键（如 Alt+Tab / Win+Tab / Win+Shift+S）丢 keyup 后，目标键按下时自动清理早于此阈值的非目标幽灵键 */
const STALE_NON_TARGET_KEY_MS = 250;
/** 目标修饰键自身丢 keyup 后，超过此阈值再次收到非 repeat keydown 视为全新按下而非自动重复 */
const STALE_SELF_KEY_MS = 420;

export function normalizeModifierCode(code: string): ModifierGroup | null {
  if (code === "ControlLeft" || code === "ControlRight") return "Ctrl";
  if (code === "AltLeft" || code === "AltRight") return "Alt";
  if (code === "ShiftLeft" || code === "ShiftRight") return "Shift";
  return null;
}

const DOUBLE_TAP_CODE_SET = new Set<string>(["Tab", "Space", "Enter", "Backspace"]);
/** Windows IME 上屏/组字虚拟合成键码（VK_PROCESSKEY=229, VK_PACKET=231, 0xFF=255），经常无配对 keyup，绝不参与快捷键状态机 */
const IGNORED_IME_VIRTUAL_CODES = new Set<string>(["Key_229", "Key_231", "Key_255"]);

function isModifierPhysicalCode(code: string): boolean {
  return (
    code === "ControlLeft" ||
    code === "ControlRight" ||
    code === "AltLeft" ||
    code === "AltRight" ||
    code === "ShiftLeft" ||
    code === "ShiftRight" ||
    code === "MetaLeft" ||
    code === "MetaRight"
  );
}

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
  private readonly pressedAt = new Map<string, number>();
  private allowedKeys: Set<string>;
  private readonly maxGapMs: number;
  private readonly maxHoldMs: number;
  private readonly staleKeyTimeoutMs: number;
  private readonly onTrigger: (key: K) => void;

  constructor(opts: DoubleTapFsmOptions<K>) {
    this.maxGapMs = opts.maxGapMs ?? DEFAULT_MAX_GAP_MS;
    this.maxHoldMs = opts.maxHoldMs ?? DEFAULT_MAX_HOLD_MS;
    this.staleKeyTimeoutMs = DEFAULT_STALE_KEY_TIMEOUT_MS;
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
    return this.pressedAt.size;
  }

  /**
   * 清理因 Windows Alt+Tab / Win+Tab / 切换高权限窗口丢失 keyup 而残留的幽灵键。
   * 正常长按会产生 OS auto-repeat 不断刷新 pressedAt 时间戳，不会被误清。
   */
  private pruneStalePressed(now: number, maxAgeMs = this.staleKeyTimeoutMs): void {
    for (const [code, ts] of this.pressedAt) {
      if (now < ts || now - ts > maxAgeMs) {
        this.pressedAt.delete(code);
      }
    }
    if (
      this.pressedAt.size === 0 &&
      (this.phase === "POISONED" || this.phase === "FIRST_DOWN" || this.phase === "SECOND_DOWN")
    ) {
      this.reset();
    }
  }

  /**
   * 全局离散鼠标按键按下或滚轮滚动时由 drt-hook ("ev":"ptr") 调用，
   * 抑制 Ctrl+左键多选 / Ctrl+滚轮缩放 及两次点按间穿插鼠标操作。
   */
  public poisonByPointer(timestamp?: number): void {
    if (timestamp !== undefined) {
      this.pruneStalePressed(timestamp);
    }
    if (this.pressedAt.size > 0 || this.phase !== "IDLE") {
      this.phase = this.pressedAt.size > 0 ? "POISONED" : "IDLE";
      this.targetMod = null;
      this.downAt = 0;
      this.firstUpAt = 0;
    }
  }

  public feed(sig: RawKeySignal): void {
    // 忽略 Windows 中文输入法注入的虚拟合成键（VK_PROCESSKEY / VK_PACKET），防止打字时残留幽灵键阻塞双击 Alt
    if (IGNORED_IME_VIRTUAL_CODES.has(sig.code)) {
      return;
    }

    const normalized = normalizeDoubleTapKey(sig.code);
    const mod = (normalized && this.allowedKeys.has(normalized) ? normalized : null) as K | null;

    this.pruneStalePressed(sig.timestamp);

    if (sig.type === "keydown") {
      // 目标修饰键按下时：
      // 1) 清理早于 400ms 未再续期的非目标幽灵键（如 Alt+Tab 丢失 keyup 的 Tab/Meta）；
      // 2) 若当前按下的是修饰键（如 Alt），且 pressedAt 中仅有先于它按下的普通非修饰打字键（Key Rollover，如刚打完字手指尚未完全松开），
      //    直接清理那些非修饰残余键，避免打字结束后立刻双击 Alt 的第一下被误吞。
      if (mod) {
        const isCurrentModifier = isModifierPhysicalCode(sig.code);
        for (const [code, ts] of this.pressedAt) {
          if (code === sig.code) continue;
          const otherNorm = normalizeDoubleTapKey(code);
          const isOtherTarget = Boolean(otherNorm && this.allowedKeys.has(otherNorm));
          if (!isOtherTarget && sig.timestamp - ts > STALE_NON_TARGET_KEY_MS) {
            this.pressedAt.delete(code);
            continue;
          }
          if (isCurrentModifier && !isModifierPhysicalCode(code)) {
            this.pressedAt.delete(code);
          }
        }
        // 目标键自身若在 >650ms 前丢了 keyup 且本次非 repeat，视为全新按下而非长按重复
        const prevSelfTs = this.pressedAt.get(sig.code);
        if (
          prevSelfTs !== undefined &&
          !sig.repeat &&
          sig.timestamp - prevSelfTs > STALE_SELF_KEY_MS
        ) {
          this.pressedAt.delete(sig.code);
        }
        if (
          this.pressedAt.size === 0 &&
          (this.phase === "POISONED" || this.phase === "FIRST_DOWN" || this.phase === "SECOND_DOWN")
        ) {
          this.reset();
        }
      }

      const isAutoRepeat = Boolean(sig.repeat) || this.pressedAt.has(sig.code);
      this.pressedAt.set(sig.code, sig.timestamp);

      // 任何长按自动重复，或非目标修饰键按下，立即打入 POISONED 污染锁定态
      if (isAutoRepeat || !mod) {
        this.phase = "POISONED";
        return;
      }

      // 同时按下了两个不同修饰键（如 Ctrl+Alt / Ctrl+Shift 切输入法），立即抑制
      if (this.pressedAt.size > 1) {
        this.phase = "POISONED";
        return;
      }

      if (this.phase === "IDLE" || this.phase === "POISONED") {
        // 走到此处已确认：非 repeat、属于允许的目标双击键、且当前仅有这 1 个键按下。
        // 若此前残留 POISONED 锁定态，直接从本下开始全新 FIRST_DOWN，避免白吞双击第一下。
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
    const wasTracked = this.pressedAt.delete(sig.code);

    // 若该 keyup 属于已被清理的打字残余键（Key Rollover）或过期幽灵键，直接忽略，避免污染正在进行的双击
    if (!wasTracked && (!mod || mod !== this.targetMod)) {
      return;
    }

    if (this.phase === "POISONED") {
      if (this.pressedAt.size === 0) {
        this.reset();
      }
      return;
    }

    if (!mod || mod !== this.targetMod) {
      if (this.pressedAt.size === 0) {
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
        // 第 2 下抬起虽略超 maxGapMs，但单次按住合法（<= maxHoldMs），顺延作为新的第一次点按，避免多敲两下
        this.phase = "WAIT_SECOND_DOWN";
        this.firstUpAt = sig.timestamp;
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
    this.pressedAt.clear();
    this.reset();
  }
}

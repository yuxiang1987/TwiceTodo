// src/renderer/island/ime-session.ts
import {
  computeNextWeeklyDueAt,
  formatWeeklyRecurrenceLabel,
  sanitizeRecurrenceRule,
  type AppStateSnapshot,
  type DraftState,
  type RecurrenceRule,
  type TicketKind,
} from "../../shared/domain";
import type { IpcEventMap, IpcSendMap } from "../../shared/ipc-types";

export interface ImeComposingCheckEvent {
  readonly isComposing?: boolean;
  readonly keyCode?: number;
  readonly key?: string;
}

export interface ImeKeyEventLike extends ImeComposingCheckEvent {
  readonly code: string;
  readonly key: string;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
  readonly altKey?: boolean;
  readonly shiftKey?: boolean;
}

export interface CaretRectLike {
  readonly left: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

export interface ImeViewportBoundsLike {
  readonly top?: number;
  readonly bottom?: number;
  readonly left?: number;
  readonly right?: number;
  readonly imeHeight?: number;
  readonly imeWidth?: number;
}

export interface ImeAnchorStyle {
  readonly top: string;
  readonly left: string;
  readonly transform: string;
}

export type IslandSoundCue =
  | "key"
  | "space"
  | "backspace"
  | "enter"
  | "tab"
  | "submit";

export type ForwardKeyVisualPayload = IpcSendMap["session:forward-key-visual"];
export type VirtualKeyPayload = IpcEventMap["session:virtual-key"];

export type KeyDownHandledAction =
  | "none"
  | "composing-blocked"
  | "toggle-time-picker"
  | "toggle-kind"
  | "close-time-picker"
  | "select-due-preset"
  | "navigate-time-picker"
  | "request-close"
  | "submit"
  | "typing";

export interface KeyDownResult {
  readonly preventDefault: boolean;
  readonly handledAction: KeyDownHandledAction;
  readonly isComposing: boolean;
  readonly forwardedVisual: boolean;
}

export interface VirtualKeyResult {
  readonly interruptedComposition: boolean;
  readonly nextDraftText: string;
  readonly isPaperOpen: boolean;
  readonly action: VirtualKeyPayload["action"];
}

export type DuePresetId = "15m" | "30m" | "1h" | "tonight" | "clear";

export interface DuePresetOption {
  readonly id: DuePresetId;
  readonly keyHint: string;
  readonly label: string;
}

export interface ResolvedDuePreset {
  readonly dueOffsetMs: number | null;
  readonly dueAt: number | null;
  readonly dueLabel: string;
}

export type DraftSavePayload = Pick<
  DraftState,
  "markdownText" | "kind" | "pinned" | "pinLabel" | "dueOffsetMs" | "dueAt" | "dueLabel" | "recurrence"
>;

export const DRAFT_SAVE_DEBOUNCE_MS = 120;

export const DUE_PRESET_OPTIONS: readonly DuePresetOption[] = Object.freeze([
  { id: "15m", keyHint: "1", label: "15分钟后" },
  { id: "30m", keyHint: "2", label: "30分钟后" },
  { id: "1h", keyHint: "3", label: "1小时后" },
  { id: "tonight", keyHint: "4", label: "今晚 20:00" },
  { id: "clear", keyHint: "0", label: "清除提醒" },
]);

export interface ImeSessionState {
  readonly draftText: string;
  readonly draftKind: TicketKind;
  readonly composingText: string;
  readonly isComposing: boolean;
  readonly timePickerOpen: boolean;
  readonly timePickerIndex: number;
  readonly draftDueOffsetMs: number | null;
  readonly draftDueAt: number | null;
  readonly draftDueLabel: string;
  readonly reuseSerial: string | null;
  readonly editingTicketId: string | null;
  readonly nextSerialPreview: string;
  readonly displaySerial: string;
  readonly sessionOpen: boolean;
  readonly isPaperOpen: boolean;
}

export interface ImeSessionCallbacks {
  readonly onForwardKeyVisual?: (payload: ForwardKeyVisualPayload) => void;
  /** 仅在 island 预留单点音效回调钩子，P1-T02 不引入 WebAudio 合成引擎 */
  readonly onSoundHook?: (cue: IslandSoundCue, code?: string) => void;
  readonly onSubmit?: (snapshot: {
    readonly draftText: string;
    readonly draftDueLabel: string;
  }) => void;
  readonly onRequestClose?: (snapshot: {
    readonly preserveDraft: boolean;
    readonly draftText: string;
    readonly draftDueLabel: string;
  }) => void;
  readonly now?: () => number;
}

const IDLE_IME_ANCHOR: ImeAnchorStyle = Object.freeze({
  top: "44px",
  left: "50%",
  transform: "translateX(-50%)",
});

/** 100% 基于 KeyboardEvent.code 的物理键位查表（中文 IME Process/229 态下依然稳定命中） */
const PHYSICAL_KEY_LABELS: Readonly<Record<string, string>> = Object.freeze({
  KeyA: "A",
  KeyB: "B",
  KeyC: "C",
  KeyD: "D",
  KeyE: "E",
  KeyF: "F",
  KeyG: "G",
  KeyH: "H",
  KeyI: "I",
  KeyJ: "J",
  KeyK: "K",
  KeyL: "L",
  KeyM: "M",
  KeyN: "N",
  KeyO: "O",
  KeyP: "P",
  KeyQ: "Q",
  KeyR: "R",
  KeyS: "S",
  KeyT: "T",
  KeyU: "U",
  KeyV: "V",
  KeyW: "W",
  KeyX: "X",
  KeyY: "Y",
  KeyZ: "Z",
  Digit0: "0",
  Digit1: "1",
  Digit2: "2",
  Digit3: "3",
  Digit4: "4",
  Digit5: "5",
  Digit6: "6",
  Digit7: "7",
  Digit8: "8",
  Digit9: "9",
  Numpad0: "0",
  Numpad1: "1",
  Numpad2: "2",
  Numpad3: "3",
  Numpad4: "4",
  Numpad5: "5",
  Numpad6: "6",
  Numpad7: "7",
  Numpad8: "8",
  Numpad9: "9",
  Space: "SPACE",
  Backspace: "BKSP",
  Enter: "ENTER",
  NumpadEnter: "ENTER",
  Tab: "TAB",
  Escape: "ESC",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  Backquote: "`",
  Comma: ",",
  Period: ".",
  Slash: "/",
});

const MODIFIER_ONLY_CODES = new Set<string>([
  "ShiftLeft",
  "ShiftRight",
  "ControlLeft",
  "ControlRight",
  "AltLeft",
  "AltRight",
  "MetaLeft",
  "MetaRight",
  "CapsLock",
]);

/**
 * 组合判定中文/日文/韩文 IME 组字态（TDD §5.1）
 */
export function isImeComposingEvent(
  ev: ImeComposingCheckEvent,
  composingFlag: boolean
): boolean {
  return (
    composingFlag ||
    Boolean(ev.isComposing) ||
    ev.keyCode === 229 ||
    ev.key === "Process"
  );
}

/**
 * 判定当前 keydown 事件是否为明确的非组字普通按键（用于从丢失 compositionend 的卡死态自愈）
 */
export function isExplicitNonComposingKeyEvent(
  ev: Pick<ImeKeyEventLike, "code" | "key" | "isComposing" | "keyCode">
): boolean {
  return (
    ev.isComposing === false &&
    ev.keyCode !== 229 &&
    ev.key !== "Process" &&
    !MODIFIER_ONLY_CODES.has(ev.code)
  );
}

/**
 * 100% 基于 e.code 解析物理键位标签，严禁读取 e.key 防止 IME 返回 "Process" 失灵
 */
export function resolvePhysicalKeyLabel(code: string): string | null {
  if (!code) {
    return null;
  }
  const label = PHYSICAL_KEY_LABELS[code];
  return label !== undefined ? label : null;
}

/**
 * 双态候选框锚点定位计算（TDD §5.1 + P4-T02 E-02 视口夹紧）：
 * - 未吐纸待命态（caretRect 无效或零尺寸）固定锚定在灵动岛下方 (44px, 50%, translateX(-50%))，绝不退化到 (0, 0)；
 * - 已吐纸输入态实时跟随 .rcp-caret 的 (bottom + 2, left)，并在传入 viewportBounds 时夹紧于可见视口内。
 */
export function computeImeAnchorStyle(
  caretRect: CaretRectLike | null,
  viewportBounds?: ImeViewportBoundsLike | null
): ImeAnchorStyle {
  if (
    caretRect === null ||
    !Number.isFinite(caretRect.left) ||
    !Number.isFinite(caretRect.bottom) ||
    !Number.isFinite(caretRect.width) ||
    !Number.isFinite(caretRect.height) ||
    (caretRect.width <= 0 && caretRect.height <= 0)
  ) {
    return IDLE_IME_ANCHOR;
  }

  let top = Math.round(caretRect.bottom + 2);
  let left = Math.round(caretRect.left);

  if (viewportBounds !== undefined && viewportBounds !== null) {
    const minTop =
      viewportBounds.top !== undefined && Number.isFinite(viewportBounds.top)
        ? Math.round(viewportBounds.top)
        : 0;
    const maxBottom =
      viewportBounds.bottom !== undefined &&
      Number.isFinite(viewportBounds.bottom)
        ? viewportBounds.bottom
        : Number.POSITIVE_INFINITY;
    const imeHeight =
      viewportBounds.imeHeight !== undefined &&
      Number.isFinite(viewportBounds.imeHeight)
        ? viewportBounds.imeHeight
        : 24;
    const maxTop = Number.isFinite(maxBottom)
      ? Math.max(minTop, Math.round(maxBottom - imeHeight))
      : Number.POSITIVE_INFINITY;
    top = Math.min(Math.max(top, minTop), maxTop);

    if (
      viewportBounds.right !== undefined &&
      Number.isFinite(viewportBounds.right)
    ) {
      const minLeft =
        viewportBounds.left !== undefined &&
        Number.isFinite(viewportBounds.left)
          ? Math.round(viewportBounds.left)
          : 0;
      const imeWidth =
        viewportBounds.imeWidth !== undefined &&
        Number.isFinite(viewportBounds.imeWidth)
          ? viewportBounds.imeWidth
          : 220;
      const maxLeft = Math.max(
        minLeft,
        Math.round(viewportBounds.right - imeWidth)
      );
      left = Math.min(Math.max(left, minLeft), maxLeft);
    }
  }

  return {
    top: `${top}px`,
    left: `${left}px`,
    transform: "none",
  };
}

function resolveTypingSoundCue(code: string): IslandSoundCue | null {
  if (MODIFIER_ONLY_CODES.has(code)) {
    return null;
  }
  if (code === "Space") {
    return "space";
  }
  if (code === "Backspace") {
    return "backspace";
  }
  if (code === "Enter" || code === "NumpadEnter") {
    return "enter";
  }
  return "key";
}

export interface MarkdownEnterContinuationResult {
  readonly nextText: string;
  readonly nextCaret: number;
}

/**
 * Markdown 列表智能回车续行（无序列表 / 有序列表 / 待办复选框 / 引用块）：
 * - 非空列表项回车自动延续同级语法（有序列表自动递增，已完成 `- [x]` 延续为 `- [ ] `）；
 * - 空列表项再按回车自动清除前缀退出列表；
 * - 代码块（```）内或光标位于前缀之前时不触发，返回 null 交由默认换行处理。
 */
export function computeMarkdownEnterContinuation(
  text: string,
  selectionStart: number,
  selectionEnd: number = selectionStart
): MarkdownEnterContinuationResult | null {
  const len = text.length;
  const start = Math.max(0, Math.min(len, Math.floor(selectionStart)));
  const end = Math.max(start, Math.min(len, Math.floor(selectionEnd)));

  const lineStart = text.lastIndexOf("\n", start - 1) + 1;
  const lineEndIdx = text.indexOf("\n", end);
  const lineEnd = lineEndIdx === -1 ? len : lineEndIdx;

  // 若光标位于代码块围栏内，不触发列表续行
  const beforeLine = text.slice(0, lineStart);
  let fenceCount = 0;
  for (const prevLine of beforeLine.split("\n")) {
    if (prevLine.trimStart().startsWith("```")) {
      fenceCount += 1;
    }
  }
  if (fenceCount % 2 === 1) {
    return null;
  }

  const beforeCaretInLine = text.slice(lineStart, start);
  const afterCaretInLine = text.slice(end, lineEnd);

  const makeResult = (nextPrefix: string, contentBeforeCaret: string): MarkdownEnterContinuationResult => {
    if (contentBeforeCaret.trim().length === 0 && afterCaretInLine.trim().length === 0) {
      return {
        nextText: text.slice(0, lineStart) + text.slice(lineEnd),
        nextCaret: lineStart,
      };
    }
    const insertion = `\n${nextPrefix}`;
    return {
      nextText: text.slice(0, start) + insertion + text.slice(end),
      nextCaret: start + insertion.length,
    };
  };

  // 1. 待办任务列表：- [ ] / - [x] / * [ ] / + [ ]
  const taskMatch = /^([ \t]*)([-*+])([ \t]+)\[[ xX]\]([ \t]+)(.*)$/.exec(beforeCaretInLine);
  if (taskMatch) {
    const [, indent = "", bullet = "-", sp1 = " ", sp2 = " ", content = ""] = taskMatch;
    return makeResult(`${indent}${bullet}${sp1}[ ]${sp2}`, content);
  }

  // 2. 有序列表：1. / 1)
  const orderedMatch = /^([ \t]*)(\d+)([.)])([ \t]+)(.*)$/.exec(beforeCaretInLine);
  if (orderedMatch) {
    const [, indent = "", numStr = "1", delim = ".", sp = " ", content = ""] = orderedMatch;
    const nextNum = Number.parseInt(numStr, 10) + 1;
    return makeResult(`${indent}${nextNum}${delim}${sp}`, content);
  }

  // 3. 无序列表：- / * / +
  const unorderedMatch = /^([ \t]*)([-*+])([ \t]+)(.*)$/.exec(beforeCaretInLine);
  if (unorderedMatch) {
    const [, indent = "", bullet = "-", sp = " ", content = ""] = unorderedMatch;
    return makeResult(`${indent}${bullet}${sp}`, content);
  }

  // 4. 引用块：>
  const quoteMatch = /^([ \t]*)(>[ \t]?)(.*)$/.exec(beforeCaretInLine);
  if (quoteMatch) {
    const [, indent = "", , content = ""] = quoteMatch;
    return makeResult(`${indent}> `, content);
  }

  return null;
}

/**
 * 格式化灵动岛顶部实时时钟 (HH:mm)
 */
export function formatIslandClock(date: Date = new Date()): string {
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${hours}:${minutes}`;
}

/**
 * 计算提醒时间快捷档位对应的 dueOffsetMs / dueAt / dueLabel
 * - 15m / 30m / 1h：相对偏移
 * - tonight：今晚 20:00，若当前时间已 >= 20:00 则顺延为 明天 09:30
 * - clear：清除提醒
 */
export function resolveDuePreset(
  id: DuePresetId,
  now: number = Date.now()
): ResolvedDuePreset {
  switch (id) {
    case "15m": {
      const dueOffsetMs = 15 * 60_000;
      return { dueOffsetMs, dueAt: now + dueOffsetMs, dueLabel: "15分钟后" };
    }
    case "30m": {
      const dueOffsetMs = 30 * 60_000;
      return { dueOffsetMs, dueAt: now + dueOffsetMs, dueLabel: "30分钟后" };
    }
    case "1h": {
      const dueOffsetMs = 60 * 60_000;
      return { dueOffsetMs, dueAt: now + dueOffsetMs, dueLabel: "1小时后" };
    }
    case "tonight": {
      const base = new Date(now);
      const target = new Date(
        base.getFullYear(),
        base.getMonth(),
        base.getDate(),
        20,
        0,
        0,
        0
      );
      let dueLabel = "今晚 20:00";
      if (now >= target.getTime()) {
        target.setDate(target.getDate() + 1);
        target.setHours(9, 30, 0, 0);
        dueLabel = "明天 09:30";
      }
      const dueAt = target.getTime();
      return {
        dueOffsetMs: Math.max(0, dueAt - now),
        dueAt,
        dueLabel,
      };
    }
    case "clear":
      return { dueOffsetMs: null, dueAt: null, dueLabel: "" };
  }
}

/**
 * 动态计算内联时间预设条的展示文案：
 * - 当 option.id === "tonight" 时按当前时刻动态返回 "今晚 20:00" 或 "明天 09:30"，
 *   与 resolveDuePreset("tonight", now).dueLabel 保持 100% 一致；
 * - 其余选项直接返回 option.label。
 */
export function getDuePresetDisplayLabel(
  option: DuePresetOption,
  now: number = Date.now()
): string {
  if (option.id === "tonight") {
    return resolveDuePreset("tonight", now).dueLabel;
  }
  return option.label;
}

/**
 * 120ms 防抖草稿持久化调度器（按 Esc 关闭或提交时支持立即取消，消除竞态）
 */
export class DraftSaveScheduler {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pendingPayload: DraftSavePayload | null = null;
  private readonly debounceMs: number;
  private readonly onFlush: (payload: DraftSavePayload) => void;

  constructor(
    onFlush: (payload: DraftSavePayload) => void,
    debounceMs = DRAFT_SAVE_DEBOUNCE_MS
  ) {
    this.onFlush = onFlush;
    this.debounceMs = debounceMs;
  }

  public get hasPending(): boolean {
    return this.timer !== null;
  }

  public schedule(payload: DraftSavePayload): void {
    this.pendingPayload = { ...payload };
    if (this.timer !== null) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(() => {
      this.timer = null;
      const toSave = this.pendingPayload;
      this.pendingPayload = null;
      if (toSave !== null) {
        this.onFlush(toSave);
      }
    }, this.debounceMs);
  }

  public cancel(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.pendingPayload = null;
  }

  public flushNow(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const toSave = this.pendingPayload;
    this.pendingPayload = null;
    if (toSave !== null) {
      this.onFlush(toSave);
    }
  }
}

const TIME_PICKER_DIGIT_PRESETS: Readonly<Record<string, { id: DuePresetId; index: number }>> =
  Object.freeze({
    Digit1: { id: "15m", index: 0 },
    Numpad1: { id: "15m", index: 0 },
    Digit2: { id: "30m", index: 1 },
    Numpad2: { id: "30m", index: 1 },
    Digit3: { id: "1h", index: 2 },
    Numpad3: { id: "1h", index: 2 },
    Digit4: { id: "tonight", index: 3 },
    Numpad4: { id: "tonight", index: 3 },
    Digit0: { id: "clear", index: 4 },
    Numpad0: { id: "clear", index: 4 },
  });

/**
 * 灵动岛 IME 输入与打字会话纯逻辑控制器（零 DOM 依赖，100% 可单测）
 */
export class ImeSessionController {
  public draftText = "";
  public draftKind: TicketKind = "todo";
  public draftPinned = false;
  public draftPinLabel = "";
  public composingText = "";
  public isComposing = false;
  public timePickerOpen = false;
  public timePickerIndex = 0;
  public draftDueOffsetMs: number | null = null;
  public draftDueAt: number | null = null;
  public draftDueLabel = "";
  public draftRecurrence: RecurrenceRule | null = null;
  public reuseSerial: string | null = null;
  public editingTicketId: string | null = null;
  public nextSerialPreview = "NO.001";
  public sessionOpen = false;

  private readonly callbacks: ImeSessionCallbacks;

  constructor(callbacks: ImeSessionCallbacks = {}) {
    this.callbacks = callbacks;
  }

  /** 仅在真正有字符/预编辑串/时间条/已选提醒时吐纸（零残纸边） */
  public get isPaperOpen(): boolean {
    return (
      this.draftText.length > 0 ||
      this.composingText.length > 0 ||
      this.timePickerOpen ||
      this.draftDueLabel.length > 0 ||
      this.draftDueAt !== null
    );
  }

  public getDisplaySerial(): string {
    const reuse = this.reuseSerial?.trim();
    if (reuse && reuse.length > 0) {
      return reuse;
    }
    const preview = this.nextSerialPreview.trim();
    return preview.length > 0 ? preview : "NO.001";
  }

  public getDraftPayload(): DraftSavePayload {
    const isPinnedNote = this.draftKind === "note" && this.draftPinned;
    const cleanPinLabel = isPinnedNote ? this.draftPinLabel.trim().slice(0, 24) : "";
    return {
      markdownText: this.draftText,
      kind: this.draftKind,
      ...(isPinnedNote ? { pinned: true } : {}),
      ...(cleanPinLabel.length > 0 ? { pinLabel: cleanPinLabel } : {}),
      dueOffsetMs: this.draftKind === "note" ? null : this.draftDueOffsetMs,
      dueAt: this.draftKind === "note" ? null : this.draftDueAt,
      dueLabel: this.draftKind === "note" ? "" : this.draftDueLabel,
      recurrence: this.draftKind === "note" ? null : this.draftRecurrence,
    };
  }

  public getState(): ImeSessionState {
    return {
      draftText: this.draftText,
      draftKind: this.draftKind,
      composingText: this.composingText,
      isComposing: this.isComposing,
      timePickerOpen: this.timePickerOpen,
      timePickerIndex: this.timePickerIndex,
      draftDueOffsetMs: this.draftDueOffsetMs,
      draftDueAt: this.draftDueAt,
      draftDueLabel: this.draftDueLabel,
      reuseSerial: this.reuseSerial,
      editingTicketId: this.editingTicketId,
      nextSerialPreview: this.nextSerialPreview,
      displaySerial: this.getDisplaySerial(),
      sessionOpen: this.sessionOpen,
      isPaperOpen: this.isPaperOpen,
    };
  }

  public setSessionOpen(open: boolean): void {
    this.sessionOpen = open;
    if (!open) {
      this.isComposing = false;
      this.composingText = "";
      this.timePickerOpen = false;
    }
  }

  public setDraftKind(kind: TicketKind): void {
    this.draftKind = kind === "note" ? "note" : "todo";
    if (this.draftKind === "note") {
      this.timePickerOpen = false;
      this.draftDueOffsetMs = null;
      this.draftDueAt = null;
      this.draftDueLabel = "";
      this.draftRecurrence = null;
    } else {
      this.draftPinned = false;
      this.draftPinLabel = "";
    }
  }

  public setDraftPin(pinned: boolean, pinLabel = ""): void {
    this.draftPinned = this.draftKind === "note" && pinned;
    this.draftPinLabel = this.draftPinned ? pinLabel.trim().slice(0, 24) : "";
  }

  public toggleDraftKind(): TicketKind {
    this.setDraftKind(this.draftKind === "note" ? "todo" : "note");
    return this.draftKind;
  }

  public setDraftDue(due: ResolvedDuePreset): void {
    this.draftDueOffsetMs = due.dueOffsetMs;
    this.draftDueAt = due.dueAt;
    this.draftDueLabel = due.dueLabel.trim();
  }

  public applyDuePreset(id: DuePresetId, now?: number): ResolvedDuePreset {
    const timestamp = now ?? this.callbacks.now?.() ?? Date.now();
    const resolved = resolveDuePreset(id, timestamp);
    this.draftRecurrence = null;
    this.setDraftDue(resolved);
    this.timePickerOpen = false;
    return resolved;
  }

  public setWeeklyRecurrence(
    weekdays: readonly number[],
    timeHHMM: string,
    now?: number
  ): ResolvedDuePreset | null {
    const rule = sanitizeRecurrenceRule({ type: "weekly", weekdays, timeHHMM });
    if (!rule) {
      return null;
    }
    const timestamp = now ?? this.callbacks.now?.() ?? Date.now();
    const nextDueAt = computeNextWeeklyDueAt(rule.weekdays, rule.timeHHMM, timestamp);
    const dueLabel = formatWeeklyRecurrenceLabel(rule.weekdays, rule.timeHHMM);
    this.draftRecurrence = rule;
    const resolved: ResolvedDuePreset = {
      dueAt: nextDueAt,
      dueOffsetMs: nextDueAt !== null ? Math.max(0, nextDueAt - timestamp) : null,
      dueLabel,
    };
    this.setDraftDue(resolved);
    return resolved;
  }

  public setCustomDueDate(dueAt: number, now?: number): ResolvedDuePreset {
    const timestamp = now ?? this.callbacks.now?.() ?? Date.now();
    const d = new Date(dueAt);
    const n = new Date(timestamp);
    const pad = (v: number) => String(v).padStart(2, "0");
    const timeStr = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const isSameDay =
      d.getFullYear() === n.getFullYear() &&
      d.getMonth() === n.getMonth() &&
      d.getDate() === n.getDate();
    const tomorrow = new Date(n.getFullYear(), n.getMonth(), n.getDate() + 1);
    const isTomorrow =
      d.getFullYear() === tomorrow.getFullYear() &&
      d.getMonth() === tomorrow.getMonth() &&
      d.getDate() === tomorrow.getDate();
    const dueLabel = isSameDay
      ? `今天 ${timeStr}`
      : isTomorrow
        ? `明天 ${timeStr}`
        : `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${timeStr}`;
    const resolved: ResolvedDuePreset = {
      dueAt,
      dueOffsetMs: Math.max(0, dueAt - timestamp),
      dueLabel,
    };
    this.draftRecurrence = null;
    this.setDraftDue(resolved);
    return resolved;
  }

  public setDraftDueLabel(label: string): void {
    const trimmed = label.trim();
    this.draftDueLabel = trimmed;
    if (trimmed.length === 0) {
      this.draftDueOffsetMs = null;
      this.draftDueAt = null;
      this.draftRecurrence = null;
    }
  }

  public hydrateFromSnapshot(
    snapshot: AppStateSnapshot,
    options?: { syncDraft?: boolean }
  ): void {
    const preview = snapshot.nextSerialPreview?.trim();
    if (preview && preview.length > 0) {
      this.nextSerialPreview = preview;
    }

    if (options?.syncDraft !== false) {
      const draft = snapshot.draft;
      this.draftText = draft.markdownText ?? "";
      this.draftKind = draft.kind === "note" ? "note" : "todo";
      this.draftPinned = this.draftKind === "note" && Boolean(draft.pinned);
      this.draftPinLabel = this.draftPinned ? (draft.pinLabel ?? "").trim().slice(0, 24) : "";
      this.draftDueOffsetMs = draft.dueOffsetMs ?? null;
      this.draftDueAt = draft.dueAt ?? null;
      this.draftDueLabel = (draft.dueLabel ?? "").trim();
      this.draftRecurrence = sanitizeRecurrenceRule(draft.recurrence);
      const reuse = draft.reuseSerial?.trim();
      this.reuseSerial = reuse && reuse.length > 0 ? reuse : null;
      const editId = draft.editingTicketId?.trim();
      this.editingTicketId = editId && editId.length > 0 ? editId : null;
      if (!preview && typeof draft.previewSerial === "string" && draft.previewSerial.trim().length > 0) {
        this.nextSerialPreview = draft.previewSerial.trim();
      }
    }
  }

  public resetDraft(): void {
    this.draftText = "";
    this.draftKind = "todo";
    this.draftPinned = false;
    this.draftPinLabel = "";
    this.composingText = "";
    this.isComposing = false;
    this.timePickerOpen = false;
    this.timePickerIndex = 0;
    this.draftDueOffsetMs = null;
    this.draftDueAt = null;
    this.draftDueLabel = "";
    this.draftRecurrence = null;
    this.reuseSerial = null;
    this.editingTicketId = null;
  }

  private toggleTimePicker(): void {
    this.timePickerOpen = !this.timePickerOpen;
    if (this.timePickerOpen) {
      const matchedIndex =
        this.draftDueLabel === "明天 09:30"
          ? DUE_PRESET_OPTIONS.findIndex((opt) => opt.id === "tonight")
          : DUE_PRESET_OPTIONS.findIndex(
              (opt) => opt.id !== "clear" && opt.label === this.draftDueLabel
            );
      this.timePickerIndex = matchedIndex >= 0 ? matchedIndex : 0;
    }
  }

  public handleKeyDown(ev: ImeKeyEventLike): KeyDownResult {
    // 若先前 compositionend 丢失导致陈旧 isComposing 卡死，但当前已明确是非组字普通按键，立即自愈复位
    if (this.isComposing && isExplicitNonComposingKeyEvent(ev)) {
      this.isComposing = false;
      this.composingText = "";
    }

    const composing = isImeComposingEvent(ev, this.isComposing);
    const isAltT =
      Boolean(ev.altKey) &&
      !ev.ctrlKey &&
      !ev.metaKey &&
      ev.code === "KeyT";
    const isToggleKindShortcut =
      (ev.code === "Tab" && Boolean(ev.shiftKey) && !ev.ctrlKey && !ev.metaKey && !ev.altKey) ||
      (Boolean(ev.altKey) && !ev.ctrlKey && !ev.metaKey && ev.code === "KeyM");
    let forwardedVisual = false;

    // 无论是否处于 IME 组字态，只要存在物理 e.code 即转发视觉反馈给底部打字机
    if (ev.code.length > 0) {
      this.callbacks.onForwardKeyVisual?.({
        code: ev.code,
        key: ev.key,
        isComposing: composing,
      });
      forwardedVisual = true;
    }

    // 组字期间严格屏蔽 Enter / Ctrl+Enter / Tab / Alt+T / Alt+M / Escape，且 Space / Digit1-9 全部 preventDefault=false 不误触任何快捷键
    if (composing) {
      if (
        ev.code === "Enter" ||
        ev.code === "NumpadEnter" ||
        ev.code === "Tab" ||
        ev.code === "Escape" ||
        isAltT ||
        isToggleKindShortcut
      ) {
        return {
          preventDefault: false,
          handledAction: "composing-blocked",
          isComposing: true,
          forwardedVisual,
        };
      }

      const cue = resolveTypingSoundCue(ev.code);
      if (cue !== null) {
        this.callbacks.onSoundHook?.(cue, ev.code);
      }
      return {
        preventDefault: false,
        handledAction: "typing",
        isComposing: true,
        forwardedVisual,
      };
    }

    // 非组字态 Shift+Tab / Alt+M：秒切 待办 / 灵感
    if (isToggleKindShortcut) {
      this.toggleDraftKind();
      this.callbacks.onSoundHook?.("tab", ev.code);
      return {
        preventDefault: true,
        handledAction: "toggle-kind",
        isComposing: false,
        forwardedVisual,
      };
    }

    // 非组字态 Tab / Alt+T：待办模式下切换提醒时间条；灵感模式下静默屏蔽 Tab 防失焦
    if (ev.code === "Tab" || isAltT) {
      if (this.draftKind === "note") {
        return {
          preventDefault: true,
          handledAction: "none",
          isComposing: false,
          forwardedVisual,
        };
      }
      this.toggleTimePicker();
      this.callbacks.onSoundHook?.("tab", ev.code);
      return {
        preventDefault: true,
        handledAction: "toggle-time-picker",
        isComposing: false,
        forwardedVisual,
      };
    }

    // 非组字态 Escape：优先收起时间条，否则请求收起双舱
    if (ev.code === "Escape") {
      if (this.timePickerOpen) {
        this.timePickerOpen = false;
        return {
          preventDefault: true,
          handledAction: "close-time-picker",
          isComposing: false,
          forwardedVisual,
        };
      }
      this.callbacks.onRequestClose?.({
        preserveDraft: true,
        draftText: this.draftText,
        draftDueLabel: this.draftDueLabel,
      });
      return {
        preventDefault: true,
        handledAction: "request-close",
        isComposing: false,
        forwardedVisual,
      };
    }

    // 非组字态 Ctrl/Cmd + Enter：撕票投递
    if (
      (Boolean(ev.ctrlKey) || Boolean(ev.metaKey)) &&
      (ev.code === "Enter" || ev.code === "NumpadEnter")
    ) {
      this.callbacks.onSoundHook?.("submit", ev.code);
      this.callbacks.onSubmit?.({
        draftText: this.draftText,
        draftDueLabel: this.draftDueLabel,
      });
      return {
        preventDefault: true,
        handledAction: "submit",
        isComposing: false,
        forwardedVisual,
      };
    }

    // 非组字态且内联提醒时间条展开：纯键盘快捷选时与方向键导航
    if (this.timePickerOpen) {
      const hasModifier =
        Boolean(ev.ctrlKey) ||
        Boolean(ev.metaKey) ||
        Boolean(ev.altKey) ||
        Boolean(ev.shiftKey);
      const digitPreset = !hasModifier
        ? TIME_PICKER_DIGIT_PRESETS[ev.code]
        : undefined;
      if (digitPreset !== undefined) {
        this.timePickerIndex = digitPreset.index;
        this.applyDuePreset(digitPreset.id);
        this.callbacks.onSoundHook?.("key", ev.code);
        return {
          preventDefault: true,
          handledAction: "select-due-preset",
          isComposing: false,
          forwardedVisual,
        };
      }

      if (ev.code === "ArrowLeft" || ev.code === "ArrowUp") {
        this.timePickerIndex =
          (this.timePickerIndex - 1 + DUE_PRESET_OPTIONS.length) %
          DUE_PRESET_OPTIONS.length;
        return {
          preventDefault: true,
          handledAction: "navigate-time-picker",
          isComposing: false,
          forwardedVisual,
        };
      }

      if (ev.code === "ArrowRight" || ev.code === "ArrowDown") {
        this.timePickerIndex =
          (this.timePickerIndex + 1) % DUE_PRESET_OPTIONS.length;
        return {
          preventDefault: true,
          handledAction: "navigate-time-picker",
          isComposing: false,
          forwardedVisual,
        };
      }

      if (ev.code === "Enter" || ev.code === "NumpadEnter") {
        const currentOption =
          DUE_PRESET_OPTIONS[this.timePickerIndex] ?? DUE_PRESET_OPTIONS[0];
        if (currentOption !== undefined) {
          this.applyDuePreset(currentOption.id);
        }
        this.callbacks.onSoundHook?.("enter", ev.code);
        return {
          preventDefault: true,
          handledAction: "select-due-preset",
          isComposing: false,
          forwardedVisual,
        };
      }
    }

    // 非组字态普通按键 / Enter / Space / Backspace
    const cue = resolveTypingSoundCue(ev.code);
    if (cue !== null) {
      this.callbacks.onSoundHook?.(cue, ev.code);
    }

    return {
      preventDefault: false,
      handledAction: cue !== null ? "typing" : "none",
      isComposing: false,
      forwardedVisual,
    };
  }

  public handleCompositionStart(): void {
    this.isComposing = true;
  }

  public handleCompositionUpdate(data: string): void {
    this.isComposing = true;
    this.composingText = data;
  }

  public handleCompositionEnd(data?: string, nextCommittedValue?: string): void {
    this.isComposing = false;
    this.composingText = "";
    if (typeof nextCommittedValue === "string") {
      this.draftText = nextCommittedValue;
    } else if (typeof data === "string" && data.length > 0) {
      this.draftText += data;
    }
  }

  public forceEndComposition(nextCommittedValue?: string): void {
    this.isComposing = false;
    this.composingText = "";
    if (typeof nextCommittedValue === "string") {
      this.draftText = nextCommittedValue;
    }
  }

  public handleTextInput(nextValue: string): void {
    if (this.isComposing) {
      return;
    }
    this.draftText = nextValue;
  }

  /**
   * 处理来自底部 typewriter 窗的虚拟键帽点击：
   * 若当前正处于 IME 组字态，先收口清理残留预编辑串，再执行虚拟键动作并触发 island 单点音效钩子。
   */
  public handleVirtualKey(payload: VirtualKeyPayload): VirtualKeyResult {
    let interruptedComposition = false;
    if (this.isComposing || this.composingText.length > 0) {
      this.isComposing = false;
      this.composingText = "";
      interruptedComposition = true;
    }

    switch (payload.action) {
      case "char": {
        const value = payload.value ?? "";
        if (value.length > 0) {
          this.draftText += value;
          if (value === " ") {
            this.callbacks.onSoundHook?.("space", "Space");
          } else {
            this.callbacks.onSoundHook?.("key");
          }
        }
        break;
      }
      case "backspace": {
        if (this.draftText.length > 0) {
          const chars = Array.from(this.draftText);
          chars.pop();
          this.draftText = chars.join("");
        }
        this.callbacks.onSoundHook?.("backspace", "Backspace");
        break;
      }
      case "enter": {
        this.draftText += "\n";
        this.callbacks.onSoundHook?.("enter", "Enter");
        break;
      }
      case "tab": {
        this.toggleTimePicker();
        this.callbacks.onSoundHook?.("tab", "Tab");
        break;
      }
      case "submit": {
        this.callbacks.onSoundHook?.("submit", "Enter");
        this.callbacks.onSubmit?.({
          draftText: this.draftText,
          draftDueLabel: this.draftDueLabel,
        });
        break;
      }
    }

    return {
      interruptedComposition,
      nextDraftText: this.draftText,
      isPaperOpen: this.isPaperOpen,
      action: payload.action,
    };
  }
}

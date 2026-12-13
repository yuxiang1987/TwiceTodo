// src/renderer/island/index.ts
import type { AppStateSnapshot, RollTabId, TodoStatus, TodoTicket } from "../../shared/domain";
import type { IpcEventMap, ReceiptBridge } from "../../shared/ipc-types";
import { createHitGuard } from "../common/hit-guard";
import type { LogoEyeExpression } from "../common/logo-eyes";
import { escapeHtml, renderReceiptMarkdown } from "../common/markdown";
import { sfx } from "../common/sound";
import {
  DUE_PRESET_OPTIONS,
  DraftSaveScheduler,
  ImeSessionController,
  computeImeAnchorStyle,
  formatIslandClock,
  getDuePresetDisplayLabel,
  isExplicitNonComposingKeyEvent,
  isImeComposingEvent,
  resolvePhysicalKeyLabel,
  type CaretRectLike,
  type ImeAnchorStyle,
  type ImeViewportBoundsLike,
  type VirtualKeyResult,
} from "./ime-session";

export interface ImeInputHostLike {
  value: string;
  blur(): void;
  focus(options?: { preventScroll?: boolean }): void;
  setSelectionRange?(start: number, end: number): void;
}

export interface VirtualKeyDispatchContext {
  readonly controller: ImeSessionController;
  readonly imeInput: ImeInputHostLike;
  readonly setSuppressCompositionEnd: (suppressed: boolean) => void;
  readonly onAfterApply: () => void;
}

export function dispatchVirtualKeyWithImeHost(
  ctx: VirtualKeyDispatchContext,
  payload: IpcEventMap["session:virtual-key"]
): VirtualKeyResult {
  const wasComposing =
    ctx.controller.isComposing || ctx.controller.composingText.length > 0;

  if (wasComposing) {
    ctx.setSuppressCompositionEnd(true);
    try {
      ctx.imeInput.blur();
      ctx.imeInput.value = ctx.controller.draftText;
    } finally {
      ctx.setSuppressCompositionEnd(false);
    }
  }

  const res = ctx.controller.handleVirtualKey(payload);
  ctx.imeInput.value = res.nextDraftText;
  ctx.onAfterApply();

  if (payload.action !== "submit") {
    ctx.imeInput.focus({ preventScroll: true });
    if (typeof ctx.imeInput.setSelectionRange === "function") {
      const end = ctx.imeInput.value.length;
      ctx.imeInput.setSelectionRange(end, end);
    }
  }

  return res;
}

export type ScrollableFeederLike = Pick<
  HTMLElement,
  "scrollHeight" | "clientHeight" | "scrollTop"
> & {
  scrollTo?: (options: ScrollToOptions) => void;
};

export function scrollFeederToBottom(
  feederViewport: ScrollableFeederLike
): boolean {
  if (feederViewport.scrollHeight <= feederViewport.clientHeight) {
    return false;
  }
  if (typeof feederViewport.scrollTo === "function") {
    feederViewport.scrollTo({
      top: feederViewport.scrollHeight,
      behavior: "smooth",
    });
  } else {
    feederViewport.scrollTop = feederViewport.scrollHeight;
  }
  return true;
}

const EQ_PULSE_MS = 160;
const CLOCK_REFRESH_MS = 1000;
const ISLAND_SHAKE_MS = 240;
const HAPPY_FLASH_MS = 5000;
const POST_SUBMIT_LINGER_MS = 5000;
const PAPER_RETRACT_MS = 520;

const CARET_NAV_CODES = new Set<string>([
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Home",
  "End",
  "PageUp",
  "PageDown",
]);

type IslandViewMode = "capture" | "inbox" | "due";

function applyThemeFromSnapshot(snapshot: AppStateSnapshot): void {
  document.documentElement.dataset.theme = snapshot.settings.theme;
  document.documentElement.dataset.paper =
    snapshot.settings.receiptFormat.paperTheme;
  document.documentElement.dataset.tornEdge = snapshot.settings.receiptFormat.tornEdge
    ? "true"
    : "false";
}

function applySettingsFromSnapshot(snapshot: AppStateSnapshot): void {
  applyThemeFromSnapshot(snapshot);
  sfx.syncFromSettings(snapshot.settings);
}

function applyAnchorStyle(
  imeInput: HTMLTextAreaElement,
  style: ImeAnchorStyle
): void {
  imeInput.style.top = style.top;
  imeInput.style.left = style.left;
  imeInput.style.transform = style.transform;
}

function readCaretRect(feederViewport: HTMLElement): CaretRectLike | null {
  const caret = feederViewport.querySelector(".rcp-caret");
  if (!caret) {
    return null;
  }
  const rect = caret.getBoundingClientRect();
  return {
    left: rect.left,
    bottom: rect.bottom,
    width: rect.width,
    height: rect.height,
  };
}

function formatShortTime(ts: number): string {
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  return `${mm}/${dd} ${hh}:${mi}`;
}

function nextStatusOf(status: TodoStatus): TodoStatus {
  if (status === "pending" || status === "due") return "doing";
  if (status === "doing") return "done";
  return "pending";
}

function statusLabelOf(status: TodoStatus): string {
  switch (status) {
    case "doing":
      return "进行中";
    case "done":
      return "已完成";
    case "due":
      return "已到期";
    default:
      return "待办";
  }
}

function firstLineTitle(md: string): string {
  const line =
    md
      .split(/\r?\n/)
      .map((l) => l.replace(/^#+\s*/, "").replace(/^[-*]\s*\[[ xX]\]\s*/, "").trim())
      .find((l) => l.length > 0) ?? "待办已到期";
  return line.slice(0, 42);
}

export function mountIslandWindow(): void {
  const bridge: ReceiptBridge | undefined =
    typeof window !== "undefined" ? window.receiptBridge : undefined;

  const rawImeInput = document.getElementById("imeInput");
  const rawIslandRoot = document.getElementById("islandRoot");
  const rawIslandCapsule = document.getElementById("islandCapsule");
  const rawIslandStatus = document.getElementById("islandStatus");
  const rawFeederViewport = document.getElementById("feederViewport");
  const rawIslandClock = document.getElementById("islandClock");
  const rawIslandEq = document.getElementById("islandEq");
  const rawEyeHost = document.getElementById("islandEyeHost");
  const rawTopBar = document.getElementById("islandTopBar");
  const rawDueBar = document.getElementById("islandDueBar");
  const rawDueOrb = document.getElementById("dueEyeOrb");
  const rawDueKicker = document.getElementById("dueKicker");
  const rawDueTitle = document.getElementById("dueTitle");
  const rawBtnDueLater = document.getElementById("btnDueLater");
  const rawBtnDueDone = document.getElementById("btnDueDone");
  const rawInboxViewport = document.getElementById("inboxViewport");
  const rawBtnInbox = document.getElementById("btnIslandInbox");
  const rawInboxBadge = document.getElementById("islandInboxBadge");
  const rawBtnSettings = document.getElementById("btnIslandSettings");

  if (
    !(rawImeInput instanceof HTMLTextAreaElement) ||
    !(rawIslandRoot instanceof HTMLElement) ||
    !(rawIslandCapsule instanceof HTMLElement) ||
    !(rawIslandStatus instanceof HTMLElement) ||
    !(rawFeederViewport instanceof HTMLElement)
  ) {
    return;
  }

  const imeInput: HTMLTextAreaElement = rawImeInput;
  const islandRoot: HTMLElement = rawIslandRoot;
  const islandCapsule: HTMLElement = rawIslandCapsule;
  const islandStatus: HTMLElement = rawIslandStatus;
  const feederViewport: HTMLElement = rawFeederViewport;
  const islandClock = rawIslandClock instanceof HTMLElement ? rawIslandClock : null;
  const islandEq = rawIslandEq instanceof HTMLElement ? rawIslandEq : null;
  const eyeHost = rawEyeHost instanceof HTMLElement ? rawEyeHost : null;
  const topBar = rawTopBar instanceof HTMLElement ? rawTopBar : null;
  const dueBar = rawDueBar instanceof HTMLElement ? rawDueBar : null;
  const dueOrb = rawDueOrb instanceof HTMLElement ? rawDueOrb : null;
  const dueKicker = rawDueKicker instanceof HTMLElement ? rawDueKicker : null;
  const dueTitle = rawDueTitle instanceof HTMLElement ? rawDueTitle : null;
  const btnDueLater = rawBtnDueLater instanceof HTMLButtonElement ? rawBtnDueLater : null;
  const btnDueDone = rawBtnDueDone instanceof HTMLButtonElement ? rawBtnDueDone : null;
  const inboxViewport = rawInboxViewport instanceof HTMLElement ? rawInboxViewport : null;
  const btnInbox = rawBtnInbox instanceof HTMLButtonElement ? rawBtnInbox : null;
  const inboxBadge = rawInboxBadge instanceof HTMLElement ? rawInboxBadge : null;
  const btnSettings = rawBtnSettings instanceof HTMLButtonElement ? rawBtnSettings : null;

  document.documentElement.dataset.window = "island";

  const hitGuard = bridge
    ? createHitGuard({
        win: "island",
        bridge,
        getTargets: () => document.querySelectorAll("[data-hit-solid]"),
      })
    : null;
  hitGuard?.attach();

  let latestSnapshot: AppStateSnapshot | null = null;
  let viewMode: IslandViewMode = "capture";
  let activeInboxTab: RollTabId = "pending";
  let confirmingDeleteId: string | null = null;
  let calSelectedDate: Date | null = null;
  let calSelectedWeekdays: number[] = [];
  let calViewYear = new Date().getFullYear();
  let calViewMonth = new Date().getMonth();
  let activeDueTicket: TodoTicket | null = null;
  let activeDueExtraCount = 0;
  let happyFlashUntil = 0;
  let happyTimer: ReturnType<typeof setTimeout> | null = null;
  let lastRenderedEye: LogoEyeExpression | null = null;

  let lastPhysicalLabel = "";
  let suppressCompositionEnd = false;
  let compositionStartOffset: number | null = null;
  let caretNavRafId: number | null = null;
  let wasPaperOpen = false;
  let isSubmitting = false;
  let submitGen = 0;
  let eqTimer: ReturnType<typeof setTimeout> | null = null;
  let shakeTimer: ReturnType<typeof setTimeout> | null = null;
  let clockTimer: ReturnType<typeof setInterval> | null = null;
  let refocusTimer: ReturnType<typeof setTimeout> | null = null;

  if (dueOrb) {
    dueOrb.innerHTML = `<img src="../common/brand-icon.svg" class="due-brand-img" alt="TwiceTodo">`;
  }

  function renderEyeExpression(expr: LogoEyeExpression): void {
    if (!eyeHost || lastRenderedEye === expr) {
      return;
    }
    lastRenderedEye = expr;
    eyeHost.dataset.expr = expr;
    if (!eyeHost.querySelector(".island-brand-img")) {
      eyeHost.innerHTML = `<img src="../common/brand-icon.svg" class="island-brand-img" alt="TwiceTodo">`;
    }
  }

  let postSubmitCloseTimer: ReturnType<typeof setTimeout> | null = null;
  let retractTimer: ReturnType<typeof setTimeout> | null = null;
  let catchTimer: ReturnType<typeof setTimeout> | null = null;
  let collapseAnimTimer: ReturnType<typeof setTimeout> | null = null;
  let enterAnimTimer: ReturnType<typeof setTimeout> | null = null;
  let postSubmitNotice = "";
  let paperHiddenByEsc = false;

  function cancelPostSubmitLinger(): void {
    if (postSubmitCloseTimer !== null) {
      clearTimeout(postSubmitCloseTimer);
      postSubmitCloseTimer = null;
    }
    if (retractTimer !== null) {
      clearTimeout(retractTimer);
      retractTimer = null;
    }
    if (catchTimer !== null) {
      clearTimeout(catchTimer);
      catchTimer = null;
    }
    postSubmitNotice = "";
    btnInbox?.classList.remove("inbox-catch");
  }

  function pulseInboxCatch(): void {
    if (!btnInbox) return;
    btnInbox.classList.remove("inbox-catch");
    void btnInbox.offsetWidth;
    btnInbox.classList.add("inbox-catch");
    if (catchTimer !== null) clearTimeout(catchTimer);
    catchTimer = setTimeout(() => {
      catchTimer = null;
      btnInbox.classList.remove("inbox-catch");
    }, 520);
  }

  function getLingerMs(): number {
    const sec = latestSnapshot?.settings.islandLingerSeconds;
    if (typeof sec === "number" && Number.isFinite(sec)) {
      return Math.max(0, Math.min(30, Math.round(sec))) * 1000;
    }
    return POST_SUBMIT_LINGER_MS;
  }

  function flashHappyEyes(): void {
    const flashMs = Math.max(800, getLingerMs());
    happyFlashUntil = Date.now() + flashMs;
    if (happyTimer !== null) {
      clearTimeout(happyTimer);
    }
    renderEyeExpression("happy");
    happyTimer = setTimeout(() => {
      happyTimer = null;
      happyFlashUntil = 0;
      syncIslandFaceMood();
    }, flashMs);
  }

  function cancelCaretNavRaf(): void {
    if (caretNavRafId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(caretNavRafId);
      caretNavRafId = null;
    }
  }

  function scheduleCaretNavRender(): void {
    if (typeof requestAnimationFrame === "function") {
      if (caretNavRafId !== null) {
        return;
      }
      caretNavRafId = requestAnimationFrame(() => {
        caretNavRafId = null;
        render();
      });
      return;
    }
    queueMicrotask(() => {
      render();
    });
  }

  function getCurrentCaretOffset(draftLength: number): number {
    if (controller.isComposing) {
      const base = compositionStartOffset ?? draftLength;
      return Math.max(0, Math.min(base, draftLength));
    }
    const rawStart = imeInput.selectionStart;
    if (typeof rawStart === "number" && Number.isFinite(rawStart)) {
      return Math.max(0, Math.min(rawStart, draftLength));
    }
    return draftLength;
  }

  const draftSaveScheduler = new DraftSaveScheduler((payload) => {
    if (!bridge) {
      return;
    }
    void bridge.invoke("draft:save", payload).catch(() => {
      // 静默兜底
    });
  });

  function updateClock(): void {
    if (islandClock !== null) {
      islandClock.textContent = formatIslandClock(new Date());
    }
    tickIdleFlipStatus();
  }

  function startClockTimer(): void {
    updateClock();
    if (clockTimer === null) {
      clockTimer = setInterval(updateClock, CLOCK_REFRESH_MS);
    }
  }

  function stopClockTimer(): void {
    if (clockTimer !== null) {
      clearInterval(clockTimer);
      clockTimer = null;
    }
  }

  function pulseIslandEq(): void {
    if (islandEq === null) {
      return;
    }
    islandEq.classList.add("typing");
    if (!controller.isComposing) {
      islandRoot.dataset.faceMood = "typing";
      if (Date.now() >= happyFlashUntil) {
        renderEyeExpression("typing");
      }
    }
    if (eqTimer !== null) {
      clearTimeout(eqTimer);
    }
    eqTimer = setTimeout(() => {
      islandEq.classList.remove("typing");
      eqTimer = null;
      syncIslandFaceMood();
    }, EQ_PULSE_MS);
  }

  function syncIslandFaceMood(): void {
    const state = controller.getState();
    if (Date.now() < happyFlashUntil) {
      renderEyeExpression("happy");
      return;
    }
    if (viewMode === "due") {
      islandRoot.dataset.faceMood = "due";
      renderEyeExpression("due");
      return;
    }
    if (!state.sessionOpen) {
      islandRoot.dataset.faceMood = "standby";
      renderEyeExpression("idle");
      return;
    }
    if (state.isComposing) {
      islandRoot.dataset.faceMood = "composing";
      renderEyeExpression("thinking");
      return;
    }
    if (state.isPaperOpen || islandEq?.classList.contains("typing")) {
      islandRoot.dataset.faceMood = "typing";
      renderEyeExpression("typing");
      return;
    }
    if (latestSnapshot?.settings.muted) {
      islandRoot.dataset.faceMood = "standby";
      renderEyeExpression("sleep");
      return;
    }
    islandRoot.dataset.faceMood = "standby";
    renderEyeExpression("idle");
  }

  function clearIslandEq(): void {
    if (eqTimer !== null) {
      clearTimeout(eqTimer);
      eqTimer = null;
    }
    islandEq?.classList.remove("typing");
  }

  function triggerIslandShake(): void {
    if (shakeTimer !== null) {
      clearTimeout(shakeTimer);
      shakeTimer = null;
    }
    islandCapsule.classList.remove("shake");
    void islandCapsule.offsetWidth;
    islandCapsule.classList.add("shake");
    shakeTimer = setTimeout(() => {
      islandCapsule.classList.remove("shake");
      shakeTimer = null;
    }, ISLAND_SHAKE_MS);
  }

  function clearRefocusTimer(): void {
    if (refocusTimer !== null) {
      clearTimeout(refocusTimer);
      refocusTimer = null;
    }
  }

  function clearIslandShake(): void {
    if (shakeTimer !== null) {
      clearTimeout(shakeTimer);
      shakeTimer = null;
    }
    islandCapsule.classList.remove("shake");
  }

  function computeTicketSourceBounds(): { x: number; y: number } | undefined {
    const paper = feederViewport.querySelector(".rcp-paper");
    const target = paper instanceof HTMLElement ? paper : islandCapsule;
    const rect = target.getBoundingClientRect();
    if (!Number.isFinite(rect.width) || !Number.isFinite(rect.height)) {
      return undefined;
    }
    const winX = typeof window.screenX === "number" ? window.screenX : 0;
    const winY = typeof window.screenY === "number" ? window.screenY : 0;
    return {
      x: Math.round(winX + rect.left + rect.width / 2),
      y: Math.round(winY + rect.top + rect.height / 2),
    };
  }

  const controller = new ImeSessionController({
    onForwardKeyVisual(payload) {
      const label = resolvePhysicalKeyLabel(payload.code);
      if (label !== null) {
        lastPhysicalLabel = label;
      }
      bridge?.send("session:forward-key-visual", payload);
    },
    onSoundHook(cue, code) {
      document.documentElement.dataset.lastSoundCue = cue;
      switch (cue) {
        case "key":
          sfx.key(resolvePhysicalKeyLabel(code ?? "") ?? code);
          break;
        case "space":
        case "backspace":
        case "tab":
          sfx.space();
          break;
        case "enter":
          sfx.feed();
          break;
        case "submit":
          break;
      }
    },
    onSubmit() {
      const combinedText = `${controller.draftText}${controller.composingText}`;
      if (combinedText.trim().length === 0) {
        triggerIslandShake();
        imeInput.focus({ preventScroll: true });
        return;
      }
      if (isSubmitting) {
        return;
      }
      draftSaveScheduler.cancel();
      const draftPayload = controller.getDraftPayload();
      const reuseSerial = controller.reuseSerial;
      const editingTicketId = controller.editingTicketId;
      const sourceBounds = computeTicketSourceBounds();
      if (!bridge) {
        return;
      }
      submitGen += 1;
      const myGen = submitGen;
      isSubmitting = true;
      const submitTask = editingTicketId
        ? bridge.invoke("ticket:update", {
            ticketId: editingTicketId,
            markdownText: draftPayload.markdownText,
            dueAt: draftPayload.dueAt,
            dueLabel: draftPayload.dueLabel,
            recurrence: draftPayload.recurrence ?? null,
          })
        : bridge.invoke("ticket:create", {
            markdownText: draftPayload.markdownText,
            dueOffsetMs: draftPayload.dueOffsetMs,
            dueAt: draftPayload.dueAt,
            dueLabel: draftPayload.dueLabel,
            recurrence: draftPayload.recurrence ?? null,
            reuseSerial,
            ...(sourceBounds !== undefined ? { sourceBounds } : {}),
          });
      void submitTask
        .then((res) => {
          if (res.ok) {
            sfx.tear();
            flashHappyEyes();
            if (myGen === submitGen) {
              cancelPostSubmitLinger();
              compositionStartOffset = null;
              // 新建与修改统一走：小票 520ms 缓慢向上收进灵动岛 → 灵动岛停留（默认 5 秒）→ 缩成圆丝滑消失
              const paperEl = feederViewport.querySelector(".rcp-paper");
              if (paperEl instanceof HTMLElement) {
                paperEl.classList.add("retracting");
              }
              postSubmitNotice = editingTicketId
                ? "TwiceTodo · 修改已保存"
                : "TwiceTodo · 已存入收件箱";
              pulseInboxCatch();
              retractTimer = setTimeout(() => {
                retractTimer = null;
                if (myGen !== submitGen) return;
                controller.resetDraft();
                imeInput.value = "";
                render();
              }, PAPER_RETRACT_MS);
              postSubmitCloseTimer = setTimeout(() => {
                postSubmitCloseTimer = null;
                postSubmitNotice = "";
                if (
                  myGen === submitGen &&
                  controller.sessionOpen &&
                  viewMode === "capture" &&
                  !controller.isPaperOpen
                ) {
                  bridge.send("session:close", { preserveDraft: false });
                }
              }, PAPER_RETRACT_MS + getLingerMs());
            }
          } else if (myGen === submitGen) {
            triggerIslandShake();
            imeInput.focus({ preventScroll: true });
          }
        })
        .catch(() => {
          if (myGen === submitGen) {
            triggerIslandShake();
            imeInput.focus({ preventScroll: true });
          }
        })
        .finally(() => {
          if (myGen === submitGen) {
            isSubmitting = false;
          }
        });
    },
    onRequestClose({ preserveDraft }) {
      draftSaveScheduler.cancel();
      const draftPayload = controller.getDraftPayload();
      const hasExpandedSheet =
        viewMode === "inbox" || (controller.isPaperOpen && !paperHiddenByEsc);

      if (hasExpandedSheet && postSubmitCloseTimer === null) {
        if (preserveDraft && bridge) {
          void bridge.invoke("draft:save", draftPayload).catch(() => {});
        }
        submitGen += 1;
        const myGen = submitGen;
        cancelPostSubmitLinger();

        if (viewMode === "inbox") {
          viewMode = "capture";
          paperHiddenByEsc = true;
          postSubmitNotice = "TwiceTodo · 已收起";
          render();
          postSubmitCloseTimer = setTimeout(() => {
            postSubmitCloseTimer = null;
            postSubmitNotice = "";
            if (myGen === submitGen && controller.sessionOpen && viewMode === "capture") {
              bridge?.send("session:close", {
                preserveDraft: true,
                finalDraft: controller.getDraftPayload(),
              });
            }
          }, getLingerMs());
          return;
        }

        const paperEl = feederViewport.querySelector(".rcp-paper");
        if (paperEl instanceof HTMLElement) {
          paperEl.classList.add("retracting");
        }
        postSubmitNotice = "TwiceTodo · 草稿已暂存";
        retractTimer = setTimeout(() => {
          retractTimer = null;
          if (myGen !== submitGen) return;
          paperHiddenByEsc = true;
          render();
        }, PAPER_RETRACT_MS);
        postSubmitCloseTimer = setTimeout(() => {
          postSubmitCloseTimer = null;
          postSubmitNotice = "";
          if (myGen === submitGen && controller.sessionOpen && viewMode === "capture" && paperHiddenByEsc) {
            bridge?.send("session:close", {
              preserveDraft,
              finalDraft: controller.getDraftPayload(),
            });
          }
        }, PAPER_RETRACT_MS + getLingerMs());
        return;
      }

      cancelPostSubmitLinger();
      bridge?.send("session:close", {
        preserveDraft,
        finalDraft: draftPayload,
      });
    },
  });

  function scheduleDraftSave(): void {
    draftSaveScheduler.schedule(controller.getDraftPayload());
  }

  const IDLE_FLIP_HINTS = [
    "敲字即吐纸",
    "Tab 设提醒",
    "Ctrl+↵ 投递",
    "Esc 轻盈收起",
  ] as const;
  let idleFlipIdx = 0;
  let lastIdleFlipRendered = -1;

  function isIdleFlipEligible(): boolean {
    const state = controller.getState();
    return (
      controller.sessionOpen &&
      viewMode === "capture" &&
      !state.editingTicketId &&
      !state.isComposing &&
      !state.isPaperOpen &&
      !state.timePickerOpen &&
      state.draftDueLabel.length === 0 &&
      postSubmitNotice.length === 0
    );
  }

  function renderIdleFlipStatus(): void {
    const phrase = IDLE_FLIP_HINTS[idleFlipIdx % IDLE_FLIP_HINTS.length] ?? "敲字即吐纸";
    if (lastIdleFlipRendered === idleFlipIdx && islandStatus.querySelector(".island-flip-word")) {
      return;
    }
    lastIdleFlipRendered = idleFlipIdx;
    islandStatus.innerHTML =
      `<span class="island-brand-name">TwiceTodo</span>` +
      `<span class="island-brand-dot">·</span>` +
      `<span class="island-flip-slot"><span class="island-flip-word">${escapeHtml(phrase)}</span></span>`;
  }

  function tickIdleFlipStatus(): void {
    if (!isIdleFlipEligible()) {
      lastIdleFlipRendered = -1;
      return;
    }
    idleFlipIdx = (idleFlipIdx + 1) % IDLE_FLIP_HINTS.length;
    renderIdleFlipStatus();
  }

  function updateStatusText(): void {
    if (viewMode === "inbox") {
      lastIdleFlipRendered = -1;
      const count = latestSnapshot?.activeCount ?? 0;
      islandStatus.textContent = `TwiceTodo · 收件箱 (${count})`;
      return;
    }
    const state = controller.getState();
    if (postSubmitNotice.length > 0 && (!state.isPaperOpen || paperHiddenByEsc) && !state.isComposing) {
      lastIdleFlipRendered = -1;
      islandStatus.textContent = postSubmitNotice;
      return;
    }
    if (!state.isComposing && state.timePickerOpen) {
      lastIdleFlipRendered = -1;
      islandStatus.textContent = "正在设定提醒时间…";
      return;
    }
    if (isIdleFlipEligible()) {
      renderIdleFlipStatus();
      return;
    }
    lastIdleFlipRendered = -1;
    const parts: string[] = [
      state.editingTicketId
        ? `TwiceTodo · 编辑 ${state.displaySerial}`
        : state.isComposing
          ? "TwiceTodo · 组字中"
          : state.isPaperOpen
            ? "TwiceTodo · 吐纸中"
            : "TwiceTodo · 敲字即吐纸",
    ];
    if (lastPhysicalLabel.length > 0 && state.isPaperOpen) {
      parts.push(`[${lastPhysicalLabel}]`);
    }
    if (state.draftDueLabel.length > 0) {
      parts.push(`⏰ ${state.draftDueLabel}`);
    }
    islandStatus.textContent = parts.join(" ");
  }

  function syncInboxBadge(): void {
    if (!inboxBadge) return;
    const count = latestSnapshot?.activeCount ?? 0;
    inboxBadge.textContent = String(count);
    inboxBadge.classList.toggle("empty", count === 0);
  }

  function syncImeAnchor(): void {
    const state = controller.getState();
    if (!state.sessionOpen || !state.isPaperOpen || viewMode !== "capture") {
      applyAnchorStyle(imeInput, computeImeAnchorStyle(null));
      return;
    }
    const caretRect = readCaretRect(feederViewport);
    const feederRect = feederViewport.getBoundingClientRect();
    const viewportHeight =
      typeof window !== "undefined" && Number.isFinite(window.innerHeight)
        ? window.innerHeight
        : Number.POSITIVE_INFINITY;
    const viewportWidth =
      typeof window !== "undefined" && Number.isFinite(window.innerWidth)
        ? window.innerWidth
        : Number.POSITIVE_INFINITY;
    const visibleBottom = Math.min(
      feederRect.bottom > 0 ? feederRect.bottom : viewportHeight,
      viewportHeight
    );
    const viewportBounds: ImeViewportBoundsLike = {
      top: Math.max(0, Number.isFinite(feederRect.top) ? feederRect.top : 0),
      bottom: visibleBottom,
      left: 0,
      right: viewportWidth,
    };
    applyAnchorStyle(
      imeInput,
      computeImeAnchorStyle(caretRect, viewportBounds)
    );
  }

  function collapseFeeder(): void {
    feederViewport.classList.remove("open");
    feederViewport.replaceChildren();
  }

  function renderInbox(): void {
    if (!inboxViewport) return;
    const tickets = latestSnapshot?.tickets ?? [];
    const counts = {
      pending: tickets.filter((t) => t.status === "pending" || t.status === "due").length,
      doing: tickets.filter((t) => t.status === "doing").length,
      done: tickets.filter((t) => t.status === "done").length,
      all: tickets.length,
    };

    const filtered = tickets.filter((t) => {
      if (activeInboxTab === "pending") return t.status === "pending" || t.status === "due";
      if (activeInboxTab === "doing") return t.status === "doing";
      if (activeInboxTab === "done") return t.status === "done";
      return true;
    });

    const sheet = document.createElement("div");
    sheet.className = "inbox-sheet";
    sheet.setAttribute("data-hit-solid", "");

    const seg = document.createElement("div");
    seg.className = "inbox-seg";
    const tabs: Array<{ id: RollTabId; label: string; count: number }> = [
      { id: "pending", label: "待办", count: counts.pending },
      { id: "doing", label: "进行中", count: counts.doing },
      { id: "done", label: "已完成", count: counts.done },
      { id: "all", label: "全部", count: counts.all },
    ];
    for (const tab of tabs) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className =
        tab.id === activeInboxTab ? "inbox-seg-btn active" : "inbox-seg-btn";
      btn.textContent = `${tab.label} ${tab.count}`;
      btn.addEventListener("mousedown", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      });
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        cancelPostSubmitLinger();
        activeInboxTab = tab.id;
        bridge?.send("mailbox:set-roll-tab", { tab: tab.id });
        renderInbox();
        hitGuard?.refreshRects();
      });
      seg.appendChild(btn);
    }
    sheet.appendChild(seg);

    const list = document.createElement("div");
    list.className = "inbox-list";

    if (filtered.length === 0) {
      const empty = document.createElement("div");
      empty.className = "inbox-empty";
      empty.innerHTML = `<img src="../common/brand-icon.png" class="empty-brand-img" alt="TwiceTodo"><span>暂无小票记录 · 直接敲字即可新建</span>`;
      list.appendChild(empty);
    } else {
      for (const ticket of filtered) {
        const card = document.createElement("article");
        card.className =
          ticket.status === "done" ? "inbox-card is-done" : "inbox-card";

        const head = document.createElement("div");
        head.className = "inbox-card-head";

        const meta = document.createElement("div");
        meta.className = "inbox-card-meta";
        const serialSpan = document.createElement("span");
        serialSpan.textContent = ticket.serial;
        const timeSpan = document.createElement("span");
        timeSpan.textContent = formatShortTime(ticket.createdAt);
        meta.append(serialSpan, timeSpan);
        if (ticket.dueLabel) {
          const dueSpan = document.createElement("span");
          dueSpan.style.color = ticket.recurrence ? "#7dd3fc" : "#ff8a65";
          dueSpan.textContent = ticket.recurrence
            ? `🔁 ${ticket.dueLabel}`
            : `⏰ ${ticket.dueLabel}`;
          meta.appendChild(dueSpan);
        }

        const ops = document.createElement("div");
        ops.className = "inbox-card-ops";

        if (confirmingDeleteId === ticket.id) {
          const confirmWrap = document.createElement("div");
          confirmWrap.className = "inbox-del-confirm";

          const yesBtn = document.createElement("button");
          yesBtn.type = "button";
          yesBtn.className = "inbox-confirm-yes";
          yesBtn.textContent = "确认删除";
          yesBtn.addEventListener("pointerdown", (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
          });
          yesBtn.addEventListener("mousedown", (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
          });
          yesBtn.addEventListener("click", (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            cancelPostSubmitLinger();
            confirmingDeleteId = null;
            viewMode = "inbox";
            sfx.deletePop();
            void bridge?.invoke("ticket:delete", { ticketId: ticket.id }).then(() => {
              if (controller.sessionOpen) {
                viewMode = "inbox";
                render();
                imeInput.focus({ preventScroll: true });
              }
            });
          });

          const noBtn = document.createElement("button");
          noBtn.type = "button";
          noBtn.className = "inbox-confirm-no";
          noBtn.textContent = "取消";
          noBtn.addEventListener("pointerdown", (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
          });
          noBtn.addEventListener("mousedown", (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
          });
          noBtn.addEventListener("click", (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            confirmingDeleteId = null;
            renderInbox();
          });

          confirmWrap.append(yesBtn, noBtn);
          ops.appendChild(confirmWrap);
        } else {
          const editBtn = document.createElement("button");
          editBtn.type = "button";
          editBtn.className = "inbox-op-btn";
          editBtn.title = "编辑小票";
          editBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>`;
          editBtn.addEventListener("mousedown", (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
          });
          editBtn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            cancelPostSubmitLinger();
            confirmingDeleteId = null;
            viewMode = "capture";
            void bridge?.invoke("ticket:begin-edit", { ticketId: ticket.id });
            render();
            imeInput.focus({ preventScroll: true });
          });

          const delBtn = document.createElement("button");
          delBtn.type = "button";
          delBtn.className = "inbox-op-btn danger";
          delBtn.title = "删除小票";
          delBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg>`;
          delBtn.addEventListener("pointerdown", (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
          });
          delBtn.addEventListener("mousedown", (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
          });
          delBtn.addEventListener("click", (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            cancelPostSubmitLinger();
            confirmingDeleteId = ticket.id;
            renderInbox();
            hitGuard?.refreshRects();
          });

          const statusBtn = document.createElement("button");
          statusBtn.type = "button";
          statusBtn.className = `inbox-status-pill ${ticket.status}`;
          statusBtn.textContent = statusLabelOf(ticket.status);
          statusBtn.title = "点击切换状态";
          statusBtn.addEventListener("mousedown", (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
          });
          statusBtn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            cancelPostSubmitLinger();
            confirmingDeleteId = null;
            const next = nextStatusOf(ticket.status);
            if (next === "done") {
              sfx.stamp();
              flashHappyEyes();
            } else {
              sfx.space();
            }
            void bridge?.invoke("ticket:update-status", {
              ticketId: ticket.id,
              status: next,
            });
          });

          ops.append(editBtn, delBtn, statusBtn);
        }
        head.append(meta, ops);

        const body = document.createElement("div");
        body.className = "inbox-card-body";
        body.innerHTML = renderReceiptMarkdown(ticket.markdownText, {
          interactiveTicketId: ticket.id,
        });
        body.addEventListener("mousedown", (ev) => {
          if (
            ev.target instanceof HTMLElement &&
            ev.target.closest(".md-task[data-toggle-line]")
          ) {
            ev.preventDefault();
            ev.stopPropagation();
          }
        });
        body.addEventListener("click", (ev) => {
          const taskEl =
            ev.target instanceof HTMLElement
              ? ev.target.closest<HTMLElement>(".md-task[data-toggle-line]")
              : null;
          if (!taskEl) return;
          ev.stopPropagation();
          const idx = Number.parseInt(taskEl.dataset.toggleLine ?? "", 10);
          if (Number.isInteger(idx) && idx >= 0) {
            sfx.space();
            void bridge?.invoke("ticket:toggle-task-line", {
              ticketId: ticket.id,
              lineIndex: idx,
            });
          }
        });

        card.append(head, body);
        list.appendChild(card);
      }
    }

    sheet.appendChild(list);
    inboxViewport.replaceChildren(sheet);
  }

  function render(): void {
    const state = controller.getState();
    const isDueVisible = viewMode === "due" && activeDueTicket !== null;
    const isVisible = state.sessionOpen || isDueVisible;
    const isPaperOpenNow =
      state.sessionOpen && viewMode === "capture" && state.isPaperOpen && !paperHiddenByEsc;

    if (!wasPaperOpen && isPaperOpenNow) {
      sfx.feed();
    }
    wasPaperOpen = isPaperOpenNow;

    islandRoot.classList.toggle("is-open", isVisible);
    islandRoot.dataset.islandMode = viewMode;
    islandRoot.classList.toggle(
      "has-sheet",
      isPaperOpenNow || (state.sessionOpen && viewMode === "inbox")
    );

    if (topBar) topBar.hidden = isDueVisible;
    if (dueBar) dueBar.hidden = !isDueVisible;
    if (btnInbox) btnInbox.classList.toggle("active", viewMode === "inbox");

    syncInboxBadge();
    updateStatusText();
    syncIslandFaceMood();

    if (isDueVisible && activeDueTicket) {
      collapseFeeder();
      if (inboxViewport) inboxViewport.hidden = true;
      if (dueKicker) {
        dueKicker.textContent =
          activeDueExtraCount > 0
            ? `${activeDueTicket.dueLabel || "到期提醒"} · 另有 ${activeDueExtraCount} 项`
            : activeDueTicket.dueLabel
              ? `${activeDueTicket.dueLabel} 到期`
              : "到期提醒";
      }
      if (dueTitle) {
        dueTitle.textContent = firstLineTitle(activeDueTicket.markdownText);
      }
      syncImeAnchor();
      hitGuard?.refreshRects();
      return;
    }

    if (state.sessionOpen && viewMode === "inbox") {
      collapseFeeder();
      if (inboxViewport) {
        inboxViewport.hidden = false;
        renderInbox();
      }
      syncImeAnchor();
      hitGuard?.refreshRects();
      return;
    }

    if (inboxViewport) inboxViewport.hidden = true;

    if (!state.sessionOpen || !state.isPaperOpen || paperHiddenByEsc) {
      collapseFeeder();
      syncImeAnchor();
      hitGuard?.refreshRects();
      return;
    }

    feederViewport.classList.add("open");

    const paper = document.createElement("article");
    paper.className = "rcp-paper";
    paper.setAttribute("data-hit-solid", "");

    const meta = document.createElement("div");
    meta.className = "rcp-meta";
    const serialSpan = document.createElement("span");
    serialSpan.textContent = controller.getDisplaySerial();
    const dueBtn = document.createElement("button");
    dueBtn.type = "button";
    dueBtn.className =
      state.draftDueLabel.length > 0 ? "rcp-due-chip" : "rcp-due-chip empty";
    dueBtn.textContent =
      state.draftDueLabel.length > 0
        ? controller.draftRecurrence
          ? `🔁 ${state.draftDueLabel}`
          : `⏰ ${state.draftDueLabel}`
        : "📅 设提醒日期";
    dueBtn.title = "点击选择提醒日期、时间或每周循环（或按 Tab）";
    dueBtn.addEventListener("mousedown", (ev) => {
      ev.preventDefault();
    });
    dueBtn.addEventListener("click", () => {
      controller.timePickerOpen = !controller.timePickerOpen;
      if (controller.timePickerOpen) {
        calSelectedWeekdays = controller.draftRecurrence
          ? [...controller.draftRecurrence.weekdays]
          : [];
      }
      render();
    });
    meta.append(serialSpan, dueBtn);
    paper.appendChild(meta);

    if (state.timePickerOpen) {
      const timeBar = document.createElement("div");
      timeBar.className = "rcp-timebar";

      const hint = document.createElement("div");
      hint.className = "rcp-timebar-hint";
      hint.textContent = "提醒时间 · 快捷选项或下方日历自选";
      timeBar.appendChild(hint);

      const nowTs = Date.now();
      DUE_PRESET_OPTIONS.forEach((option, index) => {
        const chip = document.createElement("button");
        chip.type = "button";
        const isHighlighted = index === state.timePickerIndex;
        chip.className = isHighlighted
          ? "rcp-time-chip active"
          : "rcp-time-chip";
        chip.dataset.presetId = option.id;
        chip.setAttribute("aria-pressed", isHighlighted ? "true" : "false");
        chip.textContent = `[${option.keyHint}] ${getDuePresetDisplayLabel(option, nowTs)}`;
        chip.addEventListener("mousedown", (ev) => {
          ev.preventDefault();
        });
        chip.addEventListener("click", () => {
          controller.timePickerIndex = index;
          controller.applyDuePreset(option.id);
          scheduleDraftSave();
          render();
          imeInput.focus({ preventScroll: true });
        });
        timeBar.appendChild(chip);
      });

      const baseDate =
        calSelectedDate ??
        new Date(controller.getDraftPayload().dueAt ?? Date.now() + 30 * 60_000);
      if (!calSelectedDate) {
        calSelectedDate = new Date(baseDate.getTime());
        calViewYear = baseDate.getFullYear();
        calViewMonth = baseDate.getMonth();
      }
      const selDate = calSelectedDate;

      const calBox = document.createElement("div");
      calBox.className = "rcp-cal";

      const calHead = document.createElement("div");
      calHead.className = "rcp-cal-head";
      const prevBtn = document.createElement("button");
      prevBtn.type = "button";
      prevBtn.className = "rcp-cal-nav";
      prevBtn.textContent = "‹";
      prevBtn.addEventListener("mousedown", (ev) => ev.preventDefault());
      prevBtn.addEventListener("click", () => {
        calViewMonth -= 1;
        if (calViewMonth < 0) {
          calViewMonth = 11;
          calViewYear -= 1;
        }
        render();
      });

      const monthTitle = document.createElement("span");
      monthTitle.textContent = `${calViewYear}年${calViewMonth + 1}月`;

      const nextBtn = document.createElement("button");
      nextBtn.type = "button";
      nextBtn.className = "rcp-cal-nav";
      nextBtn.textContent = "›";
      nextBtn.addEventListener("mousedown", (ev) => ev.preventDefault());
      nextBtn.addEventListener("click", () => {
        calViewMonth += 1;
        if (calViewMonth > 11) {
          calViewMonth = 0;
          calViewYear += 1;
        }
        render();
      });
      calHead.append(prevBtn, monthTitle, nextBtn);

      const calGrid = document.createElement("div");
      calGrid.className = "rcp-cal-grid";
      for (const wk of ["一", "二", "三", "四", "五", "六", "日"]) {
        const wEl = document.createElement("span");
        wEl.className = "rcp-cal-wk";
        wEl.textContent = wk;
        calGrid.appendChild(wEl);
      }

      const firstDay = new Date(calViewYear, calViewMonth, 1);
      const leadBlanks = (firstDay.getDay() + 6) % 7;
      const daysInMonth = new Date(calViewYear, calViewMonth + 1, 0).getDate();
      const todayD = new Date(nowTs);

      for (let b = 0; b < leadBlanks; b += 1) {
        const blank = document.createElement("button");
        blank.type = "button";
        blank.className = "rcp-cal-day muted";
        blank.disabled = true;
        blank.textContent = "";
        calGrid.appendChild(blank);
      }

      for (let day = 1; day <= daysInMonth; day += 1) {
        const dBtn = document.createElement("button");
        dBtn.type = "button";
        const isSel =
          selDate.getFullYear() === calViewYear &&
          selDate.getMonth() === calViewMonth &&
          selDate.getDate() === day;
        const isToday =
          todayD.getFullYear() === calViewYear &&
          todayD.getMonth() === calViewMonth &&
          todayD.getDate() === day;
        dBtn.className = `rcp-cal-day${isToday ? " is-today" : ""}${isSel ? " selected" : ""}`;
        dBtn.textContent = String(day);
        dBtn.addEventListener("mousedown", (ev) => ev.preventDefault());
        dBtn.addEventListener("click", () => {
          calSelectedDate = new Date(
            calViewYear,
            calViewMonth,
            day,
            selDate.getHours(),
            selDate.getMinutes()
          );
          render();
        });
        calGrid.appendChild(dBtn);
      }

      const recBox = document.createElement("div");
      recBox.className = "rcp-rec-box";

      const recHead = document.createElement("div");
      recHead.className = "rcp-rec-head";
      const recTitle = document.createElement("span");
      recTitle.textContent =
        calSelectedWeekdays.length > 0 ? "循环重复（已选周几）" : "重复（不选则单次提醒）";

      const recQuicks = document.createElement("div");
      recQuicks.className = "rcp-rec-quicks";
      const isDaily = calSelectedWeekdays.length === 7;
      const isWorkdays =
        calSelectedWeekdays.length === 5 &&
        [1, 2, 3, 4, 5].every((d) => calSelectedWeekdays.includes(d));

      const dailyBtn = document.createElement("button");
      dailyBtn.type = "button";
      dailyBtn.className = `rcp-rec-qbtn${isDaily ? " active" : ""}`;
      dailyBtn.textContent = "每天";
      dailyBtn.addEventListener("mousedown", (ev) => ev.preventDefault());
      dailyBtn.addEventListener("click", () => {
        calSelectedWeekdays = isDaily ? [] : [1, 2, 3, 4, 5, 6, 0];
        render();
      });

      const workBtn = document.createElement("button");
      workBtn.type = "button";
      workBtn.className = `rcp-rec-qbtn${isWorkdays ? " active" : ""}`;
      workBtn.textContent = "工作日";
      workBtn.addEventListener("mousedown", (ev) => ev.preventDefault());
      workBtn.addEventListener("click", () => {
        calSelectedWeekdays = isWorkdays ? [] : [1, 2, 3, 4, 5];
        render();
      });

      recQuicks.append(dailyBtn, workBtn);
      recHead.append(recTitle, recQuicks);

      const recDays = document.createElement("div");
      recDays.className = "rcp-rec-days";
      const wkItems: Array<{ day: number; label: string }> = [
        { day: 1, label: "一" },
        { day: 2, label: "二" },
        { day: 3, label: "三" },
        { day: 4, label: "四" },
        { day: 5, label: "五" },
        { day: 6, label: "六" },
        { day: 0, label: "日" },
      ];
      for (const wk of wkItems) {
        const wBtn = document.createElement("button");
        wBtn.type = "button";
        const active = calSelectedWeekdays.includes(wk.day);
        wBtn.className = `rcp-wk-pill${active ? " active" : ""}`;
        wBtn.textContent = wk.label;
        wBtn.addEventListener("mousedown", (ev) => ev.preventDefault());
        wBtn.addEventListener("click", () => {
          if (calSelectedWeekdays.includes(wk.day)) {
            calSelectedWeekdays = calSelectedWeekdays.filter((d) => d !== wk.day);
          } else {
            calSelectedWeekdays = [...calSelectedWeekdays, wk.day];
          }
          render();
        });
        recDays.appendChild(wBtn);
      }
      recBox.append(recHead, recDays);

      const calFoot = document.createElement("div");
      calFoot.className = "rcp-cal-foot";

      const steppers = document.createElement("div");
      steppers.className = "rcp-time-steppers";
      const pad2 = (v: number) => String(v).padStart(2, "0");

      const clampInt = (raw: string, max: number, fallback: number): number => {
        const digits = raw.replace(/\D+/g, "");
        if (!digits) return fallback;
        const parsed = Number.parseInt(digits, 10);
        if (!Number.isFinite(parsed)) return fallback;
        return Math.max(0, Math.min(max, parsed));
      };

      const hourInput = document.createElement("input");
      hourInput.type = "text";
      hourInput.inputMode = "numeric";
      hourInput.maxLength = 2;
      hourInput.className = "rcp-time-num";
      hourInput.setAttribute("aria-label", "小时");
      hourInput.title = "直接输入小时（00-23），支持上下键或滚轮微调";
      hourInput.value = pad2(selDate.getHours());

      const colonSpan = document.createElement("span");
      colonSpan.textContent = ":";

      const minInput = document.createElement("input");
      minInput.type = "text";
      minInput.inputMode = "numeric";
      minInput.maxLength = 2;
      minInput.className = "rcp-time-num";
      minInput.setAttribute("aria-label", "分钟");
      minInput.title = "直接输入分钟（00-59），支持上下键或滚轮微调";
      minInput.value = pad2(selDate.getMinutes());

      const commitTimeInputs = () => {
        const h = clampInt(hourInput.value, 23, selDate.getHours());
        const m = clampInt(minInput.value, 59, selDate.getMinutes());
        selDate.setHours(h);
        selDate.setMinutes(m);
        hourInput.value = pad2(h);
        minInput.value = pad2(m);
      };

      const applyCalendarSelection = () => {
        commitTimeInputs();
        if (calSelectedWeekdays.length > 0) {
          const hhmm = `${pad2(selDate.getHours())}:${pad2(selDate.getMinutes())}`;
          controller.setWeeklyRecurrence(calSelectedWeekdays, hhmm);
        } else {
          controller.setCustomDueDate(selDate.getTime());
        }
        controller.timePickerOpen = false;
        scheduleDraftSave();
        render();
        imeInput.focus({ preventScroll: true });
      };

      hourInput.addEventListener("focus", () => {
        hourInput.select();
      });
      hourInput.addEventListener("input", () => {
        const clean = hourInput.value.replace(/\D+/g, "").slice(0, 2);
        if (hourInput.value !== clean) {
          hourInput.value = clean;
        }
        if (clean.length > 0) {
          const h = clampInt(clean, 23, selDate.getHours());
          selDate.setHours(h);
          if (clean.length === 2) {
            hourInput.value = pad2(h);
            minInput.focus({ preventScroll: true });
            minInput.select();
          }
        }
      });
      hourInput.addEventListener("blur", () => {
        const h = clampInt(hourInput.value, 23, selDate.getHours());
        selDate.setHours(h);
        hourInput.value = pad2(h);
      });
      hourInput.addEventListener("keydown", (ev) => {
        ev.stopPropagation();
        if (ev.key === "ArrowUp") {
          ev.preventDefault();
          const h = (selDate.getHours() + 1) % 24;
          selDate.setHours(h);
          hourInput.value = pad2(h);
          hourInput.select();
        } else if (ev.key === "ArrowDown") {
          ev.preventDefault();
          const h = (selDate.getHours() + 23) % 24;
          selDate.setHours(h);
          hourInput.value = pad2(h);
          hourInput.select();
        } else if (ev.key === ":" || ev.key === "：") {
          ev.preventDefault();
          const h = clampInt(hourInput.value, 23, selDate.getHours());
          selDate.setHours(h);
          hourInput.value = pad2(h);
          minInput.focus({ preventScroll: true });
          minInput.select();
        } else if (ev.key === "Enter") {
          ev.preventDefault();
          applyCalendarSelection();
        } else if (ev.key === "Escape") {
          ev.preventDefault();
          controller.timePickerOpen = false;
          render();
          imeInput.focus({ preventScroll: true });
        }
      });
      hourInput.addEventListener(
        "wheel",
        (ev) => {
          ev.preventDefault();
          const delta = ev.deltaY < 0 ? 1 : 23;
          const h = (selDate.getHours() + delta) % 24;
          selDate.setHours(h);
          hourInput.value = pad2(h);
        },
        { passive: false }
      );

      minInput.addEventListener("focus", () => {
        minInput.select();
      });
      minInput.addEventListener("input", () => {
        const clean = minInput.value.replace(/\D+/g, "").slice(0, 2);
        if (minInput.value !== clean) {
          minInput.value = clean;
        }
        if (clean.length > 0) {
          const m = clampInt(clean, 59, selDate.getMinutes());
          selDate.setMinutes(m);
          if (clean.length === 2) {
            minInput.value = pad2(m);
          }
        }
      });
      minInput.addEventListener("blur", () => {
        const m = clampInt(minInput.value, 59, selDate.getMinutes());
        selDate.setMinutes(m);
        minInput.value = pad2(m);
      });
      minInput.addEventListener("keydown", (ev) => {
        ev.stopPropagation();
        if (ev.key === "ArrowUp") {
          ev.preventDefault();
          const m = (selDate.getMinutes() + 1) % 60;
          selDate.setMinutes(m);
          minInput.value = pad2(m);
          minInput.select();
        } else if (ev.key === "ArrowDown") {
          ev.preventDefault();
          const m = (selDate.getMinutes() + 59) % 60;
          selDate.setMinutes(m);
          minInput.value = pad2(m);
          minInput.select();
        } else if (ev.key === "Enter") {
          ev.preventDefault();
          applyCalendarSelection();
        } else if (ev.key === "Escape") {
          ev.preventDefault();
          controller.timePickerOpen = false;
          render();
          imeInput.focus({ preventScroll: true });
        }
      });
      minInput.addEventListener(
        "wheel",
        (ev) => {
          ev.preventDefault();
          const delta = ev.deltaY < 0 ? 1 : 59;
          const m = (selDate.getMinutes() + delta) % 60;
          selDate.setMinutes(m);
          minInput.value = pad2(m);
        },
        { passive: false }
      );

      steppers.append(hourInput, colonSpan, minInput);

      const calActions = document.createElement("div");
      calActions.className = "rcp-cal-actions";

      const clearBtn = document.createElement("button");
      clearBtn.type = "button";
      clearBtn.className = "rcp-date-clear";
      clearBtn.textContent = "清除";
      clearBtn.addEventListener("mousedown", (ev) => ev.preventDefault());
      clearBtn.addEventListener("click", () => {
        calSelectedDate = null;
        calSelectedWeekdays = [];
        controller.setDraftDueLabel("");
        controller.timePickerOpen = false;
        scheduleDraftSave();
        render();
        imeInput.focus({ preventScroll: true });
      });

      const applyBtn = document.createElement("button");
      applyBtn.type = "button";
      applyBtn.className = "rcp-cal-apply";
      applyBtn.textContent = "确定";
      applyBtn.addEventListener("mousedown", (ev) => ev.preventDefault());
      applyBtn.addEventListener("click", applyCalendarSelection);

      calActions.append(clearBtn, applyBtn);
      calFoot.append(steppers, calActions);
      calBox.append(calHead, calGrid, recBox, calFoot);
      timeBar.appendChild(calBox);
      paper.appendChild(timeBar);
    }

    const body = document.createElement("div");
    body.className = "rcp-body";
    const caretHtml = `${
      state.composingText.length > 0
        ? `<span class="rcp-composing">${escapeHtml(state.composingText)}</span>`
        : ""
    }<span class="rcp-caret" aria-hidden="true"></span>`;
    const caretOffset = getCurrentCaretOffset(state.draftText.length);
    body.innerHTML = renderReceiptMarkdown(state.draftText, {
      caretOffset,
      caretHtml,
    });
    paper.appendChild(body);

    const footer = document.createElement("div");
    footer.className = "rcp-footer";
    const hintSpan = document.createElement("span");
    hintSpan.textContent = "Tab 提醒 · Esc 收起";
    const submitBtn = document.createElement("button");
    submitBtn.type = "button";
    submitBtn.className = "rcp-submit-btn";
    submitBtn.textContent = state.editingTicketId
      ? "保存修改 · Ctrl+↵"
      : "撕票投递 · Ctrl+↵";
    submitBtn.addEventListener("mousedown", (ev) => {
      ev.preventDefault();
    });
    submitBtn.addEventListener("click", () => {
      controller.handleVirtualKey({ action: "submit" });
    });
    footer.append(hintSpan, submitBtn);
    paper.appendChild(footer);

    feederViewport.replaceChildren(paper);
    if (caretOffset >= state.draftText.length) {
      scrollFeederToBottom(feederViewport);
    } else {
      const caretEl = feederViewport.querySelector(".rcp-caret");
      if (caretEl instanceof HTMLElement && typeof caretEl.scrollIntoView === "function") {
        caretEl.scrollIntoView({ block: "nearest" });
      }
    }

    syncImeAnchor();
    hitGuard?.refreshRects();
  }

  btnInbox?.addEventListener("mousedown", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
  });
  btnInbox?.addEventListener("click", (ev) => {
    ev.stopPropagation();
    cancelPostSubmitLinger();
    viewMode = viewMode === "inbox" ? "capture" : "inbox";
    render();
    if (viewMode === "capture") {
      imeInput.focus({ preventScroll: true });
    }
  });

  btnSettings?.addEventListener("mousedown", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
  });
  btnSettings?.addEventListener("click", (ev) => {
    ev.stopPropagation();
    cancelPostSubmitLinger();
    bridge?.send("settings:open", undefined);
  });

  btnDueLater?.addEventListener("click", () => {
    activeDueTicket = null;
    viewMode = "capture";
    if (!controller.sessionOpen) {
      islandRoot.classList.remove("is-open");
      bridge?.send("session:close", { preserveDraft: true });
    }
    render();
  });

  btnDueDone?.addEventListener("click", () => {
    const ticket = activeDueTicket;
    activeDueTicket = null;
    viewMode = "capture";
    if (ticket) {
      sfx.stamp();
      void bridge?.invoke("ticket:update-status", {
        ticketId: ticket.id,
        status: "done",
      });
    }
    if (!controller.sessionOpen) {
      islandRoot.classList.remove("is-open");
      bridge?.send("session:close", { preserveDraft: true });
    }
    render();
  });

  // 点击胶囊非按钮区域回焦 #imeInput
  islandCapsule.addEventListener("mousedown", (ev) => {
    const target = ev.target;
    if (target instanceof HTMLElement && target.closest("button, .inbox-sheet")) {
      return;
    }
    ev.preventDefault();
    if (viewMode === "inbox") {
      viewMode = "capture";
      render();
    }
    imeInput.focus({ preventScroll: true });
  });

  feederViewport.addEventListener("mousedown", (ev) => {
    const target = ev.target;
    if (target instanceof HTMLElement && target.closest("button, input, select")) {
      return;
    }
    ev.preventDefault();
    imeInput.focus({ preventScroll: true });
  });

  // 绑定 #imeInput 键盘与四层 IME 组字事件
  imeInput.addEventListener("keydown", (ev) => {
    if (ev.code !== "Escape") {
      cancelPostSubmitLinger();
      paperHiddenByEsc = false;
    }
    if (viewMode === "inbox" && ev.code !== "Escape" && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
      viewMode = "capture";
    }
    if (controller.isComposing && isExplicitNonComposingKeyEvent(ev)) {
      compositionStartOffset = null;
      controller.forceEndComposition(imeInput.value);
    }

    const isAltT = ev.altKey && !ev.ctrlKey && !ev.metaKey && ev.code === "KeyT";
    if (
      !isImeComposingEvent(ev, controller.isComposing) &&
      (ev.code === "Tab" || isAltT)
    ) {
      ev.preventDefault();
    }

    const result = controller.handleKeyDown({
      code: ev.code,
      key: ev.key,
      isComposing: ev.isComposing,
      keyCode: ev.keyCode,
      ctrlKey: ev.ctrlKey,
      metaKey: ev.metaKey,
      altKey: ev.altKey,
      shiftKey: ev.shiftKey,
    });

    if (result.preventDefault) {
      ev.preventDefault();
    }

    if (ev.code.length > 0) {
      pulseIslandEq();
    }

    if (result.handledAction === "select-due-preset") {
      scheduleDraftSave();
    }

    render();

    if (
      !result.preventDefault &&
      !controller.isComposing &&
      CARET_NAV_CODES.has(ev.code)
    ) {
      scheduleCaretNavRender();
    }

    if (
      result.handledAction === "toggle-time-picker" ||
      result.handledAction === "close-time-picker" ||
      result.handledAction === "select-due-preset"
    ) {
      imeInput.focus({ preventScroll: true });
    }
  });

  imeInput.addEventListener("keyup", (ev) => {
    if (!controller.isComposing && CARET_NAV_CODES.has(ev.code)) {
      render();
    }
  });

  imeInput.addEventListener("select", () => {
    if (!controller.isComposing) {
      render();
    }
  });

  imeInput.addEventListener("compositionstart", () => {
    if (viewMode === "inbox") {
      viewMode = "capture";
    }
    const rawStart = imeInput.selectionStart;
    compositionStartOffset =
      typeof rawStart === "number" && Number.isFinite(rawStart)
        ? Math.max(0, Math.min(rawStart, controller.draftText.length))
        : controller.draftText.length;
    controller.handleCompositionStart();
    render();
  });

  imeInput.addEventListener("compositionupdate", (ev) => {
    controller.handleCompositionUpdate(ev.data ?? "");
    render();
  });

  imeInput.addEventListener("compositionend", (ev) => {
    compositionStartOffset = null;
    if (suppressCompositionEnd) {
      return;
    }
    controller.handleCompositionEnd(ev.data ?? "", imeInput.value);
    scheduleDraftSave();
    render();
  });

  imeInput.addEventListener("input", (ev) => {
    if (suppressCompositionEnd) {
      return;
    }
    if (viewMode === "inbox") {
      viewMode = "capture";
    }
    const inputEv = ev as InputEvent;
    if (inputEv.isComposing === false && controller.isComposing) {
      compositionStartOffset = null;
      controller.forceEndComposition(imeInput.value);
    }
    controller.handleTextInput(imeInput.value);
    if (!controller.isComposing) {
      scheduleDraftSave();
    }
    render();
  });

  // 订阅到期实时活动提醒广播
  bridge?.on("ticket:due-alert", ({ ticket, extraDueCount }) => {
    activeDueTicket = ticket;
    activeDueExtraCount = extraDueCount;
    viewMode = "due";
    sfx.mailboxAlert();
    hitGuard?.resetState(true);
    render();
  });

  // 订阅主进程会话显隐广播
  bridge?.on("session:visibility", ({ open, focusIme }) => {
    compositionStartOffset = null;
    cancelCaretNavRaf();
    controller.setSessionOpen(open);
    clearRefocusTimer();
    if (open) {
      if (collapseAnimTimer !== null) {
        clearTimeout(collapseAnimTimer);
        collapseAnimTimer = null;
      }
      if (enterAnimTimer !== null) {
        clearTimeout(enterAnimTimer);
        enterAnimTimer = null;
      }
      islandRoot.classList.remove("is-collapsing", "is-entering");
      void islandRoot.offsetWidth;
      islandRoot.classList.add("is-entering");
      enterAnimTimer = setTimeout(() => {
        enterAnimTimer = null;
        islandRoot.classList.remove("is-entering");
        hitGuard?.refreshRects();
      }, 440);
      cancelPostSubmitLinger();
      paperHiddenByEsc = false;
      activeDueTicket = null;
      viewMode = "capture";
      submitGen += 1;
      isSubmitting = false;
      imeInput.value = controller.draftText;
      hitGuard?.resetState(true);
      startClockTimer();
      render();
      if (focusIme) {
        imeInput.focus({ preventScroll: true });
        if (controller.isPaperOpen) {
          const end = imeInput.value.length;
          imeInput.setSelectionRange(end, end);
        }
        refocusTimer = setTimeout(() => {
          refocusTimer = null;
          if (
            typeof document !== "undefined" &&
            controller.sessionOpen &&
            viewMode === "capture" &&
            document.activeElement !== imeInput
          ) {
            imeInput.focus({ preventScroll: true });
            syncImeAnchor();
          }
        }, 40);
      }
      syncImeAnchor();
      hitGuard?.refreshRects();
      return;
    }

    stopClockTimer();
    cancelPostSubmitLinger();
    draftSaveScheduler.flushNow();
    wasPaperOpen = false;
    activeDueTicket = null;
    viewMode = "capture";
    clearIslandEq();
    clearIslandShake();
    collapseFeeder();
    if (inboxViewport) inboxViewport.hidden = true;
    const wasVisible = islandRoot.classList.contains("is-open");
    islandRoot.classList.remove("is-open", "has-sheet");
    islandRoot.dataset.faceMood = "standby";
    applyAnchorStyle(imeInput, computeImeAnchorStyle(null));
    hitGuard?.refreshRects();
    void sfx.suspend();

    if (enterAnimTimer !== null) {
      clearTimeout(enterAnimTimer);
      enterAnimTimer = null;
    }
    islandRoot.classList.remove("is-entering");
    if (collapseAnimTimer !== null) {
      clearTimeout(collapseAnimTimer);
      collapseAnimTimer = null;
    }
    if (wasVisible) {
      islandRoot.classList.add("is-collapsing");
      collapseAnimTimer = setTimeout(() => {
        collapseAnimTimer = null;
        islandRoot.classList.remove("is-collapsing");
        bridge.send("window:notify-collapsed", { win: "island" });
      }, 440);
    } else {
      bridge.send("window:notify-collapsed", { win: "island" });
    }
  });

  // 订阅底部打字机虚拟键帽转发
  bridge?.on("session:virtual-key", (payload) => {
    compositionStartOffset = null;
    viewMode = "capture";
    pulseIslandEq();
    dispatchVirtualKeyWithImeHost(
      {
        controller,
        imeInput,
        setSuppressCompositionEnd: (suppressed) => {
          suppressCompositionEnd = suppressed;
        },
        onAfterApply: () => {
          if (payload.action !== "submit" && payload.action !== "tab") {
            scheduleDraftSave();
          }
          render();
        },
      },
      payload
    );
  });

  // 订阅主进程全量快照与主题色板同步
  if (bridge) {
    void bridge
      .invoke("store:get-snapshot", undefined)
      .then((snapshot) => {
        latestSnapshot = snapshot;
        activeInboxTab = snapshot.ui.activeRollTab;
        applySettingsFromSnapshot(snapshot);
        controller.hydrateFromSnapshot(snapshot, { syncDraft: true });
        imeInput.value = controller.draftText;
        render();
      })
      .catch(() => {
        // 静默兜底
      });

    bridge.on("store:broadcast", (snapshot) => {
      latestSnapshot = snapshot;
      applySettingsFromSnapshot(snapshot);
      const isRestoredUndo =
        snapshot.draft.restoredFromTicketId !== null &&
        controller.draftText.length === 0 &&
        !controller.isComposing;
      const isEditingSync =
        typeof snapshot.draft.editingTicketId === "string" &&
        snapshot.draft.editingTicketId.length > 0 &&
        snapshot.draft.editingTicketId !== controller.editingTicketId &&
        !controller.isComposing;
      const shouldSyncDraft = !controller.sessionOpen || isRestoredUndo || isEditingSync;
      controller.hydrateFromSnapshot(snapshot, { syncDraft: shouldSyncDraft });
      if (shouldSyncDraft) {
        imeInput.value = controller.draftText;
      }
      render();
    });
  }

  const handleWindowFocus = (): void => {
    if (!controller.sessionOpen || viewMode !== "capture") {
      return;
    }
    imeInput.focus({ preventScroll: true });
    syncImeAnchor();
  };
  window.addEventListener("focus", handleWindowFocus);

  updateClock();
  renderEyeExpression("idle");

  window.addEventListener("beforeunload", () => {
    window.removeEventListener("focus", handleWindowFocus);
    cancelCaretNavRaf();
    clearRefocusTimer();
    stopClockTimer();
    clearIslandEq();
    clearIslandShake();
    if (happyTimer !== null) clearTimeout(happyTimer);
    if (collapseAnimTimer !== null) clearTimeout(collapseAnimTimer);
    if (enterAnimTimer !== null) clearTimeout(enterAnimTimer);
    cancelPostSubmitLinger();
    draftSaveScheduler.cancel();
    sfx.dispose();
    hitGuard?.detach();
  });

  render();
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mountIslandWindow, {
      once: true,
    });
  } else {
    mountIslandWindow();
  }
}

// src/renderer/island/index.ts
import type { AppStateSnapshot } from "../../shared/domain";
import type { IpcEventMap, ReceiptBridge } from "../../shared/ipc-types";
import { createHitGuard } from "../common/hit-guard";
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

/**
 * 跨窗虚拟键帽落入 island 时的原生 IME 收口与无条件回焦编排：
 * - 若当前处于 IME 组字态，先置位瞬态守卫并 blur() 强制中止 OS/浏览器原生组合会话，
 *   拦截期间废弃的 compositionend/input，避免未上屏拼音污染 draftText；
 * - 执行虚拟键逻辑并同步 value + render；
 * - 除 submit 外无条件 focus({ preventScroll: true }) 并将光标置尾。
 */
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

/**
 * E-02：超长票面溢出视口时自动平滑滚底，确保最新输入行与光标处于可见区。
 */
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
  const islandClock: HTMLElement | null =
    rawIslandClock instanceof HTMLElement ? rawIslandClock : null;
  const islandEq: HTMLElement | null =
    rawIslandEq instanceof HTMLElement ? rawIslandEq : null;

  document.documentElement.dataset.window = "island";

  const hitGuard = bridge
    ? createHitGuard({
        win: "island",
        bridge,
        getTargets: () => document.querySelectorAll("[data-hit-solid]"),
      })
    : null;
  hitGuard?.attach();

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
    if (!state.sessionOpen) {
      islandRoot.dataset.faceMood = "standby";
      return;
    }
    if (state.isComposing) {
      islandRoot.dataset.faceMood = "composing";
      return;
    }
    if (state.isPaperOpen || islandEq?.classList.contains("typing")) {
      islandRoot.dataset.faceMood = "typing";
      return;
    }
    islandRoot.dataset.faceMood = "standby";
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
          // 撕票音效仅在 ticket:create 返回 { ok: true, ticket } 后单点播放，杜绝空票误播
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
          })
        : bridge.invoke("ticket:create", {
            markdownText: draftPayload.markdownText,
            dueOffsetMs: draftPayload.dueOffsetMs,
            dueAt: draftPayload.dueAt,
            dueLabel: draftPayload.dueLabel,
            reuseSerial,
            ...(sourceBounds !== undefined ? { sourceBounds } : {}),
          });
      void submitTask
        .then((res) => {
          if (res.ok) {
            sfx.tear();
            if (myGen === submitGen) {
              compositionStartOffset = null;
              controller.resetDraft();
              imeInput.value = "";
              render();
              if (!editingTicketId) {
                bridge.send("session:close", { preserveDraft: false });
              }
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
      bridge?.send("session:close", {
        preserveDraft,
        finalDraft: controller.getDraftPayload(),
      });
    },
  });

  function scheduleDraftSave(): void {
    draftSaveScheduler.schedule(controller.getDraftPayload());
  }

  function updateStatusText(): void {
    const state = controller.getState();
    if (!state.isComposing && state.timePickerOpen) {
      islandStatus.textContent = "正在设定提醒时间…";
      return;
    }
    const parts: string[] = [
      state.editingTicketId
        ? `TwiceTodo · 编辑 ${state.displaySerial}`
        : state.isComposing
          ? "TwiceTodo · 组字中"
          : state.isPaperOpen
            ? "TwiceTodo · 吐纸中"
            : "TwiceTodo · 敲字即吐纸",
    ];
    if (lastPhysicalLabel.length > 0) {
      parts.push(`[${lastPhysicalLabel}]`);
    }
    if (state.draftDueLabel.length > 0) {
      parts.push(`⏰ ${state.draftDueLabel}`);
    }
    islandStatus.textContent = parts.join(" ");
  }

  function syncImeAnchor(): void {
    const state = controller.getState();
    if (!state.sessionOpen || !state.isPaperOpen) {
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

  function render(): void {
    const state = controller.getState();
    const isPaperOpenNow = state.sessionOpen && state.isPaperOpen;
    if (!wasPaperOpen && isPaperOpenNow) {
      sfx.feed();
    }
    wasPaperOpen = isPaperOpenNow;

    islandRoot.classList.toggle("is-open", state.sessionOpen);
    updateStatusText();
    syncIslandFaceMood();

    if (!state.sessionOpen || !state.isPaperOpen) {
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
    const dueSpan = document.createElement("span");
    dueSpan.textContent =
      state.draftDueLabel.length > 0 ? `⏰ ${state.draftDueLabel}` : "NO REMINDER";
    meta.append(serialSpan, dueSpan);
    paper.appendChild(meta);

    if (state.timePickerOpen) {
      const timeBar = document.createElement("div");
      timeBar.className = "rcp-timebar";

      const hint = document.createElement("div");
      hint.className = "rcp-timebar-hint";
      hint.textContent = "⏰ 提醒时间 · 1-4/0 或 ←→+Enter";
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

  // 点击胶囊或纸面非按钮区域时自动回焦 #imeInput
  islandCapsule.addEventListener("mousedown", (ev) => {
    ev.preventDefault();
    imeInput.focus({ preventScroll: true });
  });

  feederViewport.addEventListener("mousedown", (ev) => {
    const target = ev.target;
    if (target instanceof HTMLElement && target.closest("button")) {
      return;
    }
    ev.preventDefault();
    imeInput.focus({ preventScroll: true });
  });

  // 绑定 #imeInput 键盘与四层 IME 组字事件
  imeInput.addEventListener("keydown", (ev) => {
    // 若先前 compositionend 异常丢失导致陈旧 isComposing 卡死，在明确非组字普通按键到来时立即自愈
    if (controller.isComposing && isExplicitNonComposingKeyEvent(ev)) {
      compositionStartOffset = null;
      controller.forceEndComposition(imeInput.value);
    }

    // 红线：非组字态 Tab / Alt+T 首行无条件 preventDefault，防止焦点跳离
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

    // 长按方向键 / Home / End 连续移动光标时，在浏览器更新 selectionStart 后立即重绘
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

  // 订阅主进程会话显隐广播
  bridge?.on("session:visibility", ({ open, focusIme }) => {
    compositionStartOffset = null;
    cancelCaretNavRaf();
    controller.setSessionOpen(open);
    clearRefocusTimer();
    if (open) {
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
          if (controller.sessionOpen && document.activeElement !== imeInput) {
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
    draftSaveScheduler.flushNow();
    wasPaperOpen = false;
    clearIslandEq();
    clearIslandShake();
    collapseFeeder();
    islandRoot.classList.remove("is-open");
    islandRoot.dataset.faceMood = "standby";
    applyAnchorStyle(imeInput, computeImeAnchorStyle(null));
    hitGuard?.refreshRects();
    void sfx.suspend();
    bridge.send("window:notify-collapsed", { win: "island" });
  });

  // 订阅底部打字机虚拟键帽转发
  bridge?.on("session:virtual-key", (payload) => {
    compositionStartOffset = null;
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
        applySettingsFromSnapshot(snapshot);
        controller.hydrateFromSnapshot(snapshot, { syncDraft: true });
        imeInput.value = controller.draftText;
        render();
      })
      .catch(() => {
        // 静默兜底
      });

    bridge.on("store:broadcast", (snapshot) => {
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
    if (!controller.sessionOpen) {
      return;
    }
    imeInput.focus({ preventScroll: true });
    syncImeAnchor();
  };
  window.addEventListener("focus", handleWindowFocus);

  updateClock();

  window.addEventListener("beforeunload", () => {
    window.removeEventListener("focus", handleWindowFocus);
    cancelCaretNavRaf();
    clearRefocusTimer();
    stopClockTimer();
    clearIslandEq();
    clearIslandShake();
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

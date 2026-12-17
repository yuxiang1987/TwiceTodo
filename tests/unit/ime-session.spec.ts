// tests/unit/ime-session.spec.ts
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  DRAFT_SAVE_DEBOUNCE_MS,
  DUE_PRESET_OPTIONS,
  DraftSaveScheduler,
  ImeSessionController,
  computeImeAnchorStyle,
  computeMarkdownEnterContinuation,
  formatIslandClock,
  getDuePresetDisplayLabel,
  isImeComposingEvent,
  resolveDuePreset,
  resolvePhysicalKeyLabel,
  type DraftSavePayload,
  type ForwardKeyVisualPayload,
  type IslandSoundCue,
} from "../../src/renderer/island/ime-session";
import type { AppStateSnapshot } from "../../src/shared/domain";
import {
  dispatchVirtualKeyWithImeHost,
  scrollFeederToBottom,
  type ImeInputHostLike,
} from "../../src/renderer/island/index";
import {
  KEYCAP_RELEASE_MS,
  buildVirtualKeyPayload,
  pressKeycapVisual,
  type KeycapElementLike,
  type KeycapLookupRoot,
} from "../../src/renderer/typewriter/index";

const WORKSPACE_ROOT = path.resolve(__dirname, "..", "..");

function readWorkspaceFile(relativePath: string): string {
  return readFileSync(path.join(WORKSPACE_ROOT, relativePath), "utf8");
}

describe("IME session pure logic (P0-T04)", () => {
  describe("isImeComposingEvent & 4-layer IME state isolation", () => {
    it("detects composing state via composingFlag, ev.isComposing, keyCode 229, or key 'Process'", () => {
      expect(isImeComposingEvent({}, false)).toBe(false);
      expect(isImeComposingEvent({ isComposing: false, keyCode: 65, key: "a" }, false)).toBe(false);
      expect(isImeComposingEvent({}, true)).toBe(true);
      expect(isImeComposingEvent({ isComposing: true }, false)).toBe(true);
      expect(isImeComposingEvent({ keyCode: 229 }, false)).toBe(true);
      expect(isImeComposingEvent({ key: "Process" }, false)).toBe(true);
    });

    it("blocks Enter, Ctrl+Enter, Tab, and Escape during composition while still forwarding e.code visuals", () => {
      const forwarded: ForwardKeyVisualPayload[] = [];
      const onSubmit = vi.fn();
      const onRequestClose = vi.fn();
      const onSoundHook = vi.fn();

      const ctrl = new ImeSessionController({
        onForwardKeyVisual: (payload) => forwarded.push(payload),
        onSubmit,
        onRequestClose,
        onSoundHook,
      });

      ctrl.handleCompositionStart();
      ctrl.handleCompositionUpdate("nihao");
      expect(ctrl.isPaperOpen).toBe(true);

      const enterRes = ctrl.handleKeyDown({
        code: "Enter",
        key: "Process",
        keyCode: 229,
        isComposing: true,
      });
      expect(enterRes).toEqual({
        preventDefault: false,
        handledAction: "composing-blocked",
        isComposing: true,
        forwardedVisual: true,
      });

      const ctrlEnterRes = ctrl.handleKeyDown({
        code: "Enter",
        key: "Process",
        keyCode: 229,
        ctrlKey: true,
      });
      expect(ctrlEnterRes.handledAction).toBe("composing-blocked");
      expect(ctrlEnterRes.preventDefault).toBe(false);

      const tabRes = ctrl.handleKeyDown({
        code: "Tab",
        key: "Process",
        keyCode: 229,
      });
      expect(tabRes.handledAction).toBe("composing-blocked");
      expect(tabRes.preventDefault).toBe(false);
      expect(ctrl.timePickerOpen).toBe(false);

      const escRes = ctrl.handleKeyDown({
        code: "Escape",
        key: "Process",
        keyCode: 229,
      });
      expect(escRes.handledAction).toBe("composing-blocked");
      expect(escRes.preventDefault).toBe(false);

      // Regular pinyin keystroke during Process/229 still forwards visual & triggers sound hook
      const keyRes = ctrl.handleKeyDown({
        code: "KeyN",
        key: "Process",
        keyCode: 229,
        isComposing: true,
      });
      expect(keyRes.handledAction).toBe("typing");
      expect(keyRes.forwardedVisual).toBe(true);

      expect(forwarded.map((f) => f.code)).toEqual([
        "Enter",
        "Enter",
        "Tab",
        "Escape",
        "KeyN",
      ]);
      expect(forwarded.every((f) => f.isComposing)).toBe(true);
      expect(onSubmit).not.toHaveBeenCalled();
      expect(onRequestClose).not.toHaveBeenCalled();
      expect(onSoundHook).toHaveBeenCalledTimes(1);
      expect(onSoundHook).toHaveBeenCalledWith("key", "KeyN");

      // Composition end commits text and clears pre-edit state
      ctrl.handleCompositionEnd("你好");
      expect(ctrl.isComposing).toBe(false);
      expect(ctrl.composingText).toBe("");
      expect(ctrl.draftText).toBe("你好");
      expect(ctrl.isPaperOpen).toBe(true);
    });

    it("ignores intermediate input events while composing", () => {
      const ctrl = new ImeSessionController();
      ctrl.handleTextInput("买");
      ctrl.handleCompositionStart();
      ctrl.handleCompositionUpdate("cai");
      ctrl.handleTextInput("买cai");
      expect(ctrl.draftText).toBe("买");

      ctrl.handleCompositionEnd("菜", "买菜");
      expect(ctrl.draftText).toBe("买菜");
      expect(ctrl.composingText).toBe("");
    });
  });

  describe("resolvePhysicalKeyLabel (100% e.code lookup)", () => {
    it("maps letters, digits, control keys, and punctuation purely by e.code", () => {
      expect(resolvePhysicalKeyLabel("KeyA")).toBe("A");
      expect(resolvePhysicalKeyLabel("KeyZ")).toBe("Z");
      expect(resolvePhysicalKeyLabel("Digit0")).toBe("0");
      expect(resolvePhysicalKeyLabel("Digit9")).toBe("9");
      expect(resolvePhysicalKeyLabel("Space")).toBe("SPACE");
      expect(resolvePhysicalKeyLabel("Backspace")).toBe("BKSP");
      expect(resolvePhysicalKeyLabel("Enter")).toBe("ENTER");
      expect(resolvePhysicalKeyLabel("NumpadEnter")).toBe("ENTER");
      expect(resolvePhysicalKeyLabel("Tab")).toBe("TAB");
      expect(resolvePhysicalKeyLabel("Escape")).toBe("ESC");
      expect(resolvePhysicalKeyLabel("Comma")).toBe(",");
      expect(resolvePhysicalKeyLabel("Period")).toBe(".");
      expect(resolvePhysicalKeyLabel("Slash")).toBe("/");
      expect(resolvePhysicalKeyLabel("Minus")).toBe("-");
      expect(resolvePhysicalKeyLabel("UnknownCode")).toBeNull();
      expect(resolvePhysicalKeyLabel("")).toBeNull();
    });
  });

  describe("computeImeAnchorStyle (dual-state anchor, never degenerates to 0,0)", () => {
    it("anchors below the island capsule when idle / un-fed or caret rect is invalid", () => {
      const expectedIdle = {
        top: "44px",
        left: "50%",
        transform: "translateX(-50%)",
      };
      expect(computeImeAnchorStyle(null)).toEqual(expectedIdle);
      expect(
        computeImeAnchorStyle({ left: 0, bottom: 0, width: 0, height: 0 })
      ).toEqual(expectedIdle);
      expect(
        computeImeAnchorStyle({ left: Number.NaN, bottom: 100, width: 2, height: 14 })
      ).toEqual(expectedIdle);
      expect(
        computeImeAnchorStyle({ left: 100, bottom: Number.POSITIVE_INFINITY, width: 2, height: 14 })
      ).toEqual(expectedIdle);
    });

    it("tracks .rcp-caret bottom+2 and left once paper is fed", () => {
      expect(
        computeImeAnchorStyle({ left: 142.4, bottom: 118.6, width: 2, height: 14 })
      ).toEqual({
        top: "121px",
        left: "142px",
        transform: "none",
      });
    });
  });

  describe("non-composing keyboard shortcuts", () => {
    it("unconditionally returns preventDefault=true on non-composing Tab and toggles timePickerOpen", () => {
      const cues: IslandSoundCue[] = [];
      const ctrl = new ImeSessionController({
        onSoundHook: (cue) => cues.push(cue),
      });

      expect(ctrl.isPaperOpen).toBe(false);

      const firstTab = ctrl.handleKeyDown({ code: "Tab", key: "Tab" });
      expect(firstTab.preventDefault).toBe(true);
      expect(firstTab.handledAction).toBe("toggle-time-picker");
      expect(ctrl.timePickerOpen).toBe(true);
      expect(ctrl.isPaperOpen).toBe(true);

      const secondTab = ctrl.handleKeyDown({ code: "Tab", key: "Tab" });
      expect(secondTab.preventDefault).toBe(true);
      expect(ctrl.timePickerOpen).toBe(false);
      expect(ctrl.isPaperOpen).toBe(false);
      expect(cues).toEqual(["tab", "tab"]);
    });

    it("closes timePickerOpen on first Escape, and requests session close on second Escape", () => {
      const onRequestClose = vi.fn();
      const ctrl = new ImeSessionController({ onRequestClose });
      ctrl.handleTextInput("写周报");
      ctrl.handleKeyDown({ code: "Tab", key: "Tab" });
      expect(ctrl.timePickerOpen).toBe(true);

      const esc1 = ctrl.handleKeyDown({ code: "Escape", key: "Escape" });
      expect(esc1.preventDefault).toBe(true);
      expect(esc1.handledAction).toBe("close-time-picker");
      expect(ctrl.timePickerOpen).toBe(false);
      expect(onRequestClose).not.toHaveBeenCalled();

      const esc2 = ctrl.handleKeyDown({ code: "Escape", key: "Escape" });
      expect(esc2.preventDefault).toBe(true);
      expect(esc2.handledAction).toBe("request-close");
      expect(onRequestClose).toHaveBeenCalledWith({
        preserveDraft: true,
        draftText: "写周报",
        draftDueLabel: "",
      });
    });

    it("triggers onSubmit on Ctrl+Enter / Cmd+Enter with preventDefault=true", () => {
      const onSubmit = vi.fn();
      const cues: IslandSoundCue[] = [];
      const ctrl = new ImeSessionController({
        onSubmit,
        onSoundHook: (cue) => cues.push(cue),
      });

      ctrl.handleTextInput("买牛奶");
      ctrl.setDraftDueLabel("15分钟后");

      const res = ctrl.handleKeyDown({
        code: "Enter",
        key: "Enter",
        ctrlKey: true,
      });
      expect(res.preventDefault).toBe(true);
      expect(res.handledAction).toBe("submit");
      expect(onSubmit).toHaveBeenCalledWith({
        draftText: "买牛奶",
        draftDueLabel: "15分钟后",
      });
      expect(cues).toEqual(["submit"]);
    });
  });

  describe("handleVirtualKey (cross-window virtual keycaps & composition cleanup)", () => {
    it("cleans up lingering composition before applying virtual key and emits island sound hook", () => {
      const cues: IslandSoundCue[] = [];
      const onSubmit = vi.fn();
      const ctrl = new ImeSessionController({
        onSoundHook: (cue) => cues.push(cue),
        onSubmit,
      });

      ctrl.handleTextInput("测");
      ctrl.handleCompositionStart();
      ctrl.handleCompositionUpdate("shi");

      const res1 = ctrl.handleVirtualKey({ action: "char", value: "a" });
      expect(res1.interruptedComposition).toBe(true);
      expect(ctrl.isComposing).toBe(false);
      expect(ctrl.composingText).toBe("");
      expect(res1.nextDraftText).toBe("测a");
      expect(res1.isPaperOpen).toBe(true);

      const res2 = ctrl.handleVirtualKey({ action: "char", value: " " });
      expect(res2.interruptedComposition).toBe(false);
      expect(res2.nextDraftText).toBe("测a ");

      const res3 = ctrl.handleVirtualKey({ action: "enter" });
      expect(res3.nextDraftText).toBe("测a \n");

      const res4 = ctrl.handleVirtualKey({ action: "backspace" });
      expect(res4.nextDraftText).toBe("测a ");

      const res5 = ctrl.handleVirtualKey({ action: "tab" });
      expect(ctrl.timePickerOpen).toBe(true);
      expect(res5.action).toBe("tab");

      const res6 = ctrl.handleVirtualKey({ action: "submit" });
      expect(res6.action).toBe("submit");
      expect(onSubmit).toHaveBeenCalledWith({
        draftText: "测a ",
        draftDueLabel: "",
      });

      expect(cues).toEqual(["key", "space", "enter", "backspace", "tab", "submit"]);
    });

    it("aborts native IME via blur(), suppresses stale compositionend/input, then focuses on virtual key during composition", () => {
      const ctrl = new ImeSessionController();
      ctrl.handleTextInput("买");
      ctrl.handleCompositionStart();
      ctrl.handleCompositionUpdate("niunai");

      let suppressCompositionEnd = false;
      const events: string[] = [];

      const onNativeCompositionEnd = (data: string) => {
        if (suppressCompositionEnd) {
          events.push("suppressed:compositionend");
          return;
        }
        ctrl.handleCompositionEnd(data, fakeImeInput.value);
      };

      const onNativeInput = () => {
        if (suppressCompositionEnd) {
          events.push("suppressed:input");
          return;
        }
        ctrl.handleTextInput(fakeImeInput.value);
      };

      const fakeImeInput: ImeInputHostLike = {
        value: "买niunai",
        blur: vi.fn(() => {
          events.push("blur");
          // Simulate browser firing stale compositionend & input synchronously on blur()
          onNativeCompositionEnd("niunai");
          onNativeInput();
        }),
        focus: vi.fn((opts) => {
          events.push(`focus:${String(opts?.preventScroll)}`);
        }),
        setSelectionRange: vi.fn((start, end) => {
          events.push(`sel:${start}:${end}`);
        }),
      };

      const onAfterApply = vi.fn(() => {
        events.push(`render:${fakeImeInput.value}`);
      });

      const res = dispatchVirtualKeyWithImeHost(
        {
          controller: ctrl,
          imeInput: fakeImeInput,
          setSuppressCompositionEnd: (suppressed) => {
            suppressCompositionEnd = suppressed;
          },
          onAfterApply,
        },
        { action: "char", value: "x" }
      );

      expect(res.interruptedComposition).toBe(true);
      expect(suppressCompositionEnd).toBe(false);
      expect(ctrl.isComposing).toBe(false);
      expect(ctrl.composingText).toBe("");
      expect(ctrl.draftText).toBe("买x");
      expect(fakeImeInput.value).toBe("买x");
      expect(fakeImeInput.blur).toHaveBeenCalledTimes(1);
      expect(fakeImeInput.focus).toHaveBeenCalledWith({ preventScroll: true });
      expect(events).toEqual([
        "blur",
        "suppressed:compositionend",
        "suppressed:input",
        "render:买x",
        "focus:true",
        "sel:2:2",
      ]);
    });

    it("does not blur() and unconditionally focuses #imeInput on non-composing virtual keys (char/backspace/enter/tab)", () => {
      const ctrl = new ImeSessionController();
      ctrl.handleTextInput("ab");

      let suppressCompositionEnd = false;
      const fakeImeInput: ImeInputHostLike = {
        value: "ab",
        blur: vi.fn(),
        focus: vi.fn(),
        setSelectionRange: vi.fn(),
      };
      const onAfterApply = vi.fn();

      const ctx = {
        controller: ctrl,
        imeInput: fakeImeInput,
        setSuppressCompositionEnd: (suppressed: boolean) => {
          suppressCompositionEnd = suppressed;
        },
        onAfterApply,
      };

      dispatchVirtualKeyWithImeHost(ctx, { action: "char", value: "c" });
      dispatchVirtualKeyWithImeHost(ctx, { action: "backspace" });
      dispatchVirtualKeyWithImeHost(ctx, { action: "enter" });
      dispatchVirtualKeyWithImeHost(ctx, { action: "tab" });

      expect(suppressCompositionEnd).toBe(false);
      expect(fakeImeInput.blur).not.toHaveBeenCalled();
      expect(fakeImeInput.focus).toHaveBeenCalledTimes(4);
      expect(fakeImeInput.focus).toHaveBeenNthCalledWith(1, { preventScroll: true });
      expect(fakeImeInput.focus).toHaveBeenNthCalledWith(4, { preventScroll: true });
      expect(fakeImeInput.value).toBe("ab\n");
      expect(ctrl.timePickerOpen).toBe(true);
    });

    it("does not call focus() when virtual key action is submit", () => {
      const onSubmit = vi.fn();
      const ctrl = new ImeSessionController({ onSubmit });
      ctrl.handleTextInput("交作业");

      const fakeImeInput: ImeInputHostLike = {
        value: "交作业",
        blur: vi.fn(),
        focus: vi.fn(),
        setSelectionRange: vi.fn(),
      };

      dispatchVirtualKeyWithImeHost(
        {
          controller: ctrl,
          imeInput: fakeImeInput,
          setSuppressCompositionEnd: vi.fn(),
          onAfterApply: vi.fn(),
        },
        { action: "submit" }
      );

      expect(onSubmit).toHaveBeenCalledWith({
        draftText: "交作业",
        draftDueLabel: "",
      });
      expect(fakeImeInput.blur).not.toHaveBeenCalled();
      expect(fakeImeInput.focus).not.toHaveBeenCalled();
    });
  });

  describe("typewriter keycap visual helpers", () => {
    it("applies .is-pressed for 90ms and resets timer on rapid repeat", () => {
      vi.useFakeTimers();
      try {
        const classes = new Set<string>();
        const keycap: KeycapElementLike = {
          classList: {
            add: (token) => classes.add(token),
            remove: (token) => classes.delete(token),
          },
        };
        const root: KeycapLookupRoot = {
          querySelector: (selector) =>
            selector === '[data-code="KeyQ"]' ? keycap : null,
        };
        const timers = new Map<string, ReturnType<typeof setTimeout>>();

        expect(pressKeycapVisual(root, "KeyQ", timers)).toBe(true);
        expect(classes.has("is-pressed")).toBe(true);

        vi.advanceTimersByTime(60);
        expect(classes.has("is-pressed")).toBe(true);

        // Rapid re-press resets 90ms timer
        expect(pressKeycapVisual(root, "KeyQ", timers)).toBe(true);
        vi.advanceTimersByTime(60);
        expect(classes.has("is-pressed")).toBe(true);

        vi.advanceTimersByTime(KEYCAP_RELEASE_MS - 60);
        expect(classes.has("is-pressed")).toBe(false);
        expect(timers.size).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });

    it("maps keycap dataset safely to virtual-key-press IPC payload", () => {
      expect(buildVirtualKeyPayload({ action: "char", value: "q" })).toEqual({
        action: "char",
        value: "q",
      });
      expect(buildVirtualKeyPayload({ action: "backspace" })).toEqual({
        action: "backspace",
      });
      expect(buildVirtualKeyPayload({ action: "submit" })).toEqual({
        action: "submit",
      });
      expect(buildVirtualKeyPayload({ action: "char", value: "" })).toBeNull();
      expect(buildVirtualKeyPayload({ action: "invalid" })).toBeNull();
    });
  });

  describe("static red-line compliance (island & typewriter HTML/TS)", () => {
    const islandHtml = readWorkspaceFile("src/renderer/island/index.html");
    const islandCss = readWorkspaceFile("src/renderer/island/island.css");
    const islandStyles = `${islandHtml}\n${islandCss}`;
    const islandTs = readWorkspaceFile("src/renderer/island/index.ts");
    const typewriterHtml = readWorkspaceFile("src/renderer/typewriter/index.html");
    const typewriterCss = readWorkspaceFile("src/renderer/typewriter/typewriter.css");
    const typewriterStyles = `${typewriterHtml}\n${typewriterCss}`;
    const typewriterTs = readWorkspaceFile("src/renderer/typewriter/index.ts");

    it("keeps #imeInput directly under <body>, outside #feederViewport, with valid fixed anchor CSS", () => {
      expect(islandHtml).toContain('id="imeInput"');
      const imeIndex = islandHtml.indexOf('id="imeInput"');
      const feederIndex = islandHtml.indexOf('id="feederViewport"');
      expect(imeIndex).toBeGreaterThan(-1);
      expect(feederIndex).toBeGreaterThan(imeIndex);

      const imeCssMatch = islandStyles.match(/#imeInput\s*\{[\s\S]*?\}/);
      expect(imeCssMatch).not.toBeNull();
      const imeCss = imeCssMatch?.[0] ?? "";
      expect(imeCss).toContain("position: fixed");
      expect(imeCss).toContain("width: 220px");
      expect(imeCss).toContain("height: 24px");
      expect(imeCss).toContain("opacity: 0.01");
      expect(imeCss).toContain("pointer-events: none");
      expect(imeCss).toContain("z-index: 20");
      expect(imeCss).toContain("top: 44px");
      expect(imeCss).toContain("left: 50%");
      expect(imeCss).toContain("transform: translateX(-50%)");

      expect(imeCss).not.toMatch(/display\s*:\s*none/i);
      expect(imeCss).not.toMatch(/visibility\s*:\s*hidden/i);
      expect(imeCss).not.toMatch(/left\s*:\s*-9999px/i);
    });

    it("enforces three-zero closed state on #feederViewport and Escape-First Markdown innerHTML guard in island", () => {
      const feederCssMatch = islandStyles.match(
        /#feederViewport(?:\s*,\s*\.ticket-feeder-viewport)?\s*\{[\s\S]*?\}/
      );
      expect(feederCssMatch).not.toBeNull();
      const feederCss = feederCssMatch?.[0] ?? "";
      expect(feederCss).toContain("max-height: 0");
      expect(feederCss).toContain("padding: 0");
      expect(feederCss).toContain("opacity: 0");

      expect(islandTs).toContain("replaceChildren(");
      expect(islandTs).not.toMatch(/insertAdjacentHTML/);
      expect(islandTs).toContain("renderReceiptMarkdown(");
      expect(islandTs).toContain("escapeHtml(state.composingText)");
    });

    it("enforces strict CSP (no inline <script>) in both island and typewriter HTML", () => {
      const inlineScriptRegex = /<script(?![^>]*\bsrc=)[^>]*>/i;
      expect(islandHtml).not.toMatch(inlineScriptRegex);
      expect(typewriterHtml).not.toMatch(inlineScriptRegex);
      expect(islandHtml).toContain("script-src 'self'");
      expect(typewriterHtml).toContain("script-src 'self'");
    });

    it("forbids any audio playback code in typewriter window (single-source audio law)", () => {
      const audioPattern = /AudioContext|webkitAudioContext|new\s+Audio\b|<audio\b/i;
      expect(typewriterHtml).not.toMatch(audioPattern);
      expect(typewriterTs).not.toMatch(audioPattern);
    });

    it("disables pointer-events on closed-state shells so HitGuard ignores transition frames", () => {
      expect(islandStyles).toMatch(
        /#islandRoot:not\(\.is-open\)\s+#islandCapsule\s*\{[\s\S]*?pointer-events:\s*none/
      );
      expect(typewriterStyles).toMatch(
        /#typewriterRoot:not\(\.is-open\)\s+#typewriterBody\s*\{[\s\S]*?pointer-events:\s*none/
      );
    });

    it("enforces P1-T02 island & typewriter integration red lines", () => {
      expect(islandTs).not.toContain("SPIKE · DRAFT");
      expect(islandTs).toContain("store:get-snapshot");
      expect(islandTs).toContain("store:broadcast");
      expect(islandTs).toContain("draft:save");
      expect(islandTs).toContain("finalDraft");
      expect(islandTs).toContain("hitGuard?.refreshRects()");
      expect(islandTs).toContain("getDisplaySerial()");
      expect(islandTs).toContain("formatIslandClock");
      expect(islandTs).toContain(
        'sfx.key(resolvePhysicalKeyLabel(code ?? "") ?? code)'
      );

      expect(typewriterTs).toContain("store:get-snapshot");
      expect(typewriterTs).toContain("store:broadcast");
      expect(typewriterTs).toContain("dataset.theme");
      expect(typewriterTs).toContain("dataset.paper");
      expect(typewriterTs).not.toContain("window.focus(");
    });
  });
});

function createMockSnapshot(
  overrides?: Partial<{
    nextSerialPreview: string;
    draft: Partial<AppStateSnapshot["draft"]>;
  }>
): AppStateSnapshot {
  return {
    tickets: [],
    activeCount: 0,
    nextSerialPreview: overrides?.nextSerialPreview ?? "NO.004",
    settings: {
      theme: "braun",
      volume: 0.65,
      muted: false,
      soundPack: "typewriter",
      mailboxHotkey: "Alt",
      openAtLogin: false,
      receiptFormat: {
        showCreatedAt: true,
        showStatus: true,
        showSerial: true,
        showBrand: false,
        brandText: "✦ IDEA & TODO LAB ✦",
        showBarcode: false,
        paperTheme: "pure",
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
      previewSerial: overrides?.nextSerialPreview ?? "NO.004",
      updatedAt: 1_700_000_000_000,
      ...overrides?.draft,
    },
    ui: {
      sessionOpen: false,
      mailboxVisible: false,
      mailboxPinned: false,
      stagingQueue: [],
      activeRollTab: "pending",
    },
  };
}

describe("P1-T02 island feeder, due presets, debounce & snapshot hydration", () => {
  describe("zero residual paper edge (isPaperOpen state machine)", () => {
    it("stays closed when draft, composing, due, and timePicker are all empty/false, and opens on first signal", () => {
      const ctrl = new ImeSessionController();
      expect(ctrl.isPaperOpen).toBe(false);

      // Composing opens paper immediately
      ctrl.handleCompositionStart();
      ctrl.handleCompositionUpdate("ni");
      expect(ctrl.isPaperOpen).toBe(true);
      ctrl.handleCompositionEnd("", "");
      expect(ctrl.isPaperOpen).toBe(false);

      // First character opens paper
      ctrl.handleTextInput("A");
      expect(ctrl.isPaperOpen).toBe(true);
      ctrl.handleTextInput("");
      expect(ctrl.isPaperOpen).toBe(false);

      // Tab opens paper, second Tab closes paper when draft is empty
      ctrl.handleKeyDown({ code: "Tab", key: "Tab" });
      expect(ctrl.isPaperOpen).toBe(true);
      ctrl.handleKeyDown({ code: "Tab", key: "Tab" });
      expect(ctrl.isPaperOpen).toBe(false);

      // Due reminder keeps paper open until cleared
      ctrl.applyDuePreset("15m", 1_700_000_000_000);
      expect(ctrl.isPaperOpen).toBe(true);
      ctrl.applyDuePreset("clear", 1_700_000_000_000);
      expect(ctrl.isPaperOpen).toBe(false);
    });
  });

  describe("due preset calculation & timePicker keyboard routing", () => {
    it("resolves 15m, 30m, 1h, tonight 20:00 / tomorrow 09:30 rollover, and clear accurately", () => {
      expect(DUE_PRESET_OPTIONS.map((o) => o.keyHint)).toEqual([
        "1",
        "2",
        "3",
        "4",
        "0",
      ]);

      const beforeEightPm = new Date(2026, 4, 10, 14, 30, 0, 0).getTime();
      expect(resolveDuePreset("15m", beforeEightPm)).toEqual({
        dueOffsetMs: 15 * 60_000,
        dueAt: beforeEightPm + 15 * 60_000,
        dueLabel: "15分钟后",
      });
      expect(resolveDuePreset("30m", beforeEightPm)).toEqual({
        dueOffsetMs: 30 * 60_000,
        dueAt: beforeEightPm + 30 * 60_000,
        dueLabel: "30分钟后",
      });
      expect(resolveDuePreset("1h", beforeEightPm)).toEqual({
        dueOffsetMs: 60 * 60_000,
        dueAt: beforeEightPm + 60 * 60_000,
        dueLabel: "1小时后",
      });

      const tonight = resolveDuePreset("tonight", beforeEightPm);
      const expectedTonight = new Date(2026, 4, 10, 20, 0, 0, 0).getTime();
      expect(tonight).toEqual({
        dueOffsetMs: expectedTonight - beforeEightPm,
        dueAt: expectedTonight,
        dueLabel: "今晚 20:00",
      });

      // Exactly 20:00 and after 20:00 both roll over to tomorrow 09:30
      const atEightPm = new Date(2026, 4, 10, 20, 0, 0, 0).getTime();
      const expectedTomorrow = new Date(2026, 4, 11, 9, 30, 0, 0).getTime();
      expect(resolveDuePreset("tonight", atEightPm)).toEqual({
        dueOffsetMs: expectedTomorrow - atEightPm,
        dueAt: expectedTomorrow,
        dueLabel: "明天 09:30",
      });

      const lateNight = new Date(2026, 4, 10, 22, 15, 0, 0).getTime();
      expect(resolveDuePreset("tonight", lateNight)).toEqual({
        dueOffsetMs: expectedTomorrow - lateNight,
        dueAt: expectedTomorrow,
        dueLabel: "明天 09:30",
      });

      expect(resolveDuePreset("clear", beforeEightPm)).toEqual({
        dueOffsetMs: null,
        dueAt: null,
        dueLabel: "",
      });
    });

    it("supports Digit1-4, Digit0, Arrow navigation + Enter, and Tab/Esc close while timePickerOpen", () => {
      const fixedNow = new Date(2026, 4, 10, 15, 0, 0, 0).getTime();
      const onRequestClose = vi.fn();
      const ctrl = new ImeSessionController({
        now: () => fixedNow,
        onRequestClose,
      });

      // Open picker with Tab
      ctrl.handleKeyDown({ code: "Tab", key: "Tab" });
      expect(ctrl.timePickerOpen).toBe(true);
      expect(ctrl.timePickerIndex).toBe(0);

      // Digit2 selects 30m and closes picker
      const res2 = ctrl.handleKeyDown({ code: "Digit2", key: "2" });
      expect(res2.preventDefault).toBe(true);
      expect(res2.handledAction).toBe("select-due-preset");
      expect(ctrl.timePickerOpen).toBe(false);
      expect(ctrl.draftDueLabel).toBe("30分钟后");
      expect(ctrl.draftDueOffsetMs).toBe(30 * 60_000);
      expect(ctrl.draftDueAt).toBe(fixedNow + 30 * 60_000);

      // Reopen picker -> highlights matched index (1), ArrowRight -> 2 (1h), Enter confirms
      ctrl.handleKeyDown({ code: "Tab", key: "Tab" });
      expect(ctrl.timePickerIndex).toBe(1);

      const navRight = ctrl.handleKeyDown({ code: "ArrowRight", key: "ArrowRight" });
      expect(navRight.preventDefault).toBe(true);
      expect(navRight.handledAction).toBe("navigate-time-picker");
      expect(ctrl.timePickerIndex).toBe(2);

      const confirmEnter = ctrl.handleKeyDown({ code: "Enter", key: "Enter" });
      expect(confirmEnter.preventDefault).toBe(true);
      expect(confirmEnter.handledAction).toBe("select-due-preset");
      expect(ctrl.timePickerOpen).toBe(false);
      expect(ctrl.draftDueLabel).toBe("1小时后");

      // Reopen picker -> ArrowLeft wraps and Numpad0 clears reminder
      ctrl.handleKeyDown({ code: "Tab", key: "Tab" });
      ctrl.handleKeyDown({ code: "ArrowLeft", key: "ArrowLeft" });
      expect(ctrl.timePickerIndex).toBe(1);
      const clearRes = ctrl.handleKeyDown({ code: "Numpad0", key: "0" });
      expect(clearRes.preventDefault).toBe(true);
      expect(ctrl.timePickerOpen).toBe(false);
      expect(ctrl.draftDueLabel).toBe("");
      expect(ctrl.draftDueOffsetMs).toBeNull();
      expect(ctrl.draftDueAt).toBeNull();

      // Reopen picker -> Escape closes ONLY picker, not session
      ctrl.handleKeyDown({ code: "Tab", key: "Tab" });
      const escRes = ctrl.handleKeyDown({ code: "Escape", key: "Escape" });
      expect(escRes.preventDefault).toBe(true);
      expect(escRes.handledAction).toBe("close-time-picker");
      expect(ctrl.timePickerOpen).toBe(false);
      expect(onRequestClose).not.toHaveBeenCalled();

      // Modifier + Digit should NOT trigger due preset selection while timePickerOpen
      ctrl.handleKeyDown({ code: "Tab", key: "Tab" });
      const shiftDigit1 = ctrl.handleKeyDown({
        code: "Digit1",
        key: "!",
        shiftKey: true,
      });
      expect(shiftDigit1.preventDefault).toBe(false);
      expect(ctrl.timePickerOpen).toBe(true);
      expect(ctrl.draftDueLabel).toBe("");

      // "明天 09:30" rolled-over due label highlights index 3 ("tonight") when reopening picker
      const lateCtrl = new ImeSessionController({
        now: () => new Date(2026, 4, 10, 21, 0, 0, 0).getTime(),
      });
      lateCtrl.handleKeyDown({ code: "Tab", key: "Tab" });
      lateCtrl.handleKeyDown({ code: "Digit4", key: "4" });
      expect(lateCtrl.draftDueLabel).toBe("明天 09:30");
      lateCtrl.handleKeyDown({ code: "Tab", key: "Tab" });
      expect(lateCtrl.timePickerIndex).toBe(3);
    });

    it("never misfires Space, Enter, Digit1-9, Tab, Alt+T, or Escape during IME composition even when timePickerOpen", () => {
      const ctrl = new ImeSessionController();
      ctrl.handleKeyDown({ code: "Tab", key: "Tab" });
      expect(ctrl.timePickerOpen).toBe(true);

      ctrl.handleCompositionStart();
      ctrl.handleCompositionUpdate("ceshi");

      const keysToCheck = [
        { code: "Space", key: "Process", keyCode: 229, isComposing: true },
        { code: "Enter", key: "Process", keyCode: 229, isComposing: true },
        { code: "Digit1", key: "Process", keyCode: 229, isComposing: true },
        { code: "Digit4", key: "Process", keyCode: 229, isComposing: true },
        { code: "Digit9", key: "Process", keyCode: 229, isComposing: true },
        { code: "Tab", key: "Process", keyCode: 229, isComposing: true },
        { code: "KeyT", key: "Process", keyCode: 229, altKey: true, isComposing: true },
        { code: "Escape", key: "Process", keyCode: 229, isComposing: true },
      ];

      for (const ev of keysToCheck) {
        const res = ctrl.handleKeyDown(ev);
        expect(res.preventDefault).toBe(false);
        expect(res.isComposing).toBe(true);
      }

      // Time picker stays open and no due preset was accidentally applied
      expect(ctrl.timePickerOpen).toBe(true);
      expect(ctrl.draftDueLabel).toBe("");
      expect(ctrl.draftDueAt).toBeNull();
    });

    it("supports Alt+T and virtual tab keycap with dynamic [4] preset label and zero-residual collapse", () => {
      const beforeEightPm = new Date(2026, 4, 10, 14, 0, 0, 0).getTime();
      const afterEightPm = new Date(2026, 4, 10, 20, 30, 0, 0).getTime();
      const tonightOption = DUE_PRESET_OPTIONS.find((opt) => opt.id === "tonight")!;
      const preset15m = DUE_PRESET_OPTIONS.find((opt) => opt.id === "15m")!;

      // Dynamic [4] label strictly matches resolveDuePreset("tonight", now).dueLabel
      expect(getDuePresetDisplayLabel(tonightOption, beforeEightPm)).toBe("今晚 20:00");
      expect(getDuePresetDisplayLabel(tonightOption, beforeEightPm)).toBe(
        resolveDuePreset("tonight", beforeEightPm).dueLabel
      );
      expect(getDuePresetDisplayLabel(tonightOption, afterEightPm)).toBe("明天 09:30");
      expect(getDuePresetDisplayLabel(tonightOption, afterEightPm)).toBe(
        resolveDuePreset("tonight", afterEightPm).dueLabel
      );
      expect(getDuePresetDisplayLabel(preset15m, afterEightPm)).toBe("15分钟后");

      const cues: IslandSoundCue[] = [];
      const ctrl = new ImeSessionController({
        now: () => afterEightPm,
        onSoundHook: (cue) => cues.push(cue),
      });

      // Alt+T opens time picker when idle; Escape closes it back to zero residual paper edge
      expect(ctrl.isPaperOpen).toBe(false);
      const openAltT = ctrl.handleKeyDown({
        code: "KeyT",
        key: "t",
        altKey: true,
      });
      expect(openAltT.preventDefault).toBe(true);
      expect(openAltT.handledAction).toBe("toggle-time-picker");
      expect(ctrl.timePickerOpen).toBe(true);
      expect(ctrl.isPaperOpen).toBe(true);

      const closeEsc = ctrl.handleKeyDown({ code: "Escape", key: "Escape" });
      expect(closeEsc.handledAction).toBe("close-time-picker");
      expect(ctrl.timePickerOpen).toBe(false);
      expect(ctrl.isPaperOpen).toBe(false);

      // Select [4] ("明天 09:30"), then reopen via virtual key "tab" -> auto-aligns index 3
      ctrl.handleKeyDown({ code: "KeyT", key: "t", altKey: true });
      ctrl.handleKeyDown({ code: "Digit4", key: "4" });
      expect(ctrl.draftDueLabel).toBe("明天 09:30");
      expect(ctrl.timePickerOpen).toBe(false);

      ctrl.handleVirtualKey({ action: "tab" });
      expect(ctrl.timePickerOpen).toBe(true);
      expect(ctrl.timePickerIndex).toBe(3);

      // Close via Alt+T
      const closeAltT = ctrl.handleKeyDown({
        code: "KeyT",
        key: "t",
        altKey: true,
      });
      expect(closeAltT.preventDefault).toBe(true);
      expect(closeAltT.handledAction).toBe("toggle-time-picker");
      expect(ctrl.timePickerOpen).toBe(false);

      // Alt+T during IME composition is blocked and does not open time picker
      ctrl.handleCompositionStart();
      ctrl.handleCompositionUpdate("tixing");
      const composingAltT = ctrl.handleKeyDown({
        code: "KeyT",
        key: "Process",
        keyCode: 229,
        altKey: true,
        isComposing: true,
      });
      expect(composingAltT.handledAction).toBe("composing-blocked");
      expect(composingAltT.preventDefault).toBe(false);
      expect(ctrl.timePickerOpen).toBe(false);
      expect(cues).toContain("tab");
    });

    it("enforces P2-T03 island inline timebar status text and token-only CSS red lines", () => {
      const islandTs = readWorkspaceFile("src/renderer/island/index.ts");
      const islandCss = readWorkspaceFile("src/renderer/island/island.css");

      expect(islandTs).toContain("正在设定提醒时间…");
      expect(islandTs).toContain("getDuePresetDisplayLabel");
      expect(islandTs).toContain("rcp-timebar-hint");

      const timebarCssStart = islandCss.indexOf(".rcp-timebar {");
      const timebarCssEnd = islandCss.indexOf(".rcp-body {");
      expect(timebarCssStart).toBeGreaterThan(-1);
      expect(timebarCssEnd).toBeGreaterThan(timebarCssStart);
      expect(islandCss.slice(timebarCssStart, timebarCssEnd)).toContain(".rcp-time-chip");
    });
  });

  describe("DraftSaveScheduler (120ms debounce & Esc/submit race cancellation)", () => {
    it("coalesces rapid edits into one flush after 120ms and cancels cleanly on Esc/submit", () => {
      vi.useFakeTimers();
      try {
        const flushed: DraftSavePayload[] = [];
        const scheduler = new DraftSaveScheduler((payload) => {
          flushed.push(payload);
        });

        expect(DRAFT_SAVE_DEBOUNCE_MS).toBe(120);

        scheduler.schedule({
          markdownText: "买",
          dueOffsetMs: null,
          dueAt: null,
          dueLabel: "",
        });
        vi.advanceTimersByTime(80);
        scheduler.schedule({
          markdownText: "买咖啡",
          dueOffsetMs: 900_000,
          dueAt: 1_700_000_900_000,
          dueLabel: "15分钟后",
        });

        vi.advanceTimersByTime(80);
        expect(flushed).toHaveLength(0);
        expect(scheduler.hasPending).toBe(true);

        vi.advanceTimersByTime(40);
        expect(flushed).toHaveLength(1);
        expect(flushed[0]).toEqual({
          markdownText: "买咖啡",
          dueOffsetMs: 900_000,
          dueAt: 1_700_000_900_000,
          dueLabel: "15分钟后",
        });
        expect(scheduler.hasPending).toBe(false);

        // Cancel before 120ms elapses (simulating Esc close or submit)
        scheduler.schedule({
          markdownText: "待取消草稿",
          dueOffsetMs: null,
          dueAt: null,
          dueLabel: "",
        });
        vi.advanceTimersByTime(60);
        scheduler.cancel();
        vi.advanceTimersByTime(200);
        expect(flushed).toHaveLength(1);
        expect(scheduler.hasPending).toBe(false);

        // flushNow() after cancel() is a safe no-op
        scheduler.flushNow();
        expect(flushed).toHaveLength(1);

        // flushNow() immediately flushes pending draft once and clears timer (e.g. double-Ctrl collapse)
        scheduler.schedule({
          markdownText: "双击Ctrl收起前未落盘草稿",
          dueOffsetMs: null,
          dueAt: null,
          dueLabel: "",
        });
        vi.advanceTimersByTime(30);
        expect(scheduler.hasPending).toBe(true);
        scheduler.flushNow();
        expect(scheduler.hasPending).toBe(false);
        expect(flushed).toHaveLength(2);
        expect(flushed[1]?.markdownText).toBe("双击Ctrl收起前未落盘草稿");

        // Advancing time after flushNow() must not double-flush
        vi.advanceTimersByTime(200);
        expect(flushed).toHaveLength(2);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("hydrateFromSnapshot & display serial preview", () => {
    it("restores draft text, due metadata, and prefers reuseSerial over nextSerialPreview", () => {
      const ctrl = new ImeSessionController();
      expect(ctrl.getDisplaySerial()).toBe("NO.001");

      const snapWithReuse = createMockSnapshot({
        nextSerialPreview: "NO.009",
        draft: {
          markdownText: "- [ ] 整理会议纪要",
          dueOffsetMs: 1_800_000,
          dueAt: 1_700_001_800_000,
          dueLabel: "30分钟后",
          reuseSerial: "NO.006",
        },
      });

      ctrl.hydrateFromSnapshot(snapWithReuse, { syncDraft: true });
      expect(ctrl.draftText).toBe("- [ ] 整理会议纪要");
      expect(ctrl.draftDueOffsetMs).toBe(1_800_000);
      expect(ctrl.draftDueAt).toBe(1_700_001_800_000);
      expect(ctrl.draftDueLabel).toBe("30分钟后");
      expect(ctrl.reuseSerial).toBe("NO.006");
      expect(ctrl.getDisplaySerial()).toBe("NO.006");
      expect(ctrl.isPaperOpen).toBe(true);
      expect(ctrl.getDraftPayload()).toEqual({
        markdownText: "- [ ] 整理会议纪要",
        kind: "todo",
        dueOffsetMs: 1_800_000,
        dueAt: 1_700_001_800_000,
        dueLabel: "30分钟后",
        recurrence: null,
      });

      // When syncDraft is false (e.g. broadcast during active typing), only nextSerialPreview updates
      ctrl.handleTextInput("正在输入的新内容");
      ctrl.hydrateFromSnapshot(
        createMockSnapshot({
          nextSerialPreview: "NO.010",
          draft: { markdownText: "旧草稿", reuseSerial: null },
        }),
        { syncDraft: false }
      );
      expect(ctrl.draftText).toBe("正在输入的新内容");
      expect(ctrl.nextSerialPreview).toBe("NO.010");

      // After resetDraft, display serial falls back to nextSerialPreview (never "SPIKE · DRAFT")
      ctrl.resetDraft();
      expect(ctrl.reuseSerial).toBeNull();
      expect(ctrl.getDisplaySerial()).toBe("NO.010");
    });
  });

  describe("formatIslandClock", () => {
    it("formats local hours and minutes as zero-padded HH:mm", () => {
      expect(formatIslandClock(new Date(2026, 4, 10, 9, 5, 0))).toBe("09:05");
      expect(formatIslandClock(new Date(2026, 4, 10, 20, 30, 0))).toBe("20:30");
      expect(formatIslandClock(new Date(2026, 4, 10, 0, 0, 0))).toBe("00:00");
    });
  });

  describe("P4-T02 island E-02 & E-04 hardening", () => {
    it("clamps computeImeAnchorStyle within viewportBounds when long receipt caret overflows bottom/right, preserving single-arg compatibility", () => {
      // Single-arg backward compatibility
      expect(
        computeImeAnchorStyle({ left: 120, bottom: 880, width: 6, height: 15 })
      ).toEqual({
        top: "882px",
        left: "120px",
        transform: "none",
      });

      // Clamped to viewport bottom (bottom: 600, default imeHeight: 24 -> maxTop = 576)
      expect(
        computeImeAnchorStyle(
          { left: 120, bottom: 880, width: 6, height: 15 },
          { top: 52, bottom: 600, left: 0, right: 1280 }
        )
      ).toEqual({
        top: "576px",
        left: "120px",
        transform: "none",
      });

      // Clamped to viewport top & right (right: 360, default imeWidth: 220 -> maxLeft = 140)
      expect(
        computeImeAnchorStyle(
          { left: 310, bottom: 20, width: 6, height: 15 },
          { top: 52, bottom: 600, left: 0, right: 360 }
        )
      ).toEqual({
        top: "52px",
        left: "140px",
        transform: "none",
      });

      // Custom imeHeight / imeWidth respected
      expect(
        computeImeAnchorStyle(
          { left: 300, bottom: 700, width: 6, height: 15 },
          { top: 40, bottom: 500, left: 10, right: 400, imeHeight: 30, imeWidth: 150 }
        )
      ).toEqual({
        top: "470px",
        left: "250px",
        transform: "none",
      });
    });

    it("scrollFeederToBottom smoothly scrolls when overflowing, falls back to scrollTop, and returns false when not overflowing", () => {
      const scrollTo = vi.fn();
      const overflowing = {
        scrollHeight: 920,
        clientHeight: 520,
        scrollTop: 0,
        scrollTo,
      };
      expect(scrollFeederToBottom(overflowing)).toBe(true);
      expect(scrollTo).toHaveBeenCalledTimes(1);
      expect(scrollTo).toHaveBeenCalledWith({ top: 920, behavior: "smooth" });

      const fallbackFeeder = {
        scrollHeight: 800,
        clientHeight: 400,
        scrollTop: 0,
      };
      expect(scrollFeederToBottom(fallbackFeeder)).toBe(true);
      expect(fallbackFeeder.scrollTop).toBe(800);

      const nonOverflowing = {
        scrollHeight: 300,
        clientHeight: 520,
        scrollTop: 0,
        scrollTo: vi.fn(),
      };
      expect(scrollFeederToBottom(nonOverflowing)).toBe(false);
      expect(nonOverflowing.scrollTo).not.toHaveBeenCalled();
    });

    it("MF-01: forwards distinct physical key codes through onSoundHook(cue, code) for both direct typing and Process/229 IME composition", () => {
      const hooks: Array<{ cue: string; code: string | undefined; label: string | undefined }> =
        [];
      const ctrl = new ImeSessionController({
        onSoundHook: (cue, code) => {
          hooks.push({
            cue,
            code,
            label: resolvePhysicalKeyLabel(code ?? "") ?? code,
          });
        },
      });
      ctrl.setSessionOpen(true);

      // 常规英文按键 KeyA / KeyS
      ctrl.handleKeyDown({ code: "KeyA", key: "a", isComposing: false, keyCode: 65 });
      ctrl.handleKeyDown({ code: "KeyS", key: "s", isComposing: false, keyCode: 83 });

      // 中文 IME Process/229 组字态 KeyD / KeyF
      ctrl.handleCompositionStart();
      ctrl.handleKeyDown({ code: "KeyD", key: "Process", isComposing: true, keyCode: 229 });
      ctrl.handleKeyDown({ code: "KeyF", key: "Process", isComposing: true, keyCode: 229 });

      expect(hooks).toEqual([
        { cue: "key", code: "KeyA", label: "A" },
        { cue: "key", code: "KeyS", label: "S" },
        { cue: "key", code: "KeyD", label: "D" },
        { cue: "key", code: "KeyF", label: "F" },
      ]);
    });

    it("BUG-P5-008: self-heals stale isComposing when compositionend is lost and non-composing Backspace or forceEndComposition arrives", () => {
      const cues: IslandSoundCue[] = [];
      const ctrl = new ImeSessionController({
        onSoundHook: (cue) => cues.push(cue),
      });
      ctrl.setSessionOpen(true);
      ctrl.handleTextInput("买牛奶");

      // 模拟 compositionstart 后 compositionend 异常丢失
      ctrl.handleCompositionStart();
      ctrl.handleCompositionUpdate("niunai");
      expect(ctrl.isComposing).toBe(true);
      expect(ctrl.composingText).toBe("niunai");

      // 纯修饰键（如 Shift 切换中英文）不应提前破坏组字态
      const shiftRes = ctrl.handleKeyDown({
        code: "ShiftLeft",
        key: "Shift",
        keyCode: 16,
        isComposing: false,
      });
      expect(shiftRes.isComposing).toBe(true);
      expect(ctrl.isComposing).toBe(true);

      // 收到明确非组字的 Backspace：立即自愈复位 isComposing/composingText，不再卡死删字
      const bkspRes = ctrl.handleKeyDown({
        code: "Backspace",
        key: "Backspace",
        keyCode: 8,
        isComposing: false,
      });
      expect(bkspRes.isComposing).toBe(false);
      expect(bkspRes.handledAction).toBe("typing");
      expect(ctrl.isComposing).toBe(false);
      expect(ctrl.composingText).toBe("");
      expect(cues).toContain("backspace");

      // 自愈后 handleTextInput 正常接收删字后的值
      ctrl.handleTextInput("买牛");
      expect(ctrl.draftText).toBe("买牛");

      // 再次模拟卡死并通过 forceEndComposition 强制收口并同步文本
      ctrl.handleCompositionStart();
      ctrl.handleCompositionUpdate("abc");
      expect(ctrl.isComposing).toBe(true);
      ctrl.forceEndComposition("买");
      expect(ctrl.isComposing).toBe(false);
      expect(ctrl.composingText).toBe("");
      expect(ctrl.draftText).toBe("买");
    });
  });

  describe("computeMarkdownEnterContinuation (Markdown 列表智能续行)", () => {
    it("自动延续待办任务列表，且已完成项回车延续为未勾选", () => {
      const text1 = "- [ ] 买牛奶";
      expect(computeMarkdownEnterContinuation(text1, text1.length)).toEqual({
        nextText: "- [ ] 买牛奶\n- [ ] ",
        nextCaret: "- [ ] 买牛奶\n- [ ] ".length,
      });

      const text2 = "  - [x] 已完成子项";
      expect(computeMarkdownEnterContinuation(text2, text2.length)).toEqual({
        nextText: "  - [x] 已完成子项\n  - [ ] ",
        nextCaret: "  - [x] 已完成子项\n  - [ ] ".length,
      });
    });

    it("自动延续无序列表与有序列表（序号自动 +1）并保留缩进", () => {
      const u = "  * 灵感一";
      expect(computeMarkdownEnterContinuation(u, u.length)).toEqual({
        nextText: "  * 灵感一\n  * ",
        nextCaret: "  * 灵感一\n  * ".length,
      });

      const o1 = "1. 第一步";
      expect(computeMarkdownEnterContinuation(o1, o1.length)).toEqual({
        nextText: "1. 第一步\n2. ",
        nextCaret: "1. 第一步\n2. ".length,
      });

      const o2 = "  9) 第九项";
      expect(computeMarkdownEnterContinuation(o2, o2.length)).toEqual({
        nextText: "  9) 第九项\n  10) ",
        nextCaret: "  9) 第九项\n  10) ".length,
      });
    });

    it("空列表项再次按回车时自动清除前缀退出列表", () => {
      const text = "- [ ] 第一项\n- [ ] ";
      expect(computeMarkdownEnterContinuation(text, text.length)).toEqual({
        nextText: "- [ ] 第一项\n",
        nextCaret: "- [ ] 第一项\n".length,
      });

      const orderedEmpty = "1. 第一项\n2. ";
      expect(computeMarkdownEnterContinuation(orderedEmpty, orderedEmpty.length)).toEqual({
        nextText: "1. 第一项\n",
        nextCaret: "1. 第一项\n".length,
      });
    });

    it("支持在行中按回车拆分列表项，并精准定位光标", () => {
      const text = "- 买牛奶和面包";
      const caret = "- 买牛奶".length;
      expect(computeMarkdownEnterContinuation(text, caret)).toEqual({
        nextText: "- 买牛奶\n- 和面包",
        nextCaret: "- 买牛奶\n- ".length,
      });
    });

    it("代码块内与普通文本不触发续行", () => {
      const code = "```md\n- 代码里的列表";
      expect(computeMarkdownEnterContinuation(code, code.length)).toBeNull();
      expect(computeMarkdownEnterContinuation("普通文本", 4)).toBeNull();
    });
  });
});

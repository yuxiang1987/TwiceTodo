// src/renderer/typewriter/index.ts
import type { AppStateSnapshot } from "../../shared/domain";
import type { IpcSendMap, ReceiptBridge } from "../../shared/ipc-types";
import { createHitGuard } from "../common/hit-guard";

export const KEYCAP_RELEASE_MS = 90;

export type VirtualKeyPressPayload = IpcSendMap["session:virtual-key-press"];

export interface KeycapClassListLike {
  add(token: string): void;
  remove(token: string): void;
}

export interface KeycapElementLike {
  readonly classList: KeycapClassListLike;
}

export interface KeycapLookupRoot {
  querySelector(selector: string): KeycapElementLike | null;
}

export interface KeycapDatasetLike {
  readonly action?: string | undefined;
  readonly value?: string | undefined;
}

const VALID_VIRTUAL_ACTIONS = new Set<VirtualKeyPressPayload["action"]>([
  "char",
  "backspace",
  "enter",
  "tab",
  "submit",
]);

function normalizeVisualCode(code: string): string {
  if (code === "NumpadEnter") {
    return "Enter";
  }
  return code;
}

/**
 * 将键帽 DOM 的 data-action / data-value 安全映射为 IPC 载荷
 */
export function buildVirtualKeyPayload(
  dataset: KeycapDatasetLike
): VirtualKeyPressPayload | null {
  const action = dataset.action;
  if (
    typeof action !== "string" ||
    !VALID_VIRTUAL_ACTIONS.has(action as VirtualKeyPressPayload["action"])
  ) {
    return null;
  }

  const typedAction = action as VirtualKeyPressPayload["action"];
  if (typedAction === "char") {
    const value = dataset.value;
    if (typeof value !== "string" || value.length === 0) {
      return null;
    }
    return { action: "char", value };
  }

  return { action: typedAction };
}

/**
 * 按 data-code 触发单枚键帽 90ms 按压回弹动画；连击时自动重置定时器
 */
export function pressKeycapVisual(
  root: KeycapLookupRoot,
  rawCode: string,
  timers: Map<string, ReturnType<typeof setTimeout>>,
  releaseMs = KEYCAP_RELEASE_MS
): boolean {
  const code = normalizeVisualCode(rawCode);
  if (!code || /["\\\]]/.test(code)) {
    return false;
  }

  const keycap = root.querySelector(`[data-code="${code}"]`);
  if (!keycap) {
    return false;
  }

  const existing = timers.get(code);
  if (existing !== undefined) {
    clearTimeout(existing);
  }

  keycap.classList.add("is-pressed");

  const timer = setTimeout(() => {
    keycap.classList.remove("is-pressed");
    timers.delete(code);
  }, releaseMs);
  timers.set(code, timer);
  return true;
}

export function clearAllKeycapTimers(
  root: KeycapLookupRoot,
  timers: Map<string, ReturnType<typeof setTimeout>>
): void {
  for (const [code, timer] of timers.entries()) {
    clearTimeout(timer);
    const keycap = root.querySelector(`[data-code="${code}"]`);
    keycap?.classList.remove("is-pressed");
  }
  timers.clear();
}

function applyThemeFromSnapshot(snapshot: AppStateSnapshot): void {
  document.documentElement.dataset.theme = snapshot.settings.theme;
  document.documentElement.dataset.paper =
    snapshot.settings.receiptFormat.paperTheme;
}

export function mountTypewriterWindow(): void {
  const bridge: ReceiptBridge | undefined =
    typeof window !== "undefined" ? window.receiptBridge : undefined;

  const typewriterRoot = document.getElementById("typewriterRoot");
  const typewriterBody = document.getElementById("typewriterBody");
  const twLastCode = document.getElementById("twLastCode");

  if (
    !(typewriterRoot instanceof HTMLElement) ||
    !(typewriterBody instanceof HTMLElement)
  ) {
    return;
  }

  document.documentElement.dataset.window = "typewriter";

  const hitGuard = bridge
    ? createHitGuard({
        win: "typewriter",
        bridge,
        getTargets: () => document.querySelectorAll("[data-hit-solid]"),
      })
    : null;
  hitGuard?.attach();

  const pressTimers = new Map<string, ReturnType<typeof setTimeout>>();

  const triggerVisual = (code: string): void => {
    pressKeycapVisual(typewriterBody, code, pressTimers, KEYCAP_RELEASE_MS);
    if (twLastCode instanceof HTMLElement) {
      twLastCode.textContent = code || "IDLE";
    }
  };

  // 虚拟键帽：mousedown 阻止选区，click 本地回弹并转发至 island 窗（严禁本地发声）
  const keycaps = typewriterBody.querySelectorAll<HTMLButtonElement>(".tw-key");
  for (const keycap of keycaps) {
    keycap.addEventListener("mousedown", (ev) => {
      ev.preventDefault();
    });

    keycap.addEventListener("click", () => {
      const code = keycap.dataset.code ?? "";
      if (code.length > 0) {
        triggerVisual(code);
      }
      const payload = buildVirtualKeyPayload({
        action: keycap.dataset.action,
        value: keycap.dataset.value,
      });
      if (payload !== null) {
        bridge?.send("session:virtual-key-press", payload);
      }
    });
  }

  // 订阅来自 island 的物理键盘视觉同步（仅播键帽按压动画，绝不播放音频）
  bridge?.on("session:key-visual", ({ code }) => {
    triggerVisual(code);
  });

  // 订阅主进程双舱显隐联动
  bridge?.on("session:visibility", ({ open }) => {
    if (open) {
      typewriterRoot.classList.add("is-open");
      hitGuard?.resetState(true);
      hitGuard?.refreshRects();
      return;
    }

    typewriterRoot.classList.remove("is-open");
    clearAllKeycapTimers(typewriterBody, pressTimers);
    hitGuard?.refreshRects();
    bridge.send("window:notify-collapsed", { win: "typewriter" });
  });

  // 同步全局统一工业色板与纸张主题
  if (bridge) {
    void bridge
      .invoke("store:get-snapshot", undefined)
      .then((snapshot) => {
        applyThemeFromSnapshot(snapshot);
      })
      .catch(() => {
        // 静默兜底
      });
    bridge.on("store:broadcast", (snapshot) => {
      applyThemeFromSnapshot(snapshot);
    });
  }
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mountTypewriterWindow, {
      once: true,
    });
  } else {
    mountTypewriterWindow();
  }
}

// src/renderer/settings/index.ts
import {
  MAILBOX_HOTKEY_MODS,
  MAX_BRAND_TEXT_LENGTH,
  PAPER_THEME_IDS,
  SOUND_PACK_IDS,
  THEME_IDS,
  type AppSettings,
  type AppStateSnapshot,
  type MailboxHotkeyMod,
  type PaperThemeId,
  type SoundPackId,
  type ThemeId,
} from "../../shared/domain";
import type {
  HotkeyStatusSnapshot,
  IpcInvokeMap,
  ReceiptBridge,
  StoragePathInfo,
} from "../../shared/ipc-types";
import { escapeHtml, renderReceiptMarkdown } from "../common/markdown";
import { sfx, type SoundEngine } from "../common/sound";

export const PREVIEW_SAMPLE_MD =
  "## Markdown 预览\n- [x] 支持 **加粗** 与 `代码`\n- [ ] 平时零遮挡桌面";

const PREVIEW_SERIAL = "NO.008";
const PREVIEW_CREATED_TIME = "09:41";
const DEFAULT_BRAND_DEBOUNCE_MS = 80;
const DEMO_DUE_DELAY_MS = 2000;
const TORN_EDGE_WIDTH = 264;

const PAPER_FILL_COLORS: Readonly<Record<PaperThemeId, string>> = Object.freeze({
  warm: "#f4ebd9",
  pure: "#ffffff",
  mint: "#ebf3ed",
});

const THEME_SET = new Set<string>(THEME_IDS);
const SOUND_PACK_SET = new Set<string>(SOUND_PACK_IDS);
const PAPER_THEME_SET = new Set<string>(PAPER_THEME_IDS);
const MAILBOX_HOTKEY_SET = new Set<string>(MAILBOX_HOTKEY_MODS);

export interface SettingsControllerOptions {
  readonly bridge?: ReceiptBridge;
  readonly sound?: SoundEngine;
  readonly doc?: Document;
  readonly win?: Window;
  readonly brandDebounceMs?: number;
}

export interface SettingsController {
  init(): Promise<void>;
  flushPendingBrandUpdate(): Promise<void>;
  close(): Promise<void>;
  dispose(): void;
  getSettings(): AppSettings | null;
}

type SettingsPatch = IpcInvokeMap["settings:update"]["req"]["patch"];
type SettingsTabId = "general" | "receipt";

function isThemeId(value: string | undefined): value is ThemeId {
  return typeof value === "string" && THEME_SET.has(value);
}

function isSoundPackId(value: string | undefined): value is SoundPackId {
  return typeof value === "string" && SOUND_PACK_SET.has(value);
}

function isPaperThemeId(value: string | undefined): value is PaperThemeId {
  return typeof value === "string" && PAPER_THEME_SET.has(value);
}

function isMailboxHotkeyMod(value: string | undefined): value is MailboxHotkeyMod {
  return typeof value === "string" && MAILBOX_HOTKEY_SET.has(value);
}

function cloneSettings(settings: AppSettings): AppSettings {
  return {
    ...settings,
    receiptFormat: { ...settings.receiptFormat },
    mailboxDock: { ...settings.mailboxDock },
  };
}

/**
 * 清理自定义小票抬头文本：去除换行、trim 并截断至 MAX_BRAND_TEXT_LENGTH (32)。
 */
export function sanitizePreviewBrandText(raw: string): string {
  return raw
    .replace(/[\r\n]/g, " ")
    .trim()
    .slice(0, MAX_BRAND_TEXT_LENGTH);
}

/**
 * 生成 18px 仿真热敏条形码 HTML，严格对 serial 执行 escapeHtml 转义。
 */
export function buildBarcodeHtml(serial: string): string {
  const safeSerial = escapeHtml(serial.trim().length > 0 ? serial : PREVIEW_SERIAL);
  return (
    `<div class="rcp-barcode">` +
    `<div class="rcp-barcode-bars" aria-hidden="true"></div>` +
    `<div class="rcp-barcode-num">${safeSerial} · DESK-TODO</div>` +
    `</div>`
  );
}

/**
 * 根据纸张底色生成确定性步进锯齿撕口 SVG（.tear-edge）。
 */
export function buildTornEdgeSvg(paperTheme: PaperThemeId): string {
  const fill = PAPER_FILL_COLORS[paperTheme] ?? PAPER_FILL_COLORS.warm;
  const points: string[] = ["0,0"];
  const stepCount = 33;
  const stepWidth = TORN_EDGE_WIDTH / stepCount;

  for (let i = 0; i <= stepCount; i += 1) {
    const x = Math.min(TORN_EDGE_WIDTH, i * stepWidth);
    const wave = Math.abs(Math.sin(i * 1.9 + 0.6));
    const y = i % 2 === 0 ? 2.4 + wave * 2.2 : 5.4 + wave * 3.4;
    points.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }

  points.push(`${TORN_EDGE_WIDTH},3`, `${TORN_EDGE_WIDTH},0`);
  return `<svg class="tear-edge" viewBox="0 0 ${TORN_EDGE_WIDTH} 10" preserveAspectRatio="none" aria-hidden="true"><polygon points="${points.join(" ")}" fill="${fill}"/></svg>`;
}

/**
 * 0ms 即时重绘右侧小票版式预览盒（#fmtPreviewBox）。
 */
export function renderPreviewTicket(box: HTMLElement, settings: AppSettings): void {
  const fmt = settings.receiptFormat;
  box.dataset.paperTheme = fmt.paperTheme;
  box.classList.add("receipt");
  box.classList.toggle("flat-edge", !fmt.tornEdge);

  const parts: string[] = [];

  if (fmt.showBrand) {
    const sanitizedBrand = sanitizePreviewBrandText(fmt.brandText);
    if (sanitizedBrand.length > 0) {
      parts.push(`<div class="rcp-brand">${escapeHtml(sanitizedBrand)}</div>`);
    }
  }

  const leftBits: string[] = [];
  if (fmt.showSerial) {
    leftBits.push(PREVIEW_SERIAL);
  }
  if (fmt.showCreatedAt) {
    leftBits.push(PREVIEW_CREATED_TIME);
  }
  const rightBit = fmt.showStatus
    ? `<span class="rcp-status st-pending">待办</span>`
    : "";

  if (leftBits.length > 0 || rightBit.length > 0) {
    parts.push(
      `<div class="rcp-meta"><span>${escapeHtml(leftBits.join(" · "))}</span>${rightBit}</div>`
    );
  }

  parts.push(`<div class="rcp-body">${renderReceiptMarkdown(PREVIEW_SAMPLE_MD)}</div>`);

  if (fmt.showBarcode) {
    parts.push(buildBarcodeHtml(PREVIEW_SERIAL));
  }

  if (fmt.tornEdge) {
    parts.push(buildTornEdgeSvg(fmt.paperTheme));
  }

  box.innerHTML = parts.join("");
}

function formatVolumeLabel(volume: number, muted: boolean): string {
  if (muted) {
    return "已静音";
  }
  const pct = Math.round(Math.max(0, Math.min(1, volume)) * 100);
  return `${pct}%`;
}

function isHotkeyStatusSnapshot(value: unknown): value is HotkeyStatusSnapshot {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  const fb = record.fallbackShortcuts as Record<string, unknown> | undefined;
  return (
    typeof record.status === "string" &&
    typeof record.degradeReason === "string" &&
    typeof record.platform === "string" &&
    typeof fb === "object" &&
    fb !== null &&
    typeof fb.toggleInput === "string" &&
    typeof fb.toggleMailbox === "string"
  );
}

function formatHotkeyBannerMessage(snapshot: HotkeyStatusSnapshot): string {
  const { toggleInput, toggleMailbox } = snapshot.fallbackShortcuts;
  const fallbackHint = `当前可使用备用组合键：写小票 ${toggleInput} · 邮箱 ${toggleMailbox}`;
  switch (snapshot.degradeReason) {
    case "permission-denied":
      return `未获取 macOS 辅助功能权限，双击热键暂不可用。${fallbackHint}`;
    case "helper-missing":
      return `未检测到原生热键辅助组件，已安全降级。${fallbackHint}`;
    case "spawn-error":
      return `原生热键组件启动受限（可能被安全软件拦截），已安全降级。${fallbackHint}`;
    case "crash-limit":
      return `原生热键组件异常退出次数过多，已安全降级。${fallbackHint}`;
    default:
      return fallbackHint;
  }
}

/**
 * 创建设置中心控制器，管理双向 IPC 同步、0ms 预览、音效试听与防抖落盘。
 */
export function createSettingsController(
  options: SettingsControllerOptions = {}
): SettingsController {
  const doc = options.doc ?? document;
  const win = options.win ?? window;
  const sound = options.sound ?? sfx;
  const bridge: ReceiptBridge | undefined =
    options.bridge ?? (typeof win !== "undefined" ? win.receiptBridge : undefined);
  const brandDebounceMs =
    typeof options.brandDebounceMs === "number" && options.brandDebounceMs >= 0
      ? options.brandDebounceMs
      : DEFAULT_BRAND_DEBOUNCE_MS;

  const backdrop = doc.getElementById("settingsBackdrop");
  const btnClose = doc.getElementById("btnCloseSettings");
  const tabGeneral = doc.getElementById("tabGeneral") as HTMLButtonElement | null;
  const tabReceipt = doc.getElementById("tabReceipt") as HTMLButtonElement | null;
  const panelGeneral = doc.getElementById("panelGeneral");
  const panelReceipt = doc.getElementById("panelReceipt");
  const themeGrid = doc.getElementById("themeGrid");
  const volPctLabel = doc.getElementById("volPctLabel");
  const rngVolume = doc.getElementById("rngVolume") as HTMLInputElement | null;
  const chkMuted = doc.getElementById("chkMuted") as HTMLInputElement | null;
  const soundGrid = doc.getElementById("soundGrid");
  const chkCreated = doc.getElementById("chkCreated") as HTMLInputElement | null;
  const chkStatus = doc.getElementById("chkStatus") as HTMLInputElement | null;
  const chkSerial = doc.getElementById("chkSerial") as HTMLInputElement | null;
  const chkBrand = doc.getElementById("chkBrand") as HTMLInputElement | null;
  const inpBrand = doc.getElementById("inpBrand") as HTMLInputElement | null;
  const chkBarcode = doc.getElementById("chkBarcode") as HTMLInputElement | null;
  const selPaperTheme = doc.getElementById("selPaperTheme") as HTMLSelectElement | null;
  const chkTorn = doc.getElementById("chkTorn") as HTMLInputElement | null;
  const selMailboxKey = doc.getElementById("selMailboxKey") as HTMLSelectElement | null;
  const chkOpenAtLogin = doc.getElementById("chkOpenAtLogin") as HTMLInputElement | null;
  const previewBox = doc.getElementById("fmtPreviewBox");
  const btnTriggerDemoDue = doc.getElementById("btnTriggerDemoDue");
  const storagePathDisplay = doc.getElementById("storagePathDisplay");
  const storagePathHint = doc.getElementById("storagePathHint");
  const btnOpenStorageDir = doc.getElementById("btnOpenStorageDir") as HTMLButtonElement | null;
  const btnPickStorageDir = doc.getElementById("btnPickStorageDir") as HTMLButtonElement | null;
  const btnResetStorageDir = doc.getElementById("btnResetStorageDir") as HTMLButtonElement | null;
  const hotkeyDegradeBanner = doc.getElementById("hotkeyDegradeBanner");
  const hotkeyBannerText = doc.getElementById("hotkeyBannerText");
  const btnOpenAccessibility = doc.getElementById("btnOpenAccessibility");
  const btnRetryHotkey = doc.getElementById("btnRetryHotkey");

  const cleanups: Array<() => void> = [];
  let unsubBroadcast: (() => void) | null = null;
  let unsubHotkeyStatus: (() => void) | null = null;
  let currentSettings: AppSettings | null = null;
  let brandTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingBrandText: string | null = null;
  let inFlightBrandFlush: Promise<void> | null = null;
  let initialized = false;
  let disposed = false;

  function listen<K extends keyof HTMLElementEventMap>(
    el: EventTarget | null,
    type: K,
    handler: (event: HTMLElementEventMap[K]) => void
  ): void {
    if (!el) {
      return;
    }
    const listener = handler as EventListener;
    el.addEventListener(type, listener);
    cleanups.push(() => {
      el.removeEventListener(type, listener);
    });
  }

  let activeTab: SettingsTabId = "general";

  function setActiveTab(nextTab: SettingsTabId, focusTab = false): void {
    activeTab = nextTab;
    const isGeneral = nextTab === "general";

    if (tabGeneral) {
      tabGeneral.classList.toggle("active", isGeneral);
      tabGeneral.setAttribute("aria-selected", String(isGeneral));
      tabGeneral.setAttribute("tabindex", isGeneral ? "0" : "-1");
      if (focusTab && isGeneral && typeof tabGeneral.focus === "function") {
        tabGeneral.focus();
      }
    }

    if (tabReceipt) {
      tabReceipt.classList.toggle("active", !isGeneral);
      tabReceipt.setAttribute("aria-selected", String(!isGeneral));
      tabReceipt.setAttribute("tabindex", !isGeneral ? "0" : "-1");
      if (focusTab && !isGeneral && typeof tabReceipt.focus === "function") {
        tabReceipt.focus();
      }
    }

    if (panelGeneral) {
      panelGeneral.hidden = !isGeneral;
    }

    if (panelReceipt) {
      panelReceipt.hidden = isGeneral;
    }
  }

  function applyThemeToRoot(settings: AppSettings): void {
    doc.documentElement.dataset.theme = settings.theme;
    doc.documentElement.dataset.paper = settings.receiptFormat.paperTheme;
  }

  function applyStorageInfo(info: StoragePathInfo, overrideHint?: string): void {
    if (storagePathDisplay) {
      storagePathDisplay.textContent = info.dataDir;
      storagePathDisplay.setAttribute("title", info.dataDir);
    }
    if (storagePathHint) {
      storagePathHint.textContent =
        overrideHint ?? (info.isCustom ? "自定义目录" : "默认目录");
    }
    if (btnResetStorageDir) {
      btnResetStorageDir.disabled = !info.isCustom;
    }
  }

  function applyHotkeyStatus(snapshot: HotkeyStatusSnapshot): void {
    if (!hotkeyDegradeBanner) {
      return;
    }
    const isDegraded = snapshot.status === "fallback-only";
    hotkeyDegradeBanner.hidden = !isDegraded;
    if (isDegraded) {
      if (hotkeyBannerText) {
        hotkeyBannerText.textContent = formatHotkeyBannerMessage(snapshot);
      }
      if (btnOpenAccessibility) {
        btnOpenAccessibility.hidden = !(
          snapshot.platform === "darwin" &&
          snapshot.degradeReason === "permission-denied"
        );
      }
    }
  }

  function syncControlsFromSettings(
    settings: AppSettings,
    preserveBrandInput: boolean
  ): void {
    applyThemeToRoot(settings);
    sound.syncFromSettings(settings);

    if (themeGrid) {
      const buttons = themeGrid.querySelectorAll<HTMLButtonElement>("[data-theme-pick]");
      for (const btn of buttons) {
        const active = btn.dataset.themePick === settings.theme;
        btn.classList.toggle("active", active);
        btn.setAttribute("aria-pressed", String(active));
      }
    }

    if (volPctLabel) {
      volPctLabel.textContent = formatVolumeLabel(settings.volume, settings.muted);
    }

    if (rngVolume) {
      rngVolume.value = String(Math.round(Math.max(0, Math.min(1, settings.volume)) * 100));
    }

    if (chkMuted) {
      chkMuted.checked = settings.muted;
    }

    if (soundGrid) {
      const buttons = soundGrid.querySelectorAll<HTMLButtonElement>("[data-sound-pack]");
      for (const btn of buttons) {
        const active = btn.dataset.soundPack === settings.soundPack;
        btn.classList.toggle("active", active);
        btn.setAttribute("aria-pressed", String(active));
      }
    }

    const fmt = settings.receiptFormat;
    if (chkCreated) {
      chkCreated.checked = fmt.showCreatedAt;
    }
    if (chkStatus) {
      chkStatus.checked = fmt.showStatus;
    }
    if (chkSerial) {
      chkSerial.checked = fmt.showSerial;
    }
    if (chkBrand) {
      chkBrand.checked = fmt.showBrand;
    }
    if (inpBrand && !preserveBrandInput) {
      inpBrand.value = fmt.brandText;
    }
    if (chkBarcode) {
      chkBarcode.checked = fmt.showBarcode;
    }
    if (selPaperTheme) {
      selPaperTheme.value = fmt.paperTheme;
    }
    if (chkTorn) {
      chkTorn.checked = fmt.tornEdge;
    }
    if (selMailboxKey) {
      selMailboxKey.value = settings.mailboxHotkey;
    }
    if (chkOpenAtLogin) {
      chkOpenAtLogin.checked = settings.openAtLogin;
    }

    if (previewBox) {
      renderPreviewTicket(previewBox, settings);
    }
  }

  function applyIncomingSnapshot(snapshot: AppStateSnapshot): void {
    const next = cloneSettings(snapshot.settings);
    const isEditingBrand =
      pendingBrandText !== null || (inpBrand !== null && doc.activeElement === inpBrand);

    if (isEditingBrand) {
      const localBrand =
        pendingBrandText !== null
          ? pendingBrandText
          : sanitizePreviewBrandText(inpBrand?.value ?? next.receiptFormat.brandText);
      next.receiptFormat.brandText = localBrand;
    }

    currentSettings = next;
    syncControlsFromSettings(next, isEditingBrand);
  }

  function commitPatch(patch: SettingsPatch): Promise<AppSettings | null> {
    if (!bridge) {
      return Promise.resolve(currentSettings);
    }
    return bridge
      .invoke("settings:update", { patch })
      .then((updated) => {
        if (disposed) {
          return updated;
        }
        const merged = cloneSettings(updated);
        const isEditingBrand =
          pendingBrandText !== null || (inpBrand !== null && doc.activeElement === inpBrand);
        if (isEditingBrand && pendingBrandText !== null) {
          merged.receiptFormat.brandText = pendingBrandText;
        }
        currentSettings = merged;
        syncControlsFromSettings(merged, isEditingBrand);
        return merged;
      })
      .catch(() => currentSettings);
  }

  function applyOptimisticUpdate(
    mutate: (draft: AppSettings) => void,
    patch: SettingsPatch
  ): void {
    if (!currentSettings) {
      return;
    }
    const next = cloneSettings(currentSettings);
    mutate(next);
    currentSettings = next;
    syncControlsFromSettings(next, inpBrand !== null && doc.activeElement === inpBrand);
    void commitPatch(patch);
  }

  async function flushPendingBrandUpdate(): Promise<void> {
    if (brandTimer !== null) {
      clearTimeout(brandTimer);
      brandTimer = null;
    }

    while (!disposed) {
      if (inFlightBrandFlush !== null) {
        await inFlightBrandFlush;
        if (disposed) {
          return;
        }
      }

      if (brandTimer !== null) {
        clearTimeout(brandTimer);
        brandTimer = null;
      }

      if (pendingBrandText === null) {
        return;
      }

      const brandTextToSave = pendingBrandText;
      pendingBrandText = null;

      if (!bridge) {
        return;
      }

      const task = bridge
        .invoke("settings:update", {
          patch: { receiptFormat: { brandText: brandTextToSave } },
        })
        .then(() => undefined)
        .catch(() => {
          // 静默兜底：下次广播或手动修改将重新对齐
        })
        .finally(() => {
          if (inFlightBrandFlush === task) {
            inFlightBrandFlush = null;
          }
        });

      inFlightBrandFlush = task;
      await task;
    }
  }

  async function close(): Promise<void> {
    await flushPendingBrandUpdate();
    bridge?.send("settings:close", undefined);
  }

  function bindEvents(): void {
    listen(backdrop, "click", (event) => {
      if (event.target === backdrop) {
        void close();
      }
    });

    listen(btnClose, "click", () => {
      void close();
    });

    listen(tabGeneral, "click", () => {
      setActiveTab("general");
    });

    listen(tabReceipt, "click", () => {
      setActiveTab("receipt");
    });

    const handleTabKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        setActiveTab(activeTab === "general" ? "receipt" : "general", true);
      }
    };
    listen(tabGeneral, "keydown", handleTabKeyDown);
    listen(tabReceipt, "keydown", handleTabKeyDown);

    listen(win, "keydown", (event) => {
      if (event.key === "Alt") {
        event.preventDefault();
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        void close();
      }
    });

    listen(themeGrid, "click", (event) => {
      const target = event.target as HTMLElement | null;
      const btn = target?.closest<HTMLButtonElement>("[data-theme-pick]");
      const theme = btn?.dataset.themePick;
      if (!isThemeId(theme)) {
        return;
      }
      applyOptimisticUpdate(
        (draft) => {
          draft.theme = theme;
        },
        { theme }
      );
      sound.space();
    });

    listen(rngVolume, "input", () => {
      if (!rngVolume || !currentSettings) {
        return;
      }
      const nextVol = Math.max(0, Math.min(1, Number(rngVolume.value) / 100));
      const nextMuted = nextVol > 0 && currentSettings.muted ? false : currentSettings.muted;
      currentSettings = {
        ...cloneSettings(currentSettings),
        volume: nextVol,
        muted: nextMuted,
      };
      if (chkMuted) {
        chkMuted.checked = nextMuted;
      }
      if (volPctLabel) {
        volPctLabel.textContent = formatVolumeLabel(nextVol, nextMuted);
      }
      sound.setMuted(nextMuted);
      sound.setVolume(nextVol);
    });

    listen(rngVolume, "change", () => {
      if (!rngVolume || !currentSettings) {
        return;
      }
      const nextVol = Math.max(0, Math.min(1, Number(rngVolume.value) / 100));
      const nextMuted = nextVol > 0 && currentSettings.muted ? false : currentSettings.muted;
      currentSettings = {
        ...cloneSettings(currentSettings),
        volume: nextVol,
        muted: nextMuted,
      };
      if (chkMuted) {
        chkMuted.checked = nextMuted;
      }
      if (volPctLabel) {
        volPctLabel.textContent = formatVolumeLabel(nextVol, nextMuted);
      }
      sound.setMuted(nextMuted);
      sound.setVolume(nextVol);
      sound.key("A");
      void commitPatch({ volume: nextVol, muted: nextMuted });
    });

    listen(chkMuted, "change", () => {
      if (!chkMuted) {
        return;
      }
      const nextMuted = chkMuted.checked;
      applyOptimisticUpdate(
        (draft) => {
          draft.muted = nextMuted;
        },
        { muted: nextMuted }
      );
    });

    listen(soundGrid, "click", (event) => {
      const target = event.target as HTMLElement | null;
      const btn = target?.closest<HTMLButtonElement>("[data-sound-pack]");
      const pack = btn?.dataset.soundPack;
      if (!isSoundPackId(pack)) {
        return;
      }
      applyOptimisticUpdate(
        (draft) => {
          draft.soundPack = pack;
        },
        { soundPack: pack }
      );
      sound.setSoundPack(pack);
      sound.previewPack(pack);
    });

    listen(chkCreated, "change", () => {
      if (!chkCreated) {
        return;
      }
      const showCreatedAt = chkCreated.checked;
      applyOptimisticUpdate(
        (draft) => {
          draft.receiptFormat.showCreatedAt = showCreatedAt;
        },
        { receiptFormat: { showCreatedAt } }
      );
    });

    listen(chkStatus, "change", () => {
      if (!chkStatus) {
        return;
      }
      const showStatus = chkStatus.checked;
      applyOptimisticUpdate(
        (draft) => {
          draft.receiptFormat.showStatus = showStatus;
        },
        { receiptFormat: { showStatus } }
      );
    });

    listen(chkSerial, "change", () => {
      if (!chkSerial) {
        return;
      }
      const showSerial = chkSerial.checked;
      applyOptimisticUpdate(
        (draft) => {
          draft.receiptFormat.showSerial = showSerial;
        },
        { receiptFormat: { showSerial } }
      );
    });

    listen(chkBrand, "change", () => {
      if (!chkBrand) {
        return;
      }
      const showBrand = chkBrand.checked;
      applyOptimisticUpdate(
        (draft) => {
          draft.receiptFormat.showBrand = showBrand;
        },
        { receiptFormat: { showBrand } }
      );
    });

    listen(inpBrand, "input", () => {
      if (!inpBrand || !currentSettings) {
        return;
      }
      const sanitized = sanitizePreviewBrandText(inpBrand.value);
      const next = cloneSettings(currentSettings);
      next.receiptFormat.brandText = sanitized;
      currentSettings = next;
      pendingBrandText = sanitized;
      if (previewBox) {
        renderPreviewTicket(previewBox, next);
      }
      if (brandTimer !== null) {
        clearTimeout(brandTimer);
      }
      brandTimer = setTimeout(() => {
        brandTimer = null;
        void flushPendingBrandUpdate();
      }, brandDebounceMs);
    });

    listen(inpBrand, "blur", () => {
      void flushPendingBrandUpdate();
    });

    listen(chkBarcode, "change", () => {
      if (!chkBarcode) {
        return;
      }
      const showBarcode = chkBarcode.checked;
      applyOptimisticUpdate(
        (draft) => {
          draft.receiptFormat.showBarcode = showBarcode;
        },
        { receiptFormat: { showBarcode } }
      );
    });

    listen(selPaperTheme, "change", () => {
      if (!selPaperTheme) {
        return;
      }
      const paperTheme = selPaperTheme.value;
      if (!isPaperThemeId(paperTheme)) {
        return;
      }
      applyOptimisticUpdate(
        (draft) => {
          draft.receiptFormat.paperTheme = paperTheme;
        },
        { receiptFormat: { paperTheme } }
      );
    });

    listen(chkTorn, "change", () => {
      if (!chkTorn) {
        return;
      }
      const tornEdge = chkTorn.checked;
      applyOptimisticUpdate(
        (draft) => {
          draft.receiptFormat.tornEdge = tornEdge;
        },
        { receiptFormat: { tornEdge } }
      );
    });

    listen(selMailboxKey, "change", () => {
      if (!selMailboxKey) {
        return;
      }
      const mailboxHotkey = selMailboxKey.value;
      if (!isMailboxHotkeyMod(mailboxHotkey)) {
        return;
      }
      applyOptimisticUpdate(
        (draft) => {
          draft.mailboxHotkey = mailboxHotkey;
        },
        { mailboxHotkey }
      );
    });

    listen(chkOpenAtLogin, "change", () => {
      if (!chkOpenAtLogin) {
        return;
      }
      const openAtLogin = chkOpenAtLogin.checked;
      applyOptimisticUpdate(
        (draft) => {
          draft.openAtLogin = openAtLogin;
        },
        { openAtLogin }
      );
    });

    listen(btnTriggerDemoDue, "click", () => {
      void (async () => {
        await flushPendingBrandUpdate();
        if (bridge) {
          try {
            await bridge.invoke("demo:trigger-due", { delayMs: DEMO_DUE_DELAY_MS });
          } catch {
            // 静默兜底
          }
        }
        await close();
      })();
    });

    listen(btnOpenStorageDir, "click", () => {
      if (!bridge) {
        return;
      }
      void bridge.invoke("storage:open-dir", undefined).catch(() => undefined);
    });

    listen(btnPickStorageDir, "click", () => {
      if (!bridge) {
        return;
      }
      void (async () => {
        await flushPendingBrandUpdate();
        try {
          const res = await bridge.invoke("storage:pick-dir", undefined);
          if (disposed) {
            return;
          }
          if (res.ok) {
            const hint = res.loadedExisting
              ? "已加载该目录现有数据"
              : res.migrated
                ? "已迁移当前数据并立即生效"
                : undefined;
            applyStorageInfo(res.info, hint);
          } else if (!res.canceled && res.reason) {
            applyStorageInfo(res.info, `切换失败：${res.reason}`);
          }
        } catch {
          // 静默兜底
        }
      })();
    });

    listen(btnResetStorageDir, "click", () => {
      if (!bridge) {
        return;
      }
      void (async () => {
        await flushPendingBrandUpdate();
        try {
          const res = await bridge.invoke("storage:reset-dir", undefined);
          if (disposed) {
            return;
          }
          if (res.ok) {
            const hint = res.loadedExisting
              ? "已加载该目录现有数据"
              : res.migrated
                ? "已迁移当前数据并立即生效"
                : "默认目录";
            applyStorageInfo(res.info, hint);
          } else if (res.reason) {
            applyStorageInfo(res.info, `恢复失败：${res.reason}`);
          }
        } catch {
          // 静默兜底
        }
      })();
    });

    listen(btnOpenAccessibility, "click", () => {
      if (!bridge) {
        return;
      }
      void bridge
        .invoke("system:open-accessibility-settings", undefined)
        .catch(() => undefined);
    });

    listen(btnRetryHotkey, "click", () => {
      if (!bridge) {
        return;
      }
      void bridge
        .invoke("hotkey:retry", undefined)
        .then((statusSnap) => {
          if (!disposed && isHotkeyStatusSnapshot(statusSnap)) {
            applyHotkeyStatus(statusSnap);
          }
        })
        .catch(() => undefined);
    });
  }

  async function init(): Promise<void> {
    if (initialized || disposed) {
      return;
    }
    initialized = true;
    doc.documentElement.dataset.window = "settings";
    setActiveTab("general");

    bindEvents();

    if (bridge) {
      unsubBroadcast = bridge.on("store:broadcast", (snapshot) => {
        if (!disposed) {
          applyIncomingSnapshot(snapshot);
        }
      });

      unsubHotkeyStatus = bridge.on("hotkey:status-changed", (statusSnap) => {
        if (!disposed && isHotkeyStatusSnapshot(statusSnap)) {
          applyHotkeyStatus(statusSnap);
        }
      });

      const snapshot = await bridge.invoke("store:get-snapshot", undefined);
      if (!disposed) {
        applyIncomingSnapshot(snapshot);
      }

      try {
        const statusSnap = await bridge.invoke("hotkey:get-status", undefined);
        if (!disposed && isHotkeyStatusSnapshot(statusSnap)) {
          applyHotkeyStatus(statusSnap);
        }
      } catch {
        // 兼容旧单测 mock 或受限环境
      }

      try {
        const storageInfo = await bridge.invoke("storage:get-info", undefined);
        if (
          !disposed &&
          typeof storageInfo === "object" &&
          storageInfo !== null &&
          typeof storageInfo.dataDir === "string"
        ) {
          applyStorageInfo(storageInfo);
        }
      } catch {
        // 兼容旧单测 mock 或受限环境
      }
    }
  }

  function dispose(): void {
    if (disposed) {
      return;
    }
    disposed = true;
    if (brandTimer !== null) {
      clearTimeout(brandTimer);
      brandTimer = null;
    }
    pendingBrandText = null;
    inFlightBrandFlush = null;
    if (unsubBroadcast) {
      unsubBroadcast();
      unsubBroadcast = null;
    }
    if (unsubHotkeyStatus) {
      unsubHotkeyStatus();
      unsubHotkeyStatus = null;
    }
    for (const cleanup of cleanups) {
      cleanup();
    }
    cleanups.length = 0;
  }

  return {
    init,
    flushPendingBrandUpdate,
    close,
    dispose,
    getSettings: () => (currentSettings ? cloneSettings(currentSettings) : null),
  };
}

if (
  typeof window !== "undefined" &&
  typeof document !== "undefined" &&
  Boolean(window.receiptBridge) &&
  document.getElementById("settingsModal") !== null
) {
  void createSettingsController().init();
}

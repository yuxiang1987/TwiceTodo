// src/renderer/settings/index.ts
import {
  DEFAULT_CAPTURE_HOTKEY,
  DEFAULT_MAILBOX_HOTKEY,
  DEFAULT_NOTE_HOTKEY,
  DEFAULT_OBSIDIAN_DAILY_HEADING,
  DEFAULT_QUICK_LAUNCH_MAX_VISIBLE,
  DISABLED_HOTKEY,
  formatHotkeyLabel,
  isValidCustomHotkey,
  MAILBOX_HOTKEY_MODS,
  MAX_BRAND_TEXT_LENGTH,
  MAX_QUICK_LAUNCH_MAX_VISIBLE,
  MIN_QUICK_LAUNCH_MAX_VISIBLE,
  OBSIDIAN_SYNC_MODES,
  PAPER_THEME_IDS,
  resolveEffectiveCaptureHotkey,
  resolveEffectiveMailboxHotkey,
  resolveEffectiveNoteHotkey,
  SOUND_PACK_IDS,
  THEME_IDS,
  type AppSettings,
  type AppStateSnapshot,
  type InstalledAppEntry,
  type MailboxHotkeyMod,
  type ObsidianSyncConfig,
  type ObsidianSyncMode,
  type PaperThemeId,
  type QuickLaunchConfig,
  type ReceiptCustomField,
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
const OBSIDIAN_MODE_SET = new Set<string>(OBSIDIAN_SYNC_MODES);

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

function isObsidianSyncMode(value: string | undefined): value is ObsidianSyncMode {
  return typeof value === "string" && OBSIDIAN_MODE_SET.has(value);
}

function getDefaultObsidianSync(): ObsidianSyncConfig {
  return {
    enabled: false,
    vaultDir: "",
    mode: "daily",
    dailyHeading: DEFAULT_OBSIDIAN_DAILY_HEADING,
  };
}

function getDefaultQuickLaunch(): QuickLaunchConfig {
  return {
    maxVisible: DEFAULT_QUICK_LAUNCH_MAX_VISIBLE,
    items: [],
  };
}

function cloneSettings(settings: AppSettings): AppSettings {
  const ql = settings.quickLaunch ?? getDefaultQuickLaunch();
  return {
    ...settings,
    receiptFormat: { ...settings.receiptFormat },
    mailboxDock: { ...settings.mailboxDock },
    obsidianSync: { ...(settings.obsidianSync ?? getDefaultObsidianSync()) },
    quickLaunch: {
      maxVisible: ql.maxVisible,
      items: ql.items.map((item) => ({ ...item })),
    },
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

  const enabledCustomFields = (fmt.customFields ?? []).filter(
    (f) => f.enabled && (f.label.trim().length > 0 || f.value.trim().length > 0)
  );
  if (enabledCustomFields.length > 0) {
    const cfHtml = enabledCustomFields
      .map((f) => {
        const text = f.label && f.value ? `${f.label}: ${f.value}` : f.label || f.value;
        return `<span>${escapeHtml(text)}</span>`;
      })
      .join("");
    parts.push(`<div class="rcp-custom-fields">${cfHtml}</div>`);
  }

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
  const inpCustomFieldLabel = doc.getElementById("inpCustomFieldLabel") as HTMLInputElement | null;
  const inpCustomFieldValue = doc.getElementById("inpCustomFieldValue") as HTMLInputElement | null;
  const btnAddCustomField = doc.getElementById("btnAddCustomField") as HTMLButtonElement | null;
  const customFieldsList = doc.getElementById("customFieldsList");
  const selPaperTheme = doc.getElementById("selPaperTheme") as HTMLSelectElement | null;
  const chkTorn = doc.getElementById("chkTorn") as HTMLInputElement | null;
  const selMailboxKey = doc.getElementById("selMailboxKey") as HTMLSelectElement | null;
  const chkOpenAtLogin = doc.getElementById("chkOpenAtLogin") as HTMLInputElement | null;
  const chkHideTypewriter = doc.getElementById("chkHideTypewriter") as HTMLInputElement | null;
  const selIslandLinger = doc.getElementById("selIslandLinger") as HTMLSelectElement | null;
  const selQuickLaunchMax = doc.getElementById("selQuickLaunchMax") as HTMLSelectElement | null;
  const quickLaunchCountHint = doc.getElementById("quickLaunchCountHint");
  const quickLaunchList = doc.getElementById("quickLaunchList");
  const btnAddQuickLaunchApp = doc.getElementById("btnAddQuickLaunchApp") as HTMLButtonElement | null;
  const btnAddQuickLaunchFile = doc.getElementById("btnAddQuickLaunchFile") as HTMLButtonElement | null;
  const settingsAppPicker = doc.getElementById("settingsAppPicker");
  const settingsAppPickerTitle = doc.getElementById("settingsAppPickerTitle");
  const btnSettingsPickerRefresh = doc.getElementById("btnSettingsPickerRefresh") as HTMLButtonElement | null;
  const btnSettingsPickerClose = doc.getElementById("btnSettingsPickerClose") as HTMLButtonElement | null;
  const settingsAppPickerSearch = doc.getElementById("settingsAppPickerSearch") as HTMLInputElement | null;
  const settingsAppPickerGrid = doc.getElementById("settingsAppPickerGrid");
  const customSelectSyncers: Array<() => void> = [];

  const SETTINGS_MONOGRAM_GRADIENTS = [
    "linear-gradient(135deg, #38bdf8, #6366f1)",
    "linear-gradient(135deg, #ff7a4d, #ff5b2e)",
    "linear-gradient(135deg, #34d399, #0ea5e9)",
    "linear-gradient(135deg, #a855f7, #ec4899)",
    "linear-gradient(135deg, #f59e0b, #ef4444)",
    "linear-gradient(135deg, #14b8a6, #3b82f6)",
  ] as const;

  function settingsMonogramGradient(name: string): string {
    let hash = 0;
    for (let i = 0; i < name.length; i += 1) {
      hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
    }
    return SETTINGS_MONOGRAM_GRADIENTS[hash % SETTINGS_MONOGRAM_GRADIENTS.length] ?? SETTINGS_MONOGRAM_GRADIENTS[0];
  }

  let settingsInstalledApps: InstalledAppEntry[] = [];
  let settingsInstalledLoading = false;
  let settingsPickerReplaceId: string | null = null;
  let settingsPickerLimit = 36;

  function renderSettingsAppPickerGrid(): void {
    if (!settingsAppPickerGrid) return;
    if (settingsInstalledLoading && settingsInstalledApps.length === 0) {
      const empty = doc.createElement("div");
      empty.className = "ql-empty";
      empty.style.gridColumn = "1 / -1";
      empty.textContent = "正在扫描本机已安装应用与高清图标…";
      settingsAppPickerGrid.replaceChildren(empty);
      return;
    }
    const query = (settingsAppPickerSearch?.value ?? "").trim().toLowerCase();
    const filtered = query
      ? settingsInstalledApps.filter((a) => a.name.toLowerCase().includes(query))
      : settingsInstalledApps;
    if (filtered.length === 0) {
      const empty = doc.createElement("div");
      empty.className = "ql-empty";
      empty.style.gridColumn = "1 / -1";
      empty.textContent = "未找到匹配的应用，可点击「本地文件…」手动选择";
      settingsAppPickerGrid.replaceChildren(empty);
      return;
    }
    const visibleSlice = query ? filtered.slice(0, 60) : filtered.slice(0, settingsPickerLimit);
    const tiles: HTMLElement[] = [];
    for (const entry of visibleSlice) {
      const tile = doc.createElement("button");
      tile.type = "button";
      tile.className = "ql-picker-tile";
      tile.title = entry.name;
      if (entry.iconDataUrl) {
        const img = doc.createElement("img");
        img.src = entry.iconDataUrl;
        img.alt = "";
        tile.appendChild(img);
      } else {
        const g = doc.createElement("span");
        g.className = "ql-picker-tile-glyph";
        g.style.background = settingsMonogramGradient(entry.name);
        g.textContent = (entry.name.trim()[0] ?? "?").toUpperCase();
        tile.appendChild(g);
      }
      const label = doc.createElement("span");
      label.className = "ql-picker-tile-name";
      label.textContent = entry.name;
      tile.appendChild(label);
      tile.addEventListener("click", () => {
        if (!bridge) return;
        const replaceId = settingsPickerReplaceId;
        const p = replaceId
          ? bridge.invoke("launcher:replace-installed", { id: replaceId, installedId: entry.id })
          : bridge.invoke("launcher:add-installed", { installedId: entry.id });
        void p.then((res) => {
          if (res.ok && settingsAppPicker) {
            settingsAppPicker.hidden = true;
            settingsPickerReplaceId = null;
          }
        });
      });
      tiles.push(tile);
    }
    if (!query && filtered.length > visibleSlice.length) {
      const moreBtn = doc.createElement("button");
      moreBtn.type = "button";
      moreBtn.className = "ql-mini-btn";
      moreBtn.style.gridColumn = "1 / -1";
      moreBtn.style.padding = "6px 10px";
      moreBtn.textContent = `显示更多应用（还有 ${filtered.length - visibleSlice.length} 个）`;
      moreBtn.addEventListener("click", () => {
        settingsPickerLimit += 48;
        renderSettingsAppPickerGrid();
      });
      tiles.push(moreBtn);
    }
    settingsAppPickerGrid.replaceChildren(...tiles);
  }

  function loadSettingsInstalledApps(refresh: boolean): void {
    if (!bridge || settingsInstalledLoading) return;
    settingsInstalledLoading = true;
    if (btnSettingsPickerRefresh) btnSettingsPickerRefresh.disabled = true;
    renderSettingsAppPickerGrid();
    void bridge
      .invoke("launcher:list-installed", { refresh })
      .then((res) => {
        if (res.ok && Array.isArray(res.apps)) {
          settingsInstalledApps = res.apps;
        }
      })
      .finally(() => {
        settingsInstalledLoading = false;
        if (btnSettingsPickerRefresh) btnSettingsPickerRefresh.disabled = false;
        renderSettingsAppPickerGrid();
      });
  }

  function openSettingsAppPicker(replaceTarget: { id: string; name: string } | null): void {
    if (!settingsAppPicker) return;
    settingsPickerReplaceId = replaceTarget?.id ?? null;
    settingsPickerLimit = 36;
    if (settingsAppPickerTitle) {
      settingsAppPickerTitle.textContent = replaceTarget ? `替换「${replaceTarget.name}」` : "选择要添加的应用";
    }
    if (settingsAppPickerSearch) settingsAppPickerSearch.value = "";
    settingsAppPicker.hidden = false;
    if (settingsInstalledApps.length === 0) {
      loadSettingsInstalledApps(false);
    } else {
      renderSettingsAppPickerGrid();
    }
    settingsAppPickerSearch?.focus();
  }
  const previewBox = doc.getElementById("fmtPreviewBox");
  const btnTriggerDemoDue = doc.getElementById("btnTriggerDemoDue");
  const storagePathDisplay = doc.getElementById("storagePathDisplay");
  const storagePathHint = doc.getElementById("storagePathHint");
  const btnOpenStorageDir = doc.getElementById("btnOpenStorageDir") as HTMLButtonElement | null;
  const btnPickStorageDir = doc.getElementById("btnPickStorageDir") as HTMLButtonElement | null;
  const btnResetStorageDir = doc.getElementById("btnResetStorageDir") as HTMLButtonElement | null;
  const chkObsidianEnabled = doc.getElementById("chkObsidianEnabled") as HTMLInputElement | null;
  const selObsidianMode = doc.getElementById("selObsidianMode") as HTMLSelectElement | null;
  const obsidianPathDisplay = doc.getElementById("obsidianPathDisplay");
  const obsidianSyncHint = doc.getElementById("obsidianSyncHint");
  const btnPickObsidianDir = doc.getElementById("btnPickObsidianDir") as HTMLButtonElement | null;
  const btnSyncObsidianNow = doc.getElementById("btnSyncObsidianNow") as HTMLButtonElement | null;
  const btnOpenObsidianDir = doc.getElementById("btnOpenObsidianDir") as HTMLButtonElement | null;
  const hotkeyDegradeBanner = doc.getElementById("hotkeyDegradeBanner");
  const hotkeyBannerText = doc.getElementById("hotkeyBannerText");
  const btnOpenAccessibility = doc.getElementById("btnOpenAccessibility");
  const btnRetryHotkey = doc.getElementById("btnRetryHotkey");
  const btnRecordCaptureHotkey = (doc.getElementById("btnRecordCaptureHotkey") ??
    doc.getElementById("btnCaptureHotkeyRecord")) as HTMLButtonElement | null;
  const btnResetCaptureHotkey = (doc.getElementById("btnResetCaptureHotkey") ??
    doc.getElementById("btnCaptureHotkeyReset")) as HTMLButtonElement | null;
  const btnRecordNoteHotkey = doc.getElementById("btnRecordNoteHotkey") as HTMLButtonElement | null;
  const btnDisableNoteHotkey = doc.getElementById("btnDisableNoteHotkey") as HTMLButtonElement | null;
  const btnRecordMailboxHotkey = doc.getElementById("btnRecordMailboxHotkey") as HTMLButtonElement | null;
  const btnDisableMailboxHotkey = doc.getElementById("btnDisableMailboxHotkey") as HTMLButtonElement | null;
  const btnResetMailboxHotkey = doc.getElementById("btnResetMailboxHotkey") as HTMLButtonElement | null;
  const hotkeyRecordHint = doc.getElementById("hotkeyRecordHint");

  type HotkeyRecordSlot = "capture" | "note" | "mailbox";
  let recordingSlot: HotkeyRecordSlot | null = null;
  let lastTapKey: string | null = null;
  let lastTapAt = 0;
  let hotkeyHintMessage: string | null = null;
  let hotkeyHintIsError = false;

  const cleanups: Array<() => void> = [];
  let unsubBroadcast: (() => void) | null = null;
  let unsubHotkeyStatus: (() => void) | null = null;
  let currentSettings: AppSettings | null = null;
  let brandTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingBrandText: string | null = null;
  let inFlightBrandFlush: Promise<void> | null = null;
  let obsidianStatusOverride: string | null = null;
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
    renderCustomFieldsDom(fmt.customFields ?? []);
    if (selMailboxKey) {
      selMailboxKey.value = settings.mailboxHotkey;
    }
    syncHotkeyRecorderDom(settings);
    if (chkOpenAtLogin) {
      chkOpenAtLogin.checked = settings.openAtLogin;
    }
    if (chkHideTypewriter) {
      chkHideTypewriter.checked = Boolean(settings.hideTypewriter);
    }
    if (selIslandLinger) {
      selIslandLinger.value = String(settings.islandLingerSeconds ?? 5);
    }
    const ql = settings.quickLaunch ?? getDefaultQuickLaunch();
    if (selQuickLaunchMax) {
      selQuickLaunchMax.value = String(ql.maxVisible);
    }
    if (quickLaunchCountHint) {
      quickLaunchCountHint.textContent = `${ql.items.length} / ${ql.maxVisible}`;
    }
    if (quickLaunchList) {
      if (ql.items.length === 0) {
        const empty = doc.createElement("div");
        empty.className = "ql-empty";
        empty.textContent = "暂未添加应用，可在灵动岛或下方点击添加";
        quickLaunchList.replaceChildren(empty);
      } else {
        const rows: HTMLElement[] = [];
        ql.items.forEach((appItem, idx) => {
          const isOverflow = idx >= ql.maxVisible;
          const row = doc.createElement("div");
          row.className = isOverflow ? "ql-item is-overflow" : "ql-item";

          const iconWrap = doc.createElement("div");
          iconWrap.className = "ql-item-icon";
          if (appItem.iconDataUrl) {
            const img = doc.createElement("img");
            img.src = appItem.iconDataUrl;
            img.alt = "";
            iconWrap.appendChild(img);
          } else {
            const glyph = doc.createElement("span");
            glyph.className = "ql-item-glyph";
            glyph.style.background = settingsMonogramGradient(appItem.name);
            glyph.style.width = "100%";
            glyph.style.height = "100%";
            glyph.style.display = "inline-flex";
            glyph.style.alignItems = "center";
            glyph.style.justifyContent = "center";
            glyph.style.color = "#ffffff";
            glyph.textContent = (appItem.name.trim()[0] ?? "?").toUpperCase();
            iconWrap.appendChild(glyph);
          }

          const info = doc.createElement("div");
          info.className = "ql-item-info";
          const nameRow = doc.createElement("div");
          nameRow.className = "ql-item-name-row";
          const nameEl = doc.createElement("span");
          nameEl.className = "ql-item-name";
          nameEl.textContent = appItem.name;
          nameEl.title = appItem.name;
          nameRow.appendChild(nameEl);
          if (isOverflow) {
            const tag = doc.createElement("span");
            tag.className = "ql-item-tag";
            tag.textContent = "超出上限已隐藏";
            nameRow.appendChild(tag);
          }
          const pathEl = doc.createElement("div");
          pathEl.className = "ql-item-path";
          pathEl.textContent = appItem.targetPath || appItem.launchPath;
          pathEl.title = appItem.targetPath || appItem.launchPath;
          info.appendChild(nameRow);
          info.appendChild(pathEl);

          const actions = doc.createElement("div");
          actions.className = "ql-item-actions";

          const replaceBtn = doc.createElement("button");
          replaceBtn.type = "button";
          replaceBtn.className = "ql-mini-btn";
          replaceBtn.textContent = "替换";
          replaceBtn.addEventListener("click", () => {
            openSettingsAppPicker({ id: appItem.id, name: appItem.name });
          });

          const removeBtn = doc.createElement("button");
          removeBtn.type = "button";
          removeBtn.className = "ql-mini-btn danger";
          removeBtn.textContent = "删除";
          removeBtn.addEventListener("click", () => {
            if (!bridge) return;
            void bridge.invoke("launcher:remove-app", { id: appItem.id });
          });

          actions.appendChild(replaceBtn);
          actions.appendChild(removeBtn);

          row.appendChild(iconWrap);
          row.appendChild(info);
          row.appendChild(actions);
          rows.push(row);
        });
        quickLaunchList.replaceChildren(...rows);
      }
    }
    for (const syncFn of customSelectSyncers) {
      syncFn();
    }

    const obs = settings.obsidianSync ?? getDefaultObsidianSync();
    const hasObsidianDir = obs.vaultDir.trim().length > 0;
    if (chkObsidianEnabled) {
      chkObsidianEnabled.checked = obs.enabled;
    }
    if (selObsidianMode) {
      selObsidianMode.value = obs.mode;
    }
    if (obsidianPathDisplay) {
      obsidianPathDisplay.textContent = hasObsidianDir
        ? obs.vaultDir
        : "未选择 Vault 同步目录";
      obsidianPathDisplay.setAttribute("title", hasObsidianDir ? obs.vaultDir : "");
    }
    if (btnSyncObsidianNow) {
      btnSyncObsidianNow.disabled = !hasObsidianDir;
    }
    if (btnOpenObsidianDir) {
      btnOpenObsidianDir.disabled = !hasObsidianDir;
    }
    if (obsidianSyncHint) {
      obsidianSyncHint.textContent =
        obsidianStatusOverride ??
        (hasObsidianDir ? (obs.enabled ? "自动同步已开启" : "已绑定目录") : "未绑定目录");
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

  function renderCustomFieldsDom(fields: readonly ReceiptCustomField[]): void {
    if (!customFieldsList) {
      return;
    }
    customFieldsList.innerHTML = "";
    for (const field of fields) {
      const row = doc.createElement("div");
      row.className = "cf-item";

      const chk = doc.createElement("input");
      chk.type = "checkbox";
      chk.className = "fmt-check";
      chk.checked = field.enabled;
      chk.addEventListener("change", () => {
        const current = currentSettings?.receiptFormat.customFields ?? [];
        const next = current.map((item) =>
          item.id === field.id ? { ...item, enabled: chk.checked } : item
        );
        applyOptimisticUpdate(
          (draft) => {
            draft.receiptFormat.customFields = next;
          },
          { receiptFormat: { customFields: next } }
        );
      });

      const textSpan = doc.createElement("span");
      textSpan.className = "cf-item-text";
      textSpan.textContent =
        field.label && field.value ? `${field.label}: ${field.value}` : field.label || field.value;

      const delBtn = doc.createElement("button");
      delBtn.type = "button";
      delBtn.className = "cf-item-del";
      delBtn.textContent = "✕";
      delBtn.title = "删除此字段";
      delBtn.addEventListener("click", () => {
        const current = currentSettings?.receiptFormat.customFields ?? [];
        const next = current.filter((item) => item.id !== field.id);
        applyOptimisticUpdate(
          (draft) => {
            draft.receiptFormat.customFields = next;
          },
          { receiptFormat: { customFields: next } }
        );
      });

      row.append(chk, textSpan, delBtn);
      customFieldsList.appendChild(row);
    }
  }

  function addCustomFieldFromInputs(): void {
    const label = (inpCustomFieldLabel?.value ?? "").trim().slice(0, 16);
    const value = (inpCustomFieldValue?.value ?? "").trim().slice(0, 32);
    if (label.length === 0 && value.length === 0) {
      return;
    }
    const current = currentSettings?.receiptFormat.customFields ?? [];
    if (current.length >= 5) {
      return;
    }
    const next: ReceiptCustomField[] = [
      ...current,
      {
        id: `cf-${Date.now().toString(36)}`,
        label,
        value,
        enabled: true,
      },
    ];
    if (inpCustomFieldLabel) inpCustomFieldLabel.value = "";
    if (inpCustomFieldValue) inpCustomFieldValue.value = "";
    applyOptimisticUpdate(
      (draft) => {
        draft.receiptFormat.customFields = next;
      },
      { receiptFormat: { customFields: next } }
    );
  }

  function syncHotkeyRecorderDom(settings: AppSettings | null = currentSettings): void {
    const captureHotkey = settings
      ? resolveEffectiveCaptureHotkey(settings)
      : DEFAULT_CAPTURE_HOTKEY;
    const noteHotkey = settings
      ? resolveEffectiveNoteHotkey(settings)
      : DEFAULT_NOTE_HOTKEY;
    const mailboxHotkey = settings
      ? resolveEffectiveMailboxHotkey(settings)
      : DEFAULT_MAILBOX_HOTKEY;

    if (btnRecordCaptureHotkey) {
      const isRec = recordingSlot === "capture";
      btnRecordCaptureHotkey.classList.toggle("recording", isRec);
      btnRecordCaptureHotkey.textContent = isRec
        ? "请按键 (Esc取消)…"
        : formatHotkeyLabel(captureHotkey);
    }
    if (btnRecordNoteHotkey) {
      const isRec = recordingSlot === "note";
      btnRecordNoteHotkey.classList.toggle("recording", isRec);
      btnRecordNoteHotkey.classList.toggle(
        "disabled-state",
        !isRec && noteHotkey === DISABLED_HOTKEY
      );
      btnRecordNoteHotkey.textContent = isRec
        ? "请按键 (Esc取消)…"
        : formatHotkeyLabel(noteHotkey);
    }
    if (btnRecordMailboxHotkey) {
      const isRec = recordingSlot === "mailbox";
      btnRecordMailboxHotkey.classList.toggle("recording", isRec);
      btnRecordMailboxHotkey.classList.toggle(
        "disabled-state",
        !isRec && mailboxHotkey === DISABLED_HOTKEY
      );
      btnRecordMailboxHotkey.textContent = isRec
        ? "请按键 (Esc取消)…"
        : formatHotkeyLabel(mailboxHotkey);
    }
    if (hotkeyRecordHint) {
      hotkeyRecordHint.classList.toggle("error", hotkeyHintIsError);
      if (hotkeyHintMessage) {
        hotkeyRecordHint.textContent = hotkeyHintMessage;
      } else if (recordingSlot !== null) {
        hotkeyRecordHint.textContent =
          "正在录制：请连续双击任意按键（如 Alt / Ctrl / Shift / 字母 / 数字 / Tab，按 Esc 取消）";
      } else {
        hotkeyRecordHint.textContent =
          "点击按钮录制：请连续双击任意按键（如 Alt / Ctrl / Shift / 字母 / 数字 / Tab）";
      }
    }
  }

  function stopHotkeyRecording(message: string | null = null, isError = false): void {
    recordingSlot = null;
    lastTapKey = null;
    lastTapAt = 0;
    hotkeyHintMessage = message;
    hotkeyHintIsError = isError;
    syncHotkeyRecorderDom();
  }

  function normalizeRecordableDoubleTapKey(event: KeyboardEvent): string | null {
    if (event.key === "Control" || event.code === "ControlLeft" || event.code === "ControlRight") {
      return "Ctrl";
    }
    if (event.key === "Alt" || event.code === "AltLeft" || event.code === "AltRight") {
      return "Alt";
    }
    if (event.key === "Shift" || event.code === "ShiftLeft" || event.code === "ShiftRight") {
      return "Shift";
    }
    if (event.key === "Meta" || event.code === "MetaLeft" || event.code === "MetaRight") {
      return "Meta";
    }
    // 普通键若同时按着修饰键，忽略组合键以免误录
    if (event.ctrlKey || event.altKey || event.metaKey) {
      return null;
    }
    const code = event.code || "";
    if (/^Key[A-Z]$/.test(code) || /^Digit[0-9]$/.test(code)) {
      return code;
    }
    if (code === "Tab" || code === "Space" || code === "Enter" || code === "Backspace") {
      return code;
    }
    return null;
  }

  function mapEventKeyToAccelKey(event: KeyboardEvent): string | null {
    const code = event.code || "";
    if (/^Key([A-Z])$/.test(code)) {
      return code.slice(3);
    }
    if (/^Digit([0-9])$/.test(code)) {
      return code.slice(5);
    }
    if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) {
      return code;
    }
    if (code === "Space") return "Space";
    if (code === "Tab") return "Tab";
    if (code === "Enter") return "Enter";
    if (code === "Backspace") return "Backspace";
    if (code === "Delete") return "Delete";
    if (code === "Insert") return "Insert";
    if (code === "Home") return "Home";
    if (code === "End") return "End";
    if (code === "PageUp") return "PageUp";
    if (code === "PageDown") return "PageDown";
    if (code === "ArrowUp") return "Up";
    if (code === "ArrowDown") return "Down";
    if (code === "ArrowLeft") return "Left";
    if (code === "ArrowRight") return "Right";
    if (code === "Backquote") return "`";
    if (code === "Minus") return "-";
    if (code === "Equal") return "=";
    if (code === "BracketLeft") return "[";
    if (code === "BracketRight") return "]";
    if (code === "Backslash") return "\\";
    if (code === "Semicolon") return ";";
    if (code === "Quote") return "'";
    if (code === "Comma") return ",";
    if (code === "Period") return ".";
    if (code === "Slash") return "/";

    const k = event.key || "";
    if (/^[a-zA-Z0-9]$/.test(k)) {
      return k.toUpperCase();
    }
    return null;
  }

  function commitRecordedHotkey(slot: HotkeyRecordSlot, hotkey: string): void {
    const allowDisabled = slot === "mailbox" || slot === "note";
    if (!isValidCustomHotkey(hotkey, allowDisabled)) {
      stopHotkeyRecording("⚠️ 快捷键格式不受支持，请重试", true);
      return;
    }
    const base = currentSettings;
    const captureCurrent = base
      ? resolveEffectiveCaptureHotkey(base)
      : DEFAULT_CAPTURE_HOTKEY;
    const noteCurrent = base ? resolveEffectiveNoteHotkey(base) : DEFAULT_NOTE_HOTKEY;
    const mailboxCurrent = base
      ? resolveEffectiveMailboxHotkey(base)
      : DEFAULT_MAILBOX_HOTKEY;
    const otherHotkeys =
      slot === "capture"
        ? [noteCurrent, mailboxCurrent]
        : slot === "note"
          ? [captureCurrent, mailboxCurrent]
          : [captureCurrent, noteCurrent];

    if (hotkey !== DISABLED_HOTKEY && otherHotkeys.includes(hotkey)) {
      stopHotkeyRecording("⚠️ 与另一个快捷键冲突，请换一个按键", true);
      return;
    }

    if (slot === "capture") {
      applyOptimisticUpdate(
        (draft) => {
          draft.captureHotkey = hotkey;
        },
        { captureHotkey: hotkey }
      );
    } else if (slot === "note") {
      applyOptimisticUpdate(
        (draft) => {
          draft.noteHotkey = hotkey;
        },
        { noteHotkey: hotkey }
      );
    } else {
      const legacyMod: MailboxHotkeyMod | undefined =
        hotkey === "DoubleAlt"
          ? "Alt"
          : hotkey === "DoubleShift"
            ? "Shift"
            : undefined;
      applyOptimisticUpdate(
        (draft) => {
          draft.mailboxCustomHotkey = hotkey;
          if (legacyMod) {
            draft.mailboxHotkey = legacyMod;
          }
        },
        legacyMod
          ? { mailboxCustomHotkey: hotkey, mailboxHotkey: legacyMod }
          : { mailboxCustomHotkey: hotkey }
      );
    }

    stopHotkeyRecording(`✓ 已保存：${formatHotkeyLabel(hotkey)}`, false);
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
      if (recordingSlot !== null) {
        event.preventDefault();
        event.stopPropagation();

        if (event.key === "Escape") {
          stopHotkeyRecording("已取消录制", false);
          return;
        }

        if (event.repeat) {
          return;
        }

        const tapKey = normalizeRecordableDoubleTapKey(event);
        if (tapKey) {
          const now = Date.now();
          if (lastTapKey === tapKey && now - lastTapAt <= 500) {
            commitRecordedHotkey(recordingSlot, `Double${tapKey}`);
          } else {
            lastTapKey = tapKey;
            lastTapAt = now;
          }
          return;
        }

        lastTapKey = null;
        lastTapAt = 0;
        hotkeyHintMessage = "⚠️ 请连续双击支持的按键（Alt / Ctrl / Shift / 字母 / 数字 / Tab，按 Esc 取消）";
        hotkeyHintIsError = true;
        syncHotkeyRecorderDom();
        return;
      }

      if (event.key === "Alt") {
        event.preventDefault();
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        void close();
      }
    });

    listen(btnRecordCaptureHotkey, "click", () => {
      if (recordingSlot === "capture") {
        stopHotkeyRecording(null, false);
        return;
      }
      recordingSlot = "capture";
      lastTapKey = null;
      lastTapAt = 0;
      hotkeyHintMessage = null;
      hotkeyHintIsError = false;
      syncHotkeyRecorderDom();
    });

    listen(btnResetCaptureHotkey, "click", () => {
      commitRecordedHotkey("capture", DEFAULT_CAPTURE_HOTKEY);
    });

    listen(btnRecordNoteHotkey, "click", () => {
      if (recordingSlot === "note") {
        stopHotkeyRecording(null, false);
        return;
      }
      recordingSlot = "note";
      lastTapKey = null;
      lastTapAt = 0;
      hotkeyHintMessage = null;
      hotkeyHintIsError = false;
      syncHotkeyRecorderDom();
    });

    listen(btnDisableNoteHotkey, "click", () => {
      commitRecordedHotkey("note", DISABLED_HOTKEY);
    });

    listen(btnRecordMailboxHotkey, "click", () => {
      if (recordingSlot === "mailbox") {
        stopHotkeyRecording(null, false);
        return;
      }
      recordingSlot = "mailbox";
      lastTapKey = null;
      lastTapAt = 0;
      hotkeyHintMessage = null;
      hotkeyHintIsError = false;
      syncHotkeyRecorderDom();
    });

    listen(btnDisableMailboxHotkey, "click", () => {
      commitRecordedHotkey("mailbox", DISABLED_HOTKEY);
    });

    listen(btnResetMailboxHotkey, "click", () => {
      commitRecordedHotkey("mailbox", DEFAULT_MAILBOX_HOTKEY);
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

    listen(btnAddCustomField, "click", () => {
      addCustomFieldFromInputs();
    });

    listen(inpCustomFieldValue, "keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        addCustomFieldFromInputs();
      }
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

    function enhanceSelectControl(selectEl: HTMLSelectElement | null): void {
      if (!selectEl || !selectEl.parentElement || typeof doc.createElement !== "function") {
        return;
      }
      const options = Array.from(selectEl.options ?? []);
      if (options.length === 0) {
        return;
      }
      selectEl.hidden = true;

      const wrap = doc.createElement("div");
      wrap.className = "custom-select-wrap";

      const trigger = doc.createElement("button");
      trigger.type = "button";
      trigger.className = "custom-select-trigger";
      const labelSpan = doc.createElement("span");
      const chevron = doc.createElement("span");
      chevron.className = "custom-select-chevron";
      chevron.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>`;
      trigger.append(labelSpan, chevron);

      const menu = doc.createElement("div");
      menu.className = "custom-select-menu";
      menu.hidden = true;

      const optBtns: Array<{ value: string; text: string; btn: HTMLButtonElement }> = [];
      for (const opt of options) {
        const btn = doc.createElement("button");
        btn.type = "button";
        btn.className = "custom-select-opt";
        btn.textContent = opt.textContent ?? opt.value;
        btn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          selectEl.value = opt.value;
          menu.hidden = true;
          wrap.classList.remove("open");
          syncUI();
          selectEl.dispatchEvent(new Event("change", { bubbles: true }));
        });
        menu.appendChild(btn);
        optBtns.push({ value: opt.value, text: opt.textContent ?? opt.value, btn });
      }

      const syncUI = (): void => {
        const current = optBtns.find((o) => o.value === selectEl.value) ?? optBtns[0];
        if (current) {
          labelSpan.textContent = current.text;
        }
        for (const item of optBtns) {
          item.btn.classList.toggle("selected", item.value === selectEl.value);
        }
      };

      trigger.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const willOpen = menu.hidden;
        doc.querySelectorAll(".custom-select-wrap.open").forEach((el) => {
          el.classList.remove("open");
          const m = el.querySelector(".custom-select-menu");
          if (m instanceof HTMLElement) m.hidden = true;
        });
        menu.hidden = !willOpen;
        wrap.classList.toggle("open", willOpen);
      });

      listen(doc, "click", () => {
        menu.hidden = true;
        wrap.classList.remove("open");
      });

      wrap.append(trigger, menu);
      selectEl.parentElement.insertBefore(wrap, selectEl.nextSibling);
      customSelectSyncers.push(syncUI);
      syncUI();
    }

    enhanceSelectControl(selIslandLinger);
    enhanceSelectControl(selQuickLaunchMax);
    enhanceSelectControl(selObsidianMode);

    listen(selQuickLaunchMax, "change", () => {
      if (!selQuickLaunchMax) {
        return;
      }
      const parsed = Number.parseInt(selQuickLaunchMax.value, 10);
      const maxVisible = Number.isFinite(parsed)
        ? Math.max(
            MIN_QUICK_LAUNCH_MAX_VISIBLE,
            Math.min(MAX_QUICK_LAUNCH_MAX_VISIBLE, parsed)
          )
        : DEFAULT_QUICK_LAUNCH_MAX_VISIBLE;
      applyOptimisticUpdate(
        (draft) => {
          const cur = draft.quickLaunch ?? getDefaultQuickLaunch();
          draft.quickLaunch = {
            maxVisible,
            items: cur.items,
          };
        },
        { quickLaunch: { maxVisible } }
      );
    });

    listen(btnAddQuickLaunchApp, "click", () => {
      if (settingsAppPicker && !settingsAppPicker.hidden && settingsPickerReplaceId === null) {
        settingsAppPicker.hidden = true;
        return;
      }
      openSettingsAppPicker(null);
    });

    listen(btnAddQuickLaunchFile, "click", () => {
      if (!bridge) {
        return;
      }
      void bridge.invoke("launcher:pick-app", { source: "settings" });
    });

    listen(settingsAppPickerSearch, "input", () => {
      renderSettingsAppPickerGrid();
    });

    listen(btnSettingsPickerRefresh, "click", () => {
      loadSettingsInstalledApps(true);
    });

    listen(btnSettingsPickerClose, "click", () => {
      if (settingsAppPicker) {
        settingsAppPicker.hidden = true;
        settingsPickerReplaceId = null;
      }
    });

    listen(selIslandLinger, "change", () => {
      if (!selIslandLinger) {
        return;
      }
      const parsed = Number.parseInt(selIslandLinger.value, 10);
      const islandLingerSeconds = Number.isFinite(parsed)
        ? Math.max(0, Math.min(30, parsed))
        : 5;
      applyOptimisticUpdate(
        (draft) => {
          draft.islandLingerSeconds = islandLingerSeconds;
        },
        { islandLingerSeconds }
      );
    });

    listen(chkHideTypewriter, "change", () => {
      if (!chkHideTypewriter) {
        return;
      }
      const hideTypewriter = chkHideTypewriter.checked;
      applyOptimisticUpdate(
        (draft) => {
          draft.hideTypewriter = hideTypewriter;
        },
        { hideTypewriter }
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

    listen(chkObsidianEnabled, "change", () => {
      if (!chkObsidianEnabled) {
        return;
      }
      const enabled = chkObsidianEnabled.checked;
      obsidianStatusOverride = null;
      applyOptimisticUpdate(
        (draft) => {
          draft.obsidianSync = {
            ...(draft.obsidianSync ?? getDefaultObsidianSync()),
            enabled,
          };
        },
        { obsidianSync: { enabled } }
      );
    });

    listen(selObsidianMode, "change", () => {
      if (!selObsidianMode) {
        return;
      }
      const mode = selObsidianMode.value;
      if (!isObsidianSyncMode(mode)) {
        return;
      }
      obsidianStatusOverride = null;
      applyOptimisticUpdate(
        (draft) => {
          draft.obsidianSync = {
            ...(draft.obsidianSync ?? getDefaultObsidianSync()),
            mode,
          };
        },
        { obsidianSync: { mode } }
      );
    });

    listen(btnPickObsidianDir, "click", () => {
      if (!bridge) {
        return;
      }
      void (async () => {
        await flushPendingBrandUpdate();
        try {
          const res = await bridge.invoke("obsidian:pick-dir", undefined);
          if (disposed) {
            return;
          }
          if (res.ok && res.vaultDir.length > 0) {
            obsidianStatusOverride = "已绑定目录，点立即同步可导出历史待办";
            if (currentSettings) {
              const next = cloneSettings(currentSettings);
              next.obsidianSync = {
                ...(next.obsidianSync ?? getDefaultObsidianSync()),
                vaultDir: res.vaultDir,
                enabled: true,
              };
              currentSettings = next;
              syncControlsFromSettings(next, inpBrand !== null && doc.activeElement === inpBrand);
            } else if (obsidianSyncHint) {
              obsidianSyncHint.textContent = obsidianStatusOverride;
            }
          } else if (!res.canceled && obsidianSyncHint) {
            obsidianStatusOverride = "目录不可写，请重新选择";
            obsidianSyncHint.textContent = obsidianStatusOverride;
          }
        } catch {
          // 静默兜底
        }
      })();
    });

    listen(btnSyncObsidianNow, "click", () => {
      if (!bridge) {
        return;
      }
      void (async () => {
        if (btnSyncObsidianNow) {
          btnSyncObsidianNow.disabled = true;
        }
        try {
          const res = await bridge.invoke("obsidian:sync-now", undefined);
          if (disposed) {
            return;
          }
          obsidianStatusOverride = res.ok
            ? `已同步 ${res.syncedCount} 张小票`
            : `同步失败：${res.error ?? "请检查目录权限"}`;
          if (obsidianSyncHint) {
            obsidianSyncHint.textContent = obsidianStatusOverride;
          }
        } catch {
          if (!disposed && obsidianSyncHint) {
            obsidianStatusOverride = "同步失败：未知错误";
            obsidianSyncHint.textContent = obsidianStatusOverride;
          }
        } finally {
          if (!disposed && btnSyncObsidianNow) {
            const hasDir =
              (currentSettings?.obsidianSync?.vaultDir ?? "").trim().length > 0;
            btnSyncObsidianNow.disabled = !hasDir;
          }
        }
      })();
    });

    listen(btnOpenObsidianDir, "click", () => {
      if (!bridge) {
        return;
      }
      void bridge.invoke("obsidian:open-dir", undefined).catch(() => undefined);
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

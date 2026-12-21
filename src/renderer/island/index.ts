// src/renderer/island/index.ts
import {
  DEFAULT_QUICK_LAUNCH_MAX_VISIBLE,
  extractHashtags,
  isNoteTicket,
  type AppStateSnapshot,
  type InstalledAppEntry,
  type QuickLaunchApp,
  type RollTabId,
  type TodoStatus,
  type TodoTicket,
} from "../../shared/domain";
import type { IpcEventMap, ReceiptBridge } from "../../shared/ipc-types";
import { createHitGuard } from "../common/hit-guard";
import type { LogoEyeExpression } from "../common/logo-eyes";
import {
  escapeHtml,
  renderReceiptMarkdown,
  toggleTaskLineAt,
} from "../common/markdown";
import { sfx } from "../common/sound";
import {
  DUE_PRESET_OPTIONS,
  DraftSaveScheduler,
  ImeSessionController,
  computeImeAnchorStyle,
  computeMarkdownEnterContinuation,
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

type IslandViewMode = "capture" | "inbox" | "notes" | "due";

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
  const rawNotesViewport = document.getElementById("notesViewport");
  const rawBtnInbox = document.getElementById("btnIslandInbox");
  const rawInboxBadge = document.getElementById("islandInboxBadge");
  const rawBtnNotes = document.getElementById("btnIslandNotes");
  const rawNotesBadge = document.getElementById("islandNotesBadge");
  const rawBtnSettings = document.getElementById("btnIslandSettings");
  const rawLauncherBar = document.getElementById("islandLauncherBar");
  const rawLauncherRow = document.getElementById("islandLauncherRow");
  const rawLauncherMenu = document.getElementById("islandLauncherMenu");
  const rawLauncherMenuName = document.getElementById("islandLauncherMenuName");
  const rawBtnLauncherReplace = document.getElementById("btnLauncherReplace");
  const rawBtnLauncherRemove = document.getElementById("btnLauncherRemove");
  const rawBtnLauncherMenuClose = document.getElementById("btnLauncherMenuClose");
  const rawAppPicker = document.getElementById("islandAppPicker");
  const rawAppPickerTitle = document.getElementById("appPickerTitle");
  const rawBtnAppPickerRefresh = document.getElementById("btnAppPickerRefresh");
  const rawBtnAppPickerClose = document.getElementById("btnAppPickerClose");
  const rawAppPickerSearch = document.getElementById("appPickerSearch");
  const rawAppPickerGrid = document.getElementById("appPickerGrid");
  const rawAppPickerCount = document.getElementById("appPickerCount");
  const rawBtnAppPickerBrowseFile = document.getElementById("btnAppPickerBrowseFile");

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
  const notesViewport = rawNotesViewport instanceof HTMLElement ? rawNotesViewport : null;
  const btnInbox = rawBtnInbox instanceof HTMLButtonElement ? rawBtnInbox : null;
  const inboxBadge = rawInboxBadge instanceof HTMLElement ? rawInboxBadge : null;
  const btnNotes = rawBtnNotes instanceof HTMLButtonElement ? rawBtnNotes : null;
  const notesBadge = rawNotesBadge instanceof HTMLElement ? rawNotesBadge : null;
  const btnSettings = rawBtnSettings instanceof HTMLButtonElement ? rawBtnSettings : null;
  const launcherBar = rawLauncherBar instanceof HTMLElement ? rawLauncherBar : null;
  const launcherRow = rawLauncherRow instanceof HTMLElement ? rawLauncherRow : null;
  const launcherMenu = rawLauncherMenu instanceof HTMLElement ? rawLauncherMenu : null;
  const launcherMenuName = rawLauncherMenuName instanceof HTMLElement ? rawLauncherMenuName : null;
  const btnLauncherReplace =
    rawBtnLauncherReplace instanceof HTMLButtonElement ? rawBtnLauncherReplace : null;
  const btnLauncherRemove =
    rawBtnLauncherRemove instanceof HTMLButtonElement ? rawBtnLauncherRemove : null;
  const btnLauncherMenuClose =
    rawBtnLauncherMenuClose instanceof HTMLButtonElement ? rawBtnLauncherMenuClose : null;
  const appPicker = rawAppPicker instanceof HTMLElement ? rawAppPicker : null;
  const appPickerTitle = rawAppPickerTitle instanceof HTMLElement ? rawAppPickerTitle : null;
  const btnAppPickerRefresh =
    rawBtnAppPickerRefresh instanceof HTMLButtonElement ? rawBtnAppPickerRefresh : null;
  const btnAppPickerClose =
    rawBtnAppPickerClose instanceof HTMLButtonElement ? rawBtnAppPickerClose : null;
  const appPickerSearch =
    typeof HTMLInputElement !== "undefined" && rawAppPickerSearch instanceof HTMLInputElement
      ? rawAppPickerSearch
      : null;
  const appPickerGrid = rawAppPickerGrid instanceof HTMLElement ? rawAppPickerGrid : null;
  const appPickerCount = rawAppPickerCount instanceof HTMLElement ? rawAppPickerCount : null;
  const btnAppPickerBrowseFile =
    rawBtnAppPickerBrowseFile instanceof HTMLButtonElement ? rawBtnAppPickerBrowseFile : null;

  const MONOGRAM_GRADIENTS = [
    "linear-gradient(135deg, #38bdf8, #6366f1)",
    "linear-gradient(135deg, #ff7a4d, #ff5b2e)",
    "linear-gradient(135deg, #34d399, #0ea5e9)",
    "linear-gradient(135deg, #a855f7, #ec4899)",
    "linear-gradient(135deg, #f59e0b, #ef4444)",
    "linear-gradient(135deg, #14b8a6, #3b82f6)",
  ] as const;

  function monogramGradientForName(name: string): string {
    let hash = 0;
    for (let i = 0; i < name.length; i += 1) {
      hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
    }
    return MONOGRAM_GRADIENTS[hash % MONOGRAM_GRADIENTS.length] ?? MONOGRAM_GRADIENTS[0];
  }

  let launcherMenuAppId: string | null = null;
  let launcherPickerOpen = false;
  let launcherPickerReplaceId: string | null = null;
  let launcherPickerLimit = 36;
  let installedAppsCache: InstalledAppEntry[] = [];
  let installedAppsLoading = false;
  let launcherNotice = "";
  let launcherNoticeTimer: number | null = null;
  let launcherBusy = false;

  function closeAppPicker(refocusIme = false): void {
    launcherPickerOpen = false;
    launcherPickerReplaceId = null;
    launcherPickerLimit = 36;
    if (appPicker) appPicker.hidden = true;
    if (appPickerSearch) appPickerSearch.value = "";
    if (refocusIme && controller.sessionOpen && viewMode === "capture") {
      imeInput.focus({ preventScroll: true });
    }
  }

  function renderAppPickerGrid(): void {
    if (!appPickerGrid || !appPickerCount) return;
    if (installedAppsLoading && installedAppsCache.length === 0) {
      const empty = document.createElement("div");
      empty.className = "app-picker-empty";
      empty.textContent = "正在扫描本机已安装应用与高清图标…";
      appPickerGrid.replaceChildren(empty);
      appPickerCount.textContent = "扫描中…";
      return;
    }
    const query = (appPickerSearch?.value ?? "").trim().toLowerCase();
    const filtered = query
      ? installedAppsCache.filter((item) => item.name.toLowerCase().includes(query))
      : installedAppsCache;

    appPickerCount.textContent = query
      ? `匹配 ${filtered.length} / ${installedAppsCache.length}`
      : `共 ${installedAppsCache.length} 个应用`;

    if (filtered.length === 0) {
      const empty = document.createElement("div");
      empty.className = "app-picker-empty";
      empty.textContent = query ? "未找到匹配的应用，可点击右下角从本地文件选择" : "未扫描到应用，请点击右下角从本地文件选择";
      appPickerGrid.replaceChildren(empty);
      return;
    }

    const existingNames = new Set(
      getQuickLaunchState().items.map((item) => item.name.trim().toLowerCase())
    );
    const visibleSlice = query ? filtered.slice(0, 60) : filtered.slice(0, launcherPickerLimit);
    const tiles: HTMLElement[] = [];
    for (const entry of visibleSlice) {
      const tile = document.createElement("button");
      tile.type = "button";
      const isAdded = existingNames.has(entry.name.trim().toLowerCase());
      tile.className = isAdded ? "app-picker-tile is-added" : "app-picker-tile";
      tile.title = isAdded ? `${entry.name}（已在快捷启动栏）` : entry.name;

      if (entry.iconDataUrl) {
        const img = document.createElement("img");
        img.className = "app-picker-tile-icon";
        img.src = entry.iconDataUrl;
        img.alt = "";
        tile.appendChild(img);
      } else {
        const glyph = document.createElement("span");
        glyph.className = "app-picker-tile-glyph";
        glyph.style.background = monogramGradientForName(entry.name);
        glyph.textContent = (entry.name.trim()[0] ?? "?").toUpperCase();
        tile.appendChild(glyph);
      }

      const label = document.createElement("span");
      label.className = "app-picker-tile-name";
      label.textContent = entry.name;
      tile.appendChild(label);

      tile.addEventListener("mousedown", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      });
      tile.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (!bridge || launcherBusy) return;
        launcherBusy = true;
        const replaceId = launcherPickerReplaceId;
        const reqPromise = replaceId
          ? bridge.invoke("launcher:replace-installed", { id: replaceId, installedId: entry.id })
          : bridge.invoke("launcher:add-installed", { installedId: entry.id });
        void reqPromise
          .then((res) => {
            if (res.ok && res.app) {
              sfx.space();
              launcherMenuAppId = null;
              closeAppPicker(true);
              showLauncherNotice(replaceId ? `已替换为 ${res.app.name}` : `已添加 ${res.app.name}`);
              render();
            } else if (res.reason === "MAX_LIMIT") {
              triggerIslandShake();
              showLauncherNotice("已达快捷启动数量上限");
            }
          })
          .catch(() => {
            triggerIslandShake();
          })
          .finally(() => {
            launcherBusy = false;
          });
      });
      tiles.push(tile);
    }
    if (!query && filtered.length > visibleSlice.length) {
      const moreBtn = document.createElement("button");
      moreBtn.type = "button";
      moreBtn.className = "app-picker-file-btn";
      moreBtn.style.gridColumn = "1 / -1";
      moreBtn.style.padding = "6px 10px";
      moreBtn.textContent = `显示更多应用（还有 ${filtered.length - visibleSlice.length} 个）`;
      moreBtn.addEventListener("mousedown", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      });
      moreBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        launcherPickerLimit += 48;
        renderAppPickerGrid();
      });
      tiles.push(moreBtn);
    }
    appPickerGrid.replaceChildren(...tiles);
  }

  function loadInstalledApps(refresh: boolean): void {
    if (!bridge || installedAppsLoading) return;
    installedAppsLoading = true;
    if (btnAppPickerRefresh) btnAppPickerRefresh.disabled = true;
    renderAppPickerGrid();
    void bridge
      .invoke("launcher:list-installed", { refresh })
      .then((res) => {
        if (res.ok && Array.isArray(res.apps)) {
          installedAppsCache = res.apps;
        }
      })
      .finally(() => {
        installedAppsLoading = false;
        if (btnAppPickerRefresh) btnAppPickerRefresh.disabled = false;
        if (launcherPickerOpen) {
          renderAppPickerGrid();
          hitGuard?.refreshRects();
        }
      });
  }

  function openAppPicker(replaceTarget: QuickLaunchApp | null): void {
    launcherPickerOpen = true;
    launcherPickerReplaceId = replaceTarget?.id ?? null;
    launcherMenuAppId = null;
    if (launcherMenu) launcherMenu.hidden = true;
    if (appPickerTitle) {
      appPickerTitle.textContent = replaceTarget ? `替换「${replaceTarget.name}」` : "选择要添加的应用";
    }
    if (appPickerSearch) {
      appPickerSearch.value = "";
    }
    renderLauncherBar(true);
    if (installedAppsCache.length === 0) {
      loadInstalledApps(false);
    } else {
      renderAppPickerGrid();
    }
    window.setTimeout(() => {
      if (launcherPickerOpen && appPickerSearch) {
        appPickerSearch.focus({ preventScroll: true });
      }
      hitGuard?.refreshRects();
    }, 20);
    // 等待 .dynamic-island 280ms 宽度展开动画结束后再次刷新命中矩形，确保第 4 列图标 100% 可点
    window.setTimeout(() => {
      if (launcherPickerOpen) {
        hitGuard?.refreshRects();
      }
    }, 320);
  }

  function showLauncherNotice(message: string, durationMs = 2600): void {
    launcherNotice = message;
    if (launcherNoticeTimer !== null) {
      window.clearTimeout(launcherNoticeTimer);
    }
    launcherNoticeTimer = window.setTimeout(() => {
      launcherNoticeTimer = null;
      launcherNotice = "";
      updateStatusText();
    }, durationMs);
    updateStatusText();
  }

  function getQuickLaunchState(): { maxVisible: number; items: QuickLaunchApp[] } {
    const cfg = latestSnapshot?.settings.quickLaunch;
    const maxVisible =
      typeof cfg?.maxVisible === "number" && Number.isFinite(cfg.maxVisible)
        ? Math.max(1, Math.min(10, Math.round(cfg.maxVisible)))
        : DEFAULT_QUICK_LAUNCH_MAX_VISIBLE;
    const items = Array.isArray(cfg?.items) ? cfg.items : [];
    return { maxVisible, items };
  }

  function renderLauncherBar(visible: boolean): void {
    if (!launcherBar || !launcherRow) {
      islandRoot.classList.remove("launcher-wide");
      return;
    }
    if (!visible) {
      launcherBar.hidden = true;
      if (launcherMenu) launcherMenu.hidden = true;
      launcherMenuAppId = null;
      closeAppPicker(false);
      islandRoot.classList.remove("launcher-wide");
      return;
    }

    const { maxVisible, items } = getQuickLaunchState();
    const shownItems = items.slice(0, maxVisible);
    const canAddMore = shownItems.length < maxVisible;
    const totalSlots = shownItems.length + (canAddMore ? 1 : 0);

    islandRoot.classList.toggle("launcher-wide", totalSlots >= 8 || launcherPickerOpen);
    launcherRow.dataset.dense = totalSlots >= 9 ? "1" : "0";
    launcherBar.hidden = false;

    const nodes: HTMLElement[] = [];

    for (const appItem of shownItems) {
      const wrap = document.createElement("div");
      wrap.className =
        launcherMenuAppId === appItem.id ? "launcher-slot-wrap is-selected" : "launcher-slot-wrap";

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className =
        launcherMenuAppId === appItem.id ? "launcher-slot is-selected" : "launcher-slot";
      btn.title = `${appItem.name}（点击启动 · 右键替换或删除）`;
      btn.setAttribute("aria-label", `启动 ${appItem.name}`);

      if (appItem.iconDataUrl) {
        const img = document.createElement("img");
        img.className = "launcher-slot-icon";
        img.src = appItem.iconDataUrl;
        img.alt = "";
        btn.appendChild(img);
      } else {
        const glyph = document.createElement("span");
        glyph.className = "launcher-slot-glyph";
        glyph.style.background = monogramGradientForName(appItem.name);
        glyph.textContent = (appItem.name.trim()[0] ?? "?").toUpperCase();
        btn.appendChild(glyph);
      }

      btn.addEventListener("mousedown", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      });

      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (!bridge || launcherBusy) return;
        launcherMenuAppId = null;
        if (launcherMenu) launcherMenu.hidden = true;
        launcherBusy = true;
        void bridge
          .invoke("launcher:launch", { id: appItem.id })
          .then((res) => {
            if (res.ok) {
              sfx.space();
            } else {
              triggerIslandShake();
              if (res.reason === "MISSING_TARGET") {
                launcherMenuAppId = appItem.id;
                showLauncherNotice("应用路径已失效，请替换或删除", 3600);
                render();
              } else {
                showLauncherNotice("启动应用失败", 2400);
              }
            }
          })
          .catch(() => {
            triggerIslandShake();
            showLauncherNotice("启动应用失败", 2400);
          })
          .finally(() => {
            launcherBusy = false;
          });
      });

      btn.addEventListener("contextmenu", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        launcherMenuAppId = launcherMenuAppId === appItem.id ? null : appItem.id;
        renderLauncherBar(true);
        hitGuard?.refreshRects();
      });

      const editDot = document.createElement("button");
      editDot.type = "button";
      editDot.className = "launcher-slot-edit";
      editDot.textContent = "⋯";
      editDot.title = "替换或删除";
      editDot.setAttribute("aria-label", `管理 ${appItem.name}`);
      editDot.addEventListener("mousedown", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      });
      editDot.addEventListener("click", (ev) => {
        ev.stopPropagation();
        launcherMenuAppId = launcherMenuAppId === appItem.id ? null : appItem.id;
        renderLauncherBar(true);
        hitGuard?.refreshRects();
      });

      wrap.appendChild(btn);
      wrap.appendChild(editDot);
      nodes.push(wrap);
    }

    if (canAddMore) {
      const addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.className = "launcher-slot launcher-add-btn";
      addBtn.textContent = "+";
      addBtn.title = "添加快捷启动软件";
      addBtn.setAttribute("aria-label", "添加快捷启动软件");
      addBtn.addEventListener("mousedown", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      });
      addBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (!bridge || launcherBusy) return;
        if (launcherPickerOpen && launcherPickerReplaceId === null) {
          closeAppPicker(true);
          renderLauncherBar(true);
          hitGuard?.refreshRects();
          return;
        }
        openAppPicker(null);
      });
      nodes.push(addBtn);

      if (shownItems.length === 0) {
        const hint = document.createElement("span");
        hint.className = "launcher-empty-hint";
        hint.textContent = "添加快捷启动软件";
        nodes.push(hint);
      }
    }

    launcherRow.replaceChildren(...nodes);

    if (launcherMenu && launcherMenuName) {
      const activeApp = shownItems.find((item) => item.id === launcherMenuAppId) ?? null;
      if (activeApp && !launcherPickerOpen) {
        launcherMenuName.textContent = activeApp.name;
        launcherMenu.hidden = false;
      } else {
        launcherMenuAppId = null;
        launcherMenu.hidden = true;
      }
    }

    if (appPicker) {
      appPicker.hidden = !launcherPickerOpen;
      if (launcherPickerOpen) {
        renderAppPickerGrid();
      }
    }
  }

  btnLauncherReplace?.addEventListener("mousedown", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
  });
  btnLauncherReplace?.addEventListener("click", (ev) => {
    ev.stopPropagation();
    const targetId = launcherMenuAppId;
    if (!bridge || !targetId || launcherBusy) return;
    const targetApp = getQuickLaunchState().items.find((item) => item.id === targetId) ?? null;
    if (!targetApp) return;
    openAppPicker(targetApp);
  });

  appPickerSearch?.addEventListener("input", () => {
    renderAppPickerGrid();
  });
  appPickerSearch?.addEventListener("keydown", (ev) => {
    ev.stopPropagation();
    if (ev.code === "Escape") {
      ev.preventDefault();
      closeAppPicker(true);
      renderLauncherBar(true);
      hitGuard?.refreshRects();
    }
  });
  btnAppPickerRefresh?.addEventListener("mousedown", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
  });
  btnAppPickerRefresh?.addEventListener("click", (ev) => {
    ev.stopPropagation();
    loadInstalledApps(true);
  });
  btnAppPickerClose?.addEventListener("mousedown", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
  });
  btnAppPickerClose?.addEventListener("click", (ev) => {
    ev.stopPropagation();
    closeAppPicker(true);
    renderLauncherBar(true);
    hitGuard?.refreshRects();
  });
  btnAppPickerBrowseFile?.addEventListener("mousedown", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
  });
  btnAppPickerBrowseFile?.addEventListener("click", (ev) => {
    ev.stopPropagation();
    if (!bridge || launcherBusy) return;
    const replaceId = launcherPickerReplaceId;
    launcherBusy = true;
    const reqPromise = replaceId
      ? bridge.invoke("launcher:replace-app", { id: replaceId, source: "island" })
      : bridge.invoke("launcher:pick-app", { source: "island" });
    void reqPromise
      .then((res) => {
        if (res.ok && res.app) {
          sfx.space();
          closeAppPicker(true);
          showLauncherNotice(replaceId ? `已替换为 ${res.app.name}` : `已添加 ${res.app.name}`);
          render();
        } else if (!res.canceled && res.reason === "MAX_LIMIT") {
          triggerIslandShake();
          showLauncherNotice("已达快捷启动数量上限");
        }
      })
      .catch(() => {
        triggerIslandShake();
      })
      .finally(() => {
        launcherBusy = false;
      });
  });

  btnLauncherRemove?.addEventListener("mousedown", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
  });
  btnLauncherRemove?.addEventListener("click", (ev) => {
    ev.stopPropagation();
    const targetId = launcherMenuAppId;
    if (!bridge || !targetId || launcherBusy) return;
    launcherBusy = true;
    void bridge
      .invoke("launcher:remove-app", { id: targetId })
      .then((res) => {
        if (res.ok) {
          sfx.deletePop();
          launcherMenuAppId = null;
          showLauncherNotice("已移除快捷启动");
          render();
        }
      })
      .finally(() => {
        launcherBusy = false;
      });
  });

  btnLauncherMenuClose?.addEventListener("mousedown", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
  });
  btnLauncherMenuClose?.addEventListener("click", (ev) => {
    ev.stopPropagation();
    launcherMenuAppId = null;
    renderLauncherBar(true);
    hitGuard?.refreshRects();
  });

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
  let notesSearchQuery = "";
  let isNotesSearchComposing = false;
  let activeNoteTag: string | null = null;
  let expandedPinnedId: string | null = null;
  let addingPinDraft = false;
  let editingPinLabelId: string | null = null;
  let addingCustomTag = false;
  type NotesUndoAction =
    | {
        readonly type: "note";
        readonly label: string;
        readonly ticket: TodoTicket;
      }
    | {
        readonly type: "tag";
        readonly label: string;
        readonly prevCustomTags: readonly string[];
        readonly prevActiveTag: string | null;
      };
  let pendingNotesUndo: NotesUndoAction | null = null;
  let notesUndoTimer: ReturnType<typeof setTimeout> | null = null;
  let copiedNoteId: string | null = null;
  let copiedTimer: ReturnType<typeof setTimeout> | null = null;
  let confirmingDeleteId: string | null = null;
  let calSelectedDate: Date | null = null;
  let wasTimePickerOpen = false;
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
    btnNotes?.classList.remove("inbox-catch");
  }

  function pulseInboxCatch(targetBtn: HTMLButtonElement | null = btnInbox): void {
    if (!targetBtn) return;
    targetBtn.classList.remove("inbox-catch");
    void targetBtn.offsetWidth;
    targetBtn.classList.add("inbox-catch");
    if (catchTimer !== null) clearTimeout(catchTimer);
    catchTimer = setTimeout(() => {
      catchTimer = null;
      targetBtn.classList.remove("inbox-catch");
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
      const draftKind = controller.draftKind;
      const submitTask = editingTicketId
        ? bridge.invoke("ticket:update", {
            ticketId: editingTicketId,
            markdownText: draftPayload.markdownText,
            kind: draftKind,
            dueAt: draftPayload.dueAt,
            dueLabel: draftPayload.dueLabel,
            recurrence: draftPayload.recurrence ?? null,
          })
        : bridge.invoke("ticket:create", {
            markdownText: draftPayload.markdownText,
            kind: draftKind,
            ...(draftPayload.pinned ? { pinned: true } : {}),
            ...(draftPayload.pinLabel ? { pinLabel: draftPayload.pinLabel } : {}),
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
                : draftKind === "note"
                  ? "TwiceTodo · 已存入灵感"
                  : "TwiceTodo · 已存入收件箱";
              pulseInboxCatch(draftKind === "note" ? btnNotes : btnInbox);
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
        viewMode === "inbox" ||
        viewMode === "notes" ||
        (controller.isPaperOpen && !paperHiddenByEsc);

      if (hasExpandedSheet && postSubmitCloseTimer === null) {
        if (preserveDraft && bridge) {
          void bridge.invoke("draft:save", draftPayload).catch(() => {});
        }
        submitGen += 1;
        const myGen = submitGen;
        cancelPostSubmitLinger();

        if (viewMode === "inbox" || viewMode === "notes") {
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
    "Shift+Tab 记灵感",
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
      state.draftKind === "todo" &&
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
    if (viewMode === "notes") {
      lastIdleFlipRendered = -1;
      const noteCount = (latestSnapshot?.tickets ?? []).filter((t) => isNoteTicket(t)).length;
      islandStatus.textContent = `TwiceTodo · 灵感闪念 (${noteCount})`;
      return;
    }
    const state = controller.getState();
    if (launcherNotice.length > 0 && (!state.isPaperOpen || paperHiddenByEsc) && !state.isComposing) {
      lastIdleFlipRendered = -1;
      islandStatus.textContent = launcherNotice;
      return;
    }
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
    const isNoteMode = state.draftKind === "note";
    const parts: string[] = [
      state.editingTicketId
        ? `TwiceTodo · 编辑${isNoteMode ? "灵感" : ""} ${state.displaySerial}`
        : state.isComposing
          ? isNoteMode
            ? "TwiceTodo · 灵感组字中"
            : "TwiceTodo · 组字中"
          : isNoteMode
            ? state.isPaperOpen
              ? "TwiceTodo · 灵感速记"
              : "TwiceTodo · 灵感模式 · 直接敲字"
            : state.isPaperOpen
              ? "TwiceTodo · 吐纸中"
              : "TwiceTodo · 敲字即吐纸",
    ];
    if (lastPhysicalLabel.length > 0 && state.isPaperOpen) {
      parts.push(`[${lastPhysicalLabel}]`);
    }
    if (!isNoteMode && state.draftDueLabel.length > 0) {
      parts.push(`⏰ ${state.draftDueLabel}`);
    }
    islandStatus.textContent = parts.join(" ");
  }

  function syncInboxBadge(): void {
    if (inboxBadge) {
      const count = latestSnapshot?.activeCount ?? 0;
      inboxBadge.textContent = String(count);
      inboxBadge.classList.toggle("empty", count === 0);
    }
    if (notesBadge) {
      const noteCount = (latestSnapshot?.tickets ?? []).filter((t) => isNoteTicket(t)).length;
      notesBadge.textContent = String(noteCount);
      notesBadge.classList.toggle("empty", noteCount === 0);
    }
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
    const tickets = (latestSnapshot?.tickets ?? []).filter((t) => !isNoteTicket(t));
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

  function renderNotes(): void {
    if (!notesViewport) return;
    const allNotes = (latestSnapshot?.tickets ?? [])
      .filter((t) => isNoteTicket(t))
      .sort((a, b) => b.updatedAt - a.updatedAt);

    const pinnedNotes = allNotes.filter((t) => Boolean(t.pinned));
    const regularNotes = allNotes.filter((t) => !t.pinned);

    if (expandedPinnedId && !pinnedNotes.some((n) => n.id === expandedPinnedId)) {
      expandedPinnedId = null;
    }
    if (editingPinLabelId && !pinnedNotes.some((n) => n.id === editingPinLabelId)) {
      editingPinLabelId = null;
    }

    const customTags = latestSnapshot?.settings.customNoteTags ?? [];
    const customTagKeySet = new Set(customTags.map((t) => t.toLowerCase()));
    const tagCounts = new Map<string, { label: string; count: number; isCustom: boolean }>();

    for (const tag of customTags) {
      const key = tag.toLowerCase();
      if (!tagCounts.has(key)) {
        tagCounts.set(key, { label: tag, count: 0, isCustom: true });
      }
    }
    for (const note of allNotes) {
      for (const tag of extractHashtags(note.markdownText)) {
        const key = tag.toLowerCase();
        const prev = tagCounts.get(key);
        if (prev) {
          prev.count += 1;
        } else {
          tagCounts.set(key, { label: tag, count: 1, isCustom: customTagKeySet.has(key) });
        }
      }
    }
    if (activeNoteTag && !tagCounts.has(activeNoteTag.toLowerCase())) {
      activeNoteTag = null;
    }

    const q = notesSearchQuery.trim().toLowerCase();
    const matchesFilter = (note: TodoTicket): boolean => {
      if (activeNoteTag) {
        const noteTags = extractHashtags(note.markdownText).map((t) => t.toLowerCase());
        if (!noteTags.includes(activeNoteTag.toLowerCase())) {
          return false;
        }
      }
      if (q.length > 0) {
        return (
          note.markdownText.toLowerCase().includes(q) ||
          (note.pinLabel ?? "").toLowerCase().includes(q) ||
          note.serial.toLowerCase().includes(q)
        );
      }
      return true;
    };

    const filteredPinned = pinnedNotes.filter(matchesFilter);
    const filteredRegular = regularNotes.filter(matchesFilter);

    const startNoteCapture = (options?: { pinned?: boolean; pinLabel?: string }): void => {
      cancelPostSubmitLinger();
      paperHiddenByEsc = false;
      confirmingDeleteId = null;
      addingPinDraft = false;
      addingCustomTag = false;
      editingPinLabelId = null;
      controller.setDraftKind("note");
      controller.setDraftPin(Boolean(options?.pinned), options?.pinLabel ?? "");
      if (activeNoteTag && controller.draftText.trim().length === 0) {
        const seed = `#${activeNoteTag} `;
        controller.handleTextInput(seed);
        imeInput.value = seed;
        imeInput.setSelectionRange(seed.length, seed.length);
      }
      viewMode = "capture";
      scheduleDraftSave();
      render();
      imeInput.focus({ preventScroll: true });
    };

    const saveCustomTags = (nextTags: string[]): void => {
      void bridge?.invoke("settings:update", {
        patch: { customNoteTags: nextTags },
      });
    };

    const clearNotesUndo = (): void => {
      if (notesUndoTimer !== null) {
        clearTimeout(notesUndoTimer);
        notesUndoTimer = null;
      }
      pendingNotesUndo = null;
    };

    const showNotesUndo = (action: NotesUndoAction): void => {
      clearNotesUndo();
      pendingNotesUndo = action;
      notesUndoTimer = setTimeout(() => {
        notesUndoTimer = null;
        pendingNotesUndo = null;
        if (viewMode === "notes") {
          renderNotes();
          hitGuard?.refreshRects();
        }
      }, 6000);
    };

    const executeNotesUndo = (): void => {
      const action = pendingNotesUndo;
      if (!action) return;
      clearNotesUndo();
      sfx.space();
      if (action.type === "tag") {
        activeNoteTag = action.prevActiveTag;
        saveCustomTags([...action.prevCustomTags]);
        renderNotes();
        hitGuard?.refreshRects();
        return;
      }
      const t = action.ticket;
      void bridge
        ?.invoke("ticket:create", {
          markdownText: t.markdownText,
          kind: "note",
          ...(t.pinned ? { pinned: true } : {}),
          ...(t.pinLabel ? { pinLabel: t.pinLabel } : {}),
          dueAt: null,
          dueLabel: "",
          reuseSerial: t.serial,
        })
        .then(() => {
          if (controller.sessionOpen && viewMode === "notes") {
            renderNotes();
            hitGuard?.refreshRects();
          }
        });
    };

    let sheet = notesViewport.querySelector<HTMLElement>(".notes-sheet");
    let dynamicBody = sheet?.querySelector<HTMLElement>(".notes-dynamic-body") ?? null;
    let searchInput = sheet?.querySelector<HTMLInputElement>(".notes-search-input") ?? null;

    if (!sheet || !dynamicBody || !searchInput) {
      sheet = document.createElement("div");
      sheet.className = "inbox-sheet notes-sheet";
      sheet.setAttribute("data-hit-solid", "");

      const toolbar = document.createElement("div");
      toolbar.className = "notes-toolbar";

      const searchWrap = document.createElement("div");
      searchWrap.className = "notes-search-wrap";
      searchInput = document.createElement("input");
      searchInput.type = "text";
      searchInput.className = "notes-search-input";
      searchInput.placeholder = "搜索灵感或 #标签…";
      searchInput.value = notesSearchQuery;
      const persistedInput = searchInput;
      persistedInput.addEventListener("mousedown", (ev) => {
        ev.stopPropagation();
      });
      persistedInput.addEventListener("compositionstart", () => {
        isNotesSearchComposing = true;
      });
      persistedInput.addEventListener("compositionend", () => {
        isNotesSearchComposing = false;
        notesSearchQuery = persistedInput.value;
        renderNotes();
      });
      persistedInput.addEventListener("keydown", (ev) => {
        ev.stopPropagation();
        if (ev.code === "Escape" && !isNotesSearchComposing && !ev.isComposing) {
          if (notesSearchQuery.length > 0 || persistedInput.value.length > 0) {
            notesSearchQuery = "";
            persistedInput.value = "";
            renderNotes();
          } else {
            imeInput.focus({ preventScroll: true });
          }
        }
      });
      persistedInput.addEventListener("input", (ev) => {
        const inputEv = ev as InputEvent;
        if (isNotesSearchComposing || inputEv.isComposing) {
          return;
        }
        notesSearchQuery = persistedInput.value;
        renderNotes();
      });
      searchWrap.appendChild(persistedInput);

      const newNoteBtn = document.createElement("button");
      newNoteBtn.type = "button";
      newNoteBtn.className = "notes-new-btn";
      newNoteBtn.textContent = "+ 记灵感";
      newNoteBtn.title = "开始记录一条新灵感";
      newNoteBtn.addEventListener("mousedown", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      });
      newNoteBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        startNoteCapture();
      });

      toolbar.append(searchWrap, newNoteBtn);
      dynamicBody = document.createElement("div");
      dynamicBody.className = "notes-dynamic-body";
      sheet.append(toolbar, dynamicBody);
      notesViewport.replaceChildren(sheet);
    } else if (
      !isNotesSearchComposing &&
      document.activeElement !== searchInput &&
      searchInput.value !== notesSearchQuery
    ) {
      searchInput.value = notesSearchQuery;
    }

    const dynamicChildren: HTMLElement[] = [];

    // 1. 顶部横向置顶胶囊条（Pin Dock）：省出全部竖向空间，点击胶囊展开详情，右侧 + 可自定义名称新建置顶
    const pinDock = document.createElement("div");
    pinDock.className = "notes-pin-dock";

    const pinLead = document.createElement("span");
    pinLead.className = "notes-pin-dock-label";
    pinLead.textContent = pinnedNotes.length > 0 ? `📌 置顶 ${pinnedNotes.length}` : "📌 置顶";
    pinDock.appendChild(pinLead);

    for (const pinnedNote of filteredPinned) {
      const isExpanded = expandedPinnedId === pinnedNote.id;
      const displayLabel =
        (pinnedNote.pinLabel && pinnedNote.pinLabel.trim().length > 0
          ? pinnedNote.pinLabel.trim()
          : firstLineTitle(pinnedNote.markdownText).slice(0, 12)) || pinnedNote.serial;

      const chipWrap = document.createElement("span");
      chipWrap.className = isExpanded ? "notes-pin-chip-wrap active" : "notes-pin-chip-wrap";

      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "notes-pin-chip-btn";
      chip.textContent = displayLabel;
      chip.title = `${displayLabel}（点击${isExpanded ? "收起" : "展开"}全文）`;
      chip.addEventListener("mousedown", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      });
      chip.addEventListener("click", (ev) => {
        ev.stopPropagation();
        confirmingDeleteId = null;
        editingPinLabelId = null;
        expandedPinnedId = isExpanded ? null : pinnedNote.id;
        renderNotes();
        hitGuard?.refreshRects();
      });

      const removePinBtn = document.createElement("button");
      removePinBtn.type = "button";
      removePinBtn.className = "notes-pin-remove-btn";
      removePinBtn.textContent = "×";
      removePinBtn.title = `删除置顶「${displayLabel}」（可撤销）`;
      removePinBtn.addEventListener("pointerdown", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      });
      removePinBtn.addEventListener("mousedown", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      });
      removePinBtn.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        cancelPostSubmitLinger();
        confirmingDeleteId = null;
        if (expandedPinnedId === pinnedNote.id) expandedPinnedId = null;
        if (editingPinLabelId === pinnedNote.id) editingPinLabelId = null;
        sfx.deletePop();
        showNotesUndo({
          type: "note",
          label: displayLabel,
          ticket: { ...pinnedNote },
        });
        void bridge?.invoke("ticket:delete", { ticketId: pinnedNote.id }).then(() => {
          if (controller.sessionOpen) {
            viewMode = "notes";
            render();
          }
        });
      });

      chipWrap.append(chip, removePinBtn);
      pinDock.appendChild(chipWrap);
    }

    if (addingPinDraft) {
      const pinForm = document.createElement("div");
      pinForm.className = "notes-inline-input-wrap";
      const pinInput = document.createElement("input");
      pinInput.type = "text";
      pinInput.className = "notes-inline-input";
      pinInput.placeholder = "置顶短名称，回车写内容…";
      pinInput.maxLength = 24;
      let pinComposing = false;
      pinInput.addEventListener("mousedown", (ev) => ev.stopPropagation());
      pinInput.addEventListener("compositionstart", () => {
        pinComposing = true;
      });
      pinInput.addEventListener("compositionend", () => {
        pinComposing = false;
      });
      pinInput.addEventListener("keydown", (ev) => {
        ev.stopPropagation();
        if (pinComposing || ev.isComposing) return;
        if (ev.code === "Enter" || ev.code === "NumpadEnter") {
          ev.preventDefault();
          const label = pinInput.value.trim();
          startNoteCapture({ pinned: true, pinLabel: label });
        } else if (ev.code === "Escape") {
          ev.preventDefault();
          addingPinDraft = false;
          renderNotes();
        }
      });
      const pinCancel = document.createElement("button");
      pinCancel.type = "button";
      pinCancel.className = "notes-inline-cancel";
      pinCancel.textContent = "×";
      pinCancel.title = "取消";
      pinCancel.addEventListener("mousedown", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      });
      pinCancel.addEventListener("click", (ev) => {
        ev.stopPropagation();
        addingPinDraft = false;
        renderNotes();
      });
      pinForm.append(pinInput, pinCancel);
      pinDock.appendChild(pinForm);
      queueMicrotask(() => {
        pinInput.focus({ preventScroll: true });
      });
    } else {
      const addPinBtn = document.createElement("button");
      addPinBtn.type = "button";
      addPinBtn.className = "notes-pin-add-btn";
      addPinBtn.textContent = "+";
      addPinBtn.title = "自定义名称并新建一条置顶灵感";
      addPinBtn.addEventListener("mousedown", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      });
      addPinBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        addingPinDraft = true;
        addingCustomTag = false;
        renderNotes();
        hitGuard?.refreshRects();
      });
      pinDock.appendChild(addPinBtn);
    }
    dynamicChildren.push(pinDock);

    // 若刚删除了胶囊/标签/灵感，显示 6 秒可撤销黑曜石提示条
    if (pendingNotesUndo) {
      const undoToast = document.createElement("div");
      undoToast.className = "notes-undo-toast";
      const msg = document.createElement("span");
      msg.className = "notes-undo-msg";
      msg.textContent =
        pendingNotesUndo.type === "tag"
          ? `已删除标签 #${pendingNotesUndo.label}`
          : `已删除「${pendingNotesUndo.label}」`;

      const actions = document.createElement("div");
      actions.className = "notes-undo-actions";

      const undoBtn = document.createElement("button");
      undoBtn.type = "button";
      undoBtn.className = "notes-undo-btn";
      undoBtn.textContent = "撤销";
      undoBtn.addEventListener("mousedown", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      });
      undoBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        executeNotesUndo();
      });

      const dismissBtn = document.createElement("button");
      dismissBtn.type = "button";
      dismissBtn.className = "notes-undo-dismiss";
      dismissBtn.textContent = "×";
      dismissBtn.title = "关闭提示";
      dismissBtn.addEventListener("mousedown", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      });
      dismissBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        clearNotesUndo();
        renderNotes();
        hitGuard?.refreshRects();
      });

      actions.append(undoBtn, dismissBtn);
      undoToast.append(msg, actions);
      dynamicChildren.push(undoToast);
    }

    // 2. 构建灵感卡片的复用渲染器（支持置顶展开预览卡片与普通列表卡片）
    const buildNoteCard = (note: TodoTicket, isPinnedPreview: boolean): HTMLElement => {
      const card = document.createElement("article");
      card.className = isPinnedPreview
        ? "inbox-card note-card is-pinned pin-preview-card"
        : "inbox-card note-card";

      const head = document.createElement("div");
      head.className = "inbox-card-head";

      const meta = document.createElement("div");
      meta.className = "inbox-card-meta";

      if (isPinnedPreview && editingPinLabelId === note.id) {
        const renameWrap = document.createElement("div");
        renameWrap.className = "notes-inline-input-wrap";
        const renameInput = document.createElement("input");
        renameInput.type = "text";
        renameInput.className = "notes-inline-input rename";
        renameInput.placeholder = "自定义置顶短名称";
        renameInput.maxLength = 24;
        renameInput.value = note.pinLabel ?? "";
        let renameComposing = false;
        const commitRename = (): void => {
          const nextLabel = renameInput.value.trim();
          editingPinLabelId = null;
          void bridge?.invoke("ticket:update-meta", {
            ticketId: note.id,
            pinLabel: nextLabel,
          });
          renderNotes();
        };
        renameInput.addEventListener("mousedown", (ev) => ev.stopPropagation());
        renameInput.addEventListener("compositionstart", () => {
          renameComposing = true;
        });
        renameInput.addEventListener("compositionend", () => {
          renameComposing = false;
        });
        renameInput.addEventListener("keydown", (ev) => {
          ev.stopPropagation();
          if (renameComposing || ev.isComposing) return;
          if (ev.code === "Enter" || ev.code === "NumpadEnter") {
            ev.preventDefault();
            commitRename();
          } else if (ev.code === "Escape") {
            ev.preventDefault();
            editingPinLabelId = null;
            renderNotes();
          }
        });
        const saveBtn = document.createElement("button");
        saveBtn.type = "button";
        saveBtn.className = "notes-inline-ok";
        saveBtn.textContent = "✓";
        saveBtn.title = "保存名称";
        saveBtn.addEventListener("mousedown", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
        });
        saveBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          commitRename();
        });
        renameWrap.append(renameInput, saveBtn);
        meta.appendChild(renameWrap);
        queueMicrotask(() => {
          renameInput.focus({ preventScroll: true });
          renameInput.select();
        });
      } else {
        const kindTag = document.createElement("span");
        kindTag.className = "note-kind-dot";
        kindTag.textContent = isPinnedPreview
          ? `📌 ${note.pinLabel || "置顶"}`
          : "💡";
        const timeSpan = document.createElement("span");
        timeSpan.textContent = formatShortTime(note.createdAt);
        meta.append(kindTag, timeSpan);
      }

      const ops = document.createElement("div");
      ops.className = "inbox-card-ops";

      if (confirmingDeleteId === note.id) {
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
          if (expandedPinnedId === note.id) expandedPinnedId = null;
          viewMode = "notes";
          sfx.deletePop();
          showNotesUndo({
            type: "note",
            label:
              (note.pinLabel && note.pinLabel.trim().length > 0
                ? note.pinLabel.trim()
                : firstLineTitle(note.markdownText).slice(0, 12)) || note.serial,
            ticket: { ...note },
          });
          void bridge?.invoke("ticket:delete", { ticketId: note.id }).then(() => {
            if (controller.sessionOpen) {
              viewMode = "notes";
              render();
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
          renderNotes();
        });

        confirmWrap.append(yesBtn, noBtn);
        ops.appendChild(confirmWrap);
      } else {
        if (isPinnedPreview) {
          const renameBtn = document.createElement("button");
          renameBtn.type = "button";
          renameBtn.className = "inbox-op-btn";
          renameBtn.title = "自定义置顶短名称";
          renameBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 7V4h16v3"/><path d="M9 20h6"/><path d="M12 4v16"/></svg>`;
          renameBtn.addEventListener("mousedown", (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
          });
          renameBtn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            editingPinLabelId = editingPinLabelId === note.id ? null : note.id;
            renderNotes();
          });
          ops.appendChild(renameBtn);
        }

        const pinBtn = document.createElement("button");
        pinBtn.type = "button";
        pinBtn.className = note.pinned ? "inbox-op-btn active-pin" : "inbox-op-btn";
        pinBtn.title = note.pinned ? "取消置顶" : "置顶到顶部胶囊条";
        pinBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>`;
        pinBtn.addEventListener("mousedown", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
        });
        pinBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          cancelPostSubmitLinger();
          sfx.space();
          if (note.pinned && expandedPinnedId === note.id) {
            expandedPinnedId = null;
          }
          void bridge?.invoke("ticket:update-meta", {
            ticketId: note.id,
            pinned: !note.pinned,
          });
        });

        const copyBtn = document.createElement("button");
        copyBtn.type = "button";
        copyBtn.className = copiedNoteId === note.id ? "inbox-op-btn copied" : "inbox-op-btn";
        copyBtn.title = copiedNoteId === note.id ? "已复制" : "复制全文";
        copyBtn.innerHTML =
          copiedNoteId === note.id
            ? `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><polyline points="20 6 9 17 4 12"/></svg>`
            : `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`;
        copyBtn.addEventListener("mousedown", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
        });
        copyBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          cancelPostSubmitLinger();
          sfx.space();
          if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
            void navigator.clipboard.writeText(note.markdownText).catch(() => {});
          }
          copiedNoteId = note.id;
          if (copiedTimer !== null) clearTimeout(copiedTimer);
          copiedTimer = setTimeout(() => {
            copiedTimer = null;
            copiedNoteId = null;
            if (viewMode === "notes") {
              renderNotes();
            }
          }, 1200);
          renderNotes();
        });

        const toTodoBtn = document.createElement("button");
        toTodoBtn.type = "button";
        toTodoBtn.className = "note-promote-pill";
        toTodoBtn.textContent = "→ 待办";
        toTodoBtn.title = "转为待办小票";
        toTodoBtn.addEventListener("mousedown", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
        });
        toTodoBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          cancelPostSubmitLinger();
          confirmingDeleteId = null;
          if (expandedPinnedId === note.id) expandedPinnedId = null;
          sfx.stamp();
          pulseInboxCatch(btnInbox);
          void bridge?.invoke("ticket:update-meta", {
            ticketId: note.id,
            kind: "todo",
            pinned: false,
          });
        });

        const editBtn = document.createElement("button");
        editBtn.type = "button";
        editBtn.className = "inbox-op-btn";
        editBtn.title = "编辑灵感";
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
          void bridge?.invoke("ticket:begin-edit", { ticketId: note.id });
          render();
          imeInput.focus({ preventScroll: true });
        });

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "inbox-op-btn danger";
        delBtn.title = "删除灵感";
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
          confirmingDeleteId = note.id;
          renderNotes();
          hitGuard?.refreshRects();
        });

        ops.append(pinBtn, copyBtn, editBtn, delBtn, toTodoBtn);

        if (isPinnedPreview) {
          const closePreviewBtn = document.createElement("button");
          closePreviewBtn.type = "button";
          closePreviewBtn.className = "inbox-op-btn";
          closePreviewBtn.title = "收起置顶详情";
          closePreviewBtn.textContent = "▴";
          closePreviewBtn.addEventListener("mousedown", (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
          });
          closePreviewBtn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            expandedPinnedId = null;
            editingPinLabelId = null;
            renderNotes();
            hitGuard?.refreshRects();
          });
          ops.appendChild(closePreviewBtn);
        }
      }

      head.append(meta, ops);

      const body = document.createElement("div");
      body.className = "inbox-card-body";
      body.innerHTML = renderReceiptMarkdown(note.markdownText, {
        interactiveTicketId: note.id,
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
            ticketId: note.id,
            lineIndex: idx,
          });
        }
      });

      card.append(head, body);
      return card;
    };

    // 3. #标签 筛选栏（始终展示，支持点击 + 自定义新标签，也支持删除自定义标签）
    const tagBar = document.createElement("div");
    tagBar.className = "notes-tag-bar";
    const allBtn = document.createElement("button");
    allBtn.type = "button";
    allBtn.className =
      activeNoteTag === null && expandedPinnedId === null
        ? "notes-tag-chip active"
        : "notes-tag-chip";
    allBtn.textContent = `全部 ${regularNotes.length}`;
    allBtn.addEventListener("mousedown", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
    });
    allBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      activeNoteTag = null;
      expandedPinnedId = null;
      editingPinLabelId = null;
      renderNotes();
      hitGuard?.refreshRects();
    });
    tagBar.appendChild(allBtn);

    for (const [, info] of tagCounts) {
      const chipWrap = document.createElement("span");
      const isActive =
        activeNoteTag !== null && activeNoteTag.toLowerCase() === info.label.toLowerCase();
      chipWrap.className = isActive ? "notes-tag-chip-wrap active" : "notes-tag-chip-wrap";

      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "notes-tag-chip-btn";
      chip.textContent = info.count > 0 ? `#${info.label} ${info.count}` : `#${info.label}`;
      chip.title = isActive
        ? `已筛选 #${info.label}（再次点击取消筛选）`
        : `只显示 #${info.label} 相关灵感`;
      chip.addEventListener("mousedown", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      });
      chip.addEventListener("click", (ev) => {
        ev.stopPropagation();
        expandedPinnedId = null;
        editingPinLabelId = null;
        activeNoteTag = isActive ? null : info.label;
        renderNotes();
        hitGuard?.refreshRects();
      });
      chipWrap.appendChild(chip);

      if (info.isCustom) {
        const removeBtn = document.createElement("button");
        removeBtn.type = "button";
        removeBtn.className = "notes-tag-remove-btn";
        removeBtn.textContent = "×";
        removeBtn.title = `移除自定义标签 #${info.label}`;
        removeBtn.addEventListener("mousedown", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
        });
        removeBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          const prevCustomTags = [...customTags];
          const prevActiveTag = activeNoteTag;
          const nextTags = customTags.filter(
            (t) => t.toLowerCase() !== info.label.toLowerCase()
          );
          if (activeNoteTag && activeNoteTag.toLowerCase() === info.label.toLowerCase()) {
            activeNoteTag = null;
          }
          sfx.deletePop();
          showNotesUndo({
            type: "tag",
            label: info.label,
            prevCustomTags,
            prevActiveTag,
          });
          saveCustomTags(nextTags);
          renderNotes();
          hitGuard?.refreshRects();
        });
        chipWrap.appendChild(removeBtn);
      }

      tagBar.appendChild(chipWrap);
    }

    if (addingCustomTag) {
      const tagForm = document.createElement("div");
      tagForm.className = "notes-inline-input-wrap";
      const tagInput = document.createElement("input");
      tagInput.type = "text";
      tagInput.className = "notes-inline-input tag";
      tagInput.placeholder = "新标签名，回车保存";
      tagInput.maxLength = 24;
      let tagComposing = false;
      const commitTag = (): void => {
        const cleaned = tagInput.value.trim().replace(/^#+/, "").trim();
        addingCustomTag = false;
        if (cleaned.length > 0) {
          const exists = customTags.some((t) => t.toLowerCase() === cleaned.toLowerCase());
          const nextTags = exists ? customTags : [...customTags, cleaned];
          activeNoteTag = cleaned;
          saveCustomTags(nextTags);
        }
        renderNotes();
      };
      tagInput.addEventListener("mousedown", (ev) => ev.stopPropagation());
      tagInput.addEventListener("compositionstart", () => {
        tagComposing = true;
      });
      tagInput.addEventListener("compositionend", () => {
        tagComposing = false;
      });
      tagInput.addEventListener("keydown", (ev) => {
        ev.stopPropagation();
        if (tagComposing || ev.isComposing) return;
        if (ev.code === "Enter" || ev.code === "NumpadEnter") {
          ev.preventDefault();
          commitTag();
        } else if (ev.code === "Escape") {
          ev.preventDefault();
          addingCustomTag = false;
          renderNotes();
        }
      });
      const tagCancel = document.createElement("button");
      tagCancel.type = "button";
      tagCancel.className = "notes-inline-cancel";
      tagCancel.textContent = "×";
      tagCancel.title = "取消";
      tagCancel.addEventListener("mousedown", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      });
      tagCancel.addEventListener("click", (ev) => {
        ev.stopPropagation();
        addingCustomTag = false;
        renderNotes();
      });
      tagForm.append(tagInput, tagCancel);
      tagBar.appendChild(tagForm);
      queueMicrotask(() => {
        tagInput.focus({ preventScroll: true });
      });
    } else {
      const addTagBtn = document.createElement("button");
      addTagBtn.type = "button";
      addTagBtn.className = "notes-tag-add-btn";
      addTagBtn.textContent = "+ 标签";
      addTagBtn.title = "添加自定义分类标签";
      addTagBtn.addEventListener("mousedown", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      });
      addTagBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        addingCustomTag = true;
        addingPinDraft = false;
        renderNotes();
        hitGuard?.refreshRects();
      });
      tagBar.appendChild(addTagBtn);
    }
    dynamicChildren.push(tagBar);

    // 4. 灵感主列表：选中某枚置顶胶囊时只聚焦展示该置顶灵感及相关灵感，再点一次恢复全部
    const list = document.createElement("div");
    list.className = "inbox-list notes-list";

    const selectedPinned = expandedPinnedId
      ? pinnedNotes.find((n) => n.id === expandedPinnedId) ?? null
      : null;

    if (selectedPinned) {
      list.appendChild(buildNoteCard(selectedPinned, true));
      const pinTags = new Set(
        extractHashtags(selectedPinned.markdownText).map((t) => t.toLowerCase())
      );
      const pinLabelKey = (selectedPinned.pinLabel ?? "").trim().toLowerCase();
      const relatedRegular = filteredRegular.filter((note) => {
        if (pinTags.size > 0) {
          const noteTags = extractHashtags(note.markdownText).map((t) => t.toLowerCase());
          if (noteTags.some((t) => pinTags.has(t))) return true;
        }
        if (pinLabelKey.length > 0 && note.markdownText.toLowerCase().includes(pinLabelKey)) {
          return true;
        }
        return false;
      });
      if (relatedRegular.length > 0) {
        const relLabel = document.createElement("div");
        relLabel.className = "notes-related-divider";
        relLabel.textContent = `相关灵感 (${relatedRegular.length})`;
        list.appendChild(relLabel);
        for (const note of relatedRegular) {
          list.appendChild(buildNoteCard(note, false));
        }
      }
    } else if (filteredRegular.length === 0) {
      const empty = document.createElement("div");
      empty.className = "inbox-empty";
      empty.innerHTML = `<img src="../common/brand-icon.png" class="empty-brand-img" alt="TwiceTodo"><span>${
        regularNotes.length === 0 && pinnedNotes.length > 0
          ? "当前灵感都在上方「置顶胶囊条」中 · 点击胶囊筛选查看或点「+ 记灵感」"
          : allNotes.length === 0
            ? "暂无灵感闪念 · 点「+ 记灵感」或按 Shift+Tab 切换记录"
            : filteredPinned.length > 0
              ? "匹配项在上方置顶胶囊中 · 点击胶囊查看"
              : "没有匹配的灵感 · 换个关键词或标签试试"
      }</span>`;
      list.appendChild(empty);
    } else {
      for (const note of filteredRegular) {
        list.appendChild(buildNoteCard(note, false));
      }
    }

    dynamicChildren.push(list);
    dynamicBody.replaceChildren(...dynamicChildren);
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
      isPaperOpenNow || (state.sessionOpen && (viewMode === "inbox" || viewMode === "notes"))
    );

    if (topBar) topBar.hidden = isDueVisible;
    if (dueBar) dueBar.hidden = !isDueVisible;
    if (btnInbox) btnInbox.classList.toggle("active", viewMode === "inbox");
    if (btnNotes) btnNotes.classList.toggle("active", viewMode === "notes");

    const showLauncherBar =
      state.sessionOpen && viewMode === "capture" && !isPaperOpenNow && !isDueVisible;
    renderLauncherBar(showLauncherBar);

    syncInboxBadge();
    updateStatusText();
    syncIslandFaceMood();

    if (isDueVisible && activeDueTicket) {
      collapseFeeder();
      if (inboxViewport) inboxViewport.hidden = true;
      if (notesViewport) notesViewport.hidden = true;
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
      if (notesViewport) notesViewport.hidden = true;
      if (inboxViewport) {
        inboxViewport.hidden = false;
        renderInbox();
      }
      syncImeAnchor();
      hitGuard?.refreshRects();
      return;
    }

    if (state.sessionOpen && viewMode === "notes") {
      collapseFeeder();
      if (inboxViewport) inboxViewport.hidden = true;
      if (notesViewport) {
        notesViewport.hidden = false;
        renderNotes();
      }
      syncImeAnchor();
      hitGuard?.refreshRects();
      return;
    }

    if (inboxViewport) inboxViewport.hidden = true;
    if (notesViewport) notesViewport.hidden = true;

    if (!state.sessionOpen || !state.isPaperOpen || paperHiddenByEsc) {
      collapseFeeder();
      syncImeAnchor();
      hitGuard?.refreshRects();
      return;
    }

    feederViewport.classList.add("open");

    const isNoteDraft = state.draftKind === "note";
    const paper = document.createElement("article");
    paper.className = isNoteDraft ? "rcp-paper is-note" : "rcp-paper";
    paper.setAttribute("data-hit-solid", "");

    const meta = document.createElement("div");
    meta.className = "rcp-meta";

    const metaLeft = document.createElement("div");
    metaLeft.className = "rcp-meta-left";
    const serialSpan = document.createElement("span");
    serialSpan.textContent = controller.getDisplaySerial();

    const kindSwitch = document.createElement("div");
    kindSwitch.className = "rcp-kind-switch";
    kindSwitch.title = "切换待办 / 灵感（快捷键 Shift+Tab 或 Alt+M）";

    const todoTabBtn = document.createElement("button");
    todoTabBtn.type = "button";
    todoTabBtn.className = !isNoteDraft ? "rcp-kind-btn active-todo" : "rcp-kind-btn";
    todoTabBtn.textContent = "待办";
    todoTabBtn.addEventListener("mousedown", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
    });
    todoTabBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (controller.draftKind !== "todo") {
        controller.setDraftKind("todo");
        sfx.space();
        scheduleDraftSave();
        render();
        imeInput.focus({ preventScroll: true });
      }
    });

    const noteTabBtn = document.createElement("button");
    noteTabBtn.type = "button";
    noteTabBtn.className = isNoteDraft ? "rcp-kind-btn active-note" : "rcp-kind-btn";
    noteTabBtn.textContent = "灵感";
    noteTabBtn.addEventListener("mousedown", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
    });
    noteTabBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (controller.draftKind !== "note") {
        controller.setDraftKind("note");
        sfx.space();
        scheduleDraftSave();
        render();
        imeInput.focus({ preventScroll: true });
      }
    });

    kindSwitch.append(todoTabBtn, noteTabBtn);
    metaLeft.append(serialSpan, kindSwitch);

    if (isNoteDraft) {
      const noteBadge = document.createElement("span");
      noteBadge.className = "rcp-note-chip";
      noteBadge.textContent = controller.draftPinned
        ? `📌 ${controller.draftPinLabel || "置顶灵感"}`
        : "💡 闪念无角标";
      meta.append(metaLeft, noteBadge);
    } else {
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
      meta.append(metaLeft, dueBtn);
    }
    paper.appendChild(meta);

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
      interactiveTicketId: state.editingTicketId ?? "__draft__",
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
      const current = controller.getState();
      if (current.isComposing || current.composingText.length > 0) {
        return;
      }
      const idx = Number.parseInt(taskEl.dataset.toggleLine ?? "", 10);
      if (!Number.isInteger(idx) || idx < 0) return;
      const res = toggleTaskLineAt(current.draftText, idx);
      if (!res.changed) return;
      const prevCaret = getCurrentCaretOffset(current.draftText.length);
      controller.handleTextInput(res.nextText);
      imeInput.value = res.nextText;
      const nextCaret = Math.min(prevCaret, res.nextText.length);
      imeInput.focus({ preventScroll: true });
      if (typeof imeInput.setSelectionRange === "function") {
        imeInput.setSelectionRange(nextCaret, nextCaret);
      }
      sfx.space();
      scheduleDraftSave();
      render();
    });
    paper.appendChild(body);

    if (!isNoteDraft && state.timePickerOpen) {
      const timeBar = document.createElement("div");
      timeBar.className = "rcp-timebar";

      const nowTs = Date.now();
      const baseDate =
        calSelectedDate ??
        new Date(controller.getDraftPayload().dueAt ?? nowTs + 30 * 60_000);
      if (!calSelectedDate) {
        calSelectedDate = new Date(baseDate.getTime());
        calViewYear = baseDate.getFullYear();
        calViewMonth = baseDate.getMonth();
      }
      const selDate = calSelectedDate;

      const calBox = document.createElement("div");
      calBox.className = wasTimePickerOpen ? "rcp-cal" : "rcp-cal is-entering";

      const calHead = document.createElement("div");
      calHead.className = "rcp-cal-head";

      const calMonthWrap = document.createElement("div");
      calMonthWrap.className = "rcp-cal-month-wrap";

      const prevBtn = document.createElement("button");
      prevBtn.type = "button";
      prevBtn.className = "rcp-cal-nav";
      prevBtn.textContent = "‹";
      prevBtn.setAttribute("aria-label", "上个月");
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
      monthTitle.className = "rcp-cal-month";
      monthTitle.textContent = `${calViewYear}年 ${calViewMonth + 1}月`;

      const nextBtn = document.createElement("button");
      nextBtn.type = "button";
      nextBtn.className = "rcp-cal-nav";
      nextBtn.textContent = "›";
      nextBtn.setAttribute("aria-label", "下个月");
      nextBtn.addEventListener("mousedown", (ev) => ev.preventDefault());
      nextBtn.addEventListener("click", () => {
        calViewMonth += 1;
        if (calViewMonth > 11) {
          calViewMonth = 0;
          calViewYear += 1;
        }
        render();
      });
      calMonthWrap.append(prevBtn, monthTitle, nextBtn);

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
      colonSpan.className = "rcp-time-colon";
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
      calHead.append(calMonthWrap, steppers);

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
      recBox.append(recQuicks, recDays);

      const presetRow = document.createElement("div");
      presetRow.className = "rcp-presets-row";
      DUE_PRESET_OPTIONS.forEach((option, index) => {
        const chip = document.createElement("button");
        chip.type = "button";
        const isHighlighted = index === state.timePickerIndex;
        chip.className = isHighlighted
          ? "rcp-time-chip active"
          : "rcp-time-chip";
        chip.dataset.presetId = option.id;
        chip.setAttribute("aria-pressed", isHighlighted ? "true" : "false");
        chip.textContent = `${option.keyHint} ${getDuePresetDisplayLabel(option, nowTs)}`;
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
        presetRow.appendChild(chip);
      });

      const calFoot = document.createElement("div");
      calFoot.className = "rcp-cal-foot";

      const hint = document.createElement("span");
      hint.className = "rcp-timebar-hint";
      const hhmmPreview = `${pad2(selDate.getHours())}:${pad2(selDate.getMinutes())}`;
      if (isDaily) {
        hint.textContent = `↻ 每天 ${hhmmPreview}`;
      } else if (isWorkdays) {
        hint.textContent = `↻ 工作日 ${hhmmPreview}`;
      } else if (calSelectedWeekdays.length > 0) {
        const labels = wkItems
          .filter((wk) => calSelectedWeekdays.includes(wk.day))
          .map((wk) => `周${wk.label}`)
          .join(" ");
        hint.textContent = `↻ ${labels} ${hhmmPreview}`;
      } else {
        hint.textContent = "Enter 确认 · 1–4 快捷";
      }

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
      calFoot.append(hint, calActions);
      calBox.append(calHead, calGrid, recBox, presetRow, calFoot);
      timeBar.appendChild(calBox);
      paper.appendChild(timeBar);
    }
    wasTimePickerOpen = !isNoteDraft && state.timePickerOpen;

    const footer = document.createElement("div");
    footer.className = "rcp-footer";
    const hintSpan = document.createElement("span");
    hintSpan.textContent = isNoteDraft
      ? "Shift+Tab 切待办 · #标签归类 · Esc 收起"
      : "Tab 提醒 · Shift+Tab 灵感 · Esc 收起";
    const submitBtn = document.createElement("button");
    submitBtn.type = "button";
    submitBtn.className = isNoteDraft ? "rcp-submit-btn is-note" : "rcp-submit-btn";
    submitBtn.textContent = state.editingTicketId
      ? "保存修改 · Ctrl+↵"
      : isNoteDraft
        ? "存入灵感 · Ctrl+↵"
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
    confirmingDeleteId = null;
    viewMode = viewMode === "inbox" ? "capture" : "inbox";
    render();
    if (viewMode === "capture") {
      imeInput.focus({ preventScroll: true });
    }
  });

  btnNotes?.addEventListener("mousedown", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
  });
  btnNotes?.addEventListener("click", (ev) => {
    ev.stopPropagation();
    cancelPostSubmitLinger();
    confirmingDeleteId = null;
    viewMode = viewMode === "notes" ? "capture" : "notes";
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
    if (target instanceof HTMLElement && target.closest("button, input, .inbox-sheet, .island-app-picker")) {
      return;
    }
    ev.preventDefault();
    if (viewMode === "inbox" || viewMode === "notes") {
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
    if (ev.code === "Escape" && launcherPickerOpen) {
      ev.preventDefault();
      closeAppPicker(true);
      renderLauncherBar(true);
      hitGuard?.refreshRects();
      return;
    }
    if (ev.code === "Escape" && launcherMenuAppId !== null) {
      ev.preventDefault();
      launcherMenuAppId = null;
      renderLauncherBar(true);
      hitGuard?.refreshRects();
      return;
    }
    if (ev.code !== "Escape") {
      cancelPostSubmitLinger();
      paperHiddenByEsc = false;
    }
    if ((viewMode === "inbox" || viewMode === "notes") && ev.code !== "Escape" && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
      if (viewMode === "notes") {
        controller.setDraftKind("note");
      }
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

    const isPlainEnter =
      !result.preventDefault &&
      !result.isComposing &&
      !controller.isComposing &&
      (ev.code === "Enter" || ev.code === "NumpadEnter") &&
      !ev.ctrlKey &&
      !ev.metaKey &&
      !ev.altKey &&
      !ev.shiftKey;
    if (isPlainEnter) {
      const selStart =
        typeof imeInput.selectionStart === "number"
          ? imeInput.selectionStart
          : imeInput.value.length;
      const selEnd =
        typeof imeInput.selectionEnd === "number" ? imeInput.selectionEnd : selStart;
      const continued = computeMarkdownEnterContinuation(imeInput.value, selStart, selEnd);
      if (continued !== null) {
        ev.preventDefault();
        imeInput.value = continued.nextText;
        imeInput.setSelectionRange(continued.nextCaret, continued.nextCaret);
        controller.handleTextInput(continued.nextText);
        scheduleDraftSave();
      }
    }

    if (ev.code.length > 0) {
      pulseIslandEq();
    }

    if (result.handledAction === "select-due-preset" || result.handledAction === "toggle-kind") {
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
      result.handledAction === "toggle-kind" ||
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
    if (viewMode === "inbox" || viewMode === "notes") {
      if (viewMode === "notes") {
        controller.setDraftKind("note");
      }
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
    if (viewMode === "inbox" || viewMode === "notes") {
      if (viewMode === "notes") {
        controller.setDraftKind("note");
      }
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
  bridge?.on("session:visibility", ({ open, focusIme, initialKind }) => {
    compositionStartOffset = null;
    cancelCaretNavRaf();
    controller.setSessionOpen(open);
    clearRefocusTimer();
    if (open) {
      if (initialKind === "note" && !controller.editingTicketId) {
        controller.setDraftKind("note");
      }
      if (collapseAnimTimer !== null) {
        clearTimeout(collapseAnimTimer);
        collapseAnimTimer = null;
      }
      if (enterAnimTimer !== null) {
        clearTimeout(enterAnimTimer);
        enterAnimTimer = null;
      }
      islandRoot.classList.remove("is-collapsing", "is-entering");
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
      void islandRoot.offsetWidth;
      islandRoot.classList.add("is-entering");
      const enterDurationMs = islandRoot.classList.contains("has-sheet") ? 280 : 440;
      enterAnimTimer = setTimeout(() => {
        enterAnimTimer = null;
        islandRoot.classList.remove("is-entering");
        hitGuard?.refreshRects();
      }, enterDurationMs);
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
    renderLauncherBar(false);
    if (inboxViewport) inboxViewport.hidden = true;
    if (notesViewport) notesViewport.hidden = true;
    const wasVisible = islandRoot.classList.contains("is-open");
    islandRoot.classList.remove("is-open", "has-sheet", "launcher-wide");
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
    if (!controller.sessionOpen || viewMode !== "capture" || launcherPickerOpen) {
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
    if (copiedTimer !== null) clearTimeout(copiedTimer);
    if (launcherNoticeTimer !== null) clearTimeout(launcherNoticeTimer);
    if (notesUndoTimer !== null) clearTimeout(notesUndoTimer);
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

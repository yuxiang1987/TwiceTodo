// src/renderer/mailbox/index.ts
import {
  ROLL_TAB_IDS,
  type AppStateSnapshot,
  type MailboxDockAnchor,
  type ReceiptFormatConfig,
  type RollTabId,
  type TodoStatus,
  type TodoTicket,
} from "../../shared/domain";
import type { ReceiptBridge } from "../../shared/ipc-types";
import { createHitGuard } from "../common/hit-guard";
import { renderReceiptMarkdown } from "../common/markdown";
import {
  computeRollTabCounts,
  filterTicketsByRollTab,
  renderContinuousRoll,
  type RenderRollOptions,
} from "../common/receipt-view";
import {
  CRUMPLE_DURATION_MS,
  CRUMPLE_TARGET_DIAMETER_PX,
  DUE_RING_DURATION_MS,
  DUE_SPIT_DURATION_MS,
  STAMP_HOLD_TOTAL_MS,
  TOSS_FLIGHT_DURATION_MS,
  animateTossToTarget,
  runCrumpleAnimation,
} from "../common/paper-fx";
import { sfx } from "../common/sound";
import {
  DEFAULT_ROLL_MAX_HEIGHT_PX,
  DRAG_THRESHOLD_PX,
  MIN_ROLL_HEIGHT_PX,
  RollStepperController,
  computeInitialRollTranslateY,
} from "./roll-controller";
import {
  StampTransitionController,
  shouldDelayStampToDone,
} from "./stamp-transition";
import {
  ORB_BOUNCE_MS,
  SWALLOW_ANIM_MS,
  StagingQueueController,
  formatCountdownLabel,
  type StagingCardState,
} from "./staging-controller";
import { resolveRobotFaceState } from "./robot-face";

interface StagingCardDom {
  readonly root: HTMLDivElement;
  readonly serialEl: HTMLSpanElement;
  readonly dueEl: HTMLSpanElement;
  readonly bodyEl: HTMLDivElement;
  readonly confirmTextEl: HTMLSpanElement;
  readonly undoBtnEl: HTMLButtonElement;
  readonly progressFillEl: HTMLDivElement;
}

interface DueCardDom {
  readonly root: HTMLDivElement;
  readonly paperEl: HTMLElement;
  readonly serialEl: HTMLSpanElement;
  readonly bodyEl: HTMLDivElement;
  readonly extraHintEl: HTMLDivElement;
  readonly actionsEl: HTMLDivElement;
  readonly completeBtnEl: HTMLButtonElement;
  readonly snoozeBtnEl: HTMLButtonElement;
}

const VALID_ROLL_TAB_SET = new Set<string>(ROLL_TAB_IDS);

/** 首次展开长卷前等待出纸轴展宽到位的防穿帮延迟（匹配 140ms basket 展开过渡） */
export const ROLL_OPEN_BASKET_DELAY_MS = 90;

function isRollTabId(value: string | undefined): value is RollTabId {
  return typeof value === "string" && VALID_ROLL_TAB_SET.has(value);
}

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

/**
 * 若当前已展开的状态下拉菜单被滚动视口底边或顶边裁切，自动微调 scrollTop 使其完整露出（预留 8px 呼吸边距）。
 */
export function ensureOpenStatusMenuVisible(
  rollScroll: HTMLElement | null,
  continuousPaper: HTMLElement | null
): boolean {
  if (!rollScroll || !continuousPaper) {
    return false;
  }
  const openMenu = continuousPaper.querySelector(".seg-status-menu.open");
  if (!openMenu) {
    return false;
  }
  const menuRect = openMenu.getBoundingClientRect();
  const scrollRect = rollScroll.getBoundingClientRect();
  if (menuRect.height <= 0 || scrollRect.height <= 0) {
    return false;
  }
  if (menuRect.bottom > scrollRect.bottom) {
    rollScroll.scrollTop += Math.ceil(menuRect.bottom - scrollRect.bottom + 8);
    return true;
  }
  if (menuRect.top < scrollRect.top) {
    rollScroll.scrollTop = Math.max(
      0,
      rollScroll.scrollTop - Math.ceil(scrollRect.top - menuRect.top + 8)
    );
    return true;
  }
  return false;
}

export function mountMailboxWindow(): void {
  const bridge: ReceiptBridge | undefined =
    typeof window !== "undefined" ? window.receiptBridge : undefined;

  const rawMailboxRoot = document.getElementById("mailboxRoot");
  const rawMailboxUnit = document.getElementById("mailboxUnit");
  const rawOrbBadge = document.getElementById("orbBadge");
  const rawStagingZone = document.getElementById("stagingZone");
  const rawGearBtn = document.getElementById("mbGearBtn");
  const rawHistoryBasket = document.getElementById("mbHistoryBasket");
  const rawRollStage = document.getElementById("mbRollStage");
  const rawRollMover = document.getElementById("mbRollMover");
  const rawRollScroll = document.getElementById("mbRollScroll");
  const rawPaperLeftTabs = document.getElementById("paperLeftTabs");
  const rawContinuousPaper = document.getElementById("continuousPaper");
  const rawRobotMarqueeA = document.getElementById("robotMarqueeA");
  const rawRobotMarqueeB = document.getElementById("robotMarqueeB");

  document.documentElement.dataset.window = "mailbox";

  if (
    !(rawMailboxRoot instanceof HTMLElement) ||
    !(rawMailboxUnit instanceof HTMLElement) ||
    !(rawOrbBadge instanceof HTMLElement) ||
    !(rawStagingZone instanceof HTMLElement)
  ) {
    return;
  }

  const mailboxRoot: HTMLElement = rawMailboxRoot;
  const mailboxUnit: HTMLElement = rawMailboxUnit;
  const orbBadge: HTMLElement = rawOrbBadge;
  const stagingZone: HTMLElement = rawStagingZone;
  const gearBtn: HTMLButtonElement | null =
    rawGearBtn instanceof HTMLButtonElement ? rawGearBtn : null;
  const historyBasket: HTMLElement | null =
    rawHistoryBasket instanceof HTMLElement ? rawHistoryBasket : null;
  const rollStage: HTMLElement | null =
    rawRollStage instanceof HTMLElement ? rawRollStage : null;
  const rollMover: HTMLElement | null =
    rawRollMover instanceof HTMLElement ? rawRollMover : null;
  const rollScroll: HTMLElement | null =
    rawRollScroll instanceof HTMLElement ? rawRollScroll : null;
  const paperLeftTabs: HTMLElement | null =
    rawPaperLeftTabs instanceof HTMLElement ? rawPaperLeftTabs : null;
  const continuousPaper: HTMLElement | null =
    rawContinuousPaper instanceof HTMLElement ? rawContinuousPaper : null;
  const robotMarqueeA: HTMLElement | null =
    rawRobotMarqueeA instanceof HTMLElement ? rawRobotMarqueeA : null;
  const robotMarqueeB: HTMLElement | null =
    rawRobotMarqueeB instanceof HTMLElement ? rawRobotMarqueeB : null;

  const hitGuard = bridge
    ? createHitGuard({
        win: "mailbox",
        bridge,
        getTargets: () => document.querySelectorAll("[data-hit-solid]"),
      })
    : null;
  hitGuard?.attach();

  const stagingController = new StagingQueueController();
  const stampTransitions = new StampTransitionController();
  const ticketsById = new Map<string, TodoTicket>();
  const cardDomMap = new Map<string, StagingCardDom>();
  const dueCardDomMap = new Map<string, DueCardDom>();
  const undoingIds = new Set<string>();
  const completingDueIds = new Set<string>();
  const activeDueAbortControllers = new Map<string, AbortController>();
  const swallowTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const snoozingDueTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const dueSpitRefreshTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const delayTimers = new Set<ReturnType<typeof setTimeout>>();

  let disposed = false;
  let allTickets: TodoTicket[] = [];
  let receiptFormat: ReceiptFormatConfig | undefined;
  let activeRollTab: RollTabId = "pending";
  let mailboxPinned = false;
  let openStatusMenuId: string | null = null;
  let wasMailboxVisible = false;
  let isAlignLeft = false;
  let isSpitUp = false;
  let currentRollMaxHeight = DEFAULT_ROLL_MAX_HEIGHT_PX;
  let lastEdgeDock: MailboxDockAnchor | null = null;
  let rafId: number | null = null;
  let lastFrameAt: number | null = null;
  let orbBounceTimer: ReturnType<typeof setTimeout> | null = null;
  let ringTimer: ReturnType<typeof setTimeout> | null = null;
  let dueSlotTimer: ReturnType<typeof setTimeout> | null = null;
  let rollOpenDelayTimer: ReturnType<typeof setTimeout> | null = null;
  let rollOpenDelayGen = 0;
  let recentCelebrateUntil = 0;
  let celebrateTimer: ReturnType<typeof setTimeout> | null = null;
  let recentCryUntil = 0;
  let cryTimer: ReturnType<typeof setTimeout> | null = null;
  let recentChewUntil = 0;
  let recentYuckUntil = 0;
  let eatPhaseTimer: ReturnType<typeof setTimeout> | null = null;
  let yuckEndTimer: ReturnType<typeof setTimeout> | null = null;
  let yuckShakeTimer: ReturnType<typeof setTimeout> | null = null;
  let expressionTick = 0;
  let expressionCycleTimer: ReturnType<typeof setInterval> | null = null;

  const ROBOT_CELEBRATE_MS = 3500;
  const ROBOT_CRY_MS = 2800;
  const ROBOT_CHEW_MS = 680;
  const ROBOT_YUCK_MS = 2200;
  const ROBOT_YUCK_SHAKE_MS = 720;
  const ROBOT_EXPRESSION_CYCLE_MS = 7500;

  function syncRobotFace(now: number = Date.now()): void {
    const face = resolveRobotFaceState({
      tickets: allTickets,
      now,
      recentCelebrateUntil,
      recentCryUntil,
      recentChewUntil,
      recentYuckUntil,
      expressionTick,
    });
    mailboxUnit.dataset.mood = face.mood;
    mailboxUnit.setAttribute("aria-label", face.ariaLabel);
    if (robotMarqueeA) {
      robotMarqueeA.textContent = face.marqueeText;
    }
    if (robotMarqueeB) {
      robotMarqueeB.textContent = face.marqueeText;
    }
  }

  function triggerRobotCry(): void {
    const now = Date.now();
    recentCryUntil = now + ROBOT_CRY_MS;
    if (cryTimer !== null) {
      clearTimeout(cryTimer);
    }
    cryTimer = setTimeout(() => {
      cryTimer = null;
      if (!disposed) {
        syncRobotFace();
      }
    }, ROBOT_CRY_MS + 40);
    syncRobotFace(now);
  }

  function triggerRobotEatYuck(): void {
    const now = Date.now();
    if (eatPhaseTimer !== null) {
      clearTimeout(eatPhaseTimer);
      eatPhaseTimer = null;
    }
    if (yuckEndTimer !== null) {
      clearTimeout(yuckEndTimer);
      yuckEndTimer = null;
    }
    if (yuckShakeTimer !== null) {
      clearTimeout(yuckShakeTimer);
      yuckShakeTimer = null;
    }

    // 阶段 1：吃废纸团咀嚼动作
    recentChewUntil = now + ROBOT_CHEW_MS;
    recentYuckUntil = now + ROBOT_CHEW_MS + ROBOT_YUCK_MS;
    syncRobotFace(now);

    // 阶段 2：咀嚼完毕切为难吃嫌弃表情，并让机器人晃动几下
    eatPhaseTimer = setTimeout(() => {
      eatPhaseTimer = null;
      if (disposed) {
        return;
      }
      recentChewUntil = 0;
      syncRobotFace(Date.now());
      mailboxUnit.classList.remove("swallow", "yuck-shake");
      void mailboxUnit.offsetWidth;
      mailboxUnit.classList.add("yuck-shake");
      yuckShakeTimer = setTimeout(() => {
        mailboxUnit.classList.remove("yuck-shake");
        yuckShakeTimer = null;
      }, ROBOT_YUCK_SHAKE_MS);
    }, ROBOT_CHEW_MS);

    // 阶段 3：恢复常规表情
    yuckEndTimer = setTimeout(() => {
      yuckEndTimer = null;
      recentYuckUntil = 0;
      if (!disposed) {
        syncRobotFace();
      }
    }, ROBOT_CHEW_MS + ROBOT_YUCK_MS + 40);
  }

  function startExpressionCycle(): void {
    if (disposed || expressionCycleTimer !== null) {
      return;
    }
    expressionCycleTimer = setInterval(() => {
      if (disposed || !wasMailboxVisible) {
        return;
      }
      expressionTick += 1;
      syncRobotFace();
    }, ROBOT_EXPRESSION_CYCLE_MS);
  }

  function stopExpressionCycle(): void {
    if (expressionCycleTimer !== null) {
      clearInterval(expressionCycleTimer);
      expressionCycleTimer = null;
    }
  }

  function triggerRobotCelebrate(): void {
    const now = Date.now();
    recentCelebrateUntil = now + ROBOT_CELEBRATE_MS;
    if (celebrateTimer !== null) {
      clearTimeout(celebrateTimer);
    }
    celebrateTimer = setTimeout(() => {
      celebrateTimer = null;
      if (!disposed) {
        syncRobotFace();
      }
    }, ROBOT_CELEBRATE_MS + 40);
    syncRobotFace(now);
  }

  function clearRollOpenDelay(): void {
    rollOpenDelayGen += 1;
    if (rollOpenDelayTimer !== null) {
      clearTimeout(rollOpenDelayTimer);
      rollOpenDelayTimer = null;
    }
  }

  function cancellableDelay(ms: number, signal?: AbortSignal): Promise<void> {
    if (disposed || signal?.aborted) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const onAbort = () => {
        clearTimeout(timer);
        delayTimers.delete(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        delayTimers.delete(timer);
        signal?.removeEventListener("abort", onAbort);
        resolve();
      }, ms);
      delayTimers.add(timer);
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }

  const rollStepper = new RollStepperController({
    callbacks: {
      onStep: (frame) => {
        if (frame.animGen !== rollStepper.getAnimGen()) {
          return;
        }
        if (rollStage) {
          rollStage.style.height = `${frame.currentHeightPx}px`;
        }
        if (rollMover) {
          rollMover.style.transform = `translateY(${frame.translateYPx}px)`;
        }
      },
      onStepTick: () => {
        sfx.stepTick();
      },
      onCloseStart: () => {
        sfx.feed();
      },
      onOpenComplete: (gen) => {
        if (gen !== rollStepper.getAnimGen()) {
          return;
        }
        if (rollStage) {
          rollStage.style.height = "auto";
          rollStage.style.overflow = "visible";
        }
        if (rollMover) {
          rollMover.style.transform = "translateY(0px)";
        }
        hitGuard?.refreshRects();
      },
      onCloseComplete: (gen) => {
        if (gen !== rollStepper.getAnimGen()) {
          return;
        }
        if (rollStage) {
          rollStage.classList.remove("open");
          rollStage.removeAttribute("data-hit-solid");
          rollStage.style.height = "0px";
          rollStage.style.overflow = "hidden";
        }
        if (rollMover) {
          rollMover.style.transform = "translateY(0px)";
        }
        if (historyBasket) {
          historyBasket.classList.remove("active");
          historyBasket.removeAttribute("data-hit-solid");
        }
        mailboxUnit.classList.remove("active");
        openStatusMenuId = null;
        hitGuard?.refreshRects();

        bridge?.send("mailbox:set-roll-open", { open: false });
      },
    },
  });

  function syncRollTabsDom(): void {
    if (!paperLeftTabs) {
      return;
    }
    const counts = computeRollTabCounts(allTickets);
    const tabButtons = paperLeftTabs.querySelectorAll<HTMLButtonElement>(
      ".paper-tab-btn[data-tab]"
    );
    for (const btn of tabButtons) {
      const rawTab = btn.dataset.tab;
      if (!isRollTabId(rawTab)) {
        continue;
      }
      const isActive = rawTab === activeRollTab;
      btn.classList.toggle("active", isActive);
      btn.setAttribute("aria-selected", isActive ? "true" : "false");
      const countEl = btn.querySelector("small");
      if (countEl) {
        countEl.textContent = String(counts[rawTab]);
      }
    }
  }

  function commitTicketStatus(ticketId: string, nextStatus: TodoStatus): void {
    if (!bridge) {
      return;
    }
    void bridge
      .invoke("ticket:update-status", {
        ticketId,
        status: nextStatus,
      })
      .catch(() => {
        // 静默兜底
      });
  }

  const deletingTicketIds = new Set<string>();

  function commitDeleteTicket(ticketId: string): void {
    if (!bridge) {
      return;
    }
    void bridge
      .invoke("ticket:delete", {
        ticketId,
      })
      .catch(() => {
        // 静默兜底
      });
  }

  function renderRollPaper(): void {
    syncRollTabsDom();
    if (!continuousPaper) {
      return;
    }
    const visibleTickets = filterTicketsByRollTab(allTickets, activeRollTab);
    if (
      openStatusMenuId !== null &&
      !visibleTickets.some((ticket) => ticket.id === openStatusMenuId)
    ) {
      openStatusMenuId = null;
    }

    const renderOptions: RenderRollOptions = {
      openStatusMenuId,
      stampingIds: stampTransitions.getStampingIds(),
      onToggleStatusMenu: (ticketId) => {
        openStatusMenuId = openStatusMenuId === ticketId ? null : ticketId;
        renderRollPaper();
        if (openStatusMenuId !== null) {
          ensureOpenStatusMenuVisible(rollScroll, continuousPaper);
        }
        hitGuard?.refreshRects();
      },
      onSelectStatus: (ticketId, nextStatus: TodoStatus) => {
        const currentTicket = ticketsById.get(ticketId);
        if (
          currentTicket !== undefined &&
          shouldDelayStampToDone(activeRollTab, currentTicket.status, nextStatus)
        ) {
          openStatusMenuId = null;
          const started = stampTransitions.start(ticketId, (id) => {
            triggerRobotCelebrate();
            commitTicketStatus(id, "done");
          });
          if (started) {
            sfx.stamp();
            renderRollPaper();
            hitGuard?.refreshRects();
          }
          return;
        }
        stampTransitions.cancel(ticketId);
        openStatusMenuId = null;
        if (nextStatus === "done") {
          triggerRobotCelebrate();
        }
        renderRollPaper();
        commitTicketStatus(ticketId, nextStatus);
      },
      onEditTicket: (ticketId) => {
        openStatusMenuId = null;
        renderRollPaper();
        if (!bridge) {
          return;
        }
        void bridge
          .invoke("ticket:begin-edit", { ticketId })
          .catch(() => {
            // 静默兜底
          });
      },
      onDeleteTicket: (ticketId) => {
        if (deletingTicketIds.has(ticketId)) {
          return;
        }
        deletingTicketIds.add(ticketId);
        stampTransitions.cancel(ticketId);
        openStatusMenuId = null;
        renderRollPaper();
        const segEl = continuousPaper?.querySelector<HTMLElement>(
          `.roll-seg[data-ticket-id="${CSS.escape(ticketId)}"]`
        );
        if (!segEl || typeof segEl.getBoundingClientRect !== "function") {
          sfx.crumple();
          triggerRobotEatYuck();
          deletingTicketIds.delete(ticketId);
          commitDeleteTicket(ticketId);
          return;
        }

        const rect = segEl.getBoundingClientRect();
        const cloneEl = segEl.cloneNode(true) as HTMLElement;
        cloneEl.classList.add("crumple-delete-clone");
        cloneEl.style.left = `${rect.left}px`;
        cloneEl.style.top = `${rect.top}px`;
        cloneEl.style.width = `${rect.width}px`;
        cloneEl.style.height = `${rect.height}px`;
        document.body.appendChild(cloneEl);

        segEl.style.opacity = "0";
        segEl.style.pointerEvents = "none";

        void (async () => {
          try {
            // Step 1: 3D 揉纸成团
            sfx.crumple();
            const { finalScale } = await runCrumpleAnimation(cloneEl, {
              durationMs: CRUMPLE_DURATION_MS,
              targetDiameterPx: CRUMPLE_TARGET_DIAMETER_PX,
            });
            if (disposed) {
              return;
            }
            // Step 2: 像素电脑张嘴，纸团高抛飞进电脑嘴里吃掉
            triggerOrbDueSlotOpen();
            await animateTossToTarget(cloneEl, mailboxUnit, {
              durationMs: TOSS_FLIGHT_DURATION_MS,
              liftPx: 46,
              initialScale: finalScale,
            });
            if (disposed) {
              return;
            }
            sfx.swallow();
            triggerOrbSwallowBounce();
            triggerRobotEatYuck();
          } catch {
            // 降级兜底：动效异常时仍正常完成删除
          } finally {
            cloneEl.remove();
            deletingTicketIds.delete(ticketId);
            if (!disposed) {
              commitDeleteTicket(ticketId);
            }
          }
        })();
      },
      ...(receiptFormat !== undefined ? { receiptFormat } : {}),
    };

    renderContinuousRoll(continuousPaper, visibleTickets, renderOptions, document);
  }

  function applyEdgeLayout(layout: {
    alignLeft: boolean;
    spitUp: boolean;
    rollMaxHeight: number;
    dock?: MailboxDockAnchor;
  }): void {
    isAlignLeft = Boolean(layout.alignLeft);
    isSpitUp = Boolean(layout.spitUp);
    mailboxRoot.classList.toggle("align-left", isAlignLeft);
    mailboxRoot.classList.toggle("spit-up", isSpitUp);

    const rawMaxH = Number.isFinite(layout.rollMaxHeight)
      ? Math.floor(layout.rollMaxHeight)
      : DEFAULT_ROLL_MAX_HEIGHT_PX;
    const clampedMaxH = Math.max(
      MIN_ROLL_HEIGHT_PX,
      Math.min(DEFAULT_ROLL_MAX_HEIGHT_PX, rawMaxH)
    );
    currentRollMaxHeight = clampedMaxH;
    mailboxRoot.style.setProperty("--roll-max-h", `${clampedMaxH}px`);

    rollStepper.setSpitUp(isSpitUp);
    if (layout.dock) {
      lastEdgeDock = { ...layout.dock };
    }
    hitGuard?.refreshRects();
  }

  function measureRollTargetHeight(): number {
    renderRollPaper();
    const measured = rollScroll?.scrollHeight ?? 0;
    const clamped = Math.min(
      currentRollMaxHeight,
      Math.max(MIN_ROLL_HEIGHT_PX, measured)
    );
    return Math.round(clamped);
  }

  function beginRollOpen(targetHeight: number): number {
    rollStepper.cancel();
    if (rollStage) {
      rollStage.style.overflow = "hidden";
      rollStage.style.height = "0px";
    }
    if (rollMover) {
      rollMover.style.transform = `translateY(${computeInitialRollTranslateY(
        targetHeight,
        isSpitUp
      )}px)`;
    }
    return rollStepper.open(targetHeight, { spitUp: isSpitUp });
  }

  function isRollExpandedOrPending(): boolean {
    return rollStepper.isExpanded() || rollOpenDelayTimer !== null;
  }

  function openRoll(): void {
    if (!rollStage || !rollMover || !historyBasket) {
      return;
    }
    if (isRollExpandedOrPending()) {
      return;
    }
    if (!wasMailboxVisible) {
      setMailboxVisibility(true);
    }

    // BUG-P5-010：展开历史长卷时自动收起未在盖章揉团中的到期提醒浮卡，防止遮挡长卷与左侧分类书签
    for (const ticketId of Array.from(dueCardDomMap.keys())) {
      if (completingDueIds.has(ticketId)) {
        continue;
      }
      const snoozeTimer = snoozingDueTimers.get(ticketId);
      if (snoozeTimer !== undefined) {
        clearTimeout(snoozeTimer);
        snoozingDueTimers.delete(ticketId);
      }
      removeDueCardDom(ticketId);
      bridge?.send("staging:dismiss", {
        ticketId,
        reason: "manual-collapse",
      });
    }

    historyBasket.classList.add("active");
    historyBasket.setAttribute("data-hit-solid", "");
    rollStage.classList.add("open");
    rollStage.setAttribute("data-hit-solid", "");
    mailboxUnit.classList.add("active");

    const targetHeight = measureRollTargetHeight();
    rollStage.style.overflow = "hidden";
    rollStage.style.height = "0px";
    rollMover.style.transform = `translateY(${computeInitialRollTranslateY(
      targetHeight,
      isSpitUp
    )}px)`;
    hitGuard?.refreshRects();

    bridge?.send("mailbox:set-roll-open", { open: true });

    clearRollOpenDelay();
    const expectedDelayGen = rollOpenDelayGen;
    rollOpenDelayTimer = setTimeout(() => {
      rollOpenDelayTimer = null;
      if (disposed || rollOpenDelayGen !== expectedDelayGen) {
        return;
      }
      beginRollOpen(targetHeight);
    }, ROLL_OPEN_BASKET_DELAY_MS);
  }

  function switchRollTab(nextTab: RollTabId): void {
    if (
      nextTab === activeRollTab &&
      rollStepper.getPhase() === "open" &&
      rollOpenDelayTimer === null
    ) {
      return;
    }
    activeRollTab = nextTab;
    openStatusMenuId = null;
    if (rollScroll) {
      rollScroll.scrollTop = 0;
    }
    bridge?.send("mailbox:set-roll-tab", { tab: nextTab });
    stampTransitions.flushAll();

    if (rollStage && rollMover && isRollExpandedOrPending()) {
      clearRollOpenDelay();
      if (rollStepper.getPhase() !== "open") {
        rollStepper.cancel();
        rollStepper.open(0, { spitUp: isSpitUp });
      }
      renderRollPaper();
      rollStage.style.height = "auto";
      rollStage.style.overflow = "visible";
      rollMover.style.transform = "translateY(0px)";
    } else {
      renderRollPaper();
    }
    hitGuard?.refreshRects();
  }

  function closeRoll(): void {
    if (!rollStage || !rollMover) {
      return;
    }
    if (rollOpenDelayTimer !== null) {
      clearRollOpenDelay();
      stampTransitions.flushAll();
      openStatusMenuId = null;
      rollStepper.close(0, { spitUp: isSpitUp });
      return;
    }
    const phase = rollStepper.getPhase();
    if (phase === "closed" || phase === "closing") {
      return;
    }
    stampTransitions.flushAll();
    openStatusMenuId = null;
    renderRollPaper();

    const measuredRect = rollStage.getBoundingClientRect().height;
    const startHeight =
      measuredRect > 0
        ? Math.round(measuredRect)
        : rollStepper.getCurrentHeightPx() > 0
          ? rollStepper.getCurrentHeightPx()
          : measureRollTargetHeight();

    rollStage.style.overflow = "hidden";
    rollStage.style.height = `${startHeight}px`;
    rollStepper.close(startHeight, { spitUp: isSpitUp });
  }

  function toggleRoll(): void {
    if (isRollExpandedOrPending()) {
      closeRoll();
    } else {
      openRoll();
    }
  }

  function triggerOrbSwallowBounce(): void {
    if (orbBounceTimer !== null) {
      clearTimeout(orbBounceTimer);
      orbBounceTimer = null;
    }
    mailboxUnit.classList.remove("swallow");
    void mailboxUnit.offsetWidth;
    mailboxUnit.classList.add("swallow");
    orbBounceTimer = setTimeout(() => {
      mailboxUnit.classList.remove("swallow");
      orbBounceTimer = null;
    }, ORB_BOUNCE_MS);
  }

  function triggerOrbDueRing(): void {
    if (ringTimer !== null) {
      clearTimeout(ringTimer);
      ringTimer = null;
    }
    mailboxUnit.classList.remove("ringing");
    void mailboxUnit.offsetWidth;
    mailboxUnit.classList.add("ringing");
    ringTimer = setTimeout(() => {
      mailboxUnit.classList.remove("ringing");
      ringTimer = null;
    }, DUE_RING_DURATION_MS * 3);
  }

  function triggerOrbDueSlotOpen(): void {
    if (dueSlotTimer !== null) {
      clearTimeout(dueSlotTimer);
      dueSlotTimer = null;
    }
    mailboxUnit.classList.add("slot-open");
    dueSlotTimer = setTimeout(() => {
      dueSlotTimer = null;
      if (swallowTimers.size === 0) {
        mailboxUnit.classList.remove("slot-open");
      }
    }, DUE_SPIT_DURATION_MS);
  }

  function removeDueCardDom(ticketId: string): void {
    const spitRefreshTimer = dueSpitRefreshTimers.get(ticketId);
    if (spitRefreshTimer !== undefined) {
      clearTimeout(spitRefreshTimer);
      dueSpitRefreshTimers.delete(ticketId);
    }
    const dom = dueCardDomMap.get(ticketId);
    if (!dom) {
      return;
    }
    dom.root.removeAttribute("data-hit-solid");
    dom.root.remove();
    dueCardDomMap.delete(ticketId);
  }

  function applyDueCardDom(
    dom: DueCardDom,
    ticket: TodoTicket,
    extraDueCount?: number
  ): void {
    dom.serialEl.textContent = ticket.serial;
    dom.bodyEl.innerHTML = renderReceiptMarkdown(ticket.markdownText, {
      interactiveTicketId: ticket.id,
    });
    if (typeof extraDueCount === "number") {
      if (extraDueCount > 0) {
        dom.extraHintEl.textContent = `另有 ${extraDueCount} 条待办已到期`;
        dom.extraHintEl.hidden = false;
      } else {
        dom.extraHintEl.textContent = "";
        dom.extraHintEl.hidden = true;
      }
    }
  }

  async function runDueCompleteRitual(
    ticket: TodoTicket,
    dom: DueCardDom
  ): Promise<void> {
    const ticketId = ticket.id;
    const latest = ticketsById.get(ticketId) ?? ticket;
    if (
      disposed ||
      completingDueIds.has(ticketId) ||
      snoozingDueTimers.has(ticketId) ||
      latest.status === "done"
    ) {
      return;
    }

    completingDueIds.add(ticketId);
    const abortCtrl = new AbortController();
    activeDueAbortControllers.set(ticketId, abortCtrl);
    dom.completeBtnEl.disabled = true;
    dom.snoozeBtnEl.disabled = true;
    dom.root.removeAttribute("data-hit-solid");
    hitGuard?.refreshRects();

    try {
      // Step 1 (0~340ms): 砸下红章
      sfx.stamp();
      const stampEl = document.createElement("div");
      stampEl.className = "done-stamp stamping";
      stampEl.setAttribute("aria-hidden", "true");
      stampEl.textContent = "已完成";
      dom.paperEl.appendChild(stampEl);

      // Step 2 (340~600ms): 强制停顿满 600ms 让用户看清红章
      await cancellableDelay(STAMP_HOLD_TOTAL_MS, abortCtrl.signal);
      if (disposed || abortCtrl.signal.aborted) {
        return;
      }

      // Step 3 (600~1140ms): 3D 物理揉纸成团 + 折痕种子生成
      sfx.crumple();
      const { creaseSeed, finalScale } = await runCrumpleAnimation(dom.paperEl, {
        durationMs: CRUMPLE_DURATION_MS,
        targetDiameterPx: CRUMPLE_TARGET_DIAMETER_PX,
        signal: abortCtrl.signal,
      });
      if (disposed || abortCtrl.signal.aborted) {
        return;
      }

      // Step 4 (1140~1580ms): 隐藏操作栏并从揉团 finalScale 抛物线飞入圆形邮箱
      dom.actionsEl.hidden = true;
      dom.actionsEl.style.display = "none";
      await animateTossToTarget(dom.paperEl, mailboxUnit, {
        durationMs: TOSS_FLIGHT_DURATION_MS,
        liftPx: 40,
        initialScale: finalScale,
        signal: abortCtrl.signal,
      });
      if (disposed || abortCtrl.signal.aborted) {
        return;
      }

      sfx.swallow();
      triggerOrbSwallowBounce();
      triggerRobotCelebrate();
      removeDueCardDom(ticketId);
      hitGuard?.refreshRects();

      bridge?.send("staging:dismiss", {
        ticketId,
        reason: "manual-collapse",
      });
      if (bridge) {
        await bridge
          .invoke("ticket:update-status", {
            ticketId,
            status: "done",
            creaseSeed,
          })
          .catch(() => {
            // 静默兜底
          });
      }
    } catch {
      removeDueCardDom(ticketId);
      hitGuard?.refreshRects();
    } finally {
      if (activeDueAbortControllers.get(ticketId) === abortCtrl) {
        activeDueAbortControllers.delete(ticketId);
      }
      completingDueIds.delete(ticketId);
    }
  }

  function showDueReminderCard(ticket: TodoTicket, extraDueCount: number): void {
    ticketsById.set(ticket.id, ticket);
    if (!wasMailboxVisible) {
      setMailboxVisibility(true);
    }

    sfx.mailboxAlert();
    triggerOrbDueRing();
    triggerOrbDueSlotOpen();

    const existing = dueCardDomMap.get(ticket.id);
    if (existing) {
      applyDueCardDom(existing, ticket, extraDueCount);
      hitGuard?.refreshRects();
      return;
    }

    const ticketId = ticket.id;

    const root = document.createElement("div");
    root.className = "due-card spit-due-card";
    root.dataset.ticketId = ticketId;
    root.setAttribute("data-hit-solid", "");

    const paperEl = document.createElement("article");
    paperEl.className = "rcp-paper";

    const meta = document.createElement("div");
    meta.className = "staging-meta";

    const serialEl = document.createElement("span");
    serialEl.className = "staging-serial";

    const dueBadgeEl = document.createElement("span");
    dueBadgeEl.className = "due-badge";
    dueBadgeEl.textContent = "⏰ 提醒中!";

    meta.append(serialEl, dueBadgeEl);

    const bodyEl = document.createElement("div");
    bodyEl.className = "staging-body";

    const extraHintEl = document.createElement("div");
    extraHintEl.className = "due-extra-hint";
    extraHintEl.hidden = true;

    paperEl.append(meta, bodyEl, extraHintEl);

    const actionsEl = document.createElement("div");
    actionsEl.className = "due-actions";

    const completeBtnEl = document.createElement("button");
    completeBtnEl.type = "button";
    completeBtnEl.className = "due-btn-complete";
    completeBtnEl.textContent = "✓ 完成(盖章揉团)";

    const snoozeBtnEl = document.createElement("button");
    snoozeBtnEl.type = "button";
    snoozeBtnEl.className = "due-btn-snooze";
    snoozeBtnEl.textContent = "收起";

    actionsEl.append(completeBtnEl, snoozeBtnEl);
    root.append(paperEl, actionsEl);

    const dom: DueCardDom = {
      root,
      paperEl,
      serialEl,
      bodyEl,
      extraHintEl,
      actionsEl,
      completeBtnEl,
      snoozeBtnEl,
    };

    applyDueCardDom(dom, ticket, extraDueCount);

    completeBtnEl.addEventListener("click", (ev) => {
      ev.stopPropagation();
      void runDueCompleteRitual(ticket, dom);
    });

    snoozeBtnEl.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (completingDueIds.has(ticketId) || snoozingDueTimers.has(ticketId)) {
        return;
      }
      completeBtnEl.disabled = true;
      snoozeBtnEl.disabled = true;
      root.removeAttribute("data-hit-solid");
      root.classList.remove("spit-due-card");
      root.classList.add("swallowing");
      hitGuard?.refreshRects();

      sfx.swallow();
      const timer = setTimeout(() => {
        snoozingDueTimers.delete(ticketId);
        removeDueCardDom(ticketId);
        hitGuard?.refreshRects();
        bridge?.send("staging:dismiss", {
          ticketId,
          reason: "manual-collapse",
        });
      }, SWALLOW_ANIM_MS);
      snoozingDueTimers.set(ticketId, timer);
    });

    dueCardDomMap.set(ticketId, dom);
    stagingZone.appendChild(root);
    hitGuard?.refreshRects();

    // BUG-P5-009：spitOutFromBox 520ms CSS transform 动画结束后双保险刷新 AABB，确保底部按钮 100% 命中可点
    const refreshDueCardHitRects = (): void => {
      const pendingTimer = dueSpitRefreshTimers.get(ticketId);
      if (pendingTimer !== undefined) {
        clearTimeout(pendingTimer);
        dueSpitRefreshTimers.delete(ticketId);
      }
      if (!disposed && dueCardDomMap.get(ticketId) === dom) {
        hitGuard?.refreshRects();
      }
    };
    root.addEventListener("animationend", refreshDueCardHitRects, { once: true });
    const fallbackRefreshTimer = setTimeout(
      refreshDueCardHitRects,
      DUE_SPIT_DURATION_MS + 40
    );
    dueSpitRefreshTimers.set(ticketId, fallbackRefreshTimer);
  }

  function applyCardCountdownDom(dom: StagingCardDom, state: StagingCardState): void {
    dom.confirmTextEl.textContent = formatCountdownLabel(
      state.remainingMs,
      state.paused
    );
    dom.progressFillEl.style.transform = `scaleX(${state.progressRatio.toFixed(4)})`;
  }

  function applyCardTicketDom(dom: StagingCardDom, ticket: TodoTicket | undefined): void {
    if (!ticket) {
      return;
    }
    dom.serialEl.textContent = ticket.serial;
    const dueLabel = ticket.dueLabel.trim();
    if (dueLabel.length > 0) {
      dom.dueEl.textContent = `⏰ ${dueLabel}`;
      dom.dueEl.hidden = false;
    } else {
      dom.dueEl.textContent = "";
      dom.dueEl.hidden = true;
    }
    dom.bodyEl.innerHTML = renderReceiptMarkdown(ticket.markdownText, {
      interactiveTicketId: ticket.id,
    });
  }

  function removeCardDom(ticketId: string): void {
    const dom = cardDomMap.get(ticketId);
    if (!dom) {
      return;
    }
    dom.root.removeAttribute("data-hit-solid");
    dom.root.remove();
    cardDomMap.delete(ticketId);
  }

  function stopTickLoop(): void {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    lastFrameAt = null;
  }

  function updateAllCardCountdowns(): void {
    for (const card of stagingController.getAllCards()) {
      const dom = cardDomMap.get(card.ticketId);
      if (dom) {
        applyCardCountdownDom(dom, card);
      }
    }
  }

  function beginSwallowCard(ticketId: string): void {
    if (swallowTimers.has(ticketId)) {
      return;
    }
    const dom = cardDomMap.get(ticketId);
    if (dom) {
      dom.root.removeAttribute("data-hit-solid");
      dom.root.classList.add("swallowing");
      dom.undoBtnEl.disabled = true;
    }
    hitGuard?.refreshRects();

    mailboxUnit.classList.add("slot-open");
    sfx.swallow();

    const timer = setTimeout(() => {
      swallowTimers.delete(ticketId);
      removeCardDom(ticketId);
      stagingController.remove(ticketId);

      if (swallowTimers.size === 0) {
        mailboxUnit.classList.remove("slot-open");
      }
      triggerOrbSwallowBounce();
      hitGuard?.refreshRects();
      bridge?.send("staging:dismiss", {
        ticketId,
        reason: "swallowed-3s",
      });
      ensureTickLoop();
    }, SWALLOW_ANIM_MS);

    swallowTimers.set(ticketId, timer);
  }

  function ensureTickLoop(): void {
    if (!stagingController.hasActiveTicking()) {
      stopTickLoop();
      return;
    }
    if (rafId !== null) {
      return;
    }
    lastFrameAt = performance.now();
    const step = (now: number) => {
      rafId = null;
      const prev = lastFrameAt ?? now;
      lastFrameAt = now;
      const deltaMs = Math.max(0, Math.min(250, now - prev));
      const expiredIds = stagingController.tick(deltaMs);
      updateAllCardCountdowns();
      for (const ticketId of expiredIds) {
        beginSwallowCard(ticketId);
      }
      if (stagingController.hasActiveTicking()) {
        rafId = requestAnimationFrame(step);
      } else {
        lastFrameAt = null;
      }
    };
    rafId = requestAnimationFrame(step);
  }

  function createStagingCardDom(
    state: StagingCardState,
    ticket: TodoTicket | undefined
  ): StagingCardDom {
    const ticketId = state.ticketId;

    const root = document.createElement("div");
    root.className = "staging-card";
    root.dataset.ticketId = ticketId;
    root.setAttribute("data-hit-solid", "");

    const paper = document.createElement("article");
    paper.className = "rcp-paper";

    const meta = document.createElement("div");
    meta.className = "staging-meta";

    const serialEl = document.createElement("span");
    serialEl.className = "staging-serial";

    const dueEl = document.createElement("span");
    dueEl.className = "staging-due";
    dueEl.hidden = true;

    meta.append(serialEl, dueEl);

    const bodyEl = document.createElement("div");
    bodyEl.className = "staging-body";

    paper.append(meta, bodyEl);

    const confirmBar = document.createElement("div");
    confirmBar.className = "confirm-bar";

    const confirmTextEl = document.createElement("span");
    confirmTextEl.className = "confirm-text";

    const undoBtnEl = document.createElement("button");
    undoBtnEl.type = "button";
    undoBtnEl.className = "staging-undo-btn";
    undoBtnEl.textContent = "撤回修改";

    const progressTrack = document.createElement("div");
    progressTrack.className = "confirm-progress-track";
    const progressFillEl = document.createElement("div");
    progressFillEl.className = "confirm-progress-fill";
    progressTrack.appendChild(progressFillEl);

    confirmBar.append(confirmTextEl, undoBtnEl, progressTrack);
    root.append(paper, confirmBar);

    const dom: StagingCardDom = {
      root,
      serialEl,
      dueEl,
      bodyEl,
      confirmTextEl,
      undoBtnEl,
      progressFillEl,
    };

    applyCardTicketDom(dom, ticket);
    applyCardCountdownDom(dom, state);

    root.addEventListener("mouseenter", () => {
      const current = stagingController.getCard(ticketId);
      if (!current || current.swallowing || undoingIds.has(ticketId)) {
        return;
      }
      const changed = stagingController.setPaused(ticketId, true);
      const updated = stagingController.getCard(ticketId);
      if (updated) {
        applyCardCountdownDom(dom, updated);
      }
      if (changed) {
        bridge?.send("staging:set-paused", { ticketId, paused: true });
      }
      ensureTickLoop();
    });

    root.addEventListener("mouseleave", () => {
      const current = stagingController.getCard(ticketId);
      if (!current || current.swallowing || undoingIds.has(ticketId)) {
        return;
      }
      const changed = stagingController.setPaused(ticketId, false);
      const updated = stagingController.getCard(ticketId);
      if (updated) {
        applyCardCountdownDom(dom, updated);
      }
      if (changed) {
        bridge?.send("staging:set-paused", { ticketId, paused: false });
      }
      ensureTickLoop();
    });

    undoBtnEl.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const current = stagingController.getCard(ticketId);
      if (!current || current.swallowing || undoingIds.has(ticketId)) {
        return;
      }
      undoingIds.add(ticketId);
      undoBtnEl.disabled = true;
      root.removeAttribute("data-hit-solid");
      hitGuard?.refreshRects();

      if (!bridge) {
        removeCardDom(ticketId);
        stagingController.remove(ticketId);
        undoingIds.delete(ticketId);
        hitGuard?.refreshRects();
        ensureTickLoop();
        return;
      }

      void bridge
        .invoke("ticket:undo-staging", { ticketId })
        .catch(() => {
          // 静默兜底
        })
        .finally(() => {
          undoingIds.delete(ticketId);
          const swallowTimer = swallowTimers.get(ticketId);
          if (swallowTimer !== undefined) {
            clearTimeout(swallowTimer);
            swallowTimers.delete(ticketId);
          }
          removeCardDom(ticketId);
          stagingController.remove(ticketId);
          hitGuard?.refreshRects();
          ensureTickLoop();
        });
    });

    return dom;
  }

  function syncStagingZoneDom(): void {
    const cards = stagingController.getAllCards();
    const activeIds = new Set<string>();
    let domMutated = false;

    for (const card of cards) {
      activeIds.add(card.ticketId);
      const ticket = ticketsById.get(card.ticketId);
      let dom = cardDomMap.get(card.ticketId);
      if (!dom) {
        dom = createStagingCardDom(card, ticket);
        cardDomMap.set(card.ticketId, dom);
        stagingZone.appendChild(dom.root);
        domMutated = true;
      } else {
        applyCardTicketDom(dom, ticket);
        applyCardCountdownDom(dom, card);
      }
    }

    for (const ticketId of Array.from(cardDomMap.keys())) {
      if (!activeIds.has(ticketId) && !swallowTimers.has(ticketId)) {
        removeCardDom(ticketId);
        domMutated = true;
      }
    }

    if (domMutated) {
      hitGuard?.refreshRects();
    }
    ensureTickLoop();
  }

  function hasActiveStagingOrDueCards(): boolean {
    return (
      stagingController.getAllCards().length > 0 ||
      swallowTimers.size > 0 ||
      cardDomMap.size > 0 ||
      dueCardDomMap.size > 0 ||
      completingDueIds.size > 0 ||
      snoozingDueTimers.size > 0
    );
  }

  function resetRollVisualToClosed(): void {
    clearRollOpenDelay();
    rollStepper.resetToClosed();
    if (rollStage) {
      rollStage.classList.remove("open");
      rollStage.removeAttribute("data-hit-solid");
      rollStage.style.height = "0px";
      rollStage.style.overflow = "hidden";
    }
    if (rollMover) {
      rollMover.style.transform = "translateY(0px)";
    }
    if (historyBasket) {
      historyBasket.classList.remove("active");
      historyBasket.removeAttribute("data-hit-solid");
    }
    mailboxUnit.classList.remove("active", "slot-open", "swallow", "ringing");
    openStatusMenuId = null;
    stampTransitions.flushAll();
  }

  function clearMailboxTransientTimers(): void {
    clearRollOpenDelay();
    stopTickLoop();
    if (orbBounceTimer !== null) {
      clearTimeout(orbBounceTimer);
      orbBounceTimer = null;
    }
    if (ringTimer !== null) {
      clearTimeout(ringTimer);
      ringTimer = null;
    }
    if (dueSlotTimer !== null) {
      clearTimeout(dueSlotTimer);
      dueSlotTimer = null;
    }
    if (celebrateTimer !== null) {
      clearTimeout(celebrateTimer);
      celebrateTimer = null;
    }
    recentCelebrateUntil = 0;
    for (const timer of swallowTimers.values()) {
      clearTimeout(timer);
    }
    swallowTimers.clear();
    for (const timer of snoozingDueTimers.values()) {
      clearTimeout(timer);
    }
    snoozingDueTimers.clear();
    for (const timer of dueSpitRefreshTimers.values()) {
      clearTimeout(timer);
    }
    dueSpitRefreshTimers.clear();
    for (const timer of delayTimers) {
      clearTimeout(timer);
    }
    delayTimers.clear();
  }

  function abortAllDueRituals(): void {
    for (const ctrl of activeDueAbortControllers.values()) {
      try {
        ctrl.abort();
      } catch {
        // 静默兜底
      }
    }
    activeDueAbortControllers.clear();
  }

  function setMailboxVisibility(visible: boolean): void {
    if (!visible) {
      stopExpressionCycle();
      abortAllDueRituals();
      resetRollVisualToClosed();
      clearMailboxTransientTimers();
      void sfx.suspend();
    } else {
      startExpressionCycle();
    }
    mailboxRoot.classList.toggle("is-open", visible);
    mailboxRoot.classList.toggle("visible", visible);

    if (!wasMailboxVisible && visible) {
      hitGuard?.resetState(true);
    }
    wasMailboxVisible = visible;
    hitGuard?.refreshRects();
  }

  function applySnapshot(snapshot: AppStateSnapshot): void {
    applySettingsFromSnapshot(snapshot);
    receiptFormat = snapshot.settings.receiptFormat;
    mailboxPinned = snapshot.ui.mailboxPinned;
    activeRollTab = snapshot.ui.activeRollTab;
    allTickets = snapshot.tickets;
    if (lastEdgeDock === null) {
      lastEdgeDock = { ...snapshot.settings.mailboxDock };
    }

    ticketsById.clear();
    for (const ticket of snapshot.tickets) {
      ticketsById.set(ticket.id, ticket);
    }

    const activeCount = Math.max(0, snapshot.activeCount);
    orbBadge.textContent = String(activeCount);
    orbBadge.classList.toggle("empty", activeCount === 0);
    syncRobotFace();

    stagingController.syncFromSnapshot(snapshot);
    syncStagingZoneDom();

    let dueDomMutated = false;
    for (const [ticketId, dom] of Array.from(dueCardDomMap.entries())) {
      if (completingDueIds.has(ticketId) || snoozingDueTimers.has(ticketId)) {
        continue;
      }
      const latestTicket = ticketsById.get(ticketId);
      if (!latestTicket || latestTicket.status === "done") {
        removeDueCardDom(ticketId);
        dueDomMutated = true;
      } else {
        applyDueCardDom(dom, latestTicket);
      }
    }
    if (dueDomMutated) {
      hitGuard?.refreshRects();
    }

    setMailboxVisibility(
      snapshot.ui.mailboxVisible || hasActiveStagingOrDueCards()
    );

    stampTransitions.reconcile(snapshot.tickets);
    renderRollPaper();
    if (rollStepper.isExpanded()) {
      hitGuard?.refreshRects();
    }
  }

  // ============================================================================
  // 6px 拖拽防误触与点击展开/卷回（严禁在 pointerdown 中调用 setPointerCapture）
  // ============================================================================
  let isPointerDown = false;
  let isDragging = false;
  let activePointerId: number | null = null;
  let startScreenX = 0;
  let startScreenY = 0;
  let grabOffsetX = 0;
  let grabOffsetY = 0;
  let suppressNextOrbClick = false;

  mailboxUnit.addEventListener("pointerdown", (ev: PointerEvent) => {
    if (ev.button !== 0) {
      return;
    }
    const target = ev.target;
    if (gearBtn && target instanceof Node && gearBtn.contains(target)) {
      return;
    }
    isPointerDown = true;
    isDragging = false;
    activePointerId = ev.pointerId;
    startScreenX = ev.screenX;
    startScreenY = ev.screenY;

    const orbRect = mailboxUnit.getBoundingClientRect();
    grabOffsetX =
      orbRect.width > 0 ? ev.clientX - (orbRect.left + orbRect.width / 2) : 0;
    grabOffsetY =
      orbRect.height > 0 ? ev.clientY - (orbRect.top + orbRect.height / 2) : 0;
  });

  window.addEventListener("pointermove", (ev: PointerEvent) => {
    if (!isPointerDown || ev.pointerId !== activePointerId) {
      return;
    }
    if (!isDragging) {
      const dist = Math.hypot(
        ev.screenX - startScreenX,
        ev.screenY - startScreenY
      );
      if (dist < DRAG_THRESHOLD_PX) {
        return;
      }
      isDragging = true;
      hitGuard?.setDragging(true);
      mailboxRoot.classList.add("dragging");
      mailboxUnit.setPointerCapture?.(ev.pointerId);
    }
    bridge?.send("mailbox:drag-move", {
      screenX: Math.round(ev.screenX - grabOffsetX),
      screenY: Math.round(ev.screenY - grabOffsetY),
    });
  });

  function finishOrbPointer(ev: PointerEvent): void {
    if (!isPointerDown || ev.pointerId !== activePointerId) {
      return;
    }
    if (isDragging) {
      hitGuard?.setDragging(false);
      mailboxRoot.classList.remove("dragging");
      if (
        typeof mailboxUnit.hasPointerCapture === "function" &&
        mailboxUnit.hasPointerCapture(ev.pointerId)
      ) {
        mailboxUnit.releasePointerCapture(ev.pointerId);
      }
      hitGuard?.refreshRects();
      suppressNextOrbClick = true;
      setTimeout(() => {
        suppressNextOrbClick = false;
      }, 0);

      const screenW = Math.max(1, window.screen?.width || 1920);
      const screenH = Math.max(1, window.screen?.height || 1080);
      const fallbackNormX = Math.max(
        0,
        Math.min(1, (ev.screenX - grabOffsetX) / screenW)
      );
      const fallbackNormY = Math.max(
        0,
        Math.min(1, (ev.screenY - grabOffsetY) / screenH)
      );
      const dockToSave: MailboxDockAnchor = lastEdgeDock
        ? { ...lastEdgeDock }
        : {
            displayId: null,
            normX: fallbackNormX,
            normY: fallbackNormY,
          };
      if (bridge) {
        void bridge.invoke("mailbox:save-dock", dockToSave).catch(() => {
          // 静默兜底
        });
      }
    }
    isPointerDown = false;
    isDragging = false;
    activePointerId = null;
    grabOffsetX = 0;
    grabOffsetY = 0;
  }

  window.addEventListener("pointerup", finishOrbPointer);
  window.addEventListener("pointercancel", finishOrbPointer);

  mailboxUnit.addEventListener("click", (ev) => {
    const target = ev.target;
    if (gearBtn && target instanceof Node && gearBtn.contains(target)) {
      return;
    }
    if (suppressNextOrbClick) {
      suppressNextOrbClick = false;
      return;
    }
    toggleRoll();
  });

  mailboxUnit.addEventListener("keydown", (ev: KeyboardEvent) => {
    if (ev.key === "Enter" || ev.key === " ") {
      ev.preventDefault();
      toggleRoll();
    }
  });

  // 左侧物理分类书签 Tab 切换
  if (paperLeftTabs) {
    paperLeftTabs.addEventListener("click", (ev) => {
      const target = ev.target;
      if (!(target instanceof Element)) {
        return;
      }
      const tabBtn = target.closest<HTMLButtonElement>(".paper-tab-btn[data-tab]");
      if (!tabBtn) {
        return;
      }
      const nextTab = tabBtn.dataset.tab;
      if (!isRollTabId(nextTab)) {
        return;
      }
      switchRollTab(nextTab);
    });
  }

  // 长卷与悬停确认卡内 Markdown 子任务复选框委托点击（就地勾选并持久化）
  function handleInteractiveTaskClick(ev: MouseEvent): void {
    const target = ev.target;
    if (!(target instanceof Element)) {
      return;
    }
    const taskEl = target.closest<HTMLElement>(
      ".md-task.interactive[data-toggle-ticket][data-toggle-line]"
    );
    if (!taskEl) {
      return;
    }
    const ticketId = taskEl.getAttribute("data-toggle-ticket");
    const rawLineIndex = taskEl.getAttribute("data-toggle-line");
    if (!ticketId || rawLineIndex === null) {
      return;
    }
    const lineIndex = Number.parseInt(rawLineIndex, 10);
    if (!Number.isInteger(lineIndex) || lineIndex < 0) {
      return;
    }
    ev.stopPropagation();
    sfx.key("X");
    if (bridge) {
      void bridge
        .invoke("ticket:toggle-task-line", { ticketId, lineIndex })
        .catch(() => {
          // 静默兜底
        });
    }
  }

  continuousPaper?.addEventListener("click", handleInteractiveTaskClick);
  stagingZone.addEventListener("click", handleInteractiveTaskClick);

  // 点击外部关闭已展开的状态下拉菜单
  document.addEventListener("click", (ev) => {
    if (openStatusMenuId === null) {
      return;
    }
    const target = ev.target;
    if (target instanceof Element && target.closest(".seg-status-box")) {
      return;
    }
    openStatusMenuId = null;
    renderRollPaper();
    hitGuard?.refreshRects();
  });

  if (gearBtn) {
    gearBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      bridge?.send("settings:open", undefined);
    });
  }

  window.addEventListener("beforeunload", () => {
    disposed = true;
    if (expressionCycleTimer !== null) {
      clearInterval(expressionCycleTimer);
      expressionCycleTimer = null;
    }
    if (cryTimer !== null) {
      clearTimeout(cryTimer);
      cryTimer = null;
    }
    abortAllDueRituals();
    clearMailboxTransientTimers();
    stampTransitions.cancelAll();
    rollStepper.dispose();
    sfx.dispose();
    hitGuard?.detach();
  });

  if (bridge) {
    void bridge
      .invoke("store:get-snapshot", undefined)
      .then((snapshot) => {
        applySnapshot(snapshot);
      })
      .catch(() => {
        // 静默兜底
      });

    bridge.on("store:broadcast", (snapshot) => {
      applySnapshot(snapshot);
    });

    bridge.on("mailbox:command", (cmd) => {
      switch (cmd.type) {
        case "show-staging-3s": {
          ticketsById.set(cmd.ticket.id, cmd.ticket);
          stagingController.ensureCard(cmd.ticket.id);
          if (!wasMailboxVisible) {
            setMailboxVisibility(true);
          }
          syncStagingZoneDom();
          hitGuard?.refreshRects();
          break;
        }
        case "hide-if-unpinned": {
          if (
            !isRollExpandedOrPending() &&
            !mailboxPinned &&
            !hasActiveStagingOrDueCards()
          ) {
            setMailboxVisibility(false);
          }
          break;
        }
        case "toggle-roll": {
          if (!wasMailboxVisible) {
            setMailboxVisibility(true);
          }
          toggleRoll();
          break;
        }
        case "collapse-roll": {
          if (isRollExpandedOrPending()) {
            closeRoll();
          }
          break;
        }
        case "show-due-reminder": {
          showDueReminderCard(cmd.ticket, cmd.extraDueCount);
          break;
        }
        case "set-edge-layout": {
          applyEdgeLayout(cmd);
          break;
        }
      }
    });
  }
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mountMailboxWindow, {
      once: true,
    });
  } else {
    mountMailboxWindow();
  }
}

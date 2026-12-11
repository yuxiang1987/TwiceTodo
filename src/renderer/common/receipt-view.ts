// src/renderer/common/receipt-view.ts
import type {
  ReceiptFormatConfig,
  RollTabId,
  TodoStatus,
  TodoTicket,
} from "../../shared/domain";
import { renderReceiptMarkdown } from "./markdown";

export interface StatusMeta {
  readonly label: string;
  readonly badgeClass: string;
}

export interface RenderRollOptions {
  readonly receiptFormat?: ReceiptFormatConfig;
  readonly openStatusMenuId?: string | null;
  readonly stampingIds?: ReadonlySet<string>;
  readonly onToggleStatusMenu?: (ticketId: string) => void;
  readonly onSelectStatus?: (ticketId: string, nextStatus: TodoStatus) => void;
  readonly onEditTicket?: (ticketId: string) => void;
  readonly onDeleteTicket?: (ticketId: string) => void;
}

const STATUS_META_MAP: Readonly<Record<TodoStatus, StatusMeta>> = Object.freeze({
  pending: Object.freeze({ label: "待办", badgeClass: "st-pending" }),
  doing: Object.freeze({ label: "进行中", badgeClass: "st-doing" }),
  done: Object.freeze({ label: "已完成", badgeClass: "st-done" }),
  due: Object.freeze({ label: "已到期", badgeClass: "st-due" }),
});

const STATUS_MENU_OPTIONS: ReadonlyArray<{
  readonly status: TodoStatus;
  readonly label: string;
}> = Object.freeze([
  Object.freeze({ status: "pending", label: "待办" }),
  Object.freeze({ status: "doing", label: "进行中" }),
  Object.freeze({ status: "done", label: "已完成" }),
]);

function pad2(n: number): string {
  return String(Math.floor(n)).padStart(2, "0");
}

/**
 * 按连续长卷左侧物理书签过滤小票：
 * - pending 包含 pending 与 due（已到期未完成仍归属待办视图）
 * - doing / done 精确匹配
 * - all 返回全部副本
 */
export function filterTicketsByRollTab(
  tickets: readonly TodoTicket[],
  tab: RollTabId
): TodoTicket[] {
  switch (tab) {
    case "pending":
      return tickets.filter(
        (ticket) => ticket.status === "pending" || ticket.status === "due"
      );
    case "doing":
      return tickets.filter((ticket) => ticket.status === "doing");
    case "done":
      return tickets.filter((ticket) => ticket.status === "done");
    case "all":
      return [...tickets];
  }
}

/**
 * 计算四个物理分类书签各自的计数
 */
export function computeRollTabCounts(
  tickets: readonly TodoTicket[]
): Record<RollTabId, number> {
  let pending = 0;
  let doing = 0;
  let done = 0;

  for (const ticket of tickets) {
    if (ticket.status === "pending" || ticket.status === "due") {
      pending += 1;
    } else if (ticket.status === "doing") {
      doing += 1;
    } else if (ticket.status === "done") {
      done += 1;
    }
  }

  return {
    pending,
    doing,
    done,
    all: tickets.length,
  };
}

/**
 * 将 Epoch ms 格式化为热敏小票短时间戳（MM/DD HH:mm）
 */
export function formatTicketCreatedAt(timestampMs: number): string {
  if (!Number.isFinite(timestampMs)) {
    return "--/-- --:--";
  }
  const date = new Date(timestampMs);
  if (Number.isNaN(date.getTime())) {
    return "--/-- --:--";
  }
  const month = pad2(date.getMonth() + 1);
  const day = pad2(date.getDate());
  const hour = pad2(date.getHours());
  const minute = pad2(date.getMinutes());
  return `${month}/${day} ${hour}:${minute}`;
}

/**
 * 格式化已完成小票的归档注脚（MM-DD HH:mm · 历时 Xm）
 */
export function formatDoneFoot(
  createdAt: number,
  completedAt: number | null
): string {
  if (completedAt === null || !Number.isFinite(completedAt)) {
    return "✓ 已完成";
  }
  const date = new Date(completedAt);
  if (Number.isNaN(date.getTime())) {
    return "✓ 已完成";
  }
  const month = pad2(date.getMonth() + 1);
  const day = pad2(date.getDate());
  const hour = pad2(date.getHours());
  const minute = pad2(date.getMinutes());
  const mins = Number.isFinite(createdAt)
    ? Math.max(0, Math.round((completedAt - createdAt) / 60000))
    : 0;
  return `✓ 完成于 ${month}-${day} ${hour}:${minute} · 历时 ${mins}m`;
}

/**
 * 校验折痕背景字符串安全性：仅允许 linear-gradient / conic-gradient，严禁 CSS 注入字符
 */
export function isSafeCreaseBackground(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return false;
  }
  if (/[;{}]/.test(trimmed)) {
    return false;
  }
  if (/url\s*\(|expression\s*\(/i.test(trimmed)) {
    return false;
  }
  return /(?:linear-gradient|conic-gradient)\s*\(/i.test(trimmed);
}

/**
 * 返回小票状态中文文案与样式类
 */
export function getStatusMeta(status: TodoStatus): StatusMeta {
  return STATUS_META_MAP[status];
}

/**
 * 创建 14px 高齿孔撕纸骑缝虚线节点（严格零 innerHTML）
 */
export function createPerfJoinNode(doc: Document = document): HTMLDivElement {
  const join = doc.createElement("div");
  join.className = "perf-join";
  join.setAttribute("aria-hidden", "true");

  const dashes = doc.createElement("div");
  dashes.className = "perf-dashes";

  const leftNotch = doc.createElement("div");
  leftNotch.className = "perf-notch left";

  const rightNotch = doc.createElement("div");
  rightNotch.className = "perf-notch right";

  join.append(dashes, leftNotch, rightNotch);
  return join;
}

/**
 * 创建连续长卷中的单节小票节点（正文经 Escape-First Markdown 引擎安全渲染，其余元数据仅使用 textContent）
 */
export function createReceiptSegmentNode(
  ticket: TodoTicket,
  options: RenderRollOptions = {},
  doc: Document = document
): HTMLElement {
  const article = doc.createElement("article");
  const isStamping = options.stampingIds?.has(ticket.id) === true;
  const isMenuOpen = options.openStatusMenuId === ticket.id;
  const segClasses = ["roll-seg", "roll-segment"];
  if (isStamping) {
    segClasses.push("stamping");
  }
  if (isMenuOpen) {
    segClasses.push("menu-open");
  }
  article.className = segClasses.join(" ");
  article.setAttribute("data-ticket-id", ticket.id);
  article.setAttribute("data-status", ticket.status);
  if (isStamping) {
    article.setAttribute("data-stamping", "true");
  }

  if (
    typeof ticket.creaseSeed === "string" &&
    isSafeCreaseBackground(ticket.creaseSeed)
  ) {
    const creaseLayer = doc.createElement("div");
    creaseLayer.className = "crease-layer";
    creaseLayer.setAttribute("aria-hidden", "true");
    creaseLayer.style.backgroundImage = ticket.creaseSeed;
    article.appendChild(creaseLayer);
  }

  const head = doc.createElement("div");
  head.className = "roll-seg-head";

  const meta = doc.createElement("div");
  meta.className = "roll-seg-meta";

  const showSerial = options.receiptFormat?.showSerial ?? true;
  if (showSerial) {
    const serialEl = doc.createElement("strong");
    serialEl.textContent = ticket.serial;
    meta.appendChild(serialEl);
  }

  const showCreatedAt = options.receiptFormat?.showCreatedAt ?? true;
  if (showCreatedAt) {
    const createdEl = doc.createElement("span");
    createdEl.textContent = formatTicketCreatedAt(ticket.createdAt);
    meta.appendChild(createdEl);
  }

  const statusMeta = getStatusMeta(ticket.status);

  const statusBox = doc.createElement("div");
  statusBox.className = "seg-status-box";

  const statusBtn = doc.createElement("button");
  statusBtn.type = "button";
  statusBtn.className = `seg-status-btn ${statusMeta.badgeClass}`;
  statusBtn.setAttribute("aria-haspopup", "menu");
  statusBtn.setAttribute("aria-expanded", isMenuOpen ? "true" : "false");
  statusBtn.textContent = statusMeta.label;
  statusBtn.addEventListener("click", (ev) => {
    ev.stopPropagation();
    options.onToggleStatusMenu?.(ticket.id);
  });

  const statusMenu = doc.createElement("div");
  statusMenu.className = isMenuOpen ? "seg-status-menu open" : "seg-status-menu";
  statusMenu.setAttribute("role", "menu");

  for (const item of STATUS_MENU_OPTIONS) {
    const menuItem = doc.createElement("button");
    menuItem.type = "button";
    menuItem.className =
      ticket.status === item.status ? "seg-menu-item active" : "seg-menu-item";
    menuItem.setAttribute("role", "menuitem");
    menuItem.setAttribute("data-next-status", item.status);
    menuItem.textContent = item.label;
    menuItem.addEventListener("click", (ev) => {
      ev.stopPropagation();
      options.onSelectStatus?.(ticket.id, item.status);
    });
    statusMenu.appendChild(menuItem);
  }

  statusBox.append(statusBtn, statusMenu);

  const headActions = doc.createElement("div");
  headActions.className = "seg-head-actions";

  const quickEditBtn = doc.createElement("button");
  quickEditBtn.type = "button";
  quickEditBtn.className = "seg-quick-btn edit";
  quickEditBtn.setAttribute("data-action", "edit");
  quickEditBtn.setAttribute("title", "编辑此待办");
  quickEditBtn.setAttribute("aria-label", "编辑此待办");
  quickEditBtn.textContent = "✎";
  quickEditBtn.addEventListener("click", (ev) => {
    ev.stopPropagation();
    options.onEditTicket?.(ticket.id);
  });

  const quickDeleteBtn = doc.createElement("button");
  quickDeleteBtn.type = "button";
  quickDeleteBtn.className = "seg-quick-btn delete";
  quickDeleteBtn.setAttribute("data-action", "delete");
  quickDeleteBtn.setAttribute("title", "删除并揉纸团丢弃");
  quickDeleteBtn.setAttribute("aria-label", "删除此待办");
  quickDeleteBtn.textContent = "✕";
  quickDeleteBtn.addEventListener("click", (ev) => {
    ev.stopPropagation();
    options.onDeleteTicket?.(ticket.id);
  });

  headActions.append(quickEditBtn, quickDeleteBtn, statusBox);
  head.append(meta, headActions);
  article.appendChild(head);

  if (options.receiptFormat?.showBrand) {
    const brandText = options.receiptFormat.brandText.trim();
    if (brandText.length > 0) {
      const brandEl = doc.createElement("div");
      brandEl.className = "roll-seg-brand";
      brandEl.textContent = brandText;
      article.appendChild(brandEl);
    }
  }

  const body = doc.createElement("div");
  body.className = "roll-seg-body";
  body.title = "双击正文进入编辑";
  body.innerHTML = renderReceiptMarkdown(ticket.markdownText, {
    interactiveTicketId: ticket.id,
  });
  body.addEventListener("dblclick", (ev) => {
    const target = ev.target as HTMLElement | null;
    if (target?.closest("input, button, a, .md-task-check")) {
      return;
    }
    ev.stopPropagation();
    options.onEditTicket?.(ticket.id);
  });
  article.appendChild(body);

  const enabledCustomFields = (options.receiptFormat?.customFields ?? []).filter(
    (f) => f.enabled && (f.label.trim().length > 0 || f.value.trim().length > 0)
  );
  if (enabledCustomFields.length > 0) {
    const cfWrap = doc.createElement("div");
    cfWrap.className = "roll-seg-custom-fields";
    for (const f of enabledCustomFields) {
      const chip = doc.createElement("span");
      chip.className = "roll-seg-cf-item";
      chip.textContent =
        f.label && f.value ? `${f.label}: ${f.value}` : f.label || f.value;
      cfWrap.appendChild(chip);
    }
    article.appendChild(cfWrap);
  }

  const dueLabel = ticket.dueLabel.trim();
  const isDone = ticket.status === "done";
  if (dueLabel.length > 0 || isDone) {
    const foot = doc.createElement("div");
    foot.className = "roll-seg-foot";

    if (dueLabel.length > 0) {
      const dueEl = doc.createElement("span");
      dueEl.className = "roll-seg-due";
      dueEl.textContent = `⏰ ${dueLabel}`;
      foot.appendChild(dueEl);
    }

    if (isDone) {
      const doneFootEl = doc.createElement("span");
      doneFootEl.className = "done-foot";
      doneFootEl.textContent = formatDoneFoot(ticket.createdAt, ticket.completedAt);
      foot.appendChild(doneFootEl);
    }

    article.appendChild(foot);
  }

  if (isStamping) {
    const stamp = doc.createElement("div");
    stamp.className = "done-stamp stamping";
    stamp.setAttribute("aria-hidden", "true");
    stamp.textContent = "已完成";
    article.appendChild(stamp);
  } else if (isDone) {
    const stamp = doc.createElement("div");
    stamp.className = "done-stamp";
    stamp.setAttribute("aria-hidden", "true");
    stamp.textContent = "已完成";
    article.appendChild(stamp);
  }

  return article;
}

/**
 * 渲染完整连续长卷纸带（N 节 .roll-seg 与 N - 1 条 .perf-join 骑缝齿孔虚线）
 */
export function renderContinuousRoll(
  container: HTMLElement,
  tickets: readonly TodoTicket[],
  options: RenderRollOptions = {},
  doc: Document = document
): void {
  if (tickets.length === 0) {
    const emptyEl = doc.createElement("div");
    emptyEl.className = "roll-empty";
    emptyEl.textContent = "暂无小票记录";
    container.replaceChildren(emptyEl);
    container.classList.remove("menu-open");
    return;
  }

  if (typeof doc.createDocumentFragment === "function") {
    const fragment = doc.createDocumentFragment();
    for (let i = 0; i < tickets.length; i += 1) {
      const ticket = tickets[i];
      if (!ticket) {
        continue;
      }
      fragment.appendChild(createReceiptSegmentNode(ticket, options, doc));
      if (i < tickets.length - 1) {
        fragment.appendChild(createPerfJoinNode(doc));
      }
    }
    container.replaceChildren(fragment);
  } else {
    container.replaceChildren();
    for (let i = 0; i < tickets.length; i += 1) {
      const ticket = tickets[i];
      if (!ticket) {
        continue;
      }
      container.appendChild(createReceiptSegmentNode(ticket, options, doc));
      if (i < tickets.length - 1) {
        container.appendChild(createPerfJoinNode(doc));
      }
    }
  }

  const hasOpenMenu =
    typeof options.openStatusMenuId === "string" &&
    options.openStatusMenuId.length > 0 &&
    tickets.some((ticket) => ticket.id === options.openStatusMenuId);
  container.classList.toggle("menu-open", hasOpenMenu);
}

// src/main/obsidian-sync.ts
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import {
  DEFAULT_OBSIDIAN_DAILY_HEADING,
  isNoteTicket,
  type ObsidianSyncConfig,
  type TodoStatus,
  type TodoTicket,
} from "../shared/domain";
import type { ObsidianSyncResult } from "../shared/ipc-types";

let tmpFileSeq = 0;

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * 本地时区日期格式化：YYYY-MM-DD
 */
export function formatLocalDate(ts: number): string {
  const safeTs = Number.isFinite(ts) ? ts : Date.now();
  const d = new Date(safeTs);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/**
 * 本地时区时间格式化：HH:mm
 */
export function formatLocalTime(ts: number): string {
  const safeTs = Number.isFinite(ts) ? ts : Date.now();
  const d = new Date(safeTs);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function formatStatusBadge(status: TodoStatus): string {
  switch (status) {
    case "doing":
      return "⏳ 进行中";
    case "due":
      return "⏰ 已到期";
    case "done":
      return "✅ 已完成";
    default:
      return "";
  }
}

function escapeYamlScalar(raw: string): string {
  return raw
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/[\r\n]/g, " ");
}

/**
 * 安全清洗文件名片段，杜绝路径穿越与非法字符。
 */
export function sanitizeFilenameSegment(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/\.\.+/g, "_")
    .replace(/\s+/g, "-");
  return cleaned.length > 0 ? cleaned : "TICKET";
}

/**
 * 渲染单张小票的每日日记锚点 Markdown 块（兼容 Obsidian 折叠与原生 GFM）。
 */
export function renderDailyTicketBlock(ticket: TodoTicket): string {
  const startMarker = `<!-- drt:start:${ticket.id} -->`;
  const endMarker = `<!-- drt:end:${ticket.id} -->`;
  const timeStr = formatLocalTime(ticket.createdAt);

  let headerLine: string;
  if (isNoteTicket(ticket)) {
    const metaParts: string[] = [`**${ticket.serial}**`, `\`${timeStr}\``, "💡 灵感"];
    if (ticket.pinned) {
      metaParts.push("📌 置顶");
    }
    headerLine = `- ${metaParts.join(" · ")}`;
  } else {
    const checkbox = ticket.status === "done" ? "x" : " ";
    const metaParts: string[] = [`**${ticket.serial}**`, `\`${timeStr}\``];
    const statusBadge = formatStatusBadge(ticket.status);
    if (statusBadge.length > 0) {
      metaParts.push(statusBadge);
    }
    if (ticket.dueLabel.trim().length > 0) {
      metaParts.push(`⏰ ${ticket.dueLabel.trim()}`);
    }
    headerLine = `- [${checkbox}] ${metaParts.join(" · ")}`;
  }

  const bodyLines = ticket.markdownText
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => (line.length > 0 ? `  ${line}` : ""));

  return [startMarker, headerLine, ...bodyLines, endMarker].join("\n");
}

type ObsidianStatusSectionKey = "doing" | "pending" | "note" | "done";

interface ParsedTicketBlock {
  readonly id: string;
  readonly raw: string;
  readonly section: ObsidianStatusSectionKey;
  readonly isDue: boolean;
}

const STATUS_SECTION_ORDER: readonly ObsidianStatusSectionKey[] = [
  "doing",
  "pending",
  "note",
  "done",
];

const STATUS_SECTION_TITLES: Readonly<Record<ObsidianStatusSectionKey, string>> = {
  doing: "⏳ 进行中",
  pending: "📌 待办",
  note: "💡 灵感闪念",
  done: "✅ 已完成",
};

const STATUS_SECTION_TITLE_SET = new Set<string>(Object.values(STATUS_SECTION_TITLES));

function getStatusSectionKey(ticket: TodoTicket): ObsidianStatusSectionKey {
  if (isNoteTicket(ticket)) return "note";
  if (ticket.status === "doing") return "doing";
  if (ticket.status === "done") return "done";
  return "pending";
}

function getStatusSortRank(ticket: TodoTicket): number {
  if (isNoteTicket(ticket)) return 3;
  switch (ticket.status) {
    case "doing":
      return 0;
    case "due":
      return 1;
    case "pending":
      return 2;
    case "done":
      return 4;
  }
}

function getHeadingLevel(line: string): number {
  // 仅匹配行首无缩进的标准 Markdown 标题，避免误判小票正文里的缩进标题
  const match = /^(#{1,6})\s+/.exec(line);
  return match && match[1] ? match[1].length : 0;
}

function isManagedStatusSubHeading(line: string): boolean {
  const match = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
  if (!match || !match[2]) {
    return false;
  }
  return STATUS_SECTION_TITLE_SET.has(match[2]);
}

function getSubHeadingPrefix(parentHeading: string): string {
  const parentLevel = getHeadingLevel(parentHeading);
  const subLevel = Math.min(6, (parentLevel > 0 ? parentLevel : 2) + 1);
  return "#".repeat(subLevel);
}

function classifyDailyTicketBlock(id: string, raw: string): ParsedTicketBlock {
  const lines = raw.split("\n");
  const headerLine = lines[1] ?? "";
  let section: ObsidianStatusSectionKey = "pending";
  if (headerLine.includes("💡 灵感") || (headerLine.startsWith("- ") && !headerLine.startsWith("- ["))) {
    section = "note";
  } else if (headerLine.includes("⏳ 进行中")) {
    section = "doing";
  } else if (headerLine.startsWith("- [x]") || headerLine.includes("✅ 已完成")) {
    section = "done";
  }
  const isDue = section === "pending" && headerLine.includes("⏰ 已到期");
  return { id, raw, section, isDue };
}

function removeAnchorBlockFromText(content: string, ticketId: string): {
  readonly text: string;
  readonly removed: boolean;
} {
  const startMarker = `<!-- drt:start:${ticketId} -->`;
  const endMarker = `<!-- drt:end:${ticketId} -->`;
  const startIdx = content.indexOf(startMarker);
  if (startIdx === -1) {
    return { text: content, removed: false };
  }
  const endIdx = content.indexOf(endMarker, startIdx + startMarker.length);
  if (endIdx === -1) {
    return { text: content, removed: false };
  }
  const before = content.slice(0, startIdx).replace(/[ \t]*\n+$/, "\n");
  const after = content.slice(endIdx + endMarker.length).replace(/^\n+/, "\n");
  const joined = `${before}${after}`.replace(/\n{3,}/g, "\n\n").replace(/^\n+/, "");
  return { text: joined, removed: true };
}

function findHeadingSectionRange(
  lines: readonly string[],
  safeHeading: string
): { readonly startLine: number; readonly endLine: number } | null {
  let headingLineIdx = -1;
  let insideBlock = false;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();
    if (!insideBlock && /^<!--\s*drt:start:[^>]+\s*-->$/.test(trimmed)) {
      insideBlock = true;
      continue;
    }
    if (insideBlock) {
      if (/^<!--\s*drt:end:[^>]+\s*-->$/.test(trimmed)) {
        insideBlock = false;
      }
      continue;
    }
    if (trimmed === safeHeading) {
      headingLineIdx = i;
      break;
    }
  }

  if (headingLineIdx === -1) {
    return null;
  }

  const parentLevel = getHeadingLevel(safeHeading);
  let endLine = lines.length;
  insideBlock = false;

  for (let i = headingLineIdx + 1; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();
    if (!insideBlock && /^<!--\s*drt:start:[^>]+\s*-->$/.test(trimmed)) {
      insideBlock = true;
      continue;
    }
    if (insideBlock) {
      if (/^<!--\s*drt:end:[^>]+\s*-->$/.test(trimmed)) {
        insideBlock = false;
      }
      continue;
    }
    const level = getHeadingLevel(line);
    if (level > 0 && (parentLevel === 0 || level <= parentLevel)) {
      endLine = i;
      break;
    }
  }

  return { startLine: headingLineIdx, endLine };
}

function parseSectionBody(
  sectionLines: readonly string[],
  excludeTicketId?: string
): {
  readonly userLines: string[];
  readonly buckets: Record<ObsidianStatusSectionKey, ParsedTicketBlock[]>;
  readonly foundExcluded: boolean;
} {
  const userLines: string[] = [];
  const buckets: Record<ObsidianStatusSectionKey, ParsedTicketBlock[]> = {
    doing: [],
    pending: [],
    note: [],
    done: [],
  };
  let foundExcluded = false;

  let i = 0;
  while (i < sectionLines.length) {
    const line = sectionLines[i] ?? "";
    const startMatch = /^<!--\s*drt:start:(.+?)\s*-->$/.exec(line.trim());
    if (startMatch && startMatch[1]) {
      const id = startMatch[1].trim();
      const endMarker = `<!-- drt:end:${id} -->`;
      let endIdx = -1;
      for (let j = i + 1; j < sectionLines.length; j += 1) {
        if ((sectionLines[j] ?? "").trim() === endMarker) {
          endIdx = j;
          break;
        }
      }
      if (endIdx !== -1) {
        if (excludeTicketId !== undefined && id === excludeTicketId) {
          foundExcluded = true;
        } else {
          const raw = sectionLines.slice(i, endIdx + 1).join("\n");
          const parsed = classifyDailyTicketBlock(id, raw);
          buckets[parsed.section].push(parsed);
        }
        i = endIdx + 1;
        continue;
      }
    }

    if (isManagedStatusSubHeading(line)) {
      i += 1;
      continue;
    }

    userLines.push(line);
    i += 1;
  }

  // 裁剪用户自定义内容的首尾多余空行
  while (userLines.length > 0 && (userLines[0] ?? "").trim() === "") {
    userLines.shift();
  }
  while (userLines.length > 0 && (userLines[userLines.length - 1] ?? "").trim() === "") {
    userLines.pop();
  }

  return { userLines, buckets, foundExcluded };
}

function buildSectionMarkdown(
  safeHeading: string,
  userLines: readonly string[],
  buckets: Readonly<Record<ObsidianStatusSectionKey, readonly ParsedTicketBlock[]>>
): string {
  const subPrefix = getSubHeadingPrefix(safeHeading);
  const parts: string[] = [];

  if (userLines.length > 0) {
    parts.push(userLines.join("\n").replace(/\n{3,}/g, "\n\n"));
  }

  for (const key of STATUS_SECTION_ORDER) {
    const rawList = buckets[key];
    if (rawList.length === 0) {
      continue;
    }
    const orderedList =
      key === "pending"
        ? [
            ...rawList.filter((item) => item.isDue),
            ...rawList.filter((item) => !item.isDue),
          ]
        : rawList;
    const subHeading = `${subPrefix} ${STATUS_SECTION_TITLES[key]}`;
    parts.push(`${subHeading}\n\n${orderedList.map((item) => item.raw).join("\n\n")}`);
  }

  if (parts.length === 0) {
    return "";
  }
  return `${safeHeading}\n\n${parts.join("\n\n")}`;
}

/**
 * 向每日日记内容无损写入或按状态分区更新指定小票：
 * - 分区顺序固定为：⏳ 进行中 → 📌 待办（⏰ 已到期优先）→ ✅ 已完成，标题层级自动比 `heading` 低一级；
 * - 若已存在 `<!-- drt:start:ID -->...<!-- drt:end:ID -->` 锚点，自动迁移至目标状态分区（绝不破坏用户日记其他内容）；
 * - 空分区不输出多余子标题。
 */
export function upsertDailyNoteContent(
  existingContent: string,
  ticket: TodoTicket,
  heading: string = DEFAULT_OBSIDIAN_DAILY_HEADING
): string {
  const safeHeading =
    heading.trim().length > 0 ? heading.trim() : DEFAULT_OBSIDIAN_DAILY_HEADING;
  const normalized = existingContent.replace(/\r\n?/g, "\n");
  const block = renderDailyTicketBlock(ticket);
  const parsedNew: ParsedTicketBlock = {
    id: ticket.id,
    raw: block,
    section: getStatusSectionKey(ticket),
    isDue: !isNoteTicket(ticket) && ticket.status === "due",
  };

  if (normalized.trim().length === 0) {
    const emptyBuckets: Record<ObsidianStatusSectionKey, ParsedTicketBlock[]> = {
      doing: [],
      pending: [],
      note: [],
      done: [],
    };
    emptyBuckets[parsedNew.section].push(parsedNew);
    return `${buildSectionMarkdown(safeHeading, [], emptyBuckets)}\n`;
  }

  // 先检查父标题段；若旧锚点意外落在父标题外，先剥离避免重复
  let working = normalized;
  let lines = working.split("\n");
  let range = findHeadingSectionRange(lines, safeHeading);

  if (range === null) {
    const stripped = removeAnchorBlockFromText(working, ticket.id);
    working = stripped.text;
    const trimmedEnd = working.replace(/\n+$/, "");
    const emptyBuckets: Record<ObsidianStatusSectionKey, ParsedTicketBlock[]> = {
      doing: [],
      pending: [],
      note: [],
      done: [],
    };
    emptyBuckets[parsedNew.section].push(parsedNew);
    const renderedSection = buildSectionMarkdown(safeHeading, [], emptyBuckets);
    if (trimmedEnd.length === 0) {
      return `${renderedSection}\n`;
    }
    return `${trimmedEnd}\n\n${renderedSection}\n`;
  }

  const sectionBodyLines = lines.slice(range.startLine + 1, range.endLine);
  const parsed = parseSectionBody(sectionBodyLines, ticket.id);

  // 如果目标 ticket.id 原本落在父标题之外，再从外部剥离一次
  if (!parsed.foundExcluded) {
    const outsideCheck = removeAnchorBlockFromText(working, ticket.id);
    if (outsideCheck.removed) {
      working = outsideCheck.text;
      lines = working.split("\n");
      range = findHeadingSectionRange(lines, safeHeading);
      if (range === null) {
        const trimmedEnd = working.replace(/\n+$/, "");
        const emptyBuckets: Record<ObsidianStatusSectionKey, ParsedTicketBlock[]> = {
          doing: [],
          pending: [],
          note: [],
          done: [],
        };
        emptyBuckets[parsedNew.section].push(parsedNew);
        const renderedSection = buildSectionMarkdown(safeHeading, [], emptyBuckets);
        return trimmedEnd.length === 0
          ? `${renderedSection}\n`
          : `${trimmedEnd}\n\n${renderedSection}\n`;
      }
    }
  }

  parsed.buckets[parsedNew.section].push(parsedNew);
  const renderedSection = buildSectionMarkdown(
    safeHeading,
    parsed.userLines,
    parsed.buckets
  );

  const beforeSection = lines.slice(0, range.startLine).join("\n").replace(/\n+$/, "");
  const afterSection = lines.slice(range.endLine).join("\n").replace(/^\n+/, "");

  const chunks: string[] = [];
  if (beforeSection.length > 0) chunks.push(beforeSection);
  if (renderedSection.length > 0) chunks.push(renderedSection);
  if (afterSection.length > 0) chunks.push(afterSection);

  return `${chunks.join("\n\n")}\n`;
}

/**
 * 从每日日记内容中移除指定小票锚点块，并自动清理变空的状态子标题（绝不破坏用户其他内容）。
 */
export function removeDailyNoteTicket(
  existingContent: string,
  ticketId: string,
  heading: string = DEFAULT_OBSIDIAN_DAILY_HEADING
): string {
  const safeHeading =
    heading.trim().length > 0 ? heading.trim() : DEFAULT_OBSIDIAN_DAILY_HEADING;
  const normalized = existingContent.replace(/\r\n?/g, "\n");
  if (!normalized.includes(`<!-- drt:start:${ticketId} -->`)) {
    return existingContent;
  }

  const lines = normalized.split("\n");
  const range = findHeadingSectionRange(lines, safeHeading);
  if (range === null) {
    const stripped = removeAnchorBlockFromText(normalized, ticketId);
    return stripped.text.length > 0 ? `${stripped.text.replace(/\n+$/, "")}\n` : "";
  }

  const sectionBodyLines = lines.slice(range.startLine + 1, range.endLine);
  const parsed = parseSectionBody(sectionBodyLines, ticketId);

  if (!parsed.foundExcluded) {
    const stripped = removeAnchorBlockFromText(normalized, ticketId);
    return stripped.text.length > 0 ? `${stripped.text.replace(/\n+$/, "")}\n` : "";
  }

  const renderedSection = buildSectionMarkdown(
    safeHeading,
    parsed.userLines,
    parsed.buckets
  );
  const beforeSection = lines.slice(0, range.startLine).join("\n").replace(/\n+$/, "");
  const afterSection = lines.slice(range.endLine).join("\n").replace(/^\n+/, "");

  const chunks: string[] = [];
  if (beforeSection.length > 0) chunks.push(beforeSection);
  if (renderedSection.length > 0) chunks.push(renderedSection);
  if (afterSection.length > 0) chunks.push(afterSection);

  return chunks.length > 0 ? `${chunks.join("\n\n")}\n` : "";
}

/**
 * 渲染带 YAML frontmatter 的独立 Markdown 卡片（兼容 Obsidian Dataview）。
 */
export function renderStandaloneTicketNote(ticket: TodoTicket): string {
  const createdStr = `${formatLocalDate(ticket.createdAt)} ${formatLocalTime(ticket.createdAt)}`;
  const updatedStr = `${formatLocalDate(ticket.updatedAt)} ${formatLocalTime(ticket.updatedAt)}`;
  const dueStr =
    ticket.dueAt !== null
      ? `${formatLocalDate(ticket.dueAt)} ${formatLocalTime(ticket.dueAt)}`
      : ticket.dueLabel.trim();

  const noteKind = isNoteTicket(ticket) ? "note" : "todo";
  const frontmatter = [
    "---",
    "source: desk-receipt-todo",
    `id: "${escapeYamlScalar(ticket.id)}"`,
    `serial: "${escapeYamlScalar(ticket.serial)}"`,
    `kind: ${noteKind}`,
    ...(noteKind === "note" && ticket.pinned ? ["pinned: true"] : []),
    `status: ${ticket.status}`,
    `created: "${createdStr}"`,
    `updated: "${updatedStr}"`,
    `due: "${escapeYamlScalar(dueStr)}"`,
    "---",
  ].join("\n");

  const body = ticket.markdownText.replace(/\r\n?/g, "\n").trimEnd();
  return `${frontmatter}\n\n# ${ticket.serial}\n\n${body}\n`;
}

function safeUnlinkSync(filePath: string): void {
  try {
    unlinkSync(filePath);
  } catch {
    // ignore cleanup failure
  }
}

function atomicWriteTextFileSync(filePath: string, content: string): void {
  const dir = path.dirname(filePath);
  mkdirSync(dir, { recursive: true });

  tmpFileSeq += 1;
  const tmpPath = `${filePath}.drt.${process.pid}.${tmpFileSeq}.tmp`;

  try {
    writeFileSync(tmpPath, content, "utf8");
    try {
      renameSync(tmpPath, filePath);
    } catch {
      copyFileSync(tmpPath, filePath);
      safeUnlinkSync(tmpPath);
    }
  } catch (err) {
    safeUnlinkSync(tmpPath);
    throw err;
  }
}

export interface SyncSingleTicketResult {
  readonly ok: boolean;
  readonly filePath?: string;
  readonly error?: string;
}

/**
 * 将单张小票单向镜像写入 Obsidian Vault 目录（原子写入，异常绝不抛出）。
 */
export function syncTicketToObsidian(
  ticket: TodoTicket,
  config: ObsidianSyncConfig
): SyncSingleTicketResult {
  const vaultDir = typeof config.vaultDir === "string" ? config.vaultDir.trim() : "";
  if (vaultDir.length === 0) {
    return { ok: false, error: "VAULT_DIR_EMPTY" };
  }

  try {
    const resolvedVault = path.resolve(vaultDir);
    mkdirSync(resolvedVault, { recursive: true });

    const dateStr = formatLocalDate(ticket.createdAt);

    if (config.mode === "note") {
      const safeSerial = sanitizeFilenameSegment(ticket.serial);
      const filePath = path.join(resolvedVault, `${dateStr}-${safeSerial}.md`);
      const content = renderStandaloneTicketNote(ticket);
      atomicWriteTextFileSync(filePath, content);
      return { ok: true, filePath };
    }

    const filePath = path.join(resolvedVault, `${dateStr}.md`);
    const existing = existsSync(filePath) ? readFileSync(filePath, "utf8") : "";
    const nextContent = upsertDailyNoteContent(
      existing,
      ticket,
      config.dailyHeading || DEFAULT_OBSIDIAN_DAILY_HEADING
    );
    atomicWriteTextFileSync(filePath, nextContent);
    return { ok: true, filePath };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * 从 Obsidian Vault 目录移除已删除小票的对应内容（原子写入，异常绝不抛出）：
 * - note 模式：删除对应的独立 Markdown 文件；
 * - daily 模式：移除该小票锚点块并清理空分区子标题。
 */
export function removeTicketFromObsidian(
  ticket: TodoTicket,
  config: ObsidianSyncConfig
): SyncSingleTicketResult {
  const vaultDir = typeof config.vaultDir === "string" ? config.vaultDir.trim() : "";
  if (vaultDir.length === 0) {
    return { ok: false, error: "VAULT_DIR_EMPTY" };
  }

  try {
    const resolvedVault = path.resolve(vaultDir);
    const dateStr = formatLocalDate(ticket.createdAt);

    if (config.mode === "note") {
      const safeSerial = sanitizeFilenameSegment(ticket.serial);
      const filePath = path.join(resolvedVault, `${dateStr}-${safeSerial}.md`);
      if (existsSync(filePath)) {
        unlinkSync(filePath);
      }
      return { ok: true, filePath };
    }

    const filePath = path.join(resolvedVault, `${dateStr}.md`);
    if (!existsSync(filePath)) {
      return { ok: true, filePath };
    }
    const existing = readFileSync(filePath, "utf8");
    const nextContent = removeDailyNoteTicket(
      existing,
      ticket.id,
      config.dailyHeading || DEFAULT_OBSIDIAN_DAILY_HEADING
    );
    if (nextContent !== existing) {
      atomicWriteTextFileSync(filePath, nextContent);
    }
    return { ok: true, filePath };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * 批量全量镜像同步所有小票到 Obsidian Vault 目录（按 进行中 → 待办(已到期优先) → 已完成 排序，单票失败不中断进程）。
 */
export function syncAllTicketsToObsidian(
  tickets: readonly TodoTicket[],
  config: ObsidianSyncConfig
): ObsidianSyncResult {
  const vaultDir = typeof config.vaultDir === "string" ? config.vaultDir.trim() : "";
  if (vaultDir.length === 0) {
    return { ok: false, syncedCount: 0, error: "VAULT_DIR_EMPTY" };
  }

  try {
    const resolvedVault = path.resolve(vaultDir);
    mkdirSync(resolvedVault, { recursive: true });
  } catch (err) {
    return {
      ok: false,
      syncedCount: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  const ordered = [...tickets].sort((a, b) => {
    const rankDiff = getStatusSortRank(a) - getStatusSortRank(b);
    if (rankDiff !== 0) {
      return rankDiff;
    }
    return a.createdAt - b.createdAt;
  });
  let syncedCount = 0;
  let lastError: string | undefined;

  for (const ticket of ordered) {
    const res = syncTicketToObsidian(ticket, config);
    if (res.ok) {
      syncedCount += 1;
    } else if (res.error) {
      lastError = res.error;
    }
  }

  if (lastError !== undefined && syncedCount < ordered.length) {
    return { ok: false, syncedCount, error: lastError };
  }

  return { ok: true, syncedCount };
}

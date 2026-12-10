// src/renderer/mailbox/robot-face.ts
import type { TodoTicket } from "../../shared/domain";

export type RobotMood = "happy" | "angry" | "sad" | "joy";

export interface RobotFaceState {
  readonly mood: RobotMood;
  readonly marqueeText: string;
  readonly ariaLabel: string;
}

export interface ResolveRobotFaceInput {
  readonly tickets: readonly TodoTicket[];
  readonly now?: number;
  readonly recentCelebrateUntil?: number;
}

const DEFAULT_SUMMARY_MAX_CHARS = 18;
const FALLBACK_SUMMARY = "未命名待办";
const OVERLOAD_THRESHOLD = 5;

function stripMarkdownLine(line: string): string {
  let text = line.trim();
  if (text.length === 0) {
    return "";
  }
  // 忽略纯分隔线与围栏标记
  if (/^(?:[-*_]{3,}|```.*)$/.test(text)) {
    return "";
  }
  // 剥离块级前缀：引用 / 标题 / 任务复选框 / 列表项
  text = text
    .replace(/^(?:>\s*)+/, "")
    .replace(/^#{1,6}\s+/, "")
    .replace(/^[-*+]\s*\[[ xX]\]\s*/, "")
    .replace(/^[-*+]\s+/, "")
    .replace(/^\d+\.\s+/, "");

  // 剥离行内 Markdown 语法符号
  text = text
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/~~([^~]+)~~/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/_([^_]+)_/g, "$1")
    .replace(/[`*_~#]/g, "")
    .replace(/\s+/g, " ")
    .trim();

  return text;
}

/**
 * 提取小票首行非空纯文本摘要并安全截断（按 Unicode 码点截断，防拆断 Emoji/代理对）。
 */
export function extractTicketSummary(
  markdownText: string,
  maxChars: number = DEFAULT_SUMMARY_MAX_CHARS
): string {
  const safeMax = Math.max(1, Math.floor(maxChars));
  const lines = markdownText.split(/\r?\n/);
  for (const rawLine of lines) {
    const cleaned = stripMarkdownLine(rawLine);
    if (cleaned.length > 0) {
      const chars = Array.from(cleaned);
      if (chars.length <= safeMax) {
        return cleaned;
      }
      return `${chars.slice(0, safeMax).join("")}…`;
    }
  }
  return FALLBACK_SUMMARY;
}

function isTicketOverdue(ticket: TodoTicket, now: number): boolean {
  if (ticket.status === "done") {
    return false;
  }
  return ticket.dueNotified === true || (ticket.dueAt !== null && ticket.dueAt <= now);
}

/**
 * 纯逻辑表情与跑马灯状态机：
 * 优先级：angry（到期催办） > joy（刚完成庆祝 / 今日清空） > sad（堆积>=5 / 空态） > happy（正常 1~4 条）
 */
export function resolveRobotFaceState(
  input: ResolveRobotFaceInput
): RobotFaceState {
  const now = typeof input.now === "number" && Number.isFinite(input.now) ? input.now : Date.now();
  const tickets = input.tickets;
  const activeTickets = tickets.filter((ticket) => ticket.status !== "done");
  const doneTickets = tickets.filter((ticket) => ticket.status === "done");

  // 优先级 1：angry（怒 · 到期催办）
  const overdueTickets = activeTickets.filter((ticket) => isTicketOverdue(ticket, now));
  if (overdueTickets.length > 0) {
    const earliest = [...overdueTickets].sort((a, b) => {
      const aTime = a.dueAt ?? a.createdAt;
      const bTime = b.dueAt ?? b.createdAt;
      return aTime - bTime;
    })[0]!;
    const summary = extractTicketSummary(earliest.markdownText);
    return {
      mood: "angry",
      marqueeText: `⚡ 已到期 ${overdueTickets.length} 条 · ${summary}!`,
      ariaLabel: `机器人邮箱 · 到期催办：已到期 ${overdueTickets.length} 条`,
    };
  }

  // 优先级 2：joy（乐 · 撒花庆祝 / 今日清空）
  const isCelebrating =
    typeof input.recentCelebrateUntil === "number" &&
    Number.isFinite(input.recentCelebrateUntil) &&
    input.recentCelebrateUntil > now;
  const allCleared = doneTickets.length > 0 && activeTickets.length === 0;

  if (isCelebrating || allCleared) {
    if (allCleared) {
      return {
        mood: "joy",
        marqueeText: "✨ 今日全部清空 · 太棒啦!",
        ariaLabel: "机器人邮箱 · 开心庆祝：今日待办已全部清空",
      };
    }
    return {
      mood: "joy",
      marqueeText: "🎉 搞定一条 · 继续加油!",
      ariaLabel: "机器人邮箱 · 开心庆祝：刚刚完成一条待办",
    };
  }

  // 优先级 3：sad（哀 · 堆积委屈 / 空闲瞌睡）
  if (activeTickets.length >= OVERLOAD_THRESHOLD) {
    return {
      mood: "sad",
      marqueeText: `💧 待办堆了 ${activeTickets.length} 条 · 先挑一条做吧…`,
      ariaLabel: `机器人邮箱 · 委屈提醒：待办堆积 ${activeTickets.length} 条`,
    };
  }

  if (tickets.length === 0) {
    return {
      mood: "sad",
      marqueeText: "💤 空空如也 · 双击 Ctrl 记一笔~",
      ariaLabel: "机器人邮箱 · 瞌睡待机：暂无待办事项",
    };
  }

  // 优先级 4：happy（喜 · 元气微笑，1~4 条未完成待办）
  const latestActive = [...activeTickets].sort((a, b) => {
    if (b.createdAt !== a.createdAt) {
      return b.createdAt - a.createdAt;
    }
    return b.updatedAt - a.updatedAt;
  })[0]!;
  const summary = extractTicketSummary(latestActive.markdownText);
  return {
    mood: "happy",
    marqueeText: `▶ 待办 ${activeTickets.length} 条 · ${summary}`,
    ariaLabel: `机器人邮箱 · 元气待机：待办 ${activeTickets.length} 条`,
  };
}

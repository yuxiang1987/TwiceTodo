// src/renderer/mailbox/robot-face.ts
import type { TodoTicket } from "../../shared/domain";

export type RobotMood = "happy" | "laugh" | "angry" | "sad" | "cry" | "joy" | "chew" | "yuck";

export interface RobotFaceState {
  readonly mood: RobotMood;
  readonly marqueeText: string;
  readonly ariaLabel: string;
}

export interface ResolveRobotFaceInput {
  readonly tickets: readonly TodoTicket[];
  readonly now?: number;
  readonly recentCelebrateUntil?: number;
  readonly recentCryUntil?: number;
  readonly recentChewUntil?: number;
  readonly recentYuckUntil?: number;
  readonly expressionTick?: number;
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

const IDLE_EXPRESSION_CYCLE: readonly RobotMood[] = [
  "happy",
  "laugh",
  "sad",
  "cry",
  "joy",
];

const OVERLOAD_EXPRESSION_CYCLE: readonly RobotMood[] = [
  "sad",
  "cry",
  "sad",
  "angry",
];

function resolveCycledMood(
  baseMood: RobotMood,
  cycle: readonly RobotMood[],
  expressionTick?: number
): RobotMood {
  if (
    typeof expressionTick !== "number" ||
    !Number.isFinite(expressionTick) ||
    expressionTick <= 0
  ) {
    return baseMood;
  }
  const idx = Math.floor(expressionTick) % cycle.length;
  return cycle[idx] ?? baseMood;
}

/**
 * 纯逻辑表情与跑马灯状态机：
 * 优先级：angry（到期催办） > joy（刚完成庆祝 / 今日清空） > cry（刚撕票大哭） > sad/cry（堆积>=5 / 空态） > happy（正常 1~4 条）
 * 当传入 expressionTick > 0 时，常态下会在多种表情（微笑 / 大笑 / 难过 / 大哭 / 开心）间周期轮播，不再固定单一表情。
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

  // 优先级 1.5：chew（嚼纸团）/ yuck（吃完废纸团觉得难吃）
  const isChewing =
    typeof input.recentChewUntil === "number" &&
    Number.isFinite(input.recentChewUntil) &&
    input.recentChewUntil > now;
  if (isChewing) {
    return {
      mood: "chew",
      marqueeText: "🍖 嚼嚼嚼…吞下废纸团",
      ariaLabel: "机器人邮箱 · 正在咀嚼废纸团",
    };
  }

  const isYucking =
    typeof input.recentYuckUntil === "number" &&
    Number.isFinite(input.recentYuckUntil) &&
    input.recentYuckUntil > now;
  if (isYucking) {
    return {
      mood: "yuck",
      marqueeText: "🤢 呸呸呸…废纸好难吃!",
      ariaLabel: "机器人邮箱 · 嫌弃难吃：刚吃下废纸团",
    };
  }

  // 优先级 2：joy（乐 · 撒花庆祝 / 今日清空）与 cry（刚撕票大哭）
  const isCelebrating =
    typeof input.recentCelebrateUntil === "number" &&
    Number.isFinite(input.recentCelebrateUntil) &&
    input.recentCelebrateUntil > now;
  const isCrying =
    typeof input.recentCryUntil === "number" &&
    Number.isFinite(input.recentCryUntil) &&
    input.recentCryUntil > now;
  const allCleared = doneTickets.length > 0 && activeTickets.length === 0;

  if (isCelebrating) {
    return {
      mood: "joy",
      marqueeText: "🎉 搞定一条 · 继续加油!",
      ariaLabel: "机器人邮箱 · 开心庆祝：刚刚完成一条待办",
    };
  }

  if (isCrying) {
    return {
      mood: "cry",
      marqueeText: "😭 呜呜…撕掉了一张小票",
      ariaLabel: "机器人邮箱 · 委屈大哭：刚刚删除了一条待办",
    };
  }

  if (allCleared) {
    const mood = resolveCycledMood("joy", ["joy", "laugh", "happy"], input.expressionTick);
    return {
      mood,
      marqueeText: "✨ 今日全部清空 · 太棒啦!",
      ariaLabel: "机器人邮箱 · 开心庆祝：今日待办已全部清空",
    };
  }

  // 优先级 3：sad / cry（哀 · 堆积委屈 / 空闲轮播）
  if (activeTickets.length >= OVERLOAD_THRESHOLD) {
    const mood = resolveCycledMood("sad", OVERLOAD_EXPRESSION_CYCLE, input.expressionTick);
    return {
      mood,
      marqueeText: `💧 待办堆了 ${activeTickets.length} 条 · 先挑一条做吧…`,
      ariaLabel: `机器人邮箱 · 委屈提醒：待办堆积 ${activeTickets.length} 条`,
    };
  }

  if (tickets.length === 0) {
    const mood = resolveCycledMood("sad", IDLE_EXPRESSION_CYCLE, input.expressionTick);
    return {
      mood,
      marqueeText: "💤 空空如也 · 双击 Alt 记一笔~",
      ariaLabel: "机器人邮箱 · 瞌睡待机：暂无待办事项",
    };
  }

  // 优先级 4：happy（喜 · 元气微笑，1~4 条未完成待办，周期轮播 笑/大笑/难过/哭/开心）
  const latestActive = [...activeTickets].sort((a, b) => {
    if (b.createdAt !== a.createdAt) {
      return b.createdAt - a.createdAt;
    }
    return b.updatedAt - a.updatedAt;
  })[0]!;
  const summary = extractTicketSummary(latestActive.markdownText);
  const mood = resolveCycledMood("happy", IDLE_EXPRESSION_CYCLE, input.expressionTick);
  return {
    mood,
    marqueeText: `▶ 待办 ${activeTickets.length} 条 · ${summary}`,
    ariaLabel: `机器人邮箱 · 元气待机：待办 ${activeTickets.length} 条`,
  };
}

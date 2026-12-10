// src/renderer/common/markdown.ts
// 零依赖、严格 Escape-First、宏安全、零行号漂移的 Receipt-Flavored Markdown 引擎

export interface RenderReceiptMarkdownOptions {
  readonly interactiveTicketId?: string;
  readonly tailHtml?: string;
  readonly caretOffset?: number;
  readonly caretHtml?: string;
}

export interface ToggleTaskLineResult {
  readonly changed: boolean;
  readonly nextText: string;
}

const TASK_LINE_RENDER_RE = /^\s*[-*]\s+\[([ xX])\](?:\s+(.*)|\s*)$/;
const TASK_LINE_TOGGLE_RE = /^(\s*[-*]\s+\[)([ xX])(\](?:\s|$))/;
const HEADING_RE = /^(#{1,3})\s+(.*)$/;
const HR_RE = /^\s*(?:---+|\*\*\*+)\s*$/;
const UL_RE = /^\s*[-*]\s+(.*)$/;
const OL_RE = /^\s*(\d+\.)\s+(.*)$/;
const QUOTE_RE = /^\s*>\s?(.*)$/;

/**
 * 5 字符 HTML 转义（& < > " '），用于所有动态文本与 DOM 属性。
 */
export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * 严格 Escape-First 行内 Markdown 解析：
 * 1. 先执行 escapeHtml
 * 2. 提取行内代码槽为 \x00CODE_${idx}\x00 占位符，防止代码内 * / ~ 被误解析
 * 3. 依次解析 **bold**、~~del~~、*em*
 * 4. 使用函数回调 () => html 回填代码槽，彻底免疫 $& / $' / $` / $$ 替换宏注入
 */
export function parseInlineMarkdown(rawLine: string): string {
  let s = escapeHtml(rawLine);

  const codeSlots: string[] = [];
  s = s.replace(/`([^`]+)`/g, (_match, code: string) => {
    const idx = codeSlots.length;
    codeSlots.push(`<code class="md-inline-code">${code}</code>`);
    return `\x00CODE_${idx}\x00`;
  });

  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong class="md-bold">$1</strong>');
  s = s.replace(/~~([^~]+)~~/g, '<del class="md-del">$1</del>');
  s = s.replace(/(^|[^*])\*([^*]+)\*/g, '$1<em class="md-em">$2</em>');

  for (let idx = 0; idx < codeSlots.length; idx += 1) {
    const html = codeSlots[idx];
    if (html !== undefined) {
      s = s.replace(`\x00CODE_${idx}\x00`, () => html);
    }
  }

  return s;
}

function createUniqueCaretSentinel(source: string): string {
  let candidate = "\x00DRTCARET\x00";
  let seq = 0;
  while (source.includes(candidate)) {
    seq += 1;
    candidate = `\x00DRTCARET${seq}\x00`;
  }
  return candidate;
}

/**
 * 单遍物理行扫描渲染 Receipt-Flavored Markdown：
 * - 维护 inCode 围栏状态机，围栏内伪任务行绝不生成 .md-task / data-toggle-line
 * - 围栏后真实任务行携带真实物理行号 data-toggle-line="${i}"，与 toggleTaskLineAt / store 1:1 对齐
 * - opts.tailHtml 仅追加在最后一行末尾（含末行为未闭合开围栏的实时输入场景）
 * - opts.caretOffset + opts.caretHtml 支持将光标与预编辑串精确插入任意字符偏移处，
 *   末位复用 tailHtml 路径避免干扰行级语法，中间位置使用动态唯一哨兵 + 函数回调回填杜绝宏注入
 */
export function renderReceiptMarkdown(
  markdownText: string,
  opts?: RenderReceiptMarkdownOptions
): string {
  const baseTailHtml = opts?.tailHtml ?? "";
  const rawCaretHtml = opts?.caretHtml ?? "";
  const hasCaret =
    rawCaretHtml.length > 0 &&
    typeof opts?.caretOffset === "number" &&
    Number.isFinite(opts.caretOffset);

  let sourceText = markdownText;
  let tailHtml = baseTailHtml;
  let caretSentinel: string | null = null;

  if (hasCaret) {
    const clampedOffset = Math.max(
      0,
      Math.min(Math.trunc(opts.caretOffset as number), markdownText.length)
    );
    if (clampedOffset >= markdownText.length) {
      tailHtml = `${baseTailHtml}${rawCaretHtml}`;
    } else {
      caretSentinel = createUniqueCaretSentinel(markdownText);
      sourceText = `${markdownText.slice(0, clampedOffset)}${caretSentinel}${markdownText.slice(clampedOffset)}`;
    }
  }

  const lines = sourceText.split("\n");
  const interactiveTicketId = opts?.interactiveTicketId;
  const safeTicketAttr =
    interactiveTicketId !== undefined && interactiveTicketId.length > 0
      ? escapeHtml(interactiveTicketId)
      : "";
  const isInteractive = safeTicketAttr.length > 0;

  const out: string[] = [];
  let inCode = false;
  let codeBuf: string[] = [];
  let unclosedFenceTail = "";

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const isLast = i === lines.length - 1;
    const suffix = isLast ? tailHtml : "";

    const fenceProbe =
      caretSentinel !== null ? line.replace(caretSentinel, "") : line;
    if (fenceProbe.trim().startsWith("```")) {
      const fenceHasCaret = caretSentinel !== null && line.includes(caretSentinel);
      if (!inCode) {
        inCode = true;
        codeBuf = [];
        unclosedFenceTail = isLast ? suffix : "";
        if (fenceHasCaret && caretSentinel !== null) {
          out.push(caretSentinel);
        }
      } else {
        inCode = false;
        out.push(
          `<pre class="md-code"><code>${escapeHtml(codeBuf.join("\n"))}</code></pre>${
            fenceHasCaret && caretSentinel !== null ? caretSentinel : ""
          }${suffix}`
        );
        codeBuf = [];
        unclosedFenceTail = "";
      }
      continue;
    }

    if (inCode) {
      codeBuf.push(line);
      if (isLast) {
        unclosedFenceTail = suffix;
      }
      continue;
    }

    if (HR_RE.test(line)) {
      out.push(`<hr class="md-hr"/>${suffix}`);
      continue;
    }

    const headingMatch = HEADING_RE.exec(line);
    if (
      headingMatch &&
      headingMatch[1] !== undefined &&
      headingMatch[2] !== undefined
    ) {
      const level = headingMatch[1].length;
      out.push(
        `<div class="md-h md-h${level}">${parseInlineMarkdown(headingMatch[2])}${suffix}</div>`
      );
      continue;
    }

    const taskMatch = TASK_LINE_RENDER_RE.exec(line);
    if (taskMatch && taskMatch[1] !== undefined) {
      const checked = taskMatch[1].toLowerCase() === "x";
      const taskText = taskMatch[2] ?? "";
      const classes = `md-task${checked ? " checked" : ""}${isInteractive ? " interactive" : ""}`;
      const attrs = isInteractive
        ? ` data-toggle-ticket="${safeTicketAttr}" data-toggle-line="${i}"`
        : "";
      out.push(
        `<div class="${classes}"${attrs}><span class="md-chk">${checked ? "✓" : ""}</span><span class="md-task-txt">${parseInlineMarkdown(taskText)}${suffix}</span></div>`
      );
      continue;
    }

    const ulMatch = UL_RE.exec(line);
    if (ulMatch && ulMatch[1] !== undefined) {
      out.push(
        `<div class="md-li"><span class="md-bullet">▪</span><span class="md-li-txt">${parseInlineMarkdown(ulMatch[1])}${suffix}</span></div>`
      );
      continue;
    }

    const olMatch = OL_RE.exec(line);
    if (olMatch && olMatch[1] !== undefined && olMatch[2] !== undefined) {
      out.push(
        `<div class="md-li"><span class="md-num">${escapeHtml(olMatch[1])}</span><span class="md-li-txt">${parseInlineMarkdown(olMatch[2])}${suffix}</span></div>`
      );
      continue;
    }

    const quoteMatch = QUOTE_RE.exec(line);
    if (quoteMatch && quoteMatch[1] !== undefined) {
      out.push(
        `<div class="md-quote">${parseInlineMarkdown(quoteMatch[1])}${suffix}</div>`
      );
      continue;
    }

    const content = parseInlineMarkdown(line);
    const bodyHtml =
      content.length === 0 && suffix.length === 0 ? "&nbsp;" : `${content}${suffix}`;
    out.push(`<div class="md-p">${bodyHtml}</div>`);
  }

  if (inCode) {
    out.push(
      `<pre class="md-code"><code>${escapeHtml(codeBuf.join("\n"))}${unclosedFenceTail}</code></pre>`
    );
  }

  let html = out.join("");
  if (caretSentinel !== null) {
    html = html.includes(caretSentinel)
      ? html.replace(caretSentinel, () => rawCaretHtml)
      : `${html}${rawCaretHtml}`;
  }
  return html;
}

/**
 * 翻转指定物理行号的 Markdown 任务复选框（[ ] <-> [x]）。
 * 与 renderReceiptMarkdown 共享同一围栏代码块状态机：围栏行及围栏内部伪任务行一律拒绝修改。
 */
export function toggleTaskLineAt(
  markdownText: string,
  lineIndex: number
): ToggleTaskLineResult {
  const lines = markdownText.split("\n");
  if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= lines.length) {
    return { changed: false, nextText: markdownText };
  }

  let inCode = false;
  for (let i = 0; i <= lineIndex; i += 1) {
    const currentLine = lines[i] ?? "";
    if (currentLine.trim().startsWith("```")) {
      inCode = !inCode;
      if (i === lineIndex) {
        return { changed: false, nextText: markdownText };
      }
      continue;
    }
    if (i === lineIndex && inCode) {
      return { changed: false, nextText: markdownText };
    }
  }

  const target = lines[lineIndex];
  if (target === undefined) {
    return { changed: false, nextText: markdownText };
  }

  let changed = false;
  const replaced = target.replace(
    TASK_LINE_TOGGLE_RE,
    (_m, prefix: string, mark: string, suffix: string) => {
      changed = true;
      return `${prefix}${mark.toLowerCase() === "x" ? " " : "x"}${suffix}`;
    }
  );

  if (!changed) {
    return { changed: false, nextText: markdownText };
  }

  lines[lineIndex] = replaced;
  return { changed: true, nextText: lines.join("\n") };
}

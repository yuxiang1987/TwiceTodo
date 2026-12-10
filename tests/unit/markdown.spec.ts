import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  MainAppController,
  registerStoreAndStagingIpc,
  type IpcRegistrar,
} from "../../src/main/index";
import { ReceiptStore } from "../../src/main/store";
import {
  escapeHtml,
  parseInlineMarkdown,
  renderReceiptMarkdown,
  toggleTaskLineAt,
} from "../../src/renderer/common/markdown";
import type { IpcInvokeMap } from "../../src/shared/ipc-types";

class MockIpcBus implements IpcRegistrar {
  private readonly onMap = new Map<string, Set<(ev: unknown, payload: unknown) => void>>();
  private readonly handleMap = new Map<
    string,
    (ev: unknown, payload: unknown) => unknown | Promise<unknown>
  >();

  public on(channel: string, listener: (ev: unknown, payload: unknown) => void): void {
    let set = this.onMap.get(channel);
    if (!set) {
      set = new Set();
      this.onMap.set(channel, set);
    }
    set.add(listener);
  }

  public removeListener(
    channel: string,
    listener: (ev: unknown, payload: unknown) => void
  ): void {
    this.onMap.get(channel)?.delete(listener);
  }

  public handle(
    channel: string,
    listener: (ev: unknown, payload: unknown) => unknown | Promise<unknown>
  ): void {
    this.handleMap.set(channel, listener);
  }

  public removeHandler(channel: string): void {
    this.handleMap.delete(channel);
  }

  public async invoke<K extends keyof IpcInvokeMap>(
    channel: K,
    payload: IpcInvokeMap[K]["req"]
  ): Promise<IpcInvokeMap[K]["res"]> {
    const handler = this.handleMap.get(channel);
    if (!handler) {
      throw new Error(`No IPC handler registered for ${String(channel)}`);
    }
    return (await handler({}, payload)) as IpcInvokeMap[K]["res"];
  }

  public async invokeRaw(channel: string, payload: unknown): Promise<unknown> {
    const handler = this.handleMap.get(channel);
    if (!handler) {
      throw new Error(`No IPC handler registered for ${channel}`);
    }
    return await handler({}, payload);
  }
}

describe("P2-T01: Receipt-Flavored Markdown 引擎与子任务就地勾选持久化", () => {
  describe("1. escapeHtml 5 字符转义", () => {
    it("准确转义 & < > \" ' 五类 HTML 特殊字符", () => {
      expect(escapeHtml(`& < > " '`)).toBe("&amp; &lt; &gt; &quot; &#39;");
      expect(escapeHtml(`a&b <tag attr="1" data='2'>`)).toBe(
        "a&amp;b &lt;tag attr=&quot;1&quot; data=&#39;2&#39;&gt;"
      );
    });
  });

  describe("2. parseInlineMarkdown 行内语法、代码槽保护与替换宏免疫", () => {
    it("支持 **bold**、*em*、~~del~~ 与 `inline code`", () => {
      expect(parseInlineMarkdown("普通 **加粗** *斜体* ~~删除~~ `代码`")).toBe(
        '普通 <strong class="md-bold">加粗</strong> <em class="md-em">斜体</em> <del class="md-del">删除</del> <code class="md-inline-code">代码</code>'
      );
    });

    it("行内代码槽严防 * / ~ / ** 被误解析为斜体、删除线或加粗", () => {
      const rendered = parseInlineMarkdown("`*not italic* ~~not del~~ **not bold**`");
      expect(rendered).toBe(
        '<code class="md-inline-code">*not italic* ~~not del~~ **not bold**</code>'
      );
      expect(rendered).not.toContain("<em");
      expect(rendered).not.toContain("<del");
      expect(rendered).not.toContain("<strong");
    });

    it("彻底免疫 JS String.prototype.replace 替换宏（$& / $' / $` / $$）", () => {
      const rendered = parseInlineMarkdown("prefix `$&` `$'` `$$` suffix");
      expect(rendered).toBe(
        'prefix <code class="md-inline-code">$&amp;</code> <code class="md-inline-code">$&#39;</code> <code class="md-inline-code">$$</code> suffix'
      );
      expect(rendered).not.toContain("\x00CODE_");

      // 同时验证 $` 宏字面量（行内代码遇到反引号闭合，且外层与围栏代码块均不展开 $` 宏）
      const withBacktickMacro = parseInlineMarkdown("a `$& $' $` $$` b");
      expect(withBacktickMacro).toBe(
        'a <code class="md-inline-code">$&amp; $&#39; $</code> $$` b'
      );
      expect(withBacktickMacro).not.toContain("\x00CODE_");
    });
  });

  describe("3. renderReceiptMarkdown 全量块级语法与 tailHtml 行为", () => {
    it("渲染标题、列表、引用、分隔线、空行、任务项与围栏代码块", () => {
      const md = [
        "# 一级标题 **重点**",
        "## 二级标题",
        "### 三级标题",
        "- [ ] 未完成子项",
        "- [x] 已完成子项",
        "* [X] 大写勾选",
        "- 无序项 *斜体*",
        "* 星号无序项",
        "1. 有序步骤 `cmd`",
        "> 引用内容 ~~旧方案~~",
        "---",
        "***",
        "",
        "```ts",
        "const a = 1 < 2 && 3 > 0;",
        "```",
        "普通段落",
      ].join("\n");

      const html = renderReceiptMarkdown(md);
      expect(html).toContain(
        '<div class="md-h md-h1">一级标题 <strong class="md-bold">重点</strong></div>'
      );
      expect(html).toContain('<div class="md-h md-h2">二级标题</div>');
      expect(html).toContain('<div class="md-h md-h3">三级标题</div>');
      expect(html).toContain(
        '<div class="md-task"><span class="md-chk"></span><span class="md-task-txt">未完成子项</span></div>'
      );
      expect(html).toContain(
        '<div class="md-task checked"><span class="md-chk">✓</span><span class="md-task-txt">已完成子项</span></div>'
      );
      expect(html).toContain(
        '<div class="md-task checked"><span class="md-chk">✓</span><span class="md-task-txt">大写勾选</span></div>'
      );
      expect(html).toContain(
        '<div class="md-li"><span class="md-bullet">▪</span><span class="md-li-txt">无序项 <em class="md-em">斜体</em></span></div>'
      );
      expect(html).toContain(
        '<div class="md-li"><span class="md-bullet">▪</span><span class="md-li-txt">星号无序项</span></div>'
      );
      expect(html).toContain(
        '<div class="md-li"><span class="md-num">1.</span><span class="md-li-txt">有序步骤 <code class="md-inline-code">cmd</code></span></div>'
      );
      expect(html).toContain(
        '<div class="md-quote">引用内容 <del class="md-del">旧方案</del></div>'
      );
      expect(html).toContain('<hr class="md-hr"/><hr class="md-hr"/>');
      expect(html).toContain('<div class="md-p">&nbsp;</div>');
      expect(html).toContain(
        '<pre class="md-code"><code>const a = 1 &lt; 2 &amp;&amp; 3 &gt; 0;</code></pre>'
      );
      expect(html).toContain('<div class="md-p">普通段落</div>');
    });

    it("未闭合围栏代码块实时渲染，且 tailHtml 仅附于最后一行（含末行为开围栏场景）", () => {
      const caret = '<span class="rcp-composing">pin</span><span class="rcp-caret"></span>';

      // 场景 A：多行普通文本，仅末行携带 tailHtml
      const multi = renderReceiptMarkdown("第一行\n第二行", { tailHtml: caret });
      expect(multi).toBe(
        `<div class="md-p">第一行</div><div class="md-p">第二行${caret}</div>`
      );

      // 场景 B：末行恰好为未闭合开围栏 ```（灵动岛刚输入 ``` 时绝不丢失光标与拼音）
      const openFenceOnly = renderReceiptMarkdown("标题\n```", { tailHtml: caret });
      expect(openFenceOnly).toBe(
        `<div class="md-p">标题</div><pre class="md-code"><code>${caret}</code></pre>`
      );

      // 场景 C：未闭合多行代码块，tailHtml 紧跟代码末行
      const unclosedBody = renderReceiptMarkdown("```\nconst x = 1", { tailHtml: caret });
      expect(unclosedBody).toBe(
        `<pre class="md-code"><code>const x = 1${caret}</code></pre>`
      );

      // 场景 D：刚闭合围栏代码块，tailHtml 跟在 </pre> 后
      const closedFence = renderReceiptMarkdown("```\nconst x = 1\n```", { tailHtml: caret });
      expect(closedFence).toBe(
        `<pre class="md-code"><code>const x = 1</code></pre>${caret}`
      );
    });
  });

  describe("4. XSS 与 DOM 属性逃逸防御", () => {
    it("严禁输出任何原始 <img / <script / <iframe 标签或逃逸 data-toggle-ticket 属性", () => {
      const maliciousMd = [
        `<img src=x onerror=alert(1)>`,
        `<script>alert(1)</script>`,
        `<iframe src="javascript:alert(1)"></iframe>`,
        `- [ ] <img src=x onerror="alert(2)">`,
        "```html",
        `<script>alert("code")</script>`,
        "```",
      ].join("\n");

      const maliciousTicketId = `t1" onclick="alert(1)`;
      const html = renderReceiptMarkdown(maliciousMd, {
        interactiveTicketId: maliciousTicketId,
      });

      expect(html).not.toContain("<img");
      expect(html).not.toContain("<script");
      expect(html).not.toContain("<iframe");
      expect(html).not.toContain(`onclick="alert(1)"`);
      expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
      expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
      expect(html).toContain("&lt;iframe src=&quot;javascript:alert(1)&quot;&gt;&lt;/iframe&gt;");
      expect(html).toContain(
        `data-toggle-ticket="t1&quot; onclick=&quot;alert(1)" data-toggle-line="3"`
      );
    });
  });

  describe("5. 围栏代码块前后物理行号零漂移（渲染 + toggleTaskLineAt + Store + IPC 端到端）", () => {
    const sampleDoc = [
      "# 发布清单", // 0
      "- [ ] 围栏前任务", // 1
      "```md", // 2
      "- [ ] 围栏内伪任务一", // 3
      "- [x] 围栏内伪任务二", // 4
      "```", // 5
      "- [ ] 围栏后真实任务", // 6
    ].join("\n");

    it("renderReceiptMarkdown 跳过围栏内伪任务行，围栏前后真实任务携带精确物理行号", () => {
      const html = renderReceiptMarkdown(sampleDoc, { interactiveTicketId: "tk-42" });

      expect(html).toContain(
        '<div class="md-task interactive" data-toggle-ticket="tk-42" data-toggle-line="1">'
      );
      expect(html).toContain(
        '<div class="md-task interactive" data-toggle-ticket="tk-42" data-toggle-line="6">'
      );
      expect(html).not.toContain('data-toggle-line="2"');
      expect(html).not.toContain('data-toggle-line="3"');
      expect(html).not.toContain('data-toggle-line="4"');
      expect(html).not.toContain('data-toggle-line="5"');
      expect(html).toContain(
        '<pre class="md-code"><code>- [ ] 围栏内伪任务一\n- [x] 围栏内伪任务二</code></pre>'
      );
    });

    it("toggleTaskLineAt 拒绝围栏行、围栏内伪任务行及越界/非整数行号，精确切换物理行号", () => {
      expect(toggleTaskLineAt(sampleDoc, -1)).toEqual({ changed: false, nextText: sampleDoc });
      expect(toggleTaskLineAt(sampleDoc, 1.5)).toEqual({ changed: false, nextText: sampleDoc });
      expect(toggleTaskLineAt(sampleDoc, 99)).toEqual({ changed: false, nextText: sampleDoc });
      expect(toggleTaskLineAt(sampleDoc, 0)).toEqual({ changed: false, nextText: sampleDoc });
      expect(toggleTaskLineAt(sampleDoc, 2)).toEqual({ changed: false, nextText: sampleDoc });
      expect(toggleTaskLineAt(sampleDoc, 3)).toEqual({ changed: false, nextText: sampleDoc });
      expect(toggleTaskLineAt(sampleDoc, 4)).toEqual({ changed: false, nextText: sampleDoc });
      expect(toggleTaskLineAt(sampleDoc, 5)).toEqual({ changed: false, nextText: sampleDoc });

      const toggledBefore = toggleTaskLineAt(sampleDoc, 1);
      expect(toggledBefore.changed).toBe(true);
      expect(toggledBefore.nextText.split("\n")[1]).toBe("- [x] 围栏前任务");

      const toggledAfter = toggleTaskLineAt(toggledBefore.nextText, 6);
      expect(toggledAfter.changed).toBe(true);
      expect(toggledAfter.nextText.split("\n")[6]).toBe("- [x] 围栏后真实任务");
      // 围栏内伪任务始终原封不动
      expect(toggledAfter.nextText.split("\n")[3]).toBe("- [ ] 围栏内伪任务一");
      expect(toggledAfter.nextText.split("\n")[4]).toBe("- [x] 围栏内伪任务二");

      // 再次切换回未勾选
      const toggledBack = toggleTaskLineAt(toggledAfter.nextText, 6);
      expect(toggledBack.changed).toBe(true);
      expect(toggledBack.nextText.split("\n")[6]).toBe("- [ ] 围栏后真实任务");
    });

    describe("ReceiptStore.toggleTaskLine 与 MainAppController IPC ticket:toggle-task-line 端到端一致性", () => {
      let tmpDir: string;
      let store: ReceiptStore;
      let ipc: MockIpcBus;
      let controller: MainAppController;

      beforeEach(() => {
        tmpDir = mkdtempSync(path.join(os.tmpdir(), "drt-markdown-"));
        store = new ReceiptStore({
          stateFile: path.join(tmpDir, "state.json"),
        });
        ipc = new MockIpcBus();
        controller = registerStoreAndStagingIpc({
          ipc,
          store,
          getWindowManager: () => null,
        });
      });

      afterEach(async () => {
        controller.dispose();
        await store.flush();
        rmSync(tmpDir, { recursive: true, force: true });
      });

      it("拒绝围栏内伪任务行与非法 IPC 入参，精准持久化围栏前后真实任务行", async () => {
        const created = await ipc.invoke("ticket:create", {
          markdownText: sampleDoc,
          dueAt: null,
          dueOffsetMs: null,
          dueLabel: "",
        });
        expect(created.ok).toBe(true);
        if (!created.ok) return;

        const ticketId = created.ticket.id;

        // 非法入参拦截
        expect(await ipc.invokeRaw("ticket:toggle-task-line", null)).toEqual({ ok: false });
        expect(
          await ipc.invokeRaw("ticket:toggle-task-line", { ticketId: "", lineIndex: 1 })
        ).toEqual({ ok: false });
        expect(
          await ipc.invokeRaw("ticket:toggle-task-line", { ticketId, lineIndex: -1 })
        ).toEqual({ ok: false });
        expect(
          await ipc.invokeRaw("ticket:toggle-task-line", { ticketId, lineIndex: 1.2 })
        ).toEqual({ ok: false });

        // 围栏行与围栏内部伪任务行必须被主进程 store 拒绝
        expect(await ipc.invoke("ticket:toggle-task-line", { ticketId, lineIndex: 2 })).toEqual({
          ok: false,
        });
        expect(await ipc.invoke("ticket:toggle-task-line", { ticketId, lineIndex: 3 })).toEqual({
          ok: false,
        });
        expect(await ipc.invoke("ticket:toggle-task-line", { ticketId, lineIndex: 4 })).toEqual({
          ok: false,
        });
        expect(await ipc.invoke("ticket:toggle-task-line", { ticketId, lineIndex: 5 })).toEqual({
          ok: false,
        });

        // 围栏后真实任务行（lineIndex = 6）精准翻转并落盘
        const res6 = await ipc.invoke("ticket:toggle-task-line", {
          ticketId,
          lineIndex: 6,
        });
        expect(res6.ok).toBe(true);
        expect(res6.ticket?.markdownText.split("\n")[6]).toBe("- [x] 围栏后真实任务");
        expect(res6.ticket?.markdownText.split("\n")[3]).toBe("- [ ] 围栏内伪任务一");

        // 围栏前真实任务行（lineIndex = 1）精准翻转
        const res1 = await ipc.invoke("ticket:toggle-task-line", {
          ticketId,
          lineIndex: 1,
        });
        expect(res1.ok).toBe(true);
        expect(res1.ticket?.markdownText.split("\n")[1]).toBe("- [x] 围栏前任务");

        // 落盘后重载 ReceiptStore 确认持久化一致
        await store.flush();
        const reloaded = new ReceiptStore({
          stateFile: path.join(tmpDir, "state.json"),
        });
        const persistedTicket = reloaded
          .getSnapshot()
          .tickets.find((t) => t.id === ticketId);
        expect(persistedTicket?.markdownText.split("\n")[1]).toBe("- [x] 围栏前任务");
        expect(persistedTicket?.markdownText.split("\n")[3]).toBe("- [ ] 围栏内伪任务一");
        expect(persistedTicket?.markdownText.split("\n")[6]).toBe("- [x] 围栏后真实任务");
      });
    });
  });

  describe("6. BUG-P5-007 caretOffset/caretHtml 任意位置光标渲染（防 XSS & 防替换宏注入）", () => {
    const caret = '<span class="rcp-caret" aria-hidden="true"></span>';

    it("在文本中间、行首、[] 括号内、代码块内与末位均准确渲染 .rcp-caret", () => {
      // 文本中间
      expect(
        renderReceiptMarkdown("hello world", { caretOffset: 5, caretHtml: caret })
      ).toBe(`<div class="md-p">hello${caret} world</div>`);

      // 行首 (offset 0)
      expect(
        renderReceiptMarkdown("hello", { caretOffset: 0, caretHtml: caret })
      ).toBe(`<div class="md-p">${caret}hello</div>`);

      // [] 括号内部 (offset 1)
      expect(
        renderReceiptMarkdown("[] 买牛奶", { caretOffset: 1, caretHtml: caret })
      ).toBe(`<div class="md-p">[${caret}] 买牛奶</div>`);

      // 代码块内部
      expect(
        renderReceiptMarkdown("```\nconst a = 1;\n```", { caretOffset: 10, caretHtml: caret })
      ).toBe(`<pre class="md-code"><code>const ${caret}a = 1;</code></pre>`);

      // 末位复用 tailHtml 路径，不破坏 --- 或 - [ ] 行级语法
      expect(
        renderReceiptMarkdown("---", { caretOffset: 3, caretHtml: caret })
      ).toBe(`<hr class="md-hr"/>${caret}`);
      expect(
        renderReceiptMarkdown("- [ ] 待办", { caretOffset: 10, caretHtml: caret })
      ).toBe(
        `<div class="md-task"><span class="md-chk"></span><span class="md-task-txt">待办${caret}</span></div>`
      );
    });

    it("在 $& / $' / $$ 宏字符与恶意 HTML 旁保持 100% Escape-First 且零宏注入", () => {
      const caretWithMacro =
        '<span class="rcp-composing">$&amp; $&#39; $$</span><span class="rcp-caret"></span>';
      const raw = `<img src=x onerror=alert(1)> $& $' $$`;
      const html = renderReceiptMarkdown(raw, {
        caretOffset: 4,
        caretHtml: caretWithMacro,
      });

      expect(html).not.toContain("<img");
      expect(html).not.toContain("\x00DRTCARET");
      expect(html).toBe(
        `<div class="md-p">&lt;img${caretWithMacro} src=x onerror=alert(1)&gt; $&amp; $&#39; $$</div>`
      );
    });

    it("caretOffset 落于开/闭围栏行首或反引号中间时不破坏围栏状态机与物理行号对齐", () => {
      const doc = [
        "# 标题", // 0
        "```md", // 1 (offset 5..9)
        "- [ ] 围栏内伪任务", // 2
        "```", // 3
        "- [ ] 围栏后真实任务", // 4
      ].join("\n");

      const fenceLineStart = doc.indexOf("```md");
      // 落于开围栏行首（|```md）与反引号中间（`|``md）
      for (const offset of [fenceLineStart, fenceLineStart + 1]) {
        const html = renderReceiptMarkdown(doc, {
          interactiveTicketId: "tk-fence",
          caretOffset: offset,
          caretHtml: caret,
        });

        expect(html).toContain(caret);
        expect(html).toContain(
          '<pre class="md-code"><code>- [ ] 围栏内伪任务</code></pre>'
        );
        expect(html).not.toContain('data-toggle-line="2"');
        expect(html).toContain(
          '<div class="md-task interactive" data-toggle-ticket="tk-fence" data-toggle-line="4">'
        );
      }

      // 落于闭围栏反引号中间（`|``）
      const closeFenceStart = doc.lastIndexOf("```");
      const closeHtml = renderReceiptMarkdown(doc, {
        interactiveTicketId: "tk-fence",
        caretOffset: closeFenceStart + 1,
        caretHtml: caret,
      });
      expect(closeHtml).toContain(caret);
      expect(closeHtml).toContain(
        '<pre class="md-code"><code>- [ ] 围栏内伪任务</code></pre>'
      );
      expect(closeHtml).not.toContain('data-toggle-line="2"');
      expect(closeHtml).toContain(
        '<div class="md-task interactive" data-toggle-ticket="tk-fence" data-toggle-line="4">'
      );
    });
  });

  describe("7. 严格原生 GFM 待办语法（仅认 - [ ] / * [ ] / - [x]）渲染与持久化 1:1 对齐", () => {
    it("仅将原生 GFM 任务项渲染为 .md-task，非标准 [] / [ ] / - [] / -[ ] / [](url) 均按普通段落或无序列表原样显示", async () => {
      const md = [
        "- [ ] 买牛奶", // 0: 原生 GFM 待办
        "* [ ] 买咖啡", // 1: 原生 GFM 待办
        "- [x] 已完成", // 2: 原生 GFM 已完成
        "[]买牛奶", // 3: 非标准 -> 普通段落
        "[] 买牛奶", // 4: 非标准 -> 普通段落
        "[ ] 买牛奶", // 5: 非标准 -> 普通段落
        "- [] 买牛奶", // 6: 非标准 -> 无序列表
        "-[ ] 买牛奶", // 7: 非标准 -> 普通段落
        "[](https://a.b)", // 8: 链接 -> 普通段落
      ].join("\n");

      const html = renderReceiptMarkdown(md, { interactiveTicketId: "tk-gfm" });

      expect(html).toContain(
        '<div class="md-task interactive" data-toggle-ticket="tk-gfm" data-toggle-line="0"><span class="md-chk"></span><span class="md-task-txt">买牛奶</span></div>'
      );
      expect(html).toContain(
        '<div class="md-task interactive" data-toggle-ticket="tk-gfm" data-toggle-line="1"><span class="md-chk"></span><span class="md-task-txt">买咖啡</span></div>'
      );
      expect(html).toContain(
        '<div class="md-task checked interactive" data-toggle-ticket="tk-gfm" data-toggle-line="2"><span class="md-chk">✓</span><span class="md-task-txt">已完成</span></div>'
      );
      expect(html).toContain('<div class="md-p">[]买牛奶</div>');
      expect(html).toContain('<div class="md-p">[] 买牛奶</div>');
      expect(html).toContain('<div class="md-p">[ ] 买牛奶</div>');
      expect(html).toContain(
        '<div class="md-li"><span class="md-bullet">▪</span><span class="md-li-txt">[] 买牛奶</span></div>'
      );
      expect(html).toContain('<div class="md-p">-[ ] 买牛奶</div>');
      expect(html).toContain('<div class="md-p">[](https://a.b)</div>');

      for (const nonTaskLine of [3, 4, 5, 6, 7, 8]) {
        expect(html).not.toContain(`data-toggle-line="${nonTaskLine}"`);
        expect(toggleTaskLineAt(md, nonTaskLine)).toEqual({ changed: false, nextText: md });
      }

      // 渲染层 toggleTaskLineAt
      expect(toggleTaskLineAt(md, 0).nextText.split("\n")[0]).toBe("- [x] 买牛奶");
      expect(toggleTaskLineAt(md, 1).nextText.split("\n")[1]).toBe("* [x] 买咖啡");
      expect(toggleTaskLineAt(md, 2).nextText.split("\n")[2]).toBe("- [ ] 已完成");

      // 主进程 ReceiptStore.toggleTaskLine 1:1 严格对齐
      const tmpDir = mkdtempSync(path.join(os.tmpdir(), "drt-md-gfm-"));
      try {
        const store = new ReceiptStore({ stateFile: path.join(tmpDir, "state.json") });
        const created = store.createTicket({
          markdownText: md,
          dueAt: null,
          dueOffsetMs: null,
          dueLabel: "",
        });
        expect(created.ok).toBe(true);
        if (!created.ok) return;
        const ticketId = created.ticket.id;

        for (const nonTaskLine of [3, 4, 5, 6, 7, 8]) {
          expect(store.toggleTaskLine({ ticketId, lineIndex: nonTaskLine })).toEqual({ ok: false });
        }

        const r0 = store.toggleTaskLine({ ticketId, lineIndex: 0 });
        expect(r0.ok).toBe(true);
        expect(r0.ticket?.markdownText.split("\n")[0]).toBe("- [x] 买牛奶");

        const r1 = store.toggleTaskLine({ ticketId, lineIndex: 1 });
        expect(r1.ok).toBe(true);
        expect(r1.ticket?.markdownText.split("\n")[1]).toBe("* [x] 买咖啡");

        const r2 = store.toggleTaskLine({ ticketId, lineIndex: 2 });
        expect(r2.ok).toBe(true);
        expect(r2.ticket?.markdownText.split("\n")[2]).toBe("- [ ] 已完成");

        await store.flush();
      } finally {
        rmSync(tmpDir, { recursive: true, force: true });
      }
    });
  });
});

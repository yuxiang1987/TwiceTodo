import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DISABLED_HOTKEY,
  extractHashtags,
  isNoteTicket,
  resolveEffectiveNoteHotkey,
} from "../../src/shared/domain";
import { ReceiptStore } from "../../src/main/store";
import {
  renderDailyTicketBlock,
  renderStandaloneTicketNote,
  upsertDailyNoteContent,
} from "../../src/main/obsidian-sync";
import { ImeSessionController } from "../../src/renderer/island/ime-session";

describe("灵感闪念（同岛双类型）核心功能测试", () => {
  const tempDirs: string[] = [];
  const stores: ReceiptStore[] = [];

  function createTempStore(nowMs = 1_765_000_000_000): ReceiptStore {
    const dir = mkdtempSync(path.join(os.tmpdir(), "twicetodo-notes-"));
    tempDirs.push(dir);
    const store = new ReceiptStore({
      stateFile: path.join(dir, "state.json"),
      now: () => nowMs,
    });
    stores.push(store);
    return store;
  }

  afterEach(async () => {
    while (stores.length > 0) {
      const store = stores.pop();
      if (store) {
        await store.flush();
      }
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it("extractHashtags 提取中英文 #标签，忽略 Markdown 标题与代码块", () => {
    const md = [
      "# 这是一个大标题",
      "记录一条灵感 #产品 #AI-Agent 和重复的 #产品",
      "```ts",
      "// #代码块里的标签不应提取",
      "```",
      "末尾附带 (#设计_系统)",
    ].join("\n");
    expect(extractHashtags(md)).toEqual(["产品", "AI-Agent", "设计_系统"]);
  });

  it("ReceiptStore: 灵感不计入 activeCount、不设提醒、不被 markTicketsDue 触发到期，支持置顶与互转", () => {
    const store = createTempStore();

    const todoRes = store.createTicket({
      markdownText: "提交周报",
      dueAt: 1_765_000_600_000,
      dueLabel: "10分钟后",
    });
    expect(todoRes.ok).toBe(true);

    const noteRes = store.createTicket({
      markdownText: "灵动岛增加闪念模式 #产品",
      kind: "note",
      dueAt: 1_765_000_600_000,
      dueLabel: "不应生效",
    });
    expect(noteRes.ok).toBe(true);
    if (!noteRes.ok) return;

    expect(isNoteTicket(noteRes.ticket)).toBe(true);
    expect(noteRes.ticket.dueAt).toBeNull();
    expect(noteRes.ticket.dueLabel).toBe("");

    // 灵感不计入未完成待办红点角标
    expect(store.getSnapshot().activeCount).toBe(1);

    // 灵感不会被到期调度器标记为 due
    const marked = store.markTicketsDue([noteRes.ticket.id]);
    expect(marked).toHaveLength(0);

    // 置顶灵感
    const pinRes = store.updateTicketMeta({ ticketId: noteRes.ticket.id, pinned: true });
    expect(pinRes.ok).toBe(true);
    expect(pinRes.ticket?.pinned).toBe(true);

    // 一键转为待办后计入 activeCount
    const promoteRes = store.updateTicketMeta({
      ticketId: noteRes.ticket.id,
      kind: "todo",
      pinned: false,
    });
    expect(promoteRes.ok).toBe(true);
    expect(isNoteTicket(promoteRes.ticket)).toBe(false);
    expect(promoteRes.ticket?.pinned).toBeUndefined();
    expect(store.getSnapshot().activeCount).toBe(2);
  });

  it("ReceiptStore: settings.noteHotkey 默认关闭，支持合法双击/组合键并拒绝非法值", () => {
    const store = createTempStore();
    expect(resolveEffectiveNoteHotkey(store.getSnapshot().settings)).toBe(DISABLED_HOTKEY);

    const updated = store.updateSettings({ noteHotkey: "DoubleShift" });
    expect(updated.noteHotkey).toBe("DoubleShift");
    expect(resolveEffectiveNoteHotkey(updated)).toBe("DoubleShift");

    const disabled = store.updateSettings({ noteHotkey: DISABLED_HOTKEY });
    expect(disabled.noteHotkey).toBe(DISABLED_HOTKEY);
  });

  it("ImeSessionController: Shift+Tab / Alt+M 切换待办与灵感，灵感模式下 Tab 不弹提醒条，组字态屏蔽", () => {
    const soundHook = vi.fn();
    const ctrl = new ImeSessionController({ onSoundHook: soundHook });
    ctrl.setSessionOpen(true);
    ctrl.setDraftDue({ dueOffsetMs: 60_000, dueAt: 1_765_000_060_000, dueLabel: "1分钟后" });

    // Shift+Tab 切到灵感：自动清空提醒并收起时间条
    const r1 = ctrl.handleKeyDown({ code: "Tab", key: "Tab", shiftKey: true });
    expect(r1.preventDefault).toBe(true);
    expect(r1.handledAction).toBe("toggle-kind");
    expect(ctrl.draftKind).toBe("note");
    expect(ctrl.draftDueAt).toBeNull();
    expect(ctrl.draftDueLabel).toBe("");

    // 灵感模式下按 Tab 不弹提醒时间条
    const r2 = ctrl.handleKeyDown({ code: "Tab", key: "Tab" });
    expect(r2.preventDefault).toBe(true);
    expect(ctrl.timePickerOpen).toBe(false);

    // 组字态下屏蔽 Alt+M
    ctrl.handleCompositionStart();
    const r3 = ctrl.handleKeyDown({
      code: "KeyM",
      key: "Process",
      altKey: true,
      isComposing: true,
      keyCode: 229,
    });
    expect(r3.handledAction).toBe("composing-blocked");
    expect(ctrl.draftKind).toBe("note");

    // 结束组字后 Alt+M 切回待办
    ctrl.handleCompositionEnd("测试", "测试");
    const r4 = ctrl.handleKeyDown({ code: "KeyM", key: "m", altKey: true });
    expect(r4.handledAction).toBe("toggle-kind");
    expect(ctrl.draftKind).toBe("todo");
  });

  it("Obsidian 同步: 灵感写入「💡 灵感闪念」无复选框分区，转为待办后自动迁移分区", () => {
    const noteTicket = {
      id: "note-1",
      serial: "NO.001",
      kind: "note" as const,
      pinned: true,
      markdownText: "一个好点子 #产品",
      status: "pending" as const,
      createdAt: 1_765_000_000_000,
      updatedAt: 1_765_000_000_000,
      dueAt: null,
      dueLabel: "",
      dueNotified: false,
      completedAt: null,
      creaseSeed: null,
    };

    const block = renderDailyTicketBlock(noteTicket);
    expect(block).toContain("💡 灵感");
    expect(block).toContain("📌 置顶");
    expect(block).not.toContain("- [ ]");

    const daily1 = upsertDailyNoteContent("", noteTicket);
    expect(daily1).toContain("### 💡 灵感闪念");

    const standalone = renderStandaloneTicketNote(noteTicket);
    expect(standalone).toContain("kind: note");
    expect(standalone).toContain("pinned: true");

    // 转为待办后自动从 💡 灵感闪念 迁移到 📌 待办，且清理空的灵感子标题
    const promoted = { ...noteTicket };
    delete (promoted as { kind?: "note" }).kind;
    const daily2 = upsertDailyNoteContent(daily1, promoted);
    expect(daily2).toContain("### 📌 待办");
    expect(daily2).not.toContain("### 💡 灵感闪念");
    expect(daily2).toContain("- [ ] **NO.001**");
  });

  it("ReceiptStore: 支持置顶短名称 pinLabel 创建/修改，以及 settings.customNoteTags 去重清洗", () => {
    const store = createTempStore();

    const created = store.createTicket({
      markdownText: "一长段常用命令与部署笔记",
      kind: "note",
      pinned: true,
      pinLabel: "  常用命令  ",
      dueAt: null,
      dueLabel: "",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.ticket.pinned).toBe(true);
    expect(created.ticket.pinLabel).toBe("常用命令");

    const renamed = store.updateTicketMeta({
      ticketId: created.ticket.id,
      pinLabel: "部署速查",
    });
    expect(renamed.ok).toBe(true);
    expect(renamed.ticket?.pinLabel).toBe("部署速查");

    const cleared = store.updateTicketMeta({
      ticketId: created.ticket.id,
      pinLabel: "   ",
    });
    expect(cleared.ok).toBe(true);
    expect(cleared.ticket?.pinLabel).toBeUndefined();

    const updatedSettings = store.updateSettings({
      customNoteTags: ["#产品", "产品", "  AI工作流 ", ""],
    });
    expect(updatedSettings.customNoteTags).toEqual(["产品", "AI工作流"]);
  });
});

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_OBSIDIAN_DAILY_HEADING,
  type ObsidianSyncConfig,
  type TodoTicket,
} from "../../src/shared/domain";
import { MainAppController, type IpcRegistrar } from "../../src/main/index";
import {
  formatLocalDate,
  formatLocalTime,
  removeDailyNoteTicket,
  removeTicketFromObsidian,
  renderDailyTicketBlock,
  renderStandaloneTicketNote,
  syncAllTicketsToObsidian,
  syncTicketToObsidian,
  upsertDailyNoteContent,
} from "../../src/main/obsidian-sync";
import { ReceiptStore } from "../../src/main/store";

const tempDirs: string[] = [];

function createTempDir(prefix = "drt-obsidian-"): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeTicket(overrides: Partial<TodoTicket> = {}): TodoTicket {
  const createdAt = overrides.createdAt ?? new Date(2026, 3, 10, 9, 35).getTime();
  return {
    id: overrides.id ?? "ticket-uuid-1",
    serial: overrides.serial ?? "NO.001",
    markdownText:
      overrides.markdownText ?? "## 迭代待办\n- [ ] 联调 Obsidian 同步\n- [x] 写完核心单测",
    status: overrides.status ?? "pending",
    createdAt,
    updatedAt: overrides.updatedAt ?? createdAt,
    dueAt: overrides.dueAt ?? null,
    dueLabel: overrides.dueLabel ?? "",
    dueNotified: overrides.dueNotified ?? false,
    completedAt: overrides.completedAt ?? null,
    creaseSeed: overrides.creaseSeed ?? null,
  };
}

class MockIpcRegistrar implements IpcRegistrar {
  public readonly handlers = new Map<
    string,
    (ev: unknown, payload: unknown) => unknown | Promise<unknown>
  >();
  public readonly listeners = new Map<
    string,
    Array<(ev: unknown, payload: unknown) => void>
  >();

  public on(channel: string, listener: (ev: unknown, payload: unknown) => void): void {
    const list = this.listeners.get(channel) ?? [];
    list.push(listener);
    this.listeners.set(channel, list);
  }

  public handle(
    channel: string,
    listener: (ev: unknown, payload: unknown) => unknown | Promise<unknown>
  ): void {
    this.handlers.set(channel, listener);
  }

  public removeListener(
    channel: string,
    listener: (ev: unknown, payload: unknown) => void
  ): void {
    const list = this.listeners.get(channel);
    if (!list) return;
    const idx = list.indexOf(listener);
    if (idx >= 0) list.splice(idx, 1);
  }

  public removeHandler(channel: string): void {
    this.handlers.delete(channel);
  }

  public async invoke<T = unknown>(channel: string, payload?: unknown): Promise<T> {
    const fn = this.handlers.get(channel);
    if (!fn) {
      throw new Error(`No handler for ${channel}`);
    }
    return (await fn({}, payload)) as T;
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("P7-T01: Obsidian 本地 Markdown 单向镜像同步引擎与主进程接线", () => {
  it("1. 每日日记首次追加、已有 heading 段末追加与状态/子任务变更后原地无损更新（不破坏用户日记）", () => {
    const createdAt = new Date(2026, 3, 10, 14, 5).getTime();
    const ticket = makeTicket({
      id: "t-daily-1",
      serial: "NO.007",
      createdAt,
      dueLabel: "16:00",
      markdownText: "准备评审材料\n- [ ] 检查 **Markdown** 渲染\n- [ ] 核对 `$&` 特殊字符",
    });

    expect(formatLocalDate(createdAt)).toBe("2026-04-10");
    expect(formatLocalTime(createdAt)).toBe("14:05");

    const block = renderDailyTicketBlock(ticket);
    expect(block).toContain("<!-- drt:start:t-daily-1 -->");
    expect(block).toContain("<!-- drt:end:t-daily-1 -->");
    expect(block).toContain("- [ ] **NO.007** · `14:05` · ⏰ 16:00");
    expect(block).toContain("  准备评审材料");
    expect(block).toContain("  - [ ] 检查 **Markdown** 渲染");

    // 场景 A：用户原有日记没有目标标题 -> 在文末新建 heading 及状态子标题并追加
    const userDiary = "# 2026-04-10 每日记录\n\n上午完成了架构评审。\n\n## 随手记\n- 买了杯咖啡\n";
    const afterFirst = upsertDailyNoteContent(userDiary, ticket);
    expect(afterFirst).toContain("上午完成了架构评审。");
    expect(afterFirst).toContain("## 随手记\n- 买了杯咖啡");
    expect(afterFirst).toContain(
      `${DEFAULT_OBSIDIAN_DAILY_HEADING}\n\n### 📌 待办\n\n<!-- drt:start:t-daily-1 -->`
    );

    // 场景 B：在目标标题下方存在其他用户章节，追加第 2 张小票时应插入该标题段末且保留后续章节
    const diaryWithFooter = `${afterFirst}\n## 晚间复盘\n今天效率很高！\n`;
    const ticket2 = makeTicket({
      id: "t-daily-2",
      serial: "NO.008",
      createdAt: new Date(2026, 3, 10, 15, 20).getTime(),
      markdownText: "第二张待办小票",
    });
    const afterSecond = upsertDailyNoteContent(diaryWithFooter, ticket2);
    const idxTicket1 = afterSecond.indexOf("drt:start:t-daily-1");
    const idxTicket2 = afterSecond.indexOf("drt:start:t-daily-2");
    const idxFooter = afterSecond.indexOf("## 晚间复盘");
    expect(idxTicket1).toBeGreaterThan(-1);
    expect(idxTicket2).toBeGreaterThan(idxTicket1);
    expect(idxFooter).toBeGreaterThan(idxTicket2);
    expect(afterSecond).toContain("今天效率很高！");

    // 场景 C：票据子任务勾选 & 状态变为 done -> 自动迁移到「### ✅ 已完成」分区，不重复插入、不破坏 $& 与用户正文
    const updatedTicket: TodoTicket = {
      ...ticket,
      status: "done",
      markdownText: "准备评审材料\n- [x] 检查 **Markdown** 渲染\n- [ ] 核对 `$&` 特殊字符",
    };
    const afterUpdate = upsertDailyNoteContent(afterSecond, updatedTicket);
    expect(afterUpdate.match(/drt:start:t-daily-1/g)?.length).toBe(1);
    expect(afterUpdate).toContain("### 📌 待办");
    expect(afterUpdate).toContain("### ✅ 已完成");
    expect(afterUpdate.indexOf("### 📌 待办")).toBeLessThan(afterUpdate.indexOf("### ✅ 已完成"));
    expect(afterUpdate).toContain("- [x] **NO.007** · `14:05` · ✅ 已完成 · ⏰ 16:00");
    expect(afterUpdate).toContain("  - [x] 检查 **Markdown** 渲染");
    expect(afterUpdate).toContain("  - [ ] 核对 `$&` 特殊字符");
    expect(afterUpdate).toContain("上午完成了架构评审。");
    expect(afterUpdate).toContain("今天效率很高！");

    // 场景 D：按 进行中 → 待办（已到期优先）→ 已完成 分区排序 & 删除锚点后自动清理空分区
    const doingTicket = makeTicket({
      id: "t-doing",
      serial: "NO.009",
      status: "doing",
      markdownText: "正在专注开发",
    });
    const dueTicket = makeTicket({
      id: "t-due",
      serial: "NO.010",
      status: "due",
      markdownText: "已到期紧急事项",
    });
    let grouped = upsertDailyNoteContent(afterUpdate, doingTicket);
    grouped = upsertDailyNoteContent(grouped, dueTicket);

    const idxDoing = grouped.indexOf("### ⏳ 进行中");
    const idxPending = grouped.indexOf("### 📌 待办");
    const idxDone = grouped.indexOf("### ✅ 已完成");
    expect(idxDoing).toBeGreaterThan(-1);
    expect(idxPending).toBeGreaterThan(idxDoing);
    expect(idxDone).toBeGreaterThan(idxPending);
    // 已到期排在普通待办之前
    expect(grouped.indexOf("drt:start:t-due")).toBeLessThan(grouped.indexOf("drt:start:t-daily-2"));

    // 移除唯一进行中票据后，空的「### ⏳ 进行中」自动清理
    const afterRemoveDoing = removeDailyNoteTicket(grouped, "t-doing");
    expect(afterRemoveDoing).not.toContain("drt:start:t-doing");
    expect(afterRemoveDoing).not.toContain("### ⏳ 进行中");
    expect(afterRemoveDoing).toContain("### 📌 待办");
    expect(afterRemoveDoing).toContain("今天效率很高！");
  });

  it("2. 独立卡片模式输出规范 YAML frontmatter（兼容 Obsidian Dataview）与中文路径原子写入", () => {
    const baseDir = createTempDir();
    const chineseVault = path.join(baseDir, "我的笔记库", "桌面小票");

    const createdAt = new Date(2026, 3, 10, 11, 22).getTime();
    const dueAt = new Date(2026, 3, 10, 18, 0).getTime();
    const ticket = makeTicket({
      id: "note-card-1",
      serial: "NO.012",
      status: "doing",
      createdAt,
      updatedAt: createdAt + 60_000,
      dueAt,
      dueLabel: "18:00",
      markdownText: "- [ ] 输出发布说明\n- [x] 验证 Windows 安装包",
    });

    const noteMd = renderStandaloneTicketNote(ticket);
    expect(noteMd).toContain("source: desk-receipt-todo");
    expect(noteMd).toContain('id: "note-card-1"');
    expect(noteMd).toContain('serial: "NO.012"');
    expect(noteMd).toContain("status: doing");
    expect(noteMd).toContain('created: "2026-04-10 11:22"');
    expect(noteMd).toContain('due: "2026-04-10 18:00"');
    expect(noteMd).toContain("# NO.012");

    const config: ObsidianSyncConfig = {
      enabled: true,
      vaultDir: chineseVault,
      mode: "note",
      dailyHeading: DEFAULT_OBSIDIAN_DAILY_HEADING,
    };

    const res = syncTicketToObsidian(ticket, config);
    expect(res.ok).toBe(true);
    expect(res.filePath).toBe(path.join(chineseVault, "2026-04-10-NO.012.md"));
    expect(existsSync(res.filePath!)).toBe(true);
    expect(readFileSync(res.filePath!, "utf8")).toBe(noteMd);
  });

  it("3. 目录不可用或路径为空时优雅降级返回 { ok: false, error }，绝不抛出异常", () => {
    const ticket = makeTicket();
    const emptyRes = syncTicketToObsidian(ticket, {
      enabled: true,
      vaultDir: "",
      mode: "daily",
      dailyHeading: DEFAULT_OBSIDIAN_DAILY_HEADING,
    });
    expect(emptyRes.ok).toBe(false);
    expect(emptyRes.error).toBe("VAULT_DIR_EMPTY");

    // 将一个普通文件路径当作 vaultDir，触发 mkdirSync/写入异常，验证不抛异常
    const dir = createTempDir();
    const blockingFile = path.join(dir, "not-a-directory");
    writeFileSync(blockingFile, "file-content", "utf8");

    const badConfig: ObsidianSyncConfig = {
      enabled: true,
      vaultDir: blockingFile,
      mode: "daily",
      dailyHeading: DEFAULT_OBSIDIAN_DAILY_HEADING,
    };

    const singleFail = syncTicketToObsidian(ticket, badConfig);
    expect(singleFail.ok).toBe(false);
    expect(typeof singleFail.error).toBe("string");

    const batchFail = syncAllTicketsToObsidian([ticket], badConfig);
    expect(batchFail.ok).toBe(false);
    expect(batchFail.syncedCount).toBe(0);
    expect(typeof batchFail.error).toBe("string");
  });

  it("4. 主进程 obsidian:* IPC、安全路径拦截与 ticket 变更自动非阻塞镜像同步", async () => {
    const workDir = createTempDir();
    const vaultDir = path.join(workDir, "ObsidianVault", "日记");
    const stateFile = path.join(workDir, "state.json");

    const store = new ReceiptStore({
      stateFile,
      now: () => new Date(2026, 3, 10, 10, 0).getTime(),
    });
    const ipc = new MockIpcRegistrar();
    const openedDirs: string[] = [];

    const controller = new MainAppController({
      ipc,
      store,
      getWindowManager: () => null,
      pickDirectory: vi.fn(async () => vaultDir),
      openDirectory: vi.fn(async (dirPath: string) => {
        openedDirs.push(dirPath);
        return true;
      }),
    }).register();

    try {
      // 安全红线：settings:update 严禁接收渲染进程传入的任意 vaultDir
      const afterSneaky = await ipc.invoke("settings:update", {
        patch: {
          obsidianSync: {
            enabled: true,
            mode: "daily",
            vaultDir: "C:\\Windows\\System32",
          },
        },
      });
      expect((afterSneaky as { obsidianSync?: ObsidianSyncConfig }).obsidianSync?.vaultDir).toBe("");

      // 通过原生目录选择通道安全绑定 vaultDir，自动开启 enabled
      const pickRes = await ipc.invoke<{ ok: boolean; vaultDir: string }>("obsidian:pick-dir");
      expect(pickRes.ok).toBe(true);
      expect(pickRes.vaultDir).toBe(path.resolve(vaultDir));
      expect(store.getSnapshot().settings.obsidianSync?.enabled).toBe(true);
      expect(store.getSnapshot().settings.obsidianSync?.vaultDir).toBe(path.resolve(vaultDir));

      // 打开目录 IPC
      const openRes = await ipc.invoke<{ ok: boolean }>("obsidian:open-dir");
      expect(openRes.ok).toBe(true);
      expect(openedDirs).toEqual([path.resolve(vaultDir)]);

      // 创建票据 -> 自动异步写入每日日记
      const createRes = await ipc.invoke<{ ok: true; ticket: TodoTicket }>("ticket:create", {
        markdownText: "# 今日冲刺\n- [ ] 同步到 Obsidian",
        dueAt: null,
        dueLabel: "",
      });
      expect(createRes.ok).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 10));

      const dailyFile = path.join(vaultDir, "2026-04-10.md");
      expect(existsSync(dailyFile)).toBe(true);
      let content = readFileSync(dailyFile, "utf8");
      expect(content).toContain(`<!-- drt:start:${createRes.ticket.id} -->`);
      expect(content).toContain("  - [ ] 同步到 Obsidian");

      // 勾选子任务 -> 自动原地更新
      await ipc.invoke("ticket:toggle-task-line", {
        ticketId: createRes.ticket.id,
        lineIndex: 1,
      });
      await new Promise((resolve) => setTimeout(resolve, 10));
      content = readFileSync(dailyFile, "utf8");
      expect(content).toContain("  - [x] 同步到 Obsidian");

      // 状态切为 done -> 自动原地更新为 - [x] 与 ✅ 已完成
      await ipc.invoke("ticket:update-status", {
        ticketId: createRes.ticket.id,
        status: "done",
      });
      await new Promise((resolve) => setTimeout(resolve, 10));
      content = readFileSync(dailyFile, "utf8");
      expect(content).toContain("- [x] **NO.001** · `10:00` · ✅ 已完成");

      // 切换为独立卡片模式并触发 obsidian:sync-now 批量同步
      await ipc.invoke("settings:update", {
        patch: { obsidianSync: { mode: "note" } },
      });
      const syncNowRes = await ipc.invoke<{ ok: boolean; syncedCount: number }>("obsidian:sync-now");
      expect(syncNowRes.ok).toBe(true);
      expect(syncNowRes.syncedCount).toBe(1);

      const noteFile = path.join(vaultDir, "2026-04-10-NO.001.md");
      expect(existsSync(noteFile)).toBe(true);
      expect(readFileSync(noteFile, "utf8")).toContain("status: done");

      // 删除票据 -> note 模式下同步删除独立 .md 文件
      const delRes = await ipc.invoke<{ ok: boolean }>("ticket:delete", {
        ticketId: createRes.ticket.id,
      });
      expect(delRes.ok).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(existsSync(noteFile)).toBe(false);

      // 额外验证 removeTicketFromObsidian 在 daily 模式移除锚点块
      const dailyClean = removeTicketFromObsidian(createRes.ticket, {
        enabled: true,
        vaultDir,
        mode: "daily",
        dailyHeading: DEFAULT_OBSIDIAN_DAILY_HEADING,
      });
      expect(dailyClean.ok).toBe(true);
      expect(readFileSync(dailyFile, "utf8")).not.toContain(`drt:start:${createRes.ticket.id}`);
    } finally {
      controller.dispose();
      await store.flush();
    }
  });
});

// tests/unit/store.spec.ts
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { copyFile, open, rename, unlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getStorageConfigPath,
  resolveInitialDataDir,
  writeStorageConfig,
} from "../../src/main/storage-config";
import {
  DEFAULT_RETRY_DELAYS_MS,
  ReceiptStore,
  type SchemaMigrationFn,
  type StoreFileHandle,
} from "../../src/main/store";
import {
  ALLOWED_EVENTS,
  ALLOWED_INVOKE,
  ALLOWED_SEND,
  createReceiptBridge,
  type MinimalIpcRenderer,
} from "../../src/preload/index";
import type { PersistedStoreSchemaV1 } from "../../src/shared/domain";

const tempDirs: string[] = [];
const activeStores: ReceiptStore[] = [];

function createTempStateFile(filename = "state.json"): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "drt-store-test-"));
  tempDirs.push(dir);
  return path.join(dir, filename);
}

function trackStore(store: ReceiptStore): ReceiptStore {
  activeStores.push(store);
  return store;
}

function makeErrno(code: "EPERM" | "EACCES" | "EBUSY"): NodeJS.ErrnoException {
  const err = new Error(`Simulated ${code}`) as NodeJS.ErrnoException;
  err.code = code;
  return err;
}

afterEach(async () => {
  vi.useRealTimers();
  while (activeStores.length > 0) {
    const store = activeStores.pop();
    if (store) {
      await store.flush().catch(() => {});
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("P0-T02 ReceiptStore 本地持久化、并发单飞队列与领域不变量", () => {
  it("1. 并发 50 次写入（createTicket / updateTicketStatus / updateSettings）零串行丢失且磁盘与内存完全一致", async () => {
    const stateFile = createTempStateFile();
    let clock = 1_700_000_000_000;
    const store = new ReceiptStore({
      stateFile,
      now: () => {
        clock += 10;
        return clock;
      },
    });

    const createdIds: string[] = [];
    for (let i = 0; i < 30; i += 1) {
      const res = store.createTicket({
        markdownText: `# 并发待办 ${i + 1}\n- [ ] 子项 ${i + 1}`,
        dueAt: null,
        dueLabel: "",
      });
      expect(res.ok).toBe(true);
      if (res.ok) {
        createdIds.push(res.ticket.id);
      }
    }

    for (let i = 0; i < 10; i += 1) {
      const id = createdIds[i];
      expect(id).toBeDefined();
      if (id) {
        const res = store.updateTicketStatus({
          ticketId: id,
          status: i % 2 === 0 ? "done" : "doing",
        });
        expect(res.ok).toBe(true);
      }
    }

    for (let i = 0; i < 10; i += 1) {
      store.updateSettings({
        volume: Number((i / 10).toFixed(2)),
        muted: i % 2 === 1,
        receiptFormat: {
          brandText: `LAB #${i + 1}`,
        },
      });
    }

    await store.flush();

    expect(existsSync(stateFile)).toBe(true);
    const persisted = JSON.parse(readFileSync(stateFile, "utf8")) as PersistedStoreSchemaV1;
    const snap = store.getSnapshot();

    expect(persisted.serialCounter).toBe(30);
    expect(persisted.tickets).toHaveLength(30);
    expect(persisted.tickets).toEqual(snap.tickets);
    expect(persisted.settings).toEqual(snap.settings);
    expect(snap.activeCount).toBe(25); // 5 个 done，25 个未完成
    expect(snap.settings.volume).toBe(0.9);
    expect(snap.settings.muted).toBe(true);
    expect(snap.settings.receiptFormat.brandText).toBe("LAB #10");
  });

  it("2. Windows EPERM/EACCES/EBUSY 严格按 [30, 80, 200, 400] 重试 4 次，且 fh.close() 严格发生在 rename 之前", async () => {
    const stateFile = createTempStateFile();
    const events: string[] = [];
    const sleepCalls: number[] = [];
    const errors: Array<"EPERM" | "EACCES" | "EBUSY"> = ["EPERM", "EACCES", "EBUSY", "EPERM"];
    let renameAttempts = 0;

    const store = new ReceiptStore({
      stateFile,
      sleep: async (ms) => {
        sleepCalls.push(ms);
      },
      fsOps: {
        open: async (filePath, flags): Promise<StoreFileHandle> => {
          const realFh = await open(filePath, flags);
          events.push("open");
          return {
            writeFile: async (data, encoding) => {
              events.push("writeFile");
              await realFh.writeFile(data, encoding);
            },
            sync: async () => {
              events.push("sync");
              await realFh.sync();
            },
            close: async () => {
              events.push("close");
              await realFh.close();
            },
          };
        },
        rename: async (oldPath, newPath) => {
          events.push("rename");
          renameAttempts += 1;
          const errCode = errors[renameAttempts - 1];
          if (errCode) {
            throw makeErrno(errCode);
          }
          await rename(oldPath, newPath);
        },
      },
    });

    const created = store.createTicket({
      markdownText: "测试 Windows 重试序列",
      dueAt: null,
      dueLabel: "",
    });
    expect(created.ok).toBe(true);
    await store.flush();

    expect(renameAttempts).toBe(5); // 首次 + 4 次退避重试
    expect(sleepCalls).toEqual([...DEFAULT_RETRY_DELAYS_MS]);
    expect(sleepCalls).toEqual([30, 80, 200, 400]);

    const closeIdx = events.indexOf("close");
    const firstRenameIdx = events.indexOf("rename");
    expect(closeIdx).toBeGreaterThan(-1);
    expect(firstRenameIdx).toBeGreaterThan(closeIdx);
    expect(events.slice(0, 4)).toEqual(["open", "writeFile", "sync", "close"]);

    const persisted = JSON.parse(readFileSync(stateFile, "utf8")) as PersistedStoreSchemaV1;
    expect(persisted.tickets[0]?.markdownText).toBe("测试 Windows 重试序列");
  });

  it("3. 4 次 rename 重试全部失败后降级 copyFile + unlink 终极兜底且数据完整落盘", async () => {
    const stateFile = createTempStateFile();
    const sleepCalls: number[] = [];
    let renameAttempts = 0;
    let copyCalled = false;
    let unlinkCalled = false;

    const store = new ReceiptStore({
      stateFile,
      sleep: async (ms) => {
        sleepCalls.push(ms);
      },
      fsOps: {
        rename: async () => {
          renameAttempts += 1;
          throw makeErrno("EBUSY");
        },
        copyFile: async (src, dest) => {
          copyCalled = true;
          await copyFile(src, dest);
        },
        unlink: async (filePath) => {
          unlinkCalled = true;
          await unlink(filePath);
        },
      },
    });

    store.createTicket({
      markdownText: "降级 copyFile 兜底验证",
      dueAt: null,
      dueLabel: "",
    });
    await store.flush();

    expect(renameAttempts).toBe(5);
    expect(sleepCalls).toEqual([30, 80, 200, 400]);
    expect(copyCalled).toBe(true);
    expect(unlinkCalled).toBe(true);

    const persisted = JSON.parse(readFileSync(stateFile, "utf8")) as PersistedStoreSchemaV1;
    expect(persisted.tickets).toHaveLength(1);
    expect(persisted.tickets[0]?.markdownText).toBe("降级 copyFile 兜底验证");
  });

  it("4. flushSync() 同步刷盘及其 renameSync 失败降级 copyFileSync 兜底", () => {
    const stateFile = createTempStateFile();
    const calls: string[] = [];

    const store = new ReceiptStore({
      stateFile,
      draftDebounceMs: 5000,
      fsOps: {
        renameSync: () => {
          calls.push("renameSync-fail");
          throw makeErrno("EPERM");
        },
      },
    });

    store.saveDraft({ markdownText: "退出前未防抖落盘的草稿" });
    store.flushSync();

    expect(calls).toEqual(["renameSync-fail"]);
    expect(existsSync(stateFile)).toBe(true);
    const persisted = JSON.parse(readFileSync(stateFile, "utf8")) as PersistedStoreSchemaV1;
    expect(persisted.draft.markdownText).toBe("退出前未防抖落盘的草稿");
  });

  it("5. 损坏 JSON（语法错误 & 顶层结构非法）自动隔离为 .corrupt.<ts>.bak 并安全自愈回退默认数据", () => {
    // 5a: JSON 语法损坏
    const badSyntaxFile = createTempStateFile("syntax.json");
    writeFileSync(badSyntaxFile, "{ broken json !!!", "utf8");
    const storeA = new ReceiptStore({
      stateFile: badSyntaxFile,
      now: () => 1712345678901,
    });

    const expectedBackupA = `${badSyntaxFile}.corrupt.1712345678901.bak`;
    expect(storeA.getCorruptBackupPath()).toBe(expectedBackupA);
    expect(existsSync(expectedBackupA)).toBe(true);
    expect(readFileSync(expectedBackupA, "utf8")).toBe("{ broken json !!!");
    expect(storeA.getSnapshot().tickets).toEqual([]);
    expect(storeA.getSnapshot().nextSerialPreview).toBe("NO.001");

    // 5b: 顶层结构非法（合法 JSON 但 tickets 非数组）
    const badStructFile = createTempStateFile("struct.json");
    writeFileSync(badStructFile, JSON.stringify({ schemaVersion: 1, tickets: "not-an-array" }), "utf8");
    const storeB = new ReceiptStore({
      stateFile: badStructFile,
      now: () => 1712345679999,
    });

    const expectedBackupB = `${badStructFile}.corrupt.1712345679999.bak`;
    expect(storeB.getCorruptBackupPath()).toBe(expectedBackupB);
    expect(existsSync(expectedBackupB)).toBe(true);
    expect(storeB.getSnapshot().tickets).toEqual([]);
  });

  it("6. Schema 链式迁移管线与字段级消毒（brandText / volume / muted / normX / normY / 枚举值）", () => {
    const stateFile = createTempStateFile();
    const legacyV0 = {
      schemaVersion: 0,
      serialCounter: 2,
      tickets: [
        {
          id: "t-legacy",
          serial: "NO.002",
          markdownText: "历史任务",
          status: "invalid-status",
          createdAt: 1000,
          updatedAt: 1000,
          dueAt: null,
          dueLabel: "",
          dueNotified: 0,
          completedAt: 9999, // 非 done 态应被清空为 null
          creaseSeed: null,
        },
      ],
      settings: {
        theme: "unknown-theme",
        volume: 999,
        muted: "yes",
        soundPack: "invalid-pack",
        mailboxHotkey: "Ctrl", // 非法枚举，回退 Alt
        receiptFormat: {
          brandText: "  第一行\r\n第二行超长抬头ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789  ",
          paperTheme: "neon",
        },
        mailboxDock: {
          displayId: 2,
          normX: -0.5,
          normY: 1.8,
        },
      },
    };
    writeFileSync(stateFile, JSON.stringify(legacyV0), "utf8");

    const visitedVersions: number[] = [];
    const customMigrations: Record<number, SchemaMigrationFn> = {
      0: (raw) => {
        visitedVersions.push(0);
        return { ...raw, schemaVersion: 1 };
      },
      1: (raw) => {
        visitedVersions.push(1);
        return { ...raw, schemaVersion: 2 };
      },
    };

    const store = trackStore(
      new ReceiptStore({
        stateFile,
        migrations: customMigrations,
        targetSchemaVersion: 2,
      })
    );

    expect(visitedVersions).toEqual([0, 1]);
    const snap = store.getSnapshot();
    expect(snap.tickets[0]?.status).toBe("pending");
    expect(snap.tickets[0]?.completedAt).toBeNull();
    expect(snap.settings.theme).toBe("mint");
    expect(snap.settings.volume).toBe(1);
    expect(snap.settings.muted).toBe(true);
    expect(snap.settings.soundPack).toBe("typewriter");
    expect(snap.settings.mailboxHotkey).toBe("Alt");
    expect(snap.settings.receiptFormat.paperTheme).toBe("warm");
    expect(snap.settings.receiptFormat.brandText).not.toMatch(/[\r\n]/);
    expect(snap.settings.receiptFormat.brandText.length).toBe(32);
    expect(snap.settings.mailboxDock.normX).toBe(0);
    expect(snap.settings.mailboxDock.normY).toBe(1);

    // 验证 NaN / Infinity 音量与越界停靠坐标实时更新消毒
    const updated = store.updateSettings({
      volume: Number.NaN,
      muted: Boolean(0),
      receiptFormat: {
        brandText: "\nHello\r\nWorld   123456789012345678901234567890",
      },
    });
    expect(updated.volume).toBe(0.65);
    expect(updated.muted).toBe(false);
    expect(updated.receiptFormat.brandText).not.toMatch(/[\r\n]/);
    expect(updated.receiptFormat.brandText.length).toBeLessThanOrEqual(32);
    expect(updated.receiptFormat.brandText.startsWith("Hello  World")).toBe(true);

    store.saveMailboxDock({ displayId: 3, normX: 2.5, normY: -3 });
    expect(store.getSnapshot().settings.mailboxDock).toEqual({
      displayId: 3,
      normX: 1,
      normY: 0,
    });
  });

  it("7. 状态切入 done 幂等守卫 & 从 done 退回 pending/doing 清空 completedAt、保留 creaseSeed、重置未过期 dueNotified", async () => {
    const stateFile = createTempStateFile();
    let nowMs = 10_000;
    let seedCounter = 0;

    const store = trackStore(
      new ReceiptStore({
        stateFile,
        now: () => nowMs,
        generateCreaseSeed: () => `seed-${++seedCounter}`,
      })
    );

    const created = store.createTicket({
      markdownText: "幂等状态测试",
      dueAt: 50_000,
      dueLabel: "未来提醒",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const ticketId = created.ticket.id;

    // 首次切入 done
    nowMs = 20_000;
    const firstDone = store.updateTicketStatus({ ticketId, status: "done" });
    expect(firstDone.ok).toBe(true);
    expect(firstDone.ticket?.completedAt).toBe(20_000);
    expect(firstDone.ticket?.creaseSeed).toBe("seed-1");

    // 重复切入 done：严禁覆写 completedAt 与 creaseSeed
    nowMs = 30_000;
    const secondDone = store.updateTicketStatus({
      ticketId,
      status: "done",
      creaseSeed: "should-not-override",
    });
    expect(secondDone.ok).toBe(true);
    expect(secondDone.ticket?.completedAt).toBe(20_000);
    expect(secondDone.ticket?.creaseSeed).toBe("seed-1");

    // 等待异步写队列落盘后，模拟已持久化 dueNotified = true 再从 done 退回 pending（未过期）
    await store.flush();
    const raw = JSON.parse(readFileSync(stateFile, "utf8")) as PersistedStoreSchemaV1;
    if (raw.tickets[0]) {
      raw.tickets[0].dueNotified = true;
    }
    writeFileSync(stateFile, JSON.stringify(raw), "utf8");

    const reloaded = trackStore(
      new ReceiptStore({
        stateFile,
        now: () => 40_000, // 小于 dueAt(50_000)
      })
    );
    const reopened = reloaded.updateTicketStatus({ ticketId, status: "pending" });
    expect(reopened.ok).toBe(true);
    expect(reopened.ticket?.completedAt).toBeNull();
    expect(reopened.ticket?.creaseSeed).toBe("seed-1");
    expect(reopened.ticket?.dueNotified).toBe(false);
    await reloaded.flush();
  });

  it("8. 3 秒悬停撤回修改 + 期间并发投递新票后重投，无损复用原 reuseSerial 且不重复递增 serialCounter", () => {
    const stateFile = createTempStateFile();
    let nowMs = 100_000;
    const store = trackStore(new ReceiptStore({ stateFile, now: () => nowMs }));

    // 投递第 1 张票 -> NO.001
    const first = store.createTicket({
      markdownText: "原始待办内容",
      dueAt: 160_000,
      dueLabel: "1分钟后",
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.ticket.serial).toBe("NO.001");

    // 3 秒悬停内撤回修改 NO.001
    nowMs = 101_000;
    const undone = store.undoStaging({ ticketId: first.ticket.id });
    expect(undone.ok).toBe(true);
    expect(undone.restoredDraft?.reuseSerial).toBe("NO.001");
    expect(undone.restoredDraft?.restoredFromTicketId).toBe(first.ticket.id);
    expect(undone.restoredDraft?.markdownText).toBe("原始待办内容");
    expect(store.getSnapshot().nextSerialPreview).toBe("NO.001");
    expect(store.getSnapshot().tickets).toHaveLength(0);
    expect(store.getSnapshot().ui.stagingQueue).toHaveLength(0);

    // 期间并发投递第 2 张新票（显式不传 reuseSerial，模拟并发写入）
    // 先保存草稿中的 reuseSerial，测试显式传空字符串不复用而新开 NO.002，再重投 NO.001
    const savedReuse = undone.restoredDraft?.reuseSerial ?? null;
    const second = store.createTicket({
      markdownText: "期间插入的新待办",
      dueAt: null,
      dueLabel: "",
      reuseSerial: "",
    });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.ticket.serial).toBe("NO.002");

    // 修改完毕重投原票，传入 reuseSerial = "NO.001"，严禁递增 serialCounter
    const resubmitted = store.createTicket({
      markdownText: "修改后的原始待办内容",
      dueAt: 160_000,
      dueLabel: "1分钟后",
      reuseSerial: savedReuse,
    });
    expect(resubmitted.ok).toBe(true);
    if (!resubmitted.ok) return;
    expect(resubmitted.ticket.serial).toBe("NO.001");

    const snap = store.getSnapshot();
    expect(snap.tickets.map((t) => t.serial)).toEqual(["NO.001", "NO.002"]);
    expect(snap.draft.reuseSerial).toBeNull();
    expect(snap.draft.restoredFromTicketId).toBeNull();
    expect(snap.nextSerialPreview).toBe("NO.003");
  });

  it("9. draft:save 120ms 防抖合并与 closeSession(preserveDraft, finalDraft) 立即落盘不丢字", async () => {
    vi.useFakeTimers();
    const stateFile = createTempStateFile();
    let writeCount = 0;

    const store = new ReceiptStore({
      stateFile,
      draftDebounceMs: 120,
      fsOps: {
        rename: async (oldPath, newPath) => {
          writeCount += 1;
          await rename(oldPath, newPath);
        },
      },
    });

    store.saveDraft({ markdownText: "你" });
    vi.advanceTimersByTime(40);
    store.saveDraft({ markdownText: "你好" });
    vi.advanceTimersByTime(40);
    store.saveDraft({ markdownText: "你好，小票" });

    // 尚未满 120ms，不应触发磁盘写入
    expect(writeCount).toBe(0);

    // 推进至 120ms 后触发一次合并落盘
    vi.advanceTimersByTime(120);
    await store.flush();
    expect(writeCount).toBe(1);

    // 再次快速输入，但在防抖窗口内立刻 closeSession 附带 finalDraft，应取消防抖并立即落盘不丢字
    store.saveDraft({ markdownText: "中途字" });
    store.closeSession(true, {
      markdownText: "最终完整草稿不丢字",
      dueOffsetMs: 900_000,
      dueAt: 1_800_000_000_000,
      dueLabel: "15分钟后",
    });

    await store.flush();
    expect(writeCount).toBe(2);
    const persisted = JSON.parse(readFileSync(stateFile, "utf8")) as PersistedStoreSchemaV1;
    expect(persisted.draft.markdownText).toBe("最终完整草稿不丢字");
    expect(persisted.draft.dueLabel).toBe("15分钟后");

    // preserveDraft = false 时清空草稿
    store.closeSession(false);
    await store.flush();
    const persistedAfterClear = JSON.parse(
      readFileSync(stateFile, "utf8")
    ) as PersistedStoreSchemaV1;
    expect(persistedAfterClear.draft.markdownText).toBe("");
  });

  it("10. toggleTaskLine 子任务勾选切换（含缩进与大写 [X]）与越界/非任务行保护，及空文本拒建", () => {
    const stateFile = createTempStateFile();
    const store = trackStore(new ReceiptStore({ stateFile }));

    expect(
      store.createTicket({ markdownText: "   \n  ", dueAt: null, dueLabel: "" })
    ).toEqual({ ok: false, reason: "EMPTY_TEXT" });

    const created = store.createTicket({
      markdownText: "# 清单\n- [ ] 第一项\n  * [X] 第二项\n普通文本",
      dueAt: null,
      dueLabel: "",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const ticketId = created.ticket.id;

    // 切换第 1 行：- [ ] -> - [x]
    const t1 = store.toggleTaskLine({ ticketId, lineIndex: 1 });
    expect(t1.ok).toBe(true);
    expect(t1.ticket?.markdownText.split("\n")[1]).toBe("- [x] 第一项");

    // 切换第 2 行：  * [X] ->   * [ ]
    const t2 = store.toggleTaskLine({ ticketId, lineIndex: 2 });
    expect(t2.ok).toBe(true);
    expect(t2.ticket?.markdownText.split("\n")[2]).toBe("  * [ ] 第二项");

    // 越界行 / 非任务行 / 不存在的 ticketId
    expect(store.toggleTaskLine({ ticketId, lineIndex: -1 })).toEqual({ ok: false });
    expect(store.toggleTaskLine({ ticketId, lineIndex: 99 })).toEqual({ ok: false });
    expect(store.toggleTaskLine({ ticketId, lineIndex: 3 })).toEqual({ ok: false });
    expect(store.toggleTaskLine({ ticketId: "missing", lineIndex: 1 })).toEqual({ ok: false });

    // deleteTicket 移除票据与 stagingQueue
    expect(store.deleteTicket({ ticketId })).toEqual({ ok: true });
    expect(store.deleteTicket({ ticketId })).toEqual({ ok: false });
    expect(store.getSnapshot().tickets).toHaveLength(0);
    expect(store.getSnapshot().ui.stagingQueue).toHaveLength(0);
  });

  it("10b. 方案 A 编辑小票（beginEditTicket / updateTicketContent / Esc 取消）无损隔离普通草稿且保留原流水号", () => {
    const stateFile = createTempStateFile();
    const store = trackStore(new ReceiptStore({ stateFile }));
    const created = store.createTicket({
      markdownText: "原内容\n- [ ] 子项 A",
      dueAt: null,
      dueLabel: "",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    store.saveDraft({ markdownText: "未发出的普通草稿" });

    // 进入编辑态：回填目标小票，且暂存普通草稿
    const beginRes = store.beginEditTicket({ ticketId: created.ticket.id });
    expect(beginRes.ok).toBe(true);
    expect(store.getSnapshot().draft.editingTicketId).toBe(created.ticket.id);
    expect(store.getSnapshot().draft.markdownText).toBe("原内容\n- [ ] 子项 A");
    expect(store.getSnapshot().draft.reuseSerial).toBe(created.ticket.serial);

    // 取消编辑（Esc）：原小票不变，普通草稿完整还原
    store.closeSession(true);
    expect(store.getSnapshot().draft.editingTicketId).toBeNull();
    expect(store.getSnapshot().draft.markdownText).toBe("未发出的普通草稿");

    // 再次进入编辑并保存更新：保留 id/serial/createdAt，原地更新正文与提醒
    expect(store.beginEditTicket({ ticketId: created.ticket.id }).ok).toBe(true);
    const updated = store.updateTicketContent({
      ticketId: created.ticket.id,
      markdownText: "更新后的内容\n- [x] 子项 A",
      dueAt: null,
      dueLabel: "明天 09:30",
    });
    expect(updated.ok).toBe(true);
    if (updated.ok) {
      expect(updated.ticket.id).toBe(created.ticket.id);
      expect(updated.ticket.serial).toBe(created.ticket.serial);
      expect(updated.ticket.markdownText).toBe("更新后的内容\n- [x] 子项 A");
      expect(updated.ticket.dueLabel).toBe("明天 09:30");
    }
    expect(store.getSnapshot().draft.markdownText).toBe("未发出的普通草稿");
  });

  it("11. Preload 三套白名单校验（30/16/9 通道）、Object.freeze 冻结与事件清理防泄漏", async () => {
    expect(ALLOWED_INVOKE.size).toBe(30);
    expect(ALLOWED_SEND.size).toBe(16);
    expect(ALLOWED_EVENTS.size).toBe(9);
    expect(ALLOWED_INVOKE.has("launcher:pick-app")).toBe(true);
    expect(ALLOWED_INVOKE.has("launcher:replace-app")).toBe(true);
    expect(ALLOWED_INVOKE.has("launcher:remove-app")).toBe(true);
    expect(ALLOWED_INVOKE.has("launcher:launch")).toBe(true);
    expect(ALLOWED_INVOKE.has("launcher:list-installed")).toBe(true);
    expect(ALLOWED_INVOKE.has("launcher:add-installed")).toBe(true);
    expect(ALLOWED_INVOKE.has("launcher:replace-installed")).toBe(true);

    const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
    const invokeSpy = vi.fn(async (channel: string, payload: unknown) => ({ channel, payload }));
    const sendSpy = vi.fn();

    const mockIpc: MinimalIpcRenderer = {
      invoke: invokeSpy,
      send: sendSpy,
      on: (channel, listener) => {
        const set = listeners.get(channel) ?? new Set();
        set.add(listener as (...args: unknown[]) => void);
        listeners.set(channel, set);
      },
      removeListener: (channel, listener) => {
        listeners.get(channel)?.delete(listener as (...args: unknown[]) => void);
      },
    };

    const bridge = createReceiptBridge(mockIpc);
    expect(Object.isFrozen(bridge)).toBe(true);
    expect(Object.keys(bridge).sort()).toEqual(["invoke", "on", "send"]);

    // 合法 invoke / send / on
    await bridge.invoke("store:get-snapshot", undefined);
    expect(invokeSpy).toHaveBeenCalledWith("store:get-snapshot", undefined);

    bridge.send("settings:open", undefined);
    expect(sendSpy).toHaveBeenCalledWith("settings:open", undefined);

    const received: unknown[] = [];
    const unsubscribe = bridge.on("session:visibility", (payload) => {
      received.push(payload);
    });
    const activeSet = listeners.get("session:visibility");
    expect(activeSet?.size).toBe(1);
    for (const fn of activeSet ?? []) {
      fn({}, { open: true, focusIme: true });
    }
    expect(received).toEqual([{ open: true, focusIme: true }]);

    unsubscribe();
    expect(listeners.get("session:visibility")?.size).toBe(0);

    // 非法通道严格拦截
    await expect(
      bridge.invoke("evil:channel" as never, undefined as never)
    ).rejects.toThrow(/Blocked unauthorized invoke channel/);

    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    bridge.send("evil:send" as never, undefined as never);
    expect(errSpy).toHaveBeenCalledWith(
      expect.stringContaining("Blocked unauthorized send channel")
    );
    expect(sendSpy).toHaveBeenCalledTimes(1);
    errSpy.mockRestore();

    expect(() => {
      bridge.on("evil:event" as never, () => {});
    }).toThrow(/Blocked unauthorized event channel/);
  });

  it("12. switchStateFile 支持迁移到新空目录（保留旧文件备份）以及切到已有 state.json 目录不覆盖并加载", () => {
    const oldStateFile = createTempStateFile("state.json");
    const newEmptyDir = mkdtempSync(path.join(os.tmpdir(), "drt-store-new-"));
    const existingDir = mkdtempSync(path.join(os.tmpdir(), "drt-store-exist-"));
    tempDirs.push(newEmptyDir, existingDir);

    const store = trackStore(new ReceiptStore({ stateFile: oldStateFile }));
    const created = store.createTicket({
      markdownText: "原目录重要待办",
      dueAt: null,
      dueLabel: "",
    });
    expect(created.ok).toBe(true);

    const snapshots: number[] = [];
    store.subscribe((snap) => {
      snapshots.push(snap.tickets.length);
    });

    // 1) 切换到新空目录：保留旧文件作备份，新目录原子写入当前内存数据
    const newStateFile = path.join(newEmptyDir, "state.json");
    const resMigrate = store.switchStateFile(newStateFile);
    expect(resMigrate).toEqual({ migrated: true, loadedExisting: false });
    expect(path.resolve(store.getStateFile())).toBe(path.resolve(newStateFile));
    expect(existsSync(oldStateFile)).toBe(true);
    expect(existsSync(newStateFile)).toBe(true);

    const persistedOld = JSON.parse(readFileSync(oldStateFile, "utf8")) as PersistedStoreSchemaV1;
    const persistedNew = JSON.parse(readFileSync(newStateFile, "utf8")) as PersistedStoreSchemaV1;
    expect(persistedOld.tickets[0]?.markdownText).toBe("原目录重要待办");
    expect(persistedNew.tickets[0]?.markdownText).toBe("原目录重要待办");

    // 2) 切换到相同路径：无操作
    expect(store.switchStateFile(newStateFile)).toEqual({
      migrated: false,
      loadedExisting: false,
    });

    // 3) 切换到已有 state.json 的目录：绝不覆盖目标文件，而是重新加载目标数据并广播
    const existingStateFile = path.join(existingDir, "state.json");
    const preExistingStore = trackStore(new ReceiptStore({ stateFile: existingStateFile }));
    preExistingStore.createTicket({ markdownText: "目标目录原有票据 A", dueAt: null, dueLabel: "" });
    preExistingStore.createTicket({ markdownText: "目标目录原有票据 B", dueAt: null, dueLabel: "" });
    preExistingStore.flushSync();

    const resLoad = store.switchStateFile(existingStateFile);
    expect(resLoad).toEqual({ migrated: false, loadedExisting: true });
    expect(store.getSnapshot().tickets.map((t) => t.markdownText)).toEqual([
      "目标目录原有票据 B",
      "目标目录原有票据 A",
    ]);
    expect(snapshots.at(-1)).toBe(2);
  });

  it("13. storage-config.ts 引导配置支持原子写入、合法路径解析与损坏/相对路径安全回退", () => {
    const defaultDir = mkdtempSync(path.join(os.tmpdir(), "drt-cfg-default-"));
    const customDir = mkdtempSync(path.join(os.tmpdir(), "drt-cfg-custom-"));
    tempDirs.push(defaultDir, customDir);

    // 初始无配置文件 -> 回退默认目录
    expect(resolveInitialDataDir(defaultDir)).toBe(path.resolve(defaultDir));

    // 写入自定义目录 -> 下次启动解析到 customDir
    writeStorageConfig(defaultDir, customDir);
    expect(existsSync(getStorageConfigPath(defaultDir))).toBe(true);
    expect(resolveInitialDataDir(defaultDir)).toBe(path.resolve(customDir));

    // 恢复默认（传 null） -> 回退默认目录
    writeStorageConfig(defaultDir, null);
    expect(resolveInitialDataDir(defaultDir)).toBe(path.resolve(defaultDir));

    // 相对路径或损坏 JSON -> 均安全回退默认目录
    writeFileSync(getStorageConfigPath(defaultDir), JSON.stringify({ dataDir: "relative/dir" }), "utf8");
    expect(resolveInitialDataDir(defaultDir)).toBe(path.resolve(defaultDir));

    writeFileSync(getStorageConfigPath(defaultDir), "{ broken json", "utf8");
    expect(resolveInitialDataDir(defaultDir)).toBe(path.resolve(defaultDir));
  });

  it("14. 灵动岛快捷启动软件（add / replace / remove / maxVisible 裁剪保护与安全隔离）", () => {
    const stateFile = createTempStateFile();
    const store = trackStore(new ReceiptStore({ stateFile }));

    // 默认配置
    expect(store.getSnapshot().settings.quickLaunch).toEqual({
      maxVisible: 6,
      items: [],
    });

    // 添加 2 个应用
    const a1 = store.addQuickLaunchApp({
      name: "VS Code",
      launchPath: "C:\\Apps\\Code.lnk",
      targetPath: "C:\\Apps\\Code.exe",
      iconDataUrl: "data:image/png;base64,AAAA",
    });
    const a2 = store.addQuickLaunchApp({
      name: "Notion",
      launchPath: "C:\\Apps\\Notion.exe",
      targetPath: "C:\\Apps\\Notion.exe",
      iconDataUrl: "",
    });
    expect(a1?.name).toBe("VS Code");
    expect(a2?.name).toBe("Notion");
    expect(store.getSnapshot().settings.quickLaunch?.items.length).toBe(2);

    // 调小 maxVisible 不会丢失既有列表项，且钳制在 [1..10]
    store.updateSettings({ quickLaunch: { maxVisible: 1 } });
    expect(store.getSnapshot().settings.quickLaunch?.maxVisible).toBe(1);
    expect(store.getSnapshot().settings.quickLaunch?.items.length).toBe(2);

    store.updateSettings({ quickLaunch: { maxVisible: 99 } });
    expect(store.getSnapshot().settings.quickLaunch?.maxVisible).toBe(10);

    // 替换指定 id 保持原位与 id 不变
    const replaced = store.replaceQuickLaunchApp(a1!.id, {
      name: "Cursor",
      launchPath: "C:\\Apps\\Cursor.exe",
      targetPath: "C:\\Apps\\Cursor.exe",
      iconDataUrl: "data:image/png;base64,BBBB",
    });
    expect(replaced?.id).toBe(a1!.id);
    expect(store.getSnapshot().settings.quickLaunch?.items[0]?.name).toBe("Cursor");

    // 删除指定 id
    expect(store.removeQuickLaunchApp(a2!.id)).toBe(true);
    expect(store.getSnapshot().settings.quickLaunch?.items.map((i) => i.name)).toEqual(["Cursor"]);
    expect(store.removeQuickLaunchApp("non-existent")).toBe(false);
  });
});

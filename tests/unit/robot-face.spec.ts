import { describe, expect, it } from "vitest";
import type { TodoTicket } from "../../src/shared/domain";
import {
  extractTicketSummary,
  resolveRobotFaceState,
} from "../../src/renderer/mailbox/robot-face";

function makeTicket(overrides: Partial<TodoTicket> = {}): TodoTicket {
  return {
    id: overrides.id ?? "t-1",
    serial: overrides.serial ?? "NO.001",
    markdownText: overrides.markdownText ?? "默认待办内容",
    status: overrides.status ?? "pending",
    createdAt: overrides.createdAt ?? 1_700_000_000_000,
    updatedAt: overrides.updatedAt ?? 1_700_000_000_000,
    dueAt: overrides.dueAt ?? null,
    dueLabel: overrides.dueLabel ?? "",
    dueNotified: overrides.dueNotified ?? false,
    completedAt: overrides.completedAt ?? null,
    creaseSeed: overrides.creaseSeed ?? null,
  };
}

describe("robot-face 纯逻辑表情与跑马灯引擎", () => {
  const NOW = 1_700_000_100_000;

  describe("1. 优先级 1：angry（怒 · 到期催办）", () => {
    it("存在未完成且 dueAt <= now 的待办时返回 angry，并展示最早到期票首行摘要", () => {
      const tickets = [
        makeTicket({
          id: "late",
          markdownText: "## 较晚到期的任务",
          dueAt: NOW - 1_000,
          createdAt: NOW - 10_000,
        }),
        makeTicket({
          id: "earliest",
          markdownText: "- [ ] **给客户发报价单**",
          dueAt: NOW - 60_000,
          createdAt: NOW - 5_000,
        }),
        makeTicket({
          id: "done-overdue",
          status: "done",
          markdownText: "已完成的不应计入到期",
          dueAt: NOW - 999_000,
          dueNotified: true,
        }),
      ];

      const state = resolveRobotFaceState({
        tickets,
        now: NOW,
        // 即使处于庆祝窗，到期催办优先级仍高于 joy
        recentCelebrateUntil: NOW + 3500,
      });

      expect(state.mood).toBe("angry");
      expect(state.marqueeText).toBe("⚡ 已到期 2 条 · 给客户发报价单!");
      expect(state.ariaLabel).toContain("已到期 2 条");
    });

    it("dueNotified === true 的未完成待办同样触发 angry", () => {
      const tickets = [
        makeTicket({
          id: "notified",
          markdownText: "> 会议前准备材料",
          dueAt: null,
          dueNotified: true,
        }),
      ];

      const state = resolveRobotFaceState({ tickets, now: NOW });
      expect(state.mood).toBe("angry");
      expect(state.marqueeText).toBe("⚡ 已到期 1 条 · 会议前准备材料!");
    });
  });

  describe("2. 优先级 2：joy（乐 · 撒花庆祝 / 今日清空）", () => {
    it("处于 3.5s 刚完成庆祝窗内且仍有未完成待办时返回 joy（搞定一条）", () => {
      const tickets = [
        makeTicket({ id: "t1", status: "pending", markdownText: "继续写文档" }),
        makeTicket({ id: "t2", status: "done", markdownText: "刚做完的票" }),
      ];

      const state = resolveRobotFaceState({
        tickets,
        now: NOW,
        recentCelebrateUntil: NOW + 2000,
      });

      expect(state.mood).toBe("joy");
      expect(state.marqueeText).toBe("🎉 搞定一条 · 继续加油!");
    });

    it("存在已完成待办且未完成待办为 0（今日清空）时返回 joy（今日全部清空）", () => {
      const tickets = [
        makeTicket({ id: "d1", status: "done", markdownText: "修完 Bug" }),
        makeTicket({ id: "d2", status: "done", markdownText: "发版验收" }),
      ];

      const state = resolveRobotFaceState({ tickets, now: NOW });
      expect(state.mood).toBe("joy");
      expect(state.marqueeText).toBe("✨ 今日全部清空 · 太棒啦!");
    });

    it("庆祝窗过期后平滑退出 joy，回到正常态", () => {
      const tickets = [
        makeTicket({ id: "t1", status: "pending", markdownText: "整理周报" }),
        makeTicket({ id: "t2", status: "done", markdownText: "已完成" }),
      ];

      const state = resolveRobotFaceState({
        tickets,
        now: NOW,
        recentCelebrateUntil: NOW - 1,
      });

      expect(state.mood).toBe("happy");
      expect(state.marqueeText).toBe("▶ 待办 1 条 · 整理周报");
    });
  });

  describe("3. 优先级 3：sad（哀 · 堆积委屈 / 空闲瞌睡）", () => {
    it("未完成待办 >= 5 条时返回 sad（堆积委屈）", () => {
      const tickets = Array.from({ length: 5 }, (_, idx) =>
        makeTicket({
          id: `p-${idx}`,
          markdownText: `待办 ${idx + 1}`,
          createdAt: NOW - idx * 1000,
        })
      );

      const state = resolveRobotFaceState({ tickets, now: NOW });
      expect(state.mood).toBe("sad");
      expect(state.marqueeText).toBe("💧 待办堆了 5 条 · 先挑一条做吧…");
    });

    it("总待办为 0 条时返回 sad（空闲瞌睡）", () => {
      const state = resolveRobotFaceState({ tickets: [], now: NOW });
      expect(state.mood).toBe("sad");
      expect(state.marqueeText).toBe("💤 空空如也 · 双击 Ctrl 记一笔~");
    });
  });

  describe("4. 优先级 4：happy（喜 · 元气微笑）", () => {
    it("1~4 条未完成待办时返回 happy，并展示最新未完成票首行摘要", () => {
      const tickets = [
        makeTicket({
          id: "older",
          markdownText: "旧任务",
          createdAt: NOW - 5000,
        }),
        makeTicket({
          id: "newer",
          markdownText: "# 评审 `Kawaii` 设计稿",
          createdAt: NOW - 1000,
        }),
        makeTicket({
          id: "done-newest",
          status: "done",
          markdownText: "已完成最新票不应抢占摘要",
          createdAt: NOW,
        }),
      ];

      const state = resolveRobotFaceState({ tickets, now: NOW });
      expect(state.mood).toBe("happy");
      expect(state.marqueeText).toBe("▶ 待办 2 条 · 评审 Kawaii 设计稿");
    });
  });

  describe("5. Markdown 剥离与 18 字安全截断", () => {
    it("剥离常见 Markdown 符号、跳过空行与分隔线并按 18 个码点安全截断", () => {
      const md = [
        "",
        "---",
        "- [x] **这是一条非常长非常长的待办标题测试超过十八个字符时安全截断**",
        "第二行忽略",
      ].join("\n");

      const summary = extractTicketSummary(md);
      expect(summary).toBe("这是一条非常长非常长的待办标题测试超…");
      expect(Array.from(summary).length).toBe(19);
    });

    it("全空或纯符号文本安全回退为「未命名待办」", () => {
      expect(extractTicketSummary("   \n---\n```\n")).toBe("未命名待办");
    });
  });

  describe("6. 丰富表情轮播（笑/大笑/难过/大哭/开心）与撕票大哭触发", () => {
    it("常态下随 expressionTick 周期切换多种表情而非固定单一表情", () => {
      const tickets = [makeTicket({ id: "t1", status: "pending", markdownText: "写代码" })];
      const moods = [1, 2, 3, 4, 5].map(
        (tick) => resolveRobotFaceState({ tickets, now: NOW, expressionTick: tick }).mood
      );
      expect(new Set(moods)).toEqual(new Set(["happy", "laugh", "sad", "cry", "joy"]));
    });

    it("刚撕掉小票（recentCryUntil > now）立即切换为 cry 大哭表情", () => {
      const tickets = [makeTicket({ id: "t1", status: "pending", markdownText: "写代码" })];
      const state = resolveRobotFaceState({
        tickets,
        now: NOW,
        recentCryUntil: NOW + 2000,
      });
      expect(state.mood).toBe("cry");
      expect(state.marqueeText).toContain("撕掉了一张小票");
    });
  });
});

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ReceiptStore } from "../../src/main/store";
import {
  computeNextWeeklyDueAt,
  formatLocalDateKey,
  formatWeeklyRecurrenceLabel,
  resetMarkdownCheckboxes,
  sanitizeRecurrenceRule,
} from "../../src/shared/domain";

function makeTempStoreDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "twicetodo-recur-"));
}

describe("Daily serial reset (NO.001 every local day)", () => {
  it("resets serialCounter to NO.001 when crossing midnight", () => {
    const dir = makeTempStoreDir();
    // 2026-12-13 10:00:00 local time
    let fakeNow = new Date(2026, 11, 13, 10, 0, 0).getTime();
    const store = new ReceiptStore({
      stateFile: path.join(dir, "state.json"),
      now: () => fakeNow,
    });

    expect(store.getSnapshot().nextSerialPreview).toBe("NO.001");

    const t1 = store.createTicket({
      markdownText: "今天第一张",
      dueAt: null,
      dueLabel: "",
    });
    const t2 = store.createTicket({
      markdownText: "今天第二张",
      dueAt: null,
      dueLabel: "",
    });

    expect(t1.ok).toBe(true);
    expect(t2.ok).toBe(true);
    if (t1.ok && t2.ok) {
      expect(t1.ticket.serial).toBe("NO.001");
      expect(t2.ticket.serial).toBe("NO.002");
    }
    expect(store.getSnapshot().nextSerialPreview).toBe("NO.003");

    // Advance to next local day: 2026-12-14 08:30:00
    fakeNow = new Date(2026, 11, 14, 8, 30, 0).getTime();
    expect(formatLocalDateKey(fakeNow)).toBe("2026-12-14");
    expect(store.getSnapshot().nextSerialPreview).toBe("NO.001");

    const t3 = store.createTicket({
      markdownText: "明天第一张",
      dueAt: null,
      dueLabel: "",
    });
    expect(t3.ok).toBe(true);
    if (t3.ok) {
      expect(t3.ticket.serial).toBe("NO.001");
    }
    expect(store.getSnapshot().nextSerialPreview).toBe("NO.002");

    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("Weekly recurrence helpers", () => {
  it("sanitizes weekdays (dedupe, sort, clamp) and HH:MM", () => {
    expect(
      sanitizeRecurrenceRule({
        type: "weekly",
        weekdays: [5, 1, 3, 1, 9, -1],
        timeHHMM: "9:5",
      })
    ).toEqual({
      type: "weekly",
      weekdays: [1, 3, 5],
      timeHHMM: "09:05",
    });

    expect(
      sanitizeRecurrenceRule({ type: "weekly", weekdays: [], timeHHMM: "09:30" })
    ).toBeNull();
  });

  it("formats concise Chinese recurrence labels", () => {
    expect(formatWeeklyRecurrenceLabel([0, 1, 2, 3, 4, 5, 6], "09:30")).toBe("每天 09:30");
    expect(formatWeeklyRecurrenceLabel([1, 2, 3, 4, 5], "09:00")).toBe("工作日 09:00");
    expect(formatWeeklyRecurrenceLabel([0, 6], "10:30")).toBe("周末 10:30");
    expect(formatWeeklyRecurrenceLabel([1, 3, 5], "18:00")).toBe("每周一、三、五 18:00");
  });

  it("computes the next matching weekday timestamp strictly after reference time", () => {
    // 2026-12-14 is Monday (day = 1)
    const mon0800 = new Date(2026, 11, 14, 8, 0, 0).getTime();
    const mon1000 = new Date(2026, 11, 14, 10, 0, 0).getTime();

    // Same day future time (Mon 09:30 after Mon 08:00)
    const sameDay = computeNextWeeklyDueAt([1, 3, 5], "09:30", mon0800);
    expect(sameDay).not.toBeNull();
    const d1 = new Date(sameDay!);
    expect(d1.getFullYear()).toBe(2026);
    expect(d1.getMonth()).toBe(11);
    expect(d1.getDate()).toBe(14);
    expect(d1.getHours()).toBe(9);
    expect(d1.getMinutes()).toBe(30);

    // Same day time passed (Mon 09:30 after Mon 10:00 -> jumps to Wed Dec 16 09:30)
    const nextWed = computeNextWeeklyDueAt([1, 3, 5], "09:30", mon1000);
    expect(nextWed).not.toBeNull();
    const d2 = new Date(nextWed!);
    expect(d2.getDate()).toBe(16);
    expect(d2.getDay()).toBe(3);

    // Wrap across Sunday -> next Monday (after Mon 10:00 with [1] only -> Dec 21)
    const nextMon = computeNextWeeklyDueAt([1], "09:30", mon1000);
    const d3 = new Date(nextMon!);
    expect(d3.getDate()).toBe(21);
    expect(d3.getDay()).toBe(1);
  });

  it("resets markdown checkboxes from [x] back to [ ]", () => {
    const md = "# 晨会\n- [x] 同步进度\n- [X] 检查告警\n- [ ] 确认排期";
    expect(resetMarkdownCheckboxes(md)).toBe(
      "# 晨会\n- [ ] 同步进度\n- [ ] 检查告警\n- [ ] 确认排期"
    );
  });
});

describe("Weekly recurring ticket rollover in ReceiptStore", () => {
  it("rolls a recurring ticket forward to the next scheduled weekday when marked done", () => {
    const dir = makeTempStoreDir();
    // Monday 2026-12-14 09:00:00 (before the 09:30 occurrence)
    let fakeNow = new Date(2026, 11, 14, 9, 0, 0).getTime();
    const store = new ReceiptStore({
      stateFile: path.join(dir, "state.json"),
      now: () => fakeNow,
    });

    const initialDue = new Date(2026, 11, 14, 9, 30, 0).getTime();
    const created = store.createTicket({
      markdownText: "- [x] 周一三五晨会\n- [ ] 记录纪要",
      dueAt: initialDue,
      dueLabel: "每周一、三、五 09:30",
      recurrence: {
        type: "weekly",
        weekdays: [1, 3, 5],
        timeHHMM: "09:30",
      },
    });
    expect(created.ok).toBe(true);
    if (!created.ok) {
      throw new Error("expected ticket creation to succeed");
    }
    const ticketId = created.ticket.id;

    // Advance to 09:35 and mark ticket due to verify dueNotified resets on rollover
    fakeNow = new Date(2026, 11, 14, 9, 35, 0).getTime();
    store.markTicketsDue([ticketId]);
    expect(store.getSnapshot().tickets[0]?.dueNotified).toBe(true);

    // Complete ticket -> should roll over in-place to Wednesday Dec 16 09:30
    const res = store.updateTicketStatus({ ticketId, status: "done" });
    expect(res.ok).toBe(true);
    const rolled = res.ticket!;
    expect(rolled.status).toBe("pending");
    expect(rolled.completedAt).toBeNull();
    expect(rolled.dueNotified).toBe(false);
    expect(rolled.markdownText).toBe("- [ ] 周一三五晨会\n- [ ] 记录纪要");
    expect(rolled.dueAt).not.toBeNull();
    const nextDate = new Date(rolled.dueAt!);
    expect(nextDate.getDate()).toBe(16);
    expect(nextDate.getDay()).toBe(3);
    expect(nextDate.getHours()).toBe(9);
    expect(nextDate.getMinutes()).toBe(30);

    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("Dynamic Island orb-to-capsule entrance animation CSS", () => {
  it("defines the 440ms orb-to-capsule bloom keyframes in island.css", () => {
    const css = fs.readFileSync(
      path.resolve("src/renderer/island/island.css"),
      "utf8"
    );
    expect(css).toContain("#islandRoot.is-entering");
    expect(css).toContain("@keyframes islandOrbAppear");
    expect(css).toContain("@keyframes islandWidthBloom");
    expect(css).toContain("@keyframes islandContentFadeIn");
  });
});

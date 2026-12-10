// tests/unit/hit-guard.spec.ts
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { IpcSendMap, WindowId } from "../../src/shared/ipc-types";
import {
  HitGuard,
  createHitGuard,
  hitTestRects,
  type HitGuardEventTarget,
  type HitRect,
  type HitTargetElement,
  type RectLike,
  type ResizeObserverLike,
} from "../../src/renderer/common/hit-guard";

class MockEventTarget implements HitGuardEventTarget {
  public readonly listeners = new Map<string, Set<(event: unknown) => void>>();

  public addEventListener(
    type: string,
    listener: (event: unknown) => void
  ): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  public removeEventListener(
    type: string,
    listener: (event: unknown) => void
  ): void {
    this.listeners.get(type)?.delete(listener);
  }

  public dispatch(type: string, event: unknown = {}): void {
    const set = this.listeners.get(type);
    if (!set) return;
    for (const fn of set) {
      fn(event);
    }
  }

  public countListeners(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }
}

class MockResizeObserver implements ResizeObserverLike {
  public readonly observed = new Set<HitTargetElement>();
  public disconnected = false;
  private readonly callback: () => void;

  constructor(callback: () => void) {
    this.callback = callback;
  }

  public observe(target: HitTargetElement): void {
    this.observed.add(target);
  }

  public unobserve(target: HitTargetElement): void {
    this.observed.delete(target);
  }

  public disconnect(): void {
    this.disconnected = true;
    this.observed.clear();
  }

  public trigger(): void {
    if (!this.disconnected) {
      this.callback();
    }
  }
}

function makeTarget(
  left: number,
  top: number,
  width: number,
  height: number,
  isConnected = true
): HitTargetElement & { setRect: (r: RectLike) => void } {
  let rect: RectLike = {
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
  };
  return {
    get isConnected() {
      return isConnected;
    },
    getBoundingClientRect: () => rect,
    setRect(next: RectLike) {
      rect = next;
    },
  };
}

function createMockBridge() {
  const sent: Array<{ win: WindowId; ignore: boolean }> = [];
  return {
    sent,
    send<K extends keyof IpcSendMap>(channel: K, payload: IpcSendMap[K]): void {
      if (channel === "window:set-mouse-ignore") {
        sent.push(payload as IpcSendMap["window:set-mouse-ignore"]);
      }
    },
  };
}

describe("P0-T03 HitGuard 像素级动态鼠标穿透守卫", () => {
  it("hitTestRects 纯数值 AABB 判定精确且自动忽略退化/非有限坐标", () => {
    const rects: HitRect[] = [
      { left: 10, top: 20, right: 68, bottom: 78 },
      { left: 100, top: 100, right: 100, bottom: 150 }, // 退化零宽
    ];

    expect(hitTestRects(10, 20, rects)).toBe(true);
    expect(hitTestRects(68, 78, rects)).toBe(true);
    expect(hitTestRects(35, 45, rects)).toBe(true);
    expect(hitTestRects(9.9, 20, rects)).toBe(false);
    expect(hitTestRects(69, 45, rects)).toBe(false);
    expect(hitTestRects(100, 120, rects)).toBe(false);
    expect(hitTestRects(Number.NaN, 30, rects)).toBe(false);
    expect(hitTestRects(30, 30, [])).toBe(false);

    // 静态源码红线校验：严禁调用 elementFromPoint
    const source = readFileSync(
      path.join(process.cwd(), "src", "renderer", "common", "hit-guard.ts"),
      "utf8"
    );
    expect(source).not.toMatch(/elementFromPoint\s*\(/);
  });

  it("mousemove 仅在穿透布尔状态翻转时发送去重 IPC", () => {
    const bridge = createMockBridge();
    const target = new MockEventTarget();
    const mailboxIcon = makeTarget(320, 20, 58, 58);

    const guard = createHitGuard({
      win: "mailbox",
      bridge,
      targets: [mailboxIcon],
      eventTarget: target,
    });
    guard.attach();

    // 初态 ignore = true，在透明空白区连续移动不应发送任何 IPC
    target.dispatch("mousemove", { clientX: 50, clientY: 50 });
    target.dispatch("mousemove", { clientX: 80, clientY: 80 });
    expect(bridge.sent).toEqual([]);

    // 进入 58px 圆形邮箱实体区 -> 翻转发送一次 ignore: false
    target.dispatch("mousemove", { clientX: 340, clientY: 40 });
    target.dispatch("mousemove", { clientX: 350, clientY: 50 });
    target.dispatch("mousemove", { clientX: 360, clientY: 60 });
    expect(bridge.sent).toEqual([{ win: "mailbox", ignore: false }]);

    // 移出实体区 -> 翻转发送一次 ignore: true
    target.dispatch("mousemove", { clientX: 10, clientY: 10 });
    target.dispatch("mousemove", { clientX: 20, clientY: 20 });
    expect(bridge.sent).toEqual([
      { win: "mailbox", ignore: false },
      { win: "mailbox", ignore: true },
    ]);

    guard.dispose();
  });

  it("拖拽锁定期间强制 ignore = false，pointerup / pointercancel 释放并按最新坐标重评估", () => {
    const bridge = createMockBridge();
    const target = new MockEventTarget();
    const mailboxIcon = makeTarget(320, 20, 58, 58);

    const guard = new HitGuard({
      win: "mailbox",
      bridge,
      targets: [mailboxIcon],
      eventTarget: target,
    });
    guard.attach();

    // 即使指针在空白区，开启拖拽后强制捕获
    guard.setDragging(true);
    expect(guard.getIsDragging()).toBe(true);
    expect(bridge.sent).toEqual([{ win: "mailbox", ignore: false }]);

    // 拖拽中鼠标高速移出实体区仍保持 ignore = false
    target.dispatch("mousemove", { clientX: 5, clientY: 5 });
    expect(bridge.sent).toEqual([{ win: "mailbox", ignore: false }]);

    // pointerup 在空白区释放 -> 自动恢复穿透
    target.dispatch("pointerup", { clientX: 5, clientY: 5 });
    expect(guard.getIsDragging()).toBe(false);
    expect(bridge.sent).toEqual([
      { win: "mailbox", ignore: false },
      { win: "mailbox", ignore: true },
    ]);

    // 再次拖拽并在实体区内 pointercancel -> 保持 ignore = false
    guard.setDragging(true);
    expect(bridge.sent).toHaveLength(3);
    target.dispatch("pointercancel", { clientX: 340, clientY: 45 });
    expect(guard.getIsDragging()).toBe(false);
    expect(guard.getLastIgnoreState()).toBe(false);
    expect(bridge.sent).toHaveLength(3);

    guard.dispose();
  });

  it("禁绝 blur 无条件穿透：指针仍在实体 HitRect 内或拖拽中时 blur 不得误穿透；离开实体区时恢复穿透", () => {
    const bridge = createMockBridge();
    const target = new MockEventTarget();
    const stagingCard = makeTarget(40, 20, 260, 140);

    const guard = createHitGuard({
      win: "mailbox",
      bridge,
      targets: [stagingCard],
      eventTarget: target,
    });
    guard.attach();

    // 指针停留在 3s 悬停确认卡上（焦点在底层 IDE 导致 mailbox 触发 blur）
    target.dispatch("mousemove", { clientX: 120, clientY: 80 });
    expect(bridge.sent).toEqual([{ win: "mailbox", ignore: false }]);

    // 关键红线：blur 时指针仍在实体矩形内，绝不可切回 ignore = true！
    target.dispatch("blur");
    expect(guard.getLastIgnoreState()).toBe(false);
    expect(bridge.sent).toEqual([{ win: "mailbox", ignore: false }]);

    // 指针移到空白区后（模拟在拖拽中）触发 blur -> 仍保持 ignore = false
    guard.setDragging(true);
    target.dispatch("mousemove", { clientX: 380, clientY: 500 });
    target.dispatch("blur");
    expect(guard.getLastIgnoreState()).toBe(false);

    // 结束拖拽后指针在空白区 -> 恢复 ignore = true
    guard.setDragging(false);
    expect(guard.getLastIgnoreState()).toBe(true);
    expect(bridge.sent).toEqual([
      { win: "mailbox", ignore: false },
      { win: "mailbox", ignore: true },
    ]);

    // 指针在实体内后突然 mouseleave（清空坐标），此时 blur 也保持 ignore = true
    target.dispatch("mousemove", { clientX: 120, clientY: 80 });
    expect(guard.getLastIgnoreState()).toBe(false);
    target.dispatch("mouseleave");
    expect(guard.getLastIgnoreState()).toBe(true);
    target.dispatch("blur");
    expect(guard.getLastIgnoreState()).toBe(true);

    guard.dispose();
  });

  it("ResizeObserver 动态刷新 HitRect、过滤零尺寸/未挂载节点，且 dispose 彻底释放监听", () => {
    const bridge = createMockBridge();
    const target = new MockEventTarget();
    const activeEl = makeTarget(10, 10, 100, 50, true);
    const zeroEl = makeTarget(200, 200, 0, 50, true);
    const detachedEl = makeTarget(300, 300, 80, 80, false);

    let observerInstance: MockResizeObserver | null = null;
    const guard = createHitGuard({
      win: "island",
      bridge,
      targets: [activeEl, zeroEl, detachedEl],
      eventTarget: target,
      createResizeObserver: (cb) => {
        observerInstance = new MockResizeObserver(cb);
        return observerInstance;
      },
    });

    guard.attach();
    // 自动过滤零尺寸和未挂载节点
    expect(guard.getRects()).toEqual([
      { left: 10, top: 10, right: 110, bottom: 60 },
    ]);
    expect(observerInstance).not.toBeNull();
    expect(observerInstance!.observed.size).toBe(3);

    // 鼠标停在 (150, 30) 当前在矩形外
    target.dispatch("mousemove", { clientX: 150, clientY: 30 });
    expect(guard.getLastIgnoreState()).toBe(true);

    // 模拟小票吐纸导致元素变宽并触发 ResizeObserver
    activeEl.setRect({
      left: 10,
      top: 10,
      right: 200,
      bottom: 180,
      width: 190,
      height: 170,
    });
    observerInstance!.trigger();

    expect(guard.getRects()).toEqual([
      { left: 10, top: 10, right: 200, bottom: 180 },
    ]);
    // 因指针 (150, 30) 现在落在新矩形内，自动翻转为捕获态
    expect(guard.getLastIgnoreState()).toBe(false);
    expect(bridge.sent).toEqual([{ win: "island", ignore: false }]);

    // dispose 后彻底解绑所有事件与 ResizeObserver
    guard.dispose();
    expect(observerInstance!.disconnected).toBe(true);
    expect(target.countListeners("mousemove")).toBe(0);
    expect(target.countListeners("pointerup")).toBe(0);
    expect(target.countListeners("pointercancel")).toBe(0);
    expect(target.countListeners("blur")).toBe(0);
    expect(target.countListeners("mouseleave")).toBe(0);
    expect(target.countListeners("resize")).toBe(0);

    // dispose 后派发事件及 setTargets 均不再产生副作用
    guard.setTargets([activeEl]);
    expect(guard.getRects()).toEqual([]);
    target.dispatch("mousemove", { clientX: 0, clientY: 0 });
    expect(bridge.sent).toEqual([{ win: "island", ignore: false }]);
  });

  it("窗口隐藏重唤起后调用 resetState(true) 复位状态，实体区首次 mousemove 必须正常发送 ignore: false", () => {
    const bridge = createMockBridge();
    const target = new MockEventTarget();
    const mailboxIcon = makeTarget(320, 20, 58, 58);

    const guard = createHitGuard({
      win: "mailbox",
      bridge,
      targets: [mailboxIcon],
      eventTarget: target,
    });
    guard.attach();

    // 隐藏前指针在实体区内，处于捕获态（ignore: false）
    target.dispatch("mousemove", { clientX: 340, clientY: 40 });
    expect(guard.getLastIgnoreState()).toBe(false);
    expect(bridge.sent).toEqual([{ win: "mailbox", ignore: false }]);

    // 模拟窗口收起隐藏后再次 showWindow 唤起（主进程把初态重设为 ignore: true）
    guard.resetState(true);
    expect(guard.getLastIgnoreState()).toBe(true);
    expect(guard.getIsDragging()).toBe(false);

    // 重唤起后首次移入实体区必须发送 ignore: false（不能被旧去重态吞掉）
    target.dispatch("mousemove", { clientX: 345, clientY: 45 });
    expect(guard.getLastIgnoreState()).toBe(false);
    expect(bridge.sent).toEqual([
      { win: "mailbox", ignore: false },
      { win: "mailbox", ignore: false },
    ]);

    // detach 也应同步清理拖拽与指针残留
    guard.setDragging(true);
    guard.detach();
    expect(guard.getIsDragging()).toBe(false);

    guard.dispose();
  });

  it("BUG-P5-009: animationend 与 transitionend 自动刷新 AABB 缓存并重评估指针命中，dispose 彻底解绑", () => {
    const bridge = createMockBridge();
    const target = new MockEventTarget();
    // 初始 t=0ms 时处于 scale(0.55) 动画起态，底部按钮区域 (120, 260) 落在旧矩形之外
    const dueCard = makeTarget(60, 40, 150, 110);

    const guard = createHitGuard({
      win: "mailbox",
      bridge,
      targets: [dueCard],
      eventTarget: target,
    });
    guard.attach();

    // 指针位于底部按钮位置 (120, 260)，起态未命中 -> ignore 保持 true
    target.dispatch("mousemove", { clientX: 120, clientY: 260 });
    expect(guard.getLastIgnoreState()).toBe(true);
    expect(bridge.sent).toEqual([]);

    // 动画结束回到 scale(1)，DOM 尺寸扩大覆盖 (120, 260)，触发 animationend
    dueCard.setRect({
      left: 40,
      top: 40,
      right: 300,
      bottom: 290,
      width: 260,
      height: 250,
    });
    target.dispatch("animationend");

    expect(guard.getRects()).toEqual([
      { left: 40, top: 40, right: 300, bottom: 290 },
    ]);
    expect(guard.getLastIgnoreState()).toBe(false);
    expect(bridge.sent).toEqual([{ win: "mailbox", ignore: false }]);

    // 再次收缩并触发 transitionend -> 自动恢复穿透
    dueCard.setRect({
      left: 40,
      top: 40,
      right: 100,
      bottom: 100,
      width: 60,
      height: 60,
    });
    target.dispatch("transitionend");
    expect(guard.getLastIgnoreState()).toBe(true);
    expect(bridge.sent).toEqual([
      { win: "mailbox", ignore: false },
      { win: "mailbox", ignore: true },
    ]);

    guard.dispose();
    expect(target.countListeners("animationend")).toBe(0);
    expect(target.countListeners("transitionend")).toBe(0);
  });
});

// tests/unit/hotkey-fsm.spec.ts
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_FALLBACK_SHORTCUTS,
  HotkeyBridge,
  parseHookLine,
  resolveHookHelperPath,
  type GlobalShortcutLike,
  type HookChildProcessLike,
  type HotkeyBridgeStatus,
} from "../../src/main/hotkey-bridge";
import {
  ModifierDoubleTapDetector,
  normalizeModifierCode,
  type ModifierGroup,
} from "../../src/main/hotkey-fsm";

class FakeHookProcess extends EventEmitter implements HookChildProcessLike {
  public readonly stdout = new PassThrough();
  public readonly stderr = new PassThrough();
  public readonly stdin = new PassThrough();
  public killed = false;

  public kill(): boolean {
    this.killed = true;
    return true;
  }

  public pushLine(line: string): void {
    this.stdout.write(`${line}\n`);
  }

  public emitExit(code: number | null = 1, signal: NodeJS.Signals | null = null): void {
    this.stdout.end();
    this.emit("exit", code, signal);
  }
}

function createFakeGlobalShortcut(): {
  api: GlobalShortcutLike;
  registered: Map<string, () => void>;
  trigger: (accelerator: string) => void;
} {
  const registered = new Map<string, () => void>();
  const api: GlobalShortcutLike = {
    register(accelerator, callback) {
      registered.set(accelerator, callback);
      return true;
    },
    unregister(accelerator) {
      registered.delete(accelerator);
    },
  };
  return {
    api,
    registered,
    trigger(accelerator: string) {
      registered.get(accelerator)?.();
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("ModifierDoubleTapDetector (FSM)", () => {
  it("normalizes left/right Ctrl, Alt, Shift modifier codes and rejects others", () => {
    expect(normalizeModifierCode("ControlLeft")).toBe("Ctrl");
    expect(normalizeModifierCode("ControlRight")).toBe("Ctrl");
    expect(normalizeModifierCode("AltLeft")).toBe("Alt");
    expect(normalizeModifierCode("AltRight")).toBe("Alt");
    expect(normalizeModifierCode("ShiftLeft")).toBe("Shift");
    expect(normalizeModifierCode("ShiftRight")).toBe("Shift");
    expect(normalizeModifierCode("MetaLeft")).toBeNull();
    expect(normalizeModifierCode("KeyC")).toBeNull();
    expect(normalizeModifierCode("Tab")).toBeNull();
  });

  it("triggers on pure double-tap for Ctrl, Alt, and Shift", () => {
    const triggered: ModifierGroup[] = [];
    const fsm = new ModifierDoubleTapDetector({
      onTrigger: (mod) => triggered.push(mod),
    });

    // Double Ctrl
    fsm.feed({ type: "keydown", code: "ControlLeft", timestamp: 0 });
    fsm.feed({ type: "keyup", code: "ControlLeft", timestamp: 60 });
    fsm.feed({ type: "keydown", code: "ControlLeft", timestamp: 180 });
    fsm.feed({ type: "keyup", code: "ControlLeft", timestamp: 240 });

    // Double Alt
    fsm.feed({ type: "keydown", code: "AltLeft", timestamp: 1000 });
    fsm.feed({ type: "keyup", code: "AltLeft", timestamp: 1050 });
    fsm.feed({ type: "keydown", code: "AltLeft", timestamp: 1200 });
    fsm.feed({ type: "keyup", code: "AltLeft", timestamp: 1260 });

    // Double Shift
    fsm.feed({ type: "keydown", code: "ShiftRight", timestamp: 2000 });
    fsm.feed({ type: "keyup", code: "ShiftRight", timestamp: 2040 });
    fsm.feed({ type: "keydown", code: "ShiftRight", timestamp: 2150 });
    fsm.feed({ type: "keyup", code: "ShiftRight", timestamp: 2210 });

    expect(triggered).toEqual(["Ctrl", "Alt", "Shift"]);
    expect(fsm.getPhase()).toBe("IDLE");
    expect(fsm.getPressedCount()).toBe(0);
  });

  it("triggers on mixed left + right keys within the same modifier group", () => {
    const triggered: ModifierGroup[] = [];
    const fsm = new ModifierDoubleTapDetector({
      onTrigger: (mod) => triggered.push(mod),
    });

    fsm.feed({ type: "keydown", code: "ControlLeft", timestamp: 0 });
    fsm.feed({ type: "keyup", code: "ControlLeft", timestamp: 50 });
    fsm.feed({ type: "keydown", code: "ControlRight", timestamp: 150 });
    fsm.feed({ type: "keyup", code: "ControlRight", timestamp: 220 });

    expect(triggered).toEqual(["Ctrl"]);
  });

  it("triggers at exact boundary hold=250ms and gap=450ms", () => {
    const triggered: ModifierGroup[] = [];
    const fsm = new ModifierDoubleTapDetector({
      onTrigger: (mod) => triggered.push(mod),
    });

    // First tap: hold = 250ms (0 -> 250)
    fsm.feed({ type: "keydown", code: "ControlLeft", timestamp: 0 });
    fsm.feed({ type: "keyup", code: "ControlLeft", timestamp: 250 });
    // Second tap: down at 450 (200ms after firstUp), up at 700 (hold = 250ms, t2Up - t1Up = 450ms)
    fsm.feed({ type: "keydown", code: "ControlLeft", timestamp: 450 });
    fsm.feed({ type: "keyup", code: "ControlLeft", timestamp: 700 });

    expect(triggered).toEqual(["Ctrl"]);
  });

  it("suppresses when gap exceeds 450ms (gap=451ms)", () => {
    const triggered: ModifierGroup[] = [];
    const fsm = new ModifierDoubleTapDetector({
      onTrigger: (mod) => triggered.push(mod),
    });

    // t2Up - t1Up = 451ms
    fsm.feed({ type: "keydown", code: "ControlLeft", timestamp: 0 });
    fsm.feed({ type: "keyup", code: "ControlLeft", timestamp: 100 });
    fsm.feed({ type: "keydown", code: "ControlLeft", timestamp: 500 });
    fsm.feed({ type: "keyup", code: "ControlLeft", timestamp: 551 });

    // t2Down - t1Up = 451ms
    fsm.feed({ type: "keydown", code: "AltLeft", timestamp: 1000 });
    fsm.feed({ type: "keyup", code: "AltLeft", timestamp: 1050 });
    fsm.feed({ type: "keydown", code: "AltLeft", timestamp: 1501 });
    fsm.feed({ type: "keyup", code: "AltLeft", timestamp: 1550 });

    expect(triggered).toEqual([]);
  });

  it("suppresses when hold exceeds 250ms (hold=251ms)", () => {
    const triggered: ModifierGroup[] = [];
    const fsm = new ModifierDoubleTapDetector({
      onTrigger: (mod) => triggered.push(mod),
    });

    // First tap held 251ms
    fsm.feed({ type: "keydown", code: "ControlLeft", timestamp: 0 });
    fsm.feed({ type: "keyup", code: "ControlLeft", timestamp: 251 });
    fsm.feed({ type: "keydown", code: "ControlLeft", timestamp: 300 });
    fsm.feed({ type: "keyup", code: "ControlLeft", timestamp: 350 });

    // Second tap held 251ms
    fsm.feed({ type: "keydown", code: "AltLeft", timestamp: 1000 });
    fsm.feed({ type: "keyup", code: "AltLeft", timestamp: 1050 });
    fsm.feed({ type: "keydown", code: "AltLeft", timestamp: 1150 });
    fsm.feed({ type: "keyup", code: "AltLeft", timestamp: 1401 });

    expect(triggered).toEqual([]);
  });

  it("strictly suppresses rapid Ctrl+C (0..90ms) -> Ctrl+V (200..290ms) copy-paste", () => {
    const triggered: ModifierGroup[] = [];
    const fsm = new ModifierDoubleTapDetector({
      onTrigger: (mod) => triggered.push(mod),
    });

    // Ctrl+C
    fsm.feed({ type: "keydown", code: "ControlLeft", timestamp: 0 });
    fsm.feed({ type: "keydown", code: "KeyC", timestamp: 20 });
    fsm.feed({ type: "keyup", code: "KeyC", timestamp: 60 });
    fsm.feed({ type: "keyup", code: "ControlLeft", timestamp: 90 });

    expect(fsm.getPhase()).toBe("IDLE");

    // Ctrl+V within 200ms
    fsm.feed({ type: "keydown", code: "ControlLeft", timestamp: 200 });
    fsm.feed({ type: "keydown", code: "KeyV", timestamp: 220 });
    fsm.feed({ type: "keyup", code: "KeyV", timestamp: 260 });
    fsm.feed({ type: "keyup", code: "ControlLeft", timestamp: 290 });

    expect(triggered).toEqual([]);
    expect(fsm.getPhase()).toBe("IDLE");
  });

  it("strictly suppresses Alt+Tab window switching", () => {
    const triggered: ModifierGroup[] = [];
    const fsm = new ModifierDoubleTapDetector({
      onTrigger: (mod) => triggered.push(mod),
    });

    fsm.feed({ type: "keydown", code: "AltLeft", timestamp: 0 });
    fsm.feed({ type: "keydown", code: "Tab", timestamp: 30 });
    fsm.feed({ type: "keyup", code: "Tab", timestamp: 70 });
    fsm.feed({ type: "keyup", code: "AltLeft", timestamp: 110 });

    fsm.feed({ type: "keydown", code: "AltLeft", timestamp: 200 });
    fsm.feed({ type: "keydown", code: "Tab", timestamp: 230 });
    fsm.feed({ type: "keyup", code: "Tab", timestamp: 260 });
    fsm.feed({ type: "keyup", code: "AltLeft", timestamp: 290 });

    expect(triggered).toEqual([]);
  });

  it("auto-recovers after Alt+Tab / window switch drops Tab or AltLeft keyup", () => {
    const triggered: ModifierGroup[] = [];
    const fsm = new ModifierDoubleTapDetector({
      onTrigger: (mod) => triggered.push(mod),
    });

    // Scenario 1: Alt+Tab window switch drops Tab keyup
    fsm.feed({ type: "keydown", code: "AltLeft", timestamp: 0 });
    fsm.feed({ type: "keydown", code: "Tab", timestamp: 40 });
    // Tab keyup is swallowed by Windows Task Switcher!
    fsm.feed({ type: "keyup", code: "AltLeft", timestamp: 140 });

    // 500ms later in the newly focused window, user double-taps Alt immediately
    fsm.feed({ type: "keydown", code: "AltLeft", timestamp: 500 });
    fsm.feed({ type: "keyup", code: "AltLeft", timestamp: 560 });
    fsm.feed({ type: "keydown", code: "AltLeft", timestamp: 680 });
    fsm.feed({ type: "keyup", code: "AltLeft", timestamp: 740 });
    expect(triggered).toEqual(["Alt"]);

    // Scenario 2: Alt+Tab / UAC switch drops AltLeft keyup itself
    fsm.feed({ type: "keydown", code: "AltLeft", timestamp: 2000 });
    // AltLeft keyup is lost across window switch!
    // 750ms later, user double-taps Alt cleanly -> should trigger on first double-tap (not require 3-4 taps)
    fsm.feed({ type: "keydown", code: "AltLeft", timestamp: 2750 });
    fsm.feed({ type: "keyup", code: "AltLeft", timestamp: 2810 });
    fsm.feed({ type: "keydown", code: "AltLeft", timestamp: 2930 });
    fsm.feed({ type: "keyup", code: "AltLeft", timestamp: 2990 });
    expect(triggered).toEqual(["Alt", "Alt"]);
  });

  it("triggers cleanly while typing with Windows IME (VK_PACKET/VK_PROCESSKEY) and key rollover", () => {
    const triggered: ModifierGroup[] = [];
    const fsm = new ModifierDoubleTapDetector({
      onTrigger: (mod) => triggered.push(mod),
    });

    // Scenario 1: IME injects VK_PACKET (Key_231) / VK_PROCESSKEY (Key_229) without keyup while typing
    fsm.feed({ type: "keydown", code: "Key_229", timestamp: 0 });
    fsm.feed({ type: "keydown", code: "Key_231", timestamp: 30 });
    // User immediately double-taps Alt 50ms later
    fsm.feed({ type: "keydown", code: "AltLeft", timestamp: 80 });
    fsm.feed({ type: "keyup", code: "AltLeft", timestamp: 140 });
    fsm.feed({ type: "keydown", code: "AltLeft", timestamp: 240 });
    fsm.feed({ type: "keyup", code: "AltLeft", timestamp: 300 });
    expect(triggered).toEqual(["Alt"]);

    // Scenario 2: Fast typing key rollover (KeyN still held for 20ms when user starts first Alt tap)
    fsm.feed({ type: "keydown", code: "KeyN", timestamp: 1000 });
    fsm.feed({ type: "keydown", code: "AltLeft", timestamp: 1030 });
    fsm.feed({ type: "keyup", code: "KeyN", timestamp: 1050 });
    fsm.feed({ type: "keyup", code: "AltLeft", timestamp: 1090 });
    fsm.feed({ type: "keydown", code: "AltLeft", timestamp: 1180 });
    fsm.feed({ type: "keyup", code: "AltLeft", timestamp: 1240 });
    expect(triggered).toEqual(["Alt", "Alt"]);
  });

  it("recovers immediately on first tap after Win+Tab/screenshot drops Meta keyup 300ms earlier", () => {
    const triggered: ModifierGroup[] = [];
    const fsm = new ModifierDoubleTapDetector({
      allowedKeys: ["Alt"],
      onTrigger: (mod) => triggered.push(mod),
    });

    // MetaLeft keyup lost after Win+Shift+S / Win+Tab
    fsm.feed({ type: "keydown", code: "MetaLeft", timestamp: 0 });
    expect(fsm.getPhase()).toBe("POISONED");

    // 300ms later user double-taps Alt cleanly -> must trigger on the very first double-tap
    fsm.feed({ type: "keydown", code: "AltLeft", timestamp: 300 });
    fsm.feed({ type: "keyup", code: "AltLeft", timestamp: 380 });
    fsm.feed({ type: "keydown", code: "AltLeft", timestamp: 520 });
    fsm.feed({ type: "keyup", code: "AltLeft", timestamp: 600 });
    expect(triggered).toEqual(["Alt"]);
  });

  it("strictly suppresses simultaneous Ctrl+Shift IME switching", () => {
    const triggered: ModifierGroup[] = [];
    const fsm = new ModifierDoubleTapDetector({
      onTrigger: (mod) => triggered.push(mod),
    });

    fsm.feed({ type: "keydown", code: "ControlLeft", timestamp: 0 });
    fsm.feed({ type: "keydown", code: "ShiftLeft", timestamp: 25 });
    fsm.feed({ type: "keyup", code: "ShiftLeft", timestamp: 60 });
    fsm.feed({ type: "keyup", code: "ControlLeft", timestamp: 90 });

    fsm.feed({ type: "keydown", code: "ControlLeft", timestamp: 180 });
    fsm.feed({ type: "keyup", code: "ControlLeft", timestamp: 220 });

    expect(triggered).toEqual([]);
  });

  it("strictly suppresses OS auto-repeat (repeat: true or duplicate keydown)", () => {
    const triggered: ModifierGroup[] = [];
    const fsm = new ModifierDoubleTapDetector({
      onTrigger: (mod) => triggered.push(mod),
    });

    // Explicit repeat: true
    fsm.feed({ type: "keydown", code: "ControlLeft", timestamp: 0 });
    fsm.feed({ type: "keydown", code: "ControlLeft", timestamp: 50, repeat: true });
    fsm.feed({ type: "keyup", code: "ControlLeft", timestamp: 90 });
    fsm.feed({ type: "keydown", code: "ControlLeft", timestamp: 160 });
    fsm.feed({ type: "keyup", code: "ControlLeft", timestamp: 200 });

    // Duplicate keydown without repeat flag
    fsm.feed({ type: "keydown", code: "AltLeft", timestamp: 1000 });
    fsm.feed({ type: "keydown", code: "AltLeft", timestamp: 1040 });
    fsm.feed({ type: "keyup", code: "AltLeft", timestamp: 1080 });
    fsm.feed({ type: "keydown", code: "AltLeft", timestamp: 1160 });
    fsm.feed({ type: "keyup", code: "AltLeft", timestamp: 1200 });

    expect(triggered).toEqual([]);
  });

  it("suppresses Ctrl+click/wheel and pointer events between taps", () => {
    const triggered: ModifierGroup[] = [];
    const fsm = new ModifierDoubleTapDetector({
      onTrigger: (mod) => triggered.push(mod),
    });

    // Ctrl held + mouse click / wheel
    fsm.feed({ type: "keydown", code: "ControlLeft", timestamp: 0 });
    fsm.poisonByPointer();
    expect(fsm.getPhase()).toBe("POISONED");
    fsm.feed({ type: "keyup", code: "ControlLeft", timestamp: 60 });
    expect(fsm.getPhase()).toBe("IDLE");
    fsm.feed({ type: "keydown", code: "ControlLeft", timestamp: 160 });
    fsm.feed({ type: "keyup", code: "ControlLeft", timestamp: 210 });
    expect(triggered).toEqual([]);

    // Pointer event inserted between first and second tap
    fsm.feed({ type: "keydown", code: "ControlLeft", timestamp: 1000 });
    fsm.feed({ type: "keyup", code: "ControlLeft", timestamp: 1050 });
    expect(fsm.getPhase()).toBe("WAIT_SECOND_DOWN");
    fsm.poisonByPointer();
    expect(fsm.getPhase()).toBe("IDLE");
    fsm.feed({ type: "keydown", code: "ControlLeft", timestamp: 1180 });
    fsm.feed({ type: "keyup", code: "ControlLeft", timestamp: 1230 });
    expect(triggered).toEqual([]);
  });

  it("recovers cleanly to IDLE after all keys release and supports clearAll() for stuck keys", () => {
    const triggered: ModifierGroup[] = [];
    const fsm = new ModifierDoubleTapDetector({
      onTrigger: (mod) => triggered.push(mod),
    });

    // Poisoned by Ctrl+C, then recover and double-tap Ctrl
    fsm.feed({ type: "keydown", code: "ControlLeft", timestamp: 0 });
    fsm.feed({ type: "keydown", code: "KeyC", timestamp: 20 });
    fsm.feed({ type: "keyup", code: "KeyC", timestamp: 50 });
    fsm.feed({ type: "keyup", code: "ControlLeft", timestamp: 80 });
    expect(fsm.getPhase()).toBe("IDLE");

    fsm.feed({ type: "keydown", code: "ControlLeft", timestamp: 500 });
    fsm.feed({ type: "keyup", code: "ControlLeft", timestamp: 550 });
    fsm.feed({ type: "keydown", code: "ControlLeft", timestamp: 650 });
    fsm.feed({ type: "keyup", code: "ControlLeft", timestamp: 700 });
    expect(triggered).toEqual(["Ctrl"]);

    // Simulate stuck key (missing keyup due to helper crash) -> clearAll()
    fsm.feed({ type: "keydown", code: "KeyA", timestamp: 1000 });
    expect(fsm.getPhase()).toBe("POISONED");
    expect(fsm.getPressedCount()).toBe(1);

    fsm.clearAll();
    expect(fsm.getPhase()).toBe("IDLE");
    expect(fsm.getPressedCount()).toBe(0);

    // Double-tap works immediately after clearAll()
    fsm.feed({ type: "keydown", code: "AltRight", timestamp: 1200 });
    fsm.feed({ type: "keyup", code: "AltRight", timestamp: 1240 });
    fsm.feed({ type: "keydown", code: "AltRight", timestamp: 1340 });
    fsm.feed({ type: "keyup", code: "AltRight", timestamp: 1390 });
    expect(triggered).toEqual(["Ctrl", "Alt"]);
  });
});

describe("parseHookLine & resolveHookHelperPath", () => {
  it("parses valid NDJSON hook lines and rejects malformed lines", () => {
    expect(parseHookLine('{"ev":"kd","code":"ControlLeft","ts":123}')).toEqual({
      ev: "kd",
      code: "ControlLeft",
      ts: 123,
    });
    expect(
      parseHookLine('{"ev":"kd","code":"ControlLeft","repeat":true,"ts":124}')
    ).toEqual({
      ev: "kd",
      code: "ControlLeft",
      repeat: true,
      ts: 124,
    });
    expect(parseHookLine('{"ev":"ku","code":"AltLeft","ts":200}')).toEqual({
      ev: "ku",
      code: "AltLeft",
      ts: 200,
    });
    expect(parseHookLine('{"ev":"ptr","ts":300}')).toEqual({
      ev: "ptr",
      ts: 300,
    });
    expect(
      parseHookLine('{"ev":"ready","platform":"win32","ts":400}')
    ).toEqual({
      ev: "ready",
      platform: "win32",
      ts: 400,
    });
    expect(
      parseHookLine('{"ev":"permission_denied","platform":"darwin","ts":500}')
    ).toEqual({
      ev: "permission_denied",
      platform: "darwin",
      ts: 500,
    });

    expect(parseHookLine("")).toBeNull();
    expect(parseHookLine("not-json")).toBeNull();
    expect(parseHookLine("null")).toBeNull();
    expect(parseHookLine('{"ev":"kd","ts":123}')).toBeNull();
    expect(parseHookLine('{"ev":"kd","code":"ControlLeft","repeat":"yes","ts":123}')).toBeNull();
    expect(parseHookLine('{"ev":"ready","ts":400}')).toBeNull();
    expect(parseHookLine('{"ev":"unknown","ts":400}')).toBeNull();
  });

  it("resolves helper paths across platforms and dev/packaged modes", () => {
    expect(
      resolveHookHelperPath({
        platform: "win32",
        isPackaged: false,
        appPath: "/repo",
        exists: () => true,
      })
    ).toBe(path.join("/repo", "build", "win", "drt-hook.exe"));

    expect(
      resolveHookHelperPath({
        platform: "win32",
        isPackaged: true,
        resourcesPath: "/app/resources",
        exists: () => true,
      })
    ).toBe(path.join("/app/resources", "drt-hook.exe"));

    expect(
      resolveHookHelperPath({
        platform: "darwin",
        isPackaged: false,
        appPath: "/repo",
        exists: () => true,
      })
    ).toBe(path.join("/repo", "build", "mac", "drt-hook"));

    expect(
      resolveHookHelperPath({
        platform: "darwin",
        isPackaged: true,
        resourcesPath: "/Contents/Resources",
        exists: () => true,
      })
    ).toBe(path.join("/Contents/Resources", "drt-hook"));

    expect(
      resolveHookHelperPath({
        platform: "darwin",
        isPackaged: false,
        appPath: "/repo",
        exists: () => false,
      })
    ).toBeNull();

    expect(
      resolveHookHelperPath({
        platform: "linux",
        isPackaged: false,
        appPath: "/repo",
        exists: () => true,
      })
    ).toBeNull();
  });
});

describe("HotkeyBridge", () => {
  it("drives double-tap triggers from NDJSON stream and supports hot-switching mailbox hotkey", () => {
    const proc = new FakeHookProcess();
    const shortcuts = createFakeGlobalShortcut();
    const onToggleInput = vi.fn();
    const onToggleMailbox = vi.fn();

    const bridge = new HotkeyBridge({
      platform: "win32",
      globalShortcut: shortcuts.api,
      resolveHelperPath: () => "/fake/drt-hook.exe",
      spawn: () => proc,
      onToggleInput,
      onToggleMailbox,
    });

    bridge.start();
    expect(bridge.getStatus()).toBe("active");

    proc.pushLine('{"ev":"ready","platform":"win32","ts":1}');
    // Double Alt -> onToggleInput (new default)
    proc.pushLine('{"ev":"kd","code":"AltLeft","ts":100}');
    proc.pushLine('{"ev":"ku","code":"AltLeft","ts":150}');
    proc.pushLine('{"ev":"kd","code":"AltLeft","ts":250}');
    proc.pushLine('{"ev":"ku","code":"AltLeft","ts":300}');

    // Mailbox defaults to Disabled; Double Ctrl should not trigger until configured
    proc.pushLine('{"ev":"kd","code":"ControlLeft","ts":1000}');
    proc.pushLine('{"ev":"ku","code":"ControlLeft","ts":1050}');
    proc.pushLine('{"ev":"kd","code":"ControlLeft","ts":1150}');
    proc.pushLine('{"ev":"ku","code":"ControlLeft","ts":1200}');

    expect(onToggleInput).toHaveBeenCalledTimes(1);
    expect(onToggleMailbox).toHaveBeenCalledTimes(0);

    // Hot-switch mailbox hotkey to DoubleShift
    bridge.setMailboxCustomHotkey("DoubleShift");
    bridge.setMailboxHotkey("Shift");
    expect(bridge.getMailboxHotkey()).toBe("Shift");

    // Double Ctrl should still not trigger mailbox
    proc.pushLine('{"ev":"kd","code":"ControlLeft","ts":2000}');
    proc.pushLine('{"ev":"ku","code":"ControlLeft","ts":2040}');
    proc.pushLine('{"ev":"kd","code":"ControlLeft","ts":2120}');
    proc.pushLine('{"ev":"ku","code":"ControlLeft","ts":2160}');
    expect(onToggleMailbox).toHaveBeenCalledTimes(0);

    // Double Shift triggers mailbox
    proc.pushLine('{"ev":"kd","code":"ShiftLeft","ts":3000}');
    proc.pushLine('{"ev":"ku","code":"ShiftLeft","ts":3040}');
    proc.pushLine('{"ev":"kd","code":"ShiftRight","ts":3120}');
    proc.pushLine('{"ev":"ku","code":"ShiftRight","ts":3160}');
    expect(onToggleMailbox).toHaveBeenCalledTimes(1);

    // Pointer event suppresses Ctrl+click
    proc.pushLine('{"ev":"kd","code":"ControlLeft","ts":4000}');
    proc.pushLine('{"ev":"ptr","ts":4020}');
    proc.pushLine('{"ev":"ku","code":"ControlLeft","ts":4050}');
    proc.pushLine('{"ev":"kd","code":"ControlLeft","ts":4150}');
    proc.pushLine('{"ev":"ku","code":"ControlLeft","ts":4200}');
    expect(onToggleInput).toHaveBeenCalledTimes(1);

    // Relaxed natural double-tap cadence (360ms gap + 140ms hold -> 500ms t2Up-t1Up) triggers on first attempt
    proc.pushLine('{"ev":"kd","code":"AltLeft","ts":6000}');
    proc.pushLine('{"ev":"ku","code":"AltLeft","ts":6140}');
    proc.pushLine('{"ev":"kd","code":"AltLeft","ts":6500}');
    proc.pushLine('{"ev":"ku","code":"AltLeft","ts":6640}');
    expect(onToggleInput).toHaveBeenCalledTimes(2);

    bridge.stop();
  });

  it("never spawns drt-hook on macOS without Accessibility permission, keeps globalShortcut fallback working, and recovers on recheckAccessibility()", () => {
    let trusted = false;
    const spawned: FakeHookProcess[] = [];
    const spawnSpy = vi.fn(() => {
      const p = new FakeHookProcess();
      spawned.push(p);
      return p;
    });
    const shortcuts = createFakeGlobalShortcut();
    const onToggleInput = vi.fn();
    const onToggleMailbox = vi.fn();
    const onAccessibilityRequired = vi.fn();
    const statuses: HotkeyBridgeStatus[] = [];

    const bridge = new HotkeyBridge({
      platform: "darwin",
      isAccessibilityTrusted: () => trusted,
      globalShortcut: shortcuts.api,
      resolveHelperPath: () => "/fake/drt-hook",
      spawn: spawnSpy,
      onToggleInput,
      onToggleMailbox,
      onAccessibilityRequired,
      onStatusChange: (s) => statuses.push(s),
    });

    bridge.start();

    // Must NOT spawn helper without accessibility trust
    expect(spawnSpy).not.toHaveBeenCalled();
    expect(bridge.getStatus()).toBe("fallback-only");
    expect(onAccessibilityRequired).toHaveBeenCalledTimes(1);

    // Electron globalShortcut fallbacks remain 100% functional
    expect(shortcuts.registered.has(DEFAULT_FALLBACK_SHORTCUTS.toggleInput)).toBe(true);
    expect(shortcuts.registered.has(DEFAULT_FALLBACK_SHORTCUTS.toggleMailbox)).toBe(true);
    shortcuts.trigger(DEFAULT_FALLBACK_SHORTCUTS.toggleInput);
    shortcuts.trigger(DEFAULT_FALLBACK_SHORTCUTS.toggleMailbox);
    expect(onToggleInput).toHaveBeenCalledTimes(1);
    expect(onToggleMailbox).toHaveBeenCalledTimes(1);

    // Grant accessibility and recheck (e.g. on macOS app activate)
    trusted = true;
    expect(bridge.recheckAccessibility()).toBe(true);
    expect(spawnSpy).toHaveBeenCalledTimes(1);
    expect(bridge.getStatus()).toBe("active");

    spawned[0]?.pushLine('{"ev":"kd","code":"AltLeft","ts":100}');
    spawned[0]?.pushLine('{"ev":"ku","code":"AltLeft","ts":140}');
    spawned[0]?.pushLine('{"ev":"kd","code":"AltLeft","ts":220}');
    spawned[0]?.pushLine('{"ev":"ku","code":"AltLeft","ts":260}');
    expect(onToggleInput).toHaveBeenCalledTimes(2);
    expect(statuses).toEqual(["fallback-only", "active"]);

    bridge.stop();
  });

  it("downgrades to fallback-only without restarting when helper emits permission_denied", () => {
    vi.useFakeTimers();
    const proc = new FakeHookProcess();
    const spawnSpy = vi.fn(() => proc);
    const shortcuts = createFakeGlobalShortcut();
    const onAccessibilityRequired = vi.fn();

    const bridge = new HotkeyBridge({
      platform: "darwin",
      isAccessibilityTrusted: () => true,
      globalShortcut: shortcuts.api,
      resolveHelperPath: () => "/fake/drt-hook",
      spawn: spawnSpy,
      onToggleInput: vi.fn(),
      onToggleMailbox: vi.fn(),
      onAccessibilityRequired,
    });

    bridge.start();
    expect(spawnSpy).toHaveBeenCalledTimes(1);

    proc.pushLine('{"ev":"permission_denied","platform":"darwin","ts":100}');
    proc.emitExit(2);

    expect(proc.killed).toBe(true);
    expect(bridge.getStatus()).toBe("fallback-only");
    expect(onAccessibilityRequired).toHaveBeenCalledTimes(1);

    // Must never auto-restart after permission_denied
    vi.advanceTimersByTime(5000);
    expect(spawnSpy).toHaveBeenCalledTimes(1);

    bridge.stop();
  });

  it("clears stuck FSM keys and auto-restarts helper after unexpected exit, with stop() cleaning timers and shortcuts", () => {
    vi.useFakeTimers();
    const procs: FakeHookProcess[] = [];
    const spawnSpy = vi.fn(() => {
      const p = new FakeHookProcess();
      procs.push(p);
      return p;
    });
    const shortcuts = createFakeGlobalShortcut();
    const onToggleInput = vi.fn();
    const onToggleMailbox = vi.fn();

    const bridge = new HotkeyBridge({
      platform: "win32",
      globalShortcut: shortcuts.api,
      resolveHelperPath: () => "/fake/drt-hook.exe",
      spawn: spawnSpy,
      restartDelayMs: 1000,
      maxConsecutiveRestarts: 2,
      onToggleInput,
      onToggleMailbox,
    });

    bridge.start();
    expect(spawnSpy).toHaveBeenCalledTimes(1);

    // Leave a stuck non-modifier key down right before helper crashes
    procs[0]?.pushLine('{"ev":"kd","code":"KeyA","ts":10}');
    procs[0]?.emitExit(1);

    expect(bridge.getStatus()).toBe("restarting");
    vi.advanceTimersByTime(999);
    expect(spawnSpy).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1);
    expect(spawnSpy).toHaveBeenCalledTimes(2);
    expect(bridge.getStatus()).toBe("active");

    // Because FSM was cleared on crash, double-tap works immediately on restarted helper
    procs[1]?.pushLine('{"ev":"kd","code":"AltLeft","ts":2000}');
    procs[1]?.pushLine('{"ev":"ku","code":"AltLeft","ts":2040}');
    procs[1]?.pushLine('{"ev":"kd","code":"AltLeft","ts":2140}');
    procs[1]?.pushLine('{"ev":"ku","code":"AltLeft","ts":2180}');
    expect(onToggleInput).toHaveBeenCalledTimes(1);

    // Crash again -> pending restart timer -> stop() must cancel timer & unregister shortcuts
    procs[1]?.emitExit(1);
    expect(bridge.getStatus()).toBe("restarting");

    bridge.stop();
    expect(bridge.getStatus()).toBe("stopped");
    expect(shortcuts.registered.size).toBe(0);
    expect(bridge.getRegisteredFallbacks()).toEqual([]);

    vi.advanceTimersByTime(5000);
    expect(spawnSpy).toHaveBeenCalledTimes(2);
  });

  it("trips circuit breaker to fallback-only after reaching maxConsecutiveRestarts", () => {
    vi.useFakeTimers();
    const procs: FakeHookProcess[] = [];
    const spawnSpy = vi.fn(() => {
      const p = new FakeHookProcess();
      procs.push(p);
      return p;
    });
    const shortcuts = createFakeGlobalShortcut();

    const bridge = new HotkeyBridge({
      platform: "win32",
      globalShortcut: shortcuts.api,
      resolveHelperPath: () => "/fake/drt-hook.exe",
      spawn: spawnSpy,
      restartDelayMs: 500,
      maxConsecutiveRestarts: 2,
      onToggleInput: vi.fn(),
      onToggleMailbox: vi.fn(),
    });

    bridge.start();
    expect(spawnSpy).toHaveBeenCalledTimes(1);

    // Crash #1 -> restart #1
    procs[0]?.emitExit(1);
    expect(bridge.getStatus()).toBe("restarting");
    vi.advanceTimersByTime(500);
    expect(spawnSpy).toHaveBeenCalledTimes(2);

    // Crash #2 -> restart #2
    procs[1]?.emitExit(1);
    expect(bridge.getStatus()).toBe("restarting");
    vi.advanceTimersByTime(500);
    expect(spawnSpy).toHaveBeenCalledTimes(3);

    // Crash #3 -> hits maxConsecutiveRestarts (2), degrades to fallback-only without scheduling restart
    procs[2]?.emitExit(1);
    expect(bridge.getStatus()).toBe("fallback-only");

    vi.advanceTimersByTime(10_000);
    expect(spawnSpy).toHaveBeenCalledTimes(3);

    bridge.stop();
  });
});

describe("Native hook source redline assertions", () => {
  const repoRoot = path.resolve(__dirname, "..", "..");

  it("Windows hook handles WM_SYSKEYDOWN/WM_SYSKEYUP and strictly filters WM_MOUSEMOVE", () => {
    const winSrc = readFileSync(
      path.join(repoRoot, "native", "hook-win", "Program.cs"),
      "utf8"
    );

    expect(winSrc).toContain("WH_KEYBOARD_LL = 13");
    expect(winSrc).toContain("WH_MOUSE_LL = 14");
    expect(winSrc).toContain("WM_SYSKEYDOWN");
    expect(winSrc).toContain("WM_SYSKEYUP");
    expect(winSrc).toContain("WM_MOUSEMOVE");
    expect(winSrc).toContain("msg != WM_MOUSEMOVE");
    expect(winSrc).toContain("CallNextHookEx");
    expect(winSrc).toContain("PostThreadMessage");
    expect(winSrc).toContain("PeekMessage");
    expect(winSrc).toContain("_quitRequested");
  });

  it("macOS hook enforces AXIsProcessTrusted gate, never subscribes to .mouseMoved, and emits ptr for CapsLock/Fn", () => {
    const macSrc = readFileSync(
      path.join(repoRoot, "native", "hook-mac", "main.swift"),
      "utf8"
    );

    expect(macSrc).toContain("AXIsProcessTrusted()");
    expect(macSrc).toContain("permission_denied");
    expect(macSrc).toContain("exit(2)");
    expect(macSrc).toContain(".tapDisabledByTimeout");
    expect(macSrc).toContain(".tapDisabledByUserInput");
    expect(macSrc).not.toContain(".mouseMoved");
    expect(macSrc).toContain("keyCode == 57 || keyCode == 63");
    expect(macSrc).not.toContain("maskAlphaShift");
  });
});

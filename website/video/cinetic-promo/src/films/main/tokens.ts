import { useEffect, useState } from 'react';
import { continueRender, delayRender, staticFile } from 'remotion';

/** TwiceTodo v3 · 浅暖灰哑光棚拍基底 + 黑曜石硬件主体（docs/DESIGN_SYSTEM.md） */
export const C = {
  /** 浅暖灰/银白哑光棚拍幕布（Apple / Braun 硬件质感，彻底解决黑压黑与 AI 味） */
  studioLight: '#ecebe7',
  studioWarm: '#efeae4',
  studioCool: '#e6ebf0',
  /** 结尾纯黑暗棚（衔接参考视频干净定版） */
  studioDark: '#06070a',

  /** 黑曜石硬件机身与暗夜磨砂内舱（严格来自 DESIGN_SYSTEM.md） */
  shell: '#090b10',
  shellAlt: '#0e1118',
  card: '#141824',
  deep: '#0b0e16',

  /** 浅底深炭文字（高对比度 > 14:1） */
  inkDark: '#111318',
  inkDarkSub: '#525866',
  /** 暗底亮文字 */
  ink: '#f8fafc',
  inkSub: '#a6aebf',
  inkMuted: '#6c7486',

  border: 'rgba(255, 255, 255, 0.12)',
  borderSoft: 'rgba(255, 255, 255, 0.06)',
  orange: '#ff5b2e',
  orangeHi: '#ff7d54',
  orangeSoft: 'rgba(255, 91, 46, 0.16)',
  cyan: '#38bdf8',
  cyanHi: '#7dd3fc',
  cyanSoft: 'rgba(56, 189, 248, 0.16)',
  /** 浅底专用高亮青蓝（保证在浅灰背景上的可读性） */
  cyanDeep: '#0284c7',
  green: '#34d399',
  greenHi: '#6ee7b7',
  greenSoft: 'rgba(52, 211, 153, 0.16)',
  cream: '#f5f2eb',
} as const;

/** 真实硬件立体接触阴影（仅用于宣传片 16:9 实底画布，不影响 Electron 透明窗口规范） */
export const SHADOW_HERO =
  '0 34px 72px -18px rgba(15, 18, 28, 0.34), 0 12px 26px -10px rgba(15, 18, 28, 0.22)';
export const SHADOW_CARD =
  '0 24px 52px -14px rgba(15, 18, 28, 0.28), 0 8px 18px -6px rgba(15, 18, 28, 0.16)';
export const SHADOW_CARD_ACTIVE =
  '0 40px 84px -16px rgba(15, 18, 28, 0.42), 0 14px 30px -8px rgba(15, 18, 28, 0.24)';

export const FONT_DISPLAY =
  '"Geist Variable", "Inter Variable", "Microsoft YaHei UI", "PingFang SC", system-ui, sans-serif';
export const FONT_UI = '"LXGW WenKai Screen", "Inter Variable", "Microsoft YaHei UI", system-ui, sans-serif';
export const FONT_MONO = '"LXGW WenKai Mono", "Geist Mono Variable", "Cascadia Mono", Consolas, monospace';

/** 720 frames = 24.0 s @ 30 fps · 120 BPM (1 beat = 15 f, 1 bar = 60 f, 12 bars) */
export const T = {
  open: 0,
  tap1: 12,
  tap2: 24,
  orbBloom: 26,

  // Bar 2: Snappy Markdown Todo
  captureStart: 56,
  mdLine1: 64,
  mdLine2: 78,
  mdLine3: 92,
  mdCheck: 100,

  // Bar 3: Snappy Time Reminder
  calStart: 120,
  calDate: 136,
  calWeekdays: 148,
  calTag: 156,
  calClose: 164,
  ctrlEnter: 172,

  // Bar 4: Time flies out -> Due Reminder Pill
  timeFlyStart: 180,
  timeFlyLand: 206,

  // Bar 5: Complete -> Shift+Tab -> Note
  dueClick: 248,
  shiftTab: 268,
  noteOpen: 278,
  noteLine1: 282,
  noteLine2: 294,
  noteSave: 308,

  // Bar 6-8a: 3D Vortex Card Storm -> 3 staggered highlights -> Suction Gather
  cardsFan: 318,
  cardHi1: 348,
  cardHi2: 374,
  cardHi3: 400,
  cardsGather: 426,

  // Bar 8b-10: Calm after storm -> GitHub Milestone Timeline (12.09 -> 12.18)
  msStart: 454,
  ms1: 472, // 12.09 Init
  ms2: 488, // 12.11 v0.1.0-beta.1
  ms3: 504, // 12.13 v1.0.0
  ms4: 520, // 12.17 v1.1.0
  ms5: 536, // 12.18 v1.1.1
  orbShrink: 568,

  // Bar 11-12: Exposure ramp -> Flip -> Double-tap -> Lockup
  lockup: 600,
  flipDone: 618,
  endTap1: 628,
  endTap2: 640,
  wordmarkReveal: 644,
  lockupRest: 675,
  end: 720,
} as const;

export const LOCKUP = T.lockup;

export const JOINS: ({ at: number; len: number } | number)[] = [
  { at: T.orbBloom, len: 18 },
  { at: T.calStart, len: 14 },
  { at: T.timeFlyStart, len: 26 },
  { at: T.dueClick, len: 20 },
  { at: T.cardsFan, len: 24 },
  { at: T.cardsGather, len: 26 },
  { at: T.msStart, len: 20 },
  { at: T.orbShrink, len: 26 },
  { at: T.lockup, len: 18 },
  { at: T.wordmarkReveal, len: 20 },
];

let fontsPromise: Promise<void> | null = null;

function loadBrandFonts(): Promise<void> {
  if (!fontsPromise) {
    fontsPromise = (async () => {
      const ui = new FontFace('LXGW WenKai Screen', `url(${staticFile('fonts/LXGWWenKaiScreen.ttf')}) format('truetype')`, {
        weight: '100 900',
        style: 'normal',
      });
      const mono = new FontFace('LXGW WenKai Mono', `url(${staticFile('fonts/LXGWWenKaiMono-Regular.ttf')}) format('truetype')`, {
        weight: '100 900',
        style: 'normal',
      });
      const loaded = await Promise.all([ui.load(), mono.load()]);
      for (const face of loaded) {
        (document.fonts as unknown as { add(f: FontFace): void }).add(face);
      }
    })();
  }
  return fontsPromise;
}

export function useTwiceFonts(): boolean {
  const [ready, setReady] = useState(false);
  const [handle] = useState(() => delayRender('Load LXGW WenKai brand fonts', { timeoutInMilliseconds: 60000 }));

  useEffect(() => {
    let cancelled = false;
    loadBrandFonts()
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) {
          setReady(true);
          continueRender(handle);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [handle]);

  return ready;
}

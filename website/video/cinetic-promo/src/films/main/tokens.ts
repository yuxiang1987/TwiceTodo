import { useEffect, useState } from 'react';
import { continueRender, delayRender, staticFile } from 'remotion';

/** TwiceTodo · docs/DESIGN_SYSTEM.md 唯一视觉真源 */
export const C = {
  ground: '#07080c',
  shell: '#07080c',
  shellAlt: '#080a10',
  card: '#121622',
  cardHover: '#171c2c',
  deep: '#090c14',
  editorBg: '#0b0e15',
  editorBar: '#0f131d',
  ink: '#f8fafc',
  inkSub: '#94a3b8',
  inkMuted: '#64748b',
  border: 'rgba(255, 255, 255, 0.10)',
  borderSoft: 'rgba(255, 255, 255, 0.06)',
  orange: '#ff5b2e',
  orangeHi: '#ff7a4d',
  orangeSoft: 'rgba(255, 91, 46, 0.16)',
  cyan: '#38bdf8',
  cyanHi: '#7dd3fc',
  cyanSoft: 'rgba(56, 189, 248, 0.15)',
  indigo: '#818cf8',
  green: '#34d399',
  greenHi: '#6ee7b7',
  greenSoft: 'rgba(52, 211, 153, 0.16)',
  obsidianPurple: '#7c3aed',
} as const;

export const FONT_UI = '"LXGW WenKai Screen", "Inter Variable", "Microsoft YaHei UI", system-ui, sans-serif';
export const FONT_MONO = '"LXGW WenKai Mono", "Geist Mono Variable", "Cascadia Mono", Consolas, monospace';

/** 960 frames = 32.0 s @ 30 fps */
export const T = {
  open: 0,
  h1Swap: 46,
  keyIn: 40,
  tap1: 56,
  tap2: 68,
  orbBloom: 72,
  captureStart: 115,
  typeTitle: 120,
  typeLine1: 168,
  typeLine2: 222,
  line2Check: 266,
  calStart: 300,
  tabPress: 302,
  calOpen: 308,
  calClickDate: 342,
  calClickWeekdays: 382,
  calTagSnap: 410,
  calClose: 426,
  ctrlEnterPress: 448,
  retractStart: 465,
  retractDone: 482,
  orbShrink: 522,
  orbVanish: 540,
  inboxStart: 555,
  inboxCheck: 602,
  inboxDone: 636,
  dueStart: 705,
  dueClick: 744,
  obsidianStart: 765,
  obsidianSync: 804,
  lockup: 855,
  lockupRest: 912,
  end: 960,
} as const;

export const LOCKUP = T.lockup;

export const JOINS: ({ at: number; len: number } | number)[] = [
  { at: T.orbBloom, len: 24 },
  { at: T.calStart, len: 18 },
  { at: T.retractStart, len: 20 },
  { at: T.inboxStart, len: 16 },
  { at: T.dueStart, len: 16 },
  { at: T.obsidianStart, len: 18 },
  { at: T.lockup, len: 20 },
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

import React from 'react';
import { AbsoluteFill, Img, staticFile, useCurrentFrame } from 'remotion';
import {
  approach,
  at,
  clamp,
  Cues,
  db,
  ease,
  follow,
  Ground,
  live,
  mix,
  Music,
  settle,
  type Cue,
} from '../../kit';
import {
  GhostBackdropWord,
  Headline,
  KbdChip,
  KeyboardMacroCluster,
  LiquidRing,
  LogoEyes,
  RealAltKeycap,
  SoundEq,
  type EyeMood,
} from './components';
import {
  C,
  FONT_DISPLAY,
  FONT_MONO,
  FONT_UI,
  JOINS,
  SHADOW_CARD,
  SHADOW_CARD_ACTIVE,
  SHADOW_HERO,
  T,
  useTwiceFonts,
} from './tokens';

export { JOINS };
export const LOCKUP = T.wordmarkReveal; // 524..600 = 2.53s lockup + rest

const SparkIcon: React.FC<{ size?: number; color?: string }> = ({ size = 12, color = 'currentColor' }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
    <path d="M9 18h6" />
    <path d="M10 22h4" />
    <path d="M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z" />
  </svg>
);

const CheckIcon: React.FC<{ size?: number; color?: string }> = ({ size = 11, color = '#fff' }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="3.5 8.5 6.8 11.8 12.8 4.6" />
  </svg>
);

const ClockIcon: React.FC<{ size?: number; color?: string }> = ({ size = 11, color = 'currentColor' }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="9" />
    <polyline points="12 7 12 12 15.5 14" />
  </svg>
);

/** 老式电视机雪花噪点层（确定性 PRNG 生成，仅在龙卷风加速段按强度淡入，零外部图片依赖） */
const TvStaticOverlay: React.FC<{ f: number; intensity: number }> = ({ f, intensity }) => {
  const dataUrl = React.useMemo(() => {
    if (typeof document === 'undefined' || intensity <= 0.01) return '';
    const w = 220;
    const h = 124;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    const img = ctx.createImageData(w, h);
    const d = img.data;
    let s = (f * 2654435761) >>> 0 || 1;
    for (let i = 0; i < d.length; i += 4) {
      s ^= s << 13;
      s ^= s >>> 17;
      s ^= s << 5;
      const g = s & 255;
      // High-contrast vintage CRT black & white snow
      const v = g > 140 ? 255 : g < 95 ? 0 : g;
      d[i] = v;
      d[i + 1] = v;
      d[i + 2] = v;
      d[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    // 2-3 horizontal vintage CRT interference tear bars
    ctx.fillStyle = 'rgba(255,255,255,0.65)';
    for (let b = 0; b < 3; b++) {
      s ^= s << 13;
      s ^= s >>> 17;
      s ^= s << 5;
      const by = Math.abs(s) % h;
      const bh = 1 + (Math.abs(s >> 8) % 3);
      ctx.fillRect(0, by, w, bh);
    }
    return canvas.toDataURL('image/png');
  }, [f, intensity > 0.01]);

  if (!dataUrl || intensity <= 0.01) return null;
  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        backgroundImage: `url(${dataUrl})`,
        backgroundSize: 'cover',
        imageRendering: 'pixelated',
        opacity: clamp(intensity * 0.58, 0, 0.62),
        mixBlendMode: 'overlay',
        pointerEvents: 'none',
        zIndex: 53,
      }}
    />
  );
};

/** 快节奏逐字打字切片（与 type.mp3 连击音效帧精确对齐） */
function typed(text: string, f: number, start: number, framesPerChar: number): { text: string; done: boolean; active: boolean } {
  if (f < start) return { text: '', done: false, active: false };
  const chars = Array.from(text);
  const count = Math.min(chars.length, Math.floor((f - start) / framesPerChar) + 1);
  return { text: chars.slice(0, count).join(''), done: count >= chars.length, active: count < chars.length };
}

function lerpHex(a: string, b: string, t: number): string {
  const u = clamp(t);
  const pa = parseInt(a.slice(1), 16);
  const pb = parseInt(b.slice(1), 16);
  const r = Math.round(((pa >> 16) & 255) * (1 - u) + ((pb >> 16) & 255) * u);
  const g = Math.round(((pa >> 8) & 255) * (1 - u) + ((pb >> 8) & 255) * u);
  const bl = Math.round((pa & 255) * (1 - u) + (pb & 255) * u);
  return `#${((1 << 24) | (r << 16) | (g << 8) | bl).toString(16).slice(1)}`;
}

/** 浅暖灰哑光棚拍背景 → 结尾平滑压暗（Exposure Ramp）为纯黑定版 */
const BrightStudioGround: React.FC<{ f: number }> = ({ f }) => {
  const pWarm = f >= T.calStart ? at(f, T.calStart, 35, ease.inOut) : 0;
  const pCool = f >= T.shiftTab ? at(f, T.shiftTab, 28, ease.inOut) : 0;
  // Switch cleanly from bright studio to dark studio underneath the closed eyelid blink (f=572)
  const isPostBlink = f >= T.orbShrink + 4;
  if (isPostBlink) {
    // Subtle dark-studio radial spotlight so the opening #000000 eyelids visibly reveal the stage
    const pSettle = at(f, T.orbShrink + 4, 30, ease.out);
    return <Ground color={C.studioDark} light={{ x: 0.5, y: 0.5, size: 0.72, amount: mix(pSettle, 0.14, 0.06) }} tint="#242834" />;
  }
  let base = lerpHex(C.studioLight, C.studioWarm, pWarm);
  base = lerpHex(base, C.studioCool, pCool);
  return <Ground color={base} light={{ x: 0.5, y: 0.36, size: 0.95, amount: 0.038 }} />;
};

interface VortexCardDef {
  id: string;
  tag: string;
  title: string;
  body: string;
  pinned?: boolean;
  kind: 'hero' | 'dark' | 'light';
  grad?: string;
  accent?: string;
  /** Base orbit angle in degrees (hero cards sit at 0, 120, 240) */
  angleDeg: number;
  /** Orbit radius relative to full vortex spread */
  radius: number;
  /** Vertical spiral layer offset (funnel shape) */
  yOffset: number;
  /** Tilt amplitude along orbit */
  yWave: number;
  wavePhase: number;
  bankDeg: number;
  scale: number;
  stagger: number;
  /** Slight extra independent swirl speed for satellite cards */
  driftSpeed: number;
  hiAt?: number;
}

const NOTE_CARDS: VortexCardDef[] = [
  // 3 vivid editorial hero cards (0°, 120°, 240° — slammed dead-center on beats!)
  {
    id: 'h1',
    tag: '#设计 · #视频',
    title: '一镜到底宣传片',
    body: '写完待办让时间飞出去，接住下一幕',
    kind: 'hero',
    grad: 'linear-gradient(145deg, #0b2640 0%, #0f172a 58%, #090c14 100%)',
    accent: '#38bdf8',
    angleDeg: 0,
    radius: 500,
    yOffset: 24,
    yWave: 68,
    wavePhase: 0.4,
    bankDeg: -3,
    scale: 1.0,
    stagger: 0,
    driftSpeed: 0,
    hiAt: T.cardHi1,
  },
  {
    id: 'h2',
    tag: '📌 置顶 · #产品',
    title: '桌面零遮挡原则',
    body: '不用打开软件，用完即隐不打断心流',
    pinned: true,
    kind: 'hero',
    grad: 'linear-gradient(145deg, #3a170e 0%, #181116 58%, #090b10 100%)',
    accent: '#ff5b2e',
    angleDeg: 120,
    radius: 500,
    yOffset: 24,
    yWave: 68,
    wavePhase: 0.4,
    bankDeg: 2.5,
    scale: 1.0,
    stagger: 2,
    driftSpeed: 0,
    hiAt: T.cardHi2,
  },
  {
    id: 'h3',
    tag: '#写作 · #MD',
    title: '好工具像纸一样轻',
    body: '支持 Markdown 纯文本，离线沉淀灵感',
    kind: 'hero',
    grad: 'linear-gradient(145deg, #0d3028 0%, #0f1b1d 58%, #090c10 100%)',
    accent: '#34d399',
    angleDeg: 240,
    radius: 500,
    yOffset: 24,
    yWave: 68,
    wavePhase: 0.4,
    bankDeg: -2,
    scale: 1.0,
    stagger: 4,
    driftSpeed: 0,
    hiAt: T.cardHi3,
  },
  // 9 spiral satellite cards forming a rich 3D funnel vortex (upper/mid/lower rings)
  { id: 's1', tag: '#架构', title: '本地原子落盘', body: '断电也不丢数据', kind: 'light', angleDeg: 40, radius: 610, yOffset: -95, yWave: 50, wavePhase: 1.1, bankDeg: 11, scale: 0.72, stagger: 3, driftSpeed: 0.35 },
  { id: 's2', tag: '#音效', title: '机械键盘声学', body: '中文组字同步键音', kind: 'dark', angleDeg: 82, radius: 440, yOffset: 135, yWave: 45, wavePhase: 2.2, bankDeg: -12, scale: 0.68, stagger: 5, driftSpeed: -0.25 },
  { id: 's3', tag: '#同步', title: 'Obsidian 归档', body: '按日锚点写入', kind: 'light', angleDeg: 162, radius: 620, yOffset: -80, yWave: 55, wavePhase: 0.7, bankDeg: 9, scale: 0.72, stagger: 6, driftSpeed: 0.3 },
  { id: 's4', tag: '#效率', title: '快捷键直觉', body: 'Shift+Tab 秒切灵感', kind: 'dark', angleDeg: 202, radius: 430, yOffset: 145, yWave: 40, wavePhase: 1.8, bankDeg: -10, scale: 0.68, stagger: 7, driftSpeed: -0.3 },
  { id: 's5', tag: '#标签', title: '随时分类检索', body: '关键词瞬时过滤', kind: 'light', angleDeg: 282, radius: 600, yOffset: -100, yWave: 52, wavePhase: 2.6, bankDeg: 10, scale: 0.70, stagger: 8, driftSpeed: 0.38 },
  { id: 's6', tag: '#极简', title: '不计入待办红点', body: '轻盈记录无压力', kind: 'dark', angleDeg: 322, radius: 450, yOffset: 130, yWave: 44, wavePhase: 0.2, bankDeg: -11, scale: 0.68, stagger: 9, driftSpeed: -0.22 },
  { id: 's7', tag: '#置顶', title: '常用备忘胶囊', body: '一键聚焦相关灵感', kind: 'light', angleDeg: 22, radius: 670, yOffset: 90, yWave: 60, wavePhase: 1.5, bankDeg: 14, scale: 0.60, stagger: 10, driftSpeed: 0.45 },
  { id: 's8', tag: '#离线', title: '纯本地隐私存储', body: '无需登录与云端', kind: 'light', angleDeg: 142, radius: 680, yOffset: 80, yWave: 58, wavePhase: 2.9, bankDeg: -13, scale: 0.60, stagger: 11, driftSpeed: -0.4 },
  { id: 's9', tag: '#动效', title: '流光圆球收放', body: '用完轻盈上浮消失', kind: 'dark', angleDeg: 262, radius: 650, yOffset: -155, yWave: 48, wavePhase: 0.9, bankDeg: 8, scale: 0.58, stagger: 12, driftSpeed: 0.42 },
];

/** 站 1：开场真实机械键盘 + 待办 Markdown 灵动岛 */
const Station1Todo: React.FC<{ f: number }> = ({ f }) => {
  if (f >= T.timeFlyLand + 8) return null;

  // Opening macro keyboard glides smoothly down-out after double-tap
  const pKbOut = f >= T.orbBloom + 4 ? settle(f, T.orbBloom + 4, 6.5) : 0;
  const kbY = mix(pKbOut, 118, 480);
  const kbScale = mix(pKbOut, 1.08, 0.78);
  const kbOp = 1 - clamp(pKbOut * 1.4);

  // Island blooms out at T.orbBloom (26)
  const showIsland = f >= T.orbBloom;
  const pOrb = settle(f, T.orbBloom, 4.0);
  const pWide = f >= T.orbBloom + 8 ? settle(f, T.orbBloom + 8, 5.0) : 0;
  const pCap = f >= T.captureStart ? settle(f, T.captureStart, 4.5) : 0;
  const pRetract = f >= T.timeFlyStart ? at(f, T.timeFlyStart, 11, ease.inOut) : 0;
  const receiptOpen = pCap * (1 - pRetract);

  let capsuleW = mix(pWide, 46, 376);
  capsuleW = mix(pCap, capsuleW, 446);
  const ringR = mix(clamp((80 - capsuleW) / 34), 25, 999);
  const innerR = Math.max(22, ringR - 1.5);
  const contentOp = clamp((pWide - 0.25) / 0.6);

  const pCalOpen = f >= T.calStart ? settle(f, T.calStart, 4.0) : 0;
  const pCalClose = f >= T.calClose ? at(f, T.calClose, 9, ease.inOut) : 0;
  const calOpen = pCalOpen * (1 - pCalClose);

  const t1 = typed('周五版本发布', f, T.mdLine1, 1.45);
  const t2 = typed('核对安装包与签名', f, T.mdLine2, 1.35);
  const t3 = typed('更新发布日志', f, T.mdLine3, 1.15);
  const caretOn = Math.floor(f / 6) % 2 === 0;
  const checked = f >= T.mdCheck;
  const dateSel = f >= T.calDate;
  const tagShown = f >= T.calTag && f < T.timeFlyStart;

  const isTyping = f >= T.mdLine1 && f < T.mdCheck + 6;
  let mood: EyeMood = 'idle';
  if (f < T.orbBloom + 14) mood = 'surprised';
  else if (isTyping) mood = 'typing';
  else if (f >= T.timeFlyStart) mood = 'happy';

  return (
    <div style={{ position: 'absolute', left: 0, top: 0, transformStyle: 'preserve-3d' }}>
      {/* Frame-0 Real Mechanical Keyboard Macro */}
      {kbOp > 0.01 && (
        <div
          style={{
            position: 'absolute',
            left: 0,
            top: kbY,
            transform: `translate(-50%, -50%) scale(${kbScale}) rotateX(22deg) rotateZ(-3deg)`,
            opacity: kbOp,
          }}
        >
          <KeyboardMacroCluster taps={[T.tap1, T.tap2]} />
        </div>
      )}

      {/* Obsidian Todo Island */}
      {showIsland && (
        <div
          style={{
            position: 'absolute',
            left: 0,
            top: mix(pOrb, 60, -145) - mix(calOpen, 0, 56),
            transform: `translate(-50%, 0) scale(${mix(pOrb, 0.3, 1.48) * mix(calOpen, 1, 0.92)})`,
            transformOrigin: 'center top',
          }}
        >
          <LiquidRing radius={ringR} shadow={SHADOW_HERO}>
            <div style={{ width: capsuleW, background: C.shell, borderRadius: innerR, color: C.ink, overflow: 'hidden' }}>
              {/* Top Bar */}
              <div style={{ height: 46, padding: capsuleW < 64 ? '0' : '0 12px 0 14px', display: 'flex', alignItems: 'center', justifyContent: capsuleW < 64 ? 'center' : 'space-between' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <LogoEyes mood={mood} size={23} idPrefix="s1" />
                  {contentOp > 0.02 && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 7, opacity: contentOp }}>
                      <SoundEq active={isTyping} />
                      <span style={{ fontFamily: FONT_UI, fontSize: 12.5, fontWeight: 600 }}>TwiceTodo</span>
                      <span style={{ fontFamily: FONT_UI, fontSize: 11.5, color: C.inkMuted }}>· 待办</span>
                    </div>
                  )}
                </div>
                {contentOp > 0.02 && (
                  <div style={{ display: 'flex', alignItems: 'center', padding: 2, borderRadius: 99, background: 'rgba(255,255,255,0.06)', fontFamily: FONT_UI, fontSize: 10.5, opacity: contentOp }}>
                    <span style={{ padding: '2px 9px', borderRadius: 99, background: C.orangeSoft, color: C.orangeHi, fontWeight: 600 }}>待办</span>
                    <span style={{ padding: '2px 9px', color: C.inkMuted }}>灵感</span>
                  </div>
                )}
              </div>

              {/* Markdown Receipt */}
              {receiptOpen > 0.005 && (
                <div style={{ maxHeight: receiptOpen * 460, overflow: 'hidden', padding: `0 10px ${mix(receiptOpen, 0, 10)}px` }}>
                  <div style={{ background: C.card, borderRadius: 16, border: `1px solid ${C.border}`, padding: '13px 16px 11px', display: 'flex', flexDirection: 'column', gap: 9 }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px dashed rgba(255,255,255,0.10)', paddingBottom: 7, fontFamily: FONT_MONO, fontSize: 10.5, color: C.inkMuted }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span>NO.004</span>
                        <span style={{ padding: '1px 6px', borderRadius: 4, background: C.orangeSoft, color: C.orangeHi, fontSize: 9.5, fontWeight: 700 }}>MD</span>
                      </div>
                      {tagShown ? (
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                            padding: '2px 9px',
                            borderRadius: 99,
                            background: C.orangeSoft,
                            border: '1px solid rgba(255,91,46,0.55)',
                            color: C.orangeHi,
                            fontSize: 10.5,
                            fontWeight: 600,
                            transform: `scale(${mix(at(f, T.calTag, 8, ease.back), 0.65, 1)})`,
                          }}
                        >
                          <ClockIcon size={10} color={C.orangeHi} />
                          工作日 18:00
                        </span>
                      ) : (
                        <span style={{ opacity: 0.55 }}>MARKDOWN TODO</span>
                      )}
                    </div>

                    {/* Snappy character-by-character Markdown typing synced with type.mp3 */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minHeight: 82 }}>
                      <div style={{ fontFamily: FONT_UI, fontSize: 18.5, fontWeight: 600, color: C.ink, minHeight: 24, display: 'flex', alignItems: 'center' }}>
                        {f >= T.mdLine1 && <span style={{ color: C.orange, fontFamily: FONT_MONO, fontSize: 15, marginRight: 6 }}>#</span>}
                        <span>{t1.text}</span>
                        {t1.active && (
                          <span style={{ display: 'inline-block', width: 2, height: 18, background: C.orange, marginLeft: 2, opacity: caretOn ? 1 : 0.25 }} />
                        )}
                      </div>
                      {f >= T.mdLine2 && (
                        <div style={{ fontFamily: FONT_UI, fontSize: 14, color: C.ink, minHeight: 20, display: 'flex', alignItems: 'center', gap: 9 }}>
                          <span style={{ width: 14, height: 14, borderRadius: 4, border: `1.5px solid ${C.orange}`, flexShrink: 0 }} />
                          <span>{t2.text}</span>
                          {t2.active && (
                            <span style={{ display: 'inline-block', width: 2, height: 14, background: C.orange, marginLeft: -6, opacity: caretOn ? 1 : 0.25 }} />
                          )}
                        </div>
                      )}
                      {f >= T.mdLine3 && (
                        <div style={{ fontFamily: FONT_UI, fontSize: 14, color: checked ? C.inkMuted : C.ink, minHeight: 20, display: 'flex', alignItems: 'center', gap: 9 }}>
                          <span style={{ width: 14, height: 14, borderRadius: 4, border: `1.5px solid ${checked ? C.orange : C.inkMuted}`, background: checked ? C.orange : 'transparent', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                            {checked && <CheckIcon size={9} />}
                          </span>
                          <span style={{ textDecoration: checked ? 'line-through' : 'none' }}>{t3.text}</span>
                          {t3.active && (
                            <span style={{ display: 'inline-block', width: 2, height: 14, background: C.orange, marginLeft: -6, opacity: caretOn ? 1 : 0.25 }} />
                          )}
                        </div>
                      )}
                    </div>

                    {/* Compact Calendar (.rcp-cal) */}
                    {calOpen > 0.005 && (
                      <div style={{ maxHeight: calOpen * 195, overflow: 'hidden' }}>
                        <div style={{ background: C.deep, borderRadius: 12, border: `1px solid ${C.border}`, padding: '9px 12px', display: 'flex', flexDirection: 'column', gap: 6 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontFamily: FONT_MONO, fontSize: 11, color: C.ink }}>
                            <span>2026年 12月</span>
                            <span style={{ padding: '1px 8px', borderRadius: 6, background: C.orangeSoft, color: C.orangeHi, fontWeight: 600 }}>18 : 00</span>
                          </div>
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 2.5, textAlign: 'center', fontFamily: FONT_MONO, fontSize: 10.5 }}>
                            {[14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27].map((day) => {
                              const sel = day === 18 && dateSel;
                              return (
                                <span key={day} style={{ height: 21, lineHeight: '21px', borderRadius: 6, background: sel ? C.orange : 'transparent', color: sel ? '#fff' : C.inkSub, fontWeight: sel ? 600 : 400, transform: sel ? `scale(${mix(at(f, T.calDate, 8, ease.back), 0.78, 1)})` : 'none' }}>
                                  {day}
                                </span>
                              );
                            })}
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: 4, borderTop: `1px solid ${C.borderSoft}` }}>
                            <span style={{ padding: '2px 9px', borderRadius: 99, fontFamily: FONT_UI, fontSize: 9.5, background: f >= T.calWeekdays ? C.orange : 'rgba(255,255,255,0.06)', color: f >= T.calWeekdays ? '#fff' : C.inkSub, fontWeight: f >= T.calWeekdays ? 600 : 400 }}>
                              工作日循环
                            </span>
                            <div style={{ display: 'flex', gap: 2.5 }}>
                              {['一', '二', '三', '四', '五', '六', '日'].map((w, idx) => {
                                const lit = idx < 5 && f >= T.calWeekdays + idx * 1.5;
                                return (
                                  <span key={w} style={{ width: 18, height: 18, lineHeight: '18px', textAlign: 'center', borderRadius: 99, fontFamily: FONT_UI, fontSize: 9, background: lit ? C.orangeSoft : 'rgba(255,255,255,0.04)', color: lit ? C.orangeHi : C.inkMuted, border: `1px solid ${lit ? 'rgba(255,91,46,0.55)' : 'transparent'}` }}>
                                    {w}
                                  </span>
                                );
                              })}
                            </div>
                          </div>
                        </div>
                      </div>
                    )}

                    <div style={{ display: 'flex', justifyContent: 'space-between', paddingTop: 5, borderTop: `1px solid ${C.borderSoft}`, fontFamily: FONT_UI, fontSize: 10.5, color: C.inkMuted }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                        <KbdChip label="Tab" active={f >= T.calStart && f <= T.calStart + 8} accent={C.orange} />
                        <span>提醒</span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                        <KbdChip label="Ctrl+Enter" active={f >= T.ctrlEnter} accent={C.orange} />
                        <span>投递</span>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </LiquidRing>
        </div>
      )}
    </div>
  );
};

/** 站 1→2→3 唯一连续实体：飞出的时间胶囊 → 到期顶置横条 → 灵感灵动岛（暴风收回后平滑交棒给 GitHub 里程碑） */
const FlyingPillToNotesIsland: React.FC<{ f: number }> = ({ f }) => {
  if (f < T.timeFlyStart || f >= T.msStart + 26) return null;

  // Phase 1: Fly from Station 1 header (148, -28) -> arc -> Station 2 (1120, -100)
  const flyU = at(f, T.timeFlyStart, T.timeFlyLand - T.timeFlyStart, ease.inOut);
  const morphDue = f >= T.timeFlyLand - 5 ? at(f, T.timeFlyLand - 5, 13, ease.back) : 0;
  const donePressed = f >= T.dueClick;

  // Phase 2: Glide down from Station 2 (1120, -100) -> Station 3 island anchor (1120, 385)
  const pToNotes = f >= T.dueClick + 6 ? settle(f, T.dueClick + 6, 5.2) : 0;
  const isNoteMode = f >= T.shiftTab;

  // Phase 3: Note receipt opens/closes
  const pNoteOpen = f >= T.noteOpen ? settle(f, T.noteOpen, 4.0) : 0;
  const pNoteClose = f >= T.cardsFan ? at(f, T.cardsFan, 9, ease.in) : 0;
  const noteOpen = pNoteOpen * (1 - pNoteClose);

  // Phase 4: Shrink capsule to orb (454..464) then dash horizontally into GitHub timeline start (1900, 490) at f=472!
  const pAnchorUp = f >= T.cardsFan ? settle(f, T.cardsFan, 5.0) : 0;
  const pShrink = f >= T.msStart ? settle(f, T.msStart, 3.6) : 0;
  const pDash = f >= T.msStart + 6 ? at(f, T.msStart + 6, T.ms1 - (T.msStart + 6), ease.inOut) : 0;

  // Bezier flight in world space
  const x0 = 148;
  const y0 = -28;
  const cx = 660;
  const cy = -360;
  const x1 = 1120;
  const y1 = -100;
  const inv = 1 - flyU;
  let wx = inv * inv * x0 + 2 * inv * flyU * cx + flyU * flyU * x1;
  let wy = inv * inv * y0 + 2 * inv * flyU * cy + flyU * flyU * y1;

  if (f >= T.dueClick + 6) {
    wx = f >= T.msStart + 6 ? mix(pDash, 1120, 1900) : 1120;
    wy = mix(pToNotes, -100, 385);
    wy = mix(pAnchorUp, wy, 245);
    wy = mix(pShrink, wy, 490);
  }

  const dashSpeed = f >= T.msStart + 6 && f <= T.ms1 ? Math.sin(pDash * Math.PI) : 0;
  const speed = f < T.timeFlyLand ? Math.sin(flyU * Math.PI) : 0;
  const rotZ = speed * -10;
  const stretchX = 1 + speed * 0.14 + dashSpeed * 0.55;

  // Dimensions morph smoothly
  let w = mix(morphDue, 154, 422);
  let h = mix(morphDue, 36, 54);
  if (f >= T.dueClick + 6) {
    w = mix(pToNotes, 422, 376);
    h = mix(pToNotes, 54, 46);
    if (f >= T.noteOpen) {
      w = mix(pNoteOpen, 376, 446);
    }
    if (f >= T.msStart) {
      w = mix(pShrink, 446, 46);
      h = 46;
    }
  }

  let sc = mix(flyU, 1.35, 1.56);
  sc = mix(pToNotes, sc, 1.46);
  sc = mix(pAnchorUp, sc, 1.0);
  sc = mix(pShrink, sc, 1.25);
  sc = mix(pDash, sc, 0.42);

  const ringR = mix(clamp((80 - w) / 34), 25, 999);
  const innerR = Math.max(22, ringR - 1.5);
  const pillOp = 1 - clamp(morphDue * 2.6);
  const dueOp = clamp((morphDue - 0.3) / 0.7) * (1 - clamp(pToNotes * 2.6));
  const islandBarOp = clamp((pToNotes - 0.35) / 0.65) * (1 - clamp(pShrink * 2.4));

  const nt1 = typed('一镜到底宣传片灵感', f, T.noteLine1, 1.18);
  const nt2 = typed('写完待办让时间飞出去，接住下一幕', f, T.noteLine2, 0.72);
  const noteCaretOn = Math.floor(f / 6) % 2 === 0;
  const noteTagsOp = f >= T.noteLine2 + 8 ? approach(f, T.noteLine2 + 8, 2.2) : 0;
  const isTyping = nt1.active || nt2.active;

  // Dark stage shadow fades smoothly as studio goes dark
  const pDark = f >= T.orbShrink - 4 ? at(f, T.orbShrink - 4, 24, ease.inOut) : 0;

  return (
    <>
      {/* Subtle ghost velocity trail during flight */}
      {speed > 0.15 &&
        [1, 2].map((ghost) => {
          const gu = clamp(flyU - ghost * 0.055);
          const ginv = 1 - gu;
          const gx = ginv * ginv * x0 + 2 * ginv * gu * cx + gu * gu * x1;
          const gy = ginv * ginv * y0 + 2 * ginv * gu * cy + gu * gu * y1;
          return (
            <div
              key={ghost}
              style={{
                position: 'absolute',
                left: gx,
                top: gy,
                width: w,
                height: h,
                borderRadius: 999,
                background: 'rgba(255,91,46,0.22)',
                transform: `translate(-50%, -50%) scale(${sc * (1 - ghost * 0.08)}) rotate(${rotZ}deg)`,
                opacity: speed * (0.45 - ghost * 0.16),
                filter: `blur(${ghost * 4}px)`,
                pointerEvents: 'none',
              }}
            />
          );
        })}

      {/* Subtle dash ghost trail from vortex orb -> timeline start (1900, 490) */}
      {dashSpeed > 0.12 &&
        [1, 2, 3].map((g) => (
          <div
            key={`dg-${g}`}
            style={{
              position: 'absolute',
              left: mix(clamp(pDash - g * 0.09), 1120, 1900),
              top: 490,
              width: 38,
              height: 22,
              borderRadius: 999,
              background: g === 1 ? 'rgba(255,91,46,0.45)' : 'rgba(56,189,248,0.28)',
              transform: `translate(-50%, -50%) scale(${1 - g * 0.18})`,
              opacity: dashSpeed * (0.65 - g * 0.18),
              filter: `blur(${g * 3}px)`,
              pointerEvents: 'none',
              zIndex: 28,
            }}
          />
        ))}

      <div
        style={{
          position: 'absolute',
          left: wx,
          top: wy,
          transform: `translate(-50%, ${f >= T.msStart ? mix(pShrink, 0, -50) : f >= T.dueClick + 6 ? mix(pToNotes, -50, 0) : -50}%) scale(${sc * stretchX}, ${sc}) rotate(${rotZ}deg)`,
          opacity: f >= T.ms1 ? 1 - clamp((f - T.ms1) / 3) : 1,
          transformOrigin: 'center center',
          zIndex: 30,
        }}
      >
        <LiquidRing
          radius={ringR}
          tone={isNoteMode ? 'note' : 'due'}
          shadow={pDark > 0.7 ? 'none' : SHADOW_HERO}
        >
          <div style={{ width: w, background: C.shell, borderRadius: innerR, color: C.ink, overflow: 'hidden' }}>
            {/* Top Bar / Morphing Capsule */}
            <div style={{ position: 'relative', height: h, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              {/* Flying Time Pill */}
              {pillOp > 0.02 && (
                <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, background: 'rgba(255,91,46,0.20)', color: C.orangeHi, fontFamily: FONT_MONO, fontSize: 13, fontWeight: 700, whiteSpace: 'nowrap', opacity: pillOp }}>
                  <ClockIcon size={13} color={C.orangeHi} />
                  工作日 18:00
                </div>
              )}

              {/* Due Reminder Bar */}
              {dueOp > 0.02 && (
                <div style={{ position: 'absolute', inset: 0, padding: '0 10px 0 14px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', opacity: dueOp, whiteSpace: 'nowrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
                    <LogoEyes mood={donePressed ? 'happy' : 'due'} size={27} idPrefix="due-v3" />
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                      <span style={{ fontFamily: FONT_UI, fontSize: 10.5, color: donePressed ? C.greenHi : C.orangeHi, fontWeight: 600 }}>
                        {donePressed ? '已完成提醒' : '到期提醒 · 18:00'}
                      </span>
                      <span style={{ fontFamily: FONT_UI, fontSize: 13.5, color: C.ink, fontWeight: 500 }}>周五版本发布</span>
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ padding: '6px 12px', borderRadius: 99, background: 'rgba(255,255,255,0.08)', color: C.inkSub, fontFamily: FONT_UI, fontSize: 11.5 }}>稍后</span>
                    <span style={{ padding: '6px 14px', borderRadius: 99, background: donePressed ? C.green : `linear-gradient(135deg, ${C.orangeHi}, ${C.orange})`, color: donePressed ? '#07080c' : '#fff', fontFamily: FONT_UI, fontSize: 11.5, fontWeight: 600 }}>
                      {donePressed ? '已处理' : '完成'}
                    </span>
                  </div>
                </div>
              )}

              {/* Notes Island Top Bar */}
              {f >= T.dueClick + 6 && (
                <div style={{ position: 'absolute', inset: 0, padding: w < 64 ? '0' : '0 12px 0 14px', display: 'flex', alignItems: 'center', justifyContent: w < 64 ? 'center' : 'space-between', opacity: w < 64 ? 1 : islandBarOp, whiteSpace: 'nowrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <LogoEyes mood={isTyping ? 'typing' : 'idle'} size={w < 64 ? 22 : 23} idPrefix="s3" />
                    {islandBarOp > 0.05 && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 7, opacity: islandBarOp }}>
                        <SoundEq active={isTyping} tone={isNoteMode ? 'note' : 'todo'} />
                        <span style={{ fontFamily: FONT_UI, fontSize: 12.5, fontWeight: 600 }}>TwiceTodo</span>
                        <span style={{ fontFamily: FONT_UI, fontSize: 11.5, color: isNoteMode ? C.cyanHi : C.inkMuted }}>
                          · {isNoteMode ? '灵感闪念' : '待办'}
                        </span>
                      </div>
                    )}
                  </div>
                  {islandBarOp > 0.05 && (
                    <div style={{ display: 'flex', alignItems: 'center', padding: 2, borderRadius: 99, background: 'rgba(255,255,255,0.06)', fontFamily: FONT_UI, fontSize: 10.5, opacity: islandBarOp }}>
                      <span style={{ padding: '2px 9px', borderRadius: 99, background: !isNoteMode ? C.orangeSoft : 'transparent', color: !isNoteMode ? C.orangeHi : C.inkMuted }}>待办</span>
                      <span style={{ padding: '2px 9px', borderRadius: 99, background: isNoteMode ? C.cyanSoft : 'transparent', color: isNoteMode ? C.cyanHi : C.inkMuted, fontWeight: isNoteMode ? 600 : 400, display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                        <SparkIcon size={10} color={isNoteMode ? C.cyanHi : C.inkMuted} />
                        灵感
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Note Receipt */}
            {noteOpen > 0.005 && (
              <div style={{ maxHeight: noteOpen * 260, overflow: 'hidden', padding: `0 10px ${mix(noteOpen, 0, 10)}px` }}>
                <div style={{ background: C.card, borderRadius: 16, border: '1px solid rgba(56,189,248,0.32)', padding: '13px 16px 11px', display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px dashed rgba(56,189,248,0.22)', paddingBottom: 6, fontFamily: FONT_MONO, fontSize: 10.5, color: C.cyanHi }}>
                    <span>NOTE · 灵感闪念</span>
                    <span style={{ color: C.inkMuted }}>不计入红点</span>
                  </div>
                  <div style={{ fontFamily: FONT_UI, fontSize: 17.5, fontWeight: 600, color: C.ink, minHeight: 24, display: 'flex', alignItems: 'center' }}>
                    <span>{nt1.text}</span>
                    {nt1.active && (
                      <span style={{ display: 'inline-block', width: 2, height: 17, background: C.cyan, marginLeft: 2, opacity: noteCaretOn ? 1 : 0.25 }} />
                    )}
                  </div>
                  <div style={{ fontFamily: FONT_UI, fontSize: 13.5, color: C.inkSub, minHeight: 20, display: 'flex', alignItems: 'center' }}>
                    <span>{nt2.text}</span>
                    {nt2.active && (
                      <span style={{ display: 'inline-block', width: 2, height: 14, background: C.cyan, marginLeft: 2, opacity: noteCaretOn ? 1 : 0.25 }} />
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: 6, opacity: noteTagsOp, transform: `translateY(${mix(noteTagsOp, 6, 0)}px)` }}>
                    {['#设计', '#视频', '#动效'].map((tag) => (
                      <span key={tag} style={{ padding: '2px 8px', borderRadius: 99, background: C.cyanSoft, color: C.cyanHi, fontFamily: FONT_UI, fontSize: 10.5 }}>{tag}</span>
                    ))}
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', paddingTop: 4, borderTop: `1px solid ${C.borderSoft}`, fontFamily: FONT_UI, fontSize: 10.5, color: C.inkMuted }}>
                    <KbdChip label="Shift+Tab" active={f <= T.noteOpen + 4} accent={C.cyan} />
                    <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                      <KbdChip label="Ctrl+Enter" active={f >= T.noteSave} accent={C.cyan} />
                      <span>存入灵感</span>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </LiquidRing>
      </div>
    </>
  );
};

/** 旋涡角度函数：正向甩转展示 3 张主卡（负方向），最后一张展示完后**反向**加速狂转成龙卷风（正方向，避开车轮效应失真） */
function getVortexAngle(frame: number): number {
  const fwd = follow(
    frame,
    [
      [T.cardsFan, -720],
      [T.cardsFan + 2, 0],
      [T.cardHi2 - 8, -480],
      [T.cardHi3 - 8, -960],
    ],
    2.5,
  );
  if (frame <= T.cardsGather - 6) return fwd;
  // True reverse tornado spin (positive direction, accelerating up to ~75°/frame at peak -> real blistering speed!)
  const u = clamp((frame - (T.cardsGather - 6)) / 34);
  return fwd + Math.pow(u, 1.85) * 1620;
}

/** 站 3：3D 暴风旋转卡片旋涡（高速甩入 → 3 张主卡依次旋正高亮扫光 → 旋涡倒吸回灵动岛） */
const Station3NoteCards: React.FC<{ f: number }> = ({ f }) => {
  if (f < T.cardsFan || f >= T.msStart + 10) return null;

  const curAngle = getVortexAngle(f);
  const velSigned = curAngle - getVortexAngle(f - 1);
  const velDeg = Math.abs(velSigned);
  const isReverseTornado = f >= T.cardsGather - 6 && velSigned > 18;
  const tornadoAmt = isReverseTornado ? clamp((f - (T.cardsGather - 6)) / 10) * (1 - clamp((f - (T.msStart - 4)) / 8)) : 0;
  const spinBlur = clamp((velDeg - 6) * 0.16, 0, 9.5);

  const hiProgress = (atF: number) => {
    if (f < atF - 4 || f > atF + 20) return 0;
    return Math.sin(((f - (atF - 4)) / 24) * Math.PI);
  };

  return (
    <div style={{ position: 'absolute', left: 1120, top: 530, zIndex: 20 }}>
      {/* Swirling reverse tornado funnel wind rings (visible during hyper-speed reverse suction!) */}
      {tornadoAmt > 0.04 &&
        [0, 1, 2, 3, 4].map((ri) => {
          const prog = clamp((f - (T.cardsGather - 6)) / 34);
          const layerY = mix(ri / 4, -220, 160) * (1 - prog * 0.55) - prog * 110;
          const coneW = mix(ri / 4, 210, 720) * (1 - prog * 0.72);
          const coneH = coneW * 0.24;
          const ringRot = (curAngle * (1.2 + ri * 0.25) + ri * 70) % 360;
          return (
            <div
              key={`tw-${ri}`}
              style={{
                position: 'absolute',
                left: 0,
                top: layerY,
                width: coneW,
                height: coneH,
                borderRadius: '50%',
                border: `${2.5 - ri * 0.25}px solid transparent`,
                borderTopColor: ri % 2 === 0 ? 'rgba(56,189,248,0.65)' : 'rgba(255,255,255,0.72)',
                borderRightColor: ri % 2 === 0 ? 'rgba(255,91,46,0.45)' : 'rgba(17,19,24,0.28)',
                transform: `translate(-50%, -50%) rotate(${Math.sin((ringRot * Math.PI) / 180) * 14}deg)`,
                opacity: tornadoAmt * (0.85 - ri * 0.1),
                filter: 'blur(1.5px)',
                pointerEvents: 'none',
                zIndex: 1500 + ri,
              }}
            />
          );
        })}

      {NOTE_CARDS.map((card, idx) => {
        const fanStart = T.cardsFan + card.stagger * 0.7;
        const gatherStart = T.cardsGather + (NOTE_CARDS.length - 1 - idx) * 0.9;
        const pFan = f >= fanStart ? at(f, fanStart, 18, ease.out) : 0;
        const pGather = f >= gatherStart ? at(f, gatherStart, 22, ease.in) : 0;
        const spread = pFan * (1 - pGather);
        if (spread <= 0.005) return null;

        const hi = card.hiAt ? hiProgress(card.hiAt) : 0;

        // Satellite cards keep gently swirling around the locked hero card
        const extraDrift = card.driftSpeed * (f - T.cardsFan);
        const thetaDeg = card.angleDeg + curAngle + extraDrift;
        const theta = (thetaDeg * Math.PI) / 180;

        const r = card.radius * spread * (card.kind === 'hero' ? 1 - hi * 0.14 : 1 + pGather * 0.1);
        // Push non-hero satellite cards slightly out when near front so they never block the spotlighted hero card
        const frontAvoid = card.kind !== 'hero' && Math.cos(theta) > 0.55 ? (Math.cos(theta) - 0.55) * 260 : 0;
        const x = Math.sin(theta) * (r + frontAvoid * 0.5);
        const z = Math.cos(theta) * r; // +r = closest to camera, -r = behind

        // Funnel vertical axis: cards launch/suck straight into island anchor (0, -285)
        const anchorY = pGather > 0 ? mix(pGather, 0, -285) : mix(pFan, -140, 0);
        const funnelY = card.yOffset * spread + Math.sin(theta + card.wavePhase) * card.yWave * spread + (card.yOffset >= 0 ? frontAvoid * 0.35 : -frontAvoid * 0.35);
        const y = anchorY + funnelY * (1 - hi * 0.65);

        // Velocity ghost ribbon copies during reverse tornado spin
        const ghosts = isReverseTornado && tornadoAmt > 0.15 ? [1, 2] : [];

        // True perspective depth ratio
        const depthNorm = z / Math.max(1, card.radius); // -1 (back) .. +1 (front)
        const perspScale = 1250 / (1250 - z * 0.78);
        const sc = mix(spread, 0.16, card.scale * perspScale) * (1 + hi * 0.16);

        // Cards lean/bank into the storm spin & flatten when spotlighted in front
        const rotY = -Math.sin(theta) * 58 * (1 - hi * 0.94);
        const rotZ = (card.bankDeg + velDeg * 0.85) * spread * (1 - hi * 0.92);
        const rotX = (-Math.cos(theta) * 8 + 4) * spread * (1 - hi * 0.9);

        const depthBlur = depthNorm < 0.25 ? (0.25 - depthNorm) * 4.8 : 0;
        const totalBlur = hi > 0.25 ? 0 : Math.max(0, depthBlur + spinBlur * (card.kind === 'hero' ? 0.55 : 0.9));
        const depthOp = mix(clamp((depthNorm + 1) / 2), 0.36, 1.0);
        const op = clamp(pFan * 3.0) * (1 - clamp(pGather * 1.4)) * (hi > 0.1 ? 1 : depthOp);
        const zIndex = hi > 0.2 ? 2000 : Math.round(z + 1000);

        const sheenPos = card.hiAt ? mix(clamp((f - (card.hiAt - 4)) / 20), -140, 240) : -200;

        if (card.kind === 'light' || card.kind === 'dark') {
          const isDark = card.kind === 'dark';
          return (
            <React.Fragment key={card.id}>
              {ghosts.map((g) => {
                const gt = theta - g * 0.42;
                const gx = Math.sin(gt) * r;
                const gy = y + g * 12;
                return (
                  <div
                    key={`${card.id}-g${g}`}
                    style={{
                      position: 'absolute',
                      left: gx,
                      top: gy,
                      width: 280,
                      height: 110,
                      borderRadius: 20,
                      background: isDark ? 'rgba(18,22,32,0.35)' : 'rgba(255,255,255,0.45)',
                      transform: `translate(-50%, -50%) scale(${sc * (1 - g * 0.12)}) rotateY(${rotY}deg) rotateZ(${rotZ + g * 18}deg)`,
                      filter: `blur(${totalBlur + g * 3.5}px)`,
                      opacity: op * (0.42 - g * 0.14),
                      zIndex: zIndex - g,
                      pointerEvents: 'none',
                    }}
                  />
                );
              })}
              <div
                style={{
                  position: 'absolute',
                  left: x,
                  top: y,
                  width: 280,
                  padding: '18px 20px',
                  borderRadius: 20,
                  background: isDark ? 'rgba(18, 22, 32, 0.88)' : 'rgba(255, 255, 255, 0.86)',
                  border: `1px solid ${isDark ? 'rgba(255,255,255,0.12)' : 'rgba(17,19,24,0.09)'}`,
                  boxShadow: SHADOW_CARD,
                  transform: `translate(-50%, -50%) scale(${sc}) rotateY(${rotY}deg) rotateX(${rotX}deg) rotateZ(${rotZ}deg)`,
                  filter: totalBlur > 0.25 ? `blur(${totalBlur.toFixed(1)}px)` : undefined,
                  opacity: op,
                  zIndex,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <span style={{ fontFamily: FONT_MONO, fontSize: 10.5, fontWeight: 600, color: isDark ? C.cyanHi : C.inkDarkSub }}>{card.tag}</span>
                <div style={{ fontFamily: FONT_UI, fontSize: 17, fontWeight: 600, color: isDark ? C.ink : C.inkDark }}>{card.title}</div>
                <div style={{ fontFamily: FONT_UI, fontSize: 12.5, color: isDark ? C.inkSub : C.inkDarkSub }}>{card.body}</div>
              </div>
            </React.Fragment>
          );
        }

        return (
          <div
            key={card.id}
            style={{
              position: 'absolute',
              left: x,
              top: y,
              width: 372,
              padding: '28px 28px',
              borderRadius: 26,
              background: card.grad,
              border: `${hi > 0.12 ? 2 : 1.5}px solid ${hi > 0.12 ? card.accent : 'rgba(255,255,255,0.16)'}`,
              boxShadow: hi > 0.12 ? SHADOW_CARD_ACTIVE : SHADOW_CARD,
              transform: `translate(-50%, -50%) scale(${sc}) rotateY(${rotY}deg) rotateX(${rotX}deg) rotateZ(${rotZ}deg)`,
              filter: totalBlur > 0.25 ? `blur(${totalBlur.toFixed(1)}px)` : undefined,
              opacity: op,
              zIndex,
              overflow: 'hidden',
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            {hi > 0.05 && (
              <div
                style={{
                  position: 'absolute',
                  top: -60,
                  left: `${sheenPos}%`,
                  width: 100,
                  height: 380,
                  background: 'linear-gradient(90deg, transparent, rgba(255,255,255,0.28), transparent)',
                  transform: 'rotate(24deg)',
                  pointerEvents: 'none',
                }}
              />
            )}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ padding: '4px 12px', borderRadius: 99, background: card.pinned ? C.orangeSoft : 'rgba(255,255,255,0.12)', color: card.accent, fontFamily: FONT_UI, fontSize: 12.5, fontWeight: 600 }}>
                {card.tag}
              </span>
              <span style={{ width: 9, height: 9, borderRadius: 99, background: card.accent, opacity: hi > 0.1 ? 1 : 0.45 }} />
            </div>
            <div style={{ fontFamily: FONT_DISPLAY, fontSize: 27, fontWeight: 800, letterSpacing: '-0.02em', color: '#ffffff', lineHeight: 1.22 }}>
              {card.title}
            </div>
            <div style={{ fontFamily: FONT_UI, fontSize: 15, color: 'rgba(248,250,252,0.82)', lineHeight: 1.5, whiteSpace: 'nowrap' }}>
              {card.body}
            </div>
          </div>
        );
      })}
    </div>
  );
};

interface MilestoneDef {
  at: number;
  date: string;
  version: string;
  title: string;
  sub: string;
  x: number;
  above: boolean;
  latest?: boolean;
}

/** 100% 源自仓库真实 git tag / git log（2026-12-09 至 2026-12-18） */
const MILESTONES: MilestoneDef[] = [
  { at: T.ms1, date: '12.09', version: 'Init', title: '首个原型提交', sub: '小票待办立项', x: 1900, above: true },
  { at: T.ms2, date: '12.11', version: 'v0.1.0-beta.1', title: '首个公开测试版', sub: '正式更名 TwiceTodo', x: 2145, above: false },
  { at: T.ms3, date: '12.13', version: 'v1.0.0', title: '黑曜石单灵动岛', sub: 'ALT² 与循环提醒', x: 2390, above: true },
  { at: T.ms4, date: '12.17', version: 'v1.1.0', title: '灵感闪念流上线', sub: 'Shift+Tab 秒切记录', x: 2635, above: false },
  { at: T.ms5, date: '12.18', version: 'v1.1.1', title: '跨端稳定打磨', sub: 'Windows / macOS', x: 2880, above: true, latest: true },
];

/** 站 4：暴风过后 · GitHub 真实迭代里程碑时间轴（闭眼转场 f=574 后交棒给结尾魔术圆球） */
const Station4GitHubMilestones: React.FC<{ f: number }> = ({ f }) => {
  if (f < T.ms1 - 2 || f >= 575) return null;

  // Keep the final v1.1.1 timeline visible until the eyelid snaps shut at f=572, then swap straight to the centered orb!
  const isPostBlink = f >= T.orbShrink + 4;
  const pRail = at(f, T.ms1 - 2, T.ms5 - T.ms1 + 14, ease.out);
  const pShrink = isPostBlink ? 1 : 0;
  const pDark = isPostBlink ? 1 : 0;

  const startX = 1900;
  const endX = 2880;
  const totalW = endX - startX;

  // Smooth continuous camera-locked spark & line (ignites right when orb hits 1900 at T.ms1!)
  const sparkP = at(f, T.ms1, T.ms5 - T.ms1, ease.linear);
  const activeX = mix(sparkP, startX, endX);
  const lineLeft = mix(pShrink, startX, endX);
  const railW = Math.max(0, totalW * pRail * (1 - pShrink));
  const lineW = Math.max(0, (activeX - startX) * (1 - pShrink));
  const railOp = clamp(pRail * 3.0) * (1 - clamp(pShrink * 1.8));
  const sparkX = lineLeft + lineW;

  // Precision ruler ticks along the timeline
  const tickCount = 24;

  return (
    <div style={{ position: 'absolute', left: 0, top: 490, zIndex: 25 }}>
      {/* Precision ruler ticks */}
      {railOp > 0.04 &&
        Array.from({ length: tickCount + 1 }).map((_, i) => {
          const tx = startX + (totalW * i) / tickCount;
          if (tx < lineLeft || tx > lineLeft + railW) return null;
          const isMajor = i % 6 === 0;
          const passed = tx <= sparkX;
          return (
            <div
              key={i}
              style={{
                position: 'absolute',
                left: tx,
                top: isMajor ? -9 : -5,
                width: 1.5,
                height: isMajor ? 18 : 10,
                background: passed ? 'rgba(255,91,46,0.45)' : 'rgba(17,19,24,0.12)',
                opacity: railOp,
              }}
            />
          );
        })}

      {/* Base matte track */}
      <div
        style={{
          position: 'absolute',
          left: lineLeft,
          top: -2,
          width: railW,
          height: 4,
          borderRadius: 99,
          background: 'rgba(17, 19, 24, 0.14)',
          opacity: railOp,
        }}
      />

      {/* Glowing active progress line */}
      <div
        style={{
          position: 'absolute',
          left: lineLeft,
          top: -3,
          width: lineW,
          height: 6,
          borderRadius: 99,
          background: `linear-gradient(90deg, ${C.cyanDeep}, ${C.orange})`,
          boxShadow: '0 0 18px rgba(255,91,46,0.40)',
          opacity: railOp,
        }}
      />

      {/* Traveling comet spark head */}
      {railOp > 0.05 && f < T.orbShrink && (
        <div
          style={{
            position: 'absolute',
            left: sparkX,
            top: 0,
            width: 14,
            height: 14,
            borderRadius: 999,
            background: '#ffffff',
            border: `3px solid ${C.orange}`,
            boxShadow: '0 0 16px rgba(255,91,46,0.85), -18px 0 22px rgba(255,91,46,0.45)',
            transform: 'translate(-50%, -50%)',
            zIndex: 35,
          }}
        />
      )}

      {/* 5 real milestone nodes & alternating crisp cards */}
      {MILESTONES.map((m, idx) => {
        const pNode = f >= m.at ? at(f, m.at, 13, ease.back) : 0;
        if (pNode <= 0.005) return null;

        const isFinal = Boolean(m.latest);
        const isCurrent = f >= m.at && (idx === MILESTONES.length - 1 || f < MILESTONES[idx + 1].at);
        const rippleP = f >= m.at && f <= m.at + 20 ? at(f, m.at, 20, ease.out) : 0;
        const cardOp = clamp(pNode * 2.8) * (1 - clamp(pShrink * 2.6));
        const dotSize = isFinal ? mix(pShrink, 24, 46 * 1.72) : 16;
        const dotScale = isFinal ? 1 : clamp(pNode, 0, 1.2) * (1 - pShrink);
        const stemH = 52 * clamp(pNode);

        return (
          <div key={m.version} style={{ position: 'absolute', left: m.x, top: 0 }}>
            {/* Expanding pulse ripple when spark strikes node */}
            {rippleP > 0 && rippleP < 1 && (
              <div
                style={{
                  position: 'absolute',
                  left: 0,
                  top: 0,
                  width: 24,
                  height: 24,
                  borderRadius: 999,
                  border: `2px solid ${isFinal ? C.orange : C.cyanDeep}`,
                  transform: `translate(-50%, -50%) scale(${mix(rippleP, 1, isFinal ? 3.8 : 2.8)})`,
                  opacity: (1 - rippleP) * 0.85,
                  pointerEvents: 'none',
                }}
              />
            )}

            {/* Connecting stem growing smoothly from node */}
            {cardOp > 0.02 && (
              <div
                style={{
                  position: 'absolute',
                  left: -1,
                  top: m.above ? -stemH - 10 : 10,
                  width: 2.5,
                  height: stemH,
                  borderRadius: 99,
                  background: isFinal || isCurrent ? C.orange : 'rgba(17,19,24,0.20)',
                  opacity: cardOp,
                }}
              />
            )}

            {/* Milestone card (3D hinge flip-up; final v1.1.1 card also performs a crisp 180° Y-axis celebratory flip!) */}
            {cardOp > 0.02 && (() => {
              const flipY = isFinal && f >= T.ms5 + 10 ? at(f, T.ms5 + 10, 14, ease.inOut) * 180 : 0;
              const showBack = isFinal && flipY >= 90;
              return (
                <div
                  style={{
                    position: 'absolute',
                    left: 0,
                    top: m.above ? -68 : 68,
                    transform: `translate(-50%, ${m.above ? '-100%' : '0%'})`,
                    perspective: 950,
                  }}
                >
                  <div
                    style={{
                      transform: `rotateX(${mix(pNode, m.above ? -86 : 86, 0)}deg) rotateY(${showBack ? flipY - 180 : flipY}deg) translateY(${mix(pNode, m.above ? 10 : -10, isCurrent && !isFinal ? (m.above ? -6 : 6) : 0)}px) scale(${mix(clamp(pNode), 0.88, isCurrent && !isFinal ? 1.06 : 1)})`,
                      transformOrigin: m.above ? 'center bottom' : 'center top',
                      width: isFinal ? 290 : 258,
                      padding: isFinal ? '18px 22px' : '15px 19px',
                      borderRadius: 20,
                      background: showBack
                        ? `linear-gradient(135deg, ${C.orangeHi} 0%, ${C.orange} 100%)`
                        : isFinal
                          ? C.shell
                          : 'rgba(255, 255, 255, 0.94)',
                      border: `${isFinal || isCurrent ? 2 : 1.5}px solid ${showBack ? '#ffffff' : isFinal ? C.orange : isCurrent ? C.cyanDeep : 'rgba(17, 19, 24, 0.09)'}`,
                      boxShadow: isFinal || isCurrent ? SHADOW_CARD_ACTIVE : SHADOW_CARD,
                      opacity: cardOp,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 5,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {showBack ? (
                      <>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                          <span style={{ fontFamily: FONT_MONO, fontSize: 12.5, fontWeight: 700, color: 'rgba(255,255,255,0.92)' }}>
                            LATEST RELEASE
                          </span>
                          <span style={{ padding: '2px 8px', borderRadius: 99, background: 'rgba(0,0,0,0.22)', color: '#ffffff', fontFamily: FONT_MONO, fontSize: 11, fontWeight: 700 }}>
                            v1.1.1
                          </span>
                        </div>
                        <div style={{ fontFamily: FONT_DISPLAY, fontSize: 22, fontWeight: 800, color: '#ffffff', marginTop: 2, letterSpacing: '-0.02em' }}>
                          持续进化中
                        </div>
                        <div style={{ fontFamily: FONT_UI, fontSize: 13.5, color: 'rgba(255,255,255,0.88)' }}>
                          TwiceTodo · 开源桌面待办
                        </div>
                      </>
                    ) : (
                      <>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                          <span style={{ fontFamily: FONT_MONO, fontSize: 13.5, fontWeight: 700, color: isFinal ? C.orangeHi : isCurrent ? C.cyanDeep : C.orange }}>
                            {m.date}
                          </span>
                          <span
                            style={{
                              padding: '2px 8px',
                              borderRadius: 99,
                              background: isFinal ? C.orangeSoft : isCurrent ? 'rgba(2,132,199,0.10)' : 'rgba(17,19,24,0.06)',
                              color: isFinal ? C.orangeHi : isCurrent ? C.cyanDeep : C.inkDarkSub,
                              fontFamily: FONT_MONO,
                              fontSize: 11,
                              fontWeight: 600,
                            }}
                          >
                            {m.version}
                          </span>
                        </div>
                        <div style={{ fontFamily: FONT_DISPLAY, fontSize: isFinal ? 21 : 18.5, fontWeight: 800, color: isFinal ? '#ffffff' : C.inkDark, marginTop: 2, letterSpacing: '-0.02em' }}>
                          {m.title}
                        </div>
                        <div style={{ fontFamily: FONT_UI, fontSize: 13.5, color: isFinal ? C.inkSub : C.inkDarkSub }}>
                          {m.sub}
                        </div>
                      </>
                    )}
                  </div>
                </div>
              );
            })()}

            {/* Node dot (final v1.1.1 node morphs directly into the 46x46 obsidian orb!) */}
            <div
              style={{
                position: 'absolute',
                left: 0,
                top: 0,
                transform: `translate(-50%, -50%) scale(${dotScale})`,
                zIndex: isFinal ? 40 : 10,
              }}
            >
              {isFinal && pShrink > 0.12 ? (
                <LiquidRing radius={999} shadow={pDark > 0.7 ? 'none' : SHADOW_HERO}>
                  <div
                    style={{
                      width: dotSize - 3,
                      height: dotSize - 3,
                      borderRadius: 999,
                      background: C.shell,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <div style={{ opacity: clamp((pShrink - 0.35) / 0.5) }}>
                      <LogoEyes mood="idle" size={dotSize * 0.48} idPrefix="ms-orb" />
                    </div>
                  </div>
                </LiquidRing>
              ) : (
                <div
                  style={{
                    width: dotSize,
                    height: dotSize,
                    borderRadius: 999,
                    background: isFinal ? C.orange : isCurrent ? C.cyanDeep : C.shell,
                    border: `3px solid ${isFinal ? '#ffffff' : '#ecebe7'}`,
                    boxShadow: isFinal
                      ? '0 0 0 6px rgba(255,91,46,0.22), 0 6px 16px rgba(255,91,46,0.35)'
                      : '0 4px 10px rgba(15,18,28,0.20)',
                  }}
                />
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
};

/** 结尾魔术转场：眨眼睁开 → 黑曜石圆球丝滑挤压拉伸跳两下 → 第 2 跳顶点星芒绽放变出 Alt 键帽 → 哒哒双击 → 展开 TwiceTodo */
const LockupStage: React.FC<{ f: number }> = ({ f }) => {
  if (f < 574) return null;

  const magicAt = 605; // 第 2 跳顶点变魔术瞬间（留出更长丝滑变形与落位时间）
  const isKeycap = f >= magicAt;
  const settled = f >= T.lockupRest;

  // Silky elongated squash-and-stretch 2-hop physics (Hop 1: 581..595, Hop 2: 595..605 apex)
  let orbY = 0;
  let orbSx = 1;
  let orbSy = 1;
  let orbMood: EyeMood = 'idle';
  let shadowScale = 1;

  if (!isKeycap) {
    if (f >= 581 && f < 584) {
      // Deep anticipation squash
      const u = (f - 581) / 3;
      const s = Math.sin(u * Math.PI * 0.5);
      orbY = s * 10;
      orbSx = 1 + s * 0.28;
      orbSy = 1 - s * 0.28;
      orbMood = 'happy';
    } else if (f >= 584 && f < 595) {
      // Hop 1 high silky parabolic arc with pronounced vertical stretch
      const u = (f - 584) / 11;
      const arc = 4 * u * (1 - u);
      const vel = 1 - 2 * u;
      orbY = -arc * 98;
      const stretch = Math.abs(vel) * 0.36;
      orbSx = 1 - stretch;
      orbSy = 1 + stretch;
      orbMood = 'happy';
      shadowScale = 1 - arc * 0.44;
    } else if (f >= 595 && f < 598) {
      // Deep cushioned landing squash into Hop 2 launch
      const u = (f - 595) / 3;
      const s = Math.sin(u * Math.PI);
      orbY = s * 12;
      orbSx = 1 + s * 0.32;
      orbSy = 1 - s * 0.32;
      orbMood = 'happy';
      shadowScale = 1 + s * 0.20;
    } else if (f >= 598 && f < magicAt) {
      // Hop 2 soaring excited arc with silky elongated teardrop stretch up to magic apex
      const u = (f - 598) / (magicAt - 598);
      const arc = Math.sin(u * Math.PI * 0.5);
      orbY = -arc * 152;
      const stretch = (1 - u) * 0.42 + u * 0.16;
      orbSx = 1 - stretch;
      orbSy = 1 + stretch;
      orbMood = 'surprised';
      shadowScale = 1 - arc * 0.62;
    }
  }

  // Magic burst particles (longer 26-frame luminous bloom at f=605..631)
  const magicU = f >= magicAt && f <= magicAt + 26 ? at(f, magicAt, 26, ease.out) : 0;

  // Longer, stretchier keycap morph & float down from soaring apex (0.7s silky settle)
  const pKeyPop = isKeycap ? at(f, magicAt, 20, ease.back) : 0;
  const pKeyDrop = isKeycap ? settle(f, magicAt, 5.6) : 0;
  const keyY = settled ? 0 : mix(pKeyDrop, -132, 0);
  const keySx = settled ? 1 : mix(pKeyPop, 0.48, 1);
  const keySy = settled ? 1 : mix(pKeyPop, 1.32, 1);
  const keyRot = settled ? 0 : mix(pKeyDrop, -10, 0);

  const pRev = f >= T.wordmarkReveal ? approach(f, T.wordmarkReveal, 3.2) : 0;
  const keyX = settled ? -236 : mix(pRev, 0, -236);
  const textX = settled ? 0 : mix(pRev, -68, 0);
  const textOp = settled ? 1 : clamp(pRev * 2.4);
  const orbSize = 78;

  const sparkAngles = [0, 45, 90, 135, 180, 225, 270, 315];

  return (
    <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 60 }}>
      {/* Soft studio floor contact shadow beneath the hopping orb */}
      {!isKeycap && (
        <div
          style={{
            position: 'absolute',
            top: '50%',
            marginTop: 46,
            width: 68,
            height: 12,
            borderRadius: '50%',
            background: 'radial-gradient(ellipse, rgba(0,0,0,0.85) 0%, transparent 72%)',
            transform: `scale(${shadowScale})`,
            opacity: 0.7 * shadowScale,
            pointerEvents: 'none',
          }}
        />
      )}

      {/* Magic pop starburst (ring + 8 sparkling dots) at Hop 2 apex */}
      {magicU > 0 && magicU < 1 && (
        <div
          style={{
            position: 'absolute',
            transform: 'translateY(-140px)',
            pointerEvents: 'none',
          }}
        >
          <div
            style={{
              position: 'absolute',
              left: 0,
              top: 0,
              width: 90,
              height: 90,
              borderRadius: '50%',
              border: '2.5px solid rgba(255,255,255,0.92)',
              boxShadow: '0 0 28px rgba(255,91,46,0.75)',
              transform: `translate(-50%, -50%) scale(${mix(magicU, 0.45, 2.35)})`,
              opacity: (1 - magicU) * 0.9,
            }}
          />
          {sparkAngles.map((deg, i) => {
            const rad = (deg * Math.PI) / 180;
            const dist = mix(magicU, 18, i % 2 === 0 ? 122 : 94);
            const sx = Math.cos(rad) * dist;
            const sy = Math.sin(rad) * dist;
            const sz = mix(magicU, i % 2 === 0 ? 11 : 7, 0);
            const col = i % 3 === 0 ? C.orangeHi : i % 3 === 1 ? C.cyanHi : '#ffffff';
            return (
              <div
                key={deg}
                style={{
                  position: 'absolute',
                  left: sx,
                  top: sy,
                  width: sz,
                  height: sz,
                  borderRadius: 99,
                  background: col,
                  boxShadow: `0 0 10px ${col}`,
                  transform: 'translate(-50%, -50%)',
                  opacity: 1 - magicU,
                }}
              />
            );
          })}
        </div>
      )}

      {/* Hopping Orb -> Magic-Pop Real Alt Keycap */}
      <div
        style={{
          position: 'absolute',
          transform: !isKeycap
            ? `translateY(${orbY}px) scale(${orbSx}, ${orbSy})`
            : settled
              ? `translateX(${keyX}px)`
              : `translate(${keyX}px, ${keyY}px) scale(${keySx}, ${keySy}) rotate(${keyRot}deg)`,
          transformOrigin: 'center bottom',
        }}
      >
        {!isKeycap ? (
          <LiquidRing radius={999}>
            <div style={{ width: orbSize - 3, height: orbSize - 3, borderRadius: 999, background: C.shell, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <LogoEyes mood={orbMood} size={orbSize * 0.50} idPrefix="lock-orb-v3" />
            </div>
          </LiquidRing>
        ) : (
          <RealAltKeycap
            width={132}
            height={116}
            taps={settled ? [] : [T.endTap1, T.endTap2]}
            darkStage={true}
            label="Alt"
            subLabel="×2"
          />
        )}
      </div>

      {f >= T.wordmarkReveal && (
        <div style={{ position: 'absolute', left: '50%', marginLeft: -146, overflow: 'hidden', padding: '8px 16px' }}>
          <div style={{ transform: `translateX(${textX}px)`, opacity: textOp, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ fontFamily: FONT_DISPLAY, fontSize: 84, fontWeight: 800, letterSpacing: '-0.04em', lineHeight: 1.0, color: '#ffffff', whiteSpace: 'nowrap' }}>
              TwiceTodo
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14, paddingLeft: 4 }}>
              <span style={{ fontFamily: FONT_DISPLAY, fontSize: 22, fontWeight: 500, letterSpacing: '0.16em', color: C.inkSub }}>双击待办</span>
              <span style={{ width: 4, height: 4, borderRadius: 99, background: C.orange }} />
              <span style={{ fontFamily: FONT_MONO, fontSize: 15, color: C.inkMuted }}>v1.1.1 · Windows / macOS</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

/** 统一使用自研苹果风打节拍 + 机械键盘 + 啵啵 + 嗖嗖混音母带（零杂乱外部 MP3 堆叠） */
const SOUND_CUES: Cue[] = [];

export const Film: React.FC = () => {
  useTwiceFonts();
  const f = useCurrentFrame();

  // Continuous C2-smooth global 3D camera across all 4 stations (including GitHub milestone track)
  const camX = follow(
    f,
    [
      [0, 0],
      [T.timeFlyStart, 540],
      [T.timeFlyLand - 6, 1120],
      [T.msStart, 1860],
      [T.ms1, 1960],
      [T.ms2, 2200],
      [T.ms3, 2445],
      [T.ms4, 2685],
      [T.ms5, 2860],
      [T.orbShrink, 2880],
    ],
    6.8,
  );
  const camY = follow(
    f,
    [
      [0, 60],
      [T.orbBloom, 25],
      [T.captureStart, 10],
      [T.timeFlyStart, -160],
      [T.timeFlyLand - 6, -100],
      [T.dueClick + 6, 515],
      [T.cardsFan, 505],
      [T.msStart, 490],
      [T.orbShrink, 490],
    ],
    7.0,
  );
  const camZoom = follow(
    f,
    [
      [0, 1.24],
      [T.orbBloom, 0.98],
      [T.captureStart, 1.08],
      [T.calStart, 1.0],
      [T.timeFlyStart, 0.86],
      [T.timeFlyLand - 4, 1.14],
      [T.dueClick + 6, 1.04],
      [T.cardsFan, 0.90],
      [T.cardHi1 - 4, 1.04],
      [T.cardHi2 - 10, 0.92],
      [T.cardHi2 - 2, 1.05],
      [T.cardHi3 - 10, 0.92],
      [T.cardHi3 - 2, 1.05],
      [T.cardsGather, 0.96],
      [T.ms1, 1.04],
      [T.ms5, 1.08],
      [T.orbShrink - 4, 1.0],
    ],
    6.5,
  );
  const camRotY = follow(
    f,
    [
      [0, 0],
      [T.captureStart, -5],
      [T.calStart, 4],
      [T.timeFlyStart, -12],
      [T.timeFlyLand - 2, 0],
      [T.dueClick + 6, 4],
      [T.cardsFan, -4],
      [T.cardHi2 - 8, 5],
      [T.cardHi3 - 8, -4],
      [T.cardsGather, 0],
      [T.msStart, -4],
      [T.ms5, 2],
      [T.orbShrink, 0],
    ],
    7.5,
  );
  const camRotX = follow(
    f,
    [
      [0, 0],
      [T.captureStart, 2],
      [T.timeFlyStart, -3],
      [T.timeFlyLand, 0],
      [T.cardsFan, 2],
      [T.orbShrink, 0],
    ],
    8.0,
  );

  // Continuous gentle handheld drift until lockup settles
  const idle = live(f, { drift: 6, push: 0.008, roll: 0.35, start: 0, seed: 13 });
  const idleAmt = f >= T.orbShrink ? 1 - clamp((f - T.orbShrink) / 22) : 1;

  // Hide bright watermark cleanly once eyelids snap shut at f=572
  const pDark = f >= T.orbShrink + 4 ? 1 : 0;

  // Full-screen soft-feathered oval eye-blink + camera-shutter flash transition (f=562..588)
  const blinkStart = 562;
  const blinkShut = 572;
  const blinkHoldEnd = 574;
  const blinkEnd = 588;
  let blinkClose = 0;
  if (f >= blinkStart && f < blinkShut) {
    blinkClose = at(f, blinkStart, blinkShut - blinkStart, ease.in);
  } else if (f >= blinkShut && f <= blinkHoldEnd) {
    blinkClose = 1;
  } else if (f > blinkHoldEnd && f <= blinkEnd) {
    blinkClose = 1 - at(f, blinkHoldEnd, blinkEnd - blinkHoldEnd, ease.out);
  }
  const eyeRx = mix(blinkClose, 98, 62);
  const eyeRy = mix(blinkClose, 98, 0);
  const flashOp =
    f === 570 ? 0.55 : f === 571 ? 0.96 : f === 572 ? 0.35 : 0;
  const showFinder = f >= 565 && f <= 571;

  // Vortex optics envelope (Moiré + dark lens vignette; real optical barrel fisheye applied in FFmpeg post-pass!)
  const inVortex = f >= T.cardsFan && f <= T.msStart + 2;
  const opticsAmt = inVortex
    ? clamp((f - T.cardsFan) / 7) * (1 - clamp((f - (T.msStart - 6)) / 8))
    : 0;

  // Escalating screen shake + vintage CRT TV static during reverse tornado acceleration (f=420..455)
  const inTornado = f >= T.cardsGather - 6 && f <= T.msStart + 2;
  const tU = inTornado ? clamp((f - (T.cardsGather - 6)) / 32) : 0;
  const tFadeOut = inTornado ? 1 - clamp((f - (T.msStart - 3)) / 5) : 0;
  const tornadoEnergy = inTornado ? Math.pow(tU, 1.85) * tFadeOut : 0;
  const shakeAmp = tornadoEnergy * 28;
  const shakeX = shakeAmp > 0.1 ? Math.sin(f * 37.3) * shakeAmp : 0;
  const shakeY = shakeAmp > 0.1 ? Math.cos(f * 53.7) * shakeAmp * 0.78 : 0;
  const shakeRot = shakeAmp > 0.1 ? Math.sin(f * 29.1) * (shakeAmp * 0.085) : 0;

  return (
    <AbsoluteFill style={{ background: C.studioLight, overflow: 'hidden', perspective: 1500 }}>
      <BrightStudioGround f={f} />

      <Music
        src="audio/v8-dynamic-master.wav"
        startFrom={0}
        volume={db(-1.5)}
        fadeIn={1}
        fadeOut={6}
        enterAt={0}
        endAt={T.end}
      />
      <Cues cues={SOUND_CUES} />

      {/* Single non-overlapping parallax editorial watermark word per beat */}
      {pDark < 0.98 && (() => {
        const px = 960 - (camX - 560) * 0.08;
        const w1 = (1 - clamp((f - (T.captureStart - 8)) / 14)) * (1 - pDark);
        const w2 = clamp((f - (T.captureStart - 6)) / 14) * (1 - clamp((f - (T.timeFlyStart - 6)) / 12)) * (1 - pDark);
        const w3 = clamp((f - (T.timeFlyStart - 4)) / 14) * (1 - clamp((f - (T.shiftTab - 6)) / 12)) * (1 - pDark);
        const w4 = clamp((f - (T.shiftTab - 4)) / 14) * (1 - clamp((f - (T.msStart - 6)) / 12)) * (1 - pDark);
        const w5 = clamp((f - (T.msStart - 4)) / 14) * (1 - clamp((f - (T.orbShrink - 10)) / 12)) * (1 - pDark);
        return (
          <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden' }}>
            {w1 > 0.01 && <GhostBackdropWord text="ALT×2" x={px} y={540} fontSize={400} opacity={0.042 * w1} />}
            {w2 > 0.01 && <GhostBackdropWord text="MARKDOWN" x={px} y={540} fontSize={290} opacity={0.036 * w2} />}
            {w3 > 0.01 && <GhostBackdropWord text="18:00" x={px} y={540} fontSize={420} opacity={0.042 * w3} />}
            {w4 > 0.01 && <GhostBackdropWord text="NOTES" x={px} y={540} fontSize={410} opacity={0.040 * w4} />}
            {w5 > 0.01 && <GhostBackdropWord text="GITHUB" x={px} y={540} fontSize={360} opacity={0.036 * w5} />}
          </div>
        );
      })()}

      {/* Global continuous 3D studio world */}
      {f < T.lockup && (
        <div
          style={{
            position: 'absolute',
            left: 960,
            top: 540,
            transform: `translate(${shakeX}px, ${shakeY}px) scale(${camZoom * mix(idleAmt, 1, idle.scale) * (1 + tornadoEnergy * 0.06)}) rotateY(${camRotY}deg) rotateX(${camRotX}deg) rotateZ(${idle.rotate * idleAmt + shakeRot}deg) translate3d(${-(camX + idle.x * idleAmt)}px, ${-(camY + idle.y * idleAmt)}px, 0)`,
            transformStyle: 'preserve-3d',
          }}
        >
          <Station1Todo f={f} />
          <Station3NoteCards f={f} />
          <Station4GitHubMilestones f={f} />
          <FlyingPillToNotesIsland f={f} />
        </div>
      )}

      {/* Fisheye companion: subtle Moiré scanlines + strong dark lens vignette (paired with real FFmpeg lenscorrection) */}
      {opticsAmt > 0.01 && (
        <>
          <div
            style={{
              position: 'absolute',
              inset: 0,
              backgroundImage:
                'repeating-linear-gradient(0deg, rgba(0,0,0,0.085) 0px, rgba(0,0,0,0.085) 1px, transparent 1px, transparent 4px), repeating-linear-gradient(4deg, rgba(56,189,248,0.035) 0px, rgba(255,91,46,0.03) 2px, transparent 2px, transparent 7px)',
              opacity: opticsAmt * 0.78,
              pointerEvents: 'none',
              zIndex: 51,
            }}
          />
          <div
            style={{
              position: 'absolute',
              inset: 0,
              background:
                'radial-gradient(ellipse 68% 68% at 50% 50%, transparent 38%, rgba(4,5,8,0.62) 78%, rgba(0,0,0,0.94) 100%)',
              opacity: opticsAmt,
              pointerEvents: 'none',
              zIndex: 52,
            }}
          />
        </>
      )}

      {/* Vintage CRT TV static snow ramping up with reverse tornado acceleration */}
      <TvStaticOverlay f={f} intensity={tornadoEnergy} />

      {/* Crisp dual-tone headlines on bright studio */}
      <Headline parts={[{ text: '双击' }, { text: 'Alt', accent: C.orange }]} start={-2} end={T.captureStart - 2} top={96} fontSize={64} />
      <Headline parts={[{ text: '支持' }, { text: 'Markdown', accent: C.orange }]} start={T.captureStart} end={T.calStart - 2} top={96} fontSize={60} />
      <Headline parts={[{ text: '待办支持' }, { text: '时间提醒', accent: C.orange }]} start={T.calStart} end={T.timeFlyStart - 2} top={96} fontSize={58} />
      <Headline parts={[{ text: '到点' }, { text: '顶置提醒', accent: C.orange }]} start={T.timeFlyLand - 2} end={T.shiftTab - 2} top={96} fontSize={60} />
      <Headline parts={[{ text: '随时记下' }, { text: '灵感闪念', accent: C.cyanDeep }]} start={T.shiftTab} end={T.cardsFan - 2} top={96} fontSize={58} />
      <Headline parts={[{ text: '沉淀为多张' }, { text: '灵感卡片', accent: C.cyanDeep }]} start={T.cardsFan} end={T.cardsGather - 2} top={92} fontSize={54} />
      <Headline parts={[{ text: 'GitHub' }, { text: '持续迭代', accent: C.orange }]} start={T.msStart} end={T.orbShrink - 2} top={92} fontSize={54} />

      {/* Centered screen-space GitHub repo pill (never collides with milestone cards) */}
      {f >= T.msStart && f < T.orbShrink && (
        <div
          style={{
            position: 'absolute',
            left: '50%',
            top: 174,
            transform: 'translate(-50%, 0)',
            display: 'flex',
            alignItems: 'center',
            gap: 9,
            padding: '7px 16px',
            borderRadius: 99,
            background: 'rgba(255,255,255,0.82)',
            border: '1px solid rgba(17,19,24,0.10)',
            boxShadow: '0 8px 22px rgba(15,18,28,0.08)',
            opacity: clamp((f - T.msStart) / 10) * (1 - clamp((f - (T.orbShrink - 10)) / 10)),
            zIndex: 55,
            pointerEvents: 'none',
          }}
        >
          <Img src={staticFile('logos/github.svg')} style={{ width: 16, height: 16, display: 'block' }} />
          <span style={{ fontFamily: FONT_MONO, fontSize: 13, fontWeight: 600, color: C.inkDark }}>
            yuxiang1987 / TwiceTodo
          </span>
          <span style={{ fontFamily: FONT_MONO, fontSize: 12, color: C.inkDarkSub }}>· 2026.12.09 — 12.18</span>
        </div>
      )}

      {/* Finale: pixel-centered screen-space flip & double-tap lockup */}
      <LockupStage f={f} />

      {/* Full-screen soft-feathered almond eye-blink + camera-shutter flash (f=562..588) */}
      {(blinkClose > 0.005 || flashOp > 0 || showFinder) && (
        <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 90, overflow: 'hidden' }}>
          {/* Brief crisp 4-corner camera viewfinder focus brackets right before shutter fires */}
          {showFinder && (
            <div style={{ position: 'absolute', inset: 64, opacity: clamp((f - 564) / 3) * 0.72 }}>
              {[
                { top: 0, left: 0, bt: 3, bl: 3 },
                { top: 0, right: 0, bt: 3, br: 3 },
                { bottom: 0, left: 0, bb: 3, bl: 3 },
                { bottom: 0, right: 0, bb: 3, br: 3 },
              ].map((c, i) => (
                <div
                  key={i}
                  style={{
                    position: 'absolute',
                    width: 44,
                    height: 44,
                    top: c.top,
                    bottom: c.bottom,
                    left: c.left,
                    right: c.right,
                    borderTop: c.bt ? '3px solid rgba(17,19,24,0.85)' : undefined,
                    borderBottom: c.bb ? '3px solid rgba(17,19,24,0.85)' : undefined,
                    borderLeft: c.bl ? '3px solid rgba(17,19,24,0.85)' : undefined,
                    borderRight: c.br ? '3px solid rgba(17,19,24,0.85)' : undefined,
                  }}
                />
              ))}
            </div>
          )}

          {/* Soft-feathered elliptical blink vignette mask (CapCut "闭眼" style!) */}
          {blinkClose > 0.005 && (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                background:
                  blinkClose >= 0.99
                    ? '#000000'
                    : `radial-gradient(ellipse ${eyeRx.toFixed(1)}% ${eyeRy.toFixed(1)}% at 50% 50%, transparent 48%, rgba(0,0,0,0.82) 78%, #000000 100%)`,
              }}
            />
          )}

          {/* Crisp bright white camera shutter flash */}
          {flashOp > 0 && (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                background: '#ffffff',
                opacity: flashOp,
              }}
            />
          )}
        </div>
      )}
    </AbsoluteFill>
  );
};

export const duration = T.end;

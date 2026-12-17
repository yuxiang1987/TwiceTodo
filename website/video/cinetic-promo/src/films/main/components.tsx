import React from 'react';
import { Img, staticFile, useCurrentFrame } from 'remotion';
import { approach, at, clamp, ease, mix } from '../../kit';
import { C, FONT_MONO, FONT_UI } from './tokens';

export type EyeMood = 'idle' | 'typing' | 'happy' | 'due' | 'thinking' | 'surprised';

/** Logo C「双柱瞳」表情 SVG（逐字源自 src/renderer/common/logo-eyes.ts） */
export const LogoEyes: React.FC<{ mood: EyeMood; size?: number; idPrefix?: string }> = ({
  mood,
  size = 24,
  idPrefix = 'tt-eye',
}) => {
  const f = useCurrentFrame();
  // Deterministic soft blink every 120 frames when idle
  const blinkCycle = f % 120;
  const blinkY =
    mood === 'idle' && blinkCycle >= 54 && blinkCycle <= 60
      ? blinkCycle <= 57
        ? mix((blinkCycle - 54) / 3, 1, 0.14)
        : mix((blinkCycle - 57) / 3, 0.14, 1)
      : 1;

  const gradId = `${idPrefix}-g`;
  return (
    <svg width={size} height={size} viewBox="0 0 120 120" fill="none" style={{ display: 'block', flexShrink: 0 }}>
      <defs>
        <linearGradient id={gradId} x1="77" y1="28" x2="77" y2="92" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ff8052" />
          <stop offset="100%" stopColor="#ff5b2e" />
        </linearGradient>
      </defs>
      {mood === 'idle' && (
        <g transform={`translate(0 ${60 * (1 - blinkY)}) scale(1 ${blinkY})`}>
          <rect x="35" y="34" width="16" height="52" rx="8" fill="#ffffff" />
          <rect x="69" y="34" width="16" height="52" rx="8" fill={`url(#${gradId})`} />
        </g>
      )}
      {mood === 'typing' && (
        <>
          <rect x="38" y="40" width="15" height="44" rx="7.5" fill="#ffffff" transform="rotate(-5 45.5 62)" />
          <rect x="71" y="42" width="15" height="40" rx="7.5" fill={`url(#${gradId})`} transform="rotate(-5 78.5 62)" />
        </>
      )}
      {mood === 'happy' && (
        <>
          <path d="M 31 66 Q 43 44 55 66" stroke="#ffffff" strokeWidth="12" strokeLinecap="round" fill="none" />
          <path d="M 65 66 Q 77 44 89 66" stroke={`url(#${gradId})`} strokeWidth="12" strokeLinecap="round" fill="none" />
        </>
      )}
      {mood === 'due' && (
        <>
          <rect x="34" y="28" width="17" height="44" rx="8.5" fill="#ffffff" />
          <circle cx="42.5" cy="84" r="7.5" fill="#ffffff" />
          <rect x="69" y="28" width="17" height="44" rx="8.5" fill={`url(#${gradId})`} />
          <circle cx="77.5" cy="84" r="7.5" fill={`url(#${gradId})`} />
        </>
      )}
      {mood === 'thinking' && (
        <>
          <rect x="35" y="32" width="16" height="54" rx="8" fill="#ffffff" />
          <rect x="69" y="46" width="16" height="32" rx="8" fill={`url(#${gradId})`} />
        </>
      )}
      {mood === 'surprised' && (
        <>
          <rect x="32" y="32" width="22" height="56" rx="11" fill="#ffffff" />
          <rect x="66" y="32" width="22" height="56" rx="11" fill={`url(#${gradId})`} />
        </>
      )}
    </svg>
  );
};

/** 3 根冰川青→信号橙声波律动（帧驱动，零 CSS animation） */
export const SoundEq: React.FC<{ active: boolean }> = ({ active }) => {
  const f = useCurrentFrame();
  const h1 = active ? 5 + Math.abs(Math.sin(f * 0.65)) * 8 : 4;
  const h2 = active ? 4 + Math.abs(Math.cos(f * 0.88 + 1.1)) * 9 : 4;
  const h3 = active ? 5 + Math.abs(Math.sin(f * 0.74 + 2.3)) * 8 : 4;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 2.5, height: 14, opacity: active ? 0.96 : 0.42, flexShrink: 0 }}>
      {[h1, h2, h3].map((h, i) => (
        <span
          key={i}
          style={{
            display: 'block',
            width: 2.5,
            height: h,
            borderRadius: 99,
            background: 'linear-gradient(180deg, #38bdf8, #ff5b2e)',
          }}
        />
      ))}
    </div>
  );
};

/** 1.5px 旋转液态流光黑曜石边框（严格零外层 box-shadow，遵循 docs/DESIGN_SYSTEM.md） */
export const LiquidRing: React.FC<{
  radius: number;
  children: React.ReactNode;
  speedDegPerFrame?: number;
  style?: React.CSSProperties;
}> = ({ radius, children, speedDegPerFrame = 2.2, style }) => {
  const f = useCurrentFrame();
  const angle = (f * speedDegPerFrame) % 360;
  return (
    <div
      style={{
        position: 'relative',
        padding: 1.5,
        borderRadius: radius,
        background: `conic-gradient(from ${angle}deg, rgba(56,189,248,0.95), rgba(129,140,248,0.85), rgba(255,91,46,0.95), rgba(56,189,248,0.95))`,
        boxShadow: 'none',
        ...style,
      }}
    >
      {children}
    </div>
  );
};

/** 奶油白立体 ALT² 键帽 + 按压反馈与扩散脉冲环 */
export const AltKeycap: React.FC<{
  size?: number;
  taps?: number[];
  style?: React.CSSProperties;
}> = ({ size = 108, taps = [], style }) => {
  const f = useCurrentFrame();
  let press = 0;
  for (const t of taps) {
    if (f >= t && f <= t + 9) {
      const p = f - t;
      press = Math.max(press, p <= 2 ? p / 2 : 1 - (p - 2) / 7);
    }
  }
  const ty = press * (size * 0.075);
  const sc = 1 - press * 0.04;

  return (
    <div style={{ position: 'relative', width: size, height: size, ...style }}>
      {taps.map((t, i) => {
        if (f < t || f > t + 24) return null;
        const p = at(f, t, 24, ease.out);
        const ringScale = mix(p, 0.92, 1.95);
        const ringOpacity = (1 - p) * 0.72;
        return (
          <div
            key={i}
            style={{
              position: 'absolute',
              inset: -4,
              borderRadius: size * 0.28,
              border: `2px solid ${i === 1 ? C.orange : C.cyan}`,
              transform: `scale(${ringScale})`,
              opacity: ringOpacity,
              pointerEvents: 'none',
            }}
          />
        );
      })}
      <div
        style={{
          width: size,
          height: size,
          transform: `translateY(${ty}px) scale(${sc})`,
          transformOrigin: 'center center',
        }}
      >
        <Img
          src={staticFile('brand/brand-icon.svg')}
          style={{ width: '100%', height: '100%', display: 'block' }}
        />
      </div>
    </div>
  );
};

/** 单行居中标题（遮罩上浮入场 + 遮罩干脆退场，绝不向上淡出） */
export const Headline: React.FC<{
  text: string;
  start: number;
  end: number;
  top?: number;
  fontSize?: number;
  color?: string;
}> = ({ text, start, end, top = 86, fontSize = 54, color = C.ink }) => {
  const f = useCurrentFrame();
  if (f < start || f >= end) return null;

  const pIn = approach(f, start, 4.5);
  const exitStart = end - 7;
  const pOut = f >= exitStart ? at(f, exitStart, 7, ease.in) : 0;
  const y = mix(pIn, 48, 0) - pOut * 64;
  const opacity = pOut > 0.88 ? 0 : 1;

  return (
    <div
      style={{
        position: 'absolute',
        top,
        left: 0,
        right: 0,
        display: 'flex',
        justifyContent: 'center',
        pointerEvents: 'none',
        zIndex: 40,
      }}
    >
      <div style={{ overflow: 'hidden', padding: '6px 24px' }}>
        <div
          style={{
            fontFamily: FONT_UI,
            fontSize,
            fontWeight: 500,
            letterSpacing: '0.01em',
            lineHeight: 1.2,
            color,
            transform: `translateY(${y}px)`,
            opacity,
            whiteSpace: 'nowrap',
          }}
        >
          {text}
        </div>
      </div>
    </div>
  );
};

/** 简洁快捷键胶囊（用于 Tab / Ctrl+Enter 触发提示） */
export const KbdChip: React.FC<{
  label: string;
  active: boolean;
  accent?: string;
}> = ({ label, active, accent = C.cyan }) => (
  <span
    style={{
      display: 'inline-flex',
      alignItems: 'center',
      padding: '2px 7px',
      borderRadius: 6,
      fontFamily: FONT_MONO,
      fontSize: 10.5,
      fontWeight: 500,
      color: active ? '#07080c' : C.inkSub,
      background: active ? accent : 'rgba(255,255,255,0.06)',
      border: `1px solid ${active ? accent : 'rgba(255,255,255,0.10)'}`,
      transform: active ? 'scale(0.95) translateY(1px)' : 'scale(1)',
    }}
  >
    {label}
  </span>
);

/** 极简暗夜编辑器桌面背景（证明平时 100% 隐身零遮挡） */
export const EditorBackdrop: React.FC<{ opacity: number; scale: number; y: number }> = ({ opacity, scale, y }) => {
  const f = useCurrentFrame();
  if (opacity <= 0.005) return null;
  const caretOn = Math.floor(f / 14) % 2 === 0;

  const lines: { num: string; text: string; tone?: string; indent?: number }[] = [
    { num: '01', text: '# TwiceTodo v1.0.0 Release Notes', tone: C.ink },
    { num: '02', text: '', tone: C.inkMuted },
    { num: '03', text: '## Highlights', tone: C.cyanHi },
    { num: '04', text: '- VisionOS 黑曜石液态流光单灵动岛，平时 100% 隐身零遮挡', tone: C.inkSub },
    { num: '05', text: '- 原生 Win32 低级键盘钩子，双击 Alt 瞬呼出票', tone: C.inkSub },
    { num: '06', text: '- 支持每周循环提醒与自定义暗夜圆角日历', tone: C.inkSub },
    { num: '07', text: '- 内置霞鹜文楷离线字体与 4 套 WebAudio 机械音效', tone: C.inkSub },
    { num: '08', text: '- 绑定 Obsidian Vault 后按锚点实时同步 Markdown', tone: C.inkSub },
    { num: '09', text: '', tone: C.inkMuted },
    { num: '10', text: '## Verification', tone: C.cyanHi },
    { num: '11', text: 'npm run typecheck && npm test   # 313 passed', tone: C.greenHi },
    { num: '12', text: 'npm run build && electron-builder --win nsis --x64', tone: C.inkMuted },
    { num: '13', text: '', tone: C.inkMuted },
    { num: '14', text: '下一项：准备周五正式发版', tone: C.ink },
  ];

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        opacity,
        transform: `translateY(${y}px) scale(${scale})`,
        transformOrigin: 'center 28%',
        pointerEvents: 'none',
      }}
    >
      <div
        style={{
          width: 1180,
          height: 610,
          borderRadius: 18,
          background: C.editorBg,
          border: `1px solid ${C.border}`,
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          marginTop: 72,
        }}
      >
        {/* Minimal window bar */}
        <div
          style={{
            height: 44,
            background: C.editorBar,
            borderBottom: `1px solid ${C.borderSoft}`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '0 18px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ width: 10, height: 10, borderRadius: 99, background: 'rgba(255,255,255,0.14)' }} />
            <span style={{ width: 10, height: 10, borderRadius: 99, background: 'rgba(255,255,255,0.14)' }} />
            <span style={{ width: 10, height: 10, borderRadius: 99, background: 'rgba(255,255,255,0.14)' }} />
            <span style={{ fontFamily: FONT_MONO, fontSize: 13, color: C.inkSub, marginLeft: 12 }}>
              release-notes.md
            </span>
          </div>
          <span style={{ fontFamily: FONT_MONO, fontSize: 12, color: C.inkMuted }}>UTF-8 · Markdown</span>
        </div>

        {/* Code lines */}
        <div style={{ padding: '32px 44px', display: 'flex', flexDirection: 'column', gap: 14 }}>
          {lines.map((ln, idx) => (
            <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: 28, fontFamily: FONT_MONO, fontSize: 20, lineHeight: 1.35 }}>
              <span style={{ width: 28, color: 'rgba(100,116,139,0.55)', textAlign: 'right', fontSize: 15 }}>{ln.num}</span>
              <span style={{ color: ln.tone ?? C.inkSub, display: 'inline-flex', alignItems: 'center' }}>
                {ln.text}
                {idx === lines.length - 1 && (
                  <span
                    style={{
                      display: 'inline-block',
                      width: 2.5,
                      height: 24,
                      background: C.cyan,
                      marginLeft: 3,
                      opacity: caretOn ? 1 : 0,
                    }}
                  />
                )}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

/** 帧驱动逐字切片（均匀自然节奏，无 burst） */
export function typedSlice(text: string, frame: number, start: number, framesPerChar = 2.6): { shown: string; done: boolean } {
  if (frame < start) return { shown: '', done: false };
  const chars = Array.from(text);
  const count = clamp(Math.floor((frame - start) / framesPerChar), 0, chars.length);
  return { shown: chars.slice(0, count).join(''), done: count >= chars.length };
}

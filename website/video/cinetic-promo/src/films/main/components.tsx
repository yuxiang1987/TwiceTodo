import React from 'react';
import { useCurrentFrame } from 'remotion';
import { approach, at, clamp, ease, mix } from '../../kit';
import { C, FONT_DISPLAY, FONT_MONO } from './tokens';

export type EyeMood = 'idle' | 'typing' | 'happy' | 'due' | 'thinking' | 'surprised';

/** Logo C「双柱瞳」表情 SVG */
export const LogoEyes: React.FC<{ mood: EyeMood; size?: number; idPrefix?: string }> = ({
  mood,
  size = 24,
  idPrefix = 'tt-eye',
}) => {
  const f = useCurrentFrame();
  const blinkCycle = f % 105;
  const blinkY =
    mood === 'idle' && blinkCycle >= 50 && blinkCycle <= 56
      ? blinkCycle <= 53
        ? mix((blinkCycle - 50) / 3, 1, 0.14)
        : mix((blinkCycle - 53) / 3, 0.14, 1)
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
      {mood === 'surprised' && (
        <>
          <rect x="32" y="32" width="22" height="56" rx="11" fill="#ffffff" />
          <rect x="66" y="32" width="22" height="56" rx="11" fill={`url(#${gradId})`} />
        </>
      )}
      {mood === 'thinking' && (
        <>
          <rect x="35" y="32" width="16" height="54" rx="8" fill="#ffffff" />
          <rect x="69" y="46" width="16" height="32" rx="8" fill={`url(#${gradId})`} />
        </>
      )}
    </svg>
  );
};

/** 3 根声波律动 */
export const SoundEq: React.FC<{ active: boolean; tone?: 'todo' | 'note' }> = ({ active, tone = 'todo' }) => {
  const f = useCurrentFrame();
  const h1 = active ? 5 + Math.abs(Math.sin(f * 0.78)) * 8 : 4;
  const h2 = active ? 4 + Math.abs(Math.cos(f * 0.96 + 1.1)) * 9 : 4;
  const h3 = active ? 5 + Math.abs(Math.sin(f * 0.84 + 2.3)) * 8 : 4;
  const grad =
    tone === 'note'
      ? 'linear-gradient(180deg, #bae6fd, #38bdf8)'
      : 'linear-gradient(180deg, #f8fafc, #ff5b2e)';
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 2.5, height: 14, opacity: active ? 0.95 : 0.35, flexShrink: 0 }}>
      {[h1, h2, h3].map((h, i) => (
        <span key={i} style={{ display: 'block', width: 2.5, height: h, borderRadius: 99, background: grad }} />
      ))}
    </div>
  );
};

/** 1.5px 精致金属/流光细边 */
export const LiquidRing: React.FC<{
  radius: number;
  children: React.ReactNode;
  speedDegPerFrame?: number;
  tone?: 'default' | 'note' | 'due';
  shadow?: string;
  style?: React.CSSProperties;
}> = ({ radius, children, speedDegPerFrame = 2.0, tone = 'default', shadow, style }) => {
  const f = useCurrentFrame();
  const angle = (f * speedDegPerFrame) % 360;
  let bg = `conic-gradient(from ${angle}deg, rgba(255,255,255,0.52), rgba(56,189,248,0.62), rgba(255,255,255,0.16), rgba(255,91,46,0.78), rgba(255,255,255,0.52))`;
  if (tone === 'note') {
    bg = `conic-gradient(from ${angle}deg, rgba(255,255,255,0.46), rgba(56,189,248,0.88), rgba(255,255,255,0.16), rgba(125,211,252,0.72), rgba(255,255,255,0.46))`;
  } else if (tone === 'due') {
    bg = `conic-gradient(from ${angle}deg, rgba(255,255,255,0.52), rgba(255,91,46,0.92), rgba(255,255,255,0.18), rgba(255,140,92,0.78), rgba(255,255,255,0.52))`;
  }
  return (
    <div
      style={{
        position: 'relative',
        padding: 1.5,
        borderRadius: radius,
        background: bg,
        boxShadow: shadow ?? 'none',
        ...style,
      }}
    >
      {children}
    </div>
  );
};

/** 真实立体 PBT 机械键帽（Cherry 梯形斜面切角 + 微凹顶面 + 按压阴影与轴体漏光） */
export const RealAltKeycap: React.FC<{
  width?: number;
  height?: number;
  taps?: number[];
  darkStage?: boolean;
  label?: string;
  subLabel?: string;
  accent?: boolean;
  style?: React.CSSProperties;
}> = ({
  width = 168,
  height = 148,
  taps = [],
  darkStage = false,
  label = 'Alt',
  subLabel = '×2',
  accent = true,
  style,
}) => {
  const f = useCurrentFrame();
  let press = 0;
  for (const t of taps) {
    if (f >= t && f <= t + 9) {
      const p = f - t;
      press = Math.max(press, p <= 2 ? p / 2 : 1 - (p - 2) / 7);
    }
  }

  const travel = height * 0.095;
  const ty = press * travel;
  const lipH = mix(press, height * 0.145, height * 0.065);

  const outerR = Math.round(height * 0.14);
  const topR = Math.round(height * 0.105);
  const padX = Math.round(width * 0.075);
  const padTop = Math.round(height * 0.048);

  const wallBg = accent
    ? 'linear-gradient(180deg, #dcd7ce 0%, #c8c2b7 55%, #aba498 100%)'
    : 'linear-gradient(180deg, #d3cfc7 0%, #bfb9ae 60%, #a59f94 100%)';
  const topBg = accent
    ? 'linear-gradient(180deg, #ffffff 0%, #faf7f2 52%, #efebe2 100%)'
    : 'linear-gradient(180deg, #f3f1ec 0%, #e9e5dc 60%, #ded9ce 100%)';

  const baseShadow = darkStage
    ? `0 ${Math.round(mix(press, 18, 4))}px ${Math.round(mix(press, 38, 12))}px rgba(0,0,0,0.85), 0 0 ${Math.round(press * 44)}px rgba(255,91,46,${(press * 0.55).toFixed(2)})`
    : `0 ${Math.round(mix(press, 22, 5))}px ${Math.round(mix(press, 44, 14))}px rgba(15,18,28,${mix(press, 0.28, 0.36).toFixed(2)}), 0 4px 10px rgba(15,18,28,0.18)`;

  return (
    <div style={{ position: 'relative', width, height, ...style }}>
      {/* Crisp mechanical press pulse ring */}
      {taps.map((t, i) => {
        if (f < t || f > t + 16) return null;
        const p = at(f, t, 16, ease.out);
        return (
          <div
            key={i}
            style={{
              position: 'absolute',
              inset: -8,
              borderRadius: outerR + 10,
              border: `2px solid ${i === 1 ? C.orange : darkStage ? 'rgba(255,255,255,0.55)' : 'rgba(17,19,24,0.35)'}`,
              transform: `scale(${mix(p, 0.96, 1.48)})`,
              opacity: (1 - p) * 0.65,
              pointerEvents: 'none',
            }}
          />
        );
      })}

      {/* Recessed aluminum switch socket */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          borderRadius: outerR,
          background: darkStage ? '#14161c' : '#262932',
          boxShadow: 'inset 0 6px 14px rgba(0,0,0,0.65)',
        }}
      />

      {/* Orange underglow peeking out on press */}
      {accent && press > 0.04 && (
        <div
          style={{
            position: 'absolute',
            inset: -2,
            borderRadius: outerR + 2,
            border: '2px solid rgba(255,91,46,0.9)',
            opacity: press * 0.85,
            filter: 'blur(4px)',
            pointerEvents: 'none',
          }}
        />
      )}

      {/* Outer sculpted skirt */}
      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          top: -Math.round(height * 0.08) + ty,
          bottom: 2,
          borderRadius: outerR,
          background: wallBg,
          border: '1px solid rgba(255,255,255,0.55)',
          boxShadow: `${baseShadow}, inset 0 -${Math.round(lipH)}px ${Math.round(lipH * 0.8)}px rgba(45,40,34,0.22), inset 10px 0 12px rgba(255,255,255,0.35), inset -10px 0 12px rgba(55,48,40,0.16)`,
        }}
      >
        {/* Sculpted narrower concave top dish */}
        <div
          style={{
            position: 'absolute',
            left: padX,
            right: padX,
            top: padTop,
            bottom: Math.round(lipH) + 4,
            borderRadius: topR,
            background: topBg,
            border: '1px solid rgba(255,255,255,0.95)',
            boxShadow:
              'inset 0 10px 20px rgba(205,198,186,0.28), inset 0 -3px 8px rgba(255,255,255,0.85)',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            padding: `${Math.round(height * 0.11)}px ${Math.round(width * 0.12)}px`,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between' }}>
            <span
              style={{
                fontFamily: FONT_DISPLAY,
                fontSize: Math.round(height * 0.28),
                fontWeight: 700,
                letterSpacing: '-0.03em',
                lineHeight: 1,
                color: accent ? C.orange : '#4e535e',
              }}
            >
              {label}
            </span>
            {accent && subLabel && (
              <span
                style={{
                  fontFamily: FONT_MONO,
                  fontSize: Math.round(height * 0.11),
                  fontWeight: 600,
                  color: '#7c828f',
                  marginTop: 2,
                }}
              >
                {subLabel}
              </span>
            )}
          </div>
          {accent && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
              <span
                style={{
                  width: Math.round(width * 0.16),
                  height: 3.5,
                  borderRadius: 99,
                  background: press > 0.2 ? C.orange : 'rgba(255,91,46,0.38)',
                }}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

/** 开场专用：机械键盘局部底座（带相邻虚化键帽，第 0 帧一眼认出是真实键盘） */
export const KeyboardMacroCluster: React.FC<{ taps: number[] }> = ({ taps }) => (
  <div
    style={{
      position: 'relative',
      padding: '28px 34px 36px',
      borderRadius: 34,
      background: 'linear-gradient(165deg, #2b2f38 0%, #171a21 65%, #0f1116 100%)',
      border: '1px solid rgba(255,255,255,0.14)',
      boxShadow:
        '0 50px 100px -20px rgba(15,18,28,0.45), 0 18px 36px -12px rgba(15,18,28,0.28), inset 0 2px 2px rgba(255,255,255,0.18)',
      display: 'flex',
      alignItems: 'center',
      gap: 18,
    }}
  >
    {/* Adjacent left key (Win/Ctrl) softly muted */}
    <div style={{ opacity: 0.62, filter: 'blur(0.8px)' }}>
      <RealAltKeycap width={132} height={148} label="Ctrl" accent={false} />
    </div>
    {/* Hero Alt keycap */}
    <RealAltKeycap width={182} height={148} label="Alt" subLabel="×2" taps={taps} accent={true} />
    {/* Adjacent right key (Spacebar edge) */}
    <div style={{ opacity: 0.62, filter: 'blur(0.8px)' }}>
      <RealAltKeycap width={240} height={148} label="Space" accent={false} />
    </div>
  </div>
);

export interface HeadlinePart {
  text: string;
  accent?: string;
}

/** 利落双色大字标题（支持浅底深炭色，遮罩切入切出） */
export const Headline: React.FC<{
  parts: HeadlinePart[];
  start: number;
  end: number;
  top?: number;
  fontSize?: number;
  dark?: boolean;
}> = ({ parts, start, end, top = 92, fontSize = 58, dark = true }) => {
  const f = useCurrentFrame();
  if (f < start || f >= end) return null;

  const pIn = approach(f, start, 3.0);
  const exitStart = end - 5;
  const pOut = f >= exitStart ? at(f, exitStart, 5, ease.in) : 0;
  const y = mix(pIn, 48, 0) - pOut * 62;
  const opacity = pOut > 0.9 ? 0 : 1;
  const baseColor = dark ? C.inkDark : C.ink;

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
        zIndex: 55,
      }}
    >
      <div style={{ overflow: 'hidden', padding: '6px 28px' }}>
        <div
          style={{
            fontFamily: FONT_DISPLAY,
            fontSize,
            fontWeight: 800,
            letterSpacing: '-0.03em',
            lineHeight: 1.15,
            color: baseColor,
            transform: `translateY(${y}px)`,
            opacity,
            whiteSpace: 'nowrap',
            display: 'flex',
            alignItems: 'baseline',
            gap: '0.16em',
          }}
        >
          {parts.map((pt, i) => (
            <span key={i} style={{ color: pt.accent ?? baseColor }}>
              {pt.text}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
};

/** 简洁快捷键胶囊 */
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
      background: active ? accent : 'rgba(255,255,255,0.08)',
      border: `1px solid ${active ? accent : 'rgba(255,255,255,0.12)'}`,
      transform: active ? 'scale(0.94) translateY(1px)' : 'scale(1)',
    }}
  >
    {label}
  </span>
);

/**
 * 预生成 256×256 径向桶形畸变（真鱼眼）置换贴图，供 SVG feDisplacementMap 使用。
 * 严格使用 colorInterpolationFilters="sRGB"，保证 0.5 中心点零偏移。
 */
let cachedFisheyeMap: string | null = null;
function getFisheyeDisplacementMap(): string {
  if (cachedFisheyeMap) return cachedFisheyeMap;
  if (typeof document === 'undefined') return '';
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    const ny = (y / (size - 1)) * 2 - 1;
    for (let x = 0; x < size; x++) {
      const nx = (x / (size - 1)) * 2 - 1;
      const r2 = nx * nx + ny * ny;
      // Barrel distortion (fisheye): x_src = x_dst * (1 + k * r^2) => dx = +nx * r^2
      const dx = nx * r2;
      const dy = ny * r2;
      const r = Math.max(0, Math.min(255, Math.round((0.5 + dx * 0.34) * 255)));
      const g = Math.max(0, Math.min(255, Math.round((0.5 + dy * 0.34) * 255)));
      const idx = (y * size + x) * 4;
      d[idx] = r;
      d[idx + 1] = g;
      d[idx + 2] = 128;
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  cachedFisheyeMap = canvas.toDataURL('image/png');
  return cachedFisheyeMap;
}

/** 动态鱼眼滤镜定义（仅在 amount > 0.01 时挂载，静止读字时零开销零模糊） */
export const FisheyeFilterDef: React.FC<{ id?: string; amount: number }> = ({
  id = 'vortex-fisheye',
  amount,
}) => {
  const mapUrl = React.useMemo(() => getFisheyeDisplacementMap(), []);
  if (!mapUrl || amount <= 0.01) return null;
  const scale = amount * 145;
  return (
    <svg
      width={0}
      height={0}
      style={{ position: 'absolute', width: 0, height: 0, pointerEvents: 'none' }}
      aria-hidden="true"
    >
      <defs>
        <filter
          id={id}
          x="-8%"
          y="-8%"
          width="116%"
          height="116%"
          filterUnits="objectBoundingBox"
          primitiveUnits="userSpaceOnUse"
          colorInterpolationFilters="sRGB"
        >
          <feImage href={mapUrl} x="0" y="0" width="100%" height="100%" preserveAspectRatio="none" result="dispMap" />
          <feDisplacementMap
            in="SourceGraphic"
            in2="dispMap"
            scale={scale}
            xChannelSelector="R"
            yChannelSelector="G"
          />
        </filter>
      </defs>
    </svg>
  );
};

/** 超大极淡视差水印字（类似参考视频 00:02 杂志感，无 AI 杂讯） */
export const GhostBackdropWord: React.FC<{
  text: string;
  x: number;
  y: number;
  fontSize?: number;
  opacity?: number;
}> = ({ text, x, y, fontSize = 310, opacity = 0.045 }) => (
  <div
    style={{
      position: 'absolute',
      left: x,
      top: y,
      transform: 'translate(-50%, -50%)',
      fontFamily: FONT_DISPLAY,
      fontSize,
      fontWeight: 900,
      letterSpacing: '-0.05em',
      color: C.inkDark,
      opacity,
      whiteSpace: 'nowrap',
      pointerEvents: 'none',
      userSelect: 'none',
    }}
  >
    {text}
  </div>
);

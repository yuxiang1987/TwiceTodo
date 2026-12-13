// src/renderer/common/logo-eyes.ts
// Logo C「双柱瞳」8 种动态表情 SVG 生成引擎

export type LogoEyeExpression =
  | "idle"
  | "typing"
  | "happy"
  | "due"
  | "wink"
  | "thinking"
  | "surprised"
  | "sleep";

export interface LogoEyesRenderOptions {
  withFrame?: boolean;
  className?: string;
  idPrefix?: string;
}

const EYE_MARKUP: Record<LogoEyeExpression, (gradId: string, filterId: string) => string> = {
  idle: (g, f) =>
    `<g class="logo-eyes-blink">` +
    `<rect x="35" y="34" width="16" height="52" rx="8" fill="#ffffff"/>` +
    `<rect x="69" y="34" width="16" height="52" rx="8" fill="url(#${g})" filter="url(#${f})"/>` +
    `</g>`,
  typing: (g, f) =>
    `<rect x="38" y="40" width="15" height="44" rx="7.5" fill="#ffffff" transform="rotate(-5 45.5 62)"/>` +
    `<rect x="71" y="42" width="15" height="40" rx="7.5" fill="url(#${g})" filter="url(#${f})" transform="rotate(-5 78.5 62)"/>`,
  happy: (g, f) =>
    `<path d="M 31 66 Q 43 44 55 66" stroke="#ffffff" stroke-width="12" stroke-linecap="round" fill="none"/>` +
    `<path d="M 65 66 Q 77 44 89 66" stroke="url(#${g})" stroke-width="12" stroke-linecap="round" fill="none" filter="url(#${f})"/>`,
  due: (g, f) =>
    `<rect x="34" y="28" width="17" height="44" rx="8.5" fill="#ffffff"/>` +
    `<circle cx="42.5" cy="84" r="7.5" fill="#ffffff"/>` +
    `<rect x="69" y="28" width="17" height="44" rx="8.5" fill="url(#${g})" filter="url(#${f})"/>` +
    `<circle cx="77.5" cy="84" r="7.5" fill="url(#${g})" filter="url(#${f})"/>`,
  wink: (g, f) =>
    `<rect x="35" y="34" width="16" height="52" rx="8" fill="#ffffff"/>` +
    `<path d="M 66 64 Q 77 48 88 64" stroke="url(#${g})" stroke-width="11.5" stroke-linecap="round" fill="none" filter="url(#${f})"/>`,
  thinking: (g, f) =>
    `<rect x="35" y="32" width="16" height="54" rx="8" fill="#ffffff"/>` +
    `<rect x="69" y="46" width="16" height="32" rx="8" fill="url(#${g})" filter="url(#${f})"/>`,
  surprised: (g, f) =>
    `<rect x="32" y="32" width="22" height="56" rx="11" fill="#ffffff"/>` +
    `<rect x="66" y="32" width="22" height="56" rx="11" fill="url(#${g})" filter="url(#${f})"/>`,
  sleep: (g) =>
    `<rect x="30" y="56" width="24" height="10" rx="5" fill="#ffffff" opacity="0.72"/>` +
    `<rect x="66" y="56" width="24" height="10" rx="5" fill="url(#${g})" opacity="0.82"/>`,
};

export function renderLogoEyesSvg(
  expression: LogoEyeExpression,
  options: LogoEyesRenderOptions = {}
): string {
  const prefix = options.idPrefix ?? "tt-eye";
  const gradId = `${prefix}-grad`;
  const bgId = `${prefix}-bg`;
  const filterId = `${prefix}-glow`;
  const cls = options.className ? ` class="${options.className}"` : "";
  const frame = options.withFrame
    ? `<rect x="6" y="6" width="108" height="108" rx="28" fill="url(#${bgId})" stroke="rgba(255,255,255,0.12)" stroke-width="2"/>`
    : "";

  return (
    `<svg${cls} viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" fill="none" aria-hidden="true">` +
    `<defs>` +
    `<linearGradient id="${bgId}" x1="10" y1="10" x2="110" y2="110" gradientUnits="userSpaceOnUse">` +
    `<stop offset="0%" stop-color="#151821"/><stop offset="100%" stop-color="#090a0e"/>` +
    `</linearGradient>` +
    `<linearGradient id="${gradId}" x1="77" y1="28" x2="77" y2="92" gradientUnits="userSpaceOnUse">` +
    `<stop offset="0%" stop-color="#ff8052"/><stop offset="100%" stop-color="#ff5b2e"/>` +
    `</linearGradient>` +
    `<filter id="${filterId}" x="-40%" y="-40%" width="180%" height="180%">` +
    `<feGaussianBlur stdDeviation="3.5" result="b"/>` +
    `<feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>` +
    `</filter>` +
    `</defs>` +
    frame +
    EYE_MARKUP[expression](gradId, filterId) +
    `</svg>`
  );
}

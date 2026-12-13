import fs from 'node:fs';
import path from 'node:path';

const outDir = path.resolve('website/redesign/logos/expressions');
fs.mkdirSync(outDir, { recursive: true });

export const EXPRESSIONS = {
  idle: {
    label: '待机 · 凝视',
    desc: '默认品牌图标与唤出状态',
    eyes: `
      <rect x="35" y="34" width="16" height="52" rx="8" fill="#ffffff"/>
      <rect x="69" y="34" width="16" height="52" rx="8" fill="url(#orangeBar)" filter="url(#glow)"/>`
  },
  typing: {
    label: '敲字 · 专注',
    desc: '输入文字时视线微倾向下',
    eyes: `
      <rect x="38" y="40" width="15" height="44" rx="7.5" fill="#ffffff" transform="rotate(-5 45.5 62)"/>
      <rect x="71" y="42" width="15" height="40" rx="7.5" fill="url(#orangeBar)" filter="url(#glow)" transform="rotate(-5 78.5 62)"/>`
  },
  happy: {
    label: '开心 · 撕票完成',
    desc: '投递小票或勾选完成时的弯眼笑',
    eyes: `
      <path d="M 31 66 Q 43 44 55 66" stroke="#ffffff" stroke-width="12" stroke-linecap="round" fill="none"/>
      <path d="M 65 66 Q 77 44 89 66" stroke="url(#orangeBar)" stroke-width="12" stroke-linecap="round" fill="none" filter="url(#glow)"/>`
  },
  due: {
    label: '提醒 · 到期警觉',
    desc: '定时待办到期时放大闪烁提醒',
    eyes: `
      <rect x="34" y="28" width="17" height="44" rx="8.5" fill="#ffffff"/>
      <circle cx="42.5" cy="84" r="7.5" fill="#ffffff"/>
      <rect x="69" y="28" width="17" height="44" rx="8.5" fill="url(#orangeBar)" filter="url(#glow)"/>
      <circle cx="77.5" cy="84" r="7.5" fill="url(#orangeBar)" filter="url(#glow)"/>`
  },
  wink: {
    label: '眨眼 · 俏皮彩蛋',
    desc: '周期眨眼或右键彩蛋交互',
    eyes: `
      <rect x="35" y="34" width="16" height="52" rx="8" fill="#ffffff"/>
      <path d="M 66 64 Q 77 48 88 64" stroke="url(#orangeBar)" stroke-width="11.5" stroke-linecap="round" fill="none" filter="url(#glow)"/>`
  },
  thinking: {
    label: '同步 · 思考中',
    desc: '同步 Obsidian 或处理任务时',
    eyes: `
      <rect x="35" y="32" width="16" height="54" rx="8" fill="#ffffff"/>
      <rect x="69" y="46" width="16" height="32" rx="8" fill="url(#orangeBar)" filter="url(#glow)"/>`
  },
  surprised: {
    label: '灵感 · 眼前一亮',
    desc: '双击 Alt 瞬间点亮或收到新提醒',
    eyes: `
      <rect x="32" y="32" width="22" height="56" rx="11" fill="#ffffff"/>
      <rect x="66" y="32" width="22" height="56" rx="11" fill="url(#orangeBar)" filter="url(#glow)"/>`
  },
  sleep: {
    label: '休眠 · 隐身待机',
    desc: '全部待办清空或静音免打扰状态',
    eyes: `
      <rect x="30" y="56" width="24" height="10" rx="5" fill="#ffffff" opacity="0.72"/>
      <rect x="66" y="56" width="24" height="10" rx="5" fill="url(#orangeBar)" opacity="0.82"/>`
  }
};

function buildSvg(key, { withFrame = true } = {}) {
  const item = EXPRESSIONS[key];
  const bg = withFrame
    ? `<rect x="6" y="6" width="108" height="108" rx="28" fill="url(#bgC)" stroke="rgba(255,255,255,0.11)" stroke-width="2"/>`
    : '';
  return `<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" fill="none">
  <title>TwiceTodo Logo C — ${item.label}</title>
  <defs>
    <linearGradient id="bgC" x1="10" y1="10" x2="110" y2="110" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#151821"/>
      <stop offset="100%" stop-color="#090a0e"/>
    </linearGradient>
    <linearGradient id="orangeBar" x1="77" y1="28" x2="77" y2="92" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#ff8052"/>
      <stop offset="100%" stop-color="#ff5b2e"/>
    </linearGradient>
    <filter id="glow" x="-40%" y="-40%" width="180%" height="180%">
      <feGaussianBlur stdDeviation="4" result="b"/>
      <feMerge>
        <feMergeNode in="b"/>
        <feMergeNode in="SourceGraphic"/>
      </feMerge>
    </filter>
  </defs>
  ${bg}${item.eyes}
</svg>
`;
}

for (const key of Object.keys(EXPRESSIONS)) {
  fs.writeFileSync(path.join(outDir, `logo-c-${key}.svg`), buildSvg(key, { withFrame: true }), 'utf8');
}
console.log(`Generated ${Object.keys(EXPRESSIONS).length} expression SVGs in ${outDir}`);

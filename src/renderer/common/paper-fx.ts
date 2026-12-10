// src/renderer/common/paper-fx.ts
import type { ScreenPoint } from "../../shared/ipc-types";

/** 撕票飞向圆形邮箱时长 (ms) */
export const TEAR_FLIGHT_DURATION_MS = 460;
/** 红色「已完成」印章重砸时长 (ms) */
export const STAMP_SLAM_DURATION_MS = 340;
/** 印章盖下后停留总时长 (ms) */
export const STAMP_HOLD_TOTAL_MS = 600;
/** 揉纸成团主动画时长 (ms) */
export const CRUMPLE_DURATION_MS = 540;
/** 揉纸团最终目标直径 (px) */
export const CRUMPLE_TARGET_DIAMETER_PX = 50;
/** 纸团二次贝塞尔高抛入袋时长 (ms) */
export const TOSS_FLIGHT_DURATION_MS = 440;
/** 圆形邮箱吞票回弹时长 (ms) */
export const ORB_SWALLOW_BOUNCE_MS = 420;
/** 完成后邮箱自动隐去延迟 (ms) */
export const MAILBOX_AUTO_HIDE_AFTER_DONE_MS = 1100;
/** 到期提醒响铃震动时长 (ms) */
export const DUE_RING_DURATION_MS = 520;
/** 到期提醒吐票时长 (ms) */
export const DUE_SPIT_DURATION_MS = 520;
/** 36 顶点极角对齐多边形顶点数 */
export const CRUMPLE_POLYGON_VERTICES = 36;

export type Point2D = readonly [number, number];

export interface FlightPose {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
  readonly rotateDeg: number;
  readonly opacity: number;
}

export interface CrumpleOptions {
  readonly durationMs?: number;
  readonly targetDiameterPx?: number;
  readonly preferWebGL2?: boolean;
  readonly random?: () => number;
  readonly onFrame?: (progress: number) => void;
  readonly signal?: AbortSignal;
}

export interface CrumpleResult {
  readonly mode: "webgl2" | "polygon36";
  readonly creaseSeed: string;
  readonly finalScale: number;
}

export interface TossOptions {
  readonly durationMs?: number;
  readonly liftPx?: number;
  readonly initialScale?: number;
  readonly onFrame?: (pose: FlightPose, progress: number) => void;
  readonly signal?: AbortSignal;
}

const DEFAULT_FALLBACK_WIDTH = 264;
const DEFAULT_FALLBACK_HEIGHT = 160;
const TEAR_MID_SAG_PX = 18;
const TEAR_MID_ROTATE_DEG = 4;
const TEAR_END_ROTATE_DEG = -1.5;
const TEAR_MID_SCALE_BOOST = 0.02;
const DEFAULT_TOSS_LIFT_PX = 40;
const TOSS_ROTATE_TOTAL_DEG = 270;
const TOSS_END_SCALE_RATIO = 0.35;

const CRUMPLE_VS = `#version 300 es
precision highp float;
in vec2 aUV;
uniform float uT;
uniform vec2 uSize;
uniform float uR;
uniform float uSeed;
uniform float uSpin;
uniform float uPulse;
uniform mat4 uProj;
out vec2 vUV;
out vec3 vN;
out float vCrease;

float hash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

float vnoise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(
      mix(hash(i), hash(i + vec3(1, 0, 0)), f.x),
      mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x),
      f.y
    ),
    mix(
      mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x),
      mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x),
      f.y
    ),
    f.z
  );
}

float ridged(vec3 x) {
  float s = 0.0, a = 0.5;
  for (int o = 0; o < 4; o++) {
    float n = 1.0 - abs(vnoise(x) * 2.0 - 1.0);
    s += n * n * a;
    x = x * 2.03 + vec3(1.7, 9.2, 3.1);
    a *= 0.5;
  }
  return s;
}

vec3 place(vec2 uv, float maxLen, out float crease) {
  vec2 p = (uv - 0.5) * uSize;
  vec2 q = p / maxLen;
  float d = clamp(length(q), 0.0, 1.0);
  float tl = clamp(uT * 1.3 - (1.0 - d) * 0.3, 0.0, 1.0);
  tl = tl * tl * (3.0 - 2.0 * tl);

  float sMin = uR * 1.25 / maxLen;
  float s = mix(1.0, sMin, tl);
  vec3 x = vec3(q * 3.2, uSeed);
  vec3 n = vec3(
    ridged(x),
    ridged(x + vec3(5.2, 1.3, 7.7)),
    ridged(x + vec3(2.8, 8.1, 4.4))
  ) - 0.42;
  crease = n.z;
  float amp = maxLen * 0.3 * pow(max(0.0, 1.0 - s * s), 0.75);
  vec3 sheet = vec3(p * s, 0.0) + vec3(n.x * 0.55, n.y * 0.55, n.z) * amp;

  float th = d * 3.14159 * 0.97;
  float ph = atan(q.y, q.x);
  float r = uR * (0.86 + 0.5 * n.z) * (1.0 + uPulse);
  vec3 ball = r * vec3(sin(th) * cos(ph), sin(th) * sin(ph), cos(th));
  float w = smoothstep(0.55, 1.0, tl);
  return mix(sheet, ball, w);
}

vec3 spin(vec3 v) {
  float a = uSpin * uT;
  v.xz = mat2(cos(a), -sin(a), sin(a), cos(a)) * v.xz;
  float b = a * 0.6;
  v.xy = mat2(cos(b), -sin(b), sin(b), cos(b)) * v.xy;
  return v;
}

void main() {
  float maxLen = length(uSize * 0.5);
  vUV = aUV;
  float c, c1, c2;
  vec2 e = vec2(1.0 / 160.0, 1.0 / 90.0);
  vec3 P = place(aUV, maxLen, c);
  vec3 Px = place(aUV + vec2(e.x, 0.0), maxLen, c1);
  vec3 Py = place(aUV + vec2(0.0, e.y), maxLen, c2);
  vCrease = c;
  vN = spin(normalize(cross(Px - P, Py - P)));
  P = spin(P);
  gl_Position = uProj * vec4(P.x, -P.y, P.z - 900.0, 1.0);
}`;

const CRUMPLE_FS = `#version 300 es
precision highp float;
in vec2 vUV;
in vec3 vN;
in float vCrease;
uniform sampler2D uTex;
uniform float uT;
out vec4 o;

void main() {
  vec4 tex = texture(uTex, vUV);
  if (tex.a < 0.01) discard;
  bool printed = !gl_FrontFacing;
  vec3 n = normalize(vN);
  n.y = -n.y;
  if (n.z < 0.0) n = -n;
  vec3 L = normalize(vec3(-0.4, 0.55, 0.75));
  float wrap = clamp((dot(n, L) + 0.35) / 1.35, 0.0, 1.0);
  float back = clamp(-dot(n, L), 0.0, 1.0) * 0.18;
  float cavity = mix(1.0, 0.8 + 0.2 * smoothstep(-0.25, 0.25, vCrease), smoothstep(0.0, 0.5, uT));
  vec3 H = normalize(L + vec3(0.0, 0.0, 1.0));
  float spec = pow(clamp(dot(n, H), 0.0, 1.0), 16.0) * 0.035 * smoothstep(0.0, 0.3, uT);
  float k = mix(1.0, (0.62 + 0.45 * wrap + back) * cavity, smoothstep(0.0, 0.25, uT));
  vec3 base = printed ? tex.rgb : vec3(0.94, 0.915, 0.86);
  vec3 col = base * k;
  col = mix(col, col * vec3(1.02, 0.99, 0.93), 1.0 - k);
  o = vec4(col + spec, 1.0);
}`;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.max(min, Math.min(max, value));
}

function safeRandom(random: () => number): number {
  const val = random();
  if (!Number.isFinite(val)) {
    return 0.5;
  }
  return clamp(val, 0, 1);
}

function easeOutCubic(x: number): number {
  const u = 1 - clamp(x, 0, 1);
  return 1 - u * u * u;
}

function easeInOutCubic(x: number): number {
  const t = clamp(x, 0, 1);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function squeezeCurve(k: number): number {
  const t = clamp(k, 0, 1);
  if (t < 0.45) {
    return 0.55 * easeInOutCubic(t / 0.45);
  }
  if (t < 0.56) {
    return 0.55 + 0.03 * ((t - 0.45) / 0.11);
  }
  return 0.58 + 0.42 * easeOutCubic((t - 0.56) / 0.44);
}

/**
 * 生成可持久化固化至 TodoTicket.creaseSeed 的 CSS 多层折痕背景图。
 * 默认 16 层 linear-gradient + 4 层 conic-gradient，以逗号分隔，严禁包含分号或非法字符。
 */
export function makeCreaseBackground(
  layers = 16,
  random: () => number = Math.random
): string {
  const count = Number.isFinite(layers) ? Math.max(1, Math.floor(layers)) : 16;
  const parts: string[] = [];

  for (let i = 0; i < count; i += 1) {
    const angle = (safeRandom(random) * 180).toFixed(1);
    const center = 14 + safeRandom(random) * 72;
    const width = 1.6 + safeRandom(random) * 3.4;
    const pStart = Math.max(0, center - width).toFixed(1);
    const pMid = center.toFixed(1);
    const pHi = Math.min(100, center + width * 0.45).toFixed(1);
    const pEnd = Math.min(100, center + width * 1.4).toFixed(1);
    const darkAlpha = (0.045 + safeRandom(random) * 0.065).toFixed(3);
    const lightAlpha = (0.08 + safeRandom(random) * 0.12).toFixed(3);

    parts.push(
      `linear-gradient(${angle}deg, transparent ${pStart}%, rgba(36, 28, 18, ${darkAlpha}) ${pMid}%, rgba(255, 252, 245, ${lightAlpha}) ${pHi}%, transparent ${pEnd}%)`
    );
  }

  for (let j = 0; j < 4; j += 1) {
    const fromDeg = (safeRandom(random) * 360).toFixed(1);
    const cx = (20 + safeRandom(random) * 60).toFixed(1);
    const cy = (20 + safeRandom(random) * 60).toFixed(1);
    const span1 = (18 + safeRandom(random) * 28).toFixed(1);
    const span2 = (Number(span1) + 12 + safeRandom(random) * 18).toFixed(1);
    const span3 = (Number(span2) + 22 + safeRandom(random) * 24).toFixed(1);
    const darkAlpha = (0.04 + safeRandom(random) * 0.05).toFixed(3);
    const lightAlpha = (0.07 + safeRandom(random) * 0.08).toFixed(3);

    parts.push(
      `conic-gradient(from ${fromDeg}deg at ${cx}% ${cy}%, transparent 0deg, rgba(42, 32, 20, ${darkAlpha}) ${span1}deg, rgba(255, 251, 242, ${lightAlpha}) ${span2}deg, transparent ${span3}deg)`
    );
  }

  return parts.join(", ");
}

/**
 * 极角等分射线求矩形 [0, w] x [0, h] 边缘顶点（默认 36 顶点）。
 */
export function rectPoints(
  w: number,
  h: number,
  n: number = CRUMPLE_POLYGON_VERTICES
): Point2D[] {
  const safeW = Number.isFinite(w) && w > 0 ? w : DEFAULT_FALLBACK_WIDTH;
  const safeH = Number.isFinite(h) && h > 0 ? h : DEFAULT_FALLBACK_HEIGHT;
  const count = Number.isFinite(n) ? Math.max(3, Math.floor(n)) : CRUMPLE_POLYGON_VERTICES;
  const cx = safeW / 2;
  const cy = safeH / 2;
  const pts: Point2D[] = [];

  for (let i = 0; i < count; i += 1) {
    const theta = (i / count) * Math.PI * 2;
    const dx = Math.cos(theta);
    const dy = Math.sin(theta);
    const tx = Math.abs(dx) > 1e-9 ? cx / Math.abs(dx) : Number.POSITIVE_INFINITY;
    const ty = Math.abs(dy) > 1e-9 ? cy / Math.abs(dy) : Number.POSITIVE_INFINITY;
    const t = Math.min(tx, ty);
    const x = clamp(cx + dx * t, 0, safeW);
    const y = clamp(cy + dy * t, 0, safeH);
    pts.push([x, y]);
  }

  return pts;
}

/**
 * 极角等分射线生成揉皱纸团不规则外轮廓顶点（默认 36 顶点、锯齿扰动 jag = 0.16）。
 * 所有顶点严格落在内切圆（半径 <= min(w, h) / 2）与矩形范围内，极角与 rectPoints 1:1 对齐。
 */
export function ballPoints(
  w: number,
  h: number,
  n: number = CRUMPLE_POLYGON_VERTICES,
  jag = 0.16,
  random: () => number = Math.random
): Point2D[] {
  const safeW = Number.isFinite(w) && w > 0 ? w : DEFAULT_FALLBACK_WIDTH;
  const safeH = Number.isFinite(h) && h > 0 ? h : DEFAULT_FALLBACK_HEIGHT;
  const count = Number.isFinite(n) ? Math.max(3, Math.floor(n)) : CRUMPLE_POLYGON_VERTICES;
  const safeJag = clamp(jag, 0, 0.45);
  const cx = safeW / 2;
  const cy = safeH / 2;
  const maxR = Math.min(safeW, safeH) * 0.5;
  const minScale = Math.max(0.35, 1 - safeJag);
  const pts: Point2D[] = [];

  for (let i = 0; i < count; i += 1) {
    const theta = (i / count) * Math.PI * 2;
    const r = maxR * (minScale + safeRandom(random) * safeJag);
    const x = clamp(cx + Math.cos(theta) * r, 0, safeW);
    const y = clamp(cy + Math.sin(theta) * r, 0, safeH);
    pts.push([x, y]);
  }

  return pts;
}

/**
 * 在矩形顶点与纸团顶点之间沿同极角射线做非均匀插值，形成揉纸中段的折角收缩态。
 */
export function interpolateMidPoints(
  rPts: readonly Point2D[],
  bPts: readonly Point2D[],
  w: number,
  h: number,
  random: () => number = Math.random
): Point2D[] {
  const safeW = Number.isFinite(w) && w > 0 ? w : DEFAULT_FALLBACK_WIDTH;
  const safeH = Number.isFinite(h) && h > 0 ? h : DEFAULT_FALLBACK_HEIGHT;
  const len = Math.min(rPts.length, bPts.length);
  const out: Point2D[] = [];

  for (let i = 0; i < len; i += 1) {
    const rp = rPts[i];
    const bp = bPts[i];
    if (!rp || !bp) {
      continue;
    }
    const blend = clamp(0.42 + safeRandom(random) * 0.28, 0.25, 0.78);
    const x = clamp(rp[0] + (bp[0] - rp[0]) * blend, 0, safeW);
    const y = clamp(rp[1] + (bp[1] - rp[1]) * blend, 0, safeH);
    out.push([x, y]);
  }

  return out;
}

/**
 * 将顶点序列格式化为合法的 CSS clip-path: polygon(...) 值。
 */
export function toCssPolygon(pts: readonly Point2D[]): string {
  if (pts.length === 0) {
    return "polygon()";
  }
  const coords = pts.map(([x, y]) => `${x.toFixed(2)}px ${y.toFixed(2)}px`);
  return `polygon(${coords.join(", ")})`;
}

/**
 * 二次贝塞尔曲线采样：(1-t)^2 * p0 + 2*(1-t)*t * pPeak + t^2 * p1
 */
export function sampleQuadraticBezier(
  p0: number,
  pPeak: number,
  p1: number,
  t: number
): number {
  const u = clamp(t, 0, 1);
  const inv = 1 - u;
  return inv * inv * p0 + 2 * inv * u * pPeak + u * u * p1;
}

/**
 * 撕票飞往圆形邮箱轨迹姿态采样：
 * - t=0: (from.x, from.y), scale=1, rotate=0deg
 * - t=0.5: 中点下沉 +18px, scale=1.02, rotate=+4deg
 * - t=1: (to.x, to.y), scale=1, rotate=-1.5deg
 */
export function sampleTearFlightPose(
  from: ScreenPoint,
  to: ScreenPoint,
  t: number
): FlightPose {
  const u = clamp(t, 0, 1);
  const parabolic = 4 * u * (1 - u);
  const x = from.x + (to.x - from.x) * u;
  const y = from.y + (to.y - from.y) * u + parabolic * TEAR_MID_SAG_PX;
  const scale = 1 + parabolic * TEAR_MID_SCALE_BOOST;
  // 二次贝塞尔穿过 (0, 0) -> (0.5, +4) -> (1, -1.5): pPeak = 2 * (4 - 0.25 * (-1.5)) = 8.75
  const rotatePeak = 2 * (TEAR_MID_ROTATE_DEG - 0.25 * TEAR_END_ROTATE_DEG);
  const rotateDeg = sampleQuadraticBezier(0, rotatePeak, TEAR_END_ROTATE_DEG, u);

  return {
    x,
    y,
    scale,
    rotateDeg,
    opacity: 1,
  };
}

/**
 * 纸团二次贝塞尔高抛入袋姿态采样：
 * - 默认 liftPx = 40 (位于 36~45px 物理高抛区间)
 * - y_peak = Math.min(from.y, to.y) - liftPx
 * - 空中翻滚至 270deg，缩放至 initialScale * 0.35
 */
export function sampleCrumpleTossPose(
  from: ScreenPoint,
  to: ScreenPoint,
  t: number,
  liftPx = DEFAULT_TOSS_LIFT_PX,
  initialScale = 1
): FlightPose {
  const u = clamp(t, 0, 1);
  const safeLift = Number.isFinite(liftPx) ? liftPx : DEFAULT_TOSS_LIFT_PX;
  const safeScale =
    Number.isFinite(initialScale) && initialScale > 0 ? initialScale : 1;

  const x = from.x + (to.x - from.x) * u;
  const yPeak = Math.min(from.y, to.y) - safeLift;
  const y = sampleQuadraticBezier(from.y, yPeak, to.y, u);
  const rotateDeg = TOSS_ROTATE_TOTAL_DEG * u;
  const scale = safeScale * (1 - (1 - TOSS_END_SCALE_RATIO) * u);
  const opacity = u <= 0.8 ? 1 : clamp(1 - ((u - 0.8) / 0.2) * 0.85, 0.15, 1);

  return {
    x,
    y,
    scale,
    rotateDeg,
    opacity,
  };
}

function getElementBox(el: HTMLElement): {
  left: number;
  top: number;
  width: number;
  height: number;
} {
  if (typeof el.getBoundingClientRect === "function") {
    const rect = el.getBoundingClientRect();
    const width =
      Number.isFinite(rect.width) && rect.width > 0
        ? rect.width
        : DEFAULT_FALLBACK_WIDTH;
    const height =
      Number.isFinite(rect.height) && rect.height > 0
        ? rect.height
        : DEFAULT_FALLBACK_HEIGHT;
    const left = Number.isFinite(rect.left) ? rect.left : 0;
    const top = Number.isFinite(rect.top) ? rect.top : 0;
    return { left, top, width, height };
  }
  return {
    left: 0,
    top: 0,
    width: DEFAULT_FALLBACK_WIDTH,
    height: DEFAULT_FALLBACK_HEIGHT,
  };
}

function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  source: string
): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) {
    throw new Error("Failed to create WebGL2 shader");
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader) ?? "Shader compile error";
    gl.deleteShader(shader);
    throw new Error(info);
  }
  return shader;
}

function rasterizeReceiptToCanvas(
  el: HTMLElement,
  doc: Document,
  width: number,
  height: number,
  dpr: number
): HTMLCanvasElement | null {
  if (typeof doc.createElement !== "function") {
    return null;
  }
  const offscreen = doc.createElement("canvas");
  offscreen.width = Math.max(1, Math.ceil(width * dpr));
  offscreen.height = Math.max(1, Math.ceil(height * dpr));
  const ctx =
    typeof offscreen.getContext === "function"
      ? offscreen.getContext("2d")
      : null;
  if (!ctx) {
    return null;
  }

  ctx.scale(dpr, dpr);

  let paperBg = "";
  let paperInk = "";
  if (typeof globalThis.getComputedStyle === "function") {
    try {
      const cs = globalThis.getComputedStyle(el);
      paperBg = cs.getPropertyValue("--paper-bg").trim();
      paperInk = cs.getPropertyValue("--paper-ink").trim();
    } catch {
      // mock / 非标准元素回退默认暖黄纸色
    }
  }

  if (paperBg.length > 0) {
    ctx.fillStyle = paperBg;
    ctx.fillRect(0, 0, width, height);
    const shade = ctx.createLinearGradient(0, 0, 0, height);
    shade.addColorStop(0, "rgba(255, 255, 255, 0.14)");
    shade.addColorStop(0.65, "rgba(0, 0, 0, 0)");
    shade.addColorStop(1, "rgba(0, 0, 0, 0.05)");
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, width, height);
  } else {
    const grad = ctx.createLinearGradient(0, 0, 0, height);
    grad.addColorStop(0, "#fdfbf6");
    grad.addColorStop(0.65, "#f8f3e8");
    grad.addColorStop(1, "#f2ebdc");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
  }

  // 顶部压痕与模拟文字行，避免引入 html2canvas
  ctx.fillStyle = "rgba(30, 28, 18, 0.14)";
  ctx.fillRect(14, 14, Math.max(24, width - 28), 2);
  const textContent = (el.textContent ?? "").trim();
  const lines = textContent
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .slice(0, 8);
  ctx.fillStyle = paperInk.length > 0 ? paperInk : "#1e1c19";
  ctx.font = '12px "IBM Plex Mono", monospace';
  ctx.textBaseline = "top";
  let y = 24;
  for (const line of lines) {
    if (y > height - 18) {
      break;
    }
    ctx.fillText(line.slice(0, 32), 14, y, Math.max(24, width - 28));
    y += 16;
  }

  return offscreen;
}

function scheduleRaf(cb: (now: number) => void): number {
  if (typeof globalThis.requestAnimationFrame === "function") {
    return globalThis.requestAnimationFrame(cb);
  }
  return Number(
    setTimeout(() => {
      const now =
        typeof performance !== "undefined" && typeof performance.now === "function"
          ? performance.now()
          : Date.now();
      cb(now);
    }, 16)
  );
}

function cancelRaf(id: number): void {
  if (typeof globalThis.cancelAnimationFrame === "function") {
    globalThis.cancelAnimationFrame(id);
    return;
  }
  clearTimeout(id);
}

async function runWebGL2Crumple(
  el: HTMLElement,
  durationMs: number,
  targetDiameterPx: number,
  random: () => number,
  onFrame?: (progress: number) => void,
  signal?: AbortSignal
): Promise<boolean> {
  if (signal?.aborted) {
    return false;
  }

  const doc = el.ownerDocument ?? (typeof document !== "undefined" ? document : null);
  if (!doc || typeof doc.createElement !== "function") {
    return false;
  }

  const canvas = doc.createElement("canvas");
  if (!canvas || typeof canvas.getContext !== "function") {
    return false;
  }

  let gl: WebGL2RenderingContext | null = null;
  try {
    gl = canvas.getContext("webgl2", {
      premultipliedAlpha: true,
      antialias: true,
      alpha: true,
    }) as WebGL2RenderingContext | null;
  } catch {
    return false;
  }
  if (!gl) {
    return false;
  }

  const box = getElementBox(el);
  const dpr =
    typeof window !== "undefined" && Number.isFinite(window.devicePixelRatio) && window.devicePixelRatio > 0
      ? window.devicePixelRatio
      : 1;
  const stageSize = Math.ceil(Math.max(box.width, box.height) * 1.6);
  canvas.width = Math.max(1, Math.ceil(stageSize * dpr));
  canvas.height = Math.max(1, Math.ceil(stageSize * dpr));

  if (canvas.style) {
    Object.assign(canvas.style, {
      position: "fixed",
      width: `${stageSize}px`,
      height: `${stageSize}px`,
      pointerEvents: "none",
      zIndex: "60",
      left: `${box.left + box.width / 2 - stageSize / 2}px`,
      top: `${box.top + box.height / 2 - stageSize / 2}px`,
      filter: "drop-shadow(0 10px 14px rgba(30,20,8,.26))",
    });
  }

  let vs: WebGLShader | null = null;
  let fs: WebGLShader | null = null;
  let prog: WebGLProgram | null = null;
  let buf: WebGLBuffer | null = null;
  let tex: WebGLTexture | null = null;
  let raster: HTMLCanvasElement | null = null;
  let rafId: number | null = null;
  let contextLost = false;
  let resolveFrame: (() => void) | null = null;
  let rejectFrame: ((err: Error) => void) | null = null;
  const prevVisibility = el.style ? el.style.visibility : "";

  const stopRaf = () => {
    if (rafId !== null) {
      cancelRaf(rafId);
      rafId = null;
    }
  };

  const handleContextLost = (event: Event) => {
    contextLost = true;
    if (typeof event.preventDefault === "function") {
      event.preventDefault();
    }
    stopRaf();
    if (rejectFrame) {
      const rej = rejectFrame;
      rejectFrame = null;
      resolveFrame = null;
      rej(new Error("WebGL2 context lost"));
    }
  };

  const handleAbort = () => {
    stopRaf();
    if (resolveFrame) {
      const res = resolveFrame;
      resolveFrame = null;
      rejectFrame = null;
      res();
    }
  };

  if (typeof canvas.addEventListener === "function") {
    canvas.addEventListener("webglcontextlost", handleContextLost);
  }
  if (signal && typeof signal.addEventListener === "function") {
    signal.addEventListener("abort", handleAbort, { once: true });
  }

  try {
    vs = compileShader(gl, gl.VERTEX_SHADER, CRUMPLE_VS);
    fs = compileShader(gl, gl.FRAGMENT_SHADER, CRUMPLE_FS);
    prog = gl.createProgram();
    if (!prog) {
      throw new Error("Failed to create WebGL2 program");
    }
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(prog) ?? "Program link error");
    }
    gl.useProgram(prog);

    const nx = 96;
    const ny = Math.max(32, Math.round((nx * box.height) / Math.max(1, box.width)));
    const uv = new Float32Array(nx * ny * 12);
    let offset = 0;
    for (let j = 0; j < ny; j += 1) {
      for (let i = 0; i < nx; i += 1) {
        const u0 = i / nx;
        const u1 = (i + 1) / nx;
        const v0 = j / ny;
        const v1 = (j + 1) / ny;
        uv.set([u0, v0, u1, v0, u0, v1, u1, v0, u1, v1, u0, v1], offset);
        offset += 12;
      }
    }

    buf = gl.createBuffer();
    if (!buf) {
      throw new Error("Failed to create WebGL2 buffer");
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, uv, gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, "aUV");
    if (loc >= 0) {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    }

    tex = gl.createTexture();
    if (!tex) {
      throw new Error("Failed to create WebGL2 texture");
    }
    gl.bindTexture(gl.TEXTURE_2D, tex);
    raster = rasterizeReceiptToCanvas(el, doc, box.width, box.height, dpr);
    if (raster) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, raster);
    } else {
      const warmPixel = new Uint8Array([244, 235, 217, 255]);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        1,
        1,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        warmPixel
      );
    }
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    const uniform = (name: string) => gl.getUniformLocation(prog!, name);
    gl.uniform2f(uniform("uSize"), box.width, box.height);
    gl.uniform1f(uniform("uR"), targetDiameterPx / 2);
    gl.uniform1f(uniform("uSeed"), safeRandom(random) * 50);
    gl.uniform1f(uniform("uSpin"), (safeRandom(random) * 2 - 1) * 1.1);
    gl.uniform1i(uniform("uTex"), 0);

    const focal = 900 / (stageSize / 2);
    const near = 100;
    const far = 3000;
    gl.uniformMatrix4fv(
      uniform("uProj"),
      false,
      new Float32Array([
        focal,
        0,
        0,
        0,
        0,
        focal,
        0,
        0,
        0,
        0,
        (far + near) / (near - far),
        -1,
        0,
        0,
        (2 * far * near) / (near - far),
        0,
      ])
    );

    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.enable(gl.DEPTH_TEST);
    gl.clearColor(0, 0, 0, 0);

    if (doc.body && typeof doc.body.appendChild === "function") {
      doc.body.appendChild(canvas);
    }
    if (el.style) {
      el.style.visibility = "hidden";
    }

    const uT = uniform("uT");
    const uPulse = uniform("uPulse");
    const vertexCount = uv.length / 2;
    const safeDuration = Math.max(0, durationMs);

    if (signal?.aborted) {
      return false;
    }

    if (safeDuration === 0 || typeof globalThis.requestAnimationFrame !== "function") {
      if (contextLost || (typeof gl.isContextLost === "function" && gl.isContextLost())) {
        throw new Error("WebGL2 context lost");
      }
      gl.uniform1f(uT, 1);
      gl.uniform1f(uPulse, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLES, 0, vertexCount);
      onFrame?.(1);
    } else {
      await new Promise<void>((resolve, reject) => {
        resolveFrame = resolve;
        rejectFrame = reject;
        const start =
          typeof performance !== "undefined" && typeof performance.now === "function"
            ? performance.now()
            : Date.now();
        const step = (now: number) => {
          rafId = null;
          if (signal?.aborted) {
            resolveFrame = null;
            rejectFrame = null;
            resolve();
            return;
          }
          if (contextLost || (typeof gl?.isContextLost === "function" && gl.isContextLost())) {
            resolveFrame = null;
            rejectFrame = null;
            reject(new Error("WebGL2 context lost"));
            return;
          }
          try {
            const elapsed = Math.max(0, now - start);
            const progress = Math.min(1, elapsed / safeDuration);
            gl!.uniform1f(uT, squeezeCurve(progress));
            gl!.uniform1f(
              uPulse,
              progress > 0.85
                ? Math.sin(((progress - 0.85) / 0.15) * Math.PI) * 0.05
                : 0
            );
            gl!.clear(gl!.COLOR_BUFFER_BIT | gl!.DEPTH_BUFFER_BIT);
            gl!.drawArrays(gl!.TRIANGLES, 0, vertexCount);
            onFrame?.(progress);
            if (signal?.aborted) {
              resolveFrame = null;
              rejectFrame = null;
              resolve();
              return;
            }
            if (progress < 1) {
              rafId = scheduleRaf(step);
            } else {
              resolveFrame = null;
              rejectFrame = null;
              resolve();
            }
          } catch (err) {
            resolveFrame = null;
            rejectFrame = null;
            reject(err instanceof Error ? err : new Error(String(err)));
          }
        };
        rafId = scheduleRaf(step);
      });
    }

    if (signal?.aborted) {
      return false;
    }

    return true;
  } catch {
    return false;
  } finally {
    if (rafId !== null) {
      cancelRaf(rafId);
      rafId = null;
    }
    resolveFrame = null;
    rejectFrame = null;
    if (signal && typeof signal.removeEventListener === "function") {
      signal.removeEventListener("abort", handleAbort);
    }
    if (typeof canvas.removeEventListener === "function") {
      canvas.removeEventListener("webglcontextlost", handleContextLost);
    }
    if (el.style) {
      el.style.visibility = prevVisibility;
    }
    try {
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      gl.useProgram(null);
      if (tex) {
        gl.deleteTexture(tex);
      }
      if (buf) {
        gl.deleteBuffer(buf);
      }
      if (vs) {
        gl.deleteShader(vs);
      }
      if (fs) {
        gl.deleteShader(fs);
      }
      if (prog) {
        gl.deleteProgram(prog);
      }
      if (typeof gl.getExtension === "function") {
        const loseExt = gl.getExtension("WEBGL_lose_context") as {
          loseContext?: () => void;
        } | null;
        loseExt?.loseContext?.();
      }
    } catch {
      // 忽略上下文已丢失时的清理异常
    }
    if (raster) {
      raster.width = 0;
      raster.height = 0;
    }
    canvas.width = 0;
    canvas.height = 0;
    if (typeof canvas.remove === "function") {
      canvas.remove();
    } else if (canvas.parentNode && typeof canvas.parentNode.removeChild === "function") {
      canvas.parentNode.removeChild(canvas);
    }
  }
}

function ensureCreaseLayer(el: HTMLElement, creaseSeed: string): void {
  const doc = el.ownerDocument ?? (typeof document !== "undefined" ? document : null);
  let creaseEl =
    typeof el.querySelector === "function"
      ? (el.querySelector(".crease-layer") as HTMLElement | null)
      : null;

  if (
    !creaseEl &&
    doc &&
    typeof doc.createElement === "function" &&
    typeof el.appendChild === "function"
  ) {
    creaseEl = doc.createElement("div");
    creaseEl.className = "crease-layer";
    creaseEl.setAttribute("aria-hidden", "true");
    el.appendChild(creaseEl);
  }
  if (creaseEl && creaseEl.style) {
    creaseEl.style.backgroundImage = creaseSeed;
  }
}

async function playPolygon36Crumple(
  el: HTMLElement,
  durationMs: number,
  creaseSeed: string,
  finalScale: number,
  random: () => number,
  onFrame?: (progress: number) => void,
  signal?: AbortSignal
): Promise<void> {
  if (signal?.aborted) {
    return;
  }

  const box = getElementBox(el);
  const rPts = rectPoints(box.width, box.height, CRUMPLE_POLYGON_VERTICES);
  const bPts = ballPoints(box.width, box.height, CRUMPLE_POLYGON_VERTICES, 0.16, random);
  const mPts = interpolateMidPoints(rPts, bPts, box.width, box.height, random);

  ensureCreaseLayer(el, creaseSeed);

  const sign = safeRandom(random) < 0.5 ? -1 : 1;
  const rotateDeg = sign * (22 + safeRandom(random) * 20);
  const midScale = (1 + finalScale) * 0.54;
  const startClip = toCssPolygon(rPts);
  const midClip = toCssPolygon(mPts);
  const endClip = toCssPolygon(bPts);

  const keyframes: Keyframe[] = [
    {
      offset: 0,
      clipPath: startClip,
      transform: "scale(1) rotate(0deg)",
      filter: "brightness(1)",
    },
    {
      offset: 0.52,
      clipPath: midClip,
      transform: `scale(${midScale.toFixed(3)}) rotate(${(rotateDeg * 0.55).toFixed(2)}deg)`,
      filter: "brightness(0.96)",
    },
    {
      offset: 1,
      clipPath: endClip,
      transform: `scale(${finalScale.toFixed(3)}) rotate(${rotateDeg.toFixed(2)}deg)`,
      filter: "brightness(0.92)",
    },
  ];

  onFrame?.(0);

  if (typeof el.animate === "function") {
    const anim = el.animate(keyframes, {
      duration: Math.max(0, durationMs),
      easing: "cubic-bezier(.45,.05,.3,1)",
      fill: "forwards",
    });
    const handleAbort = () => {
      try {
        if (anim && typeof anim.cancel === "function") {
          anim.cancel();
        }
      } catch {
        // 忽略取消异常
      }
    };
    if (signal && typeof signal.addEventListener === "function") {
      signal.addEventListener("abort", handleAbort, { once: true });
    }
    try {
      if (signal?.aborted) {
        handleAbort();
        return;
      }
      if (anim && anim.finished && typeof anim.finished.then === "function") {
        try {
          await anim.finished;
        } catch {
          // 动画被中止时静默收口
        }
      }
    } finally {
      if (signal && typeof signal.removeEventListener === "function") {
        signal.removeEventListener("abort", handleAbort);
      }
    }
  }

  if (signal?.aborted) {
    return;
  }

  if (el.style) {
    el.style.clipPath = endClip;
    el.style.transform = `scale(${finalScale.toFixed(3)}) rotate(${rotateDeg.toFixed(2)}deg)`;
    el.style.filter = "brightness(0.92)";
  }
  onFrame?.(1);
}

/**
 * 双模揉纸团引擎：
 * 1. 首选 WebGL2 Ridged-FBM 曲面揉纸（finally 中显式释放纹理/VBO/Shader/Program 并移除 canvas）；
 * 2. WebGL2 不可用、渲染报错或上下文丢失时无缝降级至 36 顶点极角对齐 clip-path 多边形。
 */
export async function runCrumpleAnimation(
  el: HTMLElement,
  opts: CrumpleOptions = {}
): Promise<CrumpleResult> {
  const durationMs = opts.durationMs ?? CRUMPLE_DURATION_MS;
  const targetDiameterPx = opts.targetDiameterPx ?? CRUMPLE_TARGET_DIAMETER_PX;
  const preferWebGL2 = opts.preferWebGL2 ?? true;
  const random = opts.random ?? Math.random;
  const signal = opts.signal;

  const creaseSeed = makeCreaseBackground(16, random);
  const box = getElementBox(el);
  const minDim = Math.max(1, Math.min(box.width, box.height));
  const finalScale = clamp(targetDiameterPx / minDim, 0.1, 1);

  if (signal?.aborted) {
    return {
      mode: "polygon36",
      creaseSeed,
      finalScale,
    };
  }

  if (preferWebGL2) {
    const ok = await runWebGL2Crumple(
      el,
      durationMs,
      targetDiameterPx,
      random,
      opts.onFrame,
      signal
    );
    if (signal?.aborted) {
      return {
        mode: "webgl2",
        creaseSeed,
        finalScale,
      };
    }
    if (ok) {
      // WebGL2 canvas 卸载后将原 DOM 定格为 50px 纸团静态终态，确保与 Step 4 高抛无缝衔接
      ensureCreaseLayer(el, creaseSeed);
      const bPts = ballPoints(
        box.width,
        box.height,
        CRUMPLE_POLYGON_VERTICES,
        0.16,
        random
      );
      if (el.style) {
        el.style.clipPath = toCssPolygon(bPts);
        el.style.transform = `scale(${finalScale.toFixed(3)})`;
        el.style.filter = "brightness(0.92)";
      }
      return {
        mode: "webgl2",
        creaseSeed,
        finalScale,
      };
    }
  }

  if (signal?.aborted) {
    return {
      mode: "polygon36",
      creaseSeed,
      finalScale,
    };
  }

  await playPolygon36Crumple(
    el,
    durationMs,
    creaseSeed,
    finalScale,
    random,
    opts.onFrame,
    signal
  );
  return {
    mode: "polygon36",
    creaseSeed,
    finalScale,
  };
}

/**
 * 纸团二次贝塞尔高抛飞向目标元素（默认 440ms，抬升 40px，空中翻滚 270deg，缩放至 0.35）。
 */
export async function animateTossToTarget(
  el: HTMLElement,
  targetEl: HTMLElement,
  opts: TossOptions = {}
): Promise<void> {
  const signal = opts.signal;
  if (signal?.aborted) {
    return;
  }

  const durationMs = opts.durationMs ?? TOSS_FLIGHT_DURATION_MS;
  const liftPx = opts.liftPx ?? DEFAULT_TOSS_LIFT_PX;
  const initialScale = opts.initialScale ?? 1;

  const fromBox = getElementBox(el);
  const toBox = getElementBox(targetEl);
  const from: ScreenPoint = {
    x: fromBox.left + fromBox.width / 2,
    y: fromBox.top + fromBox.height / 2,
  };
  const to: ScreenPoint = {
    x: toBox.left + toBox.width / 2,
    y: toBox.top + toBox.height / 2,
  };

  const applyPose = (pose: FlightPose, progress: number) => {
    const dx = pose.x - from.x;
    const dy = pose.y - from.y;
    if (el.style) {
      el.style.transform = `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0) rotate(${pose.rotateDeg.toFixed(2)}deg) scale(${pose.scale.toFixed(3)})`;
      el.style.opacity = pose.opacity.toFixed(3);
    }
    opts.onFrame?.(pose, progress);
  };

  const safeDuration = Math.max(0, durationMs);
  if (
    safeDuration === 0 ||
    typeof globalThis.requestAnimationFrame !== "function"
  ) {
    applyPose(sampleCrumpleTossPose(from, to, 0, liftPx, initialScale), 0);
    if (signal?.aborted) {
      return;
    }
    applyPose(sampleCrumpleTossPose(from, to, 0.5, liftPx, initialScale), 0.5);
    if (signal?.aborted) {
      return;
    }
    applyPose(sampleCrumpleTossPose(from, to, 1, liftPx, initialScale), 1);
    return;
  }

  await new Promise<void>((resolve, reject) => {
    let rafId: number | null = null;
    const start =
      typeof performance !== "undefined" && typeof performance.now === "function"
        ? performance.now()
        : Date.now();

    const cleanup = () => {
      if (rafId !== null) {
        cancelRaf(rafId);
        rafId = null;
      }
      if (signal && typeof signal.removeEventListener === "function") {
        signal.removeEventListener("abort", handleAbort);
      }
    };

    const handleAbort = () => {
      cleanup();
      resolve();
    };

    if (signal && typeof signal.addEventListener === "function") {
      signal.addEventListener("abort", handleAbort, { once: true });
    }

    const step = (now: number) => {
      rafId = null;
      if (signal?.aborted) {
        cleanup();
        resolve();
        return;
      }
      try {
        const elapsed = Math.max(0, now - start);
        const progress = Math.min(1, elapsed / safeDuration);
        const pose = sampleCrumpleTossPose(from, to, progress, liftPx, initialScale);
        applyPose(pose, progress);
        if (signal?.aborted) {
          cleanup();
          resolve();
          return;
        }
        if (progress < 1) {
          rafId = scheduleRaf(step);
        } else {
          cleanup();
          resolve();
        }
      } catch (err) {
        cleanup();
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    };

    rafId = scheduleRaf(step);
  });
}

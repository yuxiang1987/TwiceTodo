#!/usr/bin/env node
/**
 * Generate TwiceTodo v8 dynamic "张弛有度" stereo WAV master (24.0s = 720f @ 30fps):
 *   - 0.0–2.0s  (0..60):   SILENCE + deep PBT mechanical Alt double-tap (15, 24) + soft 啵
 *   - 2.0–6.0s  (60..180): ORIGINAL type.mp3 typewriter bursts + acoustic Stomp & Clap ONLY (no bass)
 *   - 6.0–6.9s  (180..206): MUSIC CUT + airy stereo 嗖——! (time flies out)
 *   - 6.9–8.9s  (206..266): Punchy Funky Slap Bass + groove drop (due reminder)
 *   - 8.9–10.6s (266..318): QUIET AIR + ORIGINAL type.mp3 typewriter bursts (Notes input)
 *   - 10.6–15.1s(318..454): FULL ENERGY Stomp & Clap + Funky Slap Bass + stereo 嗖嗖 (fisheye vortex)
 *   - 15.1–20.0s(454..600): SILENCE (calm after storm!) + 5 LOUD JUICY 啵啵 on GitHub milestones
 *   - 20.0–24.0s(600..720): SILENCE + tiny flip 嗖 + deep PBT mechanical Alt double-tap + clean resolve
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const AUDIO_DIR = path.resolve(__dirname, '../public/audio');
const OUT_PATH = path.join(AUDIO_DIR, 'v8-dynamic-master.wav');

const SR = 44100;
const FPS = 30;
const TOTAL_FRAMES = 720; // 24.0 s
const TOTAL_SAMPLES = Math.round((TOTAL_FRAMES / FPS) * SR);
const f2s = (f) => Math.round((f / FPS) * SR);

const musicL = new Float64Array(TOTAL_SAMPLES);
const musicR = new Float64Array(TOTAL_SAMPLES);
const sfxL = new Float64Array(TOTAL_SAMPLES);
const sfxR = new Float64Array(TOTAL_SAMPLES);

let seed = 0x20261221;
const rand = () => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return ((seed >>> 0) / 0xffffffff) * 2 - 1;
};

const add = (bL, bR, i, l, r) => {
  if (i >= 0 && i < TOTAL_SAMPLES) {
    bL[i] += l;
    bR[i] += r;
  }
};

/** Decode an existing MP3/WAV asset into mono Float32Array at 44.1 kHz */
const sampleCache = new Map();
function loadSample(filename) {
  if (sampleCache.has(filename)) return sampleCache.get(filename);
  const full = path.join(AUDIO_DIR, filename);
  const raw = execFileSync(
    'ffmpeg',
    ['-v', 'error', '-i', full, '-ac', '1', '-ar', String(SR), '-f', 'f32le', '-'],
    { maxBuffer: 10e6 },
  );
  const arr = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
  sampleCache.set(filename, arr);
  return arr;
}

/** Single crisp, trimmed mechanical keyboard "哒" (exact first 65ms of type.mp3 + crisp keycap transient, identical every time!) */
function singleKeyDa(frame, gain = 1.35) {
  const arr = loadSample('type.mp3');
  const s0 = f2s(frame);
  const maxLen = Math.min(arr.length, Math.round(0.068 * SR));
  for (let i = 0; i < maxLen && s0 + i < TOTAL_SAMPLES; i++) {
    const u = i / maxLen;
    const env = u > 0.72 ? (1 - u) / 0.28 : 1.0;
    const v = arr[i] * env * gain;
    add(sfxL, sfxR, s0 + i, v, v);
  }
}

/** Play a decoded SFX sample with playback rate & stereo pan */
function playSample(filename, frame, gain = 0.7, rate = 1.0, pan = 0) {
  const arr = loadSample(filename);
  const s0 = f2s(frame);
  const outLen = Math.floor(arr.length / rate);
  const gl = gain * (1 - Math.max(0, pan));
  const gr = gain * (1 + Math.min(0, pan));
  for (let i = 0; i < outLen && s0 + i < TOTAL_SAMPLES; i++) {
    const pos = i * rate;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const v = arr[idx] * (1 - frac) + (arr[idx + 1] ?? 0) * frac;
    add(sfxL, sfxR, s0 + i, v * gl, v * gr);
  }
}

// =========================================================================
// 1. REALISTIC STOMP & CLAP + FUNKY SLAP BASS (inspired by video-1 (1).mp4)
// =========================================================================

/** Warm acoustic studio stomp/kick */
function stomp(frame, gain = 0.72) {
  const s0 = f2s(frame);
  const len = Math.round(0.24 * SR);
  let ph = 0;
  let lp = 0;
  for (let i = 0; i < len && s0 + i < TOTAL_SAMPLES; i++) {
    const t = i / SR;
    const freq = 48 + 112 * Math.exp(-t * 48);
    ph += (2 * Math.PI * freq) / SR;
    lp += 0.12 * (rand() - lp);
    const body = Math.sin(ph) * Math.exp(-t * 17) * 0.88;
    const wood = lp * Math.exp(-t * 42) * 0.55;
    const v = Math.tanh((body + wood) * 1.25) * (1 - Math.exp(-t * 800)) * gain;
    add(musicL, musicR, s0 + i, v, v);
  }
}

/** Realistic 7-person layered stereo acoustic handclap */
function groupClap(frame, gain = 0.66) {
  const s0 = f2s(frame);
  const offsetsMs = [0, 4.5, 9.2, 13.8, 17.5, 22.0, 26.4];
  const pans = [-0.55, 0.48, -0.22, 0.62, -0.40, 0.18, 0.0];
  const freqs = [1080, 1290, 960, 1480, 1180, 1620, 1340];

  for (let p = 0; p < offsetsMs.length; p++) {
    const ps = s0 + Math.round((offsetsMs[p] / 1000) * SR);
    const len = Math.round(0.085 * SR);
    const gl = (gain / Math.sqrt(offsetsMs.length)) * (1 - Math.max(0, pans[p]));
    const gr = (gain / Math.sqrt(offsetsMs.length)) * (1 + Math.min(0, pans[p]));
    const fc = freqs[p] / SR;
    let y1 = 0;
    let y2 = 0;
    const r = 0.84;
    const a1 = -2 * r * Math.cos(2 * Math.PI * fc);
    const a2 = r * r;
    for (let i = 0; i < len && ps + i < TOTAL_SAMPLES; i++) {
      const t = i / SR;
      const x = rand() * Math.exp(-t * (55 + p * 6));
      const y = x - a1 * y1 - a2 * y2;
      y2 = y1;
      y1 = y;
      add(musicL, musicR, ps + i, y * gl * 0.42, y * gr * 0.42);
    }
  }
}

/** Bouncy Funky Slap Bass (FM thumb slap transient + rubbery resonant body) */
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
function slapBass(frame, lenFrames, midi, gain = 0.48, pop = false) {
  const s0 = f2s(frame);
  const len = Math.round((lenFrames / FPS) * SR);
  const freq = mtof(midi);
  let ph = 0;
  let modPh = 0;
  for (let i = 0; i < len && s0 + i < TOTAL_SAMPLES; i++) {
    const t = i / SR;
    const dur = len / SR;
    ph += (2 * Math.PI * freq) / SR;
    modPh += (2 * Math.PI * freq * (pop ? 3.0 : 2.0)) / SR;
    const slapEnv = Math.exp(-t * (pop ? 36 : 48));
    const bodyEnv = Math.min(1, t / 0.006) * Math.exp(-t * (pop ? 7.5 : 5.2));
    const rel = t > dur - 0.025 ? Math.max(0, (dur - t) / 0.025) : 1;
    const modIndex = (pop ? 3.8 : 2.2) * slapEnv;
    const fm = Math.sin(ph + modIndex * Math.sin(modPh));
    const sub = Math.sin(ph) * 0.55;
    const v = Math.tanh((fm * 0.65 + sub) * 1.4) * bodyEnv * rel * gain;
    add(musicL, musicR, s0 + i, v, v);
  }
}

/** Tight disco-funk closed hi-hat */
function funkHat(frame, gain = 0.16, open = false, pan = 0) {
  const s0 = f2s(frame);
  const len = Math.round((open ? 0.10 : 0.028) * SR);
  const gl = gain * (1 - Math.max(0, pan));
  const gr = gain * (1 + Math.min(0, pan));
  let hp = 0;
  let prev = 0;
  for (let i = 0; i < len && s0 + i < TOTAL_SAMPLES; i++) {
    const t = i / SR;
    const n = rand();
    hp = 0.93 * (hp + n - prev);
    prev = n;
    const v = hp * Math.exp(-t * (open ? 32 : 120));
    add(musicL, musicR, s0 + i, v * gl, v * gr);
  }
}

// =========================================================================
// 2. DISTINCT SFX VOICES
// =========================================================================

/** Authentic crisp DSLR camera-shutter "咔—嚓!" SFX (mirror-up clack + bright airy second curtain) */
function cameraShutter(frame, gain = 1.25) {
  const s0 = f2s(frame);
  // Curtain 1: sharp metallic "咔" (mirror-up body + crisp mid-high mechanical snap)
  let hp1 = 0;
  let prev1 = 0;
  let ph1 = 0;
  const len1 = Math.round(0.055 * SR);
  for (let i = 0; i < len1 && s0 + i < TOTAL_SAMPLES; i++) {
    const t = i / SR;
    const n = rand();
    hp1 = 0.80 * (hp1 + n - prev1);
    prev1 = n;
    const bf = 120 + 260 * Math.exp(-t * 140);
    ph1 += (2 * Math.PI * bf) / SR;
    const latch = (hp1 * 0.85 + Math.sin(2 * Math.PI * 3100 * t) * 0.35) * Math.exp(-t * 190);
    const body = Math.sin(ph1) * Math.exp(-t * 110) * 0.55;
    const v = Math.tanh((latch + body) * 2.0) * (1 - Math.exp(-t * 5000)) * gain;
    add(sfxL, sfxR, s0 + i, v, v);
  }
  // Curtain 2: 76ms later, bright airy crisp "嚓" (second curtain slap + metallic spring)
  const s1 = s0 + Math.round(0.076 * SR);
  let hp2 = 0;
  let prev2 = 0;
  const len2 = Math.round(0.072 * SR);
  for (let i = 0; i < len2 && s1 + i < TOTAL_SAMPLES; i++) {
    const t = i / SR;
    const n = rand();
    hp2 = 0.88 * (hp2 + n - prev2);
    prev2 = n;
    const hiss = hp2 * Math.exp(-t * 95) * 0.95;
    const ping = (Math.sin(2 * Math.PI * 4400 * t) * 0.3 + Math.sin(2 * Math.PI * 6800 * t) * 0.2) * Math.exp(-t * 240);
    const v = Math.tanh((hiss + ping) * 1.9) * (1 - Math.exp(-t * 4500)) * gain * 0.92;
    add(sfxL, sfxR, s1 + i, v, v);
  }
}

/** Authentic crisp plastic desktop mouse microswitch click ("咔—哒": sharp press + 68ms release) */
function mouseClick(frame, gain = 1.0) {
  const microSwitch = (s0, fPeak, fBody, amp) => {
    const len = Math.round(0.028 * SR);
    let y1 = 0;
    let y2 = 0;
    const fc = fPeak / SR;
    const r = 0.72;
    const a1 = -2 * r * Math.cos(2 * Math.PI * fc);
    const a2 = r * r;
    for (let i = 0; i < len && s0 + i < TOTAL_SAMPLES; i++) {
      const t = i / SR;
      const noise = rand();
      const bp = noise - a1 * y1 - a2 * y2;
      y2 = y1;
      y1 = bp;
      const shell = Math.sin(2 * Math.PI * fBody * t) * Math.exp(-t * 320) * 0.45;
      const env = Math.exp(-t * 210) * (1 - Math.exp(-t * 3800));
      const v = Math.tanh((bp * 0.55 + shell) * 1.9) * env * amp;
      add(sfxL, sfxR, s0 + i, v, v);
    }
  };
  const sDown = f2s(frame);
  microSwitch(sDown, 2600, 1180, gain * 1.18); // crisp "咔" press
  microSwitch(sDown + Math.round(0.068 * SR), 3600, 1650, gain * 0.72); // crisp "哒" release
}

/** Deep PBT mechanical Alt key (distinct from light type.mp3!) */
function mechAltKey(frame, gain = 0.95, pitchScale = 1.0) {
  const s0 = f2s(frame);
  const len = Math.round(0.08 * SR);
  let ph = 0;
  let hp = 0;
  let prev = 0;
  for (let i = 0; i < len && s0 + i < TOTAL_SAMPLES; i++) {
    const t = i / SR;
    const fBody = (68 + 122 * Math.exp(-t * 92)) * pitchScale;
    ph += (2 * Math.PI * fBody) / SR;
    const n = rand();
    hp = 0.9 * (hp + n - prev);
    prev = n;
    const thock = Math.sin(ph) * Math.exp(-t * 58) * 0.85;
    const housing = Math.sin(2 * Math.PI * 320 * pitchScale * t) * Math.exp(-t * 115) * 0.36;
    const click = (Math.sin(2 * Math.PI * 2800 * t) * 0.4 + hp * 0.6) * Math.exp(-t * 600) * 0.48;
    const v = Math.tanh((thock + housing + click) * 1.38) * gain;
    add(sfxL, sfxR, s0 + i, v, v);
  }
  const s1 = s0 + Math.round(0.06 * SR);
  for (let i = 0; i < Math.round(0.03 * SR) && s1 + i < TOTAL_SAMPLES; i++) {
    const t = i / SR;
    const clack = (Math.sin(2 * Math.PI * 500 * pitchScale * t) * 0.55 + rand() * 0.2) * Math.exp(-t * 210) * gain * 0.26;
    add(sfxL, sfxR, s1 + i, clack, clack);
  }
}

/** LOUD, ROUND, JUICY "啵啵" bubble-pop! */
function juicyPop(frame, fStart = 240, fEnd = 740, gain = 0.86, pan = 0, durSec = 0.095) {
  const s0 = f2s(frame);
  const len = Math.round(durSec * SR);
  const gl = gain * (1 - Math.max(0, pan));
  const gr = gain * (1 + Math.min(0, pan));
  let ph = 0;
  for (let i = 0; i < len && s0 + i < TOTAL_SAMPLES; i++) {
    const t = i / SR;
    const u = t / durSec;
    // Fast juicy upward bend like a real droplet/bubble "bwoop!"
    const freq = fStart + (fEnd - fStart) * Math.pow(u, 0.55);
    ph += (2 * Math.PI * freq) / SR;
    const att = Math.min(1, t / 0.005);
    const dec = Math.exp(-u * 3.8) * (1 - u * 0.2);
    const v = (Math.sin(ph) * 0.92 + Math.sin(ph * 2) * 0.08 * Math.exp(-u * 4)) * att * dec;
    add(sfxL, sfxR, s0 + i, v * gl, v * gr);
  }
}

/** Double "啵啵!" */
function doubleJuicyPop(frame, lo = 260, hi = 780, gain = 0.82) {
  juicyPop(frame, lo, hi, gain * 0.88, -0.1, 0.072);
  juicyPop(frame + 3.0, lo * 1.28, hi * 1.32, gain, 0.12, 0.095);
}

/** Classic cartoon fast-forward / dizzy-spin zip SFX (accelerating warble + pitch-up flutter!) */
function cartoonFastSpin(startFrame, endFrame, gain = 0.78, fLo = 340, fHi = 2150, wobbleLo = 10, wobbleHi = 42) {
  const s0 = f2s(startFrame);
  const s1 = f2s(endFrame);
  const len = Math.max(1, s1 - s0);
  let carPh = 0;
  let modPh = 0;
  for (let i = 0; i < len && s0 + i < TOTAL_SAMPLES; i++) {
    const u = i / len;
    const t = i / SR;
    // Accelerating frequency sweep + fast cartoon tremolo/vibrato flutter
    const baseFreq = fLo + (fHi - fLo) * Math.pow(u, 1.45);
    const wobFreq = wobbleLo + (wobbleHi - wobbleLo) * Math.pow(u, 1.3);
    modPh += (2 * Math.PI * wobFreq) / SR;
    const wob = Math.sin(modPh);
    const instFreq = baseFreq * (1 + 0.22 * wob);
    carPh += (2 * Math.PI * instFreq) / SR;
    // Warm hollow triangle-ish + sine tone (sounds unmistakably like cartoon fast-forward / tape zip)
    const tri = (2 / Math.PI) * Math.asin(Math.sin(carPh));
    const tone = Math.sin(carPh) * 0.62 + tri * 0.38;
    const env = Math.min(1, t / 0.025) * Math.min(1, (1 - u) / 0.14) * (0.68 + 0.32 * Math.abs(wob));
    const pan = wob * 0.65;
    const gl = (1 - Math.max(0, pan)) * gain;
    const gr = (1 + Math.min(0, pan)) * gain;
    const v = tone * env * 0.62;
    add(sfxL, sfxR, s0 + i, v * gl, v * gr);
  }
}

/** Airy stereo panning "嗖嗖" wind-whip */
function whoosh(startFrame, endFrame, gain = 0.68, panFrom = -0.75, panTo = 0.75, bright = 1.0) {
  const s0 = f2s(startFrame);
  const s1 = f2s(endFrame);
  const len = Math.max(1, s1 - s0);
  let lp = 0;
  let hp = 0;
  let prev = 0;
  for (let i = 0; i < len && s0 + i < TOTAL_SAMPLES; i++) {
    const u = i / len;
    const shape = Math.pow(Math.sin(u * Math.PI), 1.3);
    const n = rand();
    hp = 0.89 * (hp + n - prev);
    prev = n;
    const cutoff = Math.min(0.66, (0.045 + 0.36 * Math.sin(u * Math.PI)) * bright);
    lp += cutoff * (hp - lp);
    const pan = panFrom + (panTo - panFrom) * u;
    const gl = (1 - Math.max(0, pan)) * gain;
    const gr = (1 + Math.min(0, pan)) * gain;
    const v = lp * shape * 1.9;
    add(sfxL, sfxR, s0 + i, v * gl, v * gr);
  }
}

function endingResolve(frame, gain = 0.82) {
  const s0 = f2s(frame);
  const len = Math.round(1.1 * SR);
  let ph = 0;
  for (let i = 0; i < len && s0 + i < TOTAL_SAMPLES; i++) {
    const t = i / SR;
    const freq = 46 + 64 * Math.exp(-t * 28);
    ph += (2 * Math.PI * freq) / SR;
    const thump = Math.tanh(Math.sin(ph) * 1.3) * Math.exp(-t * 5.2) * (1 - Math.exp(-t * 260)) * 0.85;
    const ping =
      (Math.sin(2 * Math.PI * 587.33 * t) * 0.65 + Math.sin(2 * Math.PI * 880 * t) * 0.35) *
      Math.exp(-t * 5.8) *
      Math.min(1, t / 0.005) *
      0.16;
    add(sfxL, sfxR, s0 + i, (thump + ping) * gain, (thump + ping) * gain);
  }
}

// =========================================================================
// 3. DYNAMIC "张弛有度" MUSIC ARRANGEMENT (NOT wall-to-wall!)
// =========================================================================

// ACT 1 (0..60): TOTAL SILENCE — pure tactile intro!

// ACT 2 (60..180): PURE STOMP & CLAP ONLY (like video-1 (1).mp4 00:02–00:06!)
for (let bar = 1; bar <= 2; bar++) {
  const b0 = bar * 60;
  stomp(b0 + 0, 0.56);
  groupClap(b0 + 15, 0.62);
  groupClap(b0 + 22.5, 0.38); // infectious syncopated clap-clap!
  stomp(b0 + 30, 0.60);
  groupClap(b0 + 45, 0.68);
  if (bar === 2) {
    // Quick clap fill into f=180 cut!
    groupClap(b0 + 52.5, 0.52);
  }
}

// ACT 3a (180..205): MUSIC CUT — pure air whoosh!

// ACT 3b (206..266): FUNKY SLAP BASS DROP (1 juicy bar on Due Reminder!)
function funkyBar(b0, energy = 1.0) {
  stomp(b0 + 0, 0.72 * energy);
  stomp(b0 + 22.5, 0.44 * energy);
  stomp(b0 + 30, 0.68 * energy);
  groupClap(b0 + 15, 0.60 * energy);
  groupClap(b0 + 45, 0.64 * energy);
  for (let s = 0; s < 8; s++) {
    funkHat(b0 + s * 7.5, (s % 2 === 1 ? 0.16 : 0.09) * energy, s === 7, s % 2 === 0 ? -0.25 : 0.25);
  }
  // Bouncy syncopated D-minor funky slap bassline!
  slapBass(b0 + 0, 10, 38, 0.48 * energy, false); // D2
  slapBass(b0 + 11.25, 7, 50, 0.40 * energy, true); // D3 pop!
  slapBass(b0 + 22.5, 9, 41, 0.44 * energy, false); // F2
  slapBass(b0 + 30, 9, 43, 0.46 * energy, false); // G2
  slapBass(b0 + 41.25, 7, 45, 0.42 * energy, true); // A2 pop!
  slapBass(b0 + 52.5, 7, 48, 0.40 * energy, true); // C3 pop!
}
funkyBar(206, 0.88);

// ACT 3c (266..318): QUIET AIR — only original typewriter SFX while typing Note!

// ACT 4 (318..454): FULL ENERGY FUNKY DROP for 3D Fisheye Vortex Storm!
funkyBar(318, 1.0);
funkyBar(378, 1.04);
// Punchy tail hit at 438
stomp(438, 0.72);
groupClap(445, 0.64);

// ACT 5 (454..600): TOTAL SILENCE — calm after storm! Pure juicy 啵啵 milestones!
// ACT 6 (600..720): TOTAL SILENCE — dramatic Alt double-tap + clean resolve!

// =========================================================================
// 4. SFX PLACEMENT (Real type.mp3 + juicy 啵啵 + stereo 嗖嗖 + deep Alt thock)
// =========================================================================

// Opening Alt double-tap: IDENTICAL crisp mechanical "哒 …… 哒" (0.40s gap: f=12, f=24!)
singleKeyDa(12, 1.45);
singleKeyDa(24, 1.45);
juicyPop(28, 240, 620, 0.50, 0, 0.08);

// Todo Markdown typing — ORIGINAL type.mp3 crisp typewriter bursts!
const typeBurst = (start, count) => {
  for (let i = 0; i < count; i++) {
    playSample('type.mp3', start + i * 2.8, 0.68, 0.94 + ((i * 3) % 5) * 0.035, (i % 2 === 0 ? -0.06 : 0.06));
  }
};
typeBurst(64, 4);
typeBurst(78, 4);
typeBurst(92, 3);
mouseClick(100, 0.95);

// Calendar reminder
playSample('space-tap.mp3', 120, 0.58, 1.08);
playSample('click-soft.mp3', 136, 0.60, 1.0);
playSample('click-soft.mp3', 148, 0.62, 1.12);
// Crisp typewriter Enter / Ctrl+Enter slam (layered enter.mp3 + type.mp3 + tactile thock)
playSample('enter.mp3', 172, 1.55, 0.96);
playSample('type.mp3', 172, 1.10, 0.86);
mechAltKey(172, 0.65, 1.06);

// Time-fly whip 嗖——! -> Due reminder landing
whoosh(180, 206, 0.74, -0.8, 0.8, 1.1);
doubleJuicyPop(206, 300, 820, 0.68);

// Complete -> Pure unmistakable "咔—哒" mouse click on 「完成」 (248) + celebratory 啵啵 (255)
mouseClick(248, 1.25);
doubleJuicyPop(255, 280, 760, 0.58);
playSample('click-soft.mp3', 268, 0.58, 1.2); // Shift+Tab
// Note typing — ORIGINAL type.mp3 crisp typewriter bursts!
typeBurst(282, 4);
typeBurst(294, 4);
playSample('enter.mp3', 308, 1.55, 0.98);
playSample('type.mp3', 308, 1.10, 0.88);
mechAltKey(308, 0.65, 1.08);

// 3D Fisheye Vortex — FORWARD showcase uses airy stereo "嗖嗖"!
whoosh(318, 340, 0.74, -0.85, 0.85, 1.15);
whoosh(325, 342, 0.40, 0.75, -0.75, 1.35);
whoosh(366, 378, 0.68, -0.75, 0.80, 1.28);
whoosh(394, 406, 0.68, 0.80, -0.75, 1.34);

// REVERSE hyper-speed tornado after last card (420..456) -> CARTOON fast-forward spin SFX!
cartoonFastSpin(420, 455, 0.94, 340, 2650, 14, 58);
const ffFrames = [421, 424.5, 427.5, 430, 432.5, 434.5, 436.5, 438, 439.5, 441, 442.5, 444, 445.5, 447, 448.5, 450, 451.5, 453];
ffFrames.forEach((ff, i) => {
  const r = 1.0 + i * 0.14;
  juicyPop(ff, 340 * r, 780 * r, 0.36 + i * 0.015, (i % 2 === 0 ? -0.45 : 0.45), 0.036);
});
whoosh(420, 454, 0.62, 0.85, -0.85, 1.75);

// Orb dash into GitHub timeline start 嗖!
whoosh(459, 473, 0.66, -0.75, 0.75, 1.3);

// 5 GitHub milestone flip-ups — LOUD, ROUND, UNMISTAKABLE "啵啵" in pure silence!
juicyPop(472, 220, 620, 0.90, -0.35, 0.095); // 12.09 啵!
juicyPop(488, 260, 710, 0.92, -0.18, 0.095); // 12.11 啵!
juicyPop(504, 300, 810, 0.94, 0.0, 0.095);   // 12.13 啵!
juicyPop(520, 350, 920, 0.96, 0.18, 0.095);  // 12.17 啵!
doubleJuicyPop(536, 340, 960, 0.98);         // 12.18 v1.1.1 啵啵!

// Full-screen soft oval eye-blink + camera-shutter flash (f=570.5 -> "咔—嚓!")
cameraShutter(570.5, 1.32);

// Hopping orb (2 silky playful hops: f=584, f=598) -> Magic starburst pop into Alt keycap (f=605)!
juicyPop(584, 240, 560, 0.72, 0, 0.085); // Hop 1 啵!
juicyPop(598, 310, 740, 0.78, 0, 0.09);  // Hop 2 啵!
doubleJuicyPop(605, 520, 1480, 0.76);    // Magic pop 叮啵!
playSample('success-chime.mp3', 605, 0.55, 1.32, 0);

// Ending — IDENTICAL crisp mechanical "哒 …… 哒" (same exact sound as opening! f=628, f=640!)
singleKeyDa(628, 1.45);
singleKeyDa(640, 1.45);
endingResolve(644, 0.82);

// =========================================================================
// 5. MIX & WRITE 16-BIT STEREO WAV
// =========================================================================
const lOut = new Float64Array(TOTAL_SAMPLES);
const rOut = new Float64Array(TOTAL_SAMPLES);
let peak = 0;
for (let i = 0; i < TOTAL_SAMPLES; i++) {
  // Clean dips on music bed around Ctrl+Enter (172), mouse click (248), and final tornado spin (422..456)
  const curF = (i / SR) * FPS;
  let clickDuck = 1.0;
  if (curF >= 240 && curF <= 259) clickDuck = 0.04;
  else if (curF >= 169 && curF <= 178) clickDuck = 0.25;
  else if (curF >= 420 && curF <= 456) clickDuck = 0.18;
  const l = Math.tanh((sfxL[i] + musicL[i] * 0.72 * clickDuck) * 1.08);
  const r = Math.tanh((sfxR[i] + musicR[i] * 0.72 * clickDuck) * 1.08);
  const fade = i > TOTAL_SAMPLES - f2s(10) ? (TOTAL_SAMPLES - i) / f2s(10) : 1;
  lOut[i] = l * fade;
  rOut[i] = r * fade;
  peak = Math.max(peak, Math.abs(lOut[i]), Math.abs(rOut[i]));
}
const norm = peak > 0 ? 0.86 / peak : 1;
const dataBytes = TOTAL_SAMPLES * 4;
const buf = Buffer.alloc(44 + dataBytes);
buf.write('RIFF', 0);
buf.writeUInt32LE(36 + dataBytes, 4);
buf.write('WAVE', 8);
buf.write('fmt ', 12);
buf.writeUInt32LE(16, 16);
buf.writeUInt16LE(1, 20);
buf.writeUInt16LE(2, 22);
buf.writeUInt32LE(SR, 24);
buf.writeUInt32LE(SR * 4, 28);
buf.writeUInt16LE(4, 32);
buf.writeUInt16LE(16, 34);
buf.write('data', 36);
buf.writeUInt32LE(dataBytes, 40);
for (let i = 0; i < TOTAL_SAMPLES; i++) {
  buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, lOut[i] * norm)) * 32767), 44 + i * 4);
  buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, rOut[i] * norm)) * 32767), 44 + i * 4 + 2);
}
fs.writeFileSync(OUT_PATH, buf);
console.log(`Generated v8-dynamic-master.wav (${(buf.length / 1024 / 1024).toFixed(2)} MB, norm=${norm.toFixed(3)})`);

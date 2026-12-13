import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const ROOT = path.resolve("E:/work/code/todolist/todolist");
const VIDEO_DIR = path.join(ROOT, "website", "video");
const FRAMES_DIR = path.join(VIDEO_DIR, "frames-v3");
const HTML_PATH = path.join(VIDEO_DIR, "twicetodo-promo-v3.html");
const BGM_WAV = path.join(VIDEO_DIR, "bgm-v3.wav");
const SILENT_MP4 = path.join(VIDEO_DIR, "promo-v3-silent.mp4");
const FINAL_MP4 = path.join(VIDEO_DIR, "TwiceTodo-Promo-v3.mp4");
const SFX_DIR = path.join(ROOT, ".agents", "skills", "huashu-design", "assets", "sfx");
const EDGE = fs.existsSync("C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe")
  ? "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"
  : "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe";

const FPS = 30;
const DURATION = 21.0;
const TOTAL_FRAMES = Math.round(FPS * DURATION);
const KEYFRAMES = new Map([
  [Math.round(1.92 * FPS), "kf-01-keycap-tap2.jpg"],
  [Math.round(3.60 * FPS), "kf-02-portal-speedlines.jpg"],
  [Math.round(6.48 * FPS), "kf-03-island-zoom-punch.jpg"],
  [Math.round(9.65 * FPS), "kf-04-blue-recurrence.jpg"],
  [Math.round(13.25 * FPS), "kf-05-inbox-rollover.jpg"],
  [Math.round(17.50 * FPS), "kf-06-rapid-montage.jpg"],
  [Math.round(19.80 * FPS), "kf-07-outro.jpg"],
]);

fs.mkdirSync(FRAMES_DIR, { recursive: true });
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "tt-edge-v3-"));
const PORT = 9341;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForWsUrl() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const list = await res.json();
      const page = list.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await sleep(200);
  }
  throw new Error("Timed out waiting for Edge CDP");
}

function createCdp(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let nextId = 1;
    const pending = new Map();
    ws.addEventListener("open", () => {
      resolve({
        send(method, params = {}) {
          const id = nextId++;
          return new Promise((res, rej) => {
            pending.set(id, { res, rej });
            ws.send(JSON.stringify({ id, method, params }));
          });
        },
        close() {
          ws.close();
        },
      });
    });
    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      }
    });
    ws.addEventListener("error", reject);
  });
}

async function main() {
  const fileUrl = "file:///" + HTML_PATH.replace(/\\/g, "/") + "?record=1";
  const edgeProc = spawn(
    EDGE,
    [
      "--headless=new",
      "--disable-gpu",
      "--hide-scrollbars",
      `--remote-debugging-port=${PORT}`,
      `--user-data-dir=${userDataDir}`,
      "--window-size=1920,1080",
      fileUrl,
    ],
    { stdio: "ignore" }
  );

  let cdp = null;
  try {
    const wsUrl = await waitForWsUrl();
    cdp = await createCdp(wsUrl);
    await cdp.send("Page.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1920,
      height: 1080,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await sleep(800);
    await cdp.send("Runtime.evaluate", {
      expression: `window.__recording = true; document.fonts.ready.then(() => window.__ready === true)`,
      awaitPromise: true,
    });

    const ff = spawn(
      "ffmpeg",
      [
        "-y",
        "-f", "image2pipe",
        "-vcodec", "mjpeg",
        "-r", String(FPS),
        "-i", "-",
        "-c:v", "libx264",
        "-pix_fmt", "yuv420p",
        "-preset", "fast",
        "-crf", "17",
        "-movflags", "+faststart",
        SILENT_MP4,
      ],
      { stdio: ["pipe", "ignore", "pipe"] }
    );

    let ffErr = "";
    ff.stderr.on("data", (d) => { ffErr += d.toString(); });

    const t0 = Date.now();
    for (let f = 0; f < TOTAL_FRAMES; f++) {
      const t = f / FPS;
      await cdp.send("Runtime.evaluate", {
        expression: `window.seekTo(${t.toFixed(4)}); true`,
      });
      const { data } = await cdp.send("Page.captureScreenshot", {
        format: "jpeg",
        quality: 92,
        fromSurface: true,
      });
      const buf = Buffer.from(data, "base64");
      if (KEYFRAMES.has(f)) {
        fs.writeFileSync(path.join(FRAMES_DIR, KEYFRAMES.get(f)), buf);
      }
      if (!ff.stdin.write(buf)) {
        await new Promise((r) => ff.stdin.once("drain", r));
      }
      if (f % 120 === 0) {
        console.log(`Rendered frame ${f}/${TOTAL_FRAMES} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
      }
    }
    ff.stdin.end();
    const exitCode = await new Promise((r) => ff.on("close", r));
    if (exitCode !== 0) throw new Error("ffmpeg silent render failed: " + ffErr.slice(-500));
    console.log(`Silent MP4 rendered in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  } finally {
    if (cdp) cdp.close();
    edgeProc.kill();
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }

  // 混音：128 BPM 立体声电子配乐 + 精准踩拍机械音效 / 甩镜 Whoosh / 清脆点击
  const cues = [
    { file: "ui/click.mp3", ms: 1406, vol: 1.0 },            // ALT ①
    { file: "ui/click.mp3", ms: 1875, vol: 1.1 },            // ALT ②
    { file: "transition/whoosh-fast.mp3", ms: 3580, vol: 0.78 },
    { file: "keyboard/type-fast.mp3", ms: 4250, vol: 0.65 },
    { file: "keyboard/type-fast.mp3", ms: 5200, vol: 0.60 },
    { file: "keyboard/enter.mp3", ms: 6562, vol: 0.90 },     // 撕票投递
    { file: "transition/whoosh-fast.mp3", ms: 7350, vol: 0.78 },
    { file: "ui/click-soft.mp3", ms: 8437, vol: 0.85 },      // 周一
    { file: "ui/click-soft.mp3", ms: 8906, vol: 0.88 },      // 周三
    { file: "ui/click-soft.mp3", ms: 9375, vol: 0.92 },      // 周五
    { file: "transition/whoosh-fast.mp3", ms: 11080, vol: 0.78 },
    { file: "feedback/notification-pop.mp3", ms: 11420, vol: 0.78 },
    { file: "feedback/success-chime.mp3", ms: 13125, vol: 0.88 },
    { file: "transition/whoosh-fast.mp3", ms: 14840, vol: 0.72 },
    { file: "ui/toggle-on.mp3", ms: 15468, vol: 0.70 },
    { file: "ui/toggle-on.mp3", ms: 15937, vol: 0.72 },
    { file: "ui/toggle-on.mp3", ms: 16406, vol: 0.75 },
    { file: "impact/logo-reveal.mp3", ms: 18750, vol: 0.92 },
  ];

  const args = ["-y", "-i", SILENT_MP4, "-i", BGM_WAV];
  for (const c of cues) {
    args.push("-i", path.join(SFX_DIR, c.file));
  }

  const filters = ["[1:a]volume=0.88[bgm]"];
  const mixInputs = ["[bgm]"];
  cues.forEach((c, idx) => {
    const inp = idx + 2;
    filters.push(`[${inp}:a]volume=${c.vol},adelay=${c.ms}|${c.ms}[s${idx}]`);
    mixInputs.push(`[s${idx}]`);
  });
  filters.push(`${mixInputs.join("")}amix=inputs=${mixInputs.length}:duration=longest:normalize=0,alimiter=limit=0.95[aout]`);

  args.push(
    "-filter_complex", filters.join(";"),
    "-map", "0:v:0",
    "-map", "[aout]",
    "-c:v", "copy",
    "-c:a", "aac",
    "-b:a", "256k",
    "-shortest",
    "-movflags", "+faststart",
    FINAL_MP4
  );

  const mixRes = spawnSync("ffmpeg", args, { encoding: "utf-8" });
  if (mixRes.status !== 0) {
    throw new Error("Audio mix failed: " + mixRes.stderr.slice(-600));
  }
  try { fs.unlinkSync(SILENT_MP4); } catch {}
  console.log("Final MP4 v3 ready:", FINAL_MP4, fs.statSync(FINAL_MP4).size, "bytes");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

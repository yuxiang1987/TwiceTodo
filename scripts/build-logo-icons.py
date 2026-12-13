#!/usr/bin/env python3
"""Render Logo C (Twin Vertical Eyes) SVG into full packaging icon suite (png, ico, icns, trayTemplate.png)."""

from __future__ import annotations

import importlib.util
import pathlib
import shutil
import subprocess
import tempfile
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parent.parent
EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
if not pathlib.Path(EDGE).exists():
    EDGE = r"C:\Program Files\Microsoft\Edge\Application\msedge.exe"

spec = importlib.util.spec_from_file_location("convert_brand_icons", ROOT / "scripts" / "convert-brand-icons.py")
cbi = importlib.util.module_from_spec(spec)
assert spec and spec.loader
spec.loader.exec_module(cbi)

APP_HTML = """<!doctype html>
<html>
<body style="margin:0;width:1024px;height:1024px;background:transparent;display:flex;align-items:center;justify-content:center;overflow:hidden;">
<svg width="1024" height="1024" viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bgC" x1="10" y1="10" x2="110" y2="110" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#161923"/>
      <stop offset="100%" stop-color="#080a0f"/>
    </linearGradient>
    <linearGradient id="rimC" x1="8" y1="8" x2="112" y2="112" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#ff6b3d" stop-opacity="0.75"/>
      <stop offset="50%" stop-color="#38bdf8" stop-opacity="0.65"/>
      <stop offset="100%" stop-color="#a78bfa" stop-opacity="0.65"/>
    </linearGradient>
    <linearGradient id="orangeEye" x1="77" y1="30" x2="77" y2="90" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#ff8052"/>
      <stop offset="100%" stop-color="#ff5b2e"/>
    </linearGradient>
    <filter id="glowC" x="-40%" y="-40%" width="180%" height="180%">
      <feGaussianBlur stdDeviation="4.2" result="b"/>
      <feMerge>
        <feMergeNode in="b"/>
        <feMergeNode in="SourceGraphic"/>
      </feMerge>
    </filter>
  </defs>
  <rect x="4" y="4" width="112" height="112" rx="28" fill="url(#bgC)" stroke="url(#rimC)" stroke-width="2.2"/>
  <rect x="35" y="34" width="16" height="52" rx="8" fill="#ffffff"/>
  <rect x="69" y="34" width="16" height="52" rx="8" fill="url(#orangeEye)" filter="url(#glowC)"/>
</svg>
</body>
</html>"""

TRAY_HTML = """<!doctype html>
<html>
<body style="margin:0;width:128px;height:128px;background:#ffffff;display:flex;align-items:center;justify-content:center;overflow:hidden;">
<svg width="116" height="116" viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <mask id="m">
      <rect width="120" height="120" fill="white"/>
      <rect x="35" y="34" width="16" height="52" rx="8" fill="black"/>
      <rect x="69" y="34" width="16" height="52" rx="8" fill="black"/>
    </mask>
  </defs>
  <rect x="10" y="10" width="100" height="100" rx="26" fill="#000000" mask="url(#m)"/>
</svg>
</body>
</html>"""


def main() -> None:
    tmp = pathlib.Path(tempfile.mkdtemp(prefix="tt-icons-"))
    try:
        app_html = tmp / "app-icon.html"
        app_png = tmp / "icon-1024.png"
        app_html.write_text(APP_HTML, encoding="utf-8")
        subprocess.run(
            [
                EDGE,
                "--headless",
                "--disable-gpu",
                "--hide-scrollbars",
                "--default-background-color=00000000",
                "--window-size=1024,1024",
                f"--screenshot={app_png}",
                "file:///" + str(app_html).replace("\\", "/"),
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )

        tray_html = tmp / "tray-icon.html"
        tray_raw = tmp / "tray-128.png"
        tray_html.write_text(TRAY_HTML, encoding="utf-8")
        subprocess.run(
            [
                EDGE,
                "--headless",
                "--disable-gpu",
                "--hide-scrollbars",
                "--window-size=128,128",
                f"--screenshot={tray_raw}",
                "file:///" + str(tray_html).replace("\\", "/"),
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )

        out = ROOT / "build" / "icons"
        out.mkdir(parents=True, exist_ok=True)
        im1024 = Image.open(app_png).convert("RGBA").resize((1024, 1024), Image.Resampling.LANCZOS)
        im1024.save(out / "icon-1024.png", format="PNG", optimize=True)
        im1024.resize((512, 512), Image.Resampling.LANCZOS).save(out / "icon-512.png", format="PNG", optimize=True)
        cbi.build_ico(im1024, out / "icon.ico")
        cbi.build_icns(im1024, out / "icon.icns")

        tr = Image.open(tray_raw).convert("L").resize((32, 32), Image.Resampling.LANCZOS)
        tray_rgba = Image.new("RGBA", (32, 32), (0, 0, 0, 0))
        tp = tray_rgba.load()
        lp = tr.load()
        for y in range(32):
            for x in range(32):
                alpha = max(0, min(255, 255 - lp[x, y]))
                tp[x, y] = (0, 0, 0, alpha)
        tray_rgba.save(ROOT / "assets" / "trayTemplate.png", format="PNG", optimize=True)
        print("OK: Logo C (Twin Eyes) icon suite generated.")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    main()

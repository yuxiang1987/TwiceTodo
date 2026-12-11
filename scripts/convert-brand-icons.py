#!/usr/bin/env python3
"""
Deterministic brand icon & asset conversion script for Desk Receipt Todo (P8-T01).
Converts source Nano Banana images into:
  - build/icons/icon-1024.png (1024x1024 RGBA PNG, flood-fill white background removed)
  - build/icons/icon-512.png  (512x512 RGBA PNG)
  - build/icons/icon.ico      (Multi-res Windows ICO: 16,24,32,48,64,128,256)
  - build/icons/icon.icns     (Multi-res Apple ICNS: icp4,icp5,icp6,ic07,ic08,ic09,ic10)
  - build/icons/og-share.png  (1200x630 cover-cropped PNG)
  - assets/trayTemplate.png   (32x32 monochrome pure-black transparent PNG)
"""

from __future__ import annotations

import io
import os
import struct
from collections import deque
from pathlib import Path
from PIL import Image

ROOT_DIR = Path(__file__).resolve().parent.parent

DEFAULT_SOURCES = {
    "app": Path(
        r"C:\Users\Administrator\AppData\Roaming\orca\agy-sessions\c9344732495adab09379fd9678d01569\brain\1dfa7b85-af93-42ab-8d27-496b313c0e4c\source_app_icon_v2_1796949352423.jpg"
    ),
    "og": Path(
        r"C:\Users\Administrator\AppData\Roaming\orca\agy-sessions\c9344732495adab09379fd9678d01569\brain\1dfa7b85-af93-42ab-8d27-496b313c0e4c\twicetodo_og_banner_1796955427825.jpg"
    ),
    "tray": Path(
        r"C:\Users\Administrator\AppData\Roaming\orca\agy-sessions\c9344732495adab09379fd9678d01569\brain\1dfa7b85-af93-42ab-8d27-496b313c0e4c\source_tray_icon_v3_1796949389108.jpg"
    ),
}

ICO_SIZES = [16, 24, 32, 48, 64, 128, 256]

ICNS_CHUNKS = [
    (b"icp4", 16),
    (b"icp5", 32),
    (b"icp6", 64),
    (b"ic07", 128),
    (b"ic08", 256),
    (b"ic09", 512),
    (b"ic10", 1024),
]


def flood_fill_remove_white(img: Image.Image, threshold: int = 235) -> Image.Image:
    """
    Flood-fill from the four outer corners ONLY, turning connected near-white
    exterior pixels (R>=threshold and G>=threshold and B>=threshold) into
    transparent RGBA(0, 0, 0, 0). Interior cream/white areas remain 100% opaque.
    """
    rgba = img.convert("RGBA")
    w, h = rgba.size
    pixels = rgba.load()
    visited = bytearray(w * h)
    queue: deque[tuple[int, int]] = deque()

    def is_bg(r: int, g: int, b: int) -> bool:
        return r >= threshold and g >= threshold and b >= threshold

    for cx, cy in [(0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)]:
        r, g, b, _ = pixels[cx, cy]
        if is_bg(r, g, b):
            idx = cy * w + cx
            if not visited[idx]:
                visited[idx] = 1
                queue.append((cx, cy))

    while queue:
        x, y = queue.popleft()
        pixels[x, y] = (0, 0, 0, 0)
        for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
            if 0 <= nx < w and 0 <= ny < h:
                idx = ny * w + nx
                if not visited[idx]:
                    r, g, b, _ = pixels[nx, ny]
                    if is_bg(r, g, b):
                        visited[idx] = 1
                        queue.append((nx, ny))

    return rgba


def fit_centered_square(img: Image.Image, size: int, margin_ratio: float = 0.08) -> Image.Image:
    """Tight-crop to non-transparent pixels and center on a square canvas with margin."""
    bbox = img.getbbox()
    if bbox is None:
        raise ValueError("Image is completely transparent after flood-fill")
    cropped = img.crop(bbox)
    cw, ch = cropped.size
    inner_max = max(1, round(size * (1.0 - 2.0 * margin_ratio)))
    scale = min(inner_max / cw, inner_max / ch)
    nw = max(1, round(cw * scale))
    nh = max(1, round(ch * scale))
    resized = cropped.resize((nw, nh), Image.Resampling.LANCZOS)

    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    ox = (size - nw) // 2
    oy = (size - nh) // 2
    canvas.paste(resized, (ox, oy), resized)
    return canvas


def build_ico(base_1024: Image.Image, out_path: Path) -> None:
    """Write a valid multi-resolution Windows .ico with PNG-encoded entries."""
    entries: list[tuple[int, bytes]] = []
    for sz in ICO_SIZES:
        resized = base_1024.resize((sz, sz), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        resized.save(buf, format="PNG")
        entries.append((sz, buf.getvalue()))

    count = len(entries)
    # ICONDIR: reserved(2)=0, type(2)=1, count(2)
    header = struct.pack("<HHH", 0, 1, count)
    offset = 6 + 16 * count
    dir_entries = bytearray()
    payload = bytearray()

    for sz, png_bytes in entries:
        w_byte = 0 if sz >= 256 else sz
        h_byte = 0 if sz >= 256 else sz
        # ICONDIRENTRY: bWidth, bHeight, bColorCount, bReserved, wPlanes, wBitCount, dwBytesInRes, dwImageOffset
        dir_entries.extend(
            struct.pack("<BBBBHHII", w_byte, h_byte, 0, 0, 1, 32, len(png_bytes), offset)
        )
        payload.extend(png_bytes)
        offset += len(png_bytes)

    out_path.write_bytes(header + bytes(dir_entries) + bytes(payload))


def build_icns(base_1024: Image.Image, out_path: Path) -> None:
    """Write a valid Apple .icns file with PNG payloads for icp4..ic10."""
    blocks = bytearray()
    for chunk_type, sz in ICNS_CHUNKS:
        resized = base_1024 if sz == 1024 else base_1024.resize((sz, sz), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        resized.save(buf, format="PNG")
        png_bytes = buf.getvalue()
        block_len = 8 + len(png_bytes)
        blocks.extend(chunk_type)
        blocks.extend(struct.pack(">I", block_len))
        blocks.extend(png_bytes)

    total_len = 8 + len(blocks)
    header = b"icns" + struct.pack(">I", total_len)
    out_path.write_bytes(header + bytes(blocks))


def build_og_share(src_path: Path, out_path: Path, target_w: int = 1200, target_h: int = 630) -> None:
    """Cover-crop OG source image to exact 1200x630 PNG."""
    img = Image.open(src_path).convert("RGB")
    sw, sh = img.size
    scale = max(target_w / sw, target_h / sh)
    nw = round(sw * scale)
    nh = round(sh * scale)
    resized = img.resize((nw, nh), Image.Resampling.LANCZOS)
    left = (nw - target_w) // 2
    top = (nh - target_h) // 2
    cropped = resized.crop((left, top, left + target_w, top + target_h))
    cropped.save(out_path, format="PNG")


def build_tray_template(src_path: Path, out_path: Path, size: int = 32, padding: int = 2) -> None:
    """
    Threshold monochrome tray source (<128 -> pure black opaque, >=128 -> transparent),
    tight-crop, and resize cleanly to 32x32 with ~2px transparent margin.
    """
    gray = Image.open(src_path).convert("L")
    w, h = gray.size
    rgba = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    g_px = gray.load()
    r_px = rgba.load()

    for y in range(h):
        for x in range(w):
            if g_px[x, y] < 128:
                r_px[x, y] = (0, 0, 0, 255)

    bbox = rgba.getbbox()
    if bbox is None:
        raise ValueError("Tray icon is completely transparent after thresholding")
    cropped = rgba.crop(bbox)
    cw, ch = cropped.size
    inner = size - 2 * padding
    scale = min(inner / cw, inner / ch)
    nw = max(1, round(cw * scale))
    nh = max(1, round(ch * scale))
    resized = cropped.resize((nw, nh), Image.Resampling.NEAREST)

    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    ox = (size - nw) // 2
    oy = (size - nh) // 2
    canvas.paste(resized, (ox, oy), resized)
    canvas.save(out_path, format="PNG")


def main() -> None:
    app_src = Path(os.environ.get("DRT_APP_ICON_SRC", str(DEFAULT_SOURCES["app"])))
    og_src = Path(os.environ.get("DRT_OG_SHARE_SRC", str(DEFAULT_SOURCES["og"])))
    tray_src = Path(os.environ.get("DRT_TRAY_ICON_SRC", str(DEFAULT_SOURCES["tray"])))

    icons_dir = ROOT_DIR / "build" / "icons"
    assets_dir = ROOT_DIR / "assets"
    icons_dir.mkdir(parents=True, exist_ok=True)
    assets_dir.mkdir(parents=True, exist_ok=True)

    app_raw = Image.open(app_src)
    app_clean = flood_fill_remove_white(app_raw, threshold=235)
    icon_1024 = fit_centered_square(app_clean, 1024, margin_ratio=0.08)
    icon_512 = icon_1024.resize((512, 512), Image.Resampling.LANCZOS)

    icon_1024.save(icons_dir / "icon-1024.png", format="PNG")
    icon_512.save(icons_dir / "icon-512.png", format="PNG")
    build_ico(icon_1024, icons_dir / "icon.ico")
    build_icns(icon_1024, icons_dir / "icon.icns")
    build_og_share(og_src, icons_dir / "og-share.png")
    build_tray_template(tray_src, assets_dir / "trayTemplate.png")

    print("Generated brand assets successfully:")
    for p in [
        icons_dir / "icon-1024.png",
        icons_dir / "icon-512.png",
        icons_dir / "icon.ico",
        icons_dir / "icon.icns",
        icons_dir / "og-share.png",
        assets_dir / "trayTemplate.png",
    ]:
        print(f"  - {p.relative_to(ROOT_DIR)} ({p.stat().st_size} bytes)")


if __name__ == "__main__":
    main()

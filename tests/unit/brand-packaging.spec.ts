import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT_DIR = path.resolve(__dirname, "../..");

function readPngHeader(relPath: string): { magicOk: boolean; width: number; height: number } {
  const buf = fs.readFileSync(path.join(ROOT_DIR, relPath));
  const magicOk =
    buf.length >= 24 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a;
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  return { magicOk, width, height };
}

describe("P8-T01 brand icons and packaging metadata", () => {
  it("validates build/icons/icon-512.png is a 512x512 PNG", () => {
    const { magicOk, width, height } = readPngHeader("build/icons/icon-512.png");
    expect(magicOk).toBe(true);
    expect(width).toBe(512);
    expect(height).toBe(512);
  });

  it("validates build/icons/icon-1024.png is a 1024x1024 PNG", () => {
    const { magicOk, width, height } = readPngHeader("build/icons/icon-1024.png");
    expect(magicOk).toBe(true);
    expect(width).toBe(1024);
    expect(height).toBe(1024);
  });

  it("validates build/icons/og-share.png is a 1200x630 PNG", () => {
    const { magicOk, width, height } = readPngHeader("build/icons/og-share.png");
    expect(magicOk).toBe(true);
    expect(width).toBe(1200);
    expect(height).toBe(630);
  });

  it("validates assets/trayTemplate.png is a 32x32 PNG", () => {
    const { magicOk, width, height } = readPngHeader("assets/trayTemplate.png");
    expect(magicOk).toBe(true);
    expect(width).toBe(32);
    expect(height).toBe(32);
  });

  it("validates build/icons/icon.ico has ICO magic and covers 16/24/32/48/64/128/256", () => {
    const buf = fs.readFileSync(path.join(ROOT_DIR, "build/icons/icon.ico"));
    expect(buf.length).toBeGreaterThan(6);
    expect(buf.readUInt16LE(0)).toBe(0);
    expect(buf.readUInt16LE(2)).toBe(1);
    const count = buf.readUInt16LE(4);
    expect(count).toBeGreaterThanOrEqual(7);

    const sizes = new Set<number>();
    for (let i = 0; i < count; i++) {
      const offset = 6 + i * 16;
      const w = buf.readUInt8(offset) || 256;
      const h = buf.readUInt8(offset + 1) || 256;
      expect(w).toBe(h);
      sizes.add(w);
    }

    for (const expected of [16, 24, 32, 48, 64, 128, 256]) {
      expect(sizes.has(expected)).toBe(true);
    }
  });

  it("validates build/icons/icon.icns has ICNS magic, matching length, and required chunks", () => {
    const buf = fs.readFileSync(path.join(ROOT_DIR, "build/icons/icon.icns"));
    expect(buf.length).toBeGreaterThan(8);
    expect(buf.subarray(0, 4).toString("ascii")).toBe("icns");
    const declaredLen = buf.readUInt32BE(4);
    expect(declaredLen).toBe(buf.length);

    const chunks = new Set<string>();
    let pos = 8;
    while (pos < buf.length) {
      const type = buf.subarray(pos, pos + 4).toString("ascii");
      const chunkLen = buf.readUInt32BE(pos + 4);
      expect(chunkLen).toBeGreaterThan(8);
      chunks.add(type);
      pos += chunkLen;
    }
    expect(pos).toBe(buf.length);

    for (const required of ["icp4", "icp5", "icp6", "ic07", "ic08", "ic09", "ic10"]) {
      expect(chunks.has(required)).toBe(true);
    }
  });

  it("validates package.json has non-empty author and preserved name", () => {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(ROOT_DIR, "package.json"), "utf-8"),
    ) as { name?: string; author?: string };
    expect(pkg.name).toBe("desk-receipt-todo");
    expect(typeof pkg.author).toBe("string");
    expect(pkg.author!.trim().length).toBeGreaterThan(0);
  });

  it("validates electron-builder.yml preserves guardrails and configures icons & extraResources", () => {
    const yml = fs.readFileSync(path.join(ROOT_DIR, "electron-builder.yml"), "utf-8");
    expect(yml).toContain("appId: com.deskreceipttodo.app");
    expect(yml).toContain('"!build/**"');
    expect(yml).toContain("build/icons/icon.ico");
    expect(yml).toContain("build/icons/icon.icns");
    expect(yml).toContain("installerIcon: build/icons/icon.ico");
    expect(yml).toContain("uninstallerIcon: build/icons/icon.ico");

    const winSection = yml.slice(yml.indexOf("win:"), yml.indexOf("nsis:"));
    const macSection = yml.slice(yml.indexOf("mac:"));
    expect(winSection).toContain("assets/trayTemplate.png");
    expect(macSection).toContain("assets/trayTemplate.png");
  });
});

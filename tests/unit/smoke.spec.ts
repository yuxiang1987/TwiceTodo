import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const WINDOWS = ["island", "typewriter", "mailbox", "settings", "fx"] as const;

describe("P0-T01 工程脚手架与安全基线冒烟验证", () => {
  it("具备完整的 5 个渲染窗口源码入口且全部配置严格 CSP meta 头", () => {
    const requiredDirectives = [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data:",
    ];

    for (const win of WINDOWS) {
      const htmlPath = path.join(ROOT, "src", "renderer", win, "index.html");
      const tsPath = path.join(ROOT, "src", "renderer", win, "index.ts");
      expect(existsSync(htmlPath), `缺少 ${htmlPath}`).toBe(true);
      expect(existsSync(tsPath), `缺少 ${tsPath}`).toBe(true);

      const html = readFileSync(htmlPath, "utf8");
      expect(html).toContain('http-equiv="Content-Security-Policy"');
      for (const directive of requiredDirectives) {
        expect(html).toContain(directive);
      }
    }
  });

  it("Preload 安全桥接冻结暴露 window.receiptBridge、含三套白名单且严禁暴露裸 ipcRenderer", () => {
    const preloadPath = path.join(ROOT, "src", "preload", "index.ts");
    const raw = readFileSync(preloadPath, "utf8");
    const codeOnly = raw
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "");
    expect(codeOnly).toContain('contextBridge.exposeInMainWorld("receiptBridge"');
    expect(codeOnly).toContain("Object.freeze");
    expect(codeOnly).toContain("ALLOWED_INVOKE");
    expect(codeOnly).toContain("ALLOWED_SEND");
    expect(codeOnly).toContain("ALLOWED_EVENTS");
    // 严禁将裸 ipcRenderer 作为暴露对象属性或直接透传给 exposeInMainWorld
    expect(codeOnly).not.toMatch(/exposeInMainWorld\([^,]+,\s*ipcRenderer\s*\)/);
    expect(codeOnly).not.toMatch(/:\s*ipcRenderer\b/);
  });

  it("esbuild 构建产物齐全（Main CJS / Preload CJS / 5 窗口 IIFE + HTML）", () => {
    expect(existsSync(path.join(ROOT, "dist", "main", "index.cjs"))).toBe(true);
    expect(existsSync(path.join(ROOT, "dist", "preload", "index.cjs"))).toBe(true);
    for (const win of WINDOWS) {
      expect(existsSync(path.join(ROOT, "dist", "renderer", win, "index.js"))).toBe(true);
      expect(existsSync(path.join(ROOT, "dist", "renderer", win, "index.html"))).toBe(true);
    }
  });

  it("主进程安全配置固化 contextIsolation / sandbox / nodeIntegration 红线", () => {
    const mainPath = path.join(ROOT, "src", "main", "index.ts");
    const source = readFileSync(mainPath, "utf8");
    expect(source).toContain("contextIsolation: true");
    expect(source).toContain("nodeIntegration: false");
    expect(source).toContain("sandbox: true");
  });

  it("package.json 零重型 UI 框架依赖并指向 dist/main/index.cjs", () => {
    const pkg = JSON.parse(
      readFileSync(path.join(ROOT, "package.json"), "utf8"),
    ) as {
      main?: string;
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };

    expect(pkg.main).toBe("dist/main/index.cjs");
    const allDeps = {
      ...(pkg.dependencies ?? {}),
      ...(pkg.devDependencies ?? {}),
    };
    for (const forbidden of ["react", "vue", "svelte", "tailwindcss", "webpack"]) {
      expect(allDeps[forbidden]).toBeUndefined();
    }
  });
});

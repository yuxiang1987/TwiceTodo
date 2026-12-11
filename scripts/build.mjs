import * as esbuild from "esbuild";
import { cp, mkdir, readdir } from "node:fs/promises";
import { existsSync, watch } from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";

export const WINDOWS = ["island", "typewriter", "mailbox", "settings", "fx"];
export const ALL_RENDERERS = [...WINDOWS, "tray-menu"];

const isWatch = process.argv.includes("--watch");

const commonOptions = {
  bundle: true,
  sourcemap: true,
  tsconfig: "tsconfig.json",
  logLevel: "info",
};

const mainOptions = {
  ...commonOptions,
  entryPoints: ["src/main/index.ts"],
  outfile: "dist/main/index.cjs",
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["electron"],
};

const preloadOptions = {
  ...commonOptions,
  entryPoints: ["src/preload/index.ts"],
  outfile: "dist/preload/index.cjs",
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["electron"],
};

const rendererOptions = {
  ...commonOptions,
  entryPoints: ALL_RENDERERS.map((w) => ({
    in: `src/renderer/${w}/index.ts`,
    out: `${w}/index`,
  })),
  outdir: "dist/renderer",
  platform: "browser",
  format: "iife",
  target: "chrome138",
};

async function copyStaticAssets() {
  for (const w of ALL_RENDERERS) {
    const srcDir = path.join("src", "renderer", w);
    const outDir = path.join("dist", "renderer", w);
    await mkdir(outDir, { recursive: true });
    if (!existsSync(srcDir)) continue;
    const entries = await readdir(srcDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isFile() && (entry.name.endsWith(".html") || entry.name.endsWith(".css"))) {
        await cp(path.join(srcDir, entry.name), path.join(outDir, entry.name));
      }
    }
  }

  const commonSrc = path.join("src", "renderer", "common");
  if (existsSync(commonSrc)) {
    const commonOut = path.join("dist", "renderer", "common");
    const entries = await readdir(commonSrc, { withFileTypes: true });
    const cssFiles = entries.filter((e) => e.isFile() && e.name.endsWith(".css"));
    if (cssFiles.length > 0) {
      await mkdir(commonOut, { recursive: true });
      for (const file of cssFiles) {
        await cp(path.join(commonSrc, file.name), path.join(commonOut, file.name));
      }
    }
  }
}

async function runBuild() {
  const start = performance.now();
  await mkdir("dist/main", { recursive: true });
  await mkdir("dist/preload", { recursive: true });
  await mkdir("dist/renderer", { recursive: true });

  if (isWatch) {
    const contexts = await Promise.all([
      esbuild.context(mainOptions),
      esbuild.context(preloadOptions),
      esbuild.context(rendererOptions),
    ]);
    await Promise.all(contexts.map((ctx) => ctx.watch()));
    await copyStaticAssets();

    const rendererRoot = path.join("src", "renderer");
    watch(rendererRoot, { recursive: true }, (_event, filename) => {
      if (filename && (filename.endsWith(".html") || filename.endsWith(".css"))) {
        void copyStaticAssets().catch((err) => {
          console.error("[build] static copy failed:", err);
        });
      }
    });

    const elapsed = (performance.now() - start).toFixed(1);
    console.log(`[build] watch mode ready in ${elapsed}ms`);
    return;
  }

  await Promise.all([
    esbuild.build(mainOptions),
    esbuild.build(preloadOptions),
    esbuild.build(rendererOptions),
    copyStaticAssets(),
  ]);

  const elapsed = (performance.now() - start).toFixed(1);
  console.log(`[build] full build succeeded in ${elapsed}ms (main + preload + ${WINDOWS.length} renderer windows)`);
}

runBuild().catch((err) => {
  console.error("[build] failed:", err);
  process.exit(1);
});

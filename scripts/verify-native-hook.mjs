import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const MIN_BINARY_SIZE_BYTES = 1024;

export const NATIVE_HOOK_TARGETS = Object.freeze({
  win32: path.join("build", "win", "drt-hook.exe"),
  darwin: path.join("build", "mac", "drt-hook"),
});

export const MACHO_MAGICS = new Set([
  0xcafebabe, // Universal Fat (big-endian)
  0xbebafeca, // Universal Fat (little-endian)
  0xfeedfacf, // Mach-O 64-bit (big-endian)
  0xcffaedfe, // Mach-O 64-bit (little-endian, arm64 / x86_64)
  0xfeedface, // Mach-O 32-bit (big-endian)
  0xcefaedfe, // Mach-O 32-bit (little-endian)
]);

/**
 * Parse `--platform=win32|darwin` (or `--platform <value>`) from CLI arguments.
 * Falls back to `defaultPlatform` when the flag is not provided.
 */
export function parsePlatformArg(argv = process.argv.slice(2), defaultPlatform = process.platform) {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (typeof arg !== "string") {
      continue;
    }
    if (arg.startsWith("--platform=")) {
      const value = arg.slice("--platform=".length).trim();
      if (!value) {
        throw new Error("Missing value for --platform flag. Expected --platform=win32 or --platform=darwin.");
      }
      return value;
    }
    if (arg === "--platform") {
      const next = argv[i + 1];
      if (typeof next !== "string" || !next.trim() || next.startsWith("--")) {
        throw new Error("Missing value for --platform flag. Expected --platform=win32 or --platform=darwin.");
      }
      return next.trim();
    }
  }
  return defaultPlatform;
}

function readHeaderBytes(targetPath, fsApi) {
  if (
    typeof fsApi.openSync === "function" &&
    typeof fsApi.readSync === "function" &&
    typeof fsApi.closeSync === "function"
  ) {
    const fd = fsApi.openSync(targetPath, "r");
    try {
      const buffer = Buffer.alloc(4);
      const bytesRead = fsApi.readSync(fd, buffer, 0, 4, 0);
      return buffer.subarray(0, bytesRead);
    } finally {
      fsApi.closeSync(fd);
    }
  }

  if (typeof fsApi.readFileSync === "function") {
    const content = fsApi.readFileSync(targetPath);
    const buffer = Buffer.isBuffer(content) ? content : Buffer.from(content);
    return buffer.subarray(0, 4);
  }

  throw new Error("Invalid fsApi: expected openSync/readSync/closeSync or readFileSync.");
}

function formatMagicHex(buffer) {
  return `0x${Buffer.from(buffer).toString("hex").toUpperCase()}`;
}

/**
 * Hard pre-packaging gate for native drt-hook binary.
 * Throws an Error on any missing, truncated, malformed, or non-executable binary.
 */
export function verifyNativeHook(options = {}) {
  const platform = options.platform ?? process.platform;
  const rootDir = options.rootDir ?? process.cwd();
  const fsApi = options.fsApi ?? fs;

  if (platform !== "win32" && platform !== "darwin") {
    throw new Error(
      `Unsupported target platform "${String(platform)}". Only "win32" and "darwin" are supported.`
    );
  }

  const relativeTarget = NATIVE_HOOK_TARGETS[platform];
  const targetPath = path.resolve(rootDir, relativeTarget);

  if (typeof fsApi.existsSync === "function" && !fsApi.existsSync(targetPath)) {
    throw new Error(
      `Native hook binary not found for ${platform}: ${targetPath}. Run the native build step first.`
    );
  }

  let stat;
  try {
    stat = fsApi.statSync(targetPath);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Native hook binary not found or inaccessible for ${platform}: ${targetPath} (${detail}).`
    );
  }

  if (typeof stat.isFile !== "function" || !stat.isFile()) {
    throw new Error(`Native hook target is not a regular file: ${targetPath}`);
  }

  if (typeof stat.size !== "number" || stat.size < MIN_BINARY_SIZE_BYTES) {
    throw new Error(
      `Native hook binary is truncated or empty (${stat.size} bytes < ${MIN_BINARY_SIZE_BYTES} bytes): ${targetPath}`
    );
  }

  const header = readHeaderBytes(targetPath, fsApi);
  let magicHex;

  if (platform === "win32") {
    if (header.length < 2 || header[0] !== 0x4d || header[1] !== 0x5a) {
      throw new Error(
        `Invalid Windows PE binary header for ${targetPath}: expected MZ (0x4D5A), got ${formatMagicHex(header.subarray(0, 2))}`
      );
    }
    magicHex = formatMagicHex(header.subarray(0, 2));
  } else {
    if (header.length < 4) {
      throw new Error(`Unable to read Mach-O header (4 bytes required) from ${targetPath}`);
    }
    const magic = header.readUInt32BE(0);
    if (!MACHO_MAGICS.has(magic)) {
      throw new Error(
        `Invalid macOS Mach-O / Universal binary header for ${targetPath}: got ${formatMagicHex(header)}`
      );
    }
    if ((stat.mode & 0o111) === 0) {
      throw new Error(
        `macOS native hook binary is missing executable permission (+x, mode=${(stat.mode & 0o777).toString(8)}): ${targetPath}`
      );
    }
    magicHex = formatMagicHex(header);
  }

  return {
    ok: true,
    platform,
    targetPath,
    size: stat.size,
    magic: magicHex,
  };
}

function isDirectExecution() {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  const currentFile = path.resolve(fileURLToPath(import.meta.url));
  const invokedFile = path.resolve(entry);
  if (process.platform === "win32") {
    return currentFile.toLowerCase() === invokedFile.toLowerCase();
  }
  return currentFile === invokedFile;
}

if (isDirectExecution()) {
  try {
    const platform = parsePlatformArg(process.argv.slice(2), process.platform);
    const result = verifyNativeHook({ platform });
    console.log(
      `[verify-native-hook] OK (${result.platform}): ${result.targetPath} (${result.size} bytes, magic=${result.magic})`
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[verify-native-hook] FAILED: ${message}`);
    process.exit(1);
  }
}

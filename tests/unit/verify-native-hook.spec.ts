import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  MIN_BINARY_SIZE_BYTES,
  parsePlatformArg,
  verifyNativeHook,
  type VerifyNativeHookFsApi,
} from "../../scripts/verify-native-hook.mjs";

const tempDirs: string[] = [];

function createTempRoot(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "drt-verify-hook-"));
  tempDirs.push(dir);
  return dir;
}

function writeBinary(filePath: string, headerBytes: readonly number[], totalSize: number): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const buf = Buffer.alloc(totalSize, 0);
  for (let i = 0; i < headerBytes.length && i < totalSize; i += 1) {
    buf[i] = headerBytes[i] ?? 0;
  }
  fs.writeFileSync(filePath, buf);
}

function createMockFsApi(params: {
  exists?: boolean;
  isFile?: boolean;
  size?: number;
  mode?: number;
  header?: readonly number[];
}): VerifyNativeHookFsApi {
  const exists = params.exists ?? true;
  const isFile = params.isFile ?? true;
  const size = params.size ?? MIN_BINARY_SIZE_BYTES;
  const mode = params.mode ?? 0o100755;
  const header = Buffer.from(params.header ?? [0xcf, 0xfa, 0xed, 0xfe]);

  return {
    existsSync: () => exists,
    statSync: () => {
      if (!exists) {
        const err = new Error("ENOENT: no such file or directory");
        throw err;
      }
      return {
        isFile: () => isFile,
        size,
        mode,
      };
    },
    readFileSync: () => header,
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("parsePlatformArg", () => {
  it("parses --platform=win32 and --platform=darwin", () => {
    expect(parsePlatformArg(["--platform=win32"], "darwin")).toBe("win32");
    expect(parsePlatformArg(["--platform=darwin"], "win32")).toBe("darwin");
  });

  it("parses --platform <value> form and falls back to default platform when omitted", () => {
    expect(parsePlatformArg(["--platform", "darwin"], "win32")).toBe("darwin");
    expect(parsePlatformArg([], "win32")).toBe("win32");
    expect(parsePlatformArg(["--other=1"], "darwin")).toBe("darwin");
  });

  it("throws when --platform is provided without a value", () => {
    expect(() => parsePlatformArg(["--platform="], "win32")).toThrow(/Missing value/);
    expect(() => parsePlatformArg(["--platform"], "win32")).toThrow(/Missing value/);
  });
});

describe("verifyNativeHook", () => {
  it("rejects unsupported platforms such as linux", () => {
    const rootDir = createTempRoot();
    expect(() => verifyNativeHook({ platform: "linux", rootDir })).toThrow(
      /Unsupported target platform/
    );
  });

  it("rejects missing native hook binary for win32 and darwin", () => {
    const rootDir = createTempRoot();
    expect(() => verifyNativeHook({ platform: "win32", rootDir })).toThrow(/not found/);
    expect(() => verifyNativeHook({ platform: "darwin", rootDir })).toThrow(/not found/);
  });

  it("rejects when target path is a directory instead of a file", () => {
    const rootDir = createTempRoot();
    fs.mkdirSync(path.join(rootDir, "build", "win", "drt-hook.exe"), { recursive: true });
    expect(() => verifyNativeHook({ platform: "win32", rootDir })).toThrow(/not a regular file/);
  });

  it("rejects empty or truncated binaries smaller than 1024 bytes", () => {
    const rootDir = createTempRoot();
    const winBin = path.join(rootDir, "build", "win", "drt-hook.exe");
    writeBinary(winBin, [0x4d, 0x5a], 0);
    expect(() => verifyNativeHook({ platform: "win32", rootDir })).toThrow(/truncated or empty/);

    writeBinary(winBin, [0x4d, 0x5a], MIN_BINARY_SIZE_BYTES - 1);
    expect(() => verifyNativeHook({ platform: "win32", rootDir })).toThrow(/truncated or empty/);
  });

  it("rejects invalid PE header on win32 and passes valid MZ header >= 1024B", () => {
    const rootDir = createTempRoot();
    const winBin = path.join(rootDir, "build", "win", "drt-hook.exe");

    writeBinary(winBin, [0x7f, 0x45, 0x4c, 0x46], 2048);
    expect(() => verifyNativeHook({ platform: "win32", rootDir })).toThrow(
      /Invalid Windows PE binary header/
    );

    writeBinary(winBin, [0x4d, 0x5a, 0x90, 0x00], 2048);
    const result = verifyNativeHook({ platform: "win32", rootDir });
    expect(result.ok).toBe(true);
    expect(result.platform).toBe("win32");
    expect(result.size).toBe(2048);
    expect(result.magic).toBe("0x4D5A");
    expect(result.targetPath).toBe(path.resolve(rootDir, "build", "win", "drt-hook.exe"));
  });

  it("rejects invalid Mach-O header on darwin", () => {
    const fsApi = createMockFsApi({
      header: [0x4d, 0x5a, 0x90, 0x00],
      mode: 0o100755,
      size: 4096,
    });
    expect(() =>
      verifyNativeHook({ platform: "darwin", rootDir: "/virtual", fsApi })
    ).toThrow(/Invalid macOS Mach-O/);
  });

  it("rejects valid Mach-O binary on darwin when executable bit (+x) is missing", () => {
    const fsApi = createMockFsApi({
      header: [0xca, 0xfe, 0xba, 0xbe],
      mode: 0o100644,
      size: 4096,
    });
    expect(() =>
      verifyNativeHook({ platform: "darwin", rootDir: "/virtual", fsApi })
    ).toThrow(/missing executable permission/);
  });

  it("passes valid Universal Fat and arm64 Mach-O binaries with +x permission on darwin", () => {
    const universalFs = createMockFsApi({
      header: [0xca, 0xfe, 0xba, 0xbe],
      mode: 0o100755,
      size: 8192,
    });
    const universalResult = verifyNativeHook({
      platform: "darwin",
      rootDir: "/virtual",
      fsApi: universalFs,
    });
    expect(universalResult.ok).toBe(true);
    expect(universalResult.platform).toBe("darwin");
    expect(universalResult.magic).toBe("0xCAFEBABE");

    const arm64Fs = createMockFsApi({
      header: [0xcf, 0xfa, 0xed, 0xfe],
      mode: 0o100755,
      size: 4096,
    });
    const arm64Result = verifyNativeHook({
      platform: "darwin",
      rootDir: "/virtual",
      fsApi: arm64Fs,
    });
    expect(arm64Result.ok).toBe(true);
    expect(arm64Result.platform).toBe("darwin");
    expect(arm64Result.magic).toBe("0xCFFAEDFE");
  });

  it("exits with non-zero status code when invoked via CLI with missing binary", () => {
    const rootDir = createTempRoot();
    const scriptPath = path.resolve(process.cwd(), "scripts", "verify-native-hook.mjs");
    const proc = spawnSync(
      process.execPath,
      [scriptPath, "--platform=win32"],
      {
        cwd: rootDir,
        encoding: "utf8",
      }
    );
    expect(proc.status).not.toBe(0);
    expect(proc.stderr).toContain("[verify-native-hook] FAILED:");
  });
});

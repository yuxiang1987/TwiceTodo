import type { Stats } from "node:fs";

export declare const MIN_BINARY_SIZE_BYTES: number;

export declare const NATIVE_HOOK_TARGETS: Readonly<{
  win32: string;
  darwin: string;
}>;

export declare const MACHO_MAGICS: ReadonlySet<number>;

export interface VerifyNativeHookFsApi {
  existsSync?: (targetPath: string) => boolean;
  statSync: (targetPath: string) => Pick<Stats, "isFile" | "size" | "mode">;
  openSync?: (targetPath: string, flags: string) => number;
  readSync?: (
    fd: number,
    buffer: Uint8Array,
    offset: number,
    length: number,
    position: number | null
  ) => number;
  closeSync?: (fd: number) => void;
  readFileSync?: (targetPath: string) => Buffer | Uint8Array;
}

export interface VerifyNativeHookOptions {
  platform?: string;
  rootDir?: string;
  fsApi?: VerifyNativeHookFsApi;
}

export interface VerifyNativeHookResult {
  ok: true;
  platform: "win32" | "darwin";
  targetPath: string;
  size: number;
  magic: string;
}

export declare function parsePlatformArg(
  argv?: readonly string[],
  defaultPlatform?: string
): string;

export declare function verifyNativeHook(
  options?: VerifyNativeHookOptions
): VerifyNativeHookResult;

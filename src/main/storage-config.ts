// src/main/storage-config.ts
// 引导层存储目录配置：固定位于 defaultDataDir/storage-config.json，支持安全读取回退与原子落盘
import {
  accessSync,
  closeSync,
  constants as fsConstants,
  copyFileSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

export const STORAGE_CONFIG_FILENAME = "storage-config.json";

export interface StorageConfigFile {
  readonly dataDir: string | null;
}

export function getStorageConfigPath(defaultDataDir: string): string {
  return path.join(defaultDataDir, STORAGE_CONFIG_FILENAME);
}

/**
 * 规范化比较两个磁盘路径是否指向同一目录（Windows 下忽略大小写）。
 */
export function isSameStoragePath(a: string, b: string): boolean {
  const resolvedA = path.resolve(a);
  const resolvedB = path.resolve(b);
  if (process.platform === "win32") {
    return resolvedA.toLowerCase() === resolvedB.toLowerCase();
  }
  return resolvedA === resolvedB;
}

/**
 * 启动时解析实际生效的数据目录：
 * - 读取 defaultDataDir/storage-config.json 中的绝对路径 dataDir；
 * - 校验目录可创建且可写；任何读取/解析/权限异常均安全回退到 defaultDataDir。
 */
export function resolveInitialDataDir(defaultDataDir: string): string {
  const fallback = path.resolve(defaultDataDir);
  const configPath = getStorageConfigPath(fallback);

  if (!existsSync(configPath)) {
    return fallback;
  }

  try {
    const raw = readFileSync(configPath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return fallback;
    }
    const rawDir = (parsed as { dataDir?: unknown }).dataDir;
    if (typeof rawDir !== "string") {
      return fallback;
    }
    const trimmed = rawDir.trim();
    if (trimmed.length === 0 || !path.isAbsolute(trimmed)) {
      return fallback;
    }
    const resolved = path.resolve(trimmed);
    mkdirSync(resolved, { recursive: true });
    accessSync(resolved, fsConstants.W_OK);
    return resolved;
  } catch {
    return fallback;
  }
}

/**
 * 原子写入引导配置文件 defaultDataDir/storage-config.json（.tmp -> fsync -> close -> rename）。
 */
export function writeStorageConfig(
  defaultDataDir: string,
  customDataDir: string | null
): void {
  const baseDir = path.resolve(defaultDataDir);
  mkdirSync(baseDir, { recursive: true });

  const normalizedCustom =
    typeof customDataDir === "string" &&
    customDataDir.trim().length > 0 &&
    path.isAbsolute(customDataDir.trim())
      ? path.resolve(customDataDir.trim())
      : null;

  const payload: StorageConfigFile = {
    dataDir:
      normalizedCustom !== null && !isSameStoragePath(normalizedCustom, baseDir)
        ? normalizedCustom
        : null,
  };

  const configPath = getStorageConfigPath(baseDir);
  const tmpPath = `${configPath}.tmp.${process.pid}.${Date.now()}`;
  const json = `${JSON.stringify(payload, null, 2)}\n`;

  const fd = openSync(tmpPath, "w");
  let writeSucceeded = false;
  try {
    writeFileSync(fd, json, "utf8");
    fsyncSync(fd);
    writeSucceeded = true;
  } finally {
    closeSync(fd);
    if (!writeSucceeded) {
      try {
        unlinkSync(tmpPath);
      } catch {
        // ignore cleanup failure
      }
    }
  }

  try {
    renameSync(tmpPath, configPath);
  } catch {
    copyFileSync(tmpPath, configPath);
    try {
      unlinkSync(tmpPath);
    } catch {
      // ignore cleanup failure
    }
  }
}

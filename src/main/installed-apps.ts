// src/main/installed-apps.ts
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { app } from "electron";
import type { InstalledAppEntry } from "../shared/domain";

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const NOISE_NAME_RE =
  /(?:卸载|uninstall|readme|帮助|\bhelp\b|license|release notes|官方网站|官网|更新日志|使用说明|文档|\bmanual\b|\brepair\b|修复工具|诊断工具|命令提示符|powershell ise|x64 native tools|x86 native tools|developer command prompt)/i;

const WIN_SHELL_ICON_CSHARP = `
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;

public static class DrtShellIcon {
  [ComImport]
  [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  [Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b")]
  private interface IShellItemImageFactory {
    [PreserveSig]
    int GetImage(SIZE size, int flags, out IntPtr phbm);
  }

  [StructLayout(LayoutKind.Sequential)]
  private struct SIZE {
    public int cx;
    public int cy;
    public SIZE(int w, int h) { cx = w; cy = h; }
  }

  [StructLayout(LayoutKind.Sequential)]
  private struct BITMAP {
    public int bmType;
    public int bmWidth;
    public int bmHeight;
    public int bmWidthBytes;
    public ushort bmPlanes;
    public ushort bmBitsPixel;
    public IntPtr bmBits;
  }

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  private struct SHFILEINFO {
    public IntPtr hIcon;
    public int iIcon;
    public uint dwAttributes;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)]
    public string szDisplayName;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 80)]
    public string szTypeName;
  }

  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = true)]
  private static extern int SHCreateItemFromParsingName(
    string pszPath,
    IntPtr pbc,
    [MarshalAs(UnmanagedType.LPStruct)] Guid riid,
    out IShellItemImageFactory ppv
  );

  [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
  private static extern IntPtr SHGetFileInfo(
    string pszPath,
    uint dwFileAttributes,
    ref SHFILEINFO psfi,
    uint cbSizeFileInfo,
    uint uFlags
  );

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  private static extern uint PrivateExtractIcons(
    string lpszFile,
    int nIconIndex,
    int cxIcon,
    int cyIcon,
    IntPtr[] phicon,
    uint[] piconid,
    uint nIcons,
    uint flags
  );

  [DllImport("user32.dll")]
  private static extern bool DestroyIcon(IntPtr hIcon);

  [DllImport("gdi32.dll")]
  private static extern bool DeleteObject(IntPtr hObject);

  [DllImport("gdi32.dll")]
  private static extern int GetObject(IntPtr hgdiobj, int cbBuffer, out BITMAP lpvObject);

  [DllImport("gdi32.dll")]
  private static extern int GetBitmapBits(IntPtr hbmp, int cbBuffer, byte[] lpvBits);

  private static string HashBytes(byte[] bytes) {
    using (SHA256 sha = SHA256.Create()) {
      return Convert.ToBase64String(sha.ComputeHash(bytes));
    }
  }

  private static byte[] HBitmapToPngBytes(IntPtr hbm) {
    BITMAP bm;
    if (GetObject(hbm, Marshal.SizeOf(typeof(BITMAP)), out bm) == 0 || bm.bmWidth <= 0 || bm.bmHeight <= 0) {
      return null;
    }
    if (bm.bmBitsPixel == 32) {
      byte[] bits = new byte[bm.bmWidthBytes * bm.bmHeight];
      if (GetBitmapBits(hbm, bits.Length, bits) > 0) {
        using (Bitmap bmp = new Bitmap(bm.bmWidth, bm.bmHeight, PixelFormat.Format32bppArgb)) {
          BitmapData data = bmp.LockBits(
            new Rectangle(0, 0, bm.bmWidth, bm.bmHeight),
            ImageLockMode.WriteOnly,
            PixelFormat.Format32bppArgb
          );
          try {
            int copyBytes = Math.Min(bits.Length, Math.Abs(data.Stride) * bm.bmHeight);
            Marshal.Copy(bits, 0, data.Scan0, copyBytes);
          } finally {
            bmp.UnlockBits(data);
          }
          using (MemoryStream ms = new MemoryStream()) {
            bmp.Save(ms, ImageFormat.Png);
            return ms.ToArray();
          }
        }
      }
    }
    using (Bitmap fallback = Image.FromHbitmap(hbm))
    using (MemoryStream ms = new MemoryStream()) {
      fallback.Save(ms, ImageFormat.Png);
      return ms.ToArray();
    }
  }

  private static byte[] IconHandleToPngBytes(IntPtr hIcon, int size) {
    using (Icon icon = Icon.FromHandle(hIcon))
    using (Bitmap raw = icon.ToBitmap()) {
      if (raw.Width == size && raw.Height == size) {
        using (MemoryStream ms = new MemoryStream()) {
          raw.Save(ms, ImageFormat.Png);
          return ms.ToArray();
        }
      }
      using (Bitmap resized = new Bitmap(size, size, PixelFormat.Format32bppArgb))
      using (Graphics g = Graphics.FromImage(resized))
      using (MemoryStream ms = new MemoryStream()) {
        g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
        g.DrawImage(raw, 0, 0, size, size);
        resized.Save(ms, ImageFormat.Png);
        return ms.ToArray();
      }
    }
  }

  private static HashSet<string> BuildGenericExeHashes(int size) {
    HashSet<string> hashes = new HashSet<string>();
    try {
      SHFILEINFO shfi = new SHFILEINFO();
      // SHGFI_USEFILEATTRIBUTES (0x10) | SHGFI_ICON (0x100) | SHGFI_LARGEICON (0x0)
      IntPtr ok = SHGetFileInfo("dummy.exe", 0x80, ref shfi, (uint)Marshal.SizeOf(shfi), 0x110);
      if (ok != IntPtr.Zero && shfi.hIcon != IntPtr.Zero) {
        try {
          byte[] png = IconHandleToPngBytes(shfi.hIcon, size);
          if (png != null && png.Length > 0) hashes.Add(HashBytes(png));
        } finally {
          DestroyIcon(shfi.hIcon);
        }
      }
    } catch {}
    return hashes;
  }

  private static bool LooksLikeGenericBlueBox(byte[] pngBytes) {
    if (pngBytes == null || pngBytes.Length == 0 || pngBytes.Length > 2200) {
      return false;
    }
    try {
      using (MemoryStream ms = new MemoryStream(pngBytes))
      using (Bitmap bmp = new Bitmap(ms)) {
        int w = bmp.Width;
        int h = bmp.Height;
        if (w < 16 || h < 16) return false;
        Color center = bmp.GetPixel(w / 2, h / 2);
        Color leftWhite = bmp.GetPixel(w / 4, h / 2);
        Color rightWhite = bmp.GetPixel((w * 3) / 4, h / 2);
        bool centerIsWinBlue = center.A > 200 && center.B > 180 && center.R < 60 && center.G > 80 && center.G < 180;
        bool sidesWhite = leftWhite.A > 200 && leftWhite.R > 220 && leftWhite.G > 220 && leftWhite.B > 220
          && rightWhite.A > 200 && rightWhite.R > 220 && rightWhite.G > 220 && rightWhite.B > 220;
        return centerIsWinBlue && sidesWhite;
      }
    } catch {
      return false;
    }
  }

  public static string ExtractByShellItem(string parsingName, int size, HashSet<string> genericHashes) {
    IShellItemImageFactory factory;
    Guid iid = new Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b");
    int hr = SHCreateItemFromParsingName(parsingName, IntPtr.Zero, iid, out factory);
    if (hr != 0 || factory == null) return "";
    IntPtr hbm = IntPtr.Zero;
    try {
      hr = factory.GetImage(new SIZE(size, size), 0x05, out hbm);
      if (hr != 0 || hbm == IntPtr.Zero) {
        hr = factory.GetImage(new SIZE(size, size), 0x00, out hbm);
      }
      if (hr != 0 || hbm == IntPtr.Zero) return "";
      byte[] png = HBitmapToPngBytes(hbm);
      if (png == null || png.Length == 0) return "";
      if (genericHashes != null && genericHashes.Contains(HashBytes(png))) return "";
      if (LooksLikeGenericBlueBox(png)) return "";
      return Convert.ToBase64String(png);
    } catch {
      return "";
    } finally {
      if (hbm != IntPtr.Zero) DeleteObject(hbm);
      Marshal.ReleaseComObject(factory);
    }
  }

  public static string ExtractSingle(string filePath, int iconIndex, int size) {
    HashSet<string> genericHashes = BuildGenericExeHashes(size);
    // 1. Try PrivateExtractIcons first for .exe / .ico / .dll with explicit index
    try {
      IntPtr[] handles = new IntPtr[1];
      uint[] ids = new uint[1];
      uint count = PrivateExtractIcons(filePath, iconIndex, size, size, handles, ids, 1, 0);
      if (count > 0 && handles[0] != IntPtr.Zero) {
        try {
          byte[] png = IconHandleToPngBytes(handles[0], size);
          if (png != null && png.Length > 0 && !genericHashes.Contains(HashBytes(png)) && !LooksLikeGenericBlueBox(png)) {
            return Convert.ToBase64String(png);
          }
        } finally {
          DestroyIcon(handles[0]);
        }
      }
    } catch {}
    // 2. Fallback to IShellItemImageFactory (Explorer official API)
    return ExtractByShellItem(filePath, size, genericHashes);
  }

  public static HashSet<string> CreateGenericHashes(int size) {
    return BuildGenericExeHashes(size);
  }
}
`;

/**
 * Windows 下使用 PrivateExtractIcons + IShellItemImageFactory 提取透明 48x48 PNG 图标，
 * 并自动过滤 Windows 通用白框默认图标（返回空字符串以便前端渲染黑曜石渐变首字母徽标）。
 */
export function extractWindowsIconDataUrl(filePath: string, iconIndex = 0): Promise<string> {
  if (process.platform !== "win32" || !existsSync(filePath)) {
    return Promise.resolve("");
  }
  const psScript = [
    "$ErrorActionPreference = 'Stop'",
    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
    "$p = $env:DRT_ICON_PATH",
    "$idx = [int]$env:DRT_ICON_INDEX",
    "$code = @'",
    WIN_SHELL_ICON_CSHARP,
    "'@",
    "Add-Type -TypeDefinition $code -ReferencedAssemblies System.Drawing",
    "[Console]::Out.Write([DrtShellIcon]::ExtractSingle($p, $idx, 48))",
  ].join("\n");

  return new Promise((resolve) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", psScript],
      {
        windowsHide: true,
        timeout: 6000,
        maxBuffer: 512 * 1024,
        env: {
          ...process.env,
          DRT_ICON_PATH: filePath,
          DRT_ICON_INDEX: String(Math.max(0, Math.floor(iconIndex))),
        },
      },
      (err, stdout) => {
        if (err || typeof stdout !== "string") {
          resolve("");
          return;
        }
        const b64 = stdout.trim();
        if (b64.length === 0 || b64.length > 180_000) {
          resolve("");
          return;
        }
        resolve(`data:image/png;base64,${b64}`);
      }
    );
  });
}

function scanWindowsInstalledApps(): Promise<InstalledAppEntry[]> {
  const psScript = [
    "$ErrorActionPreference = 'SilentlyContinue'",
    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
    "$code = @'",
    WIN_SHELL_ICON_CSHARP,
    "'@",
    "Add-Type -TypeDefinition $code -ReferencedAssemblies System.Drawing",
    "$hashes = [DrtShellIcon]::CreateGenericHashes(48)",
    "$apps = Get-StartApps",
    "$results = New-Object System.Collections.ArrayList",
    "foreach ($a in $apps) {",
    "  $name = [string]$a.Name",
    "  $appId = [string]$a.AppID",
    "  if ([string]::IsNullOrWhiteSpace($name) -or [string]::IsNullOrWhiteSpace($appId)) { continue }",
    "  $b64 = [DrtShellIcon]::ExtractByShellItem('shell:AppsFolder\\' + $appId, 48, $hashes)",
    "  [void]$results.Add([PSCustomObject]@{ id = $appId; name = $name.Trim(); icon = $b64 })",
    "}",
    "$json = ConvertTo-Json -InputObject $results -Compress",
    "[Console]::Out.Write($json)",
  ].join("\n");

  return new Promise((resolve) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", psScript],
      {
        windowsHide: true,
        timeout: 25_000,
        maxBuffer: 32 * 1024 * 1024,
      },
      (err, stdout) => {
        if (err || typeof stdout !== "string" || stdout.trim().length === 0) {
          resolve([]);
          return;
        }
        try {
          const parsed = JSON.parse(stdout.trim()) as unknown;
          const rawList = Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
          const deduped = new Map<string, InstalledAppEntry>();
          for (const item of rawList) {
            if (!item || typeof item !== "object") continue;
            const rec = item as Record<string, unknown>;
            const id = typeof rec.id === "string" ? rec.id.trim() : "";
            const name = typeof rec.name === "string" ? rec.name.replace(/[\r\n]/g, " ").trim() : "";
            const b64 = typeof rec.icon === "string" ? rec.icon.trim() : "";
            if (!id || !name || NOISE_NAME_RE.test(name)) continue;
            const normKey = name.toLowerCase();
            const iconDataUrl =
              b64.length > 0 && b64.length <= 180_000 ? `data:image/png;base64,${b64}` : "";
            const existing = deduped.get(normKey);
            // 同名应用优先保留带真实图标的那一条
            if (!existing || (!existing.iconDataUrl && iconDataUrl)) {
              deduped.set(normKey, {
                id,
                name: name.slice(0, 48),
                launchPath: `shell:AppsFolder\\${id}`,
                iconDataUrl,
              });
            }
          }
          const sorted = Array.from(deduped.values()).sort((a, b) =>
            a.name.localeCompare(b.name, "zh-CN")
          );
          resolve(sorted);
        } catch {
          resolve([]);
        }
      }
    );
  });
}

async function scanMacInstalledApps(): Promise<InstalledAppEntry[]> {
  const dirs = ["/Applications", path.join(os.homedir(), "Applications")];
  const deduped = new Map<string, InstalledAppEntry>();
  for (const dir of dirs) {
    if (!existsSync(dir)) continue;
    let entries: string[] = [];
    try {
      entries = readdirSync(dir);
    } catch {
      continue;
    }
    for (const file of entries) {
      if (!file.endsWith(".app")) continue;
      const fullPath = path.join(dir, file);
      const name = file.slice(0, -4).trim().slice(0, 48);
      if (!name || deduped.has(name.toLowerCase())) continue;
      let iconDataUrl = "";
      if (typeof app !== "undefined" && typeof app.getFileIcon === "function") {
        try {
          const img = await app.getFileIcon(fullPath, { size: "normal" });
          if (img && !img.isEmpty()) {
            const url = img.toDataURL();
            if (url.startsWith("data:image/")) {
              iconDataUrl = url;
            }
          }
        } catch {
          // 忽略单应用图标读取失败
        }
      }
      deduped.set(name.toLowerCase(), {
        id: fullPath,
        name,
        launchPath: fullPath,
        iconDataUrl,
      });
    }
  }
  return Array.from(deduped.values()).sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
}

interface DiskCachePayload {
  updatedAt: number;
  apps: InstalledAppEntry[];
}

export class InstalledAppCatalog {
  private readonly cacheFile: string;
  private memoryApps: InstalledAppEntry[] | null = null;
  private memoryUpdatedAt = 0;
  private inFlight: Promise<InstalledAppEntry[]> | null = null;

  public constructor(dataDir: string) {
    this.cacheFile = path.join(dataDir, "launcher-apps-cache.json");
  }

  public getCachedById(id: string): InstalledAppEntry | null {
    const list = this.memoryApps ?? this.readDiskCache(true)?.apps ?? [];
    return list.find((item) => item.id === id) ?? null;
  }

  public async list(options?: {
    refresh?: boolean;
  }): Promise<{ apps: InstalledAppEntry[]; cached: boolean }> {
    const refresh = Boolean(options?.refresh);
    const now = Date.now();
    if (!refresh && this.memoryApps && now - this.memoryUpdatedAt < CACHE_TTL_MS) {
      return { apps: this.memoryApps, cached: true };
    }
    if (!refresh) {
      const disk = this.readDiskCache(false);
      if (disk) {
        this.memoryApps = disk.apps;
        this.memoryUpdatedAt = disk.updatedAt;
        return { apps: disk.apps, cached: true };
      }
    }
    if (!this.inFlight) {
      this.inFlight = this.performScan().finally(() => {
        this.inFlight = null;
      });
    }
    const apps = await this.inFlight;
    return { apps, cached: false };
  }

  private async performScan(): Promise<InstalledAppEntry[]> {
    let scanned: InstalledAppEntry[] = [];
    if (process.platform === "win32") {
      scanned = await scanWindowsInstalledApps();
    } else if (process.platform === "darwin") {
      scanned = await scanMacInstalledApps();
    }
    const now = Date.now();
    this.memoryApps = scanned;
    this.memoryUpdatedAt = now;
    if (scanned.length > 0) {
      this.writeDiskCache({ updatedAt: now, apps: scanned });
    }
    return scanned;
  }

  private readDiskCache(ignoreTtl: boolean): DiskCachePayload | null {
    try {
      if (!existsSync(this.cacheFile)) return null;
      const raw = JSON.parse(readFileSync(this.cacheFile, "utf8")) as unknown;
      if (!raw || typeof raw !== "object") return null;
      const obj = raw as Record<string, unknown>;
      const updatedAt = typeof obj.updatedAt === "number" ? obj.updatedAt : 0;
      if (!ignoreTtl && Date.now() - updatedAt >= CACHE_TTL_MS) {
        return null;
      }
      if (!Array.isArray(obj.apps)) return null;
      const apps: InstalledAppEntry[] = [];
      for (const entry of obj.apps) {
        if (!entry || typeof entry !== "object") continue;
        const r = entry as Record<string, unknown>;
        if (typeof r.id !== "string" || typeof r.name !== "string" || typeof r.launchPath !== "string") {
          continue;
        }
        apps.push({
          id: r.id,
          name: r.name,
          launchPath: r.launchPath,
          iconDataUrl: typeof r.iconDataUrl === "string" ? r.iconDataUrl : "",
        });
      }
      if (apps.length === 0) return null;
      return { updatedAt, apps };
    } catch {
      return null;
    }
  }

  private writeDiskCache(payload: DiskCachePayload): void {
    try {
      mkdirSync(path.dirname(this.cacheFile), { recursive: true });
      writeFileSync(this.cacheFile, JSON.stringify(payload), "utf8");
    } catch {
      // 缓存写入失败不影响主流程
    }
  }
}

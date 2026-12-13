import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import type { MonitorInfo } from '../shared/types';

const execFileAsync = promisify(execFile);

const HelperMonitorSchema = z.object({
  id: z.string().min(1),
  x: z.number().int(),
  y: z.number().int(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  wallpaper: z.string().optional(),
});

const HelperListSchema = z.array(HelperMonitorSchema);

export interface WallpaperHelper {
  listMonitors(): Promise<MonitorInfo[]>;
  setWallpaper(monitorIdOrAll: string, filePath: string): Promise<void>;
  setLockScreen(filePath: string): Promise<void>;
}

export function isPathStrictlyInsideAny(
  targetPath: string,
  allowedDirs: readonly string[],
): boolean {
  if (!isAbsolute(targetPath)) return false;
  const resolvedTarget = resolve(targetPath).toLowerCase();
  return allowedDirs.some((dir) => {
    const resolvedDir = resolve(dir).toLowerCase();
    const rel = relative(resolvedDir, resolvedTarget);
    return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
  });
}

export function resolveHelperExePath(options: {
  isPackaged: boolean;
  appPath: string;
  resourcesPath: string;
}): string {
  const exePath = options.isPackaged
    ? resolve(options.resourcesPath, 'wallpaper-helper.exe')
    : resolve(options.appPath, 'native', 'wallpaper-helper', 'bin', 'wallpaper-helper.exe');
  if (!existsSync(exePath)) {
    throw new Error(`Wallpaper helper executable not found at ${exePath}`);
  }
  return exePath;
}

export class NativeWallpaperHelper implements WallpaperHelper {
  private readonly exePath: string;
  private readonly allowedDirs: readonly string[];
  private readonly timeoutMs: number;

  constructor(options: { exePath: string; allowedDirs: readonly string[]; timeoutMs?: number }) {
    this.exePath = options.exePath;
    this.allowedDirs = options.allowedDirs.map((d) => resolve(d));
    this.timeoutMs = options.timeoutMs ?? 10_000;
  }

  async listMonitors(): Promise<MonitorInfo[]> {
    const { stdout } = await execFileAsync(this.exePath, ['list'], {
      timeout: this.timeoutMs,
      windowsHide: true,
      encoding: 'utf8',
    });
    const parsedJson = JSON.parse(stdout) as unknown;
    return HelperListSchema.parse(parsedJson);
  }

  async setWallpaper(monitorIdOrAll: string, filePath: string): Promise<void> {
    if (!monitorIdOrAll || monitorIdOrAll.trim().length === 0) {
      throw new Error('monitorIdOrAll must be non-empty');
    }
    const resolvedFile = resolve(filePath);
    if (!isPathStrictlyInsideAny(resolvedFile, this.allowedDirs)) {
      throw new Error(`Refusing to set wallpaper outside allowed directories: "${resolvedFile}"`);
    }
    await execFileAsync(
      this.exePath,
      ['set', '--monitor', monitorIdOrAll, '--file', resolvedFile],
      {
        timeout: this.timeoutMs,
        windowsHide: true,
        encoding: 'utf8',
      },
    );
  }

  async setLockScreen(filePath: string): Promise<void> {
    const resolvedFile = resolve(filePath);
    if (!isPathStrictlyInsideAny(resolvedFile, this.allowedDirs)) {
      throw new Error(
        `Refusing to set lock screen image outside allowed directories: "${resolvedFile}"`,
      );
    }
    await execFileAsync(this.exePath, ['set-lock-screen', '--file', resolvedFile], {
      timeout: this.timeoutMs,
      windowsHide: true,
      encoding: 'utf8',
    });
  }
}

import { z } from 'zod';
import type { MonitorInfo } from '../shared/types';
import type { WallpaperHelper } from './helperClient';

const FakeMonitorListSchema = z
  .array(
    z.object({
      id: z.string().min(1),
      x: z.number().int(),
      y: z.number().int(),
      width: z.number().int().positive(),
      height: z.number().int().positive(),
    }),
  )
  .min(1);

/** Parses the VERSEWALL_FAKE_MONITORS JSON value. Throws on invalid input. */
export function parseFakeMonitors(raw: string): MonitorInfo[] {
  return FakeMonitorListSchema.parse(JSON.parse(raw) as unknown);
}

/**
 * Development and test helper that never touches Windows. It keeps the wallpapers it was asked to
 * set in memory and reports them back from `listMonitors`.
 */
export class FakeWallpaperHelper implements WallpaperHelper {
  private readonly monitors: MonitorInfo[];
  private readonly wallpapers = new Map<string, string>();
  lockScreenPath: string | null = null;

  constructor(monitors: readonly MonitorInfo[]) {
    this.monitors = monitors.map((m) => ({
      id: m.id,
      x: m.x,
      y: m.y,
      width: m.width,
      height: m.height,
    }));
  }

  listMonitors(): Promise<MonitorInfo[]> {
    return Promise.resolve(
      this.monitors.map((m) => {
        const wallpaper = this.wallpapers.get(m.id);
        return wallpaper === undefined ? { ...m } : { ...m, wallpaper };
      }),
    );
  }

  setWallpaper(monitorIdOrAll: string, filePath: string): Promise<void> {
    if (!monitorIdOrAll || monitorIdOrAll.trim().length === 0) {
      return Promise.reject(new Error('monitorIdOrAll must be non-empty'));
    }
    if (monitorIdOrAll.toUpperCase() === 'ALL') {
      for (const m of this.monitors) this.wallpapers.set(m.id, filePath);
      return Promise.resolve();
    }
    if (!this.monitors.some((m) => m.id === monitorIdOrAll)) {
      return Promise.reject(new Error(`Unknown monitor "${monitorIdOrAll}"`));
    }
    this.wallpapers.set(monitorIdOrAll, filePath);
    return Promise.resolve();
  }

  setLockScreen(filePath: string): Promise<void> {
    this.lockScreenPath = filePath;
    return Promise.resolve();
  }
}

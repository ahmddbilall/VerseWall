import { existsSync, mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NoFitError } from '../src/shared/layout';
import type { MonitorInfo } from '../src/shared/types';
import {
  getAppSettings,
  getLastAppliedSelection,
  openDatabase,
  saveAppSettings,
  seedFromContentBundle,
} from '../src/main/db';
import type { WallpaperHelper } from '../src/main/helperClient';
import { WallpaperScheduler, type WallpaperRenderer } from '../src/main/scheduler';
import type { BuiltContentBundle } from '../src/shared/contentSchema';
import { createHash } from 'node:crypto';

const tempDirs: string[] = [];

function makeHash(s: string): string {
  return createHash('sha256').update(Buffer.from(s, 'utf8')).digest('hex');
}

function setupFixture(): {
  rootDir: string;
  userDataDir: string;
  resourcesDir: string;
  origBgPath: string;
  db: ReturnType<typeof openDatabase>;
} {
  const rootDir = mkdtempSync(join(tmpdir(), 'versewall-sched-'));
  tempDirs.push(rootDir);
  const userDataDir = join(rootDir, 'userData');
  const resourcesDir = join(rootDir, 'resources');
  const bgDir = join(resourcesDir, 'backgrounds');
  mkdirSync(userDataDir, { recursive: true });
  mkdirSync(bgDir, { recursive: true });

  writeFileSync(join(bgDir, 'bg-1.jpg'), Buffer.from('bg1'));
  writeFileSync(join(bgDir, 'bg-2.jpg'), Buffer.from('bg2'));

  const origBgPath = join(rootDir, 'windows-orig.jpg');
  writeFileSync(origBgPath, Buffer.from('orig-wallpaper'));

  const bundle: BuiltContentBundle = {
    version: 1,
    set: 'demo',
    builtAt: '2026-12-13T00:00:00.000Z',
    sources: [{ key: 's1', text: 'Source 1' }],
    items: [
      {
        id: 'v-1',
        kind: 'quran',
        arabic: 'أ',
        english: 'Verse 1',
        reference: 'R1',
        source: 's1',
        demo: true,
        hashes: {
          arabic: makeHash('أ'),
          english: makeHash('Verse 1'),
          reference: makeHash('R1'),
          source: makeHash('s1'),
        },
      },
      {
        id: 'v-2',
        kind: 'hadith',
        arabic: 'ب',
        english: 'Verse 2',
        reference: 'R2',
        source: 's1',
        demo: true,
        hashes: {
          arabic: makeHash('ب'),
          english: makeHash('Verse 2'),
          reference: makeHash('R2'),
          source: makeHash('s1'),
        },
      },
    ],
    backgrounds: [
      {
        id: 'bg-1',
        file: 'backgrounds/bg-1.jpg',
        width: 6000,
        height: 4000,
        focalX: 0.5,
        focalY: 0.5,
        credit: 'C1',
        suggestedTextColor: '#FFFFFF',
        demo: true,
      },
      {
        id: 'bg-2',
        file: 'backgrounds/bg-2.jpg',
        width: 6000,
        height: 4000,
        focalX: 0.5,
        focalY: 0.5,
        credit: 'C2',
        suggestedTextColor: '#111111',
        demo: true,
      },
    ],
  };

  const db = openDatabase(':memory:');
  seedFromContentBundle(db, bundle);

  return { rootDir, userDataDir, resourcesDir, origBgPath, db };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-13T10:00:00.000Z'));
});

afterEach(() => {
  vi.useRealTimers();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('WallpaperScheduler', () => {
  it('captures original wallpapers on first run, rotates immediately, schedules next interval, and cleans up >2 files', async () => {
    const { userDataDir, resourcesDir, origBgPath, db } = setupFixture();
    saveAppSettings(db, { ...getAppSettings(db), applyToLockScreen: true });
    const monitors: MonitorInfo[] = [
      { id: 'MON-1', x: 0, y: 0, width: 1920, height: 1080, wallpaper: origBgPath },
      { id: 'MON-2', x: 1920, y: 0, width: 2560, height: 1440, wallpaper: origBgPath },
    ];

    const setCalls: { monitor: string; file: string }[] = [];
    const lockScreenCalls: string[] = [];
    const helper: WallpaperHelper = {
      listMonitors: vi.fn(async () => monitors),
      setWallpaper: vi.fn(async (monitor, file) => {
        setCalls.push({ monitor, file });
      }),
      setLockScreen: vi.fn(async (file) => {
        lockScreenCalls.push(file);
      }),
    };

    const destroyMock = vi.fn();
    const renderer: WallpaperRenderer = {
      render: vi.fn(async () => ({ pngBytes: new Uint8Array([137, 80, 78, 71]) })),
      destroy: destroyMock,
    };

    const sched = new WallpaperScheduler({
      db,
      helper,
      renderer,
      userDataDir,
      resourcesDir,
      now: () => Date.now(),
      log: () => undefined,
    });

    await sched.start();

    // Original wallpaper captured for both monitors
    const settings = getAppSettings(db);
    expect(existsSync(settings.originalWallpapers['MON-1']!)).toBe(true);
    expect(existsSync(settings.originalWallpapers['MON-2']!)).toBe(true);

    // Initial rotation applied to both monitors and RenderHost destroyed
    expect(setCalls).toHaveLength(2);
    expect(lockScreenCalls).toHaveLength(1);
    expect(destroyMock).toHaveBeenCalledTimes(1);
    expect(settings.nextChangeAt).toBe(Date.now() + 30 * 60_000);

    // Trigger 3 more rotations so >2 files would exist without cleanup
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    await vi.advanceTimersByTimeAsync(30 * 60_000);

    expect(setCalls).toHaveLength(8);
    expect(lockScreenCalls).toHaveLength(4);
    // 2 monitors * 2 kept files = 4 PNGs total in renderedDir
    const renderedFiles = readdirSync(sched.getRenderedDir());
    expect(renderedFiles).toHaveLength(4);

    // Restore original wallpaper
    const restoreRes = await sched.restoreOriginalWallpaper();
    expect(restoreRes.restoredCount).toBe(2);
    expect(getAppSettings(db).paused).toBe(true);

    sched.dispose();
    db.close();
  });

  it('rotates on power resume only when overdue and debounces display changes by 1.5s keeping same selection', async () => {
    const { userDataDir, resourcesDir, origBgPath, db } = setupFixture();
    let monitors: MonitorInfo[] = [
      { id: 'MON-1', x: 0, y: 0, width: 1920, height: 1080, wallpaper: origBgPath },
    ];
    const helper: WallpaperHelper = {
      listMonitors: vi.fn(async () => monitors),
      setWallpaper: vi.fn(async () => undefined),
      setLockScreen: vi.fn(async () => undefined),
    };
    const renderCalls: { width: number; height: number; english: string }[] = [];
    const renderer: WallpaperRenderer = {
      render: vi.fn(async (req) => {
        renderCalls.push({
          width: req.width,
          height: req.height,
          english: req.verse.english,
        });
        return { pngBytes: new Uint8Array([1, 2, 3]) };
      }),
      destroy: vi.fn(),
    };

    const sched = new WallpaperScheduler({
      db,
      helper,
      renderer,
      userDataDir,
      resourcesDir,
      now: () => Date.now(),
      log: () => undefined,
    });

    await sched.start();
    const firstSelection = getLastAppliedSelection(db)!;
    expect(renderCalls).toHaveLength(1);

    // Resume 10 minutes later (not overdue yet): should NOT rotate
    vi.setSystemTime(Date.now() + 10 * 60_000);
    sched.onPowerResumeOrUnlock();
    await vi.advanceTimersByTimeAsync(0);
    expect(renderCalls).toHaveLength(1);

    // Display changes twice within 1.5s -> debounced to 1 rerender of the SAME verse/bg
    monitors = [{ id: 'MON-1', x: 0, y: 0, width: 2560, height: 1440, wallpaper: origBgPath }];
    sched.onDisplayChanged();
    await vi.advanceTimersByTimeAsync(500);
    sched.onDisplayChanged();
    await vi.advanceTimersByTimeAsync(1500);

    expect(renderCalls).toHaveLength(2);
    expect(renderCalls[1]!.width).toBe(2560);
    expect(getLastAppliedSelection(db)!.verseId).toBe(firstSelection.verseId);

    // Simulate sleep past nextChangeAt and unlock -> rotates immediately
    const nextAt = getAppSettings(db).nextChangeAt;
    vi.setSystemTime(nextAt + 5000);
    sched.onPowerResumeOrUnlock();
    await vi.advanceTimersByTimeAsync(0);
    expect(renderCalls).toHaveLength(3);

    sched.dispose();
    db.close();
  });

  it('retries failed rotations 3 times at 60s then waits for next regular interval, and skips NoFitError verses', async () => {
    const { userDataDir, resourcesDir, origBgPath, db } = setupFixture();
    const helper: WallpaperHelper = {
      listMonitors: vi.fn(async () => [
        { id: 'MON-1', x: 0, y: 0, width: 1920, height: 1080, wallpaper: origBgPath },
      ]),
      setWallpaper: vi.fn(async () => undefined),
      setLockScreen: vi.fn(async () => undefined),
    };

    let shouldFailHard = true;
    const renderer: WallpaperRenderer = {
      render: vi.fn(async (req) => {
        if (shouldFailHard) {
          throw new Error('Transient render error');
        }
        if (req.verse.english === 'Verse 1') {
          throw new NoFitError('Too tall');
        }
        return { pngBytes: new Uint8Array([1, 2, 3]) };
      }),
      destroy: vi.fn(),
    };

    // Set interval to 15 min
    const initial = getAppSettings(db);
    saveAppSettings(db, { ...initial, intervalMinutes: 15 });

    const sched = new WallpaperScheduler({
      db,
      helper,
      renderer,
      userDataDir,
      resourcesDir,
      now: () => Date.now(),
      log: () => undefined,
    });

    await sched.start(); // attempt 0 fails -> schedules retry 1 in 60s
    expect(renderer.render).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(60_000); // retry 1
    await vi.advanceTimersByTimeAsync(60_000); // retry 2
    await vi.advanceTimersByTimeAsync(60_000); // retry 3 -> gives up until next 15m interval
    expect(renderer.render).toHaveBeenCalledTimes(4);

    // Wait 60s more -> should NOT retry again before 15m
    await vi.advanceTimersByTimeAsync(60_000);
    expect(renderer.render).toHaveBeenCalledTimes(4);

    // Recover and advance remaining 14m -> triggers next interval and skips 'v-1' (NoFitError) to apply 'v-2'
    shouldFailHard = false;
    await vi.advanceTimersByTimeAsync(14 * 60_000);
    expect(getLastAppliedSelection(db)?.verseId).toBe('v-2');

    sched.dispose();
    db.close();
  });
});

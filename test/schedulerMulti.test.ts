import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BuiltContentBundle } from '../src/shared/contentSchema';
import {
  getAppSettings,
  getLastAppliedSelection,
  openDatabase,
  saveAppSettings,
  saveLastAppliedSelection,
  seedFromContentBundle,
  setVerseEnabled,
  updateBackground,
  upsertMonitorOverride,
} from '../src/main/db';
import type { WallpaperHelper } from '../src/main/helperClient';
import { WallpaperScheduler, type WallpaperRenderer } from '../src/main/scheduler';
import { NoFitError } from '../src/shared/layout';
import type { MonitorInfo, MonitorOverrideRow } from '../src/shared/types';

const tempDirs: string[] = [];
const hash = (s: string): string =>
  createHash('sha256').update(Buffer.from(s, 'utf8')).digest('hex');

const MON_A: MonitorInfo = { id: 'MON-A', x: 0, y: 0, width: 1920, height: 1080 };
const MON_B: MonitorInfo = { id: 'MON-B', x: 1920, y: 0, width: 2560, height: 1440 };
const MON_C: MonitorInfo = { id: 'MON-C', x: -1080, y: 0, width: 1080, height: 1920 };

function makeVerse(n: number, kind: 'quran' | 'hadith' = n % 2 === 1 ? 'quran' : 'hadith') {
  const arabic = `ar${n}`;
  const english = `Verse ${n}`;
  return {
    id: `v-${n}`,
    kind,
    arabic,
    english,
    reference: `R${n}`,
    source: 's1',
    demo: true,
    hashes: {
      arabic: hash(arabic),
      english: hash(english),
      reference: hash(`R${n}`),
      source: hash('s1'),
    },
  };
}

interface Harness {
  rootDir: string;
  userDataDir: string;
  resourcesDir: string;
  db: ReturnType<typeof openDatabase>;
  monitors: MonitorInfo[];
  sched: WallpaperScheduler;
  setCalls: { monitor: string; file: string }[];
  renders: { bg: string; verse: string; width: number }[];
  events: string[];
  helper: WallpaperHelper;
  renderImpl: { fn: (req: { width: number; english: string }) => void };
  realpathMap: { fn: (p: string) => string };
}

function setup(
  options: { bgCount?: number; verseCount?: number; monitors?: MonitorInfo[] } = {},
): Harness {
  const bgCount = options.bgCount ?? 4;
  const verseCount = options.verseCount ?? 2;
  const rootDir = mkdtempSync(join(tmpdir(), 'versewall-multi-'));
  tempDirs.push(rootDir);
  const userDataDir = join(rootDir, 'userData');
  const resourcesDir = join(rootDir, 'resources');
  const bgDir = join(resourcesDir, 'backgrounds');
  mkdirSync(userDataDir, { recursive: true });
  mkdirSync(bgDir, { recursive: true });

  const backgrounds = Array.from({ length: bgCount }, (_, i) => {
    writeFileSync(join(bgDir, `bg-${i + 1}.jpg`), Buffer.from(`bg${i + 1}`));
    return {
      id: `bg-${i + 1}`,
      file: `backgrounds/bg-${i + 1}.jpg`,
      width: 6000,
      height: 4000,
      focalX: 0.5,
      focalY: 0.5,
      credit: 'c',
      suggestedTextColor: '#FFFFFF',
      demo: true,
    };
  });
  const bundle: BuiltContentBundle = {
    version: 1,
    set: 'demo',
    builtAt: '2026-12-13T00:00:00.000Z',
    sources: [{ key: 's1', text: 'Source 1' }],
    items: Array.from({ length: verseCount }, (_, i) => makeVerse(i + 1)),
    backgrounds,
  };
  const db = openDatabase(':memory:');
  seedFromContentBundle(db, bundle);

  const h = {
    rootDir,
    userDataDir,
    resourcesDir,
    db,
    monitors: options.monitors ?? [MON_A, MON_B],
    setCalls: [] as { monitor: string; file: string }[],
    renders: [] as { bg: string; verse: string; width: number }[],
    events: [] as string[],
    renderImpl: { fn: () => undefined },
    realpathMap: { fn: (p: string) => p },
  } as unknown as Harness;

  h.helper = {
    listMonitors: vi.fn(async () => h.monitors),
    setWallpaper: vi.fn(async (monitor, file) => {
      h.setCalls.push({ monitor, file });
      h.events.push(`set:${monitor}`);
    }),
    setLockScreen: vi.fn(async () => undefined),
  };
  const renderer: WallpaperRenderer = {
    render: vi.fn(async (req) => {
      const bgId = basename(req.backgroundPath, '.jpg');
      h.renders.push({ bg: bgId, verse: req.verse.english, width: req.width });
      h.events.push(`render:${req.verse.english}:${req.width}`);
      h.renderImpl.fn({ width: req.width, english: req.verse.english });
      return { pngBytes: new Uint8Array([1, 2, 3]) };
    }),
    destroy: vi.fn(),
  };
  h.sched = new WallpaperScheduler({
    db,
    helper: h.helper,
    renderer,
    userDataDir,
    resourcesDir,
    now: () => Date.now(),
    log: () => undefined,
    realpath: (p) => h.realpathMap.fn(p),
  });
  return h;
}

function monitorIds(db: Harness['db']): Record<string, string> {
  return getLastAppliedSelection(db)!.monitorBackgroundIds;
}

function verseIds(db: Harness['db']): Record<string, string> {
  return getLastAppliedSelection(db)!.monitorVerseIds;
}

function useDifferentText(db: Harness['db']): void {
  saveAppSettings(db, { ...getAppSettings(db), verseAssignment: 'different' });
}

function pin(db: Harness['db'], monitorId: string, partial: Partial<MonitorOverrideRow>): void {
  upsertMonitorOverride(db, {
    monitorId,
    backgroundMode: 'inherit',
    pinnedBackgroundId: null,
    pool: [],
    verseMode: 'inherit',
    pinnedVerseId: null,
    versePool: [],
    textStyle: null,
    ...partial,
  });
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

describe('original wallpaper capture', () => {
  it('ignores our own renders reported through the physical (MSIX) path, keeps user wallpapers', async () => {
    const h = setup({ monitors: [MON_A, MON_B] });
    const renderedDir = h.sched.getRenderedDir();
    mkdirSync(renderedDir, { recursive: true });
    const logicalRender = join(renderedDir, 'wp-abcdef12-5.png');
    writeFileSync(logicalRender, Buffer.from('x'));

    const physicalDir = join(h.rootDir, 'LocalCache', 'Roaming', 'vw', 'out');
    mkdirSync(physicalDir, { recursive: true });
    const physicalRender = join(physicalDir, 'wp-abcdef12-5.png');
    writeFileSync(physicalRender, Buffer.from('x'));
    h.realpathMap.fn = (p) => (p === logicalRender ? physicalRender : p);

    const userWallpaper = join(h.rootDir, 'user.jpg');
    writeFileSync(userWallpaper, Buffer.from('mine'));
    // Explorer may report the physical path with different casing.
    const variant = physicalRender.toUpperCase();
    h.monitors = [
      { ...MON_A, wallpaper: existsSync(variant) ? variant : physicalRender },
      { ...MON_B, wallpaper: userWallpaper },
    ];

    await h.sched.start();
    const originals = getAppSettings(h.db).originalWallpapers;
    expect(originals['MON-A']).toBeUndefined();
    expect(originals['MON-B']).toBeDefined();
    h.sched.dispose();
  });

  it('keeps originals that were already captured', async () => {
    const h = setup();
    const kept = join(h.rootDir, 'kept-original.jpg');
    writeFileSync(kept, Buffer.from('k'));
    saveAppSettings(h.db, {
      ...getAppSettings(h.db),
      originalWallpapers: { 'MON-A': kept },
    });
    const other = join(h.rootDir, 'other.jpg');
    writeFileSync(other, Buffer.from('o'));
    h.monitors = [{ ...MON_A, wallpaper: other }, MON_B];
    await h.sched.start();
    expect(getAppSettings(h.db).originalWallpapers['MON-A']).toBe(kept);
    h.sched.dispose();
  });
});

describe('rerenderCurrent rules', () => {
  it('uses the pinned image and falls back to inherit when the pinned file is missing', async () => {
    const h = setup();
    pin(h.db, 'MON-A', { backgroundMode: 'pinned', pinnedBackgroundId: 'bg-3' });
    await h.sched.rotate();
    expect(monitorIds(h.db)['MON-A']).toBe('bg-3');

    unlinkSync(join(h.resourcesDir, 'backgrounds', 'bg-3.jpg'));
    await h.sched.rerenderCurrent();
    const ids = monitorIds(h.db);
    const globalId = getLastAppliedSelection(h.db)!.globalBackgroundId;
    expect(globalId).not.toBe('bg-3');
    expect(ids['MON-A']).toBe(globalId);
    expect(ids['MON-B']).toBe(globalId);
    h.sched.dispose();
  });

  it('keeps a pool screen on its image while still valid, and re-picks when removed from the pool', async () => {
    const h = setup();
    pin(h.db, 'MON-A', { backgroundMode: 'pool', pool: ['bg-1', 'bg-2', 'bg-3'] });
    await h.sched.rotate();
    const shown = monitorIds(h.db)['MON-A']!;
    for (let i = 0; i < 6; i++) {
      await h.sched.rerenderCurrent();
      expect(monitorIds(h.db)['MON-A']).toBe(shown);
    }

    const remaining = ['bg-1', 'bg-2', 'bg-3'].filter((id) => id !== shown);
    pin(h.db, 'MON-A', { backgroundMode: 'pool', pool: remaining });
    await h.sched.rerenderCurrent();
    expect(remaining).toContain(monitorIds(h.db)['MON-A']);

    const disabledId = monitorIds(h.db)['MON-A']!;
    updateBackground(h.db, disabledId, { enabled: false });
    await h.sched.rerenderCurrent();
    const nextId = monitorIds(h.db)['MON-A']!;
    expect(nextId).not.toBe(disabledId);
    expect(remaining).toContain(nextId);
    h.sched.dispose();
  });

  it('switching a pinned screen to inherit (same mode) shows the global image', async () => {
    const h = setup();
    pin(h.db, 'MON-A', { backgroundMode: 'pinned', pinnedBackgroundId: 'bg-4' });
    await h.sched.rotate();
    const globalId = getLastAppliedSelection(h.db)!.globalBackgroundId;
    pin(h.db, 'MON-A', { backgroundMode: 'inherit' });
    await h.sched.rerenderCurrent();
    expect(monitorIds(h.db)['MON-A']).toBe(globalId);
    expect(monitorIds(h.db)['MON-B']).toBe(globalId);
    h.sched.dispose();
  });

  it('switching same -> different gives different images, and keeps them on later rerenders', async () => {
    const h = setup();
    await h.sched.rotate();
    expect(monitorIds(h.db)['MON-A']).toBe(monitorIds(h.db)['MON-B']);

    saveAppSettings(h.db, { ...getAppSettings(h.db), backgroundAssignment: 'different' });
    await h.sched.rerenderCurrent();
    const first = { ...monitorIds(h.db) };
    expect(first['MON-A']).not.toBe(first['MON-B']);

    await h.sched.rerenderCurrent();
    expect(monitorIds(h.db)).toEqual(first);

    // Switching back applies the single global image to both.
    saveAppSettings(h.db, { ...getAppSettings(h.db), backgroundAssignment: 'same' });
    await h.sched.rerenderCurrent();
    expect(monitorIds(h.db)['MON-A']).toBe(monitorIds(h.db)['MON-B']);
    h.sched.dispose();
  });

  it('picks a new global background without changing the verse when the old one is disabled', async () => {
    const h = setup();
    await h.sched.rotate();
    const before = getLastAppliedSelection(h.db)!;
    updateBackground(h.db, before.globalBackgroundId, { enabled: false });
    await h.sched.rerenderCurrent();
    const after = getLastAppliedSelection(h.db)!;
    expect(after.verseId).toBe(before.verseId);
    expect(after.globalBackgroundId).not.toBe(before.globalBackgroundId);
    expect(monitorIds(h.db)['MON-A']).toBe(after.globalBackgroundId);
    h.sched.dispose();
  });

  it('rotation in different mode is distinct per screen, and repeats instead of throwing with one image', async () => {
    const h = setup();
    saveAppSettings(h.db, { ...getAppSettings(h.db), backgroundAssignment: 'different' });
    for (let i = 0; i < 10; i++) {
      const outcome = await h.sched.rotate();
      expect(outcome.ok).toBe(true);
      const ids = monitorIds(h.db);
      expect(ids['MON-A']).not.toBe(ids['MON-B']);
    }
    h.sched.dispose();

    const single = setup({ bgCount: 1 });
    saveAppSettings(single.db, {
      ...getAppSettings(single.db),
      backgroundAssignment: 'different',
    });
    expect((await single.sched.rotate()).ok).toBe(true);
    expect(monitorIds(single.db)['MON-A']).toBe('bg-1');
    expect(monitorIds(single.db)['MON-B']).toBe('bg-1');
    single.sched.dispose();
  });
});

describe('nextBackgroundForMonitor', () => {
  it('changes only the requested monitor, keeps verse and timer', async () => {
    const h = setup();
    saveAppSettings(h.db, { ...getAppSettings(h.db), backgroundAssignment: 'different' });
    await h.sched.rotate();
    const before = getLastAppliedSelection(h.db)!;
    const nextChangeAt = getAppSettings(h.db).nextChangeAt;
    h.setCalls.length = 0;

    vi.setSystemTime(Date.now() + 5 * 60_000);
    const outcome = await h.sched.nextBackgroundForMonitor('MON-B');
    expect(outcome).toEqual({ ok: true });
    expect(h.setCalls).toHaveLength(1);
    expect(h.setCalls[0]!.monitor).toBe('MON-B');

    const after = getLastAppliedSelection(h.db)!;
    expect(after.verseId).toBe(before.verseId);
    expect(after.monitorBackgroundIds['MON-A']).toBe(before.monitorBackgroundIds['MON-A']);
    expect(after.monitorBackgroundIds['MON-B']).not.toBe(before.monitorBackgroundIds['MON-B']);
    expect(after.monitorBackgroundIds['MON-B']).not.toBe(after.monitorBackgroundIds['MON-A']);
    expect(getAppSettings(h.db).nextChangeAt).toBe(nextChangeAt);
    h.sched.dispose();
  });

  it('works for pool screens and rejects pinned or same-mode inherit screens', async () => {
    const h = setup();
    pin(h.db, 'MON-A', { backgroundMode: 'pinned', pinnedBackgroundId: 'bg-1' });
    pin(h.db, 'MON-B', { backgroundMode: 'pool', pool: ['bg-2', 'bg-3'] });
    await h.sched.rotate();

    const pinned = await h.sched.nextBackgroundForMonitor('MON-A');
    expect(pinned).toMatchObject({ ok: false, code: 'NOT_APPLICABLE' });

    const prev = monitorIds(h.db)['MON-B'];
    expect(await h.sched.nextBackgroundForMonitor('MON-B')).toEqual({ ok: true });
    expect(['bg-2', 'bg-3']).toContain(monitorIds(h.db)['MON-B']);
    expect(monitorIds(h.db)['MON-B']).not.toBe(prev);

    pin(h.db, 'MON-A', { backgroundMode: 'inherit' });
    expect(await h.sched.nextBackgroundForMonitor('MON-A')).toMatchObject({
      ok: false,
      code: 'NOT_APPLICABLE',
    });
    expect(await h.sched.nextBackgroundForMonitor('MON-ZZ')).toMatchObject({
      ok: false,
      code: 'NOT_FOUND',
    });
    h.sched.dispose();
  });

  it('does a normal rotate when nothing has been applied yet', async () => {
    const h = setup();
    expect(getLastAppliedSelection(h.db)).toBeNull();
    expect(await h.sched.nextBackgroundForMonitor('MON-A')).toEqual({ ok: true });
    expect(getLastAppliedSelection(h.db)).not.toBeNull();
    h.sched.dispose();
  });
});

describe('failure isolation', () => {
  it('continues with other monitors, records only applied ids, keeps old entries', async () => {
    const h = setup();
    saveAppSettings(h.db, { ...getAppSettings(h.db), backgroundAssignment: 'different' });
    await h.sched.rotate();
    const before = { ...monitorIds(h.db) };

    const originalSet = h.helper.setWallpaper as ReturnType<typeof vi.fn>;
    originalSet.mockImplementation(async (monitor: string, file: string) => {
      if (monitor === 'MON-B') throw new Error('monitor unplugged');
      h.setCalls.push({ monitor, file });
    });
    const outcome = await h.sched.rotate();
    expect(outcome.ok).toBe(true);
    expect(monitorIds(h.db)['MON-B']).toBe(before['MON-B']);
    h.sched.dispose();
  });

  it('fails (and reports) only when no monitor could be updated', async () => {
    const h = setup();
    (h.helper.setWallpaper as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('boom'));
    const outcome = await h.sched.nextNow();
    expect(outcome).toMatchObject({ ok: false, code: 'ROTATION_FAILED', message: 'boom' });
    expect(getLastAppliedSelection(h.db)).toBeNull();
    h.sched.dispose();
  });

  it('does not schedule an automatic retry when rotation is paused', async () => {
    const h = setup();
    saveAppSettings(h.db, { ...getAppSettings(h.db), paused: true });
    (h.helper.setWallpaper as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('boom'));
    const outcome = await h.sched.nextNow();
    expect(outcome).toMatchObject({ ok: false, code: 'ROTATION_FAILED', message: 'boom' });
    const callsAfterFailure = (h.helper.setWallpaper as ReturnType<typeof vi.fn>).mock.calls.length;
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect((h.helper.setWallpaper as ReturnType<typeof vi.fn>).mock.calls.length).toBe(
      callsAfterFailure,
    );
    h.sched.dispose();
  });

  it('propagates NoFitError: every screen is rendered before any is applied, then the verse is skipped', async () => {
    const h = setup();
    let secondMonitorRenders = 0;
    h.renderImpl.fn = (req) => {
      if (req.width === MON_B.width && secondMonitorRenders++ === 0) {
        throw new NoFitError('too tall');
      }
    };
    expect((await h.sched.rotate()).ok).toBe(true);

    const firstVerse = h.renders[0]!.verse;
    const finalVerse = h.renders[2]!.verse;
    expect(finalVerse).not.toBe(firstVerse);
    expect(h.events).toEqual([
      `render:${firstVerse}:1920`,
      `render:${firstVerse}:2560`,
      `render:${finalVerse}:1920`,
      `render:${finalVerse}:2560`,
      'set:MON-A',
      'set:MON-B',
    ]);
    h.sched.dispose();
  });

  it('keeps entries of disconnected monitors so they return to their image', async () => {
    const h = setup();
    saveAppSettings(h.db, { ...getAppSettings(h.db), backgroundAssignment: 'different' });
    await h.sched.rotate();
    const before = { ...monitorIds(h.db) };
    h.monitors = [MON_A];
    await h.sched.rotate();
    expect(monitorIds(h.db)['MON-B']).toBe(before['MON-B']);
    h.sched.dispose();
  });
});

describe('missing background files', () => {
  it('skips unreadable backgrounds when rotating and fails clearly when none are readable', async () => {
    const h = setup();
    const bgDir = join(h.resourcesDir, 'backgrounds');
    unlinkSync(join(bgDir, 'bg-1.jpg'));
    unlinkSync(join(bgDir, 'bg-2.jpg'));
    for (let i = 0; i < 12; i++) {
      expect((await h.sched.rotate()).ok).toBe(true);
      expect(['bg-3', 'bg-4']).toContain(getLastAppliedSelection(h.db)!.globalBackgroundId);
    }
    unlinkSync(join(bgDir, 'bg-3.jpg'));
    unlinkSync(join(bgDir, 'bg-4.jpg'));
    const outcome = await h.sched.nextNow();
    expect(outcome).toMatchObject({ ok: false, code: 'ROTATION_FAILED' });
    h.sched.dispose();
  });
});

describe('different text per screen', () => {
  const THREE = [MON_A, MON_B, MON_C];

  it('shows one shared verse by default, and the same verse on every screen after rerenders', async () => {
    const h = setup({ verseCount: 6, monitors: THREE });
    await h.sched.rotate();
    const ids = verseIds(h.db);
    expect(new Set(Object.values(ids)).size).toBe(1);
    expect(getLastAppliedSelection(h.db)!.verseId).toBe(ids['MON-A']);
    await h.sched.rerenderCurrent();
    expect(verseIds(h.db)).toEqual(ids);
    h.sched.dispose();
  });

  it('gives every screen its own verse on every rotation, and keeps them on rerender', async () => {
    const h = setup({ verseCount: 6, monitors: THREE });
    useDifferentText(h.db);
    for (let i = 0; i < 12; i++) {
      expect((await h.sched.rotate()).ok).toBe(true);
      expect(new Set(Object.values(verseIds(h.db))).size).toBe(3);
    }
    const before = { ...verseIds(h.db) };
    for (let i = 0; i < 4; i++) {
      await h.sched.rerenderCurrent();
      expect(verseIds(h.db)).toEqual(before);
    }
    h.sched.dispose();
  });

  it('repeats verses instead of throwing when there are too few', async () => {
    const h = setup({ verseCount: 1, monitors: THREE });
    useDifferentText(h.db);
    expect((await h.sched.rotate()).ok).toBe(true);
    expect(Object.values(verseIds(h.db))).toEqual(['v-1', 'v-1', 'v-1']);
    const two = setup({ verseCount: 2, monitors: THREE });
    useDifferentText(two.db);
    expect((await two.sched.rotate()).ok).toBe(true);
    expect(new Set(Object.values(verseIds(two.db))).size).toBe(2);
    h.sched.dispose();
    two.sched.dispose();
  });

  it('switching same -> different gives distinct verses, and back to same one verse', async () => {
    const h = setup({ verseCount: 6, monitors: THREE });
    await h.sched.rotate();
    useDifferentText(h.db);
    await h.sched.rerenderCurrent();
    expect(new Set(Object.values(verseIds(h.db))).size).toBe(3);
    saveAppSettings(h.db, { ...getAppSettings(h.db), verseAssignment: 'same' });
    await h.sched.rerenderCurrent();
    const ids = verseIds(h.db);
    expect(new Set(Object.values(ids)).size).toBe(1);
    expect(getLastAppliedSelection(h.db)!.verseId).toBe(ids['MON-A']);
    h.sched.dispose();
  });

  it('a pinned verse is always shown, even when it is not in rotation or category', async () => {
    const h = setup({ verseCount: 6, monitors: THREE });
    useDifferentText(h.db);
    saveAppSettings(h.db, { ...getAppSettings(h.db), enabledKinds: ['quran'] });
    setVerseEnabled(h.db, 'v-2', false);
    pin(h.db, 'MON-B', { verseMode: 'pinned', pinnedVerseId: 'v-2' });
    for (let i = 0; i < 6; i++) {
      await h.sched.rotate();
      const ids = verseIds(h.db);
      expect(ids['MON-B']).toBe('v-2');
      expect(['v-1', 'v-3', 'v-5']).toContain(ids['MON-A']);
      expect(ids['MON-A']).not.toBe(ids['MON-C']);
    }
    await h.sched.rerenderCurrent();
    expect(verseIds(h.db)['MON-B']).toBe('v-2');
    h.sched.dispose();
  });

  it('a pool rotates its own enabled verses, whatever the categories, and ignores turned-off ones', async () => {
    const h = setup({ verseCount: 6, monitors: THREE });
    saveAppSettings(h.db, { ...getAppSettings(h.db), enabledKinds: ['quran'] });
    setVerseEnabled(h.db, 'v-6', false);
    pin(h.db, 'MON-C', { verseMode: 'pool', versePool: ['v-2', 'v-4', 'v-6'] });
    const seen = new Set<string>();
    for (let i = 0; i < 12; i++) {
      await h.sched.rotate();
      const ids = verseIds(h.db);
      seen.add(ids['MON-C']!);
      expect(['v-2', 'v-4']).toContain(ids['MON-C']);
      // The other two screens follow the shared verse, which comes from the quran category only.
      expect(['v-1', 'v-3', 'v-5']).toContain(ids['MON-A']);
      expect(ids['MON-B']).toBe(ids['MON-A']);
    }
    expect(seen.size).toBe(2);
    h.sched.dispose();
  });

  it('rotates when every screen is pinned or has a pool, even with no verse eligible globally', async () => {
    const h = setup({ verseCount: 4, monitors: THREE });
    for (const id of ['v-1', 'v-2', 'v-3', 'v-4']) setVerseEnabled(h.db, id, false);
    setVerseEnabled(h.db, 'v-3', true);
    setVerseEnabled(h.db, 'v-4', true);
    saveAppSettings(h.db, { ...getAppSettings(h.db), enabledKinds: ['quran'] });
    // v-3 is quran, v-4 is hadith (not in the categories) and v-1 is turned off.
    pin(h.db, 'MON-A', { verseMode: 'pinned', pinnedVerseId: 'v-1' });
    pin(h.db, 'MON-B', { verseMode: 'pool', versePool: ['v-4'] });
    pin(h.db, 'MON-C', { verseMode: 'pinned', pinnedVerseId: 'v-2' });
    setVerseEnabled(h.db, 'v-3', false);
    setVerseEnabled(h.db, 'v-4', true);
    expect((await h.sched.rotate()).ok).toBe(true);
    expect(verseIds(h.db)).toEqual({ 'MON-A': 'v-1', 'MON-B': 'v-4', 'MON-C': 'v-2' });
    expect((await h.sched.rerenderCurrent()).ok).toBe(true);
    expect(verseIds(h.db)['MON-C']).toBe('v-2');
    h.sched.dispose();
  });

  it('fails clearly when a screen needs the shared rotation but no verse is eligible', async () => {
    const h = setup({ verseCount: 2, monitors: [MON_A, MON_B] });
    setVerseEnabled(h.db, 'v-1', false);
    setVerseEnabled(h.db, 'v-2', false);
    pin(h.db, 'MON-A', { verseMode: 'pinned', pinnedVerseId: 'v-1' });
    const outcome = await h.sched.rotate();
    expect(outcome).toMatchObject({ ok: false, code: 'ROTATION_FAILED' });
    expect((outcome as { message: string }).message).toContain('No enabled verses');
    h.sched.dispose();
  });

  it('a missing pinned verse or an unusable pool falls back to the main setting', async () => {
    const h = setup({ verseCount: 4, monitors: THREE });
    pin(h.db, 'MON-A', { verseMode: 'pinned', pinnedVerseId: 'gone' });
    pin(h.db, 'MON-B', { verseMode: 'pool', versePool: ['gone', 'v-4'] });
    setVerseEnabled(h.db, 'v-4', false);
    pin(h.db, 'MON-C', { verseMode: 'pool', versePool: [] });
    await h.sched.rotate();
    const ids = verseIds(h.db);
    expect(new Set(Object.values(ids)).size).toBe(1);
    h.sched.dispose();
  });

  it('changing only an image never changes a verse, and changing only a verse never changes an image', async () => {
    const h = setup({ verseCount: 6, bgCount: 6, monitors: THREE });
    saveAppSettings(h.db, {
      ...getAppSettings(h.db),
      backgroundAssignment: 'different',
      verseAssignment: 'different',
    });
    await h.sched.rotate();
    const before = getLastAppliedSelection(h.db)!;

    pin(h.db, 'MON-B', { backgroundMode: 'pinned', pinnedBackgroundId: 'bg-6' });
    await h.sched.rerenderCurrent();
    const afterImage = getLastAppliedSelection(h.db)!;
    expect(afterImage.monitorBackgroundIds['MON-B']).toBe('bg-6');
    expect(afterImage.monitorVerseIds).toEqual(before.monitorVerseIds);
    expect(afterImage.verseId).toBe(before.verseId);

    const unused = ['v-1', 'v-2', 'v-3', 'v-4', 'v-5', 'v-6'].find(
      (id) => !Object.values(before.monitorVerseIds).includes(id),
    )!;
    pin(h.db, 'MON-B', {
      backgroundMode: 'pinned',
      pinnedBackgroundId: 'bg-6',
      verseMode: 'pinned',
      pinnedVerseId: unused,
    });
    await h.sched.rerenderCurrent();
    const afterVerse = getLastAppliedSelection(h.db)!;
    expect(afterVerse.monitorVerseIds['MON-B']).toBe(unused);
    expect(afterVerse.monitorVerseIds['MON-A']).toBe(before.monitorVerseIds['MON-A']);
    expect(afterVerse.monitorVerseIds['MON-C']).toBe(before.monitorVerseIds['MON-C']);
    expect(afterVerse.monitorBackgroundIds).toEqual(afterImage.monitorBackgroundIds);
    h.sched.dispose();
  });

  it('rerender re-picks only the screen whose verse was turned off or left its pool', async () => {
    const h = setup({ verseCount: 8, monitors: THREE });
    useDifferentText(h.db);
    pin(h.db, 'MON-C', { verseMode: 'pool', versePool: ['v-1', 'v-2', 'v-3'] });
    await h.sched.rotate();
    const before = { ...verseIds(h.db) };

    setVerseEnabled(h.db, before['MON-A']!, false);
    await h.sched.rerenderCurrent();
    let after = verseIds(h.db);
    expect(after['MON-A']).not.toBe(before['MON-A']);
    expect(after['MON-B']).toBe(before['MON-B']);
    expect(after['MON-C']).toBe(before['MON-C']);

    const remaining = ['v-1', 'v-2', 'v-3'].filter((id) => id !== after['MON-C']);
    pin(h.db, 'MON-C', { verseMode: 'pool', versePool: remaining });
    await h.sched.rerenderCurrent();
    after = verseIds(h.db);
    expect(remaining).toContain(after['MON-C']);
    h.sched.dispose();
  });

  it('data saved before per-screen text (no monitorVerseIds) falls back to the shared verse', async () => {
    const h = setup({ verseCount: 6, monitors: [MON_A, MON_B] });
    await h.sched.rotate();
    const last = getLastAppliedSelection(h.db)!;
    const legacy = {
      verseId: last.verseId,
      globalBackgroundId: last.globalBackgroundId,
      monitorBackgroundIds: last.monitorBackgroundIds,
      appliedAt: last.appliedAt,
    };
    h.db
      .prepare("UPDATE settings SET value = ? WHERE key = 'last_applied_selection'")
      .run(JSON.stringify(legacy));
    expect(getLastAppliedSelection(h.db)!.monitorVerseIds).toEqual({});

    await h.sched.rerenderCurrent();
    expect(verseIds(h.db)).toEqual({ 'MON-A': last.verseId, 'MON-B': last.verseId });
    h.sched.dispose();
  });

  it('keeps entries of disconnected screens', async () => {
    const h = setup({ verseCount: 6, monitors: THREE });
    useDifferentText(h.db);
    await h.sched.rotate();
    const before = { ...verseIds(h.db) };
    h.monitors = [MON_A, MON_B];
    await h.sched.rotate();
    expect(verseIds(h.db)['MON-C']).toBe(before['MON-C']);
    h.sched.dispose();
  });
});

describe('verses that do not fit one screen', () => {
  const THREE = [MON_A, MON_B, MON_C];

  it('replaces a shared verse for all followers when it does not fit one portrait screen', async () => {
    const h = setup({ verseCount: 6, monitors: THREE });
    const rejected = new Set<string>();
    h.renderImpl.fn = (req) => {
      if (req.width === MON_C.width && !rejected.has(req.english) && rejected.size === 0) {
        rejected.add(req.english);
        throw new NoFitError('too tall');
      }
    };
    expect((await h.sched.rotate()).ok).toBe(true);
    const ids = verseIds(h.db);
    expect(new Set(Object.values(ids)).size).toBe(1);
    const [rejectedText] = [...rejected];
    expect(h.renders.at(-1)!.verse).not.toBe(rejectedText);
    // Every screen was rendered before any was applied.
    expect(h.events.indexOf('set:MON-A')).toBeGreaterThan(
      h.events.lastIndexOf(`render:${h.renders.at(-1)!.verse}:1080`),
    );
    h.sched.dispose();
  });

  it('replaces a free verse for that screen only, and does not ban it elsewhere', async () => {
    const h = setup({ verseCount: 6, monitors: THREE });
    useDifferentText(h.db);
    const badOnPortrait = new Set<string>();
    h.renderImpl.fn = (req) => {
      if (req.width === MON_C.width && badOnPortrait.size < 2) {
        badOnPortrait.add(req.english);
        throw new NoFitError('too tall');
      }
    };
    expect((await h.sched.rotate()).ok).toBe(true);
    const ids = verseIds(h.db);
    expect(new Set(Object.values(ids)).size).toBe(3);
    const bad = [...badOnPortrait].map((text) => `v-${text.split(' ')[1]}`);
    expect(bad).not.toContain(ids['MON-C']);

    // The verses that failed on the portrait screen may still appear on the other screens.
    h.renderImpl.fn = () => undefined;
    const seen = new Set<string>();
    for (let i = 0; i < 30; i++) {
      await h.sched.rotate();
      seen.add(verseIds(h.db)['MON-A']!);
      seen.add(verseIds(h.db)['MON-B']!);
    }
    expect(bad.some((id) => seen.has(id))).toBe(true);
    h.sched.dispose();
  });

  it('does not re-render screens that already rendered fine', async () => {
    const h = setup({ verseCount: 6, monitors: THREE });
    useDifferentText(h.db);
    let failures = 0;
    h.renderImpl.fn = (req) => {
      if (req.width === MON_B.width && failures++ === 0) throw new NoFitError('too wide');
    };
    expect((await h.sched.rotate()).ok).toBe(true);
    const byWidth = (w: number): number => h.renders.filter((r) => r.width === w).length;
    expect(byWidth(MON_A.width)).toBe(1);
    expect(byWidth(MON_C.width)).toBeLessThanOrEqual(2);
    expect(byWidth(MON_B.width)).toBe(2);
    h.sched.dispose();
  });

  it('a pinned verse that does not fit falls back to the main setting and is logged', async () => {
    const h = setup({ verseCount: 6, monitors: [MON_A, MON_C] });
    const logs: string[] = [];
    (h.sched as unknown as { log: (m: string) => void }).log = (m) => logs.push(m);
    pin(h.db, 'MON-C', { verseMode: 'pinned', pinnedVerseId: 'v-3' });
    h.renderImpl.fn = (req) => {
      if (req.width === MON_C.width && req.english === 'Verse 3') throw new NoFitError('too tall');
    };
    expect((await h.sched.rotate()).ok).toBe(true);
    const ids = verseIds(h.db);
    expect(ids['MON-C']).not.toBe('v-3');
    expect(ids['MON-C']).toBe(ids['MON-A']);
    expect(logs.some((m) => m.includes('pinned') && m.includes('MON-C'))).toBe(true);
    h.sched.dispose();
  });

  it('a pool where nothing fits falls back to the main setting', async () => {
    const h = setup({ verseCount: 6, monitors: [MON_A, MON_C] });
    pin(h.db, 'MON-C', { verseMode: 'pool', versePool: ['v-3', 'v-4'] });
    h.renderImpl.fn = (req) => {
      if (req.width === MON_C.width && ['Verse 3', 'Verse 4'].includes(req.english)) {
        throw new NoFitError('too tall');
      }
    };
    expect((await h.sched.rotate()).ok).toBe(true);
    const ids = verseIds(h.db);
    expect(['v-3', 'v-4']).not.toContain(ids['MON-C']);
    expect(ids['MON-C']).toBe(ids['MON-A']);
    h.sched.dispose();
  });

  it('is bounded: fails with a clear message when nothing fits a screen', async () => {
    const h = setup({ verseCount: 4, monitors: [MON_A, MON_C] });
    useDifferentText(h.db);
    h.renderImpl.fn = (req) => {
      if (req.width === MON_C.width) throw new NoFitError('too tall');
    };
    const outcome = await h.sched.rotate();
    expect(outcome).toMatchObject({ ok: false, code: 'ROTATION_FAILED' });
    expect((outcome as { message: string }).message).toContain('failed to fit');
    expect(h.renders.length).toBeLessThan(40);
    expect(h.setCalls).toHaveLength(0);
    h.sched.dispose();
  });
});

describe('nextVerseForMonitor', () => {
  const THREE = [MON_A, MON_B, MON_C];

  it('changes only the requested screen: verse, nothing else', async () => {
    const h = setup({ verseCount: 8, monitors: THREE });
    useDifferentText(h.db);
    saveAppSettings(h.db, { ...getAppSettings(h.db), backgroundAssignment: 'different' });
    await h.sched.rotate();
    const before = getLastAppliedSelection(h.db)!;
    const nextChangeAt = getAppSettings(h.db).nextChangeAt;
    h.setCalls.length = 0;

    vi.setSystemTime(Date.now() + 5 * 60_000);
    expect(await h.sched.nextVerseForMonitor('MON-B')).toEqual({ ok: true });
    expect(h.setCalls).toHaveLength(1);
    expect(h.setCalls[0]!.monitor).toBe('MON-B');
    const after = getLastAppliedSelection(h.db)!;
    expect(after.monitorVerseIds['MON-B']).not.toBe(before.monitorVerseIds['MON-B']);
    expect(Object.values(after.monitorVerseIds)).toHaveLength(3);
    expect(new Set(Object.values(after.monitorVerseIds)).size).toBe(3);
    expect(after.monitorVerseIds['MON-A']).toBe(before.monitorVerseIds['MON-A']);
    expect(after.monitorVerseIds['MON-C']).toBe(before.monitorVerseIds['MON-C']);
    expect(after.monitorBackgroundIds).toEqual(before.monitorBackgroundIds);
    expect(getAppSettings(h.db).nextChangeAt).toBe(nextChangeAt);
    h.sched.dispose();
  });

  it('works for a pool screen and explains why a pinned or shared-text screen cannot change', async () => {
    const h = setup({ verseCount: 8, monitors: [MON_A, MON_B] });
    pin(h.db, 'MON-A', { verseMode: 'pinned', pinnedVerseId: 'v-1' });
    pin(h.db, 'MON-B', { verseMode: 'pool', versePool: ['v-2', 'v-3'] });
    await h.sched.rotate();

    const pinned = await h.sched.nextVerseForMonitor('MON-A');
    expect(pinned).toMatchObject({ ok: false, code: 'NOT_APPLICABLE' });
    expect((pinned as { message: string }).message).toContain('pinned to one verse');

    const prev = verseIds(h.db)['MON-B'];
    expect(await h.sched.nextVerseForMonitor('MON-B')).toEqual({ ok: true });
    expect(['v-2', 'v-3']).toContain(verseIds(h.db)['MON-B']);
    expect(verseIds(h.db)['MON-B']).not.toBe(prev);

    pin(h.db, 'MON-A', { verseMode: 'inherit' });
    const shared = await h.sched.nextVerseForMonitor('MON-A');
    expect(shared).toMatchObject({ ok: false, code: 'NOT_APPLICABLE' });
    expect((shared as { message: string }).message).toContain('share one text');
    expect(await h.sched.nextVerseForMonitor('MON-ZZ')).toMatchObject({
      ok: false,
      code: 'NOT_FOUND',
    });
    h.sched.dispose();
  });

  it('skips a verse that does not fit that screen and tries another (bounded)', async () => {
    const h = setup({ verseCount: 6, monitors: [MON_A, MON_C] });
    useDifferentText(h.db);
    await h.sched.rotate();
    const bad = new Set<string>();
    h.renderImpl.fn = (req) => {
      if (req.width === MON_C.width && bad.size < 2) {
        bad.add(req.english);
        throw new NoFitError('too tall');
      }
    };
    expect(await h.sched.nextVerseForMonitor('MON-C')).toEqual({ ok: true });
    expect(bad.size).toBe(2);
    expect(verseIds(h.db)['MON-C']).not.toBe(verseIds(h.db)['MON-A']);
    h.sched.dispose();
  });

  it('nextBackgroundForMonitor keeps that screen own verse', async () => {
    const h = setup({ verseCount: 8, monitors: THREE });
    saveAppSettings(h.db, {
      ...getAppSettings(h.db),
      backgroundAssignment: 'different',
      verseAssignment: 'different',
    });
    await h.sched.rotate();
    const before = getLastAppliedSelection(h.db)!;
    expect(await h.sched.nextBackgroundForMonitor('MON-B')).toEqual({ ok: true });
    const after = getLastAppliedSelection(h.db)!;
    expect(after.monitorVerseIds).toEqual(before.monitorVerseIds);
    expect(after.monitorBackgroundIds['MON-B']).not.toBe(before.monitorBackgroundIds['MON-B']);
    expect(h.renders.at(-1)!.verse).toBe(`Verse ${before.monitorVerseIds['MON-B']!.slice(2)}`);
    h.sched.dispose();
  });

  it('old saved data without monitorVerseIds still works for nextBackgroundForMonitor', async () => {
    const h = setup({ verseCount: 4, monitors: [MON_A, MON_B] });
    saveAppSettings(h.db, { ...getAppSettings(h.db), backgroundAssignment: 'different' });
    await h.sched.rotate();
    const last = getLastAppliedSelection(h.db)!;
    saveLastAppliedSelection(h.db, { ...last, monitorVerseIds: {} });
    expect(await h.sched.nextBackgroundForMonitor('MON-B')).toEqual({ ok: true });
    expect(h.renders.at(-1)!.verse).toBe(`Verse ${last.verseId.slice(2)}`);
    h.sched.dispose();
  });
});

describe('actions fired at the same time', () => {
  const THREE = [MON_A, MON_B, MON_C];
  const WIDTH: Record<string, number> = {
    'MON-A': MON_A.width,
    'MON-B': MON_B.width,
    'MON-C': MON_C.width,
  };

  /** What was last rendered (and so applied) for each screen. */
  function lastRendered(h: Harness, monitorId: string): { verse: string; bg: string } {
    const hit = [...h.renders].reverse().find((r) => r.width === WIDTH[monitorId]);
    return { verse: `v-${hit!.verse.split(' ')[1]}`, bg: hit!.bg };
  }

  function expectRecordedMatchesRendered(h: Harness): void {
    const last = getLastAppliedSelection(h.db)!;
    for (const id of Object.keys(WIDTH)) {
      const shown = lastRendered(h, id);
      expect({ id, verse: last.monitorVerseIds[id] }).toEqual({ id, verse: shown.verse });
      expect({ id, bg: last.monitorBackgroundIds[id] }).toEqual({ id, bg: shown.bg });
    }
  }

  it('Next verse on two screens in a row records both screens', async () => {
    const h = setup({ verseCount: 10, bgCount: 6, monitors: THREE });
    saveAppSettings(h.db, {
      ...getAppSettings(h.db),
      backgroundAssignment: 'different',
      verseAssignment: 'different',
    });
    await h.sched.rotate();
    const before = { ...verseIds(h.db) };

    const [a, b] = await Promise.all([
      h.sched.nextVerseForMonitor('MON-A'),
      h.sched.nextVerseForMonitor('MON-B'),
    ]);
    expect(a).toEqual({ ok: true });
    expect(b).toEqual({ ok: true });
    const after = verseIds(h.db);
    expect(after['MON-A']).not.toBe(before['MON-A']);
    expect(after['MON-B']).not.toBe(before['MON-B']);
    expect(after['MON-C']).toBe(before['MON-C']);
    expectRecordedMatchesRendered(h);
    h.sched.dispose();
  });

  it('Next verse and Next image on one screen in a row keep both changes', async () => {
    const h = setup({ verseCount: 10, bgCount: 6, monitors: THREE });
    saveAppSettings(h.db, {
      ...getAppSettings(h.db),
      backgroundAssignment: 'different',
      verseAssignment: 'different',
    });
    await h.sched.rotate();
    const before = getLastAppliedSelection(h.db)!;

    await Promise.all([
      h.sched.nextVerseForMonitor('MON-B'),
      h.sched.nextBackgroundForMonitor('MON-B'),
    ]);
    const after = getLastAppliedSelection(h.db)!;
    expect(after.monitorVerseIds['MON-B']).not.toBe(before.monitorVerseIds['MON-B']);
    expect(after.monitorBackgroundIds['MON-B']).not.toBe(before.monitorBackgroundIds['MON-B']);
    expectRecordedMatchesRendered(h);
    h.sched.dispose();
  });

  it('a rerender queued behind a rotation keeps the new verse', async () => {
    const h = setup({ verseCount: 8, bgCount: 6, monitors: THREE });
    await h.sched.rotate();
    const old = getLastAppliedSelection(h.db)!;
    h.renders.length = 0;

    await Promise.all([h.sched.rotate(), h.sched.rerenderCurrent()]);
    const rotated = `v-${h.renders[0]!.verse.split(' ')[1]}`;
    expect(rotated).not.toBe(old.verseId);
    const after = getLastAppliedSelection(h.db)!;
    expect(after.verseId).toBe(rotated);
    expect(Object.values(after.monitorVerseIds)).toEqual([rotated, rotated, rotated]);
    expectRecordedMatchesRendered(h);
    h.sched.dispose();
  });
});

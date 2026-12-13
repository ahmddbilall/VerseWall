import type Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { extname, isAbsolute, join, relative, resolve } from 'node:path';
import { NoFitError } from '../shared/layout';
import {
  pickBackgroundForMonitor,
  pickNextGlobalBackground,
  pickNextVerse,
} from '../shared/selection';
import type { BackgroundRow, MonitorInfo, TextStyle, VerseRow } from '../shared/types';
import {
  getAppSettings,
  getDatasetSources,
  getLastAppliedSelection,
  getMonitorOverride,
  getSelectionState,
  listBackgrounds,
  listVerses,
  saveAppSettings,
  saveLastAppliedSelection,
  saveSelectionState,
} from './db';
import { isPathStrictlyInsideAny, type WallpaperHelper } from './helperClient';
import type { RenderRequest } from './renderHost';

export interface WallpaperRenderer {
  render(request: RenderRequest): Promise<{ pngBytes: Uint8Array }>;
  destroy(): void;
}

export interface SchedulerOptions {
  db: Database.Database;
  helper: WallpaperHelper;
  renderer: WallpaperRenderer;
  userDataDir: string;
  resourcesDir: string;
  now?: () => number;
  log?: (msg: string, err?: unknown) => void;
  onStateChanged?: () => void;
}

const MAX_SET_TIMEOUT_MS = 2_147_483_647;
const RETRY_DELAY_MS = 60_000;
const MAX_RETRIES = 3;
const DISPLAY_DEBOUNCE_MS = 1_500;

export function hashMonitorId(monitorId: string): string {
  return createHash('sha256').update(monitorId, 'utf8').digest('hex').slice(0, 8);
}

export function resolveBackgroundPath(
  bg: BackgroundRow,
  resourcesDir: string,
  userBackgroundsDir: string,
): string {
  if (bg.builtin) {
    const p = resolve(resourcesDir, bg.file);
    if (!isPathStrictlyInsideAny(p, [resourcesDir])) {
      throw new Error(`Invalid built-in background path: ${bg.file}`);
    }
    return p;
  }

  const candidate = isAbsolute(bg.file) ? resolve(bg.file) : resolve(userBackgroundsDir, bg.file);
  if (!isPathStrictlyInsideAny(candidate, [userBackgroundsDir])) {
    throw new Error(`Invalid user background path outside userData/backgrounds: ${bg.file}`);
  }
  return candidate;
}

/**
 * Deletes older rendered wallpaper PNGs in renderedDir, keeping at most 2 newest per monitor hash.
 */
export function cleanupOldRenderedFiles(renderedDir: string, keepPerMonitor = 2): void {
  if (!existsSync(renderedDir)) return;
  const entries = readdirSync(renderedDir);
  const byHash = new Map<string, { name: string; ts: number }[]>();

  const pattern = /^wp-([0-9a-f]{8})-(\d+)(?:-\d+)?\.png$/i;
  for (const name of entries) {
    const m = pattern.exec(name);
    if (!m || !m[1] || !m[2]) continue;
    const hash = m[1].toLowerCase();
    const ts = Number(m[2]);
    const list = byHash.get(hash) ?? [];
    list.push({ name, ts });
    byHash.set(hash, list);
  }

  for (const files of byHash.values()) {
    files.sort((a, b) => b.ts - a.ts || b.name.localeCompare(a.name));
    for (const stale of files.slice(keepPerMonitor)) {
      try {
        unlinkSync(join(renderedDir, stale.name));
      } catch {
        // Ignore transient file-in-use error during cleanup
      }
    }
  }
}

export class WallpaperScheduler {
  private readonly db: Database.Database;
  private readonly helper: WallpaperHelper;
  private readonly renderer: WallpaperRenderer;
  private readonly renderedDir: string;
  private readonly originalDir: string;
  private readonly userBackgroundsDir: string;
  private readonly resourcesDir: string;
  private readonly now: () => number;
  private readonly log: (msg: string, err?: unknown) => void;
  private readonly onStateChanged?: () => void;

  private rotationTimer: ReturnType<typeof setTimeout> | null = null;
  private displayDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private retryCount = 0;
  private lastTimestamp = 0;
  private sessionSkippedVerseIds = new Set<string>();
  private queue: Promise<void> = Promise.resolve();
  private disposed = false;

  constructor(options: SchedulerOptions) {
    this.db = options.db;
    this.helper = options.helper;
    this.renderer = options.renderer;
    this.renderedDir = resolve(options.userDataDir, 'rendered');
    this.originalDir = resolve(options.userDataDir, 'original');
    this.userBackgroundsDir = resolve(options.userDataDir, 'backgrounds');
    this.resourcesDir = resolve(options.resourcesDir);
    this.now = options.now ?? (() => Date.now());
    this.log =
      options.log ??
      ((msg, err) => {
        if (err !== undefined) console.error(msg, err);
        else console.log(msg);
      });
    this.onStateChanged = options.onStateChanged;

    mkdirSync(this.renderedDir, { recursive: true });
    mkdirSync(this.originalDir, { recursive: true });
    mkdirSync(this.userBackgroundsDir, { recursive: true });
  }

  getRenderedDir(): string {
    return this.renderedDir;
  }

  getOriginalDir(): string {
    return this.originalDir;
  }

  private nextMonotonicTimestamp(): number {
    const t = this.now();
    this.lastTimestamp = t > this.lastTimestamp ? t : this.lastTimestamp + 1;
    return this.lastTimestamp;
  }

  private clearRotationTimer(): void {
    if (this.rotationTimer !== null) {
      clearTimeout(this.rotationTimer);
      this.rotationTimer = null;
    }
  }

  private scheduleTimer(delayMs: number, handler: () => void): void {
    this.clearRotationTimer();
    if (this.disposed) return;
    const bounded = Math.max(0, Math.min(MAX_SET_TIMEOUT_MS, Math.round(delayMs)));
    this.rotationTimer = setTimeout(handler, bounded);
  }

  private scheduleFromSettings(): void {
    const settings = getAppSettings(this.db);
    if (settings.paused || this.disposed) {
      this.clearRotationTimer();
      return;
    }
    const remaining = settings.nextChangeAt - this.now();
    if (remaining <= 0) {
      this.scheduleTimer(0, () => {
        void this.rotate();
      });
      return;
    }
    this.scheduleTimer(remaining, () => {
      // Guard against long setTimeout clamping or sleep drift.
      const current = getAppSettings(this.db);
      if (current.paused) return;
      if (this.now() < current.nextChangeAt) {
        this.scheduleFromSettings();
      } else {
        void this.rotate();
      }
    });
  }

  private runExclusive<T>(fn: () => Promise<T>): Promise<T> {
    const task = this.queue.then(fn, fn);
    this.queue = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  }

  private captureOriginalWallpapers(monitors: readonly MonitorInfo[]): void {
    const settings = getAppSettings(this.db);
    let updated = false;
    const nextOriginals = { ...settings.originalWallpapers };

    for (const mon of monitors) {
      if (nextOriginals[mon.id] && existsSync(nextOriginals[mon.id]!)) {
        continue;
      }
      const src = mon.wallpaper;
      if (!src || !existsSync(src)) continue;
      // Never treat an already-rendered VerseWall image as the user's original wallpaper.
      const relToRendered = relative(this.renderedDir, resolve(src));
      if (relToRendered !== '' && !relToRendered.startsWith('..') && !isAbsolute(relToRendered)) {
        continue;
      }

      const ext = extname(src) || '.jpg';
      const dest = join(this.originalDir, `orig-${hashMonitorId(mon.id)}${ext}`);
      try {
        copyFileSync(src, dest);
        nextOriginals[mon.id] = dest;
        updated = true;
      } catch (err) {
        this.log(`Failed to copy original wallpaper for ${mon.id}`, err);
      }
    }

    if (updated) {
      saveAppSettings(this.db, { ...settings, originalWallpapers: nextOriginals });
    }
  }

  private getSourceCreditMap(): Map<string, string> {
    return new Map(getDatasetSources(this.db).map((s) => [s.key, s.text]));
  }

  private async renderAndApplyForMonitors(
    monitors: readonly MonitorInfo[],
    verse: VerseRow,
    monitorBackgrounds: Record<string, BackgroundRow>,
    globalStyle: TextStyle,
  ): Promise<void> {
    const sourceCredits = this.getSourceCreditMap();
    const translatorCredit = verse.sourceId ? (sourceCredits.get(verse.sourceId) ?? null) : null;
    const applyToLockScreen = getAppSettings(this.db).applyToLockScreen;
    let lockScreenApplied = false;

    try {
      for (const mon of monitors) {
        const bg = monitorBackgrounds[mon.id];
        if (!bg) continue;
        const override = getMonitorOverride(this.db, mon.id);
        const effectiveStyle = override?.textStyle ?? globalStyle;
        const bgPath = resolveBackgroundPath(bg, this.resourcesDir, this.userBackgroundsDir);

        const rendered = await this.renderer.render({
          width: mon.width,
          height: mon.height,
          backgroundPath: bgPath,
          focalX: bg.focalX,
          focalY: bg.focalY,
          zoom: bg.zoom,
          verse: {
            arabic: verse.arabic,
            english: verse.english,
            reference: verse.reference,
            translatorCredit,
          },
          style: effectiveStyle,
        });

        const ts = this.nextMonotonicTimestamp();
        const outPath = join(this.renderedDir, `wp-${hashMonitorId(mon.id)}-${ts}.png`);
        writeFileSync(outPath, Buffer.from(rendered.pngBytes));
        await this.helper.setWallpaper(mon.id, outPath);
        if (applyToLockScreen && !lockScreenApplied) {
          await this.helper.setLockScreen(outPath);
          lockScreenApplied = true;
        }
      }
    } finally {
      this.renderer.destroy();
    }

    cleanupOldRenderedFiles(this.renderedDir, 2);
  }

  private handleFailure(err: unknown): void {
    this.log('Wallpaper rotation failed', err);
    this.retryCount += 1;

    if (this.retryCount <= MAX_RETRIES) {
      this.scheduleTimer(RETRY_DELAY_MS, () => {
        void this.rotate();
      });
      return;
    }

    this.retryCount = 0;
    const settings = getAppSettings(this.db);
    if (!settings.paused) {
      const nextChangeAt = this.now() + settings.intervalMinutes * 60_000;
      saveAppSettings(this.db, { ...settings, nextChangeAt });
      this.scheduleFromSettings();
    }
    this.onStateChanged?.();
  }

  async start(): Promise<void> {
    await this.runExclusive(async () => {
      try {
        const monitors = await this.helper.listMonitors();
        this.captureOriginalWallpapers(monitors);
      } catch (err) {
        this.log('Initial monitor listing failed during startup', err);
      }
    });

    const settings = getAppSettings(this.db);
    const lastApplied = getLastAppliedSelection(this.db);

    if (!settings.paused) {
      if (lastApplied === null || this.now() >= settings.nextChangeAt) {
        await this.rotate();
      } else {
        this.scheduleFromSettings();
      }
    }
    this.onStateChanged?.();
  }

  async rotate(): Promise<void> {
    return this.runExclusive(async () => {
      try {
        const monitors = await this.helper.listMonitors();
        if (monitors.length === 0) {
          throw new Error('No active monitors reported by wallpaper helper');
        }
        this.captureOriginalWallpapers(monitors);

        const settings = getAppSettings(this.db);
        const verses = listVerses(this.db);
        const backgrounds = listBackgrounds(this.db);
        let selectionState = getSelectionState(this.db);

        const kindSet = new Set(settings.enabledKinds);
        const eligibleCount = verses.filter((v) => v.enabled && kindSet.has(v.kind)).length;
        if (eligibleCount === 0) {
          throw new Error('No enabled verses in active categories');
        }

        const bgPick = pickNextGlobalBackground({ backgrounds, state: selectionState });
        selectionState = bgPick.nextState;

        const monitorBackgrounds: Record<string, BackgroundRow> = {};
        const monitorBackgroundIds: Record<string, string> = {};
        for (const mon of monitors) {
          const override = getMonitorOverride(this.db, mon.id);
          const monBgPick = pickBackgroundForMonitor({
            monitorId: mon.id,
            globalBackground: bgPick.background,
            backgrounds,
            override,
            state: selectionState,
          });
          selectionState = monBgPick.nextState;
          monitorBackgrounds[mon.id] = monBgPick.background;
          monitorBackgroundIds[mon.id] = monBgPick.background.id;
        }

        let appliedVerse: VerseRow | null = null;
        for (let attempt = 0; attempt < eligibleCount; attempt++) {
          const versePick = pickNextVerse({
            verses,
            enabledKinds: settings.enabledKinds,
            sessionSkippedIds: this.sessionSkippedVerseIds,
            state: selectionState,
          });
          selectionState = versePick.nextState;

          try {
            await this.renderAndApplyForMonitors(
              monitors,
              versePick.verse,
              monitorBackgrounds,
              settings.style,
            );
            appliedVerse = versePick.verse;
            break;
          } catch (err) {
            if (err instanceof NoFitError) {
              this.sessionSkippedVerseIds.add(versePick.verse.id);
              this.log(`Skipping verse "${versePick.verse.id}" for session (NoFitError)`);
              continue;
            }
            throw err;
          }
        }

        if (!appliedVerse) {
          throw new Error('All eligible verses failed to fit on screen');
        }

        const nowMs = this.now();
        saveSelectionState(this.db, selectionState);
        saveLastAppliedSelection(this.db, {
          verseId: appliedVerse.id,
          globalBackgroundId: bgPick.background.id,
          monitorBackgroundIds,
          appliedAt: nowMs,
        });

        const freshSettings = getAppSettings(this.db);
        const nextChangeAt = nowMs + freshSettings.intervalMinutes * 60_000;
        saveAppSettings(this.db, { ...freshSettings, nextChangeAt });

        this.retryCount = 0;
        this.scheduleFromSettings();
        this.onStateChanged?.();
      } catch (err) {
        this.handleFailure(err);
      }
    });
  }

  async rerenderCurrent(): Promise<void> {
    const last = getLastAppliedSelection(this.db);
    if (!last) {
      await this.rotate();
      return;
    }

    let needsRotate = false;
    await this.runExclusive(async () => {
      try {
        const monitors = await this.helper.listMonitors();
        if (monitors.length === 0) return;

        const settings = getAppSettings(this.db);
        const verses = listVerses(this.db);
        const backgrounds = listBackgrounds(this.db);
        const verse = verses.find((v) => v.id === last.verseId && v.enabled);
        const globalBg = backgrounds.find((b) => b.id === last.globalBackgroundId && b.enabled);

        if (!verse || !globalBg) {
          needsRotate = true;
          return;
        }

        let selectionState = getSelectionState(this.db);
        const monitorBackgrounds: Record<string, BackgroundRow> = {};
        const monitorBackgroundIds: Record<string, string> = {};

        for (const mon of monitors) {
          const override = getMonitorOverride(this.db, mon.id);
          const prevBgId = last.monitorBackgroundIds[mon.id];
          const prevBg = prevBgId
            ? backgrounds.find((b) => b.id === prevBgId && b.enabled)
            : undefined;

          if (override?.backgroundMode === 'pinned' && override.pinnedBackgroundId) {
            const pinned = backgrounds.find((b) => b.id === override.pinnedBackgroundId);
            monitorBackgrounds[mon.id] = pinned ?? globalBg;
          } else if (prevBg && (!override || override.backgroundMode === 'inherit')) {
            monitorBackgrounds[mon.id] = prevBg;
          } else {
            const pick = pickBackgroundForMonitor({
              monitorId: mon.id,
              globalBackground: globalBg,
              backgrounds,
              override,
              state: selectionState,
            });
            selectionState = pick.nextState;
            monitorBackgrounds[mon.id] = pick.background;
          }
          monitorBackgroundIds[mon.id] = monitorBackgrounds[mon.id]!.id;
        }

        await this.renderAndApplyForMonitors(monitors, verse, monitorBackgrounds, settings.style);

        saveSelectionState(this.db, selectionState);
        saveLastAppliedSelection(this.db, {
          ...last,
          monitorBackgroundIds,
          appliedAt: this.now(),
        });
        this.retryCount = 0;
        this.onStateChanged?.();
      } catch (err) {
        if (err instanceof NoFitError) {
          this.sessionSkippedVerseIds.add(last.verseId);
          needsRotate = true;
          return;
        }
        this.handleFailure(err);
      }
    });

    if (needsRotate) {
      await this.rotate();
    }
  }

  async nextNow(): Promise<void> {
    this.retryCount = 0;
    await this.rotate();
  }

  async setPaused(paused: boolean): Promise<void> {
    const settings = getAppSettings(this.db);
    saveAppSettings(this.db, { ...settings, paused });
    if (paused) {
      this.clearRotationTimer();
    } else if (this.now() >= settings.nextChangeAt || getLastAppliedSelection(this.db) === null) {
      await this.rotate();
      return;
    } else {
      this.scheduleFromSettings();
    }
    this.onStateChanged?.();
  }

  async updateInterval(intervalMinutes: number): Promise<void> {
    const clamped = Math.max(5, Math.round(intervalMinutes));
    const settings = getAppSettings(this.db);
    const nextChangeAt = this.now() + clamped * 60_000;
    saveAppSettings(this.db, { ...settings, intervalMinutes: clamped, nextChangeAt });
    this.scheduleFromSettings();
    this.onStateChanged?.();
  }

  onPowerResumeOrUnlock(): void {
    const settings = getAppSettings(this.db);
    if (settings.paused || this.disposed) return;
    if (this.now() >= settings.nextChangeAt) {
      void this.rotate();
    } else {
      this.scheduleFromSettings();
    }
  }

  onDisplayChanged(): void {
    if (this.disposed) return;
    if (this.displayDebounceTimer !== null) {
      clearTimeout(this.displayDebounceTimer);
    }
    this.displayDebounceTimer = setTimeout(() => {
      this.displayDebounceTimer = null;
      void this.rerenderCurrent();
    }, DISPLAY_DEBOUNCE_MS);
  }

  async restoreOriginalWallpaper(): Promise<{ restoredCount: number }> {
    return this.runExclusive(async () => {
      const settings = getAppSettings(this.db);
      const monitors = await this.helper.listMonitors();
      let restoredCount = 0;

      for (const mon of monitors) {
        const origPath = settings.originalWallpapers[mon.id];
        if (!origPath || !existsSync(origPath)) continue;
        if (!isPathStrictlyInsideAny(origPath, [this.originalDir])) continue;
        await this.helper.setWallpaper(mon.id, origPath);
        restoredCount += 1;
      }

      if (restoredCount > 0) {
        saveAppSettings(this.db, { ...settings, paused: true });
        this.clearRotationTimer();
        this.onStateChanged?.();
      }
      return { restoredCount };
    });
  }

  dispose(): void {
    this.disposed = true;
    this.clearRotationTimer();
    if (this.displayDebounceTimer !== null) {
      clearTimeout(this.displayDebounceTimer);
      this.displayDebounceTimer = null;
    }
    this.renderer.destroy();
  }
}

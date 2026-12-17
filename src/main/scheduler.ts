import type Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { NoFitError } from '../shared/layout';
import {
  assignBackgrounds,
  assignVerses,
  pickNextGlobalBackground,
  pickNextVerse,
  resolveVerseSource,
  type BackgroundSlot,
  type SelectionState,
  type VerseSlot,
} from '../shared/selection';
import type {
  AppSettings,
  BackgroundAssignment,
  BackgroundRow,
  MonitorInfo,
  TextStyle,
  VerseRow,
} from '../shared/types';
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
  type LastAppliedSelection,
} from './db';
import {
  isPathStrictlyInsideAny,
  stripExtendedPathPrefix,
  type WallpaperHelper,
} from './helperClient';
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
  /** Resolves physical paths (MSIX redirects AppData). Injectable for tests. */
  realpath?: (p: string) => string;
  onStateChanged?: () => void;
}

const MAX_SET_TIMEOUT_MS = 2_147_483_647;
const RETRY_DELAY_MS = 60_000;
const MAX_RETRIES = 3;
const DISPLAY_DEBOUNCE_MS = 1_500;
const RENDERED_FILE_PATTERN = /^wp-[0-9a-f]{8}-\d+(?:-\d+)?\.png$/i;

export type ActionOutcome = { ok: true } | { ok: false; code: string; message: string };

/** True when the background's image file exists (works for files inside app.asar too). */
export function isBackgroundReadable(
  bg: BackgroundRow,
  resourcesDir: string,
  userBackgroundsDir: string,
): boolean {
  try {
    return existsSync(resolveBackgroundPath(bg, resourcesDir, userBackgroundsDir));
  } catch {
    return false;
  }
}

function currentIdsFor(
  monitors: readonly MonitorInfo[],
  last: LastAppliedSelection,
): Record<string, string> {
  const ids: Record<string, string> = {};
  for (const mon of monitors) {
    const id = last.monitorBackgroundIds[mon.id];
    if (id) ids[mon.id] = id;
  }
  return ids;
}

/** The verse each screen showed last; data saved before per-screen text falls back to `verseId`. */
function currentVerseIdsFor(
  monitors: readonly MonitorInfo[],
  last: LastAppliedSelection,
): Record<string, string> {
  const ids: Record<string, string> = {};
  for (const mon of monitors) {
    ids[mon.id] = last.monitorVerseIds[mon.id] ?? last.verseId;
  }
  return ids;
}

/** Keeps entries for monitors that were not applied (including disconnected ones). */
function mergeAppliedIds(
  previous: Record<string, string> | undefined,
  assignments: Record<string, { id: string }>,
  appliedMonitorIds: readonly string[],
): Record<string, string> {
  const merged = { ...(previous ?? {}) };
  for (const id of appliedMonitorIds) {
    const item = assignments[id];
    if (item) merged[id] = item.id;
  }
  return merged;
}

type VerseOrigin = 'shared' | 'pinned' | 'pool' | 'free';

interface VerseRoundOptions {
  /** Screens to render. */
  monitors: readonly MonitorInfo[];
  verses: readonly VerseRow[];
  settings: AppSettings;
  state: SelectionState;
  monitorBackgrounds: Record<string, BackgroundRow>;
  /** The shared verse to start from (kept on a rerender); null picks a new one when needed. */
  shared: VerseRow | null;
  /** The verse each screen showed before, kept while it is still valid. */
  keepIds: Record<string, string>;
}

interface VerseRoundResult {
  assignments: Record<string, VerseRow>;
  rendered: { mon: MonitorInfo; pngBytes: Uint8Array }[];
  state: SelectionState;
  /** The shared verse (also stored as `verseId` when screens show different verses). */
  leadVerse: VerseRow | null;
  firstError: unknown;
}

const ALL_FAILED_TO_FIT = 'All eligible verses failed to fit on screen';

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
  private readonly realpath: (p: string) => string;
  private readonly log: (msg: string, err?: unknown) => void;
  private readonly onStateChanged?: () => void;

  private rotationTimer: ReturnType<typeof setTimeout> | null = null;
  private displayDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private retryCount = 0;
  private lastTimestamp = 0;
  /** Verses that did not fit a screen the shared verse is shown on; never picked as shared again. */
  private sessionSkippedVerseIds = new Set<string>();
  /** Verses that did not fit one particular screen; skipped for that screen only. */
  private readonly sessionSkippedByMonitor = new Map<string, Set<string>>();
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
    this.realpath = options.realpath ?? ((p) => realpathSync.native(p));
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

  private ownRenderDirs(): string[] {
    const dirs = new Set<string>([this.renderedDir]);
    const add = (p: string): void => {
      dirs.add(resolve(stripExtendedPathPrefix(p)));
    };
    try {
      add(this.realpath(this.renderedDir));
    } catch {
      // Directory may not exist yet.
    }
    // The directory can exist both logically and physically (MSIX merged view), so its own
    // realpath may not match its files' realpath. Resolve the physical dir from real files too.
    try {
      for (const name of readdirSync(this.renderedDir)) {
        if (!RENDERED_FILE_PATTERN.test(name)) continue;
        try {
          add(dirname(this.realpath(join(this.renderedDir, name))));
        } catch {
          // Skip files that vanish mid-scan.
        }
      }
    } catch {
      // Ignore
    }
    return [...dirs];
  }

  /** True when `src` is one of our own rendered PNGs, via either its logical or physical path. */
  private isOwnRender(src: string, ownDirs: readonly string[]): boolean {
    const normalized = resolve(stripExtendedPathPrefix(src)).toLowerCase();
    for (const dir of ownDirs) {
      const rel = relative(dir.toLowerCase(), normalized);
      if (rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)) return true;
    }
    return (
      RENDERED_FILE_PATTERN.test(basename(normalized)) &&
      basename(dirname(normalized)) === 'rendered'
    );
  }

  private captureOriginalWallpapers(monitors: readonly MonitorInfo[]): void {
    const settings = getAppSettings(this.db);
    let updated = false;
    const nextOriginals = { ...settings.originalWallpapers };
    let ownDirs: string[] | null = null;

    for (const mon of monitors) {
      if (nextOriginals[mon.id] && existsSync(nextOriginals[mon.id]!)) {
        continue;
      }
      const src = mon.wallpaper;
      if (!src || !existsSync(src)) continue;
      // Never treat an already-rendered VerseWall image as the user's original wallpaper.
      ownDirs ??= this.ownRenderDirs();
      if (this.isOwnRender(src, ownDirs)) continue;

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

  private isReadable(bg: BackgroundRow): boolean {
    return isBackgroundReadable(bg, this.resourcesDir, this.userBackgroundsDir);
  }

  /** Enabled backgrounds whose image file can actually be read. */
  private usableBackgrounds(backgrounds: readonly BackgroundRow[]): BackgroundRow[] {
    const usable = backgrounds.filter((b) => b.enabled && this.isReadable(b));
    if (usable.length === 0) {
      throw new Error('No enabled backgrounds with a readable image file are available');
    }
    return usable;
  }

  /**
   * Resolves how each monitor gets its background. A pinned image that no longer exists or whose
   * file is missing, and a pool with nothing usable left, fall back to inherit.
   */
  private buildSlots(options: {
    monitors: readonly MonitorInfo[];
    backgrounds: readonly BackgroundRow[];
    usable: readonly BackgroundRow[];
    globalBackground: BackgroundRow | null;
    mode: BackgroundAssignment;
    previousIds: Record<string, string> | null;
  }): BackgroundSlot[] {
    const { monitors, backgrounds, usable, globalBackground, mode, previousIds } = options;
    const slots: BackgroundSlot[] = [];
    for (const mon of monitors) {
      const override = getMonitorOverride(this.db, mon.id);
      const prevId = previousIds?.[mon.id];
      const keep = prevId ? (usable.find((b) => b.id === prevId) ?? null) : null;

      if (override?.backgroundMode === 'pinned' && override.pinnedBackgroundId) {
        const pinned = backgrounds.find((b) => b.id === override.pinnedBackgroundId);
        if (pinned && this.isReadable(pinned)) {
          slots.push({ monitorId: mon.id, kind: 'fixed', background: pinned });
          continue;
        }
      } else if (override?.backgroundMode === 'pool') {
        const pool = override.pool
          .map((id) => usable.find((b) => b.id === id))
          .filter((b): b is BackgroundRow => b !== undefined);
        if (pool.length > 0) {
          slots.push({ monitorId: mon.id, kind: 'pool', pool, keep });
          continue;
        }
      }

      if (mode === 'same') {
        if (!globalBackground) throw new Error('No global background available');
        slots.push({ monitorId: mon.id, kind: 'fixed', background: globalBackground });
      } else {
        slots.push({ monitorId: mon.id, kind: 'free', keep });
      }
    }
    return slots;
  }

  private monitorSkips(monitorId: string): Set<string> {
    let skips = this.sessionSkippedByMonitor.get(monitorId);
    if (!skips) {
      skips = new Set();
      this.sessionSkippedByMonitor.set(monitorId, skips);
    }
    return skips;
  }

  /** Renders one screen. Throws NoFitError when the verse does not fit it. */
  private async renderMonitor(
    mon: MonitorInfo,
    bg: BackgroundRow,
    verse: VerseRow,
    globalStyle: TextStyle,
  ): Promise<Uint8Array> {
    const translatorCredit = verse.sourceId
      ? (this.getSourceCreditMap().get(verse.sourceId) ?? null)
      : null;
    const override = getMonitorOverride(this.db, mon.id);
    const result = await this.renderer.render({
      width: mon.width,
      height: mon.height,
      backgroundPath: resolveBackgroundPath(bg, this.resourcesDir, this.userBackgroundsDir),
      focalX: bg.focalX,
      focalY: bg.focalY,
      zoom: bg.zoom,
      verse: {
        arabic: verse.arabic,
        english: verse.english,
        reference: verse.reference,
        translatorCredit,
      },
      style: override?.textStyle ?? globalStyle,
    });
    return result.pngBytes;
  }

  /** Writes and applies already rendered screens. Throws when no screen could be updated. */
  private async applyRendered(
    rendered: readonly { mon: MonitorInfo; pngBytes: Uint8Array }[],
    options: { allowLockScreen?: boolean; firstError?: unknown } = {},
  ): Promise<string[]> {
    const applyToLockScreen =
      getAppSettings(this.db).applyToLockScreen && options.allowLockScreen !== false;
    let firstError = options.firstError;
    const applied: string[] = [];
    let lockScreenApplied = false;
    for (const { mon, pngBytes } of rendered) {
      try {
        const ts = this.nextMonotonicTimestamp();
        const outPath = join(this.renderedDir, `wp-${hashMonitorId(mon.id)}-${ts}.png`);
        writeFileSync(outPath, Buffer.from(pngBytes));
        await this.helper.setWallpaper(mon.id, outPath);
        applied.push(mon.id);
        if (applyToLockScreen && !lockScreenApplied) {
          lockScreenApplied = true;
          try {
            await this.helper.setLockScreen(outPath);
          } catch (err) {
            this.log('Setting the lock screen image failed', err);
          }
        }
      } catch (err) {
        this.log(
          `Applying wallpaper failed for monitor ${mon.id}; continuing with the others`,
          err,
        );
        firstError ??= err;
      }
    }

    if (applied.length === 0) {
      throw firstError ?? new Error('No screens could be updated');
    }
    cleanupOldRenderedFiles(this.renderedDir, 2);
    return applied;
  }

  /**
   * Chooses a verse for every screen and renders them all (nothing is applied here).
   * - The shared verse (screens following a "same text" setting) must fit every follower; if it
   *   does not, it is replaced for all followers and skipped for the rest of the session.
   * - A verse that a screen picked for itself (free or from its own selection) and that does not
   *   fit is replaced for that screen only, and skipped on that screen only.
   * - A pinned verse that does not fit makes the screen follow the main setting for this round.
   * Screens that already rendered fine are not rendered again. The loop ends because every retry
   * grows a skip list or demotes a pinned screen, and it is capped on top of that.
   */
  private async runVerseRound(options: VerseRoundOptions): Promise<VerseRoundResult> {
    const { monitors, verses, settings, monitorBackgrounds } = options;
    const sameText = settings.verseAssignment === 'same';
    const kindSet = new Set(settings.enabledKinds);
    const isEligible = (v: VerseRow): boolean => v.enabled && kindSet.has(v.kind);
    const overrides = new Map(monitors.map((m) => [m.id, getMonitorOverride(this.db, m.id)]));
    const demoted = new Set<string>();
    const rendered = new Map<string, { verseId: string; pngBytes: Uint8Array }>();
    const failed = new Set<string>();
    let firstError: unknown;
    let state = options.state;
    let shared = options.shared;
    let chosen: Record<string, string> = { ...options.keepIds };
    const maxRounds = monitors.length * (verses.length + 1) + 5;

    const sourceOf = (mon: MonitorInfo) =>
      demoted.has(mon.id)
        ? ({ kind: 'inherit' } as const)
        : resolveVerseSource(overrides.get(mon.id), verses, this.monitorSkips(mon.id));

    if (
      !options.shared &&
      Object.keys(options.keepIds).length === 0 &&
      monitors.some((m) => sourceOf(m).kind === 'inherit') &&
      !verses.some(isEligible)
    ) {
      throw new Error('No enabled verses in active categories');
    }

    try {
      for (let round = 0; ; round++) {
        if (round > maxRounds) throw new Error(ALL_FAILED_TO_FIT);
        const skippedSomething = (): boolean =>
          this.sessionSkippedVerseIds.size > 0 ||
          monitors.some((m) => this.monitorSkips(m.id).size > 0);

        const origin: Record<string, VerseOrigin> = {};
        const needShared = sameText && monitors.some((m) => sourceOf(m).kind === 'inherit');
        if (needShared && !shared) {
          try {
            const pick = pickNextVerse({
              verses,
              enabledKinds: settings.enabledKinds,
              sessionSkippedIds: this.sessionSkippedVerseIds,
              state,
            });
            state = pick.nextState;
            shared = pick.verse;
          } catch (err) {
            throw skippedSomething() ? new Error(ALL_FAILED_TO_FIT) : err;
          }
        }

        const slots: VerseSlot[] = [];
        for (const mon of monitors) {
          const source = sourceOf(mon);
          const prevId = chosen[mon.id];
          if (source.kind === 'pinned') {
            origin[mon.id] = 'pinned';
            slots.push({ monitorId: mon.id, kind: 'fixed', item: source.verse });
          } else if (source.kind === 'pool') {
            origin[mon.id] = 'pool';
            const keep = prevId ? source.pool.find((v) => v.id === prevId) : undefined;
            slots.push({ monitorId: mon.id, kind: 'pool', pool: source.pool, keep });
          } else if (needShared && shared) {
            origin[mon.id] = 'shared';
            slots.push({ monitorId: mon.id, kind: 'fixed', item: shared });
          } else {
            origin[mon.id] = 'free';
            const skips = this.monitorSkips(mon.id);
            const candidates = verses.filter((v) => isEligible(v) && !skips.has(v.id));
            const keep = prevId
              ? verses.find((v) => v.id === prevId && v.enabled && !skips.has(v.id))
              : undefined;
            slots.push({ monitorId: mon.id, kind: 'free', keep, candidates });
          }
        }

        let assigned: ReturnType<typeof assignVerses>;
        try {
          assigned = assignVerses({
            slots,
            enabledVerses: [],
            state,
            distinct: !sameText,
          });
        } catch (err) {
          throw skippedSomething() ? new Error(ALL_FAILED_TO_FIT) : err;
        }
        state = assigned.nextState;
        chosen = Object.fromEntries(
          Object.entries(assigned.assignments).map(([id, verse]) => [id, verse.id]),
        );

        let misfit: { mon: MonitorInfo; verse: VerseRow } | null = null;
        for (const mon of monitors) {
          const verse = assigned.assignments[mon.id];
          const bg = monitorBackgrounds[mon.id];
          if (!verse || !bg || failed.has(mon.id)) continue;
          if (rendered.get(mon.id)?.verseId === verse.id) continue;
          try {
            rendered.set(mon.id, {
              verseId: verse.id,
              pngBytes: await this.renderMonitor(mon, bg, verse, settings.style),
            });
          } catch (err) {
            if (err instanceof NoFitError) {
              misfit = { mon, verse };
              break;
            }
            this.log(`Rendering failed for monitor ${mon.id}; continuing with the others`, err);
            firstError ??= err;
            failed.add(mon.id);
          }
        }

        if (!misfit) {
          const follower = monitors.find((m) => origin[m.id] === 'free');
          const sharedUsed = monitors.some((m) => origin[m.id] === 'shared');
          const leadVerse =
            (sharedUsed ? shared : null) ??
            (follower ? assigned.assignments[follower.id] : undefined) ??
            (monitors[0] ? assigned.assignments[monitors[0].id] : undefined) ??
            null;
          return {
            assignments: assigned.assignments,
            rendered: monitors.flatMap((mon) => {
              const entry = rendered.get(mon.id);
              return entry && !failed.has(mon.id) ? [{ mon, pngBytes: entry.pngBytes }] : [];
            }),
            state,
            leadVerse,
            firstError,
          };
        }

        const { mon, verse } = misfit;
        const kind = origin[mon.id];
        if (kind === 'shared') {
          this.sessionSkippedVerseIds.add(verse.id);
          shared = null;
          this.log(`Skipping verse "${verse.id}" for session (NoFitError)`);
        } else if (kind === 'pinned') {
          demoted.add(mon.id);
          this.log(
            `The verse pinned to monitor ${mon.id} does not fit; it follows the main setting instead`,
          );
        } else {
          this.monitorSkips(mon.id).add(verse.id);
          this.log(`Skipping verse "${verse.id}" on monitor ${mon.id} for session (NoFitError)`);
        }
      }
    } finally {
      this.renderer.destroy();
    }
  }

  private handleFailure(err: unknown): ActionOutcome {
    this.log('Wallpaper rotation failed', err);
    if (getAppSettings(this.db).paused) {
      // A paused rotation must not retry in the background; the failure is still reported.
      this.retryCount = 0;
      return {
        ok: false,
        code: 'ROTATION_FAILED',
        message: err instanceof Error ? err.message : String(err),
      };
    }
    this.retryCount += 1;

    if (this.retryCount <= MAX_RETRIES) {
      this.scheduleTimer(RETRY_DELAY_MS, () => {
        void this.rotate();
      });
    } else {
      this.retryCount = 0;
      const settings = getAppSettings(this.db);
      if (!settings.paused) {
        const nextChangeAt = this.now() + settings.intervalMinutes * 60_000;
        saveAppSettings(this.db, { ...settings, nextChangeAt });
        this.scheduleFromSettings();
      }
      this.onStateChanged?.();
    }
    return {
      ok: false,
      code: 'ROTATION_FAILED',
      message: err instanceof Error ? err.message : String(err),
    };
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

  /** Never rejects; failures are reported through the outcome (and retried via the timer). */
  async rotate(): Promise<ActionOutcome> {
    return this.runExclusive(async (): Promise<ActionOutcome> => {
      try {
        const monitors = await this.helper.listMonitors();
        if (monitors.length === 0) {
          throw new Error('No active monitors reported by wallpaper helper');
        }
        this.captureOriginalWallpapers(monitors);

        const settings = getAppSettings(this.db);
        const verses = listVerses(this.db);
        const backgrounds = listBackgrounds(this.db);
        const previous = getLastAppliedSelection(this.db);
        let selectionState = getSelectionState(this.db);

        const usable = this.usableBackgrounds(backgrounds);
        const mode = settings.backgroundAssignment;
        let globalBackground: BackgroundRow | null = null;
        if (mode === 'same') {
          const bgPick = pickNextGlobalBackground({ backgrounds: usable, state: selectionState });
          selectionState = bgPick.nextState;
          globalBackground = bgPick.background;
        }

        const slots = this.buildSlots({
          monitors,
          backgrounds,
          usable,
          globalBackground,
          mode,
          previousIds: null,
        });
        const assigned = assignBackgrounds({
          slots,
          enabledBackgrounds: usable,
          state: selectionState,
          distinct: mode === 'different',
        });
        selectionState = assigned.nextState;
        const monitorBackgrounds = assigned.assignments;
        const globalBackgroundId =
          globalBackground?.id ?? monitorBackgrounds[monitors[0]!.id]?.id ?? usable[0]!.id;

        const round = await this.runVerseRound({
          monitors,
          verses,
          settings,
          state: selectionState,
          monitorBackgrounds,
          shared: null,
          keepIds: {},
        });
        const appliedMonitorIds = await this.applyRendered(round.rendered, {
          firstError: round.firstError,
        });
        selectionState = round.state;

        const nowMs = this.now();
        saveSelectionState(this.db, selectionState);
        saveLastAppliedSelection(this.db, {
          verseId: round.leadVerse!.id,
          globalBackgroundId,
          monitorBackgroundIds: mergeAppliedIds(
            previous?.monitorBackgroundIds,
            monitorBackgrounds,
            appliedMonitorIds,
          ),
          monitorVerseIds: mergeAppliedIds(
            previous?.monitorVerseIds,
            round.assignments,
            appliedMonitorIds,
          ),
          appliedAt: nowMs,
        });

        const freshSettings = getAppSettings(this.db);
        const nextChangeAt = nowMs + freshSettings.intervalMinutes * 60_000;
        saveAppSettings(this.db, { ...freshSettings, nextChangeAt });

        this.retryCount = 0;
        this.scheduleFromSettings();
        this.onStateChanged?.();
        return { ok: true };
      } catch (err) {
        return this.handleFailure(err);
      }
    });
  }

  /**
   * Re-applies what is shown, keeping the image and the verse of each screen wherever they are
   * still valid (a changed image never changes a verse and the other way round). Never rejects.
   */
  async rerenderCurrent(): Promise<ActionOutcome> {
    let needsRotate = false;
    const outcome = await this.runExclusive(async (): Promise<ActionOutcome> => {
      try {
        // Read inside the queue: an earlier queued action may have just changed it.
        const last = getLastAppliedSelection(this.db);
        if (!last) {
          needsRotate = true;
          return { ok: true };
        }
        const monitors = await this.helper.listMonitors();
        if (monitors.length === 0) {
          return { ok: false, code: 'NO_MONITORS', message: 'No active screens were found.' };
        }

        const settings = getAppSettings(this.db);
        const verses = listVerses(this.db);
        const backgrounds = listBackgrounds(this.db);

        const usable = this.usableBackgrounds(backgrounds);
        const mode = settings.backgroundAssignment;
        let selectionState = getSelectionState(this.db);

        // A disabled/missing global image is replaced without changing any verse.
        let globalBackground: BackgroundRow | null = null;
        if (mode === 'same') {
          globalBackground = usable.find((b) => b.id === last.globalBackgroundId) ?? null;
          if (!globalBackground) {
            const bgPick = pickNextGlobalBackground({ backgrounds: usable, state: selectionState });
            selectionState = bgPick.nextState;
            globalBackground = bgPick.background;
          }
        }

        const slots = this.buildSlots({
          monitors,
          backgrounds,
          usable,
          globalBackground,
          mode,
          previousIds: last.monitorBackgroundIds,
        });
        const assigned = assignBackgrounds({
          slots,
          enabledBackgrounds: usable,
          state: selectionState,
          distinct: mode === 'different',
        });
        selectionState = assigned.nextState;
        const monitorBackgrounds = assigned.assignments;

        const round = await this.runVerseRound({
          monitors,
          verses,
          settings,
          state: selectionState,
          monitorBackgrounds,
          shared:
            settings.verseAssignment === 'same'
              ? (verses.find((v) => v.id === last.verseId && v.enabled) ?? null)
              : null,
          keepIds: currentVerseIdsFor(monitors, last),
        });
        const appliedMonitorIds = await this.applyRendered(round.rendered, {
          firstError: round.firstError,
        });

        const globalBackgroundId =
          globalBackground?.id ??
          (usable.some((b) => b.id === last.globalBackgroundId) ? last.globalBackgroundId : null) ??
          monitorBackgrounds[monitors[0]!.id]?.id ??
          usable[0]!.id;
        saveSelectionState(this.db, round.state);
        saveLastAppliedSelection(this.db, {
          ...last,
          verseId: round.leadVerse?.id ?? last.verseId,
          globalBackgroundId,
          monitorBackgroundIds: mergeAppliedIds(
            last.monitorBackgroundIds,
            monitorBackgrounds,
            appliedMonitorIds,
          ),
          monitorVerseIds: mergeAppliedIds(
            last.monitorVerseIds,
            round.assignments,
            appliedMonitorIds,
          ),
          appliedAt: this.now(),
        });
        this.retryCount = 0;
        this.onStateChanged?.();
        return { ok: true };
      } catch (err) {
        return this.handleFailure(err);
      }
    });

    return needsRotate ? this.rotate() : outcome;
  }

  /** The verse a screen shows right now, or null when it was removed or turned off. */
  private currentVerseFor(
    monitorId: string,
    last: LastAppliedSelection,
    verses: readonly VerseRow[],
  ): VerseRow | null {
    const source = resolveVerseSource(getMonitorOverride(this.db, monitorId), verses);
    if (source.kind === 'pinned') return source.verse;
    const id = last.monitorVerseIds[monitorId] ?? last.verseId;
    return verses.find((v) => v.id === id && v.enabled) ?? null;
  }

  /**
   * Re-picks the background of one monitor only. Keeps that screen's verse, the other screens
   * and the rotation timer. Never rejects.
   */
  async nextBackgroundForMonitor(monitorId: string): Promise<ActionOutcome> {
    let needsRotate = false;
    const outcome = await this.runExclusive(async (): Promise<ActionOutcome> => {
      let verse: VerseRow | null = null;
      try {
        // Read inside the queue: an earlier queued action may have just changed it.
        const last = getLastAppliedSelection(this.db);
        if (!last) {
          needsRotate = true;
          return { ok: true };
        }
        const monitors = await this.helper.listMonitors();
        const mon = monitors.find((m) => m.id === monitorId);
        if (!mon) {
          return {
            ok: false,
            code: 'NOT_FOUND',
            message: 'That screen is not connected right now.',
          };
        }

        const settings = getAppSettings(this.db);
        const verses = listVerses(this.db);
        const backgrounds = listBackgrounds(this.db);
        verse = this.currentVerseFor(mon.id, last, verses);
        if (!verse) {
          needsRotate = true;
          return { ok: true };
        }

        const usable = this.usableBackgrounds(backgrounds);
        const mode = settings.backgroundAssignment;
        const override = getMonitorOverride(this.db, mon.id);

        const pinned =
          override?.backgroundMode === 'pinned' && override.pinnedBackgroundId
            ? backgrounds.find((b) => b.id === override.pinnedBackgroundId)
            : undefined;
        if (pinned && this.isReadable(pinned)) {
          return {
            ok: false,
            code: 'NOT_APPLICABLE',
            message:
              'This screen is pinned to one background. Unpin it or use a pool to shuffle its image.',
          };
        }

        let slot: BackgroundSlot;
        const pool =
          override?.backgroundMode === 'pool'
            ? override.pool
                .map((id) => usable.find((b) => b.id === id))
                .filter((b): b is BackgroundRow => b !== undefined)
            : [];
        if (pool.length > 0) {
          slot = { monitorId: mon.id, kind: 'pool', pool };
        } else if (mode === 'different') {
          slot = { monitorId: mon.id, kind: 'free' };
        } else {
          return {
            ok: false,
            code: 'NOT_APPLICABLE',
            message:
              'All screens share one background. Turn on different backgrounds per screen, or give this screen a pool, to change it on its own.',
          };
        }

        // Avoid the images currently shown on any screen (including this one).
        const avoidIds = [...new Set(Object.values(currentIdsFor(monitors, last)))];
        const assigned = assignBackgrounds({
          slots: [slot],
          enabledBackgrounds: usable,
          state: getSelectionState(this.db),
          distinct: true,
          avoidIds,
        });
        let pngBytes: Uint8Array;
        try {
          pngBytes = await this.renderMonitor(
            mon,
            assigned.assignments[mon.id]!,
            verse,
            settings.style,
          );
        } finally {
          this.renderer.destroy();
        }
        const applied = await this.applyRendered([{ mon, pngBytes }], {
          allowLockScreen: monitors[0]?.id === mon.id,
        });

        saveSelectionState(this.db, assigned.nextState);
        saveLastAppliedSelection(this.db, {
          ...last,
          monitorBackgroundIds: mergeAppliedIds(
            last.monitorBackgroundIds,
            assigned.assignments,
            applied,
          ),
          monitorVerseIds: mergeAppliedIds(last.monitorVerseIds, { [mon.id]: verse }, applied),
        });
        this.onStateChanged?.();
        return { ok: true };
      } catch (err) {
        if (err instanceof NoFitError && verse) {
          this.skipVerseFor(monitorId, verse.id);
          needsRotate = true;
          return { ok: true };
        }
        this.log('Changing the background for one screen failed', err);
        return {
          ok: false,
          code: 'ROTATION_FAILED',
          message: err instanceof Error ? err.message : String(err),
        };
      }
    });

    return needsRotate ? this.rotate() : outcome;
  }

  /** Records that a verse does not fit a screen, in the list that matches how it was chosen. */
  private skipVerseFor(monitorId: string, verseId: string): void {
    const source = resolveVerseSource(getMonitorOverride(this.db, monitorId), listVerses(this.db));
    if (source.kind === 'inherit' && getAppSettings(this.db).verseAssignment === 'same') {
      this.sessionSkippedVerseIds.add(verseId);
    } else {
      this.monitorSkips(monitorId).add(verseId);
    }
  }

  /**
   * Re-picks the verse of one monitor only. Keeps that screen's image, the other screens and the
   * rotation timer. Never rejects.
   */
  async nextVerseForMonitor(monitorId: string): Promise<ActionOutcome> {
    let needsRotate = false;
    const outcome = await this.runExclusive(async (): Promise<ActionOutcome> => {
      try {
        // Read inside the queue: an earlier queued action may have just changed it.
        const last = getLastAppliedSelection(this.db);
        if (!last) {
          needsRotate = true;
          return { ok: true };
        }
        const monitors = await this.helper.listMonitors();
        const mon = monitors.find((m) => m.id === monitorId);
        if (!mon) {
          return {
            ok: false,
            code: 'NOT_FOUND',
            message: 'That screen is not connected right now.',
          };
        }

        const settings = getAppSettings(this.db);
        const verses = listVerses(this.db);
        const backgrounds = listBackgrounds(this.db);
        const override = getMonitorOverride(this.db, mon.id);
        const source = resolveVerseSource(override, verses);
        if (source.kind === 'pinned') {
          return {
            ok: false,
            code: 'NOT_APPLICABLE',
            message:
              'This screen is pinned to one verse. Unpin it or choose rotating verses to change its text.',
          };
        }
        if (source.kind === 'inherit' && settings.verseAssignment === 'same') {
          return {
            ok: false,
            code: 'NOT_APPLICABLE',
            message:
              'All screens share one text. Turn on different text per screen, or give this screen its own rotation, to change it on its own.',
          };
        }

        // The screen keeps its own image (replaced only when that image is no longer usable).
        const usable = this.usableBackgrounds(backgrounds);
        const pinnedBg =
          override?.backgroundMode === 'pinned' && override.pinnedBackgroundId
            ? usable.find((b) => b.id === override.pinnedBackgroundId)
            : undefined;
        const shownId = last.monitorBackgroundIds[mon.id] ?? last.globalBackgroundId;
        const background =
          pinnedBg ?? usable.find((b) => b.id === shownId) ?? (usable[0] as BackgroundRow);

        const avoidIds = [...new Set(Object.values(currentVerseIdsFor(monitors, last)))];
        const skips = this.monitorSkips(mon.id);
        const kindSet = new Set(settings.enabledKinds);
        let state = getSelectionState(this.db);
        let chosen: VerseRow | null = null;
        let pngBytes: Uint8Array | null = null;
        try {
          for (let attempt = 0; attempt <= verses.length; attempt++) {
            const current = resolveVerseSource(override, verses, skips);
            const slot: VerseSlot =
              current.kind === 'pool'
                ? { monitorId: mon.id, kind: 'pool', pool: current.pool }
                : {
                    monitorId: mon.id,
                    kind: 'free',
                    candidates: verses.filter(
                      (v) => v.enabled && kindSet.has(v.kind) && !skips.has(v.id),
                    ),
                  };
            if (slot.kind === 'free' && (slot.candidates?.length ?? 0) === 0) break;
            const assigned = assignVerses({
              slots: [slot],
              enabledVerses: [],
              state,
              distinct: true,
              avoidIds,
            });
            state = assigned.nextState;
            const verse = assigned.assignments[mon.id]!;
            try {
              pngBytes = await this.renderMonitor(mon, background, verse, settings.style);
              chosen = verse;
              break;
            } catch (err) {
              if (!(err instanceof NoFitError)) throw err;
              skips.add(verse.id);
              this.log(
                `Skipping verse "${verse.id}" on monitor ${mon.id} for session (NoFitError)`,
              );
            }
          }
        } finally {
          this.renderer.destroy();
        }
        if (!chosen || !pngBytes) {
          throw new Error('No other verse fits on this screen.');
        }

        const applied = await this.applyRendered([{ mon, pngBytes }], {
          allowLockScreen: monitors[0]?.id === mon.id,
        });
        saveSelectionState(this.db, state);
        saveLastAppliedSelection(this.db, {
          ...last,
          monitorBackgroundIds: mergeAppliedIds(
            last.monitorBackgroundIds,
            { [mon.id]: background },
            applied,
          ),
          monitorVerseIds: mergeAppliedIds(last.monitorVerseIds, { [mon.id]: chosen }, applied),
        });
        this.onStateChanged?.();
        return { ok: true };
      } catch (err) {
        this.log('Changing the verse for one screen failed', err);
        return {
          ok: false,
          code: 'ROTATION_FAILED',
          message: err instanceof Error ? err.message : String(err),
        };
      }
    });

    return needsRotate ? this.rotate() : outcome;
  }

  async nextNow(): Promise<ActionOutcome> {
    this.retryCount = 0;
    return this.rotate();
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
      this.rerenderCurrent().catch((err: unknown) => {
        this.log('Re-rendering after a display change failed', err);
      });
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
        // Re-read: settings may have changed while the helper was working.
        saveAppSettings(this.db, { ...getAppSettings(this.db), paused: true });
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

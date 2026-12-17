import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import sharp, { type Metadata } from 'sharp';
import { pickSuggestedTextColor } from '../shared/contrast';
import { BUNDLED_FONTS } from '../shared/fontAssets';
import {
  BackgroundDeleteInputSchema,
  BackgroundGroupEnabledSchema,
  BackgroundUpdateInputSchema,
  MonitorNextBackgroundInputSchema,
  MonitorNextVerseInputSchema,
  OverrideGetInputSchema,
  OverrideResetInputSchema,
  OverrideSetInputSchema,
  PreviewRenderInputSchema,
  SettingsPatchSchema,
  VerseAddInputSchema,
  VerseDeleteInputSchema,
  VerseSetEnabledInputSchema,
  VerseUpdateInputSchema,
  WindowControlActionSchema,
  type BackgroundWithThumbnail,
  type ContentListPayload,
  type DependencyLicenseEntry,
  type FontAboutEntry,
  type IpcResult,
  type PreviewRenderPayload,
} from '../shared/ipc';
import { computeVerseLayout, LAYOUT_FONTS, NoFitError } from '../shared/layout';
import {
  DEFAULT_TEXT_STYLE,
  type BackgroundRow,
  type MonitorInfo,
  type MonitorOverrideRow,
} from '../shared/types';
import {
  deleteMonitorOverride,
  deleteUserBackground,
  deleteUserVerse,
  getAppSettings,
  getBackgroundById,
  getDatasetMeta,
  getDatasetSources,
  getLastAppliedSelection,
  getMonitorOverride,
  getVerseById,
  insertUserBackground,
  insertUserVerse,
  listBackgrounds,
  listMonitorOverrides,
  listVerses,
  removeBackgroundFromOverrides,
  removeVerseFromOverrides,
  saveAppSettings,
  setVerseEnabled,
  setBackgroundGroupEnabled,
  updateBackground,
  updateUserVerse,
  upsertMonitorOverride,
} from './db';
import type { WallpaperHelper } from './helperClient';
import {
  isBackgroundReadable,
  resolveBackgroundPath,
  type ActionOutcome,
  type WallpaperScheduler,
} from './scheduler';
import { ThumbnailService } from './thumbnails';

const MAX_IMPORT_PIXELS = 100_000_000; // 100 MP decode guard (section 7.1)

export class IpcError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'IpcError';
  }
}

function getMimeType(filePath: string): string {
  const ext = extname(filePath).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  return 'image/jpeg';
}

function validateUserVerseFit(verse: {
  arabic: string | null;
  english: string;
  reference: string | null;
}): void {
  try {
    computeVerseLayout({
      width: 1920,
      height: 1080,
      verse,
      style: DEFAULT_TEXT_STYLE,
      minFitFactor: 0.5,
      measureWidth: (text, font) => {
        const factor = font.family === LAYOUT_FONTS.arabicFamily ? 0.56 : 0.52;
        return text.length * font.sizePx * factor;
      },
    });
  } catch (err) {
    if (err instanceof NoFitError) {
      throw new IpcError(
        'NO_FIT',
        'Text is too long to fit safely on screen at 1920x1080. Please shorten it.',
      );
    }
    throw err;
  }
}

async function computeSuggestedTextColor(imagePath: string): Promise<'#FFFFFF' | '#111111'> {
  const img = sharp(imagePath).rotate();
  const meta = await img.metadata();
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  if (width <= 0 || height <= 0) return '#FFFFFF';

  const cropW = Math.max(1, Math.round(width * 0.5));
  const cropH = Math.max(1, Math.round(height * 0.5));
  const left = Math.max(0, Math.floor((width - cropW) / 2));
  const top = Math.max(0, Math.floor((height - cropH) / 2));

  const { data } = await img
    .extract({ left, top, width: cropW, height: cropH })
    .resize(1, 1, { kernel: 'cubic' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  return pickSuggestedTextColor({
    r: data[0] ?? 0,
    g: data[1] ?? 0,
    b: data[2] ?? 0,
  });
}

function hasUpscaleWarning(bg: BackgroundRow, monitors: readonly MonitorInfo[]): boolean {
  if (monitors.length === 0) return bg.width < 1920 || bg.height < 1080;
  return monitors.some((m) => Math.max(m.width / bg.width, m.height / bg.height) > 1.0);
}

async function toBackgroundWithThumbnail(
  bg: BackgroundRow,
  monitors: readonly MonitorInfo[],
  thumbnails: ThumbnailService,
): Promise<BackgroundWithThumbnail> {
  const { dataUrl, missing } = await thumbnails.get(bg);
  return {
    ...bg,
    thumbnailDataUrl: dataUrl,
    missing,
    upscaleWarning: hasUpscaleWarning(bg, monitors),
  };
}

function handle<T>(fn: (rawArg: unknown) => Promise<T> | T) {
  return async (_event: Electron.IpcMainInvokeEvent, rawArg: unknown): Promise<IpcResult<T>> => {
    try {
      const data = await fn(rawArg);
      return { ok: true, data };
    } catch (err) {
      if (err instanceof IpcError) {
        return { ok: false, code: err.code, message: err.message };
      }
      return {
        ok: false,
        code: 'INTERNAL_ERROR',
        message: err instanceof Error ? err.message : String(err),
      };
    }
  };
}

export interface RegisterIpcOptions {
  db: Database.Database;
  helper: WallpaperHelper;
  scheduler: WallpaperScheduler;
  userDataDir: string;
  resourcesDir: string;
  fontsDir: string;
  getMainWindow: () => BrowserWindow | null;
  notifyStateChanged: () => void;
}

export function registerIpcHandlers(options: RegisterIpcOptions): void {
  const {
    db,
    helper,
    scheduler,
    userDataDir,
    resourcesDir,
    fontsDir,
    getMainWindow,
    notifyStateChanged,
  } = options;
  const userBackgroundsDir = resolve(userDataDir, 'backgrounds');
  const thumbnailsDir = resolve(userDataDir, 'thumbnails');
  mkdirSync(userBackgroundsDir, { recursive: true });
  mkdirSync(thumbnailsDir, { recursive: true });
  const thumbnails = new ThumbnailService({
    thumbnailsDir,
    resolveSourcePath: (bg) => resolveBackgroundPath(bg, resourcesDir, userBackgroundsDir),
    log: (msg, err) => console.error(msg, err),
  });

  async function importBackgroundPath(sourcePath: string): Promise<BackgroundWithThumbnail> {
    const img = sharp(sourcePath, { limitInputPixels: MAX_IMPORT_PIXELS });
    let meta: Metadata;
    try {
      meta = await img.metadata();
    } catch (err) {
      throw new IpcError(
        'DECODE_GUARD',
        `Unsupported or invalid image: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    const rawW = meta.width ?? 0;
    const rawH = meta.height ?? 0;
    if (rawW <= 0 || rawH <= 0) {
      throw new IpcError('VALIDATION_ERROR', 'Could not read image dimensions.');
    }
    if (rawW * rawH > MAX_IMPORT_PIXELS) {
      throw new IpcError(
        'DECODE_GUARD',
        `Image exceeds the 100 megapixel limit (${rawW}x${rawH}).`,
      );
    }
    if (meta.format !== 'jpeg' && meta.format !== 'png' && meta.format !== 'webp') {
      throw new IpcError('VALIDATION_ERROR', 'Only JPG, PNG, and WebP images are supported.');
    }

    const id = `u:${randomUUID()}`;
    const ext = meta.format === 'png' ? '.png' : meta.format === 'webp' ? '.webp' : '.jpg';
    const fileName = `${id.replace(':', '-')}${ext}`;
    const destPath = join(userBackgroundsDir, fileName);
    const oriented = sharp(sourcePath, { limitInputPixels: MAX_IMPORT_PIXELS }).rotate();
    if (meta.format === 'png') {
      await oriented.png().toFile(destPath);
    } else if (meta.format === 'webp') {
      await oriented.webp({ quality: 92 }).toFile(destPath);
    } else {
      await oriented.jpeg({ quality: 92 }).toFile(destPath);
    }

    const finalMeta = await sharp(destPath).metadata();
    const created = insertUserBackground(db, {
      id,
      file: fileName,
      width: finalMeta.width ?? rawW,
      height: finalMeta.height ?? rawH,
      suggestedTextColor: await computeSuggestedTextColor(destPath),
      credit: 'User imported image',
    });
    const monitors = await safeListMonitors();
    return toBackgroundWithThumbnail(created, monitors, thumbnails);
  }

  async function safeListMonitors(): Promise<MonitorInfo[]> {
    try {
      return await helper.listMonitors();
    } catch {
      return [];
    }
  }

  ipcMain.handle(
    'content:list',
    handle<ContentListPayload>(async () => {
      const monitors = await safeListMonitors();
      const verses = listVerses(db);
      const rawBackgrounds = listBackgrounds(db);
      const backgrounds = await Promise.all(
        rawBackgrounds.map((bg) => toBackgroundWithThumbnail(bg, monitors, thumbnails)),
      );

      const fonts: FontAboutEntry[] = [];
      const fontBuffers: Record<string, Uint8Array> = {};
      for (const f of BUNDLED_FONTS) {
        const fontPath = join(fontsDir, f.fileName);
        const licensePath = join(fontsDir, f.licenseFileName);
        if (existsSync(fontPath)) {
          fontBuffers[f.family] = readFileSync(fontPath);
        }
        fonts.push({
          family: f.family,
          displayName: f.displayName,
          licenseText: existsSync(licensePath) ? readFileSync(licensePath, 'utf8') : '',
        });
      }

      const licensesPath = join(resourcesDir, 'licenses.json');
      const dependencyLicenses: DependencyLicenseEntry[] = existsSync(licensesPath)
        ? (JSON.parse(readFileSync(licensesPath, 'utf8')) as DependencyLicenseEntry[])
        : [];

      return {
        appVersion: app.getVersion(),
        verses,
        backgrounds,
        sources: getDatasetSources(db),
        datasetMeta: getDatasetMeta(db),
        fonts,
        fontBuffers,
        dependencyLicenses,
        lastApplied: getLastAppliedSelection(db),
      };
    }),
  );

  ipcMain.handle(
    'verse:add',
    handle((raw) => {
      const parsed = VerseAddInputSchema.safeParse(raw);
      if (!parsed.success) {
        throw new IpcError(
          'VALIDATION_ERROR',
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }
      const { arabic, english, reference } = parsed.data;
      const normalizedArabic = arabic;
      const normalizedRef = reference && reference.length > 0 ? reference : null;

      validateUserVerseFit({ arabic: normalizedArabic, english, reference: normalizedRef });

      const created = insertUserVerse(db, {
        id: `u:${randomUUID()}`,
        arabic: normalizedArabic,
        english,
        reference: normalizedRef,
      });
      notifyStateChanged();
      return created;
    }),
  );

  ipcMain.handle(
    'verse:update',
    handle((raw) => {
      const parsed = VerseUpdateInputSchema.safeParse(raw);
      if (!parsed.success) {
        throw new IpcError(
          'VALIDATION_ERROR',
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }
      const existing = getVerseById(db, parsed.data.id);
      if (!existing) {
        throw new IpcError('NOT_FOUND', `Verse "${parsed.data.id}" not found.`);
      }
      if (existing.builtin) {
        throw new IpcError('READ_ONLY', 'Built-in items are read-only and cannot be edited.');
      }

      const nextArabic = parsed.data.arabic;
      const nextEnglish = parsed.data.english;
      const nextRef =
        parsed.data.reference !== undefined ? parsed.data.reference : existing.reference;

      validateUserVerseFit({ arabic: nextArabic, english: nextEnglish, reference: nextRef });

      const updated = updateUserVerse(db, existing.id, {
        arabic: nextArabic,
        english: nextEnglish,
        reference: nextRef && nextRef.length > 0 ? nextRef : null,
      });
      notifyStateChanged();
      return updated;
    }),
  );

  ipcMain.handle(
    'verse:delete',
    handle((raw) => {
      const parsed = VerseDeleteInputSchema.safeParse(raw);
      if (!parsed.success) {
        throw new IpcError('VALIDATION_ERROR', 'Invalid verse id.');
      }
      const existing = getVerseById(db, parsed.data.id);
      if (!existing) {
        throw new IpcError('NOT_FOUND', `Verse "${parsed.data.id}" not found.`);
      }
      if (existing.builtin) {
        throw new IpcError('READ_ONLY', 'Built-in items cannot be deleted.');
      }
      deleteUserVerse(db, existing.id);
      removeVerseFromOverrides(db, existing.id);
      notifyStateChanged();
      return { id: existing.id };
    }),
  );

  ipcMain.handle(
    'verse:setEnabled',
    handle((raw) => {
      const parsed = VerseSetEnabledInputSchema.safeParse(raw);
      if (!parsed.success) {
        throw new IpcError('VALIDATION_ERROR', 'Invalid input.');
      }
      const existing = getVerseById(db, parsed.data.id);
      if (!existing) {
        throw new IpcError('NOT_FOUND', `Verse "${parsed.data.id}" not found.`);
      }
      const updated = setVerseEnabled(db, existing.id, parsed.data.enabled);
      notifyStateChanged();
      return updated;
    }),
  );

  ipcMain.handle(
    'background:import',
    handle(async () => {
      const parent = getMainWindow();
      const dialogOpts: Electron.OpenDialogOptions = {
        title: 'Import Background Image',
        properties: ['openFile'],
        filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp'] }],
      };
      const result = parent
        ? await dialog.showOpenDialog(parent, dialogOpts)
        : await dialog.showOpenDialog(dialogOpts);

      if (result.canceled || result.filePaths.length === 0) {
        return { canceled: true };
      }

      const sourcePath = result.filePaths[0]!;
      const withThumb = await importBackgroundPath(sourcePath);
      notifyStateChanged();
      return {
        canceled: false,
        background: withThumb,
        upscaleWarning: withThumb.upscaleWarning,
      };
    }),
  );

  ipcMain.handle(
    'background:importFolder',
    handle(async () => {
      const parent = getMainWindow();
      const options: Electron.OpenDialogOptions = {
        title: 'Import Background Images',
        properties: ['openDirectory'],
      };
      const result = parent
        ? await dialog.showOpenDialog(parent, options)
        : await dialog.showOpenDialog(options);
      if (result.canceled || result.filePaths.length === 0) {
        return { canceled: true, importedCount: 0, skippedCount: 0 };
      }

      const supported = new Set(['.jpg', '.jpeg', '.png', '.webp']);
      const files = readdirSync(result.filePaths[0]!, { withFileTypes: true })
        .filter((entry) => entry.isFile() && supported.has(extname(entry.name).toLowerCase()))
        .map((entry) => join(result.filePaths[0]!, entry.name));
      let importedCount = 0;
      let skippedCount = 0;
      for (const file of files) {
        try {
          await importBackgroundPath(file);
          importedCount += 1;
        } catch {
          skippedCount += 1;
        }
      }
      if (importedCount > 0) notifyStateChanged();
      return { canceled: false, importedCount, skippedCount };
    }),
  );

  ipcMain.handle(
    'background:setGroupEnabled',
    handle((raw) => {
      const parsed = BackgroundGroupEnabledSchema.safeParse(raw);
      if (!parsed.success) {
        throw new IpcError('VALIDATION_ERROR', 'Invalid background group selection.');
      }
      const updatedCount = setBackgroundGroupEnabled(db, parsed.data.builtin, parsed.data.enabled);
      notifyStateChanged();
      return { updatedCount };
    }),
  );

  ipcMain.handle(
    'background:update',
    handle(async (raw) => {
      const parsed = BackgroundUpdateInputSchema.safeParse(raw);
      if (!parsed.success) {
        throw new IpcError('VALIDATION_ERROR', 'Invalid background update parameters.');
      }
      const existing = getBackgroundById(db, parsed.data.id);
      if (!existing) {
        throw new IpcError('NOT_FOUND', `Background "${parsed.data.id}" not found.`);
      }
      const updated = updateBackground(db, existing.id, {
        focalX: parsed.data.focalX,
        focalY: parsed.data.focalY,
        zoom: parsed.data.zoom,
        enabled: parsed.data.enabled,
      });
      const monitors = await safeListMonitors();
      const withThumb = await toBackgroundWithThumbnail(updated, monitors, thumbnails);
      notifyStateChanged();
      return withThumb;
    }),
  );

  ipcMain.handle(
    'background:delete',
    handle(async (raw) => {
      const parsed = BackgroundDeleteInputSchema.safeParse(raw);
      if (!parsed.success) {
        throw new IpcError('VALIDATION_ERROR', 'Invalid background id.');
      }
      const existing = getBackgroundById(db, parsed.data.id);
      if (!existing) {
        throw new IpcError('NOT_FOUND', `Background "${parsed.data.id}" not found.`);
      }
      if (existing.builtin) {
        throw new IpcError('READ_ONLY', 'Built-in backgrounds cannot be deleted.');
      }

      try {
        const bgPath = resolveBackgroundPath(existing, resourcesDir, userBackgroundsDir);
        if (existsSync(bgPath)) unlinkSync(bgPath);
      } catch {
        // Ignore missing file on disk
      }

      await thumbnails.remove(existing.id);

      deleteUserBackground(db, existing.id);
      removeBackgroundFromOverrides(db, existing.id);
      notifyStateChanged();
      return { id: existing.id };
    }),
  );

  ipcMain.handle(
    'settings:get',
    handle(() => getAppSettings(db)),
  );

  ipcMain.handle(
    'settings:set',
    handle(async (raw) => {
      const parsed = SettingsPatchSchema.safeParse(raw);
      if (!parsed.success) {
        throw new IpcError(
          'VALIDATION_ERROR',
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }
      const prev = getAppSettings(db);
      const patch = parsed.data;
      const next = {
        ...prev,
        ...patch,
        style: {
          ...prev.style,
          ...(patch.style ?? {}),
        },
      };
      saveAppSettings(db, next);

      if (
        patch.startWithWindows !== undefined &&
        process.env['VERSEWALL_DISABLE_LOGIN_ITEM'] !== '1' &&
        !process.windowsStore
      ) {
        try {
          app.setLoginItemSettings({ openAtLogin: next.startWithWindows });
        } catch {
          // Ignore in non-packaged/restricted environments
        }
      }

      // Each effect runs independently so combined patches all take effect.
      let handled = false;
      // One re-render covers a change of the image setting, the text setting or both.
      const assignmentChanged =
        (patch.backgroundAssignment !== undefined &&
          patch.backgroundAssignment !== prev.backgroundAssignment) ||
        (patch.verseAssignment !== undefined && patch.verseAssignment !== prev.verseAssignment);
      const lockScreenEnabled =
        patch.applyToLockScreen !== undefined &&
        patch.applyToLockScreen !== prev.applyToLockScreen &&
        next.applyToLockScreen;
      if (assignmentChanged || lockScreenEnabled) {
        handled = true;
        const outcome = await scheduler.rerenderCurrent();
        if (!outcome.ok) {
          console.error('Could not refresh wallpapers after a settings change', outcome.message);
        }
      }
      if (patch.intervalMinutes !== undefined && patch.intervalMinutes !== prev.intervalMinutes) {
        handled = true;
        await scheduler.updateInterval(next.intervalMinutes);
      }
      if (patch.paused !== undefined && patch.paused !== prev.paused) {
        handled = true;
        await scheduler.setPaused(next.paused);
      }
      if (!handled) {
        notifyStateChanged();
      }

      return getAppSettings(db);
    }),
  );

  ipcMain.handle(
    'monitors:list',
    handle(async () => helper.listMonitors()),
  );

  ipcMain.handle(
    'override:get',
    handle((raw) => {
      const parsed = OverrideGetInputSchema.safeParse(raw);
      if (!parsed.success) {
        throw new IpcError('VALIDATION_ERROR', 'Invalid monitorId.');
      }
      return getMonitorOverride(db, parsed.data.monitorId);
    }),
  );

  ipcMain.handle(
    'override:list',
    handle<MonitorOverrideRow[]>(() => listMonitorOverrides(db)),
  );

  ipcMain.handle(
    'override:reset',
    handle((raw) => {
      const parsed = OverrideResetInputSchema.safeParse(raw);
      if (!parsed.success) {
        throw new IpcError('VALIDATION_ERROR', 'Invalid monitorId.');
      }
      deleteMonitorOverride(db, parsed.data.monitorId);
      notifyStateChanged();
      return { monitorId: parsed.data.monitorId };
    }),
  );

  ipcMain.handle(
    'override:set',
    handle((raw) => {
      const parsed = OverrideSetInputSchema.safeParse(raw);
      if (!parsed.success) {
        throw new IpcError(
          'VALIDATION_ERROR',
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }
      const input = parsed.data;
      const exists = (id: string): boolean => getBackgroundById(db, id) !== null;
      const pool = [...new Set(input.pool)].filter(exists);
      const pinnedExists = input.pinnedBackgroundId !== null && exists(input.pinnedBackgroundId);
      if (input.backgroundMode === 'pinned' && !pinnedExists) {
        throw new IpcError(
          'VALIDATION_ERROR',
          'Choose an existing background to pin to this screen.',
        );
      }
      if (input.backgroundMode === 'pool' && pool.length === 0) {
        throw new IpcError(
          'VALIDATION_ERROR',
          "Choose at least one existing background for this screen's pool.",
        );
      }
      const verseExists = (id: string): boolean => getVerseById(db, id) !== null;
      const versePool = [...new Set(input.versePool)].filter(verseExists);
      const pinnedVerseExists = input.pinnedVerseId !== null && verseExists(input.pinnedVerseId);
      if (input.verseMode === 'pinned' && !pinnedVerseExists) {
        throw new IpcError('VALIDATION_ERROR', 'Choose an existing verse to pin to this screen.');
      }
      if (input.verseMode === 'pool' && versePool.length === 0) {
        throw new IpcError(
          'VALIDATION_ERROR',
          "Choose at least one existing verse for this screen's rotation.",
        );
      }
      const stored: MonitorOverrideRow = {
        ...input,
        pinnedBackgroundId: pinnedExists ? input.pinnedBackgroundId : null,
        pool,
        pinnedVerseId: pinnedVerseExists ? input.pinnedVerseId : null,
        versePool,
      };
      upsertMonitorOverride(db, stored);
      notifyStateChanged();
      return stored;
    }),
  );

  ipcMain.handle(
    'preview:render',
    handle<PreviewRenderPayload>(async (raw) => {
      const parsed = PreviewRenderInputSchema.safeParse(raw ?? {});
      if (!parsed.success) {
        throw new IpcError('VALIDATION_ERROR', 'Invalid preview arguments.');
      }

      const monitors = await safeListMonitors();
      const monitor = (parsed.data.monitorId
        ? monitors.find((m) => m.id === parsed.data.monitorId)
        : monitors[0]) ?? {
        id: 'default',
        x: 0,
        y: 0,
        width: 1920,
        height: 1080,
      };

      const settings = getAppSettings(db);
      const last = getLastAppliedSelection(db);
      const verses = listVerses(db);
      const backgrounds = listBackgrounds(db);
      const override = getMonitorOverride(db, monitor.id);

      // The text must match what this screen really shows: an explicit choice first, then a
      // pinned verse, then the verse last applied to this screen, then the shared one.
      const pinnedVerseId = override?.verseMode === 'pinned' ? override.pinnedVerseId : null;
      const lastVerseId = last ? (last.monitorVerseIds[monitor.id] ?? last.verseId) : null;
      const verse =
        (parsed.data.verseId ? verses.find((v) => v.id === parsed.data.verseId) : undefined) ??
        (pinnedVerseId ? verses.find((v) => v.id === pinnedVerseId) : undefined) ??
        (lastVerseId ? verses.find((v) => v.id === lastVerseId) : undefined) ??
        verses.find((v) => v.enabled) ??
        verses[0];

      if (!verse) {
        throw new IpcError('NOT_FOUND', 'No verses available for preview.');
      }

      const isReadable = (b: BackgroundRow): boolean =>
        isBackgroundReadable(b, resourcesDir, userBackgroundsDir);
      let bg: BackgroundRow | undefined;
      if (parsed.data.backgroundId) {
        bg = backgrounds.find((b) => b.id === parsed.data.backgroundId);
        if (!bg) {
          throw new IpcError('NOT_FOUND', `Background "${parsed.data.backgroundId}" not found.`);
        }
        if (!isReadable(bg)) {
          throw new IpcError(
            'BACKGROUND_MISSING',
            'The image file for this background is missing or unreadable.',
          );
        }
      } else {
        const lastBgId = last?.monitorBackgroundIds[monitor.id] ?? last?.globalBackgroundId;
        const pinnedId = override?.backgroundMode === 'pinned' ? override.pinnedBackgroundId : null;
        const ordered = [
          pinnedId ? backgrounds.find((b) => b.id === pinnedId) : undefined,
          lastBgId ? backgrounds.find((b) => b.id === lastBgId) : undefined,
          ...backgrounds.filter((b) => b.enabled),
          ...backgrounds,
        ];
        bg = ordered.find((b): b is BackgroundRow => b !== undefined && isReadable(b));
      }

      if (!bg) {
        throw new IpcError('NOT_FOUND', 'No readable backgrounds available for preview.');
      }

      const bgPath = resolveBackgroundPath(bg, resourcesDir, userBackgroundsDir);
      const backgroundBytes = readFileSync(bgPath);
      const sourceMap = new Map(getDatasetSources(db).map((s) => [s.key, s.text]));

      return {
        monitorId: monitor.id,
        width: monitor.width,
        height: monitor.height,
        backgroundBytes,
        backgroundMimeType: getMimeType(bgPath),
        focalX: bg.focalX,
        focalY: bg.focalY,
        zoom: bg.zoom,
        verse: {
          id: verse.id,
          arabic: verse.arabic,
          english: verse.english,
          reference: verse.reference,
          translatorCredit: verse.sourceId ? (sourceMap.get(verse.sourceId) ?? null) : null,
        },
        style: override?.textStyle ?? settings.style,
      };
    }),
  );

  function unwrapAction(outcome: ActionOutcome): { ok: true } {
    if (!outcome.ok) throw new IpcError(outcome.code, outcome.message);
    return { ok: true as const };
  }

  ipcMain.handle(
    'wallpaper:next',
    handle(async () => unwrapAction(await scheduler.nextNow())),
  );

  ipcMain.handle(
    'wallpaper:applyNow',
    handle(async () => unwrapAction(await scheduler.rerenderCurrent())),
  );

  ipcMain.handle(
    'monitor:nextBackground',
    handle(async (raw) => {
      const parsed = MonitorNextBackgroundInputSchema.safeParse(raw);
      if (!parsed.success) {
        throw new IpcError('VALIDATION_ERROR', 'Invalid monitorId.');
      }
      return unwrapAction(await scheduler.nextBackgroundForMonitor(parsed.data.monitorId));
    }),
  );

  ipcMain.handle(
    'monitor:nextVerse',
    handle(async (raw) => {
      const parsed = MonitorNextVerseInputSchema.safeParse(raw);
      if (!parsed.success) {
        throw new IpcError('VALIDATION_ERROR', 'Invalid monitorId.');
      }
      return unwrapAction(await scheduler.nextVerseForMonitor(parsed.data.monitorId));
    }),
  );

  ipcMain.handle(
    'wallpaper:restoreOriginal',
    handle(async () => scheduler.restoreOriginalWallpaper()),
  );

  ipcMain.handle(
    'window:control',
    handle((raw) => {
      const parsed = WindowControlActionSchema.safeParse(raw);
      if (!parsed.success) {
        throw new IpcError('VALIDATION_ERROR', 'Invalid window control action.');
      }
      const window = getMainWindow();
      if (!window || window.isDestroyed()) {
        throw new IpcError('WINDOW_UNAVAILABLE', 'The VerseWall window is not available.');
      }
      if (parsed.data === 'minimize') window.minimize();
      else if (parsed.data === 'toggleMaximize') {
        if (window.isMaximized()) window.unmaximize();
        else window.maximize();
      } else {
        window.hide();
      }
      return { ok: true as const };
    }),
  );
}

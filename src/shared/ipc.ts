import { z } from 'zod';
import type { BuiltContentBundle, SourceEntry } from './contentSchema';
import type {
  AppSettings,
  BackgroundRow,
  MonitorInfo,
  MonitorOverrideRow,
  TextStyle,
  VerseRow,
} from './types';

export const HexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Expected #RRGGBB hex color');

export const ItemKindSchema = z.enum(['quran', 'hadith', 'dua', 'user']);

export const TextStyleSchema = z.object({
  arabicColor: HexColorSchema,
  englishColor: HexColorSchema,
  referenceColor: HexColorSchema,
  backdropStrength: z.number().min(0).max(0.8),
  fontScale: z.number().min(0.8).max(1.3),
  showTranslatorCredit: z.boolean(),
});

export const VerseAddInputSchema = z.object({
  arabic: z
    .string()
    .min(1, 'Primary text is required')
    .max(1200)
    .refine((value) => value.trim().length > 0, 'Primary text is required'),
  english: z.string().max(1500).default(''),
  reference: z.string().max(200).nullable(),
});

export const VerseUpdateInputSchema = z.object({
  id: z.string().min(1),
  arabic: z
    .string()
    .min(1, 'Primary text is required')
    .max(1200)
    .refine((value) => value.trim().length > 0, 'Primary text is required'),
  english: z.string().max(1500),
  reference: z.string().max(200).nullable().optional(),
});

export const VerseDeleteInputSchema = z.object({
  id: z.string().min(1),
});

export const VerseSetEnabledInputSchema = z.object({
  id: z.string().min(1),
  enabled: z.boolean(),
});

export const BackgroundUpdateInputSchema = z.object({
  id: z.string().min(1),
  focalX: z.number().min(0).max(1).optional(),
  focalY: z.number().min(0).max(1).optional(),
  zoom: z.number().min(1).max(3).optional(),
  enabled: z.boolean().optional(),
});

export const BackgroundGroupEnabledSchema = z.object({
  builtin: z.boolean(),
  enabled: z.boolean(),
});

export const WindowControlActionSchema = z.enum(['minimize', 'toggleMaximize', 'close']);

export const BackgroundDeleteInputSchema = z.object({
  id: z.string().min(1),
});

export const SettingsPatchSchema = z.object({
  intervalMinutes: z.number().int().min(5).max(1440).optional(),
  enabledKinds: z.array(ItemKindSchema).min(1).optional(),
  style: TextStyleSchema.partial().optional(),
  paused: z.boolean().optional(),
  applyToLockScreen: z.boolean().optional(),
  backgroundAssignment: z.enum(['same', 'different']).optional(),
  verseAssignment: z.enum(['same', 'different']).optional(),
  startWithWindows: z.boolean().optional(),
});

export const OverrideGetInputSchema = z.object({
  monitorId: z.string().min(1),
});

export const OverrideSetInputSchema = z.object({
  monitorId: z.string().min(1),
  backgroundMode: z.enum(['inherit', 'pinned', 'pool']),
  pinnedBackgroundId: z.string().min(1).nullable(),
  pool: z.array(z.string().min(1)),
  // Defaults keep callers that predate per-screen text working.
  verseMode: z.enum(['inherit', 'pinned', 'pool']).default('inherit'),
  pinnedVerseId: z.string().min(1).nullable().default(null),
  versePool: z.array(z.string().min(1)).default([]),
  textStyle: TextStyleSchema.nullable(),
});

export const OverrideResetInputSchema = z.object({
  monitorId: z.string().min(1),
});

export const MonitorNextBackgroundInputSchema = z.object({
  monitorId: z.string().min(1),
});

export const MonitorNextVerseInputSchema = z.object({
  monitorId: z.string().min(1),
});

export const PreviewRenderInputSchema = z.object({
  monitorId: z.string().min(1).optional(),
  verseId: z.string().min(1).optional(),
  backgroundId: z.string().min(1).optional(),
});

export type IpcResult<T> = { ok: true; data: T } | { ok: false; code: string; message: string };

export interface BackgroundWithThumbnail extends BackgroundRow {
  /** Empty string when no thumbnail could be produced (see `missing`). */
  thumbnailDataUrl: string;
  /** True only when the background's source image file could not be read. */
  missing: boolean;
  upscaleWarning: boolean;
}

export interface FontAboutEntry {
  family: string;
  displayName: string;
  licenseText: string;
}

export interface DependencyLicenseEntry {
  name: string;
  version: string;
  license: string;
}

export interface ContentListPayload {
  appVersion: string;
  verses: VerseRow[];
  backgrounds: BackgroundWithThumbnail[];
  sources: SourceEntry[];
  datasetMeta: { set: BuiltContentBundle['set']; builtAt: string };
  fonts: FontAboutEntry[];
  fontBuffers: Record<string, Uint8Array>;
  dependencyLicenses: DependencyLicenseEntry[];
  lastApplied: {
    verseId: string;
    globalBackgroundId: string;
    monitorBackgroundIds: Record<string, string>;
    monitorVerseIds: Record<string, string>;
    appliedAt: number;
  } | null;
}

export interface BackgroundImportResult {
  canceled: boolean;
  background?: BackgroundWithThumbnail;
  upscaleWarning?: boolean;
}

export interface BackgroundFolderImportResult {
  canceled: boolean;
  importedCount: number;
  skippedCount: number;
}

export interface PreviewRenderPayload {
  monitorId: string;
  width: number;
  height: number;
  backgroundBytes: Uint8Array;
  backgroundMimeType: string;
  focalX: number;
  focalY: number;
  zoom: number;
  verse: {
    id: string;
    arabic: string | null;
    english: string;
    reference: string | null;
    translatorCredit: string | null;
  };
  style: TextStyle;
}

export type VerseWallIpcApi = {
  contentList: () => Promise<IpcResult<ContentListPayload>>;
  verseAdd: (input: z.infer<typeof VerseAddInputSchema>) => Promise<IpcResult<VerseRow>>;
  verseUpdate: (input: z.infer<typeof VerseUpdateInputSchema>) => Promise<IpcResult<VerseRow>>;
  verseDelete: (
    input: z.infer<typeof VerseDeleteInputSchema>,
  ) => Promise<IpcResult<{ id: string }>>;
  verseSetEnabled: (
    input: z.infer<typeof VerseSetEnabledInputSchema>,
  ) => Promise<IpcResult<VerseRow>>;
  backgroundImport: () => Promise<IpcResult<BackgroundImportResult>>;
  backgroundImportFolder: () => Promise<IpcResult<BackgroundFolderImportResult>>;
  backgroundUpdate: (
    input: z.infer<typeof BackgroundUpdateInputSchema>,
  ) => Promise<IpcResult<BackgroundWithThumbnail>>;
  backgroundDelete: (
    input: z.infer<typeof BackgroundDeleteInputSchema>,
  ) => Promise<IpcResult<{ id: string }>>;
  backgroundSetGroupEnabled: (
    input: z.infer<typeof BackgroundGroupEnabledSchema>,
  ) => Promise<IpcResult<{ updatedCount: number }>>;
  settingsGet: () => Promise<IpcResult<AppSettings>>;
  settingsSet: (input: z.infer<typeof SettingsPatchSchema>) => Promise<IpcResult<AppSettings>>;
  monitorsList: () => Promise<IpcResult<MonitorInfo[]>>;
  overrideGet: (
    input: z.infer<typeof OverrideGetInputSchema>,
  ) => Promise<IpcResult<MonitorOverrideRow | null>>;
  overrideSet: (
    input: z.infer<typeof OverrideSetInputSchema>,
  ) => Promise<IpcResult<MonitorOverrideRow>>;
  overrideList: () => Promise<IpcResult<MonitorOverrideRow[]>>;
  overrideReset: (
    input: z.infer<typeof OverrideResetInputSchema>,
  ) => Promise<IpcResult<{ monitorId: string }>>;
  monitorNextBackground: (
    input: z.infer<typeof MonitorNextBackgroundInputSchema>,
  ) => Promise<IpcResult<{ ok: true }>>;
  monitorNextVerse: (
    input: z.infer<typeof MonitorNextVerseInputSchema>,
  ) => Promise<IpcResult<{ ok: true }>>;
  previewRender: (
    input?: z.infer<typeof PreviewRenderInputSchema>,
  ) => Promise<IpcResult<PreviewRenderPayload>>;
  wallpaperNext: () => Promise<IpcResult<{ ok: true }>>;
  wallpaperApplyNow: () => Promise<IpcResult<{ ok: true }>>;
  wallpaperRestoreOriginal: () => Promise<IpcResult<{ restoredCount: number }>>;
  windowControl: (
    action: 'minimize' | 'toggleMaximize' | 'close',
  ) => Promise<IpcResult<{ ok: true }>>;
  onStateChanged: (cb: () => void) => () => void;
};

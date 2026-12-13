import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import Database from 'better-sqlite3';
import type { BuiltContentBundle, SourceEntry } from '../shared/contentSchema';
import { EMPTY_SELECTION_STATE, type SelectionState } from '../shared/selection';
import {
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type BackgroundMode,
  type BackgroundRow,
  type ItemKind,
  type MonitorOverrideRow,
  type TextStyle,
  type VerseRow,
} from '../shared/types';

export interface LastAppliedSelection {
  verseId: string;
  globalBackgroundId: string;
  monitorBackgroundIds: Record<string, string>;
  appliedAt: number;
}

export interface VerseDbRaw {
  id: string;
  kind: ItemKind;
  arabic: string | null;
  english: string;
  reference: string | null;
  source_id: string | null;
  builtin: number;
  demo: number;
  enabled: number;
  created_at: number;
}

export interface BackgroundDbRaw {
  id: string;
  file: string;
  width: number;
  height: number;
  focal_x: number;
  focal_y: number;
  zoom: number;
  suggested_text_color: string | null;
  credit: string | null;
  builtin: number;
  demo: number;
  enabled: number;
  created_at: number;
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS verses (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('quran','hadith','dua','user')),
  arabic TEXT,
  english TEXT NOT NULL,
  reference TEXT,
  source_id TEXT,
  builtin INTEGER NOT NULL DEFAULT 1,
  demo INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS backgrounds (
  id TEXT PRIMARY KEY,
  file TEXT NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  focal_x REAL NOT NULL DEFAULT 0.5,
  focal_y REAL NOT NULL DEFAULT 0.5,
  zoom REAL NOT NULL DEFAULT 1,
  suggested_text_color TEXT,
  credit TEXT,
  builtin INTEGER NOT NULL DEFAULT 1,
  demo INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS monitor_overrides (
  monitor_id TEXT PRIMARY KEY,
  background_mode TEXT NOT NULL DEFAULT 'inherit',
  pinned_background_id TEXT,
  pool_json TEXT,
  text_style_json TEXT
);
`;

function sha256Utf8(text: string): string {
  return createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
}

export function openDatabase(dbPath: string): Database.Database {
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA_SQL);
  const backgroundColumns = db.prepare('PRAGMA table_info(backgrounds)').all() as {
    name: string;
  }[];
  if (!backgroundColumns.some((column) => column.name === 'zoom')) {
    db.exec('ALTER TABLE backgrounds ADD COLUMN zoom REAL NOT NULL DEFAULT 1');
  }
  const userVerseMigration = db
    .prepare("SELECT value FROM settings WHERE key = 'user_verse_primary_migrated'")
    .get() as { value: string } | undefined;
  if (!userVerseMigration) {
    db.prepare(
      `UPDATE verses
       SET arabic = english, english = COALESCE(arabic, '')
       WHERE builtin = 0 AND english <> ''`,
    ).run();
    db.prepare(
      "INSERT INTO settings (key, value) VALUES ('user_verse_primary_migrated', '1')",
    ).run();
  }
  return db;
}

export function loadContentBundleFromFile(contentJsonPath: string): BuiltContentBundle {
  const raw = readFileSync(contentJsonPath, 'utf8');
  const bundle = JSON.parse(raw) as BuiltContentBundle;
  if (bundle.version !== 1 || !Array.isArray(bundle.items) || !Array.isArray(bundle.backgrounds)) {
    throw new Error(`Invalid content bundle format at ${contentJsonPath}`);
  }
  return bundle;
}

/**
 * Seeds built-in verses, backgrounds, and dataset metadata from content.json.
 * Preserves user rows (builtin = 0) and existing enabled flags on built-in rows.
 * Never trims, normalizes Unicode, or strips marks.
 */
export function seedFromContentBundle(db: Database.Database, bundle: BuiltContentBundle): void {
  for (const item of bundle.items) {
    if (
      sha256Utf8(item.arabic) !== item.hashes.arabic ||
      sha256Utf8(item.english) !== item.hashes.english ||
      sha256Utf8(item.reference) !== item.hashes.reference ||
      sha256Utf8(item.source) !== item.hashes.source
    ) {
      throw new Error(`Integrity hash mismatch for built-in item "${item.id}"`);
    }
  }

  const now = Date.now();

  const upsertVerse = db.prepare(`
    INSERT INTO verses (id, kind, arabic, english, reference, source_id, builtin, demo, enabled, created_at)
    VALUES (@id, @kind, @arabic, @english, @reference, @source_id, 1, @demo, 1, @created_at)
    ON CONFLICT(id) DO UPDATE SET
      kind = excluded.kind,
      arabic = excluded.arabic,
      english = excluded.english,
      reference = excluded.reference,
      source_id = excluded.source_id,
      builtin = 1,
      demo = excluded.demo
  `);

  const upsertBackground = db.prepare(`
    INSERT INTO backgrounds (id, file, width, height, focal_x, focal_y, suggested_text_color, credit, builtin, demo, enabled, created_at)
    VALUES (@id, @file, @width, @height, @focal_x, @focal_y, @suggested_text_color, @credit, 1, @demo, 1, @created_at)
    ON CONFLICT(id) DO UPDATE SET
      file = excluded.file,
      width = excluded.width,
      height = excluded.height,
      focal_x = excluded.focal_x,
      focal_y = excluded.focal_y,
      suggested_text_color = excluded.suggested_text_color,
      credit = excluded.credit,
      builtin = 1,
      demo = excluded.demo
  `);

  const upsertSetting = db.prepare(`
    INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `);

  const tx = db.transaction(() => {
    for (const item of bundle.items) {
      upsertVerse.run({
        id: item.id,
        kind: item.kind,
        arabic: item.arabic,
        english: item.english,
        reference: item.reference,
        source_id: item.source,
        demo: item.demo ? 1 : 0,
        created_at: now,
      });
    }

    const itemIds = bundle.items.map((i) => i.id);
    if (itemIds.length === 0) {
      db.prepare('DELETE FROM verses WHERE builtin = 1').run();
    } else {
      const placeholders = itemIds.map(() => '?').join(',');
      db.prepare(`DELETE FROM verses WHERE builtin = 1 AND id NOT IN (${placeholders})`).run(
        ...itemIds,
      );
    }

    for (const bg of bundle.backgrounds) {
      upsertBackground.run({
        id: bg.id,
        file: bg.file,
        width: bg.width,
        height: bg.height,
        focal_x: bg.focalX,
        focal_y: bg.focalY,
        suggested_text_color: bg.suggestedTextColor,
        credit: bg.credit,
        demo: bg.demo ? 1 : 0,
        created_at: now,
      });
    }

    const bgIds = bundle.backgrounds.map((b) => b.id);
    if (bgIds.length === 0) {
      db.prepare('DELETE FROM backgrounds WHERE builtin = 1').run();
    } else {
      const placeholders = bgIds.map(() => '?').join(',');
      db.prepare(`DELETE FROM backgrounds WHERE builtin = 1 AND id NOT IN (${placeholders})`).run(
        ...bgIds,
      );
    }

    upsertSetting.run('dataset_sources', JSON.stringify(bundle.sources));
    upsertSetting.run('dataset_meta', JSON.stringify({ set: bundle.set, builtAt: bundle.builtAt }));

    // Ensure default app settings exist without overwriting user-configured values.
    const insertDefault = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
    insertDefault.run('app_settings', JSON.stringify(DEFAULT_APP_SETTINGS));
  });

  tx();
}

export function getVerseById(db: Database.Database, id: string): VerseRow | null {
  const r = db.prepare('SELECT * FROM verses WHERE id = ?').get(id) as VerseDbRaw | undefined;
  if (!r) return null;
  return {
    id: r.id,
    kind: r.kind,
    arabic: r.arabic,
    english: r.english,
    reference: r.reference,
    sourceId: r.source_id,
    builtin: r.builtin === 1,
    demo: r.demo === 1,
    enabled: r.enabled === 1,
    createdAt: r.created_at,
  };
}

export function insertUserVerse(
  db: Database.Database,
  verse: { id: string; arabic: string | null; english: string; reference: string | null },
): VerseRow {
  const now = Date.now();
  db.prepare(
    `INSERT INTO verses (id, kind, arabic, english, reference, source_id, builtin, demo, enabled, created_at)
     VALUES (?, 'user', ?, ?, ?, NULL, 0, 0, 1, ?)`,
  ).run(verse.id, verse.arabic, verse.english, verse.reference, now);
  return getVerseById(db, verse.id)!;
}

export function updateUserVerse(
  db: Database.Database,
  id: string,
  patch: { arabic?: string | null; english?: string; reference?: string | null },
): VerseRow {
  const existing = getVerseById(db, id);
  if (!existing) throw new Error(`Verse not found: ${id}`);
  const arabic = patch.arabic !== undefined ? patch.arabic : existing.arabic;
  const english = patch.english !== undefined ? patch.english : existing.english;
  const reference = patch.reference !== undefined ? patch.reference : existing.reference;
  db.prepare('UPDATE verses SET arabic = ?, english = ?, reference = ? WHERE id = ?').run(
    arabic,
    english,
    reference,
    id,
  );
  return getVerseById(db, id)!;
}

export function setVerseEnabled(db: Database.Database, id: string, enabled: boolean): VerseRow {
  db.prepare('UPDATE verses SET enabled = ? WHERE id = ?').run(enabled ? 1 : 0, id);
  return getVerseById(db, id)!;
}

export function deleteUserVerse(db: Database.Database, id: string): void {
  db.prepare('DELETE FROM verses WHERE id = ? AND builtin = 0').run(id);
}

export function getBackgroundById(db: Database.Database, id: string): BackgroundRow | null {
  const r = db.prepare('SELECT * FROM backgrounds WHERE id = ?').get(id) as
    BackgroundDbRaw | undefined;
  if (!r) return null;
  return {
    id: r.id,
    file: r.file,
    width: r.width,
    height: r.height,
    focalX: r.focal_x,
    focalY: r.focal_y,
    zoom: r.zoom,
    suggestedTextColor: r.suggested_text_color,
    credit: r.credit,
    builtin: r.builtin === 1,
    demo: r.demo === 1,
    enabled: r.enabled === 1,
    createdAt: r.created_at,
  };
}

export function insertUserBackground(
  db: Database.Database,
  bg: {
    id: string;
    file: string;
    width: number;
    height: number;
    suggestedTextColor: string;
    credit: string;
  },
): BackgroundRow {
  const now = Date.now();
  db.prepare(
    `INSERT INTO backgrounds (id, file, width, height, focal_x, focal_y, suggested_text_color, credit, builtin, demo, enabled, created_at)
     VALUES (?, ?, ?, ?, 0.5, 0.5, ?, ?, 0, 0, 1, ?)`,
  ).run(bg.id, bg.file, bg.width, bg.height, bg.suggestedTextColor, bg.credit, now);
  return getBackgroundById(db, bg.id)!;
}

export function updateBackground(
  db: Database.Database,
  id: string,
  patch: { focalX?: number; focalY?: number; zoom?: number; enabled?: boolean },
): BackgroundRow {
  const existing = getBackgroundById(db, id);
  if (!existing) throw new Error(`Background not found: ${id}`);
  const focalX = patch.focalX !== undefined ? patch.focalX : existing.focalX;
  const focalY = patch.focalY !== undefined ? patch.focalY : existing.focalY;
  const zoom = patch.zoom !== undefined ? patch.zoom : existing.zoom;
  const enabled = patch.enabled !== undefined ? patch.enabled : existing.enabled;
  db.prepare(
    'UPDATE backgrounds SET focal_x = ?, focal_y = ?, zoom = ?, enabled = ? WHERE id = ?',
  ).run(focalX, focalY, zoom, enabled ? 1 : 0, id);
  return getBackgroundById(db, id)!;
}

export function deleteUserBackground(db: Database.Database, id: string): void {
  db.prepare('DELETE FROM backgrounds WHERE id = ? AND builtin = 0').run(id);
}

export function getDatasetMeta(db: Database.Database): {
  set: 'demo' | 'release';
  builtAt: string;
} {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('dataset_meta') as
    { value: string } | undefined;
  if (!row) return { set: 'demo', builtAt: '' };
  return JSON.parse(row.value) as { set: 'demo' | 'release'; builtAt: string };
}

export function listVerses(db: Database.Database): VerseRow[] {
  const rows = db
    .prepare('SELECT * FROM verses ORDER BY created_at ASC, id ASC')
    .all() as VerseDbRaw[];
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    arabic: r.arabic,
    english: r.english,
    reference: r.reference,
    sourceId: r.source_id,
    builtin: r.builtin === 1,
    demo: r.demo === 1,
    enabled: r.enabled === 1,
    createdAt: r.created_at,
  }));
}

export function listBackgrounds(db: Database.Database): BackgroundRow[] {
  const rows = db
    .prepare('SELECT * FROM backgrounds ORDER BY builtin ASC, created_at DESC, id DESC')
    .all() as BackgroundDbRaw[];
  return rows.map((r) => ({
    id: r.id,
    file: r.file,
    width: r.width,
    height: r.height,
    focalX: r.focal_x,
    focalY: r.focal_y,
    zoom: r.zoom,
    suggestedTextColor: r.suggested_text_color,
    credit: r.credit,
    builtin: r.builtin === 1,
    demo: r.demo === 1,
    enabled: r.enabled === 1,
    createdAt: r.created_at,
  }));
}

export function setBackgroundGroupEnabled(
  db: Database.Database,
  builtin: boolean,
  enabled: boolean,
): number {
  const result = db
    .prepare('UPDATE backgrounds SET enabled = ? WHERE builtin = ?')
    .run(enabled ? 1 : 0, builtin ? 1 : 0);
  return result.changes;
}

export function getDatasetSources(db: Database.Database): SourceEntry[] {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('dataset_sources') as
    { value: string } | undefined;
  if (!row) return [];
  return JSON.parse(row.value) as SourceEntry[];
}

export function getAppSettings(db: Database.Database): AppSettings {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('app_settings') as
    { value: string } | undefined;
  if (!row) return { ...DEFAULT_APP_SETTINGS, style: { ...DEFAULT_APP_SETTINGS.style } };
  const parsed = JSON.parse(row.value) as Partial<AppSettings>;
  return {
    ...DEFAULT_APP_SETTINGS,
    ...parsed,
    style: {
      ...DEFAULT_APP_SETTINGS.style,
      ...(parsed.style ?? {}),
    },
  };
}

export function saveAppSettings(db: Database.Database, settings: AppSettings): void {
  db.prepare(
    `INSERT INTO settings (key, value) VALUES ('app_settings', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(JSON.stringify(settings));
}

export function getMonitorOverride(
  db: Database.Database,
  monitorId: string,
): MonitorOverrideRow | null {
  const row = db.prepare('SELECT * FROM monitor_overrides WHERE monitor_id = ?').get(monitorId) as
    | {
        monitor_id: string;
        background_mode: BackgroundMode;
        pinned_background_id: string | null;
        pool_json: string | null;
        text_style_json: string | null;
      }
    | undefined;
  if (!row) return null;
  return {
    monitorId: row.monitor_id,
    backgroundMode: row.background_mode,
    pinnedBackgroundId: row.pinned_background_id,
    pool: row.pool_json ? (JSON.parse(row.pool_json) as string[]) : [],
    textStyle: row.text_style_json ? (JSON.parse(row.text_style_json) as TextStyle) : null,
  };
}

export function listMonitorOverrides(db: Database.Database): MonitorOverrideRow[] {
  const rows = db.prepare('SELECT * FROM monitor_overrides').all() as {
    monitor_id: string;
    background_mode: BackgroundMode;
    pinned_background_id: string | null;
    pool_json: string | null;
    text_style_json: string | null;
  }[];
  return rows.map((row) => ({
    monitorId: row.monitor_id,
    backgroundMode: row.background_mode,
    pinnedBackgroundId: row.pinned_background_id,
    pool: row.pool_json ? (JSON.parse(row.pool_json) as string[]) : [],
    textStyle: row.text_style_json ? (JSON.parse(row.text_style_json) as TextStyle) : null,
  }));
}

export function upsertMonitorOverride(db: Database.Database, override: MonitorOverrideRow): void {
  db.prepare(
    `INSERT INTO monitor_overrides (monitor_id, background_mode, pinned_background_id, pool_json, text_style_json)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(monitor_id) DO UPDATE SET
       background_mode = excluded.background_mode,
       pinned_background_id = excluded.pinned_background_id,
       pool_json = excluded.pool_json,
       text_style_json = excluded.text_style_json`,
  ).run(
    override.monitorId,
    override.backgroundMode,
    override.pinnedBackgroundId,
    JSON.stringify(override.pool),
    override.textStyle ? JSON.stringify(override.textStyle) : null,
  );
}

export function getSelectionState(db: Database.Database): SelectionState {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('selection_state') as
    { value: string } | undefined;
  if (!row) return { ...EMPTY_SELECTION_STATE, monitorBags: {} };
  return {
    ...EMPTY_SELECTION_STATE,
    ...(JSON.parse(row.value) as Partial<SelectionState>),
  };
}

export function saveSelectionState(db: Database.Database, state: SelectionState): void {
  db.prepare(
    `INSERT INTO settings (key, value) VALUES ('selection_state', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(JSON.stringify(state));
}

export function getLastAppliedSelection(db: Database.Database): LastAppliedSelection | null {
  const row = db
    .prepare('SELECT value FROM settings WHERE key = ?')
    .get('last_applied_selection') as { value: string } | undefined;
  if (!row) return null;
  return JSON.parse(row.value) as LastAppliedSelection;
}

export function saveLastAppliedSelection(
  db: Database.Database,
  selection: LastAppliedSelection,
): void {
  db.prepare(
    `INSERT INTO settings (key, value) VALUES ('last_applied_selection', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(JSON.stringify(selection));
}

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import {
  getAppSettings,
  getLastAppliedSelection,
  getMonitorOverride,
  getSelectionState,
  insertUserVerse,
  listMonitorOverrides,
  openDatabase,
  removeVerseFromOverrides,
  upsertMonitorOverride,
} from '../src/main/db';
import {
  MonitorNextVerseInputSchema,
  OverrideSetInputSchema,
  SettingsPatchSchema,
} from '../src/shared/ipc';
import {
  assignVerses,
  EMPTY_SELECTION_STATE,
  resolveVerseSource,
  type VerseSlot,
} from '../src/shared/selection';
import { DEFAULT_APP_SETTINGS, type MonitorOverrideRow, type VerseRow } from '../src/shared/types';
import {
  blankOverride,
  canAdvanceScreenVerse,
  currentVerseId,
  describeScreenVerse,
  filterVerses,
  shortVerseModeLabel,
} from '../src/renderer/src/screens';

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

function makeVerses(count: number): VerseRow[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `v-${i + 1}`,
    kind: i % 2 === 0 ? 'quran' : 'hadith',
    arabic: `arabic ${i + 1}`,
    english: `english ${i + 1}`,
    reference: `ref ${i + 1}`,
    sourceId: 's1',
    builtin: true,
    demo: true,
    enabled: true,
    createdAt: i,
  }));
}

describe('monitor_overrides migration', () => {
  it('adds the verse columns to an old database and keeps its rows as inherit', () => {
    const dir = mkdtempSync(join(tmpdir(), 'versewall-migrate-'));
    tempDirs.push(dir);
    const dbPath = join(dir, 'old.db');

    // The schema shipped in 0.2.0 (no verse columns), with real rows in it.
    const old = new Database(dbPath);
    old.exec(`
      CREATE TABLE monitor_overrides (
        monitor_id TEXT PRIMARY KEY,
        background_mode TEXT NOT NULL DEFAULT 'inherit',
        pinned_background_id TEXT,
        pool_json TEXT,
        text_style_json TEXT
      );
    `);
    old
      .prepare('INSERT INTO monitor_overrides VALUES (?, ?, ?, ?, ?)')
      .run('MON-A', 'pinned', 'bg-1', '[]', null);
    old
      .prepare('INSERT INTO monitor_overrides VALUES (?, ?, ?, ?, ?)')
      .run('MON-B', 'pool', null, '["bg-2","bg-3"]', JSON.stringify({ fontScale: 1.2 }));
    old.close();

    const db = openDatabase(dbPath);
    const a = getMonitorOverride(db, 'MON-A')!;
    expect(a).toMatchObject({
      backgroundMode: 'pinned',
      pinnedBackgroundId: 'bg-1',
      verseMode: 'inherit',
      pinnedVerseId: null,
      versePool: [],
    });
    const b = getMonitorOverride(db, 'MON-B')!;
    expect(b.pool).toEqual(['bg-2', 'bg-3']);
    expect(b.textStyle).toMatchObject({ fontScale: 1.2 });
    expect(b.verseMode).toBe('inherit');

    // The new columns work, and opening the database again is harmless.
    upsertMonitorOverride(db, {
      ...a,
      verseMode: 'pool',
      pinnedVerseId: 'v-1',
      versePool: ['v-2', 'v-3'],
    });
    db.close();
    const again = openDatabase(dbPath);
    expect(getMonitorOverride(again, 'MON-A')).toMatchObject({
      backgroundMode: 'pinned',
      verseMode: 'pool',
      pinnedVerseId: 'v-1',
      versePool: ['v-2', 'v-3'],
    });
    expect(listMonitorOverrides(again)).toHaveLength(2);
    again.close();
  });

  it('creates the verse columns in a brand new database', () => {
    const db = openDatabase(':memory:');
    upsertMonitorOverride(db, { ...blankOverride('M'), verseMode: 'pinned', pinnedVerseId: 'x' });
    expect(getMonitorOverride(db, 'M')).toMatchObject({ verseMode: 'pinned', pinnedVerseId: 'x' });
    db.close();
  });
});

describe('saved state from earlier versions', () => {
  it('settings without verseAssignment get the default', () => {
    const db = openDatabase(':memory:');
    const { verseAssignment: _removed, ...legacy } = DEFAULT_APP_SETTINGS;
    db.prepare("INSERT INTO settings (key, value) VALUES ('app_settings', ?)").run(
      JSON.stringify({ ...legacy, backgroundAssignment: 'different' }),
    );
    expect(getAppSettings(db)).toMatchObject({
      verseAssignment: 'same',
      backgroundAssignment: 'different',
    });
    db.close();
  });

  it('selection state without verse bags is tolerated', () => {
    const db = openDatabase(':memory:');
    db.prepare("INSERT INTO settings (key, value) VALUES ('selection_state', ?)").run(
      JSON.stringify({
        verseBag: ['v-1'],
        verseRecent: [],
        backgroundBag: [],
        backgroundRecent: [],
        monitorBags: { M: { bag: ['bg-1'], recent: [] } },
      }),
    );
    const state = getSelectionState(db);
    expect(state.verseBag).toEqual(['v-1']);
    expect(state.monitorVerseBags).toEqual({});
    expect(state.monitorBags['M']!.bag).toEqual(['bg-1']);
    db.close();
  });

  it('lastApplied without monitorVerseIds reads as an empty map', () => {
    const db = openDatabase(':memory:');
    db.prepare("INSERT INTO settings (key, value) VALUES ('last_applied_selection', ?)").run(
      JSON.stringify({
        verseId: 'v-1',
        globalBackgroundId: 'bg-1',
        monitorBackgroundIds: { M: 'bg-1' },
        appliedAt: 5,
      }),
    );
    expect(getLastAppliedSelection(db)).toEqual({
      verseId: 'v-1',
      globalBackgroundId: 'bg-1',
      monitorBackgroundIds: { M: 'bg-1' },
      monitorVerseIds: {},
      appliedAt: 5,
    });
    db.close();
  });
});

describe('schemas', () => {
  it('SettingsPatch accepts verseAssignment and rejects other values', () => {
    expect(SettingsPatchSchema.safeParse({ verseAssignment: 'different' }).success).toBe(true);
    expect(SettingsPatchSchema.safeParse({ verseAssignment: 'many' }).success).toBe(false);
  });

  it('OverrideSet defaults the verse fields so partial old callers keep working', () => {
    const parsed = OverrideSetInputSchema.parse({
      monitorId: 'M',
      backgroundMode: 'pinned',
      pinnedBackgroundId: 'bg-1',
      pool: [],
      textStyle: null,
    });
    expect(parsed).toMatchObject({ verseMode: 'inherit', pinnedVerseId: null, versePool: [] });
    expect(OverrideSetInputSchema.safeParse({ ...parsed, verseMode: 'sometimes' }).success).toBe(
      false,
    );
    expect(MonitorNextVerseInputSchema.safeParse({ monitorId: '' }).success).toBe(false);
    expect(MonitorNextVerseInputSchema.safeParse({ monitorId: 'M' }).success).toBe(true);
  });
});

describe('deleting a verse cleans overrides', () => {
  it('pinned becomes inherit, pools lose it, empty pools become inherit, images stay', () => {
    const db = openDatabase(':memory:');
    insertUserVerse(db, { id: 'u:x', arabic: 'a', english: 'b', reference: null });
    const base = (id: string): MonitorOverrideRow => ({
      ...blankOverride(id),
      backgroundMode: 'pinned',
      pinnedBackgroundId: 'bg-1',
    });
    upsertMonitorOverride(db, { ...base('PIN'), verseMode: 'pinned', pinnedVerseId: 'u:x' });
    upsertMonitorOverride(db, { ...base('POOL'), verseMode: 'pool', versePool: ['u:x', 'v-2'] });
    upsertMonitorOverride(db, { ...base('ONLY'), verseMode: 'pool', versePool: ['u:x'] });
    upsertMonitorOverride(db, { ...base('OTHER'), verseMode: 'pinned', pinnedVerseId: 'v-9' });

    removeVerseFromOverrides(db, 'u:x');
    expect(getMonitorOverride(db, 'PIN')).toMatchObject({
      verseMode: 'inherit',
      pinnedVerseId: null,
      backgroundMode: 'pinned',
      pinnedBackgroundId: 'bg-1',
    });
    expect(getMonitorOverride(db, 'POOL')).toMatchObject({
      verseMode: 'pool',
      versePool: ['v-2'],
    });
    expect(getMonitorOverride(db, 'ONLY')).toMatchObject({ verseMode: 'inherit', versePool: [] });
    expect(getMonitorOverride(db, 'OTHER')).toMatchObject({
      verseMode: 'pinned',
      pinnedVerseId: 'v-9',
    });
    db.close();
  });
});

describe('resolveVerseSource', () => {
  const verses = makeVerses(4);
  const row = (patch: Partial<MonitorOverrideRow>): MonitorOverrideRow => ({
    ...blankOverride('M'),
    ...patch,
  });

  it('pinned wins even for a verse that is not in rotation; a missing one inherits', () => {
    const off = verses.map((v) => (v.id === 'v-2' ? { ...v, enabled: false } : v));
    expect(
      resolveVerseSource(row({ verseMode: 'pinned', pinnedVerseId: 'v-2' }), off),
    ).toMatchObject({ kind: 'pinned', verse: { id: 'v-2' } });
    expect(resolveVerseSource(row({ verseMode: 'pinned', pinnedVerseId: 'gone' }), verses)).toEqual(
      { kind: 'inherit' },
    );
  });

  it('a pool keeps only enabled, existing, non-skipped verses and inherits when empty', () => {
    const off = verses.map((v) => (v.id === 'v-2' ? { ...v, enabled: false } : v));
    const source = resolveVerseSource(
      row({ verseMode: 'pool', versePool: ['v-1', 'v-2', 'gone', 'v-3'] }),
      off,
      new Set(['v-3']),
    );
    expect(source.kind === 'pool' && source.pool.map((v) => v.id)).toEqual(['v-1']);
    expect(resolveVerseSource(row({ verseMode: 'pool', versePool: ['v-2'] }), off)).toEqual({
      kind: 'inherit',
    });
    expect(resolveVerseSource(null, verses)).toEqual({ kind: 'inherit' });
  });
});

describe('assignVerses', () => {
  const verses = makeVerses(6);
  const free = (
    id: string,
    extra: Partial<Extract<VerseSlot, { kind: 'free' }>> = {},
  ): VerseSlot => ({
    monitorId: id,
    kind: 'free',
    ...extra,
  });

  it('gives distinct verses whenever enough exist, and avoids pinned and given ids', () => {
    for (let i = 0; i < 40; i++) {
      const { assignments } = assignVerses({
        slots: [
          { monitorId: 'P', kind: 'fixed', item: verses[0]! },
          free('A'),
          free('B'),
          free('C'),
        ],
        enabledVerses: verses,
        state: EMPTY_SELECTION_STATE,
        distinct: true,
        avoidIds: ['v-2'],
      });
      const ids = Object.values(assignments).map((v) => v.id);
      expect(new Set(ids).size).toBe(4);
      expect(ids).not.toContain('v-2');
    }
  });

  it('repeats instead of throwing when verses run out, and throws only with no candidate at all', () => {
    const { assignments } = assignVerses({
      slots: [free('A'), free('B'), free('C')],
      enabledVerses: verses.slice(0, 2),
      state: EMPTY_SELECTION_STATE,
      distinct: true,
    });
    expect(Object.keys(assignments)).toHaveLength(3);
    expect(() =>
      assignVerses({
        slots: [free('A')],
        enabledVerses: [],
        state: EMPTY_SELECTION_STATE,
        distinct: true,
      }),
    ).toThrow(/verses/);
  });

  it('a pool slot uses its own bag and only its own verses', () => {
    let state = EMPTY_SELECTION_STATE;
    const seen = new Set<string>();
    for (let i = 0; i < 12; i++) {
      const res = assignVerses({
        slots: [{ monitorId: 'P', kind: 'pool', pool: verses.slice(2, 4) }],
        enabledVerses: verses,
        state,
        distinct: true,
      });
      state = res.nextState;
      seen.add(res.assignments['P']!.id);
    }
    expect([...seen].sort()).toEqual(['v-3', 'v-4']);
    expect(state.monitorVerseBags['P']).toBeDefined();
    expect(state.monitorBags['P']).toBeUndefined();
    expect(state.verseBag).toEqual([]);
  });

  it('keeps a valid kept verse, but replaces a duplicate when an alternative exists', () => {
    const res = assignVerses({
      slots: [free('A', { keep: verses[0]! }), free('B', { keep: verses[0]! })],
      enabledVerses: verses,
      state: EMPTY_SELECTION_STATE,
      distinct: true,
    });
    expect(res.assignments['A']!.id).toBe('v-1');
    expect(res.assignments['B']!.id).not.toBe('v-1');
  });

  it('draws free slots only from their own candidates', () => {
    for (let i = 0; i < 20; i++) {
      const res = assignVerses({
        slots: [
          free('A', { candidates: verses.slice(0, 1) }),
          free('B', { candidates: verses.slice(1, 3) }),
        ],
        enabledVerses: verses,
        state: EMPTY_SELECTION_STATE,
        distinct: true,
      });
      expect(res.assignments['A']!.id).toBe('v-1');
      expect(['v-2', 'v-3']).toContain(res.assignments['B']!.id);
    }
  });
});

describe('screen text helpers', () => {
  it('knows when a screen can change its verse on its own', () => {
    expect(canAdvanceScreenVerse(null, 'same')).toBe(false);
    expect(canAdvanceScreenVerse(null, 'different')).toBe(true);
    expect(canAdvanceScreenVerse({ ...blankOverride('M'), verseMode: 'pool' }, 'same')).toBe(true);
    expect(canAdvanceScreenVerse({ ...blankOverride('M'), verseMode: 'pinned' }, 'different')).toBe(
      false,
    );
  });

  it('describes modes without ids', () => {
    expect(describeScreenVerse({ ...blankOverride('M'), verseMode: 'pinned' }, 'same')).toBe(
      'one verse',
    );
    expect(
      describeScreenVerse(
        { ...blankOverride('M'), verseMode: 'pool', versePool: ['a', 'b'] },
        'same',
      ),
    ).toBe('rotates 2 selected verses');
    expect(describeScreenVerse(null, 'different')).toMatch(/own verse/);
    expect(shortVerseModeLabel(null)).toBe('Main');
  });

  it('reads the verse of a screen and falls back to the shared one', () => {
    const lastApplied = {
      verseId: 'v-1',
      globalBackgroundId: 'bg',
      monitorBackgroundIds: {},
      monitorVerseIds: { A: 'v-3' },
      appliedAt: 1,
    };
    expect(currentVerseId({ lastApplied }, 'A')).toBe('v-3');
    expect(currentVerseId({ lastApplied }, 'B')).toBe('v-1');
    expect(
      currentVerseId({ lastApplied: { ...lastApplied, monitorVerseIds: undefined as never } }, 'A'),
    ).toBe('v-1');
    expect(currentVerseId({ lastApplied: null }, 'A')).toBeNull();
  });

  it('filters by category and by text, translation or reference', () => {
    const verses = makeVerses(6);
    expect(filterVerses(verses, 'all', '')).toHaveLength(6);
    expect(filterVerses(verses, 'quran', '')).toHaveLength(3);
    expect(filterVerses(verses, 'user', '')).toHaveLength(0);
    expect(filterVerses(verses, 'all', ' REF 4 ').map((v) => v.id)).toEqual(['v-4']);
    expect(filterVerses(verses, 'hadith', 'english 1')).toEqual([]);
    expect(filterVerses(verses, 'all', 'nothing')).toEqual([]);
  });
});

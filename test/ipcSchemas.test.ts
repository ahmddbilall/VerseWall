import { describe, expect, it } from 'vitest';
import {
  BackgroundUpdateInputSchema,
  MonitorNextBackgroundInputSchema,
  OverrideResetInputSchema,
  OverrideSetInputSchema,
  SettingsPatchSchema,
  TextStyleSchema,
  VerseAddInputSchema,
} from '../src/shared/ipc';
import {
  deleteMonitorOverride,
  getAppSettings,
  getMonitorOverride,
  listMonitorOverrides,
  removeBackgroundFromOverrides,
  insertUserVerse,
  openDatabase,
  updateUserVerse,
  upsertMonitorOverride,
} from '../src/main/db';

describe('IPC Zod schema validation and CRUD helpers', () => {
  it('validates TextStyle and SettingsPatch bounds', () => {
    expect(
      TextStyleSchema.safeParse({
        arabicColor: '#FFFFFF',
        englishColor: '#F2F2F2',
        referenceColor: '#ABCDEF',
        backdropStrength: 0.45,
        fontScale: 1.0,
        showTranslatorCredit: true,
      }).success,
    ).toBe(true);

    expect(
      TextStyleSchema.safeParse({
        arabicColor: 'white',
        englishColor: '#F2F2F2',
        referenceColor: '#F2F2F2',
        backdropStrength: 0.45,
        fontScale: 1,
        showTranslatorCredit: true,
      }).success,
    ).toBe(false);

    expect(SettingsPatchSchema.safeParse({ intervalMinutes: 4 }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ intervalMinutes: 5 }).success).toBe(true);
    expect(SettingsPatchSchema.safeParse({ enabledKinds: [] }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ style: { backdropStrength: 0.9 } }).success).toBe(false);
  });

  it('validates verse, background focal point, and monitor override schemas', () => {
    expect(
      VerseAddInputSchema.safeParse({
        arabic: 'Primary text',
        english: 'Translation',
        reference: null,
      }).success,
    ).toBe(true);
    expect(
      VerseAddInputSchema.safeParse({ arabic: '', english: 'Translation', reference: null })
        .success,
    ).toBe(false);
    expect(
      VerseAddInputSchema.safeParse({ arabic: '   ', english: '', reference: null }).success,
    ).toBe(false);
    expect(VerseAddInputSchema.safeParse({ arabic: 'Primary text', reference: null }).success).toBe(
      true,
    );

    expect(BackgroundUpdateInputSchema.safeParse({ id: 'bg-1', focalX: 1.2 }).success).toBe(false);
    expect(
      BackgroundUpdateInputSchema.safeParse({ id: 'bg-1', focalX: 0.25, focalY: 0.75 }).success,
    ).toBe(true);
    expect(BackgroundUpdateInputSchema.safeParse({ id: 'bg-1', zoom: 2 }).success).toBe(true);
    expect(BackgroundUpdateInputSchema.safeParse({ id: 'bg-1', zoom: 4 }).success).toBe(false);

    expect(
      OverrideSetInputSchema.safeParse({
        monitorId: 'mon-1',
        backgroundMode: 'pinned',
        pinnedBackgroundId: 'bg-1',
        pool: [],
        verseMode: 'inherit',
        pinnedVerseId: null,
        versePool: [],
        textStyle: null,
      }).success,
    ).toBe(true);
  });

  it('persists user verses and monitor overrides in SQLite', () => {
    const db = openDatabase(':memory:');
    const created = insertUserVerse(db, {
      id: 'u:test-1',
      arabic: null,
      english: 'Initial text',
      reference: 'Note',
    });
    expect(created.kind).toBe('user');
    expect(created.builtin).toBe(false);

    const updated = updateUserVerse(db, 'u:test-1', { english: 'Updated text' });
    expect(updated.english).toBe('Updated text');

    upsertMonitorOverride(db, {
      monitorId: 'MON-A',
      backgroundMode: 'pool',
      pinnedBackgroundId: null,
      pool: ['demo-bg-dark', 'demo-bg-light'],
      verseMode: 'inherit',
      pinnedVerseId: null,
      versePool: [],
      textStyle: null,
    });
    const ov = getMonitorOverride(db, 'MON-A');
    expect(ov?.backgroundMode).toBe('pool');
    expect(ov?.pool).toEqual(['demo-bg-dark', 'demo-bg-light']);

    db.close();
  });
});

describe('multi-monitor IPC schemas and settings defaults', () => {
  it('accepts backgroundAssignment only as same or different', () => {
    expect(SettingsPatchSchema.safeParse({ backgroundAssignment: 'different' }).success).toBe(true);
    expect(SettingsPatchSchema.safeParse({ backgroundAssignment: 'same' }).success).toBe(true);
    expect(SettingsPatchSchema.safeParse({ backgroundAssignment: 'random' }).success).toBe(false);
  });

  it('validates override reset and next-background inputs', () => {
    expect(OverrideResetInputSchema.safeParse({ monitorId: 'MON-1' }).success).toBe(true);
    expect(OverrideResetInputSchema.safeParse({ monitorId: '' }).success).toBe(false);
    expect(MonitorNextBackgroundInputSchema.safeParse({ monitorId: 'MON-1' }).success).toBe(true);
    expect(MonitorNextBackgroundInputSchema.safeParse({}).success).toBe(false);
  });

  it('applies the default backgroundAssignment to settings saved before the field existed', () => {
    const db = openDatabase(':memory:');
    db.prepare("INSERT INTO settings (key, value) VALUES ('app_settings', ?)").run(
      JSON.stringify({ intervalMinutes: 45, paused: true }),
    );
    const settings = getAppSettings(db);
    expect(settings.backgroundAssignment).toBe('same');
    expect(settings.intervalMinutes).toBe(45);
    db.close();
  });

  it('cleans overrides when a background is deleted and resets overrides', () => {
    const db = openDatabase(':memory:');
    const style = null;
    upsertMonitorOverride(db, {
      monitorId: 'PIN',
      backgroundMode: 'pinned',
      pinnedBackgroundId: 'u:x',
      pool: [],
      verseMode: 'inherit',
      pinnedVerseId: null,
      versePool: [],
      textStyle: style,
    });
    upsertMonitorOverride(db, {
      monitorId: 'POOL',
      backgroundMode: 'pool',
      pinnedBackgroundId: null,
      pool: ['u:x', 'bg-1'],
      verseMode: 'inherit',
      pinnedVerseId: null,
      versePool: [],
      textStyle: style,
    });
    upsertMonitorOverride(db, {
      monitorId: 'EMPTY',
      backgroundMode: 'pool',
      pinnedBackgroundId: null,
      pool: ['u:x'],
      verseMode: 'inherit',
      pinnedVerseId: null,
      versePool: [],
      textStyle: style,
    });
    removeBackgroundFromOverrides(db, 'u:x');
    expect(getMonitorOverride(db, 'PIN')).toMatchObject({
      backgroundMode: 'inherit',
      pinnedBackgroundId: null,
    });
    expect(getMonitorOverride(db, 'POOL')).toMatchObject({
      backgroundMode: 'pool',
      pool: ['bg-1'],
    });
    expect(getMonitorOverride(db, 'EMPTY')).toMatchObject({ backgroundMode: 'inherit', pool: [] });

    expect(listMonitorOverrides(db)).toHaveLength(3);
    deleteMonitorOverride(db, 'PIN');
    expect(getMonitorOverride(db, 'PIN')).toBeNull();
    expect(listMonitorOverrides(db)).toHaveLength(2);
    db.close();
  });
});

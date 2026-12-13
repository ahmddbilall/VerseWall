import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import type { BuiltContentBundle } from '../src/shared/contentSchema';
import { contrastRatio, pickSuggestedTextColor } from '../src/shared/contrast';
import {
  listBackgrounds,
  listVerses,
  loadContentBundleFromFile,
  openDatabase,
  seedFromContentBundle,
} from '../src/main/db';

describe('SQLite seeding and byte-for-byte text equality', () => {
  it('migrates legacy user text to primary and translation fields once', () => {
    const dir = mkdtempSync(join(tmpdir(), 'versewall-db-migration-'));
    const dbPath = join(dir, 'legacy.db');
    const legacy = new Database(dbPath);
    legacy.exec(`
      CREATE TABLE verses (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL, arabic TEXT, english TEXT NOT NULL,
        reference TEXT, source_id TEXT, builtin INTEGER NOT NULL, demo INTEGER NOT NULL,
        enabled INTEGER NOT NULL, created_at INTEGER NOT NULL
      );
      INSERT INTO verses VALUES (
        'u:legacy', 'user', 'Optional Arabic', 'Old primary', NULL, NULL, 0, 0, 1, 1
      );
    `);
    legacy.close();

    try {
      const db = openDatabase(dbPath);
      expect(listVerses(db)).toEqual([
        expect.objectContaining({
          id: 'u:legacy',
          arabic: 'Old primary',
          english: 'Optional Arabic',
        }),
      ]);
      db.close();
      const reopened = openDatabase(dbPath);
      expect(listVerses(reopened)[0]).toMatchObject({
        arabic: 'Old primary',
        english: 'Optional Arabic',
      });
      reopened.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('seeds resources/content.json into SQLite byte-for-byte without trimming or normalizing', () => {
    const contentPath = join(process.cwd(), 'resources', 'content.json');
    expect(existsSync(contentPath)).toBe(true);

    const bundle = loadContentBundleFromFile(contentPath);
    const db = openDatabase(':memory:');
    seedFromContentBundle(db, bundle);

    const verses = listVerses(db);
    expect(verses).toHaveLength(bundle.items.length);

    const verseById = new Map(verses.map((v) => [v.id, v]));
    for (const item of bundle.items) {
      const row = verseById.get(item.id);
      expect(row).toBeDefined();
      expect(Buffer.from(row!.arabic ?? '', 'utf8').equals(Buffer.from(item.arabic, 'utf8'))).toBe(
        true,
      );
      expect(Buffer.from(row!.english, 'utf8').equals(Buffer.from(item.english, 'utf8'))).toBe(
        true,
      );
      expect(
        Buffer.from(row!.reference ?? '', 'utf8').equals(Buffer.from(item.reference, 'utf8')),
      ).toBe(true);
      expect(
        Buffer.from(row!.sourceId ?? '', 'utf8').equals(Buffer.from(item.source, 'utf8')),
      ).toBe(true);
      expect(row!.builtin).toBe(true);
      expect(row!.demo).toBe(item.demo);
    }

    const backgrounds = listBackgrounds(db);
    expect(backgrounds).toHaveLength(bundle.backgrounds.length);
    for (const bg of bundle.backgrounds) {
      const row = backgrounds.find((b) => b.id === bg.id);
      expect(row).toBeDefined();
      expect(row!.file).toBe(bg.file);
      expect(row!.width).toBe(bg.width);
      expect(row!.height).toBe(bg.height);
    }

    db.close();
  });

  it('preserves user rows and built-in enabled flags across upgrades, while pruning removed built-ins', () => {
    const db = openDatabase(':memory:');
    const makeHash = (s: string) =>
      createHash('sha256').update(Buffer.from(s, 'utf8')).digest('hex');

    const bundleV1: BuiltContentBundle = {
      version: 1,
      set: 'demo',
      builtAt: '2026-12-13T00:00:00.000Z',
      sources: [{ key: 's1', text: 'Source 1' }],
      items: [
        {
          id: 'item-1',
          kind: 'quran',
          arabic: '  نَصٌّ\u0670 ',
          english: 'First item',
          reference: 'Ref 1',
          source: 's1',
          demo: true,
          hashes: {
            arabic: makeHash('  نَصٌّ\u0670 '),
            english: makeHash('First item'),
            reference: makeHash('Ref 1'),
            source: makeHash('s1'),
          },
        },
        {
          id: 'item-2',
          kind: 'hadith',
          arabic: 'نَصٌّ ٢',
          english: 'Second item',
          reference: 'Ref 2',
          source: 's1',
          demo: true,
          hashes: {
            arabic: makeHash('نَصٌّ ٢'),
            english: makeHash('Second item'),
            reference: makeHash('Ref 2'),
            source: makeHash('s1'),
          },
        },
      ],
      backgrounds: [],
    };

    seedFromContentBundle(db, bundleV1);

    // Disable built-in item-1 and insert a user item.
    db.prepare("UPDATE verses SET enabled = 0 WHERE id = 'item-1'").run();
    db.prepare(
      `INSERT INTO verses (id, kind, arabic, english, reference, source_id, builtin, demo, enabled, created_at)
       VALUES ('u:user-1', 'user', NULL, 'My own note', 'Personal', NULL, 0, 0, 1, 12345)`,
    ).run();

    // Upgrade bundle: remove item-2, keep item-1.
    const bundleV2: BuiltContentBundle = {
      ...bundleV1,
      items: [bundleV1.items[0]!],
    };
    seedFromContentBundle(db, bundleV2);

    const verses = listVerses(db);
    expect(verses.map((v) => v.id)).toEqual(['u:user-1', 'item-1']);
    const item1 = verses.find((v) => v.id === 'item-1')!;
    expect(item1.enabled).toBe(false);
    // Verify leading/trailing spaces and combining mark U+0670 remained untouched.
    expect(item1.arabic).toBe('  نَصٌّ\u0670 ');

    const user1 = verses.find((v) => v.id === 'u:user-1')!;
    expect(user1.builtin).toBe(false);
    expect(user1.english).toBe('My own note');

    db.close();
  });

  it('computes WCAG contrast ratios and suggested text colors accurately', () => {
    expect(
      Math.round(contrastRatio({ r: 255, g: 255, b: 255 }, { r: 0, g: 0, b: 0 }) * 100) / 100,
    ).toBe(21);
    expect(pickSuggestedTextColor({ r: 15, g: 25, b: 35 })).toBe('#FFFFFF');
    expect(pickSuggestedTextColor({ r: 230, g: 235, b: 240 })).toBe('#111111');
  });
});

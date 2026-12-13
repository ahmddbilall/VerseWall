import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { resolveContentSet, validateContentSet } from '../scripts/content-validate';

const tempDirs: string[] = [];

function makeTempRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'versewall-content-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('content selection and validation', () => {
  it('defaults to demo and rejects unknown CONTENT_SET values', () => {
    expect(resolveContentSet(undefined)).toBe('demo');
    expect(resolveContentSet('')).toBe('demo');
    expect(resolveContentSet('demo')).toBe('demo');
    expect(resolveContentSet('release')).toBe('release');
    expect(() => resolveContentSet('staging')).toThrow(/Invalid CONTENT_SET/);
  });

  it('passes validation on the committed demo content set', async () => {
    const report = await validateContentSet({
      repoRoot: process.cwd(),
      contentSet: 'demo',
    });
    expect(report.ok).toBe(true);
    expect(report.errors).toEqual([]);
    expect(report.counts).toEqual({
      quran: 2,
      hadith: 2,
      dua: 2,
      backgrounds: 2,
    });
  });

  it('fails release validation when demo=true, source is missing, kind is empty, or image is too small', async () => {
    const repo = makeTempRepo();
    const releaseDir = join(repo, 'content', 'release');
    const imgDir = join(releaseDir, 'images');
    mkdirSync(imgDir, { recursive: true });

    await sharp({
      create: { width: 1920, height: 1080, channels: 3, background: { r: 10, g: 20, b: 30 } },
    })
      .png()
      .toFile(join(imgDir, 'small.png'));

    writeFileSync(
      join(releaseDir, 'items.json'),
      JSON.stringify({
        version: 1,
        sources: [{ key: 's1', text: 'Source 1' }],
        items: [
          {
            id: 'q1',
            kind: 'quran',
            arabic: 'نص',
            english: 'Text',
            reference: 'Ref 1',
            source: 'missing-key',
            demo: true,
          },
        ],
      }),
    );

    writeFileSync(
      join(releaseDir, 'backgrounds.json'),
      JSON.stringify({
        version: 1,
        backgrounds: [
          {
            id: 'b1',
            file: 'images/small.png',
            focalX: 0.5,
            focalY: 0.5,
            credit: 'Test',
            demo: true,
          },
        ],
      }),
    );

    const report = await validateContentSet({ repoRoot: repo, contentSet: 'release' });
    expect(report.ok).toBe(false);
    expect(report.errors.some((e) => e.includes('unknown source key'))).toBe(true);
    expect(report.errors.some((e) => e.includes('demo=true'))).toBe(true);
    expect(report.errors.some((e) => e.includes('kind "hadith" has 0 items'))).toBe(true);
    expect(report.errors.some((e) => e.includes('minimum 5000px long side'))).toBe(true);
  });

  it('fails clearly if selected release directory is missing without falling back to demo', async () => {
    const repo = makeTempRepo();
    const report = await validateContentSet({ repoRoot: repo, contentSet: 'release' });
    expect(report.ok).toBe(false);
    expect(report.set).toBe('release');
    expect(report.errors[0]).toContain('does not exist');
  });
});

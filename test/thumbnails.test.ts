import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThumbnailService } from '../src/main/thumbnails';
import type { BackgroundRow } from '../src/shared/types';

let dir: string;
let sourceJpeg: Buffer;

function bg(id: string): BackgroundRow {
  return {
    id,
    file: `backgrounds/${id}.jpg`,
    width: 800,
    height: 600,
    focalX: 0.5,
    focalY: 0.5,
    zoom: 1,
    suggestedTextColor: '#FFFFFF',
    credit: null,
    builtin: true,
    demo: false,
    enabled: true,
    createdAt: 0,
  };
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'versewall-thumbs-'));
  sourceJpeg = await sharp({
    create: { width: 800, height: 600, channels: 3, background: '#3355aa' },
  })
    .jpeg()
    .toBuffer();
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function makeService(readFile: (p: string) => Promise<Buffer>) {
  return new ThumbnailService({
    thumbnailsDir: join(dir, 'thumbnails'),
    // A path sharp could never open natively (it only exists inside app.asar in production).
    resolveSourcePath: (b) => `C:\\app\\resources\\app.asar\\resources\\${b.file}`,
    readFile,
    log: () => undefined,
  });
}

describe('ThumbnailService', () => {
  it('reads the source through fs and hands sharp a Buffer, then caches the result', async () => {
    const readFile = vi.fn(async () => sourceJpeg);
    const service = makeService(readFile);
    const first = await service.get(bg('bg-01'));
    expect(first.missing).toBe(false);
    expect(first.dataUrl.startsWith('data:image/jpeg;base64,')).toBe(true);
    expect(readFile).toHaveBeenCalledWith(expect.stringContaining('app.asar'));

    const second = await service.get(bg('bg-01'));
    expect(second.dataUrl).toBe(first.dataUrl);
    expect(readFile).toHaveBeenCalledTimes(1);
    expect(readdirSync(join(dir, 'thumbnails'))).toEqual(['bg-01-crop.jpg']);
  });

  it('de-duplicates concurrent generation and leaves no temp files', async () => {
    const readFile = vi.fn(async () => sourceJpeg);
    const service = makeService(readFile);
    const results = await Promise.all(Array.from({ length: 8 }, () => service.get(bg('bg-02'))));
    expect(readFile).toHaveBeenCalledTimes(1);
    expect(new Set(results.map((r) => r.dataUrl)).size).toBe(1);
    expect(readdirSync(join(dir, 'thumbnails'))).toEqual(['bg-02-crop.jpg']);
  });

  it('regenerates when the cached thumbnail is zero-byte or corrupted', async () => {
    const readFile = vi.fn(async () => sourceJpeg);
    const service = makeService(readFile);
    await service.get(bg('bg-03'));
    const thumbPath = service.thumbnailPath('bg-03');

    writeFileSync(thumbPath, Buffer.alloc(0));
    const afterEmpty = await service.get(bg('bg-03'));
    expect(afterEmpty.missing).toBe(false);
    expect(statSync(thumbPath).size).toBeGreaterThan(100);

    writeFileSync(thumbPath, Buffer.from('this is not a jpeg at all'));
    const afterGarbage = await service.get(bg('bg-03'));
    expect(afterGarbage.dataUrl).toBe(afterEmpty.dataUrl);
    expect(readFile).toHaveBeenCalledTimes(3);
  });

  it('reports an unreadable source as missing without throwing, and recovers later', async () => {
    let available = false;
    const readFile = vi.fn(async () => {
      if (!available) throw new Error('ENOENT');
      return sourceJpeg;
    });
    const service = makeService(readFile);
    const missing = await service.get(bg('bg-04'));
    expect(missing).toEqual({ dataUrl: '', missing: true });

    available = true;
    const ok = await service.get(bg('bg-04'));
    expect(ok.missing).toBe(false);
    expect(ok.dataUrl).not.toBe('');
  });

  it('returns an empty non-missing thumbnail for an undecodable source', async () => {
    const service = makeService(async () => Buffer.from('not an image'));
    const result = await service.get(bg('bg-05'));
    expect(result).toEqual({ dataUrl: '', missing: false });
  });
});

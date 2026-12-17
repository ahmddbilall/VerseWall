import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import type { BackgroundRow } from '../shared/types';

export interface ThumbnailResult {
  /** Empty string when no thumbnail could be produced. */
  dataUrl: string;
  /** True only when the source image could not be read. */
  missing: boolean;
}

export interface ThumbnailServiceOptions {
  thumbnailsDir: string;
  resolveSourcePath: (bg: BackgroundRow) => string;
  log?: (msg: string, err?: unknown) => void;
  /**
   * Source files for built-in images may live inside app.asar, which native code (sharp) cannot
   * open by path. Always read through this function (Electron patches fs for asar) and hand sharp a Buffer.
   */
  readFile?: (path: string) => Promise<Buffer>;
}

export function thumbnailFileName(backgroundId: string): string {
  return `${backgroundId.replace(/[^a-zA-Z0-9_-]/g, '_')}-crop.jpg`;
}

function isCompleteJpeg(bytes: Buffer): boolean {
  return (
    bytes.length > 4 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[bytes.length - 2] === 0xff &&
    bytes[bytes.length - 1] === 0xd9
  );
}

function toDataUrl(bytes: Buffer): string {
  return `data:image/jpeg;base64,${bytes.toString('base64')}`;
}

export class ThumbnailService {
  private readonly inFlight = new Map<string, Promise<ThumbnailResult>>();
  private readonly readSource: (path: string) => Promise<Buffer>;
  private readonly log: (msg: string, err?: unknown) => void;

  constructor(private readonly options: ThumbnailServiceOptions) {
    this.readSource = options.readFile ?? ((p) => readFile(p));
    this.log =
      options.log ??
      ((msg, err) => {
        if (err !== undefined) console.error(msg, err);
        else console.log(msg);
      });
  }

  thumbnailPath(backgroundId: string): string {
    return join(this.options.thumbnailsDir, thumbnailFileName(backgroundId));
  }

  /** Never rejects: failures are logged and reported through the result. */
  get(bg: BackgroundRow): Promise<ThumbnailResult> {
    const existing = this.inFlight.get(bg.id);
    if (existing) return existing;
    const job = this.load(bg)
      .catch((err: unknown): ThumbnailResult => {
        this.log(`Thumbnail generation failed for ${bg.id}`, err);
        return { dataUrl: '', missing: false };
      })
      .finally(() => {
        this.inFlight.delete(bg.id);
      });
    this.inFlight.set(bg.id, job);
    return job;
  }

  async remove(backgroundId: string): Promise<void> {
    try {
      await unlink(this.thumbnailPath(backgroundId));
    } catch {
      // Already gone.
    }
  }

  private async readCached(thumbPath: string): Promise<Buffer | null> {
    let bytes: Buffer;
    try {
      bytes = await readFile(thumbPath);
    } catch {
      return null;
    }
    let valid = isCompleteJpeg(bytes);
    if (valid) {
      try {
        const meta = await sharp(bytes).metadata();
        valid = meta.format === 'jpeg' && (meta.width ?? 0) > 0 && (meta.height ?? 0) > 0;
      } catch {
        valid = false;
      }
    }
    if (valid) return bytes;
    this.log(`Discarding unusable cached thumbnail ${thumbPath}`);
    try {
      await unlink(thumbPath);
    } catch {
      // Ignore; it is overwritten below.
    }
    return null;
  }

  private async load(bg: BackgroundRow): Promise<ThumbnailResult> {
    await mkdir(this.options.thumbnailsDir, { recursive: true });
    const thumbPath = this.thumbnailPath(bg.id);

    const cached = await this.readCached(thumbPath);
    if (cached) return { dataUrl: toDataUrl(cached), missing: false };

    let source: Buffer;
    try {
      source = await this.readSource(this.options.resolveSourcePath(bg));
      if (source.length === 0) throw new Error('Background image file is empty');
    } catch (err) {
      this.log(`Background image for ${bg.id} could not be read`, err);
      return { dataUrl: '', missing: true };
    }

    const bytes = await sharp(source)
      .rotate()
      .resize(640, 360, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 82 })
      .toBuffer();

    // Write to a unique temp name, then rename, so readers never see a partial file.
    const tmpPath = `${thumbPath}.${randomUUID()}.tmp`;
    try {
      await writeFile(tmpPath, bytes);
      await rename(tmpPath, thumbPath);
    } catch (err) {
      this.log(`Could not cache thumbnail for ${bg.id}`, err);
      try {
        await unlink(tmpPath);
      } catch {
        // Ignore
      }
    }
    return { dataUrl: toDataUrl(bytes), missing: false };
  }
}

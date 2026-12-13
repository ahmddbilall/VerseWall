import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import sharp from 'sharp';
import {
  BackgroundsFileSchema,
  ItemsFileSchema,
  type BackgroundsFile,
  type ContentKind,
  type DatasetItem,
  type ItemsFile,
} from '../src/shared/contentSchema';
import { computeVerseLayout, LAYOUT_FONTS, NoFitError } from '../src/shared/layout';
import { DEFAULT_TEXT_STYLE } from '../src/shared/types';

export type ContentSetName = 'demo' | 'release';

export interface ImageDimensionInfo {
  id: string;
  file: string;
  absPath: string;
  width: number;
  height: number;
}

export interface ValidationReport {
  set: ContentSetName;
  ok: boolean;
  counts: Record<ContentKind, number> & { backgrounds: number };
  errors: string[];
  warnings: string[];
  itemsData?: ItemsFile;
  backgroundsData?: BackgroundsFile;
  images: ImageDimensionInfo[];
}

export function resolveContentSet(envValue = process.env['CONTENT_SET']): ContentSetName {
  if (envValue === undefined || envValue === '') {
    return 'demo';
  }
  if (envValue === 'demo' || envValue === 'release') {
    return envValue;
  }
  throw new Error(`Invalid CONTENT_SET="${envValue}". Expected "demo" or "release".`);
}

function isInsideDir(parentDir: string, childPath: string): boolean {
  const rel = relative(parentDir, childPath);
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
}

/**
 * Estimates whether a dataset item fits within 1920x1080 default layout at scale >= 0.70.
 * Delegates to the shared computeVerseLayout engine with conservative glyph-width metrics.
 */
export function estimateItemFitAt1080p(
  item: DatasetItem,
  hasSourceCredit: boolean,
): {
  fits: boolean;
  scaleUsed: number;
  reason?: string;
} {
  try {
    const layout = computeVerseLayout({
      width: 1920,
      height: 1080,
      verse: {
        arabic: item.arabic,
        english: item.english,
        reference: item.reference,
        translatorCredit: hasSourceCredit ? item.source : null,
      },
      style: DEFAULT_TEXT_STYLE,
      minFitFactor: 0.7,
      measureWidth: (text, font) => {
        const factor = font.family === LAYOUT_FONTS.arabicFamily ? 0.56 : 0.52;
        return text.length * font.sizePx * factor;
      },
    });
    return { fits: true, scaleUsed: Number(layout.fitFactor.toFixed(2)) };
  } catch (err) {
    if (err instanceof NoFitError) {
      return {
        fits: false,
        scaleUsed: 0.7,
        reason: `Item "${item.id}" exceeds 1920x1080 safe bounds at scale 0.70`,
      };
    }
    throw err;
  }
}

export async function validateContentSet(options?: {
  repoRoot?: string;
  contentSet?: ContentSetName;
}): Promise<ValidationReport> {
  const repoRoot = options?.repoRoot ?? process.cwd();
  const errors: string[] = [];
  const warnings: string[] = [];
  const counts: Record<ContentKind, number> & { backgrounds: number } = {
    quran: 0,
    hadith: 0,
    dua: 0,
    backgrounds: 0,
  };

  let set: ContentSetName;
  try {
    set = options?.contentSet ?? resolveContentSet();
  } catch (err) {
    return {
      set: 'demo',
      ok: false,
      counts,
      errors: [err instanceof Error ? err.message : String(err)],
      warnings,
      images: [],
    };
  }

  const setDir = resolve(repoRoot, 'content', set);
  const itemsPath = resolve(setDir, 'items.json');
  const backgroundsPath = resolve(setDir, 'backgrounds.json');

  if (!existsSync(setDir)) {
    errors.push(`Content set directory does not exist: ${setDir}`);
    return { set, ok: false, counts, errors, warnings, images: [] };
  }
  if (!existsSync(itemsPath)) {
    errors.push(`Missing items.json at ${itemsPath}`);
  }
  if (!existsSync(backgroundsPath)) {
    errors.push(`Missing backgrounds.json at ${backgroundsPath}`);
  }
  if (errors.length > 0) {
    return { set, ok: false, counts, errors, warnings, images: [] };
  }

  let itemsData: ItemsFile | undefined;
  let backgroundsData: BackgroundsFile | undefined;

  try {
    const rawItems = JSON.parse(readFileSync(itemsPath, 'utf8')) as unknown;
    const parsed = ItemsFileSchema.safeParse(rawItems);
    if (!parsed.success) {
      errors.push(
        `Invalid items.json: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
      );
    } else {
      itemsData = parsed.data;
    }
  } catch (err) {
    errors.push(
      `Failed to read/parse items.json: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  try {
    const rawBg = JSON.parse(readFileSync(backgroundsPath, 'utf8')) as unknown;
    const parsed = BackgroundsFileSchema.safeParse(rawBg);
    if (!parsed.success) {
      errors.push(
        `Invalid backgrounds.json: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
      );
    } else {
      backgroundsData = parsed.data;
    }
  } catch (err) {
    errors.push(
      `Failed to read/parse backgrounds.json: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const images: ImageDimensionInfo[] = [];

  if (itemsData) {
    const sourceKeys = new Set<string>();
    for (const s of itemsData.sources) {
      if (sourceKeys.has(s.key)) {
        errors.push(`Duplicate source key: "${s.key}"`);
      }
      sourceKeys.add(s.key);
    }

    const itemIds = new Set<string>();
    for (const item of itemsData.items) {
      if (itemIds.has(item.id)) {
        errors.push(`Duplicate item id: "${item.id}"`);
      }
      itemIds.add(item.id);

      counts[item.kind] += 1;

      if (!sourceKeys.has(item.source)) {
        errors.push(`Item "${item.id}" references unknown source key "${item.source}"`);
      }
      if (set === 'release' && item.demo) {
        errors.push(`Release mode error: item "${item.id}" has demo=true`);
      }

      const fit = estimateItemFitAt1080p(item, sourceKeys.has(item.source));
      if (!fit.fits) {
        const msg = fit.reason ?? `Item "${item.id}" does not fit at 1920x1080`;
        if (set === 'release') {
          errors.push(msg);
        } else {
          warnings.push(msg);
        }
      }
    }

    if (set === 'release') {
      for (const kind of ['quran', 'hadith', 'dua'] as const) {
        if (counts[kind] === 0) {
          errors.push(`Release mode error: kind "${kind}" has 0 items`);
        } else if (counts[kind] !== 10) {
          warnings.push(
            `Release mode warning: kind "${kind}" has ${counts[kind]} items (target is 10)`,
          );
        }
      }
    }
  }

  if (backgroundsData) {
    const bgIds = new Set<string>();
    for (const bg of backgroundsData.backgrounds) {
      if (bgIds.has(bg.id)) {
        errors.push(`Duplicate background id: "${bg.id}"`);
      }
      bgIds.add(bg.id);
      counts.backgrounds += 1;

      if (set === 'release' && bg.demo) {
        errors.push(`Release mode error: background "${bg.id}" has demo=true`);
      }

      const absPath = resolve(setDir, bg.file);
      if (!isInsideDir(setDir, absPath)) {
        errors.push(`Background "${bg.id}" file path escapes content directory: "${bg.file}"`);
        continue;
      }
      if (!existsSync(absPath)) {
        errors.push(`Missing background image for "${bg.id}": ${absPath}`);
        continue;
      }

      try {
        const meta = await sharp(absPath).metadata();
        const width = meta.width ?? 0;
        const height = meta.height ?? 0;
        if (width <= 0 || height <= 0) {
          errors.push(`Could not determine dimensions for background "${bg.id}": ${absPath}`);
          continue;
        }
        images.push({ id: bg.id, file: bg.file, absPath, width, height });

        if (set === 'release') {
          const longSide = Math.max(width, height);
          const shortSide = Math.min(width, height);
          if (longSide < 5000 || shortSide < 3200) {
            errors.push(
              `Release mode error: background "${bg.id}" is ${width}x${height} (minimum 5000px long side and 3200px short side)`,
            );
          }
        }
      } catch (err) {
        errors.push(
          `Failed to inspect background "${bg.id}" (${absPath}): ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    if (set === 'release') {
      if (counts.backgrounds === 0) {
        errors.push('Release mode error: 0 backgrounds found');
      } else if (counts.backgrounds !== 10) {
        warnings.push(
          `Release mode warning: backgrounds count is ${counts.backgrounds} (target is 10)`,
        );
      }
    }
  }

  return {
    set,
    ok: errors.length === 0,
    counts,
    errors,
    warnings,
    itemsData,
    backgroundsData,
    images,
  };
}

async function main(): Promise<void> {
  const report = await validateContentSet();
  console.log(`Content set: ${report.set}`);
  console.log(
    `Counts: quran=${report.counts.quran}, hadith=${report.counts.hadith}, dua=${report.counts.dua}, backgrounds=${report.counts.backgrounds}`,
  );
  for (const w of report.warnings) {
    console.warn(`WARNING: ${w}`);
  }
  for (const e of report.errors) {
    console.error(`ERROR: ${e}`);
  }
  if (!report.ok) {
    process.exitCode = 1;
  } else {
    console.log('Content validation passed.');
  }
}

const isDirectRun =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]).toLowerCase() === resolve(__filename).toLowerCase();

if (isDirectRun) {
  void main();
}

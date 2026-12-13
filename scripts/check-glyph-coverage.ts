import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ItemsFile } from '../src/shared/contentSchema';

/**
 * Parses TrueType/OpenType cmap subtables (format 4 and format 12) and returns
 * the set of Unicode codepoints mapped to a non-zero glyph ID in the font.
 */
export function extractSupportedCodepoints(ttfBuffer: Buffer): Set<number> {
  const numTables = ttfBuffer.readUInt16BE(4);
  let cmapOffset = -1;
  for (let i = 0; i < numTables; i++) {
    const rec = 12 + i * 16;
    const tag = ttfBuffer.toString('ascii', rec, rec + 4);
    if (tag === 'cmap') {
      cmapOffset = ttfBuffer.readUInt32BE(rec + 8);
      break;
    }
  }
  if (cmapOffset < 0) {
    throw new Error('Font has no cmap table');
  }

  const numSubtables = ttfBuffer.readUInt16BE(cmapOffset + 2);
  const supported = new Set<number>();

  for (let i = 0; i < numSubtables; i++) {
    const subRec = cmapOffset + 4 + i * 8;
    const platformId = ttfBuffer.readUInt16BE(subRec);
    const encodingId = ttfBuffer.readUInt16BE(subRec + 2);
    const offset = cmapOffset + ttfBuffer.readUInt32BE(subRec + 4);

    // Unicode (platform 0) or Windows Unicode BMP/full (platform 3, encoding 1 or 10)
    const isUnicode =
      platformId === 0 || (platformId === 3 && (encodingId === 1 || encodingId === 10));
    if (!isUnicode) continue;

    const format = ttfBuffer.readUInt16BE(offset);
    if (format === 4) {
      const segCount = ttfBuffer.readUInt16BE(offset + 6) / 2;
      const endCodeBase = offset + 14;
      const startCodeBase = endCodeBase + segCount * 2 + 2;
      const idDeltaBase = startCodeBase + segCount * 2;
      const idRangeOffsetBase = idDeltaBase + segCount * 2;

      for (let s = 0; s < segCount; s++) {
        const endCode = ttfBuffer.readUInt16BE(endCodeBase + s * 2);
        const startCode = ttfBuffer.readUInt16BE(startCodeBase + s * 2);
        const idDelta = ttfBuffer.readInt16BE(idDeltaBase + s * 2);
        const idRangeOffset = ttfBuffer.readUInt16BE(idRangeOffsetBase + s * 2);
        if (startCode === 0xffff) continue;

        for (let cp = startCode; cp <= endCode; cp++) {
          let gid = 0;
          if (idRangeOffset === 0) {
            gid = (cp + idDelta) & 0xffff;
          } else {
            const addr = idRangeOffsetBase + s * 2 + idRangeOffset + (cp - startCode) * 2;
            const rawGid = ttfBuffer.readUInt16BE(addr);
            if (rawGid !== 0) {
              gid = (rawGid + idDelta) & 0xffff;
            }
          }
          if (gid !== 0) supported.add(cp);
        }
      }
    } else if (format === 12) {
      const numGroups = ttfBuffer.readUInt32BE(offset + 12);
      for (let g = 0; g < numGroups; g++) {
        const grp = offset + 16 + g * 12;
        const startCp = ttfBuffer.readUInt32BE(grp);
        const endCp = ttfBuffer.readUInt32BE(grp + 4);
        const startGid = ttfBuffer.readUInt32BE(grp + 8);
        for (let cp = startCp; cp <= endCp; cp++) {
          if (startGid + (cp - startCp) !== 0) {
            supported.add(cp);
          }
        }
      }
    }
  }

  return supported;
}

function main(): void {
  const repoRoot = process.cwd();
  const itemsPath = resolve(repoRoot, 'content', 'release', 'items.json');
  const arabicFontPath = resolve(repoRoot, 'assets', 'fonts', 'ScheherazadeNew-Regular.ttf');
  const englishFontPath = resolve(repoRoot, 'assets', 'fonts', 'PlusJakartaSans-Variable.ttf');

  const itemsFile = JSON.parse(readFileSync(itemsPath, 'utf8')) as ItemsFile;
  const arabicSupported = extractSupportedCodepoints(readFileSync(arabicFontPath));
  const englishSupported = extractSupportedCodepoints(readFileSync(englishFontPath));

  const missing: { itemId: string; field: string; char: string; codePoint: string }[] = [];

  for (const item of itemsFile.items) {
    for (const ch of item.arabic) {
      if (/\s/.test(ch)) continue;
      const cp = ch.codePointAt(0)!;
      if (!arabicSupported.has(cp)) {
        missing.push({
          itemId: item.id,
          field: 'arabic',
          char: ch,
          codePoint: `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`,
        });
      }
    }

    for (const [field, text] of [
      ['english', item.english],
      ['reference', item.reference],
    ] as const) {
      for (const ch of text) {
        if (/\s/.test(ch)) continue;
        const cp = ch.codePointAt(0)!;
        if (!englishSupported.has(cp) && !arabicSupported.has(cp)) {
          missing.push({
            itemId: item.id,
            field,
            char: ch,
            codePoint: `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`,
          });
        }
      }
    }
  }

  if (missing.length > 0) {
    console.error('Missing glyphs detected:', missing);
    process.exitCode = 1;
    return;
  }

  console.log(
    `Glyph coverage passed for all ${itemsFile.items.length} release items (Scheherazade New + Plus Jakarta Sans).`,
  );
}

const isDirectRun =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]).toLowerCase() === resolve(__filename).toLowerCase();

if (isDirectRun) {
  main();
}

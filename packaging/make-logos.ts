import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';

const outDir = join(process.cwd(), 'packaging', 'appx');
const listingDir = join(process.cwd(), 'packaging', 'store-listing');
mkdirSync(outDir, { recursive: true });
mkdirSync(listingDir, { recursive: true });

const BRAND_BACKGROUND = '#252526';
const BRAND_BRASS = '#D6B66E';
const BRAND_ACCENT = '#007ACC';

function makeSquareSvg(size: number): Buffer {
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 100 100">
      <rect width="100" height="100" fill="${BRAND_BACKGROUND}"/>
      <g fill="none" stroke="${BRAND_BRASS}" stroke-width="4" stroke-linejoin="miter">
        <rect x="25" y="25" width="50" height="50"/>
        <rect x="25" y="25" width="50" height="50" transform="rotate(45 50 50)"/>
      </g>
      <path d="M50 39 61 50 50 61 39 50Z" fill="${BRAND_ACCENT}" stroke="${BRAND_BACKGROUND}" stroke-width="2"/>
    </svg>`,
  );
}

function makeWideSvg(): Buffer {
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="310" height="150" viewBox="0 0 310 150">
      <rect width="310" height="150" fill="${BRAND_BACKGROUND}"/>
      <g transform="translate(15 40) scale(.7)" fill="none" stroke="${BRAND_BRASS}" stroke-width="4" stroke-linejoin="miter">
        <rect x="25" y="25" width="50" height="50"/>
        <rect x="25" y="25" width="50" height="50" transform="rotate(45 50 50)"/>
      </g>
      <path d="M50 67.3 57.7 75 50 82.7 42.3 75Z" fill="${BRAND_ACCENT}" stroke="${BRAND_BACKGROUND}" stroke-width="1.4"/>
      <text x="92" y="89" fill="#F3F3F3" font-family="Georgia, serif" font-size="30" font-weight="600">VerseWall</text>
    </svg>`,
  );
}

function makeEmblemMarkup(x: number, y: number, size: number): string {
  return `<g transform="translate(${x} ${y}) scale(${size / 100})">
    <g fill="none" stroke="${BRAND_BRASS}" stroke-width="4" stroke-linejoin="miter">
      <rect x="25" y="25" width="50" height="50"/>
      <rect x="25" y="25" width="50" height="50" transform="rotate(45 50 50)"/>
    </g>
    <path d="M50 39 61 50 50 61 39 50Z" fill="${BRAND_ACCENT}" stroke="${BRAND_BACKGROUND}" stroke-width="2"/>
  </g>`;
}

function makePosterSvg(): Buffer {
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="1080" viewBox="0 0 720 1080">
      <defs>
        <linearGradient id="background" x1="0" y1="0" x2="0.8" y2="1">
          <stop offset="0" stop-color="#343331"/>
          <stop offset="0.52" stop-color="${BRAND_BACKGROUND}"/>
          <stop offset="1" stop-color="#171819"/>
        </linearGradient>
        <radialGradient id="glow">
          <stop offset="0" stop-color="${BRAND_BRASS}" stop-opacity=".16"/>
          <stop offset="1" stop-color="${BRAND_BRASS}" stop-opacity="0"/>
        </radialGradient>
        <pattern id="geometry" width="100" height="100" patternUnits="userSpaceOnUse">
          <path d="M50 7 93 50 50 93 7 50Z" fill="none" stroke="${BRAND_BRASS}" stroke-opacity=".07" stroke-width="1"/>
        </pattern>
      </defs>
      <rect width="720" height="1080" fill="url(#background)"/>
      <rect width="720" height="1080" fill="url(#geometry)"/>
      <circle cx="360" cy="382" r="330" fill="url(#glow)"/>
      <path d="M360 116 626 382 360 648 94 382Z" fill="none" stroke="${BRAND_BRASS}" stroke-opacity=".28" stroke-width="2"/>
      ${makeEmblemMarkup(210, 232, 300)}
      <text x="360" y="665" text-anchor="middle" fill="#F3F3F3" font-family="Georgia, serif" font-size="76" font-weight="600">VerseWall</text>
      <path d="M250 711H470" stroke="${BRAND_BRASS}" stroke-width="2" opacity=".8"/>
      <text x="360" y="775" text-anchor="middle" fill="${BRAND_BRASS}" font-family="Arial, sans-serif" font-size="23" letter-spacing="4">QURAN · HADITH · DUAS</text>
      <text x="360" y="852" text-anchor="middle" fill="#D4D4D4" font-family="Arial, sans-serif" font-size="23">Meaningful words for your desktop</text>
    </svg>`,
  );
}

function makeBoxArtSvg(): Buffer {
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1080" viewBox="0 0 1080 1080">
      <defs>
        <linearGradient id="background" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#343331"/>
          <stop offset=".58" stop-color="${BRAND_BACKGROUND}"/>
          <stop offset="1" stop-color="#171819"/>
        </linearGradient>
        <radialGradient id="glow">
          <stop offset="0" stop-color="${BRAND_BRASS}" stop-opacity=".17"/>
          <stop offset="1" stop-color="${BRAND_BRASS}" stop-opacity="0"/>
        </radialGradient>
        <pattern id="geometry" width="120" height="120" patternUnits="userSpaceOnUse">
          <path d="M60 8 112 60 60 112 8 60Z" fill="none" stroke="${BRAND_BRASS}" stroke-opacity=".07" stroke-width="1"/>
        </pattern>
      </defs>
      <rect width="1080" height="1080" fill="url(#background)"/>
      <rect width="1080" height="1080" fill="url(#geometry)"/>
      <circle cx="540" cy="430" r="420" fill="url(#glow)"/>
      <path d="M540 132 838 430 540 728 242 430Z" fill="none" stroke="${BRAND_BRASS}" stroke-opacity=".28" stroke-width="2"/>
      ${makeEmblemMarkup(390, 280, 300)}
      <text x="540" y="710" text-anchor="middle" fill="#F3F3F3" font-family="Georgia, serif" font-size="86" font-weight="600">VerseWall</text>
      <path d="M390 760H690" stroke="${BRAND_BRASS}" stroke-width="2" opacity=".8"/>
      <text x="540" y="824" text-anchor="middle" fill="${BRAND_BRASS}" font-family="Arial, sans-serif" font-size="24" letter-spacing="4">QURAN · HADITH · DUAS</text>
      <text x="540" y="890" text-anchor="middle" fill="#D4D4D4" font-family="Arial, sans-serif" font-size="22">Meaningful words for your desktop</text>
    </svg>`,
  );
}

function encodePngIco(pngBuffers: { size: number; data: Buffer }[]): Buffer {
  const headerSize = 6;
  const entrySize = 16;
  let offset = headerSize + entrySize * pngBuffers.length;
  const totalSize = offset + pngBuffers.reduce((acc, item) => acc + item.data.length, 0);
  const out = Buffer.alloc(totalSize);

  // ICONDIR header: reserved=0, type=1 (ICO), count
  out.writeUInt16LE(0, 0);
  out.writeUInt16LE(1, 2);
  out.writeUInt16LE(pngBuffers.length, 4);

  pngBuffers.forEach((item, index) => {
    const pos = headerSize + index * entrySize;
    const dim = item.size >= 256 ? 0 : item.size;
    out.writeUInt8(dim, pos); // width
    out.writeUInt8(dim, pos + 1); // height
    out.writeUInt8(0, pos + 2); // color palette
    out.writeUInt8(0, pos + 3); // reserved
    out.writeUInt16LE(1, pos + 4); // color planes
    out.writeUInt16LE(32, pos + 6); // bits per pixel
    out.writeUInt32LE(item.data.length, pos + 8); // bytes in res
    out.writeUInt32LE(offset, pos + 12); // offset
    item.data.copy(out, offset);
    offset += item.data.length;
  });

  return out;
}

async function main(): Promise<void> {
  await Promise.all([
    sharp(makeSquareSvg(50)).png().toFile(join(outDir, 'StoreLogo.png')),
    sharp(makeSquareSvg(44)).png().toFile(join(outDir, 'Square44x44Logo.png')),
    sharp(makeSquareSvg(150)).png().toFile(join(outDir, 'Square150x150Logo.png')),
    sharp(makeWideSvg()).png().toFile(join(outDir, 'Wide310x150Logo.png')),
    sharp(makeSquareSvg(300)).png().toFile(join(listingDir, 'VerseWall-Store-Tile-300.png')),
    sharp(makeSquareSvg(71)).png().toFile(join(listingDir, 'VerseWall-Store-Tile-71.png')),
    sharp(makePosterSvg()).png().toFile(join(listingDir, 'VerseWall-Poster-720x1080.png')),
    sharp(makeBoxArtSvg()).png().toFile(join(listingDir, 'VerseWall-Box-Art-1080.png')),
    sharp(makeSquareSvg(256))
      .png()
      .toFile(join(process.cwd(), 'packaging', 'icon.png')),
  ]);

  const icoSizes = [16, 32, 48, 256];
  const pngs = await Promise.all(
    icoSizes.map(async (size) => ({
      size,
      data: await sharp(makeSquareSvg(size)).png().toBuffer(),
    })),
  );
  writeFileSync(join(process.cwd(), 'packaging', 'icon.ico'), encodePngIco(pngs));

  console.log('Generated VerseWall Store logos and app icons in packaging/');
}

void main();

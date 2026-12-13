import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';

const outDir = join(process.cwd(), 'packaging', 'appx');
mkdirSync(outDir, { recursive: true });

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

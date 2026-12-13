import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import sharp from 'sharp';

const WIDTH = 6000;
const HEIGHT = 4000;

/**
 * Generates deterministic smooth gradient + soft noise synthetic demo backgrounds (6000x4000).
 * One dark and one light so contrast and backdrop logic are exercised.
 */
async function generateImage(
  outPath: string,
  topRgb: [number, number, number],
  bottomRgb: [number, number, number],
  seed: number,
): Promise<void> {
  const channels = 3;
  const buf = Buffer.allocUnsafe(WIDTH * HEIGHT * channels);

  // Fast deterministic PRNG (Mulberry32-like integer step) for subtle organic grain.
  let state = seed >>> 0;
  const nextNoise = (): number => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return ((state >>> 24) / 255 - 0.5) * 8; // +-4 levels
  };

  for (let y = 0; y < HEIGHT; y++) {
    const ty = y / (HEIGHT - 1);
    // Smooth cosine easing vertically + gentle horizontal vignette
    const easeY = 0.5 - 0.5 * Math.cos(Math.PI * ty);
    const baseR = topRgb[0] + (bottomRgb[0] - topRgb[0]) * easeY;
    const baseG = topRgb[1] + (bottomRgb[1] - topRgb[1]) * easeY;
    const baseB = topRgb[2] + (bottomRgb[2] - topRgb[2]) * easeY;

    const rowOffset = y * WIDTH * channels;
    for (let x = 0; x < WIDTH; x++) {
      const tx = (x / (WIDTH - 1) - 0.5) * 2;
      const radialBoost = (1 - tx * tx * 0.35) * 10 - 5;
      const n = nextNoise();
      const idx = rowOffset + x * channels;
      buf[idx] = Math.max(0, Math.min(255, Math.round(baseR + radialBoost + n)));
      buf[idx + 1] = Math.max(0, Math.min(255, Math.round(baseG + radialBoost + n)));
      buf[idx + 2] = Math.max(0, Math.min(255, Math.round(baseB + radialBoost + n)));
    }
  }

  await sharp(buf, {
    raw: { width: WIDTH, height: HEIGHT, channels },
  })
    .jpeg({ quality: 92, chromaSubsampling: '4:4:4' })
    .toFile(outPath);
}

export async function makeDemoAssets(repoRoot = process.cwd()): Promise<void> {
  const imagesDir = resolve(repoRoot, 'content', 'demo', 'images');
  mkdirSync(imagesDir, { recursive: true });

  await generateImage(join(imagesDir, 'demo-bg-dark.jpg'), [12, 24, 38], [28, 56, 74], 101);
  await generateImage(join(imagesDir, 'demo-bg-light.jpg'), [198, 214, 228], [234, 224, 206], 202);
  console.log(`Generated 6000x4000 demo backgrounds in ${imagesDir}`);
}

const isDirectRun =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]).toLowerCase() === resolve(__filename).toLowerCase();

if (isDirectRun) {
  void makeDemoAssets();
}

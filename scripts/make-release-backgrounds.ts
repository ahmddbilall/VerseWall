import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import sharp from 'sharp';

const WIDTH = 6000;
const HEIGHT = 4000;

interface ColorPreset {
  id: string;
  name: string;
  rgb: { r: number; g: number; b: number };
}

const RELEASE_COLORS: readonly ColorPreset[] = [
  { id: 'bg-01', name: 'Midnight Navy', rgb: { r: 18, g: 34, b: 52 } },
  { id: 'bg-02', name: 'Deep Slate', rgb: { r: 30, g: 41, b: 59 } },
  { id: 'bg-03', name: 'Forest Pine', rgb: { r: 20, g: 44, b: 36 } },
  { id: 'bg-04', name: 'Warm Charcoal', rgb: { r: 35, g: 35, b: 37 } },
  { id: 'bg-05', name: 'Deep Teal', rgb: { r: 17, g: 50, b: 58 } },
  { id: 'bg-06', name: 'Espresso Umber', rgb: { r: 43, g: 33, b: 28 } },
  { id: 'bg-07', name: 'Indigo Dusk', rgb: { r: 30, g: 27, b: 58 } },
  { id: 'bg-08', name: 'Plum Velvet', rgb: { r: 47, g: 29, b: 44 } },
  { id: 'bg-09', name: 'Olive Moss', rgb: { r: 36, g: 43, b: 30 } },
  { id: 'bg-10', name: 'Ocean Abyss', rgb: { r: 15, g: 41, b: 66 } },
];

export async function makeReleaseBackgrounds(repoRoot = process.cwd()): Promise<void> {
  const releaseDir = resolve(repoRoot, 'content', 'release');
  const imagesDir = join(releaseDir, 'images');
  mkdirSync(imagesDir, { recursive: true });

  const entries = [];
  for (const preset of RELEASE_COLORS) {
    const fileName = `${preset.id}.jpg`;
    const outPath = join(imagesDir, fileName);
    await sharp({
      create: {
        width: WIDTH,
        height: HEIGHT,
        channels: 3,
        background: preset.rgb,
      },
    })
      .jpeg({ quality: 92, chromaSubsampling: '4:4:4' })
      .toFile(outPath);

    entries.push({
      id: preset.id,
      file: `images/${fileName}`,
      focalX: 0.5,
      focalY: 0.5,
      credit: `VerseWall plain color (${preset.name})`,
      demo: false,
    });
  }

  writeFileSync(
    join(releaseDir, 'backgrounds.json'),
    JSON.stringify({ version: 1, backgrounds: entries }, null, 2),
    'utf8',
  );
  console.log(`Generated ${entries.length} plain color 6000x4000 backgrounds in ${imagesDir}`);
}

const isDirectRun =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]).toLowerCase() === resolve(__filename).toLowerCase();

if (isDirectRun) {
  void makeReleaseBackgrounds();
}

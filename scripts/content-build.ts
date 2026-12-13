import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import sharp from 'sharp';
import type { BuiltBackground, BuiltContentBundle, BuiltItem } from '../src/shared/contentSchema';
import { pickSuggestedTextColor } from '../src/shared/contrast';
import type { DependencyLicenseEntry } from '../src/shared/ipc';
import { validateContentSet, type ContentSetName } from './content-validate';

function sha256Utf8(text: string): string {
  return createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
}

/**
 * Computes average relative luminance of the centered text region of an image
 * and returns '#FFFFFF' or '#111111' for highest WCAG contrast.
 */
export async function computeSuggestedTextColorFromFile(
  imagePath: string,
): Promise<'#FFFFFF' | '#111111'> {
  const img = sharp(imagePath).rotate();
  const meta = await img.metadata();
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  if (width <= 0 || height <= 0) {
    return '#FFFFFF';
  }

  // Center 50% x 50% region behind the centered text block.
  const cropW = Math.max(1, Math.round(width * 0.5));
  const cropH = Math.max(1, Math.round(height * 0.5));
  const left = Math.max(0, Math.floor((width - cropW) / 2));
  const top = Math.max(0, Math.floor((height - cropH) / 2));

  const { data } = await img
    .extract({ left, top, width: cropW, height: cropH })
    .resize(1, 1, { kernel: 'cubic' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const r = data[0] ?? 0;
  const g = data[1] ?? 0;
  const b = data[2] ?? 0;
  return pickSuggestedTextColor({ r, g, b });
}

export async function buildContentBundle(options?: {
  repoRoot?: string;
  contentSet?: ContentSetName;
}): Promise<BuiltContentBundle> {
  const repoRoot = options?.repoRoot ?? process.cwd();
  const report = await validateContentSet({
    repoRoot,
    contentSet: options?.contentSet,
  });

  if (!report.ok || !report.itemsData || !report.backgroundsData) {
    throw new Error(
      `Content validation failed for set "${report.set}":\n${report.errors.map((e) => `  - ${e}`).join('\n')}`,
    );
  }

  for (const w of report.warnings) {
    console.warn(`WARNING: ${w}`);
  }

  const resourcesDir = resolve(repoRoot, 'resources');
  const backgroundsOutDir = join(resourcesDir, 'backgrounds');
  rmSync(backgroundsOutDir, { recursive: true, force: true });
  mkdirSync(backgroundsOutDir, { recursive: true });

  const imageMap = new Map(report.images.map((img) => [img.id, img]));

  const builtItems: BuiltItem[] = report.itemsData.items.map((item) => ({
    ...item,
    hashes: {
      arabic: sha256Utf8(item.arabic),
      english: sha256Utf8(item.english),
      reference: sha256Utf8(item.reference),
      source: sha256Utf8(item.source),
    },
  }));

  const usedFilenames = new Set<string>();
  const builtBackgrounds: BuiltBackground[] = [];

  for (const bg of report.backgroundsData.backgrounds) {
    const imgInfo = imageMap.get(bg.id);
    if (!imgInfo) {
      throw new Error(`Missing inspected image metadata for background "${bg.id}"`);
    }

    let outFileName = basename(bg.file);
    if (usedFilenames.has(outFileName.toLowerCase())) {
      outFileName = `${bg.id}-${outFileName}`;
    }
    usedFilenames.add(outFileName.toLowerCase());

    const destPath = join(backgroundsOutDir, outFileName);
    copyFileSync(imgInfo.absPath, destPath);
    const suggestedTextColor = await computeSuggestedTextColorFromFile(destPath);

    builtBackgrounds.push({
      id: bg.id,
      file: `backgrounds/${outFileName}`,
      width: imgInfo.width,
      height: imgInfo.height,
      focalX: bg.focalX,
      focalY: bg.focalY,
      credit: bg.credit,
      suggestedTextColor,
      demo: bg.demo,
    });
  }

  const bundle: BuiltContentBundle = {
    version: 1,
    set: report.set,
    builtAt: new Date().toISOString(),
    sources: report.itemsData.sources,
    items: builtItems,
    backgrounds: builtBackgrounds,
  };

  writeFileSync(join(resourcesDir, 'content.json'), JSON.stringify(bundle, null, 2), 'utf8');

  // Generate open-source dependency license summary for About screen (section 6.5).
  const pkgJsonPath = resolve(repoRoot, 'package.json');
  const licenses: DependencyLicenseEntry[] = [];
  if (existsSync(pkgJsonPath)) {
    const pkg = JSON.parse(readFileSync(pkgJsonPath, 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const depNames = Object.keys({ ...(pkg.dependencies ?? {}) }).sort();
    for (const depName of depNames) {
      const depPkgPath = resolve(repoRoot, 'node_modules', depName, 'package.json');
      if (!existsSync(depPkgPath)) continue;
      const depPkg = JSON.parse(readFileSync(depPkgPath, 'utf8')) as {
        name?: string;
        version?: string;
        license?: string | { type?: string };
      };
      const licenseText =
        typeof depPkg.license === 'string'
          ? depPkg.license
          : (depPkg.license?.type ?? 'See package');
      licenses.push({
        name: depPkg.name ?? depName,
        version: depPkg.version ?? '',
        license: licenseText,
      });
    }
    // Include core runtime frameworks (Electron, React, Chromium) in About notices.
    const runtimePkgs = ['electron', 'react', 'react-dom'];
    for (const rName of runtimePkgs) {
      const rPath = resolve(repoRoot, 'node_modules', rName, 'package.json');
      if (!existsSync(rPath)) continue;
      const rPkg = JSON.parse(readFileSync(rPath, 'utf8')) as {
        name?: string;
        version?: string;
        license?: string;
      };
      licenses.push({
        name: rPkg.name ?? rName,
        version: rPkg.version ?? '',
        license: rPkg.license ?? 'MIT',
      });
    }
  }
  writeFileSync(join(resourcesDir, 'licenses.json'), JSON.stringify(licenses, null, 2), 'utf8');

  return bundle;
}

async function main(): Promise<void> {
  const bundle = await buildContentBundle();
  console.log(
    `Built resources/content.json (${bundle.set}): ${bundle.items.length} items, ${bundle.backgrounds.length} backgrounds`,
  );
}

const isDirectRun =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]).toLowerCase() === resolve(__filename).toLowerCase();

if (isDirectRun) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  });
}

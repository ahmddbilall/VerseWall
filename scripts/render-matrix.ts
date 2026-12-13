import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import sharp from 'sharp';
import type { BuiltContentBundle } from '../src/shared/contentSchema';

const MATRIX_RESOLUTIONS: readonly [number, number][] = [
  [1366, 768],
  [1920, 1080],
  [2560, 1440],
  [3840, 2160],
  [2560, 1080],
  [3440, 1440],
  [5120, 1440],
  [1080, 1920],
  [2160, 3840],
];

const ELECTRON_RUNNER_TS = `
import { app } from 'electron';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { RenderHost } from '${resolve('src/main/renderHost.ts').replace(/\\/g, '/')}';
import { DEFAULT_TEXT_STYLE } from '${resolve('src/shared/types.ts').replace(/\\/g, '/')}';

const configPath = process.env['VERSEWALL_MATRIX_CONFIG'];
if (!configPath) throw new Error('Missing VERSEWALL_MATRIX_CONFIG');
const config = JSON.parse(readFileSync(configPath, 'utf8'));

app.setPath('userData', join(config.outDir, '..', 'matrix-electron-profile'));

app.whenReady().then(async () => {
  const host = new RenderHost({
    preloadPath: resolve(config.repoRoot, 'out/preload/renderHost.js'),
    renderHtmlPath: resolve(config.repoRoot, 'out/renderer/render-host.html'),
    fontsDir: resolve(config.repoRoot, 'assets/fonts'),
  });

  const results = [];
  let failures = 0;

  try {
    mkdirSync(config.outDir, { recursive: true });

    for (const job of config.jobs) {
      const t0 = performance.now();
      const res = await host.render({
        width: job.width,
        height: job.height,
        backgroundPath: job.backgroundPath,
        focalX: job.focalX,
        focalY: job.focalY,
        zoom: 1,
        verse: job.verse,
        style: DEFAULT_TEXT_STYLE,
      });
      const ms = performance.now() - t0;

      const { blockBounds, safeBounds, fitFactor } = res.layout;
      const centerDx = Math.abs(blockBounds.centerX - job.width * job.focalX);
      const centerDy = Math.abs(blockBounds.centerY - job.height * job.focalY);
      const centeredOk = centerDx <= job.width * 0.01 && centerDy <= job.height * 0.01;
      const safeOk =
        blockBounds.left >= safeBounds.left - 1 &&
        blockBounds.top >= safeBounds.top - 1 &&
        blockBounds.right <= safeBounds.left + safeBounds.width + 1 &&
        blockBounds.bottom <= safeBounds.top + safeBounds.height + 1 &&
        blockBounds.left >= 0 &&
        blockBounds.top >= 0 &&
        blockBounds.right <= job.width &&
        blockBounds.bottom <= job.height;

      const outFile = join(config.outDir, job.fileName);
      writeFileSync(outFile, Buffer.from(res.pngBytes));

      if (!centeredOk || !safeOk) {
        failures += 1;
        console.error('ASSERT_FAIL:', job.fileName, { centeredOk, safeOk, blockBounds, safeBounds });
      }

      results.push({
        fileName: job.fileName,
        width: job.width,
        height: job.height,
        ms: Number(ms.toFixed(1)),
        fitFactor,
        centeredOk,
        safeOk,
        contrastMin: Number(res.contrast.minRatio.toFixed(2)),
      });
    }
  } finally {
    host.destroy();
  }

  writeFileSync(config.reportPath, JSON.stringify({ failures, results }, null, 2));
  app.exit(failures > 0 ? 1 : 0);
});
`;

async function compareImages(
  actualPath: string,
  goldenPath: string,
): Promise<{ ok: boolean; meanDiff: number; maxDiff: number; mismatchPct: number }> {
  const actual = await sharp(actualPath).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const golden = await sharp(goldenPath).ensureAlpha().raw().toBuffer({ resolveWithObject: true });

  if (actual.info.width !== golden.info.width || actual.info.height !== golden.info.height) {
    return { ok: false, meanDiff: 255, maxDiff: 255, mismatchPct: 100 };
  }

  const len = actual.data.length;
  let sumDiff = 0;
  let maxDiff = 0;
  let mismatchPixels = 0;
  const totalPixels = actual.info.width * actual.info.height;

  for (let i = 0; i < len; i += 4) {
    const dr = Math.abs((actual.data[i] ?? 0) - (golden.data[i] ?? 0));
    const dg = Math.abs((actual.data[i + 1] ?? 0) - (golden.data[i + 1] ?? 0));
    const db = Math.abs((actual.data[i + 2] ?? 0) - (golden.data[i + 2] ?? 0));
    const pxMax = Math.max(dr, dg, db);
    sumDiff += (dr + dg + db) / 3;
    if (pxMax > maxDiff) maxDiff = pxMax;
    if (pxMax > 2) mismatchPixels += 1;
  }

  const meanDiff = sumDiff / totalPixels;
  const mismatchPct = (mismatchPixels / totalPixels) * 100;
  const ok = meanDiff < 0.5 && mismatchPct < 0.5;
  return { ok, meanDiff, maxDiff, mismatchPct };
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  const updateGolden = args.has('--update-golden');
  const goldenOnly = args.has('--golden');

  const repoRoot = process.cwd();
  const contentPath = resolve(repoRoot, 'resources', 'content.json');
  if (!existsSync(contentPath)) {
    throw new Error('resources/content.json not found. Run `npm run content:build` first.');
  }

  const bundle = JSON.parse(readFileSync(contentPath, 'utf8')) as BuiltContentBundle;
  if (bundle.items.length === 0 || bundle.backgrounds.length === 0) {
    throw new Error('Content bundle has no items or backgrounds.');
  }

  // Pick shortest and longest items deterministically.
  const sortedItems = [...bundle.items].sort(
    (a, b) => a.arabic.length + a.english.length - (b.arabic.length + b.english.length),
  );
  const shortVerse = sortedItems[0]!;
  const longVerse = sortedItems[sortedItems.length - 1]!;

  const sourceMap = new Map(bundle.sources.map((s) => [s.key, s.text]));

  const outDir = resolve(repoRoot, 'test-results', 'render-matrix');
  const goldenDir = resolve(repoRoot, 'test', 'golden');
  mkdirSync(outDir, { recursive: true });
  mkdirSync(goldenDir, { recursive: true });

  const jobs: {
    fileName: string;
    width: number;
    height: number;
    backgroundPath: string;
    focalX: number;
    focalY: number;
    verse: {
      arabic: string;
      english: string;
      reference: string;
      translatorCredit: string | null;
    };
    goldenKey?: string;
  }[] = [];

  const firstBg = bundle.backgrounds[0]!;
  const secondBg = bundle.backgrounds[1] ?? firstBg;

  const goldenCases = [
    {
      bgId: firstBg.id,
      verseId: shortVerse.id,
      w: 1920,
      h: 1080,
      goldenName: 'golden-dark-short-1080p.png',
    },
    {
      bgId: firstBg.id,
      verseId: longVerse.id,
      w: 3440,
      h: 1440,
      goldenName: 'golden-dark-long-3440x1440.png',
    },
    {
      bgId: secondBg.id,
      verseId: longVerse.id,
      w: 1080,
      h: 1920,
      goldenName: 'golden-light-long-1080x1920.png',
    },
  ];

  for (const bg of bundle.backgrounds) {
    for (const [label, verse] of [
      ['short', shortVerse],
      ['long', longVerse],
    ] as const) {
      for (const [w, h] of MATRIX_RESOLUTIONS) {
        const goldenMatch = goldenCases.find(
          (g) => g.bgId === bg.id && g.verseId === verse.id && g.w === w && g.h === h,
        );
        if (goldenOnly && !goldenMatch) continue;
        jobs.push({
          fileName: `${bg.id}__${label}__${w}x${h}.png`,
          width: w,
          height: h,
          backgroundPath: resolve(repoRoot, 'resources', bg.file),
          focalX: bg.focalX,
          focalY: bg.focalY,
          verse: {
            arabic: verse.arabic,
            english: verse.english,
            reference: verse.reference,
            translatorCredit: sourceMap.get(verse.source) ?? null,
          },
          goldenKey: goldenMatch?.goldenName,
        });
      }
    }
  }

  const runnerEntryTs = resolve(repoRoot, 'test-results', 'matrix-runner.ts');
  const runnerBundleCjs = resolve(repoRoot, 'test-results', 'matrix-runner.cjs');
  const configPath = resolve(repoRoot, 'test-results', 'matrix-config.json');
  const reportPath = resolve(repoRoot, 'test-results', 'matrix-report.json');

  writeFileSync(runnerEntryTs, ELECTRON_RUNNER_TS, 'utf8');
  writeFileSync(
    configPath,
    JSON.stringify({ repoRoot, outDir, reportPath, jobs }, null, 2),
    'utf8',
  );

  await build({
    entryPoints: [runnerEntryTs],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: runnerBundleCjs,
    external: ['electron'],
  });

  const electronExe = resolve(repoRoot, 'node_modules', 'electron', 'dist', 'electron.exe');
  const cleanEnv: NodeJS.ProcessEnv = { ...process.env, VERSEWALL_MATRIX_CONFIG: configPath };
  delete cleanEnv['ELECTRON_RUN_AS_NODE'];

  execFileSync(electronExe, [runnerBundleCjs], {
    env: cleanEnv,
    stdio: 'inherit',
  });

  rmSync(runnerEntryTs, { force: true });
  rmSync(runnerBundleCjs, { force: true });

  const report = JSON.parse(readFileSync(reportPath, 'utf8')) as {
    failures: number;
    results: {
      fileName: string;
      width: number;
      height: number;
      ms: number;
      fitFactor: number;
      centeredOk: boolean;
      safeOk: boolean;
      contrastMin: number;
    }[];
  };

  console.log(`Rendered ${report.results.length} matrix images (failures=${report.failures}).`);
  const times4k = report.results.filter((r) => r.width === 3840 && r.height === 2160);
  if (times4k.length > 0) {
    console.log(`4K render timings: ${times4k.map((t) => `${t.fileName}=${t.ms}ms`).join(', ')}`);
  }

  if (report.failures > 0) {
    throw new Error(`${report.failures} render matrix assertions failed.`);
  }

  // Handle golden image generation or verification (demo set baseline).
  let goldenFailures = 0;
  if (bundle.set === 'demo' && (updateGolden || args.has('--golden'))) {
    for (const job of jobs) {
      if (!job.goldenKey) continue;
      const actualPath = join(outDir, job.fileName);
      const goldenPath = join(goldenDir, job.goldenKey);

      if (updateGolden) {
        writeFileSync(goldenPath, readFileSync(actualPath));
        console.log(`Updated golden image: ${job.goldenKey}`);
      } else if (existsSync(goldenPath)) {
        const cmp = await compareImages(actualPath, goldenPath);
        console.log(
          `Golden check ${job.goldenKey}: ok=${cmp.ok}, meanDiff=${cmp.meanDiff.toFixed(4)}, mismatch=${cmp.mismatchPct.toFixed(4)}%`,
        );
        if (!cmp.ok) {
          goldenFailures += 1;
        }
      }
    }
  }

  if (goldenFailures > 0) {
    throw new Error(`${goldenFailures} golden image checks failed.`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});

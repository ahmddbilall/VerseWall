import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import asar from '@electron/asar';

interface PackageJson {
  version: string;
  build: { appx: { identityName: string; publisher: string } };
}

interface ContentJson {
  set?: string;
  backgrounds?: { id?: string; file?: string }[];
}

const REQUIRED_ASAR_FILES = [
  'resources/licenses.json',
  'assets/fonts/AmiriQuran-Regular.ttf',
  'assets/fonts/PlusJakartaSans-Variable.ttf',
  'assets/fonts/ScheherazadeNew-Regular.ttf',
  'out/main/index.js',
  'out/preload/index.js',
  'out/preload/renderHost.js',
  'out/renderer/index.html',
  'out/renderer/render-host.html',
];

function safeDecode(name: string): string {
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

function tarExe(): string {
  const systemTar = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'tar.exe');
  return existsSync(systemTar) ? systemTar : 'tar';
}

function sizeOf(path: string): number {
  return existsSync(path) ? statSync(path).size : -1;
}

function xmlAttr(xml: string, element: string, attr: string): string | null {
  const tag = new RegExp(`<${element}\\b[^>]*>`).exec(xml)?.[0];
  if (!tag) return null;
  return new RegExp(`\\b${attr}="([^"]*)"`).exec(tag)?.[1] ?? null;
}

function listAppx(appxPath: string): Map<string, string> {
  // Entry names may be percent-encoded ("%40img"); map decoded -> raw.
  const out = execFileSync(tarExe(), ['-tf', appxPath], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  const map = new Map<string, string>();
  for (const raw of out.split(/\r?\n/)) {
    if (raw) map.set(safeDecode(raw), raw);
  }
  return map;
}

export function verifyPackage(appxPath: string, repoRoot: string): string[] {
  const problems: string[] = [];
  const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as PackageJson;
  const expectedContentSet = process.env['CONTENT_SET'] || 'release';

  if (!existsSync(appxPath)) return [`Artifact not found: ${appxPath}`];

  const entries = listAppx(appxPath);
  const wantedPrefixes = ['app/resources/', 'AppxManifest.xml'];
  const toExtract = [...entries.entries()]
    .filter(([decoded]) => wantedPrefixes.some((p) => decoded.startsWith(p)))
    .filter(([decoded]) => {
      if (!decoded.startsWith('app/resources/app.asar.unpacked/')) return true;
      return /\/(@img\/sharp-win32-x64|better-sqlite3\/prebuilds)\//.test(decoded);
    })
    .map(([, raw]) => raw);

  const work = mkdtempSync(join(tmpdir(), 'versewall-verify-'));
  try {
    const listFile = join(work, 'files.txt');
    writeFileSync(listFile, toExtract.join('\n'));
    execFileSync(tarExe(), ['-xf', appxPath, '-C', work, '-T', listFile], {
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    // tar extracts into `work`; the pieces we want live under work/app and work/AppxManifest.xml.
    const root = work;
    const resources = join(root, 'app', 'resources');

    // 1. Top-level resources
    for (const name of ['app.asar', 'wallpaper-helper.exe', 'icon.png']) {
      const size = sizeOf(join(resources, name));
      if (size < 0) problems.push(`Missing from package: app/resources/${name}`);
      else if (size === 0) problems.push(`Empty file in package: app/resources/${name}`);
    }

    // 2. app.asar contents
    const asarPath = join(resources, 'app.asar');
    if (sizeOf(asarPath) > 0) {
      const inAsar = new Set(
        asar
          .listPackage(asarPath, { isPack: false })
          .map((p) => p.replace(/\\/g, '/').replace(/^\//, '')),
      );
      const asarSize = (rel: string): number => {
        try {
          return asar.extractFile(asarPath, rel.split('/').join(sep)).length;
        } catch {
          return -1;
        }
      };

      for (const rel of REQUIRED_ASAR_FILES) {
        const size = inAsar.has(rel) ? asarSize(rel) : -1;
        if (size < 0) problems.push(`Missing from app.asar: ${rel}`);
        else if (size === 0) problems.push(`Empty file in app.asar: ${rel}`);
      }

      if (!inAsar.has('resources/content.json')) {
        problems.push('Missing from app.asar: resources/content.json');
      } else {
        let content: ContentJson | null = null;
        try {
          content = JSON.parse(
            asar.extractFile(asarPath, join('resources', 'content.json')).toString('utf8'),
          ) as ContentJson;
        } catch (err) {
          problems.push(
            `resources/content.json in app.asar does not parse: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
        if (content) {
          if (content.set !== expectedContentSet) {
            problems.push(
              `content.json set is "${String(content.set)}", expected "${expectedContentSet}"`,
            );
          }
          const backgrounds = content.backgrounds ?? [];
          if (backgrounds.length === 0) problems.push('content.json lists no backgrounds');
          for (const bg of backgrounds) {
            const file = bg.file;
            if (!file) {
              problems.push(`content.json background ${bg.id ?? '?'} has no file`);
              continue;
            }
            const rel = `resources/${file}`;
            const packed = inAsar.has(rel) ? asarSize(rel) : -1;
            if (packed < 0) {
              problems.push(`Background missing from app.asar: ${rel}`);
              continue;
            }
            if (packed === 0) problems.push(`Background is empty in app.asar: ${rel}`);
            const local = sizeOf(join(repoRoot, 'resources', file));
            if (local < 0) problems.push(`Local source for background missing: resources/${file}`);
            else if (local !== packed) {
              problems.push(
                `Background size mismatch for ${rel}: package ${packed} bytes, local ${local} bytes`,
              );
            }
          }
        }
      }
    }

    // 3. Native binaries must be unpacked
    const unpacked = join(resources, 'app.asar.unpacked', 'node_modules');
    const sqlite = join(unpacked, 'better-sqlite3', 'prebuilds', 'win32-x64.node');
    if (sizeOf(sqlite) <= 0) {
      problems.push('Missing/empty unpacked: better-sqlite3/prebuilds/win32-x64.node');
    }
    const sharpLib = join(
      unpacked,
      existsSync(join(unpacked, '%40img')) ? '%40img' : '@img',
      'sharp-win32-x64',
      'lib',
    );
    const sharpFiles = [...entries.keys()]
      .filter((p) =>
        p.startsWith('app/resources/app.asar.unpacked/node_modules/@img/sharp-win32-x64/lib/'),
      )
      .map((p) => p.slice(p.lastIndexOf('/') + 1));
    const sharpNode = sharpFiles.filter((f) => /^sharp-win32-x64.*\.node$/.test(f));
    const vipsDlls = sharpFiles.filter((f) => /^libvips.*\.dll$/.test(f));
    if (sharpNode.length === 0)
      problems.push('Missing unpacked: @img/sharp-win32-x64 sharp-*.node');
    if (vipsDlls.length < 2) {
      problems.push(`Expected at least 2 unpacked libvips DLLs, found ${vipsDlls.length}`);
    }
    for (const f of [...sharpNode, ...vipsDlls]) {
      if (sizeOf(join(sharpLib, f)) <= 0) problems.push(`Empty unpacked sharp file: ${f}`);
    }

    // 4. Manifest
    const manifestPath = join(root, 'AppxManifest.xml');
    if (!existsSync(manifestPath)) {
      problems.push('Missing from package: AppxManifest.xml');
    } else {
      const xml = readFileSync(manifestPath, 'utf8');
      const checks: [string, string | null, string][] = [
        ['Identity Version', xmlAttr(xml, 'Identity', 'Version'), `${pkg.version}.0`],
        ['Identity Name', xmlAttr(xml, 'Identity', 'Name'), pkg.build.appx.identityName],
        ['Identity Publisher', xmlAttr(xml, 'Identity', 'Publisher'), pkg.build.appx.publisher],
      ];
      for (const [label, actual, expected] of checks) {
        if (actual !== expected) {
          problems.push(`AppxManifest ${label} is "${String(actual)}", expected "${expected}"`);
        }
      }
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  return problems;
}

function main(): void {
  const repoRoot = process.cwd();
  const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as PackageJson;
  const appxPath = resolve(
    process.argv[2] ?? join(repoRoot, 'dist', `VerseWall ${pkg.version}.appx`),
  );
  console.log(`Verifying ${appxPath} ...`);
  const problems = verifyPackage(appxPath, repoRoot);
  if (problems.length > 0) {
    console.error(`\nPackage verification FAILED with ${problems.length} problem(s):`);
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  const sizeMb = (statSync(appxPath).size / 1024 / 1024).toFixed(1);
  console.log(
    `Package verification passed: ${appxPath} (${sizeMb} MB), version ${pkg.version}.0, asar content, backgrounds, fonts, and native binaries all present.`,
  );
}

main();

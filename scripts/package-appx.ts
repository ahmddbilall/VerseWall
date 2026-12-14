import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

function findLatestWindowsKitBin(): string | null {
  const kitsBase = 'C:\\Program Files (x86)\\Windows Kits\\10\\bin';
  if (!existsSync(kitsBase)) return null;
  const versions = readdirSync(kitsBase)
    .filter((d) => /^\d+\.\d+\.\d+\.\d+$/.test(d))
    .sort()
    .reverse();
  for (const v of versions) {
    const x64 = join(kitsBase, v, 'x64');
    if (existsSync(join(x64, 'makeappx.exe')) && existsSync(join(x64, 'signtool.exe'))) {
      return x64;
    }
  }
  return null;
}

function main(): void {
  const repoRoot = process.cwd();
  const contentSet = process.env['CONTENT_SET'] || 'release';
  const env: NodeJS.ProcessEnv = { ...process.env, CONTENT_SET: contentSet };
  const requiredFiles = [
    resolve(repoRoot, 'native', 'wallpaper-helper', 'bin', 'wallpaper-helper.exe'),
    resolve(repoRoot, 'packaging', 'icon.ico'),
    resolve(repoRoot, 'packaging', 'icon.png'),
    resolve(repoRoot, 'assets', 'fonts', 'AmiriQuran-Regular.ttf'),
    resolve(repoRoot, 'assets', 'fonts', 'PlusJakartaSans-Variable.ttf'),
    resolve(repoRoot, 'assets', 'fonts', 'ScheherazadeNew-Regular.ttf'),
  ];
  const missingFiles = requiredFiles.filter((file) => !existsSync(file));
  if (missingFiles.length > 0) {
    throw new Error(
      `Missing required AppX build files:\n${missingFiles.map((file) => `  - ${file}`).join('\n')}\nRun npm run build:helper and restore the missing assets before packaging.`,
    );
  }

  const kitPath = findLatestWindowsKitBin();
  if (kitPath) {
    env['ELECTRON_BUILDER_WINDOWS_KITS_PATH'] = kitPath;
    env['SIGNTOOL_PATH'] = join(kitPath, 'signtool.exe');
  }

  const localRcedit = resolve(repoRoot, 'test-results', 'eb-rcedit');
  if (existsSync(join(localRcedit, 'rcedit-x64.exe'))) {
    env['ELECTRON_BUILDER_RCEDIT_PATH'] = localRcedit;
  }
  if (!env['ELECTRON_BUILDER_CACHE']) {
    env['ELECTRON_BUILDER_CACHE'] = resolve(repoRoot, 'test-results', 'eb-cache');
  }

  const tsxCli = resolve(repoRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const electronViteCli = resolve(
    repoRoot,
    'node_modules',
    'electron-vite',
    'bin',
    'electron-vite.js',
  );
  const electronBuilderCli = resolve(repoRoot, 'node_modules', 'electron-builder', 'cli.js');

  console.log(`Packaging VerseWall AppX/MSIX with CONTENT_SET=${contentSet}...`);
  execFileSync(process.execPath, [tsxCli, resolve(repoRoot, 'scripts', 'content-build.ts')], {
    env,
    stdio: 'inherit',
  });
  execFileSync(process.execPath, [electronViteCli, 'build'], {
    env,
    stdio: 'inherit',
  });
  execFileSync(process.execPath, [electronBuilderCli, '--win', 'appx'], {
    env,
    stdio: 'inherit',
  });
}

main();

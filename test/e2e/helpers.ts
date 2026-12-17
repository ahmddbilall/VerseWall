import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export interface FakeMonitor {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export const SINGLE_MONITOR: FakeMonitor[] = [
  { id: 'FAKE-1', x: 0, y: 0, width: 1920, height: 1080 },
];

/** A 4K screen, a 1080p screen to its right (offset down) and a portrait screen to its left. */
export const THREE_MONITORS: FakeMonitor[] = [
  { id: 'FAKE-4K', x: 0, y: 0, width: 3840, height: 2160 },
  { id: 'FAKE-HD', x: 3840, y: 432, width: 1920, height: 1080 },
  { id: 'FAKE-PORTRAIT', x: -1080, y: 0, width: 1080, height: 1920 },
];

export interface LaunchedApp {
  app: ElectronApplication;
  win: Page;
  tempDir: string;
  profileDir: string;
  cleanup: () => Promise<void>;
}

/**
 * Launches the built app with a temporary profile and simulated screens. The fake helper keeps
 * wallpapers in memory, so the real desktop wallpaper is never touched.
 */
export async function launchWithFakeMonitors(monitors: FakeMonitor[]): Promise<LaunchedApp> {
  const tempDir = mkdtempSync(join(tmpdir(), 'versewall-e2e-'));
  const profileDir = join(tempDir, 'profile');

  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v;
  }
  env['VERSEWALL_SKIP_INITIAL_ROTATION'] = '1';
  env['VERSEWALL_DISABLE_LOGIN_ITEM'] = '1';
  env['VERSEWALL_FAKE_MONITORS'] = JSON.stringify(monitors);

  const app = await electron.launch({
    args: [resolve(process.cwd()), `--user-data-dir=${profileDir}`],
    env,
  });
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  return {
    app,
    win,
    tempDir,
    profileDir,
    cleanup: async () => {
      await app.close();
      rmSync(tempDir, { recursive: true, force: true });
    },
  };
}

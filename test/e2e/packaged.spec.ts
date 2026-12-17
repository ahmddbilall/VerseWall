import { _electron as electron, expect, test } from '@playwright/test';
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const packagedExe = resolve(process.cwd(), 'dist', 'win-unpacked', 'VerseWall.exe');

test.skip(
  !existsSync(packagedExe),
  `dist/win-unpacked/VerseWall.exe not found; run npm run package:appx first (${packagedExe})`,
);

test('packaged build starts on a clean profile and shows built-in backgrounds', async () => {
  test.setTimeout(90_000);
  const tempDir = mkdtempSync(join(tmpdir(), 'versewall-packaged-'));
  const profileDir = join(tempDir, 'profile');

  const cleanEnv: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') {
      cleanEnv[k] = v;
    }
  }
  cleanEnv['VERSEWALL_SKIP_INITIAL_ROTATION'] = '1';
  cleanEnv['VERSEWALL_DISABLE_LOGIN_ITEM'] = '1';

  // Fresh profile: no cached thumbnails, exactly like a first run on another PC.
  const app = await electron.launch({
    executablePath: packagedExe,
    args: [`--user-data-dir=${profileDir}`],
    env: cleanEnv,
  });

  let exited = false;
  app.process().once('exit', () => {
    exited = true;
  });

  try {
    const win = await app.firstWindow();
    await win.waitForLoadState('domcontentloaded');

    // Wait until either the Now page or the in-app "couldn't start" screen is shown.
    const nowHeading = win.getByRole('heading', { name: 'Now' });
    const startFailure = win.getByRole('heading', { name: /couldn.t start/i });
    await expect(nowHeading.or(startFailure).first()).toBeVisible({ timeout: 30_000 });
    if (await startFailure.isVisible()) {
      const detail = await win.getByRole('alert').innerText();
      throw new Error(`Packaged app showed its "couldn't start" screen:\n${detail}`);
    }
    expect(exited, 'VerseWall exited (native "could not start" dialog)').toBe(false);
    await expect(nowHeading).toBeVisible();

    await expect(win.getByTestId('live-preview-img').first()).toBeVisible({ timeout: 30_000 });

    await win.getByRole('button', { name: 'Backgrounds' }).click();
    await win.getByRole('tab', { name: 'Built-in images' }).click();
    const images = win.locator('.bg-grid .bg-card img');
    await expect(images).toHaveCount(10, { timeout: 30_000 });
    for (let i = 0; i < 10; i += 1) {
      const image = images.nth(i);
      await expect
        .poll(
          () => image.evaluate((el) => (el as unknown as { naturalWidth: number }).naturalWidth),
          {
            message: `built-in image #${i + 1} should decode`,
            timeout: 15_000,
          },
        )
        .toBeGreaterThan(0);
    }

    const thumbnailsDir = join(profileDir, 'thumbnails');
    const thumbnails = existsSync(thumbnailsDir)
      ? readdirSync(thumbnailsDir).filter((f) => statSync(join(thumbnailsDir, f)).size > 0)
      : [];
    expect(thumbnails.length, `thumbnails written to ${thumbnailsDir}`).toBeGreaterThanOrEqual(10);
  } finally {
    await app.close().catch(() => undefined);
    rmSync(tempDir, { recursive: true, force: true });
  }
});

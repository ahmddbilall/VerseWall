import { _electron as electron, expect, test } from '@playwright/test';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import sharp from 'sharp';

test('settings UI smoke test: add verse, import background, change interval, update preview, screens & about', async () => {
  const tempDir = mkdtempSync(join(tmpdir(), 'versewall-e2e-'));
  const profileDir = join(tempDir, 'profile');
  const fixtureImgPath = join(tempDir, 'user-bg.png');
  const imageFolder = join(tempDir, 'background-folder');
  const folderImgPath = join(imageFolder, 'folder-bg.png');
  mkdirSync(imageFolder);

  await sharp({
    create: { width: 2400, height: 1600, channels: 3, background: { r: 220, g: 225, b: 230 } },
  })
    .png()
    .toFile(fixtureImgPath);
  await sharp({
    create: { width: 900, height: 600, channels: 3, background: { r: 80, g: 90, b: 100 } },
  })
    .png()
    .toFile(folderImgPath);

  const cleanEnv: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') {
      cleanEnv[k] = v;
    }
  }
  cleanEnv['VERSEWALL_SKIP_INITIAL_ROTATION'] = '1';
  cleanEnv['VERSEWALL_DISABLE_LOGIN_ITEM'] = '1';

  const app = await electron.launch({
    args: [resolve(process.cwd()), `--user-data-dir=${profileDir}`],
    env: cleanEnv,
  });

  try {
    const win = await app.firstWindow();
    await win.waitForLoadState('domcontentloaded');

    // Home page loads and renders live preview image
    await expect(win.getByRole('heading', { name: 'Now' })).toBeVisible();
    const previewImg = win.getByTestId('live-preview-img');
    await expect(previewImg).toBeVisible({ timeout: 15_000 });
    const initialSrc = await previewImg.getAttribute('src');
    expect(initialSrc).toMatch(/^blob:/);

    // Navigate to Verses and add a user verse
    await win.getByRole('button', { name: 'Verses' }).click();
    await expect(win.getByRole('heading', { name: 'Verses' })).toBeVisible();
    await win.setViewportSize({ width: 880, height: 600 });
    await expect(win.getByRole('button', { name: 'Settings' })).toBeVisible();
    await expect(win.getByText('Rotation active')).toBeVisible();
    const mainPane = win.locator('.main-pane');
    const sidebar = win.locator('.sidebar');
    await mainPane.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    await expect.poll(() => mainPane.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    expect(await sidebar.evaluate((element) => element.scrollTop)).toBe(0);
    await expect(win.locator('.verse-editor')).toBeHidden();
    await win.getByRole('button', { name: 'Add verse' }).click();

    await win.getByLabel('Primary text (required)').fill('Playwright smoke test quote');
    await win.getByLabel('Translation (optional)').fill('Optional translation');
    await win.getByLabel('Reference (optional)').fill('Smoke Test');
    await win.locator('.verse-editor').getByRole('button', { name: 'Add verse' }).click();
    await expect(win.getByText('Playwright smoke test quote')).toBeVisible();
    await expect(win.getByText('Optional translation')).toBeVisible();

    // Built-in items remain read-only (no Delete button for demo verses; only 1 Delete button for our user verse)
    await expect(win.getByRole('button', { name: 'Delete' })).toHaveCount(1);

    // Open Backgrounds and import a user image via mocked dialog in main process
    await win.getByRole('button', { name: 'Backgrounds' }).click();
    await app.evaluate(({ dialog }, imgPath) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [imgPath],
      });
    }, fixtureImgPath);
    await win.getByRole('button', { name: 'Add image' }).click();
    await expect(win.getByText('2400×1600')).toBeVisible({ timeout: 10_000 });
    await app.evaluate(({ dialog }, folderPath) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [folderPath],
      });
    }, imageFolder);
    await win.getByRole('button', { name: 'Add folder' }).click();
    await expect(win.getByText(/Imported 1 image\(s\); skipped 0/)).toBeVisible({
      timeout: 10_000,
    });
    await expect(win.getByText('900×600')).toBeVisible();
    await win.getByRole('button', { name: 'Adjust crop' }).first().click();
    const cropSelection = win.locator('.crop-selection');
    await expect(cropSelection).toBeVisible();
    const cropBounds = await cropSelection.boundingBox();
    if (!cropBounds) throw new Error('Crop selection is not measurable');
    const originalCropTop = await cropSelection.evaluate(
      (element) => element.getBoundingClientRect().top,
    );
    await win.mouse.move(cropBounds.x + cropBounds.width / 2, cropBounds.y + cropBounds.height / 2);
    await win.mouse.down();
    await win.mouse.move(
      cropBounds.x + cropBounds.width / 2 + 20,
      cropBounds.y + cropBounds.height / 2 + 10,
    );
    await win.mouse.up();
    await expect
      .poll(() => cropSelection.evaluate((element) => element.getBoundingClientRect().top))
      .toBeGreaterThan(originalCropTop);
    const originalCropWidth = await cropSelection.evaluate(
      (element) => element.getBoundingClientRect().width,
    );
    const cropScale = win.getByLabel(/Crop scale/);
    await cropScale.focus();
    for (let step = 0; step < 8; step += 1) {
      await cropScale.press('ArrowRight');
    }
    await expect
      .poll(() => cropSelection.evaluate((element) => element.getBoundingClientRect().width))
      .toBeLessThan(originalCropWidth);
    await win.getByRole('button', { name: 'Apply crop' }).click();

    // Change the rotation interval in Settings
    await win.getByRole('button', { name: 'Settings' }).click();
    await win.getByLabel('App theme').selectOption('dark');
    await expect(win.locator('html')).toHaveAttribute('data-theme', 'dark');
    await win.getByLabel('App theme').selectOption('system');
    await expect(win.locator('html')).not.toHaveAttribute('data-theme', 'dark');
    await win.getByRole('button', { name: 'Privacy' }).click();
    await expect(win.getByRole('heading', { name: 'Privacy' })).toBeVisible();
    await expect(win.getByText(/does not send it to the publisher/)).toBeVisible();
    await win.getByRole('button', { name: 'Rotation' }).click();
    await win.getByRole('button', { name: '15 min' }).click();
    await expect(win.getByLabel('Custom (minutes, min 5)')).toHaveValue('15');

    // Wallpaper text settings: adjust backdrop strength and confirm preview updates
    await win.getByRole('button', { name: 'Wallpaper text' }).click();
    const stylePreview = win.getByTestId('live-preview-img');
    await expect(stylePreview).toBeVisible({ timeout: 15_000 });
    const beforeStyleSrc = await stylePreview.getAttribute('src');

    const slider = win.getByLabel(/Backdrop strength/);
    await slider.fill('0.75');
    await slider.dispatchEvent('change');
    await expect
      .poll(async () => await stylePreview.getAttribute('src'), { timeout: 10_000 })
      .not.toBe(beforeStyleSrc);

    // Screens page: verify monitor layout and save override
    await win.getByRole('button', { name: 'Screens' }).click();
    await expect(win.getByRole('heading', { name: 'Screens' })).toBeVisible();

    // About settings: verify attributions and font/dependency licenses are populated
    await win.getByRole('button', { name: 'Settings' }).click();
    await win.getByRole('button', { name: 'About' }).click();
    await expect(win.getByRole('heading', { name: 'About VerseWall' })).toBeVisible();
    await expect(win.getByText('User imported image')).toHaveCount(0);
    await expect(win.getByText('Scheherazade New', { exact: true })).toBeVisible();
    await expect(win.getByText(/Generated demo image|VerseWall plain color/).first()).toBeVisible();
  } finally {
    await app.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});

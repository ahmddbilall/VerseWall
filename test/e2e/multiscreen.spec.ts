import { expect, test, type Page } from '@playwright/test';
import type { ContentListPayload, VerseWallIpcApi } from '../../src/shared/ipc';
import { launchWithFakeMonitors, SINGLE_MONITOR, THREE_MONITORS } from './helpers';

type Bridge = { versewall: VerseWallIpcApi };
// The callbacks passed to page.evaluate run in the renderer, where the preload bridge exists.
declare const window: Bridge;
type LastApplied = NonNullable<ContentListPayload['lastApplied']>;

const PORTRAIT = 'FAKE-PORTRAIT';
const UHD = 'FAKE-4K';
const HD = 'FAKE-HD';

// Screens are numbered left to right: portrait (x -1080) is 1, 4K (x 0) is 2, 1080p (x 3840) is 3.
const SCREEN_BUTTON = {
  portrait: /^Screen 1 · 1080×1920/,
  uhd: /^Screen 2 · 3840×2160/,
  hd: /^Screen 3 · 1920×1080/,
};

async function lastApplied(win: Page): Promise<LastApplied | null> {
  return win.evaluate(async () => {
    const result = await window.versewall.contentList();
    return result.ok ? result.data.lastApplied : null;
  });
}

async function backgroundIdByCredit(win: Page, credit: RegExp): Promise<string> {
  const source = credit.source;
  return win.evaluate(async (pattern) => {
    const result = await window.versewall.contentList();
    if (!result.ok) throw new Error(result.message);
    const found = result.data.backgrounds.find((bg) => new RegExp(pattern).test(bg.credit ?? ''));
    if (!found) throw new Error(`No background matches ${pattern}`);
    return found.id;
  }, source);
}

/** Backgrounds (id plus the colour name shown in the UI) that none of the given ids use. */
async function freeBackgrounds(
  win: Page,
  exclude: string[],
  count: number,
): Promise<{ id: string; label: string }[]> {
  const all = await win.evaluate(async () => {
    const result = await window.versewall.contentList();
    if (!result.ok) throw new Error(result.message);
    return result.data.backgrounds.map((bg) => ({ id: bg.id, credit: bg.credit ?? '' }));
  });
  return all
    .filter((bg) => !exclude.includes(bg.id))
    .slice(0, count)
    .map((bg) => ({ id: bg.id, label: /\((.*)\)/.exec(bg.credit)?.[1] ?? bg.credit }));
}

async function overrideIds(win: Page): Promise<string[]> {
  return win.evaluate(async () => {
    const result = await window.versewall.overrideList();
    return result.ok ? result.data.map((row) => row.monitorId) : [];
  });
}

async function openScreens(win: Page): Promise<void> {
  await win.getByRole('button', { name: 'Screens', exact: true }).click();
  await expect(win.getByRole('heading', { name: 'Screens', level: 1 })).toBeVisible();
}

async function useDifferentWallpapers(win: Page): Promise<LastApplied> {
  await win.getByRole('radio', { name: 'Different wallpaper image on each screen' }).check();
  await expect
    .poll(async () => Object.keys((await lastApplied(win))?.monitorBackgroundIds ?? {}).length, {
      timeout: 20_000,
    })
    .toBe(3);
  return (await lastApplied(win))!;
}

interface VerseInfo {
  id: string;
  reference: string;
}

/** Verses whose reference is unique, so the picker's search finds exactly one row. */
async function uniqueVerses(win: Page, exclude: string[], count: number): Promise<VerseInfo[]> {
  const all = await win.evaluate(async () => {
    const result = await window.versewall.contentList();
    if (!result.ok) throw new Error(result.message);
    return result.data.verses.map((v) => ({ id: v.id, reference: v.reference ?? '' }));
  });
  return all
    .filter(
      (v) =>
        v.reference.length > 0 &&
        !exclude.includes(v.id) &&
        all.filter((o) => o.reference.includes(v.reference)).length === 1,
    )
    .slice(0, count);
}

async function pickVerse(win: Page, verse: VerseInfo): Promise<void> {
  await win.getByPlaceholder('Search texts and references').fill(verse.reference);
  await win.locator('label.verse-picker-item', { hasText: verse.reference }).click();
}

async function useDifferentText(win: Page): Promise<LastApplied> {
  await win.getByRole('radio', { name: 'Different text on each screen' }).check();
  await expect
    .poll(async () => Object.keys((await lastApplied(win))?.monitorVerseIds ?? {}).length, {
      timeout: 20_000,
    })
    .toBe(3);
  return (await lastApplied(win))!;
}

async function overrideOf(win: Page, monitorId: string) {
  return win.evaluate(async (id) => {
    const result = await window.versewall.overrideGet({ monitorId: id });
    return result.ok ? result.data : null;
  }, monitorId);
}

function textGroup(win: Page, screen: number) {
  return win.getByRole('radiogroup', { name: `Text for Screen ${screen}` });
}

function imageGroup(win: Page, screen: number) {
  return win.getByRole('radiogroup', { name: `Wallpaper image for Screen ${screen}` });
}

test.describe('multiple screens', () => {
  test.setTimeout(120_000);

  test('Now shows a live preview of every screen and opens the screen on click', async () => {
    const { win, cleanup } = await launchWithFakeMonitors(THREE_MONITORS);
    try {
      await expect(win.getByRole('heading', { name: 'Now' })).toBeVisible();
      await expect(win.getByTestId('screen-tile')).toHaveCount(3);
      await expect(win.getByTestId('live-preview-img')).toHaveCount(3, { timeout: 30_000 });
      await expect(win.getByText('Preview screen')).toHaveCount(0);
      for (const label of [
        'Screen 1 · 1080×1920',
        'Screen 2 · 3840×2160',
        'Screen 3 · 1920×1080',
      ]) {
        await expect(
          win.getByTestId('screen-tile').getByText(label, { exact: true }),
        ).toBeVisible();
      }
      await expect(win.getByRole('button', { name: 'Set on all screens' })).toBeVisible();

      // Tiles keep the real aspect ratio of each screen.
      const frames = win.locator('.screen-tile .preview-frame');
      const boxes = await frames.evaluateAll((elements) =>
        elements.map((el) => {
          const rect = el.getBoundingClientRect();
          return rect.width / rect.height;
        }),
      );
      expect(boxes[0]).toBeCloseTo(1080 / 1920, 1);
      expect(boxes[1]).toBeCloseTo(16 / 9, 1);
      expect(boxes[2]).toBeCloseTo(16 / 9, 1);

      await win.getByRole('button', { name: /Screen 3 · 1920×1080.*Open in Screens/ }).click();
      await expect(win.getByRole('heading', { name: 'Screens', level: 1 })).toBeVisible();
      await expect(win.locator('#screen-editor-heading')).toHaveText('Screen 3 · 1920×1080');
      await expect(win.getByRole('button', { name: SCREEN_BUTTON.hd })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    } finally {
      await cleanup();
    }
  });

  test('a single screen still shows the large preview', async () => {
    const { win, cleanup } = await launchWithFakeMonitors(SINGLE_MONITOR);
    try {
      await expect(win.getByTestId('live-preview-img')).toHaveCount(1, { timeout: 30_000 });
      await expect(win.getByTestId('screen-tile')).toHaveCount(0);
      await expect(win.getByRole('button', { name: 'Set as wallpaper' })).toBeVisible();
      await openScreens(win);
      await expect(
        win.getByRole('radio', { name: 'Same wallpaper image on every screen' }),
      ).toHaveCount(0);
      await expect(win.getByRole('radio', { name: 'Same text on every screen' })).toHaveCount(0);
      await expect(
        win.getByRole('button', { name: 'Copy these settings to all screens' }),
      ).toHaveCount(0);
    } finally {
      await cleanup();
    }
  });

  test('different wallpapers, pinning one screen, pool rotation, reset and copy to all', async () => {
    const { win, cleanup } = await launchWithFakeMonitors(THREE_MONITORS);
    try {
      await openScreens(win);
      await expect(
        win.getByText('Windows uses the same wallpaper on every virtual desktop.'),
      ).toHaveCount(0);

      // Different wallpaper on each screen: three distinct images.
      const different = await useDifferentWallpapers(win);
      expect(new Set(Object.values(different.monitorBackgroundIds)).size).toBe(3);

      // Pin one image on the 4K screen; the other two screens keep theirs.
      const [pin, poolA, poolB] = await freeBackgrounds(
        win,
        Object.values(different.monitorBackgroundIds),
        3,
      );
      const deepTeal = pin!.id;
      await win.getByRole('button', { name: SCREEN_BUTTON.uhd }).click();
      await win.getByRole('radio', { name: /^One image/ }).check();
      await win.locator('label.bg-picker-item', { hasText: pin!.label }).click();
      await expect(win.getByTestId('unsaved-hint')).toBeVisible();
      await win.getByRole('button', { name: 'Save and apply' }).click();
      await expect(
        win.getByRole('status').filter({ hasText: 'Saved and applied to Screen 2.' }),
      ).toBeVisible({
        timeout: 20_000,
      });
      await expect(win.getByTestId('unsaved-hint')).toHaveCount(0);
      const pinned = (await lastApplied(win))!;
      expect(pinned.monitorBackgroundIds[UHD]).toBe(deepTeal);
      expect(pinned.monitorBackgroundIds[PORTRAIT]).toBe(different.monitorBackgroundIds[PORTRAIT]);
      expect(pinned.monitorBackgroundIds[HD]).toBe(different.monitorBackgroundIds[HD]);
      // A pinned screen has no "Next image" button.
      await expect(win.getByRole('button', { name: 'Next image for this screen' })).toHaveCount(0);

      // Rotate selected images on the portrait screen, then change only that screen.
      const poolIds = [poolA!.id, poolB!.id];
      await win.getByRole('button', { name: SCREEN_BUTTON.portrait }).click();
      await win.getByRole('radio', { name: /^Rotate selected images/ }).check();
      await win.getByRole('button', { name: 'Clear' }).click();
      await expect(win.getByText(/^0 of \d+ selected$/)).toBeVisible();
      await win.getByRole('button', { name: 'Save and apply' }).click();
      await expect(
        win.getByRole('alert').filter({ hasText: 'Choose at least one image' }),
      ).toBeVisible();
      await win.locator('label.bg-picker-item', { hasText: poolA!.label }).click();
      await win.locator('label.bg-picker-item', { hasText: poolB!.label }).click();
      await expect(win.getByText(/^2 of \d+ selected$/)).toBeVisible();
      await win.getByRole('button', { name: 'Save and apply' }).click();
      await expect(
        win.getByRole('status').filter({ hasText: 'Saved and applied to Screen 1.' }),
      ).toBeVisible({
        timeout: 20_000,
      });
      const pooled = (await lastApplied(win))!;
      expect(poolIds).toContain(pooled.monitorBackgroundIds[PORTRAIT]);
      expect(pooled.monitorBackgroundIds[UHD]).toBe(deepTeal);
      expect(pooled.monitorBackgroundIds[HD]).toBe(different.monitorBackgroundIds[HD]);

      await win.getByRole('button', { name: 'Next image for this screen' }).click();
      await expect(
        win.getByRole('status').filter({ hasText: 'Screen 1 now shows a new image.' }),
      ).toBeVisible({
        timeout: 20_000,
      });
      const advanced = (await lastApplied(win))!;
      expect(poolIds).toContain(advanced.monitorBackgroundIds[PORTRAIT]);
      expect(advanced.monitorBackgroundIds[PORTRAIT]).not.toBe(
        pooled.monitorBackgroundIds[PORTRAIT],
      );
      expect(advanced.monitorBackgroundIds[UHD]).toBe(deepTeal);
      expect(advanced.monitorBackgroundIds[HD]).toBe(pooled.monitorBackgroundIds[HD]);
      expect(await overrideIds(win)).toEqual(expect.arrayContaining([PORTRAIT, UHD]));

      // Reset the portrait screen: it follows the main setting again.
      await win.getByRole('button', { name: 'Reset this screen' }).click();
      await expect(
        win.getByRole('status').filter({ hasText: 'Screen 1 now follows the main setting.' }),
      ).toBeVisible({
        timeout: 20_000,
      });
      expect(await overrideIds(win)).not.toContain(PORTRAIT);
      await expect(
        win
          .getByRole('radiogroup', { name: 'Wallpaper image for Screen 1' })
          .getByRole('radio', { name: /^Follow the main setting/ }),
      ).toBeChecked();
      await expect(
        win
          .getByRole('radiogroup', { name: 'Text for Screen 1' })
          .getByRole('radio', { name: /^Follow the main setting/ }),
      ).toBeChecked();

      // Copy the 4K screen's settings to every screen.
      await win.getByRole('button', { name: SCREEN_BUTTON.uhd }).click();
      await expect(win.getByRole('radio', { name: /^One image/ })).toBeChecked();
      await win.getByRole('button', { name: 'Copy these settings to all screens' }).click();
      await win.getByRole('button', { name: 'Copy', exact: true }).click();
      await expect(
        win.getByRole('status').filter({ hasText: 'These settings now apply to all 3 screens.' }),
      ).toBeVisible({ timeout: 20_000 });
      const copied = (await lastApplied(win))!;
      expect(copied.monitorBackgroundIds[UHD]).toBe(deepTeal);
      expect(copied.monitorBackgroundIds[HD]).toBe(deepTeal);
      expect(copied.monitorBackgroundIds[PORTRAIT]).toBe(deepTeal);
      expect((await overrideIds(win)).sort()).toEqual([HD, PORTRAIT, UHD].sort());
    } finally {
      await cleanup();
    }
  });

  test('an unsaved draft survives a background refresh and Add image selects the new image', async () => {
    const { app, win, tempDir, cleanup } = await launchWithFakeMonitors(THREE_MONITORS);
    try {
      await openScreens(win);
      await win.getByRole('button', { name: SCREEN_BUTTON.hd }).click();
      await win.getByRole('radio', { name: /^One image/ }).check();
      await win.locator('label.bg-picker-item', { hasText: 'Forest Pine' }).click();
      await expect(win.getByTestId('unsaved-hint')).toBeVisible();

      // Any state change triggers a reload of the app data.
      await win.evaluate(async () => {
        await window.versewall.settingsSet({ intervalMinutes: 20 });
      });
      await win.waitForTimeout(800);
      await expect(win.getByRole('radio', { name: /^One image/ })).toBeChecked();
      await expect(win.getByRole('radio', { name: /Forest Pine/ })).toBeChecked();
      await expect(win.getByTestId('unsaved-hint')).toBeVisible();

      // Switching screens drops the draft of the previous screen.
      await win.getByRole('button', { name: SCREEN_BUTTON.uhd }).click();
      await expect(win.getByTestId('unsaved-hint')).toHaveCount(0);

      // Add image from the picker selects the new image for this screen.
      const sharp = (await import('sharp')).default;
      const imagePath = `${tempDir}\\picker-bg.png`;
      await sharp({
        create: { width: 3000, height: 2000, channels: 3, background: { r: 30, g: 60, b: 90 } },
      })
        .png()
        .toFile(imagePath);
      await app.evaluate(({ dialog }, file) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
      }, imagePath);
      await win.getByRole('button', { name: SCREEN_BUTTON.uhd }).click();
      await win.getByRole('radio', { name: /^One image/ }).check();
      await win.getByRole('button', { name: 'Add image' }).click();
      await expect(win.getByRole('radio', { name: /Your image 1/ })).toBeChecked({
        timeout: 15_000,
      });
      await expect(win.getByText(/3000×2000/).first()).toBeVisible();
    } finally {
      await cleanup();
    }
  });

  test('Backgrounds can pin an image to a screen', async () => {
    const { win, cleanup } = await launchWithFakeMonitors(THREE_MONITORS);
    try {
      await win.getByRole('button', { name: 'Backgrounds', exact: true }).click();
      const oceanId = await backgroundIdByCredit(win, /Ocean Abyss/);
      await win.getByLabel(/Use VerseWall plain color \(Ocean Abyss\) on a screen/).selectOption({
        label: 'Screen 3 · 1920×1080',
      });
      await expect(win.getByText(/now pinned to Screen 3 and applied/)).toBeVisible({
        timeout: 20_000,
      });
      expect((await lastApplied(win))!.monitorBackgroundIds[HD]).toBe(oceanId);
      // The crop outline can follow any screen's shape.
      await win.getByRole('button', { name: 'Adjust crop' }).first().click();
      await expect(win.getByLabel('Show the crop outline for')).toBeVisible();
    } finally {
      await cleanup();
    }
  });
});

test.describe('different text per screen', () => {
  test.setTimeout(150_000);

  test('scrolling a control into view never shifts the app shell', async () => {
    const { app, win, cleanup } = await launchWithFakeMonitors(THREE_MONITORS);
    try {
      await app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0]!.setContentSize(880, 600);
      });
      await openScreens(win);
      await textGroup(win, 1)
        .getByRole('radio', { name: /^Rotate selected verses/ })
        .check();
      await expect(win.locator('.verse-picker-item').first()).toBeVisible();
      // Evaluated as a string: the e2e project has no DOM typings.
      const offsets = (await win.evaluate(`(() => {
        const items = document.querySelectorAll('.verse-picker-item');
        items[items.length - 1].scrollIntoView({ block: 'center' });
        document.querySelector('input[type=search]').focus();
        document.querySelector('.bg-picker-item, .verse-picker-item').scrollIntoView();
        const top = (el) => (el ? el.scrollTop : -1);
        const shell = document.querySelector('.app-shell');
        return {
          html: top(document.documentElement),
          body: top(document.body),
          root: top(document.getElementById('root')),
          shell: top(shell),
          scrollY: window.scrollY,
          titleTop: shell.firstElementChild.getBoundingClientRect().top,
          shellBottom: Math.round(shell.getBoundingClientRect().bottom),
          viewport: window.innerHeight,
        };
      })()`)) as Record<string, number>;
      expect(offsets).toMatchObject({
        html: 0,
        body: 0,
        root: 0,
        shell: 0,
        scrollY: 0,
        titleTop: 0,
      });
      expect(offsets.shellBottom).toBe(offsets.viewport);
    } finally {
      await cleanup();
    }
  });

  test('different text gives distinct verses and Now lists them; same text returns to one verse', async () => {
    const { win, cleanup } = await launchWithFakeMonitors(THREE_MONITORS);
    try {
      await openScreens(win);
      await expect(win.getByRole('radio', { name: 'Same text on every screen' })).toBeChecked();
      const different = await useDifferentText(win);
      expect(new Set(Object.values(different.monitorVerseIds)).size).toBe(3);
      // Only the text changed: every screen still shows the one shared image.
      expect(new Set(Object.values(different.monitorBackgroundIds)).size).toBe(1);

      await win.getByRole('button', { name: 'Now', exact: true }).click();
      await expect(win.getByTestId('screen-verses').locator('li')).toHaveCount(3);
      await expect(win.getByRole('button', { name: 'Next verse for Screen 1' })).toBeVisible();

      // The screens' previews really show those verses.
      await expect(win.getByTestId('live-preview-img')).toHaveCount(3, { timeout: 30_000 });
      const alts = await win
        .getByTestId('live-preview-img')
        .evaluateAll((imgs) => imgs.map((img) => img.getAttribute('alt') ?? ''));
      expect(new Set(alts).size).toBe(3);

      await openScreens(win);
      await win.getByRole('radio', { name: 'Same text on every screen' }).check();
      await expect
        .poll(async () => new Set(Object.values((await lastApplied(win))!.monitorVerseIds)).size, {
          timeout: 20_000,
        })
        .toBe(1);
      await win.getByRole('button', { name: 'Now', exact: true }).click();
      await expect(win.getByTestId('screen-verses')).toHaveCount(0);
      await expect(win.getByRole('button', { name: /Next verse for Screen/ })).toHaveCount(0);
    } finally {
      await cleanup();
    }
  });

  test('pin a verse on one screen, the others and the images stay; changing an image leaves the text alone', async () => {
    const { win, cleanup } = await launchWithFakeMonitors(THREE_MONITORS);
    try {
      await openScreens(win);
      const different = await useDifferentText(win);
      const [chosen] = await uniqueVerses(win, Object.values(different.monitorVerseIds), 1);

      await win.getByRole('button', { name: SCREEN_BUTTON.uhd }).click();
      await textGroup(win, 2)
        .getByRole('radio', { name: /^One verse/ })
        .check();
      await pickVerse(win, chosen!);
      await expect(win.getByTestId('unsaved-hint')).toBeVisible();
      await win.getByRole('button', { name: 'Save and apply' }).click();
      await expect(
        win.getByRole('status').filter({ hasText: 'Saved and applied to Screen 2.' }),
      ).toBeVisible({ timeout: 20_000 });

      const pinned = (await lastApplied(win))!;
      expect(pinned.monitorVerseIds[UHD]).toBe(chosen!.id);
      expect(pinned.monitorVerseIds[PORTRAIT]).toBe(different.monitorVerseIds[PORTRAIT]);
      expect(pinned.monitorVerseIds[HD]).toBe(different.monitorVerseIds[HD]);
      expect(pinned.monitorBackgroundIds).toEqual(different.monitorBackgroundIds);
      await expect(win.getByRole('button', { name: 'Next verse for this screen' })).toHaveCount(0);

      // A text status line never shows an internal id.
      await expect(win.locator('.verse-picker')).not.toContainText(chosen!.id);

      // Now change only the image of the same screen.
      const [image] = await freeBackgrounds(win, Object.values(pinned.monitorBackgroundIds), 1);
      await imageGroup(win, 2)
        .getByRole('radio', { name: /^One image/ })
        .check();
      await win.locator('label.bg-picker-item', { hasText: image!.label }).click();
      await win.getByRole('button', { name: 'Save and apply' }).click();
      await expect(
        win.getByRole('status').filter({ hasText: 'Saved and applied to Screen 2.' }),
      ).toBeVisible({ timeout: 20_000 });
      const imageChanged = (await lastApplied(win))!;
      expect(imageChanged.monitorBackgroundIds[UHD]).toBe(image!.id);
      expect(imageChanged.monitorVerseIds).toEqual(pinned.monitorVerseIds);
    } finally {
      await cleanup();
    }
  });

  test('rotate selected verses, next verse on one screen only, copy to all and reset', async () => {
    const { win, cleanup } = await launchWithFakeMonitors(THREE_MONITORS);
    try {
      await openScreens(win);
      const different = await useDifferentText(win);
      const [a, b] = await uniqueVerses(win, Object.values(different.monitorVerseIds), 2);
      const poolIds = [a!.id, b!.id];

      await win.getByRole('button', { name: SCREEN_BUTTON.portrait }).click();
      await textGroup(win, 1)
        .getByRole('radio', { name: /^Rotate selected verses/ })
        .check();
      await win.getByRole('button', { name: 'Clear' }).click();
      await expect(win.getByText(/^0 of \d+ selected$/)).toBeVisible();
      await win.getByRole('button', { name: 'Save and apply' }).click();
      await expect(
        win.getByRole('alert').filter({ hasText: 'Choose at least one verse' }),
      ).toBeVisible();
      await pickVerse(win, a!);
      await pickVerse(win, b!);
      await expect(win.getByText(/^2 of \d+ selected$/)).toBeVisible();
      await win.getByRole('button', { name: 'Save and apply' }).click();
      await expect(
        win.getByRole('status').filter({ hasText: 'Saved and applied to Screen 1.' }),
      ).toBeVisible({ timeout: 20_000 });
      const pooled = (await lastApplied(win))!;
      expect(poolIds).toContain(pooled.monitorVerseIds[PORTRAIT]);
      expect(pooled.monitorVerseIds[UHD]).toBe(different.monitorVerseIds[UHD]);
      expect(pooled.monitorVerseIds[HD]).toBe(different.monitorVerseIds[HD]);

      await win.getByRole('button', { name: 'Next verse for this screen' }).click();
      await expect(
        win.getByRole('status').filter({ hasText: 'Screen 1 now shows a new verse.' }),
      ).toBeVisible({ timeout: 20_000 });
      const advanced = (await lastApplied(win))!;
      expect(poolIds).toContain(advanced.monitorVerseIds[PORTRAIT]);
      expect(advanced.monitorVerseIds[PORTRAIT]).not.toBe(pooled.monitorVerseIds[PORTRAIT]);
      expect(advanced.monitorVerseIds[UHD]).toBe(pooled.monitorVerseIds[UHD]);
      expect(advanced.monitorVerseIds[HD]).toBe(pooled.monitorVerseIds[HD]);
      expect(advanced.monitorBackgroundIds).toEqual(pooled.monitorBackgroundIds);

      // Copy the portrait screen's text settings to every screen.
      await win.getByRole('button', { name: 'Copy these settings to all screens' }).click();
      await win.getByRole('button', { name: 'Copy', exact: true }).click();
      await expect(
        win.getByRole('status').filter({ hasText: 'These settings now apply to all 3 screens.' }),
      ).toBeVisible({ timeout: 20_000 });
      for (const id of [PORTRAIT, UHD, HD]) {
        const row = await overrideOf(win, id);
        expect(row?.verseMode).toBe('pool');
        expect([...(row?.versePool ?? [])].sort()).toEqual([...poolIds].sort());
      }
      const copied = (await lastApplied(win))!;
      for (const id of [PORTRAIT, UHD, HD]) expect(poolIds).toContain(copied.monitorVerseIds[id]);

      // Reset: the portrait screen follows the main setting again, the others keep their rows.
      await win.getByRole('button', { name: 'Reset this screen' }).click();
      await expect(
        win.getByRole('status').filter({ hasText: 'Screen 1 now follows the main setting.' }),
      ).toBeVisible({ timeout: 20_000 });
      expect(await overrideOf(win, PORTRAIT)).toBeNull();
      expect((await overrideOf(win, UHD))?.verseMode).toBe('pool');
      await expect(
        textGroup(win, 1).getByRole('radio', { name: /^Follow the main setting/ }),
      ).toBeChecked();
    } finally {
      await cleanup();
    }
  });

  test("Verses can pin a text to a screen, keeping that screen's image; Backgrounds keeps the text", async () => {
    const { win, cleanup } = await launchWithFakeMonitors(THREE_MONITORS);
    try {
      const [verse] = await uniqueVerses(win, [], 1);
      const oceanId = await backgroundIdByCredit(win, /Ocean Abyss/);

      // Give Screen 3 a pinned image first; pinning a verse must keep it.
      await win.evaluate(async (bgId) => {
        await window.versewall.overrideSet({
          monitorId: 'FAKE-HD',
          backgroundMode: 'pinned',
          pinnedBackgroundId: bgId,
          pool: [],
          verseMode: 'inherit',
          pinnedVerseId: null,
          versePool: [],
          textStyle: null,
        });
      }, oceanId);

      await win.getByRole('button', { name: 'Verses', exact: true }).click();
      await win
        .getByLabel(`Use ${verse!.reference} on a screen`)
        .selectOption({ label: 'Screen 3 · 1920×1080' });
      await expect(win.getByText(/This text is now pinned to Screen 3 and applied/)).toBeVisible({
        timeout: 20_000,
      });
      const applied = (await lastApplied(win))!;
      expect(applied.monitorVerseIds[HD]).toBe(verse!.id);
      expect(applied.monitorBackgroundIds[HD]).toBe(oceanId);
      const row = await overrideOf(win, HD);
      expect(row).toMatchObject({
        verseMode: 'pinned',
        pinnedVerseId: verse!.id,
        backgroundMode: 'pinned',
        pinnedBackgroundId: oceanId,
      });

      // Pinning an image from Backgrounds keeps the pinned verse.
      await win.getByRole('button', { name: 'Backgrounds', exact: true }).click();
      await win.getByLabel(/Use VerseWall plain color \(Forest Pine\) on a screen/).selectOption({
        label: 'Screen 3 · 1920×1080',
      });
      await expect(win.getByText(/now pinned to Screen 3 and applied/)).toBeVisible({
        timeout: 20_000,
      });
      expect(await overrideOf(win, HD)).toMatchObject({
        verseMode: 'pinned',
        pinnedVerseId: verse!.id,
        backgroundMode: 'pinned',
      });
      expect((await lastApplied(win))!.monitorVerseIds[HD]).toBe(verse!.id);
    } finally {
      await cleanup();
    }
  });

  test('changing both assignments at once and deleting a pinned user text', async () => {
    const { win, cleanup } = await launchWithFakeMonitors(THREE_MONITORS);
    try {
      const both = await win.evaluate(async () => {
        const result = await window.versewall.settingsSet({
          backgroundAssignment: 'different',
          verseAssignment: 'different',
        });
        return result.ok;
      });
      expect(both).toBe(true);
      await expect
        .poll(async () => (await lastApplied(win))?.appliedAt ?? 0, { timeout: 20_000 })
        .toBeGreaterThan(0);
      const first = (await lastApplied(win))!;
      expect(new Set(Object.values(first.monitorBackgroundIds)).size).toBe(3);
      expect(new Set(Object.values(first.monitorVerseIds)).size).toBe(3);

      // Pin a text of the user's own, then delete it: the screen falls back to the main setting.
      const userId = await win.evaluate(async () => {
        const added = await window.versewall.verseAdd({
          arabic: 'A short personal note',
          english: '',
          reference: 'Pinned note',
        });
        if (!added.ok) throw new Error(added.message);
        await window.versewall.overrideSet({
          monitorId: 'FAKE-HD',
          backgroundMode: 'inherit',
          pinnedBackgroundId: null,
          pool: [],
          verseMode: 'pinned',
          pinnedVerseId: added.data.id,
          versePool: [],
          textStyle: null,
        });
        return added.data.id;
      });
      await win.evaluate(async (id) => {
        await window.versewall.verseDelete({ id });
      }, userId);
      expect(await overrideOf(win, HD)).toMatchObject({
        verseMode: 'inherit',
        pinnedVerseId: null,
      });
    } finally {
      await cleanup();
    }
  });
});

import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isPathStrictlyInsideAny, NativeWallpaperHelper } from '../src/main/helperClient';

describe('helperClient path validation', () => {
  it('allows files strictly inside allowed directories and rejects traversal or external paths', () => {
    const renderedDir = resolve('C:\\Users\\test\\AppData\\Roaming\\VerseWall\\rendered');
    const originalDir = resolve('C:\\Users\\test\\AppData\\Roaming\\VerseWall\\original');
    const allowed = [renderedDir, originalDir];

    expect(isPathStrictlyInsideAny(join(renderedDir, 'wp-1234-1000.png'), allowed)).toBe(true);
    expect(isPathStrictlyInsideAny(join(originalDir, 'orig-1234.jpg'), allowed)).toBe(true);

    expect(isPathStrictlyInsideAny(renderedDir, allowed)).toBe(false);
    expect(isPathStrictlyInsideAny('wp-1234.png', allowed)).toBe(false);
    expect(
      isPathStrictlyInsideAny(join(renderedDir, '..', 'backgrounds', 'hack.png'), allowed),
    ).toBe(false);
    expect(isPathStrictlyInsideAny('C:\\Windows\\System32\\cmd.exe', allowed)).toBe(false);
  });

  it('rejects setWallpaper calls for paths outside allowedDirs before invoking exe', async () => {
    const helper = new NativeWallpaperHelper({
      exePath: 'C:\\nonexistent\\wallpaper-helper.exe',
      allowedDirs: ['C:\\VerseWall\\rendered'],
    });

    await expect(helper.setWallpaper('ALL', 'C:\\Windows\\Web\\img.jpg')).rejects.toThrow(
      /outside allowed directories/,
    );
    await expect(helper.setWallpaper('', 'C:\\VerseWall\\rendered\\a.png')).rejects.toThrow(
      /non-empty/,
    );
  });
});

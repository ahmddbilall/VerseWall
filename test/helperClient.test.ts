import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  isPathStrictlyInsideAny,
  NativeWallpaperHelper,
  stripExtendedPathPrefix,
} from '../src/main/helperClient';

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

describe('helperClient MSIX physical path handling', () => {
  const rendered = 'C:\\Users\\u\\AppData\\Roaming\\versewall\\rendered';
  const logicalFile = join(rendered, 'wp-1234abcd-1.png');

  function makeHelper(realpath: (p: string) => string) {
    const calls: string[][] = [];
    const helper = new NativeWallpaperHelper({
      exePath: 'C:\\helper.exe',
      allowedDirs: [rendered],
      realpath,
      exec: async (_file, args) => {
        calls.push(args);
        return { stdout: '' };
      },
    });
    return { helper, calls };
  }

  it('passes the physical (realpath) file to the exe for wallpaper and lock screen', async () => {
    const physical =
      'C:\\Users\\u\\AppData\\Local\\Packages\\Pkg_x\\LocalCache\\Roaming\\versewall\\rendered\\wp-1234abcd-1.png';
    const { helper, calls } = makeHelper(() => physical);
    await helper.setWallpaper('MON-1', logicalFile);
    await helper.setLockScreen(logicalFile);
    expect(calls[0]).toEqual(['set', '--monitor', 'MON-1', '--file', physical]);
    expect(calls[1]).toEqual(['set-lock-screen', '--file', physical]);
  });

  it('still checks the logical path against the allowed dirs first', async () => {
    const { helper, calls } = makeHelper(() => logicalFile);
    await expect(helper.setWallpaper('MON-1', 'C:\\Windows\\a.png')).rejects.toThrow(
      /outside allowed directories/,
    );
    expect(calls).toHaveLength(0);
  });

  it('falls back to the logical path when realpath throws and strips the extended prefix', async () => {
    const failing = makeHelper(() => {
      throw new Error('ENOENT');
    });
    await failing.helper.setWallpaper('MON-1', logicalFile);
    expect(failing.calls[0]).toEqual(['set', '--monitor', 'MON-1', '--file', logicalFile]);

    const prefixed = makeHelper(() => `\\\\?\\${logicalFile}`);
    await prefixed.helper.setWallpaper('MON-1', logicalFile);
    expect(prefixed.calls[0]![4]).toBe(logicalFile);
    expect(stripExtendedPathPrefix('\\\\?\\UNC\\srv\\share\\a.png')).toBe('\\\\srv\\share\\a.png');
  });
});

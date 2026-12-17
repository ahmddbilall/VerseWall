import { describe, expect, it } from 'vitest';
import { FakeWallpaperHelper, parseFakeMonitors } from '../src/main/fakeHelper';

const MONITORS = [
  { id: 'A', x: 0, y: 0, width: 3840, height: 2160 },
  { id: 'B', x: -1080, y: 0, width: 1080, height: 1920 },
];

describe('FakeWallpaperHelper', () => {
  it('lists the configured monitors without wallpapers at first', async () => {
    const helper = new FakeWallpaperHelper(MONITORS);
    expect(await helper.listMonitors()).toEqual(MONITORS);
  });

  it('remembers wallpapers per monitor and for ALL', async () => {
    const helper = new FakeWallpaperHelper(MONITORS);
    await helper.setWallpaper('A', 'C:\\x\\a.png');
    expect((await helper.listMonitors()).map((m) => m.wallpaper)).toEqual([
      'C:\\x\\a.png',
      undefined,
    ]);
    await helper.setWallpaper('ALL', 'C:\\x\\all.png');
    expect((await helper.listMonitors()).map((m) => m.wallpaper)).toEqual([
      'C:\\x\\all.png',
      'C:\\x\\all.png',
    ]);
  });

  it('rejects unknown monitors and empty ids, and records the lock screen', async () => {
    const helper = new FakeWallpaperHelper(MONITORS);
    await expect(helper.setWallpaper('nope', 'f.png')).rejects.toThrow(/Unknown monitor/);
    await expect(helper.setWallpaper(' ', 'f.png')).rejects.toThrow(/non-empty/);
    await helper.setLockScreen('lock.png');
    expect(helper.lockScreenPath).toBe('lock.png');
  });

  it('does not expose its internal list to callers', async () => {
    const helper = new FakeWallpaperHelper(MONITORS);
    (await helper.listMonitors())[0]!.width = 1;
    expect((await helper.listMonitors())[0]!.width).toBe(3840);
  });
});

describe('parseFakeMonitors', () => {
  it('parses valid JSON', () => {
    expect(parseFakeMonitors(JSON.stringify(MONITORS))).toEqual(MONITORS);
  });
  it('rejects invalid input', () => {
    expect(() => parseFakeMonitors('[]')).toThrow();
    expect(() => parseFakeMonitors('{"id":"a"}')).toThrow();
    expect(() => parseFakeMonitors('[{"id":"a","x":0,"y":0,"width":0,"height":5}]')).toThrow();
    expect(() => parseFakeMonitors('nope')).toThrow();
  });
});

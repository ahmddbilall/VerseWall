import { describe, expect, it } from 'vitest';
import {
  backgroundDisplayNames,
  canAdvanceScreenImage,
  computeMonitorLayout,
  describeScreenBackground,
  isLowResolutionFor,
  numberMonitors,
  screenLabel,
} from '../src/renderer/src/screens';
import type { BackgroundWithThumbnail } from '../src/shared/ipc';
import type { MonitorInfo, MonitorOverrideRow } from '../src/shared/types';

const MONITORS: MonitorInfo[] = [
  { id: 'b', x: 3840, y: 432, width: 1920, height: 1080 },
  { id: 'a', x: 0, y: 0, width: 3840, height: 2160 },
  { id: 'c', x: -1080, y: 0, width: 1080, height: 1920 },
];

function override(partial: Partial<MonitorOverrideRow>): MonitorOverrideRow {
  return {
    monitorId: 'a',
    backgroundMode: 'inherit',
    pinnedBackgroundId: null,
    pool: [],
    verseMode: 'inherit',
    pinnedVerseId: null,
    versePool: [],
    textStyle: null,
    ...partial,
  };
}

describe('numberMonitors', () => {
  it('numbers by physical position regardless of input order', () => {
    const numbered = numberMonitors(MONITORS);
    expect(numbered.map((n) => [n.number, n.monitor.id])).toEqual([
      [1, 'c'],
      [2, 'a'],
      [3, 'b'],
    ]);
    expect(screenLabel(numbered[2]!)).toBe('Screen 3 · 1920×1080');
  });

  it('is stable for monitors sharing an x position', () => {
    const stacked: MonitorInfo[] = [
      { id: 'low', x: 0, y: 1080, width: 1920, height: 1080 },
      { id: 'high', x: 0, y: 0, width: 1920, height: 1080 },
    ];
    expect(numberMonitors(stacked).map((n) => n.monitor.id)).toEqual(['high', 'low']);
  });

  it('does not mutate its input', () => {
    const copy = [...MONITORS];
    numberMonitors(MONITORS);
    expect(MONITORS).toEqual(copy);
  });
});

describe('computeMonitorLayout', () => {
  it('handles negative coordinates and keeps the real aspect ratio', () => {
    const layout = computeMonitorLayout(MONITORS);
    expect(layout.spanWidth).toBe(6840);
    expect(layout.spanHeight).toBe(2160);
    const portrait = layout.boxes.find((b) => b.monitorId === 'c')!;
    expect(portrait.leftPct).toBe(0);
    expect(portrait.widthPct).toBeCloseTo((1080 / 6840) * 100);
    const small = layout.boxes.find((b) => b.monitorId === 'b')!;
    expect(small.topPct).toBeCloseTo((432 / 2160) * 100);
  });

  it('returns a default box for no monitors', () => {
    expect(computeMonitorLayout([]).boxes).toEqual([]);
  });
});

describe('screen background helpers', () => {
  it('knows when a single screen can advance on its own', () => {
    expect(canAdvanceScreenImage(null, 'same')).toBe(false);
    expect(canAdvanceScreenImage(null, 'different')).toBe(true);
    expect(canAdvanceScreenImage(override({ backgroundMode: 'pool', pool: ['x'] }), 'same')).toBe(
      true,
    );
    expect(
      canAdvanceScreenImage(
        override({ backgroundMode: 'pinned', pinnedBackgroundId: 'x' }),
        'different',
      ),
    ).toBe(false);
  });

  it('describes modes in plain words', () => {
    expect(describeScreenBackground(override({ backgroundMode: 'pinned' }), 'same')).toBe(
      'one image',
    );
    expect(
      describeScreenBackground(override({ backgroundMode: 'pool', pool: ['a', 'b'] }), 'same'),
    ).toBe('rotates 2 selected images');
    expect(describeScreenBackground(null, 'different')).toMatch(/own image/);
  });

  it('flags low resolution relative to one screen', () => {
    const bg = { width: 1920, height: 1080 };
    expect(isLowResolutionFor(bg, MONITORS[1]!)).toBe(true);
    expect(isLowResolutionFor(bg, MONITORS[0]!)).toBe(false);
    expect(isLowResolutionFor(bg, MONITORS[2]!)).toBe(true);
  });

  it('names images without exposing ids', () => {
    const base = { width: 1, height: 1 } as BackgroundWithThumbnail;
    const names = backgroundDisplayNames([
      { ...base, id: 'bg-01', builtin: true, credit: 'Plain navy' },
      { ...base, id: 'u-9f', builtin: false, credit: 'User imported image' },
      { ...base, id: 'u-aa', builtin: false, credit: null },
    ]);
    expect(names.get('bg-01')).toBe('Plain navy');
    const plain = backgroundDisplayNames([
      { ...base, id: 'bg-02', builtin: true, credit: 'VerseWall plain color (Deep Teal)' },
    ]);
    expect(plain.get('bg-02')).toBe('Deep Teal');
    expect(names.get('u-9f')).toBe('Your image 1');
    expect(names.get('u-aa')).toBe('Your image 2');
  });
});

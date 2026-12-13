import { describe, expect, it } from 'vitest';
import {
  EMPTY_SELECTION_STATE,
  pickBackgroundForMonitor,
  pickNextGlobalBackground,
  pickNextVerse,
  type SelectionState,
} from '../src/shared/selection';
import type { BackgroundRow, VerseRow } from '../src/shared/types';

function makeVerses(count: number): VerseRow[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `v-${i + 1}`,
    kind: i % 2 === 0 ? 'quran' : 'hadith',
    arabic: `arabic ${i + 1}`,
    english: `english ${i + 1}`,
    reference: 'ref',
    sourceId: 's1',
    builtin: true,
    demo: true,
    enabled: true,
    createdAt: i,
  }));
}

function makeBackgrounds(count: number): BackgroundRow[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `bg-${i + 1}`,
    file: `backgrounds/bg-${i + 1}.jpg`,
    width: 6000,
    height: 4000,
    focalX: 0.5,
    focalY: 0.5,
    zoom: 1,
    suggestedTextColor: '#FFFFFF',
    credit: 'test',
    builtin: true,
    demo: true,
    enabled: true,
    createdAt: i,
  }));
}

describe('shuffle-bag selection', () => {
  it('never repeats within min(5, n - 1) for verses across 30 draws when n = 10', () => {
    const verses = makeVerses(10);
    let state: SelectionState = EMPTY_SELECTION_STATE;
    const history: string[] = [];

    for (let i = 0; i < 30; i++) {
      const res = pickNextVerse({
        verses,
        enabledKinds: ['quran', 'hadith', 'dua', 'user'],
        sessionSkippedIds: new Set(),
        state,
      });
      expect(history.slice(-5)).not.toContain(res.verse.id);
      history.push(res.verse.id);
      state = res.nextState;
    }
  });

  it('works cleanly with demo size n = 2 and n = 1 without infinite loops', () => {
    const twoVerses = makeVerses(2);
    let state: SelectionState = EMPTY_SELECTION_STATE;
    const picks2: string[] = [];
    for (let i = 0; i < 6; i++) {
      const res = pickNextVerse({
        verses: twoVerses,
        enabledKinds: ['quran', 'hadith'],
        sessionSkippedIds: new Set(),
        state,
      });
      if (i > 0) {
        expect(res.verse.id).not.toBe(picks2[i - 1]);
      }
      picks2.push(res.verse.id);
      state = res.nextState;
    }

    const oneVerse = makeVerses(1);
    const single = pickNextVerse({
      verses: oneVerse,
      enabledKinds: ['quran'],
      sessionSkippedIds: new Set(),
      state: EMPTY_SELECTION_STATE,
    });
    expect(single.verse.id).toBe('v-1');
  });

  it('skips session-skipped verses and respects enabledKinds', () => {
    const verses = makeVerses(4);
    const res = pickNextVerse({
      verses,
      enabledKinds: ['quran'], // only v-1 and v-3
      sessionSkippedIds: new Set(['v-1']),
      state: EMPTY_SELECTION_STATE,
    });
    expect(res.verse.id).toBe('v-3');
  });

  it('never repeats within min(3, n - 1) for backgrounds and supports monitor overrides', () => {
    const bgs = makeBackgrounds(6);
    let state: SelectionState = EMPTY_SELECTION_STATE;
    const history: string[] = [];

    for (let i = 0; i < 20; i++) {
      const res = pickNextGlobalBackground({ backgrounds: bgs, state });
      expect(history.slice(-3)).not.toContain(res.background.id);
      history.push(res.background.id);
      state = res.nextState;
    }

    const pinnedRes = pickBackgroundForMonitor({
      monitorId: 'mon-1',
      globalBackground: bgs[0]!,
      backgrounds: bgs,
      override: {
        monitorId: 'mon-1',
        backgroundMode: 'pinned',
        pinnedBackgroundId: 'bg-5',
        pool: [],
        textStyle: null,
      },
      state,
    });
    expect(pinnedRes.background.id).toBe('bg-5');

    const poolRes = pickBackgroundForMonitor({
      monitorId: 'mon-2',
      globalBackground: bgs[0]!,
      backgrounds: bgs,
      override: {
        monitorId: 'mon-2',
        backgroundMode: 'pool',
        pinnedBackgroundId: null,
        pool: ['bg-3', 'bg-4'],
        textStyle: null,
      },
      state,
    });
    expect(['bg-3', 'bg-4']).toContain(poolRes.background.id);
  });
});

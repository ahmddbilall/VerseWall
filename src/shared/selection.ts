import type { BackgroundRow, ItemKind, MonitorOverrideRow, VerseRow } from './types';

export interface SelectionState {
  verseBag: string[];
  verseRecent: string[];
  backgroundBag: string[];
  backgroundRecent: string[];
  monitorBags: Record<string, { bag: string[]; recent: string[] }>;
}

export const EMPTY_SELECTION_STATE: SelectionState = {
  verseBag: [],
  verseRecent: [],
  backgroundBag: [],
  backgroundRecent: [],
  monitorBags: {},
};

function shuffleArray<T>(items: readonly T[], rng: () => number): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
  return arr;
}

function drawFromShuffleBag(
  eligibleIds: string[],
  bag: string[],
  recent: string[],
  maxNoRepeat: number,
  rng: () => number,
): { chosenId: string; nextBag: string[]; nextRecent: string[] } {
  if (eligibleIds.length === 0) {
    throw new Error('Cannot select from an empty eligible list');
  }

  const eligibleSet = new Set(eligibleIds);
  const effectiveWindow = Math.min(maxNoRepeat, Math.max(0, eligibleIds.length - 1));
  const recentBounded = recent.filter((id) => eligibleSet.has(id)).slice(-effectiveWindow);
  const blockedSet = new Set(recentBounded);

  let currentBag = bag.filter((id) => eligibleSet.has(id));

  // Find the first item in currentBag not in blockedSet.
  let chosenIdx = currentBag.findIndex((id) => !blockedSet.has(id));

  if (chosenIdx === -1) {
    // Refill bag with all eligible IDs shuffled, preferring non-recent items first.
    const preferred = shuffleArray(
      eligibleIds.filter((id) => !blockedSet.has(id)),
      rng,
    );
    const fallback = shuffleArray(
      eligibleIds.filter((id) => blockedSet.has(id)),
      rng,
    );
    currentBag = [...preferred, ...fallback];
    chosenIdx = 0;
  }

  const chosenId = currentBag[chosenIdx]!;
  const nextBag = [...currentBag.slice(0, chosenIdx), ...currentBag.slice(chosenIdx + 1)];
  const nextRecent =
    effectiveWindow > 0 ? [...recentBounded, chosenId].slice(-effectiveWindow) : [];

  return { chosenId, nextBag, nextRecent };
}

export function pickNextVerse(options: {
  verses: readonly VerseRow[];
  enabledKinds: readonly ItemKind[];
  sessionSkippedIds: ReadonlySet<string>;
  state: SelectionState;
  rng?: () => number;
}): { verse: VerseRow; nextState: SelectionState } {
  const { verses, enabledKinds, sessionSkippedIds, state, rng = Math.random } = options;
  const kindSet = new Set(enabledKinds);

  const eligible = verses.filter(
    (v) => v.enabled && kindSet.has(v.kind) && !sessionSkippedIds.has(v.id),
  );
  if (eligible.length === 0) {
    throw new Error('No eligible enabled verses available for selection');
  }

  const eligibleIds = eligible.map((v) => v.id);
  const { chosenId, nextBag, nextRecent } = drawFromShuffleBag(
    eligibleIds,
    state.verseBag,
    state.verseRecent,
    5,
    rng,
  );

  const verse = eligible.find((v) => v.id === chosenId)!;
  return {
    verse,
    nextState: {
      ...state,
      verseBag: nextBag,
      verseRecent: nextRecent,
    },
  };
}

export function pickNextGlobalBackground(options: {
  backgrounds: readonly BackgroundRow[];
  state: SelectionState;
  rng?: () => number;
}): { background: BackgroundRow; nextState: SelectionState } {
  const { backgrounds, state, rng = Math.random } = options;
  const eligible = backgrounds.filter((b) => b.enabled);
  if (eligible.length === 0) {
    throw new Error('No eligible enabled backgrounds available for selection');
  }

  const eligibleIds = eligible.map((b) => b.id);
  const { chosenId, nextBag, nextRecent } = drawFromShuffleBag(
    eligibleIds,
    state.backgroundBag,
    state.backgroundRecent,
    3,
    rng,
  );

  const background = eligible.find((b) => b.id === chosenId)!;
  return {
    background,
    nextState: {
      ...state,
      backgroundBag: nextBag,
      backgroundRecent: nextRecent,
    },
  };
}

export function pickBackgroundForMonitor(options: {
  monitorId: string;
  globalBackground: BackgroundRow;
  backgrounds: readonly BackgroundRow[];
  override: MonitorOverrideRow | null;
  state: SelectionState;
  rng?: () => number;
}): { background: BackgroundRow; nextState: SelectionState } {
  const { monitorId, globalBackground, backgrounds, override, state, rng = Math.random } = options;

  if (!override || override.backgroundMode === 'inherit') {
    return { background: globalBackground, nextState: state };
  }

  const bgById = new Map(backgrounds.map((b) => [b.id, b]));

  if (override.backgroundMode === 'pinned') {
    if (override.pinnedBackgroundId) {
      const pinned = bgById.get(override.pinnedBackgroundId);
      if (pinned) {
        return { background: pinned, nextState: state };
      }
    }
    return { background: globalBackground, nextState: state };
  }

  // 'pool' mode: draw from monitor's pool (falling back to enabled backgrounds if pool invalid).
  const poolEligible = override.pool
    .map((id) => bgById.get(id))
    .filter((b): b is BackgroundRow => b !== undefined && b.enabled);

  if (poolEligible.length === 0) {
    return { background: globalBackground, nextState: state };
  }

  const prevMon = state.monitorBags[monitorId] ?? { bag: [], recent: [] };
  const { chosenId, nextBag, nextRecent } = drawFromShuffleBag(
    poolEligible.map((b) => b.id),
    prevMon.bag,
    prevMon.recent,
    3,
    rng,
  );

  const chosen = poolEligible.find((b) => b.id === chosenId)!;
  return {
    background: chosen,
    nextState: {
      ...state,
      monitorBags: {
        ...state.monitorBags,
        [monitorId]: { bag: nextBag, recent: nextRecent },
      },
    },
  };
}

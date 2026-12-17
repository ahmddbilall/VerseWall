import type { BackgroundRow, ItemKind, MonitorOverrideRow, VerseRow } from './types';

export interface SelectionState {
  verseBag: string[];
  verseRecent: string[];
  backgroundBag: string[];
  backgroundRecent: string[];
  monitorBags: Record<string, { bag: string[]; recent: string[] }>;
  /** Per-screen shuffle bags for screens that rotate their own selection of verses. */
  monitorVerseBags: Record<string, { bag: string[]; recent: string[] }>;
}

export const EMPTY_SELECTION_STATE: SelectionState = {
  verseBag: [],
  verseRecent: [],
  backgroundBag: [],
  backgroundRecent: [],
  monitorBags: {},
  monitorVerseBags: {},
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
  avoidIds: ReadonlySet<string> = new Set(),
): { chosenId: string; nextBag: string[]; nextRecent: string[] } {
  if (eligibleIds.length === 0) {
    throw new Error('Cannot select from an empty eligible list');
  }

  const eligibleSet = new Set(eligibleIds);
  const effectiveWindow = Math.min(maxNoRepeat, Math.max(0, eligibleIds.length - 1));
  const recentBounded = recent.filter((id) => eligibleSet.has(id)).slice(-effectiveWindow);
  // Ids another screen already shows are avoided too, but only while an alternative remains.
  const avoided = new Set(eligibleIds.filter((id) => avoidIds.has(id)));
  const effectiveAvoid = avoided.size < eligibleIds.length ? avoided : new Set<string>();
  let blockedSet = new Set([...recentBounded, ...effectiveAvoid]);
  if (blockedSet.size >= eligibleIds.length) {
    blockedSet = effectiveAvoid;
  }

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

/**
 * One screen's source of items (images or verses) for a single selection round.
 * - fixed: used as is (the shared item, or a pinned one).
 * - pool: drawn from the screen's own pool (own shuffle bag); `keep` is retained when still in the pool.
 * - free: drawn from the enabled items, or from `candidates` when given (global shuffle bag);
 *   `keep` is retained as given, because the caller already checked it is still valid.
 */
export type ItemSlot<T extends { id: string }> =
  | { monitorId: string; kind: 'fixed'; item: T }
  | { monitorId: string; kind: 'pool'; pool: readonly T[]; keep?: T | null }
  | { monitorId: string; kind: 'free'; keep?: T | null; candidates?: readonly T[] };

export type BackgroundSlot =
  | { monitorId: string; kind: 'fixed'; background: BackgroundRow }
  | {
      monitorId: string;
      kind: 'pool';
      pool: readonly BackgroundRow[];
      keep?: BackgroundRow | null;
    }
  | { monitorId: string; kind: 'free'; keep?: BackgroundRow | null };

export type VerseSlot = ItemSlot<VerseRow>;

interface BagAdapter {
  free: (state: SelectionState) => { bag: string[]; recent: string[] };
  setFree: (state: SelectionState, bag: string[], recent: string[]) => SelectionState;
  pool: (state: SelectionState, monitorId: string) => { bag: string[]; recent: string[] };
  setPool: (
    state: SelectionState,
    monitorId: string,
    bag: string[],
    recent: string[],
  ) => SelectionState;
  window: number;
  emptyMessage: string;
}

const BACKGROUND_BAGS: BagAdapter = {
  free: (state) => ({ bag: state.backgroundBag, recent: state.backgroundRecent }),
  setFree: (state, bag, recent) => ({ ...state, backgroundBag: bag, backgroundRecent: recent }),
  pool: (state, monitorId) => state.monitorBags[monitorId] ?? { bag: [], recent: [] },
  setPool: (state, monitorId, bag, recent) => ({
    ...state,
    monitorBags: { ...state.monitorBags, [monitorId]: { bag, recent } },
  }),
  window: 3,
  emptyMessage: 'No eligible enabled backgrounds available for selection',
};

const VERSE_BAGS: BagAdapter = {
  free: (state) => ({ bag: state.verseBag, recent: state.verseRecent }),
  setFree: (state, bag, recent) => ({ ...state, verseBag: bag, verseRecent: recent }),
  pool: (state, monitorId) => state.monitorVerseBags[monitorId] ?? { bag: [], recent: [] },
  setPool: (state, monitorId, bag, recent) => ({
    ...state,
    monitorVerseBags: { ...state.monitorVerseBags, [monitorId]: { bag, recent } },
  }),
  window: 5,
  emptyMessage: 'No eligible enabled verses available for selection',
};

function assignItems<T extends { id: string }>(options: {
  slots: readonly ItemSlot<T>[];
  enabledItems: readonly T[];
  state: SelectionState;
  distinct: boolean;
  avoidIds?: readonly string[];
  rng?: () => number;
  bags: BagAdapter;
}): { assignments: Record<string, T>; nextState: SelectionState } {
  const { slots, enabledItems, distinct, bags, rng = Math.random } = options;
  let state = options.state;
  const assignments: Record<string, T> = {};
  const used = new Set<string>(distinct ? (options.avoidIds ?? []) : []);

  const candidatesOf = (slot: ItemSlot<T>): readonly T[] => {
    if (slot.kind === 'pool') return slot.pool;
    if (slot.kind === 'free') return slot.candidates ?? enabledItems;
    return [];
  };

  for (const slot of slots) {
    if (slot.kind === 'fixed') {
      assignments[slot.monitorId] = slot.item;
      if (distinct) used.add(slot.item.id);
    }
  }

  const pending: ItemSlot<T>[] = [];
  for (const slot of slots) {
    if (slot.kind === 'fixed') continue;
    const candidates = candidatesOf(slot);
    const keep = slot.keep
      ? slot.kind === 'free'
        ? slot.keep
        : candidates.find((c) => c.id === slot.keep!.id)
      : undefined;
    if (keep) {
      const duplicates = distinct && used.has(keep.id);
      const alternativeExists = candidates.some((c) => !used.has(c.id));
      if (!duplicates || !alternativeExists) {
        assignments[slot.monitorId] = keep;
        if (distinct) used.add(keep.id);
        continue;
      }
    }
    pending.push(slot);
  }

  // Pools are the most constrained, so they draw first.
  pending.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'pool' ? -1 : 1));
  for (const slot of pending) {
    if (slot.kind === 'fixed') continue;
    const candidates = candidatesOf(slot);
    if (candidates.length === 0) {
      throw new Error(bags.emptyMessage);
    }
    const ids = candidates.map((c) => c.id);
    let drawn: { chosenId: string; nextBag: string[]; nextRecent: string[] };
    if (slot.kind === 'pool') {
      const prev = bags.pool(state, slot.monitorId);
      drawn = drawFromShuffleBag(ids, prev.bag, prev.recent, bags.window, rng, used);
      state = bags.setPool(state, slot.monitorId, drawn.nextBag, drawn.nextRecent);
    } else {
      const prev = bags.free(state);
      drawn = drawFromShuffleBag(ids, prev.bag, prev.recent, bags.window, rng, used);
      state = bags.setFree(state, drawn.nextBag, drawn.nextRecent);
    }
    const chosen = candidates.find((c) => c.id === drawn.chosenId)!;
    assignments[slot.monitorId] = chosen;
    if (distinct) used.add(chosen.id);
  }

  return { assignments, nextState: state };
}

/**
 * Chooses one background per monitor slot.
 * With `distinct`, pool/free slots avoid images already used by other slots (and `avoidIds`)
 * whenever enough images exist; with too few images repeats are allowed and nothing throws.
 */
export function assignBackgrounds(options: {
  slots: readonly BackgroundSlot[];
  enabledBackgrounds: readonly BackgroundRow[];
  state: SelectionState;
  distinct: boolean;
  avoidIds?: readonly string[];
  rng?: () => number;
}): { assignments: Record<string, BackgroundRow>; nextState: SelectionState } {
  const slots = options.slots.map((slot): ItemSlot<BackgroundRow> =>
    slot.kind === 'fixed'
      ? { monitorId: slot.monitorId, kind: 'fixed', item: slot.background }
      : slot,
  );
  return assignItems({
    slots,
    enabledItems: options.enabledBackgrounds,
    state: options.state,
    distinct: options.distinct,
    avoidIds: options.avoidIds,
    rng: options.rng,
    bags: BACKGROUND_BAGS,
  });
}

/**
 * Chooses one verse per monitor slot, with the same rules as `assignBackgrounds`: with `distinct`
 * free and pool slots avoid verses other screens show whenever enough verses exist, and too few
 * verses never throw (repeats are allowed).
 */
export function assignVerses(options: {
  slots: readonly VerseSlot[];
  enabledVerses: readonly VerseRow[];
  state: SelectionState;
  distinct: boolean;
  avoidIds?: readonly string[];
  rng?: () => number;
}): { assignments: Record<string, VerseRow>; nextState: SelectionState } {
  return assignItems({
    slots: options.slots,
    enabledItems: options.enabledVerses,
    state: options.state,
    distinct: options.distinct,
    avoidIds: options.avoidIds,
    rng: options.rng,
    bags: VERSE_BAGS,
  });
}

export type VerseSource =
  { kind: 'inherit' } | { kind: 'pinned'; verse: VerseRow } | { kind: 'pool'; pool: VerseRow[] };

/**
 * How a screen gets its verse. A pinned verse that no longer exists and a pool with nothing
 * usable (missing, turned off or in `skipIds`) fall back to inherit. A pinned verse is used even
 * when it is not in rotation; a pool only uses verses that are in rotation, whatever categories
 * are on.
 */
export function resolveVerseSource(
  override:
    Pick<MonitorOverrideRow, 'verseMode' | 'pinnedVerseId' | 'versePool'> | null | undefined,
  verses: readonly VerseRow[],
  skipIds: ReadonlySet<string> = new Set(),
): VerseSource {
  if (!override) return { kind: 'inherit' };
  if (override.verseMode === 'pinned' && override.pinnedVerseId) {
    const verse = verses.find((v) => v.id === override.pinnedVerseId);
    if (verse) return { kind: 'pinned', verse };
  } else if (override.verseMode === 'pool') {
    const pool = override.versePool
      .map((id) => verses.find((v) => v.id === id))
      .filter((v): v is VerseRow => v !== undefined && v.enabled && !skipIds.has(v.id));
    if (pool.length > 0) return { kind: 'pool', pool };
  }
  return { kind: 'inherit' };
}

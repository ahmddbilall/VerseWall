import type { BackgroundWithThumbnail, ContentListPayload } from '../../shared/ipc';
import type {
  BackgroundAssignment,
  ItemKind,
  MonitorInfo,
  MonitorOverrideRow,
  VerseAssignment,
  VerseRow,
} from '../../shared/types';

/** A connected screen together with its stable, user-facing number. */
export interface NumberedMonitor {
  monitor: MonitorInfo;
  /** 1-based number, ordered by physical position (left to right, then top to bottom). */
  number: number;
}

/**
 * Single source of truth for screen numbering. Every page must use this so that "Screen 2" means
 * the same screen on Now, Screens and Backgrounds.
 */
export function numberMonitors(monitors: readonly MonitorInfo[]): NumberedMonitor[] {
  return [...monitors]
    .sort((a, b) => a.x - b.x || a.y - b.y || a.id.localeCompare(b.id))
    .map((monitor, index) => ({ monitor, number: index + 1 }));
}

export function screenName(number: number): string {
  return `Screen ${number}`;
}

export function screenSize(monitor: Pick<MonitorInfo, 'width' | 'height'>): string {
  return `${monitor.width}×${monitor.height}`;
}

/** "Screen 2 · 1920×1080" */
export function screenLabel(entry: NumberedMonitor): string {
  return `${screenName(entry.number)} · ${screenSize(entry.monitor)}`;
}

/** A screen that follows the main settings for both image and text. */
export function blankOverride(monitorId: string): MonitorOverrideRow {
  return {
    monitorId,
    backgroundMode: 'inherit',
    pinnedBackgroundId: null,
    pool: [],
    verseMode: 'inherit',
    pinnedVerseId: null,
    versePool: [],
    textStyle: null,
  };
}

export function isPoolOverride(override: MonitorOverrideRow | null | undefined): boolean {
  return override?.backgroundMode === 'pool';
}

/** Whether "Next image" can change this screen on its own (mirrors the main process rules). */
export function canAdvanceScreenImage(
  override: MonitorOverrideRow | null | undefined,
  assignment: BackgroundAssignment,
): boolean {
  if (override?.backgroundMode === 'pinned') return false;
  if (override?.backgroundMode === 'pool') return true;
  return assignment === 'different';
}

/** Whether "Next verse" can change this screen on its own (mirrors the main process rules). */
export function canAdvanceScreenVerse(
  override: MonitorOverrideRow | null | undefined,
  assignment: VerseAssignment,
): boolean {
  if (override?.verseMode === 'pinned') return false;
  if (override?.verseMode === 'pool') return true;
  return assignment === 'different';
}

/** Friendly description of how a screen gets its image, for captions. */
export function describeScreenBackground(
  override: MonitorOverrideRow | null | undefined,
  assignment: BackgroundAssignment,
): string {
  if (override?.backgroundMode === 'pinned') return 'one image';
  if (override?.backgroundMode === 'pool') {
    const count = override.pool.length;
    return `rotates ${count} selected ${count === 1 ? 'image' : 'images'}`;
  }
  return assignment === 'different'
    ? 'own image (main setting)'
    : 'same image as other screens (main setting)';
}

/** Friendly description of how a screen gets its text, for captions. */
export function describeScreenVerse(
  override: MonitorOverrideRow | null | undefined,
  assignment: VerseAssignment,
): string {
  if (override?.verseMode === 'pinned') return 'one verse';
  if (override?.verseMode === 'pool') {
    const count = override.versePool.length;
    return `rotates ${count} selected ${count === 1 ? 'verse' : 'verses'}`;
  }
  return assignment === 'different'
    ? 'own verse (main setting)'
    : 'same verse as other screens (main setting)';
}

/** Very short form of the image mode, for badges on the layout diagram. */
export function shortModeLabel(override: MonitorOverrideRow | null | undefined): string {
  if (override?.backgroundMode === 'pinned') return 'One';
  if (override?.backgroundMode === 'pool') return 'Rotating';
  return 'Main';
}

/** Very short form of the text mode, for badges on the layout diagram. */
export function shortVerseModeLabel(override: MonitorOverrideRow | null | undefined): string {
  if (override?.verseMode === 'pinned') return 'One';
  if (override?.verseMode === 'pool') return 'Rotating';
  return 'Main';
}

export type VerseFilter = 'all' | ItemKind;

export const VERSE_FILTERS: readonly { id: VerseFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'quran', label: 'Quran' },
  { id: 'hadith', label: 'Hadith' },
  { id: 'dua', label: 'Duas' },
  { id: 'user', label: 'My texts' },
];

/** Verses in one category (or all) whose text, translation or reference contains the query. */
export function filterVerses(
  verses: readonly VerseRow[],
  filter: VerseFilter,
  query: string,
): VerseRow[] {
  const q = query.trim().toLowerCase();
  return verses.filter((v) => {
    if (filter !== 'all' && v.kind !== filter) return false;
    if (q.length === 0) return true;
    return `${v.arabic ?? ''} ${v.english} ${v.reference ?? ''}`.toLowerCase().includes(q);
  });
}

/** True when the image is smaller than the screen in either direction. */
export function isLowResolutionFor(
  background: Pick<BackgroundWithThumbnail, 'width' | 'height'>,
  monitor: Pick<MonitorInfo, 'width' | 'height'>,
): boolean {
  return background.width < monitor.width || background.height < monitor.height;
}

/** Readable names for images: the credit for built-in ones, "Your image N" for imported ones. */
export function backgroundDisplayNames(
  backgrounds: readonly BackgroundWithThumbnail[],
): Map<string, string> {
  const names = new Map<string, string>();
  let userIndex = 0;
  for (const bg of backgrounds) {
    if (bg.builtin) {
      const credit = bg.credit?.trim();
      const plain = credit ? /^VerseWall plain color \((.+)\)$/.exec(credit)?.[1] : undefined;
      names.set(bg.id, plain ?? (credit || `Built-in image (${bg.width}×${bg.height})`));
    } else {
      userIndex += 1;
      names.set(bg.id, `Your image ${userIndex}`);
    }
  }
  return names;
}

/** The image a screen currently shows, if known. Ignores entries of disconnected monitors. */
export function currentBackgroundId(
  content: Pick<ContentListPayload, 'lastApplied'>,
  monitorId: string,
): string | null {
  const last = content.lastApplied;
  if (!last) return null;
  return last.monitorBackgroundIds[monitorId] ?? last.globalBackgroundId ?? null;
}

/** The verse a screen currently shows, if known. Ignores entries of disconnected monitors. */
export function currentVerseId(
  content: Pick<ContentListPayload, 'lastApplied'>,
  monitorId: string,
): string | null {
  const last = content.lastApplied;
  if (!last) return null;
  return last.monitorVerseIds?.[monitorId] ?? last.verseId ?? null;
}

export interface LayoutBox {
  monitorId: string;
  leftPct: number;
  topPct: number;
  widthPct: number;
  heightPct: number;
}

export interface MonitorLayout {
  spanWidth: number;
  spanHeight: number;
  boxes: LayoutBox[];
}

/** Positions of every monitor in percent of the bounding box of the whole arrangement. */
export function computeMonitorLayout(monitors: readonly MonitorInfo[]): MonitorLayout {
  if (monitors.length === 0) return { spanWidth: 16, spanHeight: 9, boxes: [] };
  const minX = Math.min(...monitors.map((m) => m.x));
  const minY = Math.min(...monitors.map((m) => m.y));
  const maxX = Math.max(...monitors.map((m) => m.x + m.width));
  const maxY = Math.max(...monitors.map((m) => m.y + m.height));
  const spanWidth = Math.max(1, maxX - minX);
  const spanHeight = Math.max(1, maxY - minY);
  return {
    spanWidth,
    spanHeight,
    boxes: monitors.map((m) => ({
      monitorId: m.id,
      leftPct: ((m.x - minX) / spanWidth) * 100,
      topPct: ((m.y - minY) / spanHeight) * 100,
      widthPct: (m.width / spanWidth) * 100,
      heightPct: (m.height / spanHeight) * 100,
    })),
  };
}

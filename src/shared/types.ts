export type ItemKind = 'quran' | 'hadith' | 'dua' | 'user';

export interface TextStyle {
  arabicColor: string;
  englishColor: string;
  referenceColor: string;
  backdropStrength: number; // 0..0.8, default 0.45
  fontScale: number; // 0.8..1.3, default 1
  showTranslatorCredit: boolean; // default true
}

export interface MonitorInfo {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  wallpaper?: string;
}

export type BackgroundAssignment = 'same' | 'different';
export type VerseAssignment = 'same' | 'different';

export interface AppSettings {
  intervalMinutes: number; // default 30, minimum 5
  enabledKinds: ItemKind[];
  style: TextStyle;
  paused: boolean;
  applyToLockScreen: boolean;
  backgroundAssignment: BackgroundAssignment; // default 'same'
  verseAssignment: VerseAssignment; // default 'same'
  startWithWindows: boolean; // default true
  nextChangeAt: number; // epoch ms
  originalWallpapers: Record<string, string>;
}

export interface VerseRow {
  id: string;
  kind: ItemKind;
  arabic: string | null;
  english: string;
  reference: string | null;
  sourceId: string | null;
  builtin: boolean;
  demo: boolean;
  enabled: boolean;
  createdAt: number;
}

export interface BackgroundRow {
  id: string;
  file: string;
  width: number;
  height: number;
  focalX: number;
  focalY: number;
  zoom: number;
  suggestedTextColor: string | null;
  credit: string | null;
  builtin: boolean;
  demo: boolean;
  enabled: boolean;
  createdAt: number;
}

export type BackgroundMode = 'inherit' | 'pinned' | 'pool';
export type VerseMode = 'inherit' | 'pinned' | 'pool';

export interface MonitorOverrideRow {
  monitorId: string;
  backgroundMode: BackgroundMode;
  pinnedBackgroundId: string | null;
  pool: string[];
  verseMode: VerseMode;
  pinnedVerseId: string | null;
  versePool: string[];
  textStyle: TextStyle | null;
}

export const DEFAULT_TEXT_STYLE: TextStyle = {
  arabicColor: '#F7F3E8',
  englishColor: '#F7F3E8',
  referenceColor: '#F7F3E8',
  backdropStrength: 0.45,
  fontScale: 1,
  showTranslatorCredit: false,
};

export const DEFAULT_APP_SETTINGS: AppSettings = {
  intervalMinutes: 30,
  enabledKinds: ['quran', 'hadith', 'dua', 'user'],
  style: DEFAULT_TEXT_STYLE,
  paused: false,
  applyToLockScreen: false,
  backgroundAssignment: 'same',
  verseAssignment: 'same',
  startWithWindows: true,
  nextChangeAt: 0,
  originalWallpapers: {},
};

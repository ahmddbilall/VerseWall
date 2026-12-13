import type { VerseWallIpcApi } from '../shared/ipc';

declare global {
  interface Window {
    versewall: VerseWallIpcApi;
  }
}

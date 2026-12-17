import { contextBridge, ipcRenderer } from 'electron';
import type { VerseWallIpcApi } from '../shared/ipc';

const api: VerseWallIpcApi = {
  contentList: () => ipcRenderer.invoke('content:list'),
  verseAdd: (input) => ipcRenderer.invoke('verse:add', input),
  verseUpdate: (input) => ipcRenderer.invoke('verse:update', input),
  verseDelete: (input) => ipcRenderer.invoke('verse:delete', input),
  verseSetEnabled: (input) => ipcRenderer.invoke('verse:setEnabled', input),
  backgroundImport: () => ipcRenderer.invoke('background:import'),
  backgroundImportFolder: () => ipcRenderer.invoke('background:importFolder'),
  backgroundUpdate: (input) => ipcRenderer.invoke('background:update', input),
  backgroundDelete: (input) => ipcRenderer.invoke('background:delete', input),
  backgroundSetGroupEnabled: (input) => ipcRenderer.invoke('background:setGroupEnabled', input),
  settingsGet: () => ipcRenderer.invoke('settings:get'),
  settingsSet: (input) => ipcRenderer.invoke('settings:set', input),
  monitorsList: () => ipcRenderer.invoke('monitors:list'),
  overrideGet: (input) => ipcRenderer.invoke('override:get', input),
  overrideSet: (input) => ipcRenderer.invoke('override:set', input),
  overrideList: () => ipcRenderer.invoke('override:list'),
  overrideReset: (input) => ipcRenderer.invoke('override:reset', input),
  monitorNextBackground: (input) => ipcRenderer.invoke('monitor:nextBackground', input),
  monitorNextVerse: (input) => ipcRenderer.invoke('monitor:nextVerse', input),
  previewRender: (input) => ipcRenderer.invoke('preview:render', input ?? {}),
  wallpaperNext: () => ipcRenderer.invoke('wallpaper:next'),
  wallpaperApplyNow: () => ipcRenderer.invoke('wallpaper:applyNow'),
  wallpaperRestoreOriginal: () => ipcRenderer.invoke('wallpaper:restoreOriginal'),
  windowControl: (action) => ipcRenderer.invoke('window:control', action),
  onStateChanged: (cb) => {
    const listener = (): void => cb();
    ipcRenderer.on('state:changed', listener);
    return () => {
      ipcRenderer.removeListener('state:changed', listener);
    };
  },
};

contextBridge.exposeInMainWorld('versewall', api);

import { app, BrowserWindow, dialog, Menu, powerMonitor, screen, session } from 'electron';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type Database from 'better-sqlite3';
import {
  getAppSettings,
  loadContentBundleFromFile,
  openDatabase,
  seedFromContentBundle,
} from './db';
import { FakeWallpaperHelper, parseFakeMonitors } from './fakeHelper';
import { NativeWallpaperHelper, resolveHelperExePath, type WallpaperHelper } from './helperClient';
import { registerIpcHandlers } from './ipc';
import { RenderHost } from './renderHost';
import { WallpaperScheduler } from './scheduler';
import { resolveTrayIconCandidates, TrayController } from './tray';

let db: Database.Database | null = null;
let scheduler: WallpaperScheduler | null = null;
let tray: TrayController | null = null;
let mainWindow: BrowserWindow | null = null;
let isQuitting = false;

function showStartupError(err: unknown): void {
  const message = err instanceof Error ? err.message : String(err);
  console.error('VerseWall failed to start', err);
  dialog.showErrorBox(
    'VerseWall could not start',
    `${message}\n\nCheck that the application is fully installed and try reinstalling it if a bundled file is missing.`,
  );
  app.quit();
}

/** Fire-and-forget helper: logs instead of producing an unhandled rejection. */
function logBackgroundFailure(label: string, task: Promise<unknown>): void {
  task.catch((err: unknown) => {
    console.error(`${label} failed`, err);
  });
}

function resolveResourcesDir(): string {
  const candidates = [
    join(app.getAppPath(), 'resources'),
    join(process.resourcesPath, 'resources'),
  ];
  for (const candidate of candidates) {
    if (existsSync(join(candidate, 'content.json'))) {
      return candidate;
    }
  }
  throw new Error(`Missing resources/content.json. Checked: ${candidates.join(', ')}`);
}

function resolveFontsDir(): string {
  const candidates = [
    join(app.getAppPath(), 'assets', 'fonts'),
    join(process.resourcesPath, 'assets', 'fonts'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(`Missing assets/fonts directory. Checked: ${candidates.join(', ')}`);
}

function createOrShowSettingsWindow(): BrowserWindow {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    return mainWindow;
  }

  const win = new BrowserWindow({
    width: 1100,
    height: 720,
    minWidth: 880,
    minHeight: 600,
    show: false,
    title: 'VerseWall',
    titleBarStyle: 'hidden',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setMenuBarVisibility(false);

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, targetUrl) => {
    const allowedLocal =
      Boolean(process.env['ELECTRON_RENDERER_URL']) &&
      targetUrl.startsWith(process.env['ELECTRON_RENDERER_URL'] as string);
    if (!targetUrl.startsWith('file://') && !allowedLocal) {
      event.preventDefault();
    }
  });

  win.on('ready-to-show', () => {
    win.show();
  });

  win.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      win.hide();
    }
  });

  win.on('closed', () => {
    mainWindow = null;
  });

  if (process.env['ELECTRON_RENDERER_URL']) {
    void win.loadURL(process.env['ELECTRON_RENDERER_URL']).catch(showStartupError);
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html')).catch(showStartupError);
  }

  mainWindow = win;
  return win;
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    createOrShowSettingsWindow();
  });

  const appReady = app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    // Safety net: block all outbound network requests at runtime.
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
      const url = details.url;
      const isLocalDev =
        Boolean(process.env['ELECTRON_RENDERER_URL']) &&
        url.startsWith(process.env['ELECTRON_RENDERER_URL'] as string);
      const allowed =
        url.startsWith('file://') ||
        url.startsWith('data:') ||
        url.startsWith('blob:') ||
        isLocalDev;
      callback({ cancel: !allowed });
    });

    const userDataDir = app.getPath('userData');
    const resourcesDir = resolveResourcesDir();
    const fontsDir = resolveFontsDir();

    const database = openDatabase(join(userDataDir, 'versewall.db'));
    db = database;
    const bundle = loadContentBundleFromFile(join(resourcesDir, 'content.json'));
    seedFromContentBundle(database, bundle);

    const renderedDir = resolve(userDataDir, 'rendered');
    const originalDir = resolve(userDataDir, 'original');
    // Development and tests only: simulated screens that never touch Windows wallpapers.
    const fakeMonitorsJson = process.env['VERSEWALL_FAKE_MONITORS'];
    let helper: WallpaperHelper;
    if (!app.isPackaged && fakeMonitorsJson) {
      helper = new FakeWallpaperHelper(parseFakeMonitors(fakeMonitorsJson));
    } else {
      const helperExe = resolveHelperExePath({
        isPackaged: app.isPackaged,
        appPath: app.getAppPath(),
        resourcesPath: process.resourcesPath,
      });
      helper = new NativeWallpaperHelper({
        exePath: helperExe,
        allowedDirs: [renderedDir, originalDir],
      });
    }

    const renderer = new RenderHost({
      preloadPath: join(__dirname, '../preload/renderHost.js'),
      renderHtmlPath: join(__dirname, '../renderer/render-host.html'),
      renderUrl: process.env['ELECTRON_RENDERER_URL']
        ? `${process.env['ELECTRON_RENDERER_URL']}/render-host.html`
        : undefined,
      fontsDir,
    });

    const notifyStateChanged = (): void => {
      tray?.refreshMenu();
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('state:changed');
      }
    };

    const activeScheduler = new WallpaperScheduler({
      db: database,
      helper,
      renderer,
      userDataDir,
      resourcesDir,
      onStateChanged: notifyStateChanged,
    });
    scheduler = activeScheduler;

    registerIpcHandlers({
      db: database,
      helper,
      scheduler: activeScheduler,
      userDataDir,
      resourcesDir,
      fontsDir,
      getMainWindow: () => mainWindow,
      notifyStateChanged,
    });

    tray = new TrayController({
      iconPaths: resolveTrayIconCandidates({
        isPackaged: app.isPackaged,
        appPath: app.getAppPath(),
        resourcesPath: process.resourcesPath,
      }),
      isPaused: () => getAppSettings(database).paused,
      onNextNow: () => {
        logBackgroundFailure('Tray "Next now"', activeScheduler.nextNow());
      },
      onTogglePause: () => {
        const paused = getAppSettings(database).paused;
        logBackgroundFailure('Tray pause/resume', activeScheduler.setPaused(!paused));
      },
      onOpenSettings: () => {
        createOrShowSettingsWindow();
      },
      onRestoreOriginal: () => {
        logBackgroundFailure('Tray restore original', activeScheduler.restoreOriginalWallpaper());
      },
      onQuit: () => {
        isQuitting = true;
        app.quit();
      },
    });
    tray.create();

    powerMonitor.on('resume', () => {
      activeScheduler.onPowerResumeOrUnlock();
    });
    powerMonitor.on('unlock-screen', () => {
      activeScheduler.onPowerResumeOrUnlock();
    });

    screen.on('display-added', () => {
      activeScheduler.onDisplayChanged();
    });
    screen.on('display-removed', () => {
      activeScheduler.onDisplayChanged();
    });
    screen.on('display-metrics-changed', () => {
      activeScheduler.onDisplayChanged();
    });

    createOrShowSettingsWindow();

    if (process.env['VERSEWALL_SKIP_INITIAL_ROTATION'] !== '1') {
      await activeScheduler.start();
    }
  });
  void appReady.catch(showStartupError);
}

app.on('before-quit', () => {
  isQuitting = true;
});

app.on('will-quit', () => {
  scheduler?.dispose();
  scheduler = null;
  tray?.destroy();
  tray = null;
  if (db) {
    db.close();
    db = null;
  }
});

app.on('window-all-closed', () => {
  // Keep tray app alive when settings window is closed.
});

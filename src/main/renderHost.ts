import { BrowserWindow, ipcMain } from 'electron';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import type { RenderHostJobResult, RenderHostReply } from '../preload/renderHost';
import { BUNDLED_FONTS } from '../shared/fontAssets';
import { NoFitError, type LayoutVerseInput } from '../shared/layout';
import type { TextStyle } from '../shared/types';

export interface RenderRequest {
  width: number;
  height: number;
  backgroundPath: string;
  focalX: number;
  focalY: number;
  zoom: number;
  verse: LayoutVerseInput;
  style: TextStyle;
}

function getMimeType(filePath: string): string {
  const ext = extname(filePath).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  return 'image/jpeg';
}

/**
 * Hosts a hidden Chromium BrowserWindow on demand to execute the shared
 * OffscreenCanvas renderWallpaper pipeline and closes it after use.
 */
export class RenderHost {
  private win: BrowserWindow | null = null;
  private readyPromise: Promise<void> | null = null;
  private pendingJobs = new Map<
    string,
    { resolve: (res: RenderHostJobResult) => void; reject: (err: Error) => void }
  >();
  private listenersAttached = false;

  constructor(
    private readonly options: {
      preloadPath: string;
      renderHtmlPath: string;
      renderUrl?: string;
      fontsDir: string;
    },
  ) {}

  private attachIpcListeners(): void {
    if (this.listenersAttached) return;
    this.listenersAttached = true;

    ipcMain.on('render-host:result', (_event, reply: RenderHostReply) => {
      const pending = this.pendingJobs.get(reply.jobId);
      if (!pending) return;
      this.pendingJobs.delete(reply.jobId);

      if (reply.ok) {
        pending.resolve(reply);
      } else if (reply.errorCode === 'NO_FIT') {
        pending.reject(new NoFitError(reply.message));
      } else {
        pending.reject(new Error(reply.message));
      }
    });
  }

  private async ensureWindowReady(): Promise<BrowserWindow> {
    if (this.win && !this.win.isDestroyed() && this.readyPromise) {
      await this.readyPromise;
      return this.win;
    }

    this.attachIpcListeners();

    const win = new BrowserWindow({
      show: false,
      width: 640,
      height: 480,
      webPreferences: {
        preload: this.options.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
      },
    });
    this.win = win;

    win.on('closed', () => {
      for (const pending of this.pendingJobs.values()) {
        pending.reject(new Error('Render host window closed before job finished'));
      }
      this.pendingJobs.clear();
      this.win = null;
      this.readyPromise = null;
    });

    this.readyPromise = new Promise<void>((resolveReady, rejectReady) => {
      const onReady = (event: Electron.IpcMainEvent): void => {
        if (event.sender !== win.webContents) return;
        ipcMain.removeListener('render-host:ready', onReady);

        const fontBuffers: Record<string, Uint8Array> = {};
        for (const font of BUNDLED_FONTS) {
          fontBuffers[font.family] = readFileSync(join(this.options.fontsDir, font.fileName));
        }

        const onFontsLoaded = (fontEvent: Electron.IpcMainEvent): void => {
          if (fontEvent.sender !== win.webContents) return;
          ipcMain.removeListener('render-host:fonts-loaded', onFontsLoaded);
          resolveReady();
        };
        ipcMain.on('render-host:fonts-loaded', onFontsLoaded);
        win.webContents.send('render-host:init-fonts', fontBuffers);
      };

      ipcMain.on('render-host:ready', onReady);
      win.webContents.once('did-fail-load', (_e, _code, desc) => {
        ipcMain.removeListener('render-host:ready', onReady);
        rejectReady(new Error(`Render host failed to load: ${desc}`));
      });
    });

    if (this.options.renderUrl) {
      await win.loadURL(this.options.renderUrl);
    } else {
      await win.loadFile(this.options.renderHtmlPath);
    }

    await this.readyPromise;
    return win;
  }

  async render(request: RenderRequest): Promise<RenderHostJobResult> {
    const win = await this.ensureWindowReady();
    const backgroundBytes = readFileSync(request.backgroundPath);
    const jobId = randomUUID();

    return new Promise<RenderHostJobResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pendingJobs.delete(jobId)) {
          reject(new Error('Render job timed out after 15000ms'));
        }
      }, 15_000);

      this.pendingJobs.set(jobId, {
        resolve: (res) => {
          clearTimeout(timer);
          resolve(res);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      win.webContents.send('render-host:job', {
        jobId,
        width: request.width,
        height: request.height,
        backgroundBytes,
        backgroundMimeType: getMimeType(request.backgroundPath),
        focalX: request.focalX,
        focalY: request.focalY,
        zoom: request.zoom,
        verse: request.verse,
        style: request.style,
      });
    });
  }

  destroy(): void {
    if (this.win && !this.win.isDestroyed()) {
      this.win.destroy();
    }
    this.win = null;
    this.readyPromise = null;
  }
}

import { contextBridge, ipcRenderer } from 'electron';
import type { ContrastCheckResult, RgbColor } from '../shared/contrast';
import type { ComputedLayout, LayoutVerseInput } from '../shared/layout';
import type { TextStyle } from '../shared/types';

export interface RenderHostJob {
  jobId: string;
  width: number;
  height: number;
  backgroundBytes: Uint8Array;
  backgroundMimeType: string;
  focalX: number;
  focalY: number;
  zoom: number;
  verse: LayoutVerseInput;
  style: TextStyle;
}

export interface RenderHostJobResult {
  jobId: string;
  ok: true;
  pngBytes: Uint8Array;
  layout: ComputedLayout;
  avgRegionColor: RgbColor;
  contrast: ContrastCheckResult;
}

export interface RenderHostJobError {
  jobId: string;
  ok: false;
  errorCode: string;
  message: string;
}

export type RenderHostReply = RenderHostJobResult | RenderHostJobError;

export interface RenderHostBridge {
  onInitFonts: (cb: (fontBuffers: Record<string, Uint8Array>) => void) => void;
  onRenderJob: (cb: (job: RenderHostJob) => void) => void;
  sendReady: () => void;
  sendFontsLoaded: () => void;
  sendRenderResult: (reply: RenderHostReply) => void;
}

const bridge: RenderHostBridge = {
  onInitFonts: (cb) => {
    ipcRenderer.on('render-host:init-fonts', (_event, fontBuffers: Record<string, Uint8Array>) => {
      cb(fontBuffers);
    });
  },
  onRenderJob: (cb) => {
    ipcRenderer.on('render-host:job', (_event, job: RenderHostJob) => {
      cb(job);
    });
  },
  sendReady: () => {
    ipcRenderer.send('render-host:ready');
  },
  sendFontsLoaded: () => {
    ipcRenderer.send('render-host:fonts-loaded');
  },
  sendRenderResult: (reply) => {
    ipcRenderer.send('render-host:result', reply);
  },
};

contextBridge.exposeInMainWorld('renderHost', bridge);

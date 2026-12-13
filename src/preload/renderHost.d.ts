import type { RenderHostBridge } from './renderHost';

declare global {
  interface Window {
    renderHost: RenderHostBridge;
  }
}

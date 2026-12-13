import { ensureCanvasFontsLoaded } from '@shared/fonts';
import { NoFitError } from '@shared/layout';
import { renderWallpaper } from '@shared/render';
import type { RenderHostJob } from '../../preload/renderHost';

let fontsPromise: Promise<void> | null = null;

window.renderHost.onInitFonts((fontBuffers) => {
  const promise = ensureCanvasFontsLoaded(fontBuffers);
  fontsPromise = promise;
  void promise.then(() => {
    window.renderHost.sendFontsLoaded();
  });
});

window.renderHost.onRenderJob((job: RenderHostJob) => {
  void handleJob(job);
});

async function handleJob(job: RenderHostJob): Promise<void> {
  let bitmap: ImageBitmap | null = null;
  try {
    if (fontsPromise) {
      await fontsPromise;
    }
    const copy = job.backgroundBytes.slice();
    const blob = new Blob([copy], { type: job.backgroundMimeType });
    bitmap = await createImageBitmap(blob);

    const result = await renderWallpaper({
      width: job.width,
      height: job.height,
      background: {
        bitmap,
        width: bitmap.width,
        height: bitmap.height,
        focalX: job.focalX,
        focalY: job.focalY,
        zoom: job.zoom,
      },
      verse: job.verse,
      style: job.style,
    });

    window.renderHost.sendRenderResult({
      jobId: job.jobId,
      ok: true,
      pngBytes: result.pngBytes,
      layout: result.layout,
      avgRegionColor: result.avgRegionColor,
      contrast: result.contrast,
    });
  } catch (err: unknown) {
    const errorCode = err instanceof NoFitError ? err.code : 'RENDER_ERROR';
    window.renderHost.sendRenderResult({
      jobId: job.jobId,
      ok: false,
      errorCode,
      message: err instanceof Error ? err.message : String(err),
    });
  } finally {
    if (bitmap) {
      bitmap.close();
    }
  }
}

window.renderHost.sendReady();

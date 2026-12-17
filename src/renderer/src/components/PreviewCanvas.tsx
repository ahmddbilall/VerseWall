import { useEffect, useRef, useState } from 'react';
import type { ContrastCheckResult } from '@shared/contrast';
import { ensureCanvasFontsLoaded } from '@shared/fonts';
import { renderWallpaper } from '@shared/render';
import type { PreviewRenderPayload } from '@shared/ipc';
import type { TextStyle } from '@shared/types';

const MAX_CONCURRENT_RENDERS = 2;
let activeRenders = 0;
const renderWaiters: (() => void)[] = [];

/** Limits how many previews decode and draw at once so several 4K screens cannot freeze the UI. */
async function acquireRenderSlot(): Promise<() => void> {
  if (activeRenders >= MAX_CONCURRENT_RENDERS) {
    await new Promise<void>((resolve) => renderWaiters.push(resolve));
  } else {
    activeRenders += 1;
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const next = renderWaiters.shift();
    if (next) next();
    else activeRenders -= 1;
  };
}

export interface PreviewCanvasProps {
  monitorId?: string;
  verseId?: string;
  backgroundId?: string;
  styleOverride?: TextStyle;
  focalOverride?: { focalX: number; focalY: number };
  refreshKey?: number | string;
  fontBuffers: Record<string, Uint8Array>;
  /**
   * Caps the pixel width of the rendered preview. The height scales with it and the text layout
   * (which is measured in units of min(width, height) / 100) stays proportional to the real one.
   */
  maxRenderWidth?: number;
  /** Compact frames (screen tiles, editors) have no minimum height. */
  variant?: 'hero' | 'compact';
  /** Known screen size, so the frame has the right shape before the first render. */
  aspect?: { width: number; height: number };
  /** Hides the "Preview size" caption. */
  hideMeta?: boolean;
  /** Prefix for the image's accessible name, for example "Screen 2". */
  label?: string;
  onContrastComputed?: (contrast: ContrastCheckResult) => void;
}

export function PreviewCanvas({
  monitorId,
  verseId,
  backgroundId,
  styleOverride,
  focalOverride,
  refreshKey,
  fontBuffers,
  maxRenderWidth,
  variant = 'hero',
  aspect,
  hideMeta = false,
  label,
  onContrastComputed,
}: PreviewCanvasProps) {
  const [payload, setPayload] = useState<PreviewRenderPayload | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [rendering, setRendering] = useState(false);
  const renderTokenRef = useRef(0);
  const urlRef = useRef<string | null>(null);
  const contrastCallbackRef = useRef(onContrastComputed);
  contrastCallbackRef.current = onContrastComputed;

  useEffect(() => {
    let cancelled = false;
    setErrorMsg(null);
    void window.versewall
      .previewRender({ monitorId, verseId, backgroundId })
      .then((res) => {
        if (cancelled) return;
        if (!res.ok) {
          setErrorMsg(res.message);
          return;
        }
        setPayload(res.data);
      })
      .catch((err: unknown) => {
        if (!cancelled) setErrorMsg(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [monitorId, verseId, backgroundId, refreshKey]);

  useEffect(() => {
    if (!payload || Object.keys(fontBuffers).length === 0) return;
    const token = ++renderTokenRef.current;

    const isStale = (): boolean => token !== renderTokenRef.current;
    const scale =
      maxRenderWidth !== undefined && maxRenderWidth > 0 && payload.width > maxRenderWidth
        ? maxRenderWidth / payload.width
        : 1;
    const renderWidth = Math.max(1, Math.round(payload.width * scale));
    const renderHeight = Math.max(1, Math.round(payload.height * scale));

    const timer = setTimeout(() => {
      void (async () => {
        const release = await acquireRenderSlot();
        if (isStale()) {
          release();
          return;
        }
        setRendering(true);
        setErrorMsg(null);
        let bitmap: ImageBitmap | null = null;
        try {
          await ensureCanvasFontsLoaded(fontBuffers);
          const copy = payload.backgroundBytes.slice();
          const blob = new Blob([copy], { type: payload.backgroundMimeType });
          bitmap = await createImageBitmap(blob);

          const result = await renderWallpaper({
            width: renderWidth,
            height: renderHeight,
            background: {
              bitmap,
              width: bitmap.width,
              height: bitmap.height,
              focalX: focalOverride?.focalX ?? payload.focalX,
              focalY: focalOverride?.focalY ?? payload.focalY,
              zoom: payload.zoom,
            },
            verse: payload.verse,
            style: styleOverride ?? payload.style,
          });

          if (isStale()) return;

          const pngBlob = new Blob([result.pngBytes.slice()], { type: 'image/png' });
          const nextUrl = URL.createObjectURL(pngBlob);
          if (urlRef.current) {
            URL.revokeObjectURL(urlRef.current);
          }
          urlRef.current = nextUrl;
          setPreviewUrl(nextUrl);
          contrastCallbackRef.current?.(result.contrast);
        } catch (err: unknown) {
          if (!isStale()) {
            setErrorMsg(err instanceof Error ? err.message : String(err));
          }
        } finally {
          if (bitmap) bitmap.close();
          release();
          if (!isStale()) {
            setRendering(false);
          }
        }
      })();
    }, 60);

    return () => {
      clearTimeout(timer);
    };
  }, [payload, styleOverride, focalOverride, fontBuffers, maxRenderWidth]);

  useEffect(() => {
    return () => {
      // Invalidates any render still in flight so it cannot update state after unmount.
      renderTokenRef.current += 1;
      if (urlRef.current) {
        URL.revokeObjectURL(urlRef.current);
        urlRef.current = null;
      }
    };
  }, []);

  return (
    <div>
      <div
        className={`preview-frame${variant === 'compact' ? ' is-compact' : ''}`}
        aria-busy={rendering}
        style={{
          aspectRatio: `${payload?.width ?? aspect?.width ?? 16}/${payload?.height ?? aspect?.height ?? 9}`,
        }}
      >
        {previewUrl ? (
          <img
            src={previewUrl}
            alt={[
              label ? `${label} wallpaper preview` : 'Wallpaper preview',
              payload?.verse.arabic,
              payload?.verse.english,
              payload?.verse.reference,
            ]
              .filter(Boolean)
              .join('. ')}
            data-testid="live-preview-img"
          />
        ) : (
          <span className="muted">{errorMsg ?? 'Rendering preview...'}</span>
        )}
      </div>
      {errorMsg && previewUrl && <p className="banner-error">{errorMsg}</p>}
      {payload && !hideMeta && (
        <p className="muted" data-testid="preview-meta">
          Preview size: {payload.width}×{payload.height} px
          {rendering ? ' (updating...)' : ''}
        </p>
      )}
    </div>
  );
}

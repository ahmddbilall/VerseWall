import { useEffect, useRef, useState } from 'react';
import type { ContrastCheckResult } from '@shared/contrast';
import { ensureCanvasFontsLoaded } from '@shared/fonts';
import { renderWallpaper } from '@shared/render';
import type { PreviewRenderPayload } from '@shared/ipc';
import type { TextStyle } from '@shared/types';

export interface PreviewCanvasProps {
  monitorId?: string;
  verseId?: string;
  backgroundId?: string;
  styleOverride?: TextStyle;
  focalOverride?: { focalX: number; focalY: number };
  refreshKey?: number | string;
  fontBuffers: Record<string, Uint8Array>;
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
  onContrastComputed,
}: PreviewCanvasProps) {
  const [payload, setPayload] = useState<PreviewRenderPayload | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [rendering, setRendering] = useState(false);
  const renderTokenRef = useRef(0);
  const urlRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setErrorMsg(null);
    void window.versewall.previewRender({ monitorId, verseId, backgroundId }).then((res) => {
      if (cancelled) return;
      if (!res.ok) {
        setErrorMsg(res.message);
        return;
      }
      setPayload(res.data);
    });
    return () => {
      cancelled = true;
    };
  }, [monitorId, verseId, backgroundId, refreshKey]);

  useEffect(() => {
    if (!payload || Object.keys(fontBuffers).length === 0) return;
    const token = ++renderTokenRef.current;

    const timer = setTimeout(() => {
      void (async () => {
        setRendering(true);
        setErrorMsg(null);
        let bitmap: ImageBitmap | null = null;
        try {
          await ensureCanvasFontsLoaded(fontBuffers);
          const copy = payload.backgroundBytes.slice();
          const blob = new Blob([copy], { type: payload.backgroundMimeType });
          bitmap = await createImageBitmap(blob);

          const result = await renderWallpaper({
            width: payload.width,
            height: payload.height,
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

          if (token !== renderTokenRef.current) return;

          const pngBlob = new Blob([result.pngBytes.slice()], { type: 'image/png' });
          const nextUrl = URL.createObjectURL(pngBlob);
          if (urlRef.current) {
            URL.revokeObjectURL(urlRef.current);
          }
          urlRef.current = nextUrl;
          setPreviewUrl(nextUrl);
          onContrastComputed?.(result.contrast);
        } catch (err: unknown) {
          if (token === renderTokenRef.current) {
            setErrorMsg(err instanceof Error ? err.message : String(err));
          }
        } finally {
          if (bitmap) bitmap.close();
          if (token === renderTokenRef.current) {
            setRendering(false);
          }
        }
      })();
    }, 60);

    return () => {
      clearTimeout(timer);
    };
  }, [payload, styleOverride, focalOverride, fontBuffers, onContrastComputed]);

  useEffect(() => {
    return () => {
      if (urlRef.current) {
        URL.revokeObjectURL(urlRef.current);
        urlRef.current = null;
      }
    };
  }, []);

  return (
    <div>
      <div
        className="preview-frame"
        aria-busy={rendering}
        style={{
          aspectRatio: `${payload?.width ?? 16}/${payload?.height ?? 9}`,
        }}
      >
        {previewUrl ? (
          <img
            src={previewUrl}
            alt={[
              'Wallpaper preview',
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
      {payload && (
        <p className="muted" data-testid="preview-meta">
          Preview size: {payload.width}×{payload.height} px
          {rendering ? ' (updating...)' : ''}
        </p>
      )}
    </div>
  );
}

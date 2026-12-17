import { useEffect, useMemo, useState } from 'react';
import type { ContentListPayload } from '@shared/ipc';
import type { AppSettings, MonitorInfo, MonitorOverrideRow } from '@shared/types';
import {
  canAdvanceScreenImage,
  canAdvanceScreenVerse,
  currentVerseId,
  describeScreenBackground,
  describeScreenVerse,
  numberMonitors,
  screenLabel,
  screenName,
  screenSize,
} from '../screens';
import { PreviewCanvas } from './PreviewCanvas';

/** Multi-screen previews are drawn at most this wide; they are shown far smaller than that. */
const TILE_RENDER_WIDTH = 720;
/** Target height of a preview row in CSS pixels; widths follow each screen's aspect ratio. */
const TILE_TARGET_HEIGHT = 170;
const TILE_MIN_WIDTH = 150;
/** Previews never grow taller than this, so portrait screens do not dominate the page. */
const TILE_MAX_HEIGHT = 300;

interface HomePageProps {
  settings: AppSettings;
  content: ContentListPayload;
  monitors: MonitorInfo[];
  overrides: MonitorOverrideRow[];
  refreshKey: number;
  onRefresh: () => void;
  onOpenScreen: (monitorId: string) => void;
}

interface ScreenMessage {
  kind: 'ok' | 'error';
  text: string;
}

function formatRemaining(nextChangeAt: number, paused: boolean, nowMs: number): string {
  if (paused) return 'Paused';
  if (!nextChangeAt) return 'Pending';
  const diffSec = Math.max(0, Math.floor((nextChangeAt - nowMs) / 1000));
  const hrs = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  if (hrs > 0) return `${hrs}h ${mins}m ${secs}s`;
  return `${mins}m ${secs}s`;
}

export function HomePage({
  settings,
  content,
  monitors,
  overrides,
  refreshKey,
  onRefresh,
  onOpenScreen,
}: HomePageProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [screenBusy, setScreenBusy] = useState<Record<string, boolean>>({});
  const [screenMessages, setScreenMessages] = useState<Record<string, ScreenMessage>>({});

  const numbered = useMemo(() => numberMonitors(monitors), [monitors]);
  const multi = numbered.length > 1;

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const currentVerse = content.lastApplied
    ? content.verses.find((v) => v.id === content.lastApplied?.verseId)
    : undefined;
  // One entry per screen, in screen order. Screens showing the same verse collapse into one summary.
  const screenVerses = numbered.flatMap((entry) => {
    const id = currentVerseId(content, entry.monitor.id);
    const verse = id ? content.verses.find((v) => v.id === id) : undefined;
    return verse ? [{ entry, verse }] : [];
  });
  const versesDiffer = new Set(screenVerses.map((item) => item.verse.id)).size > 1;

  async function runAction(
    action: () => Promise<{ ok: true } | { ok: false; message: string }>,
    successMessage?: string,
  ): Promise<void> {
    setBusy(true);
    setActionMessage(null);
    try {
      const result = await action();
      if (!result.ok) {
        setActionMessage(result.message);
        return;
      }
      if (successMessage) setActionMessage(successMessage);
      onRefresh();
    } catch (err: unknown) {
      setActionMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const handleNext = (): Promise<void> => runAction(() => window.versewall.wallpaperNext());
  const handleApplyNow = (): Promise<void> =>
    runAction(
      () => window.versewall.wallpaperApplyNow(),
      multi ? 'Wallpaper updated on every screen.' : 'Wallpaper updated.',
    );
  const handleTogglePause = (): Promise<void> =>
    runAction(() => window.versewall.settingsSet({ paused: !settings.paused }));

  async function handleScreenNext(monitorId: string, kind: 'image' | 'verse'): Promise<void> {
    setScreenBusy((prev) => ({ ...prev, [monitorId]: true }));
    setScreenMessages((prev) => {
      const { [monitorId]: _removed, ...rest } = prev;
      return rest;
    });
    try {
      const result =
        kind === 'image'
          ? await window.versewall.monitorNextBackground({ monitorId })
          : await window.versewall.monitorNextVerse({ monitorId });
      if (!result.ok) {
        setScreenMessages((prev) => ({
          ...prev,
          [monitorId]: { kind: 'error', text: result.message },
        }));
        return;
      }
      onRefresh();
    } catch (err: unknown) {
      setScreenMessages((prev) => ({
        ...prev,
        [monitorId]: { kind: 'error', text: err instanceof Error ? err.message : String(err) },
      }));
    } finally {
      setScreenBusy((prev) => ({ ...prev, [monitorId]: false }));
    }
  }

  const overrideFor = (monitorId: string): MonitorOverrideRow | undefined =>
    overrides.find((o) => o.monitorId === monitorId);

  const singleMonitor = numbered[0]?.monitor;

  return (
    <section className="now-page" aria-labelledby="home-heading">
      <div className="page-header">
        <div>
          <h1 id="home-heading">Now</h1>
          <p className="page-description">
            {multi
              ? `Live previews of all ${numbered.length} connected screens.`
              : 'A quiet moment for your desktop.'}
          </p>
        </div>
      </div>

      {!multi && (
        <div className="preview-hero">
          <PreviewCanvas
            monitorId={singleMonitor?.id}
            refreshKey={refreshKey}
            fontBuffers={content.fontBuffers}
          />
        </div>
      )}

      {multi && (
        <div className="screen-grid" role="list" aria-label="Connected screens">
          {numbered.map((entry) => {
            const { monitor } = entry;
            const override = overrideFor(monitor.id);
            const aspectRatio = monitor.width / monitor.height;
            const canAdvance = canAdvanceScreenImage(override, settings.backgroundAssignment);
            const canAdvanceVerse = canAdvanceScreenVerse(override, settings.verseAssignment);
            const message = screenMessages[monitor.id];
            const imageText = describeScreenBackground(override, settings.backgroundAssignment);
            const textText = describeScreenVerse(override, settings.verseAssignment);
            const base = Math.max(TILE_MIN_WIDTH, Math.round(aspectRatio * TILE_TARGET_HEIGHT));
            const maxWidth = Math.max(TILE_MIN_WIDTH, Math.round(aspectRatio * TILE_MAX_HEIGHT));
            return (
              <div
                key={monitor.id}
                role="listitem"
                className="screen-tile"
                data-testid="screen-tile"
                style={{ flex: `${aspectRatio} 1 ${base}px`, maxWidth: `${maxWidth}px` }}
              >
                <button
                  type="button"
                  className="screen-tile-preview"
                  aria-label={`${screenLabel(entry)}. Image: ${imageText}. Text: ${textText}. Open in Screens to change it.`}
                  onClick={() => onOpenScreen(monitor.id)}
                >
                  <PreviewCanvas
                    monitorId={monitor.id}
                    refreshKey={refreshKey}
                    fontBuffers={content.fontBuffers}
                    maxRenderWidth={TILE_RENDER_WIDTH}
                    variant="compact"
                    aspect={monitor}
                    hideMeta
                    label={screenName(entry.number)}
                  />
                </button>
                <div className="screen-tile-caption">
                  <strong>{screenLabel(entry)}</strong>
                  <span className="muted tile-mode">Image: {imageText}</span>
                  <span className="muted tile-mode">Text: {textText}</span>
                  {canAdvance && (
                    <button
                      type="button"
                      className="btn btn-quiet btn-small"
                      disabled={busy || screenBusy[monitor.id] === true}
                      aria-label={`Next image for ${screenName(entry.number)}`}
                      onClick={() => void handleScreenNext(monitor.id, 'image')}
                    >
                      Next image
                    </button>
                  )}
                  {canAdvanceVerse && (
                    <button
                      type="button"
                      className="btn btn-quiet btn-small"
                      disabled={busy || screenBusy[monitor.id] === true}
                      aria-label={`Next verse for ${screenName(entry.number)}`}
                      onClick={() => void handleScreenNext(monitor.id, 'verse')}
                    >
                      Next verse
                    </button>
                  )}
                  {message && (
                    <p
                      className={message.kind === 'error' ? 'tile-error' : 'muted'}
                      role={message.kind === 'error' ? 'alert' : 'status'}
                    >
                      {message.text}
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="now-summary">
        <div className="now-summary-copy">
          {multi && versesDiffer ? (
            <>
              <h2>Text on your screens</h2>
              <ul className="now-verse-list" data-testid="screen-verses">
                {screenVerses.map(({ entry, verse }) => (
                  <li key={entry.monitor.id}>
                    <span className="now-verse-screen">{screenName(entry.number)}</span>
                    <span className="now-verse-text">
                      {verse.reference && <strong>{verse.reference}</strong>}
                      {verse.english && <span lang="en">{verse.english}</span>}
                      {!verse.english && verse.arabic && <span dir="auto">{verse.arabic}</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <>
              <h2>{currentVerse?.reference ?? 'Your wallpaper preview'}</h2>
              {currentVerse && <p lang="en">{currentVerse.english}</p>}
            </>
          )}
          <p className="muted">
            {multi
              ? 'These are the screens as they will look. The buttons below change every screen at once; use a screen’s own Next buttons to change just that one.'
              : 'This is how your wallpaper will look. Choose Set as wallpaper to apply it.'}
          </p>
          {singleMonitor && !multi && (
            <p className="muted">
              {screenName(1)} · {screenSize(singleMonitor)}
            </p>
          )}
        </div>
        <div className="rotation-summary">
          <span className="summary-label">Next change</span>
          <strong data-testid="countdown-value">
            {formatRemaining(settings.nextChangeAt, settings.paused, nowMs)}
          </strong>
          <span className="muted">Every {settings.intervalMinutes} minutes</span>
        </div>
      </div>

      <div className="now-actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy}
          onClick={() => void handleApplyNow()}
        >
          {multi ? 'Set on all screens' : 'Set as wallpaper'}
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={busy}
          onClick={() => void handleNext()}
        >
          {multi ? 'Next on all screens' : 'Next'}
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={busy}
          onClick={() => void handleTogglePause()}
        >
          {settings.paused ? 'Resume rotation' : 'Pause rotation'}
        </button>
      </div>
      {multi && (
        <p className="muted now-actions-hint">Pause rotation stops the timer for all screens.</p>
      )}
      {actionMessage && (
        <p className="inline-status" role="status">
          {actionMessage}
        </p>
      )}
    </section>
  );
}

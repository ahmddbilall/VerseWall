import { useEffect, useState } from 'react';
import type { ContentListPayload } from '@shared/ipc';
import type { AppSettings, MonitorInfo } from '@shared/types';
import { PreviewCanvas } from './PreviewCanvas';

interface HomePageProps {
  settings: AppSettings;
  content: ContentListPayload;
  monitors: MonitorInfo[];
  refreshKey: number;
  onRefresh: () => void;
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

export function HomePage({ settings, content, monitors, refreshKey, onRefresh }: HomePageProps) {
  const [selectedMonitorId, setSelectedMonitorId] = useState<string>(monitors[0]?.id ?? '');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  useEffect(() => {
    if (monitors.length > 0 && !monitors.some((m) => m.id === selectedMonitorId)) {
      setSelectedMonitorId(monitors[0]!.id);
    }
  }, [monitors, selectedMonitorId]);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const currentVerse = content.lastApplied
    ? content.verses.find((v) => v.id === content.lastApplied?.verseId)
    : undefined;

  async function handleNext(): Promise<void> {
    setBusy(true);
    setActionMessage(null);
    try {
      const result = await window.versewall.wallpaperNext();
      if (!result.ok) {
        setActionMessage(result.message);
        return;
      }
      onRefresh();
    } catch (err: unknown) {
      setActionMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleApplyNow(): Promise<void> {
    setBusy(true);
    setActionMessage(null);
    try {
      const result = await window.versewall.wallpaperApplyNow();
      if (!result.ok) {
        setActionMessage(result.message);
        return;
      }
      setActionMessage('Wallpaper updated.');
      onRefresh();
    } catch (err: unknown) {
      setActionMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleTogglePause(): Promise<void> {
    setBusy(true);
    setActionMessage(null);
    try {
      const result = await window.versewall.settingsSet({ paused: !settings.paused });
      if (!result.ok) {
        setActionMessage(result.message);
        return;
      }
      onRefresh();
    } catch (err: unknown) {
      setActionMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="now-page" aria-labelledby="home-heading">
      <div className="page-header">
        <div>
          <h1 id="home-heading">Now</h1>
          <p className="page-description">A quiet moment for your desktop.</p>
        </div>
        {monitors.length > 0 && (
          <div className="screen-picker">
            <label htmlFor="home-monitor-select">Preview screen</label>
            <select
              id="home-monitor-select"
              value={selectedMonitorId}
              onChange={(e) => setSelectedMonitorId(e.target.value)}
            >
              {monitors.map((m, idx) => (
                <option key={m.id} value={m.id}>
                  Screen {idx + 1} · {m.width}×{m.height}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      <div className="preview-hero">
        <PreviewCanvas
          monitorId={selectedMonitorId || undefined}
          refreshKey={refreshKey}
          fontBuffers={content.fontBuffers}
        />
      </div>

      <div className="now-summary">
        <div className="now-summary-copy">
          <h2>{currentVerse?.reference ?? 'Your wallpaper preview'}</h2>
          {currentVerse && <p lang="en">{currentVerse.english}</p>}
          <p className="muted">
            This is how your wallpaper will look. Choose Set as wallpaper to apply it.
          </p>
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
          Set as wallpaper
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={busy}
          onClick={() => void handleNext()}
        >
          Next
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
      {actionMessage && (
        <p className="inline-status" role="status">
          {actionMessage}
        </p>
      )}
    </section>
  );
}

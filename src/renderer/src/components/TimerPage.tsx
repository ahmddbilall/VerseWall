import { useEffect, useState, type FormEvent } from 'react';
import type { AppSettings, ItemKind } from '@shared/types';

interface TimerPageProps {
  settings: AppSettings;
  onRefresh: () => void;
}

const PRESETS = [
  { label: '5 min', minutes: 5 },
  { label: '15 min', minutes: 15 },
  { label: '30 min', minutes: 30 },
  { label: '60 min', minutes: 60 },
  { label: '3 hours', minutes: 180 },
  { label: 'Daily', minutes: 1440 },
];

const KIND_LABELS: { kind: ItemKind; label: string }[] = [
  { kind: 'quran', label: 'Quranic verses' },
  { kind: 'hadith', label: 'Hadith' },
  { kind: 'dua', label: 'Duas' },
  { kind: 'user', label: 'Your custom items' },
];

export function TimerPage({ settings, onRefresh }: TimerPageProps) {
  const [customMinutes, setCustomMinutes] = useState(String(settings.intervalMinutes));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setCustomMinutes(String(settings.intervalMinutes));
  }, [settings.intervalMinutes]);

  async function applyInterval(minutes: number): Promise<void> {
    setError(null);
    const res = await window.versewall.settingsSet({ intervalMinutes: minutes });
    if (!res.ok) {
      setError(res.message);
      return;
    }
    onRefresh();
  }

  async function toggleRotation(): Promise<void> {
    setError(null);
    const res = await window.versewall.settingsSet({ paused: !settings.paused });
    if (!res.ok) {
      setError(res.message);
      return;
    }
    onRefresh();
  }

  async function toggleLockScreen(): Promise<void> {
    setError(null);
    const res = await window.versewall.settingsSet({
      applyToLockScreen: !settings.applyToLockScreen,
    });
    if (!res.ok) {
      setError(res.message);
      return;
    }
    onRefresh();
  }

  async function handleCustomSubmit(e: FormEvent): Promise<void> {
    e.preventDefault();
    const parsed = Number(customMinutes);
    if (!Number.isInteger(parsed) || parsed < 5 || parsed > 1440) {
      setError('Enter a whole number of minutes between 5 and 1440.');
      return;
    }
    await applyInterval(parsed);
  }

  async function toggleKind(kind: ItemKind): Promise<void> {
    const exists = settings.enabledKinds.includes(kind);
    if (exists && settings.enabledKinds.length === 1) {
      setError('At least one category must stay enabled.');
      return;
    }
    setError(null);
    const nextKinds = exists
      ? settings.enabledKinds.filter((k) => k !== kind)
      : [...settings.enabledKinds, kind];
    await window.versewall.settingsSet({ enabledKinds: nextKinds });
    onRefresh();
  }

  return (
    <section aria-labelledby="timer-heading">
      <div className="page-header">
        <div>
          <h1 id="timer-heading">Rotation</h1>
          <p className="page-description">
            Choose how often your wallpaper changes and what enters the rotation.
          </p>
        </div>
      </div>

      {error && <div className="banner-error">{error}</div>}

      <div className="card">
        <h2>Change every</h2>
        <div className="row" style={{ marginBottom: 14 }}>
          {PRESETS.map((p) => (
            <button
              key={p.minutes}
              type="button"
              className={`btn ${settings.intervalMinutes === p.minutes ? 'btn-primary' : ''}`}
              onClick={() => void applyInterval(p.minutes)}
            >
              {p.label}
            </button>
          ))}
        </div>

        <form className="row" onSubmit={(e) => void handleCustomSubmit(e)}>
          <label htmlFor="custom-interval-input">Custom (minutes, min 5)</label>
          <input
            id="custom-interval-input"
            type="number"
            min={5}
            max={1440}
            value={customMinutes}
            onChange={(e) => setCustomMinutes(e.target.value)}
            style={{ width: 100 }}
          />
          <button type="submit" className="btn">
            Set interval
          </button>
        </form>
      </div>

      <div className="card">
        <div className="setting-row">
          <div>
            <h2 style={{ margin: 0 }}>Rotation status</h2>
            <p className="muted">
              {settings.paused
                ? 'Wallpaper changes are paused until you resume.'
                : 'Wallpapers are changing on the selected schedule.'}
            </p>
          </div>
          <button type="button" className="btn btn-primary" onClick={() => void toggleRotation()}>
            {settings.paused ? 'Resume rotation' : 'Pause rotation'}
          </button>
        </div>
      </div>

      <div className="card">
        <div className="setting-row">
          <div>
            <h2 style={{ margin: 0 }}>Lock screen</h2>
            <p className="muted">
              Apply each generated wallpaper to the Windows lock screen as well as the desktop.
            </p>
          </div>
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={settings.applyToLockScreen}
              onChange={() => void toggleLockScreen()}
            />
            Apply to lock screen
          </label>
        </div>
      </div>

      <div className="card">
        <h2>Include these categories</h2>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {KIND_LABELS.map(({ kind, label }) => (
            <label key={kind} className="row" style={{ cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={settings.enabledKinds.includes(kind)}
                onChange={() => void toggleKind(kind)}
              />
              {label}
            </label>
          ))}
        </div>
      </div>
    </section>
  );
}

import { useState } from 'react';
import type { AppSettings } from '@shared/types';

interface GeneralPageProps {
  settings: AppSettings;
  onRefresh: () => void;
}

export function GeneralPage({ settings, onRefresh }: GeneralPageProps) {
  const [restoreMsg, setRestoreMsg] = useState<string | null>(null);

  async function handleToggleStartup(checked: boolean): Promise<void> {
    await window.versewall.settingsSet({ startWithWindows: checked });
    onRefresh();
  }

  async function handleRestoreOriginal(): Promise<void> {
    setRestoreMsg(null);
    const res = await window.versewall.wallpaperRestoreOriginal();
    if (!res.ok) {
      setRestoreMsg(res.message);
      return;
    }
    if (res.data.restoredCount === 0) {
      setRestoreMsg('No original wallpaper backup was found for connected displays.');
    } else {
      setRestoreMsg(
        `Restored original wallpaper on ${res.data.restoredCount} display(s) and paused rotation.`,
      );
      onRefresh();
    }
  }

  return (
    <section aria-labelledby="general-heading">
      <div className="page-header">
        <div>
          <h1 id="general-heading">Startup</h1>
          <p className="page-description">Manage how VerseWall runs on this device.</p>
        </div>
      </div>

      <div className="card">
        <h2>Startup</h2>
        <div className="setting-row">
          <div>
            <label htmlFor="start-with-windows">Start with Windows</label>
            <p className="muted">Open VerseWall automatically when you sign in.</p>
          </div>
          <input
            id="start-with-windows"
            type="checkbox"
            checked={settings.startWithWindows}
            onChange={(e) => void handleToggleStartup(e.target.checked)}
          />
        </div>

        <div className="row">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => void handleRestoreOriginal()}
          >
            Restore original wallpaper
          </button>
          {restoreMsg && <span className="muted">{restoreMsg}</span>}
        </div>
      </div>

      <div className="card">
        <h2>Running in the tray</h2>
        <p>
          VerseWall runs in the Windows system tray. Closing this settings window keeps the tray
          timer running in the background.
        </p>
        <p className="muted" style={{ marginBottom: 0 }}>
          <strong>Virtual desktops:</strong> VerseWall sets wallpapers through Windows&apos;
          documented desktop wallpaper API, which updates your active virtual desktop. On Windows 11
          systems configured with separate backgrounds per virtual desktop in Windows Settings,
          inactive virtual desktops keep their Windows-assigned image until you rotate while viewing
          them.
        </p>
      </div>
    </section>
  );
}

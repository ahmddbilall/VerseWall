import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { ContentListPayload, IpcResult } from '@shared/ipc';
import type { AppSettings, MonitorInfo, MonitorOverrideRow } from '@shared/types';
import { AboutPage } from './components/AboutPage';
import { GeneralPage } from './components/GeneralPage';
import { HomePage } from './components/HomePage';
import { LibraryPage } from './components/LibraryPage';
import { PrivacyPage } from './components/PrivacyPage';
import { ScreensPage } from './components/ScreensPage';
import { StylePage } from './components/StylePage';
import { TimerPage } from './components/TimerPage';

type TabId = 'now' | 'verses' | 'backgrounds' | 'screens' | 'settings';
type SettingsTab = 'appearance' | 'wallpaper' | 'rotation' | 'startup' | 'privacy' | 'about';
type ThemeMode = 'system' | 'light' | 'dark';

const MAIN_TABS: { id: Exclude<TabId, 'settings'>; label: string; icon: string }[] = [
  { id: 'now', label: 'Now', icon: 'home' },
  { id: 'verses', label: 'Verses', icon: 'book' },
  { id: 'backgrounds', label: 'Backgrounds', icon: 'image' },
  { id: 'screens', label: 'Screens', icon: 'desktop' },
];

const SETTINGS_TABS: { id: SettingsTab; label: string }[] = [
  { id: 'appearance', label: 'Appearance' },
  { id: 'wallpaper', label: 'Wallpaper text' },
  { id: 'rotation', label: 'Rotation' },
  { id: 'startup', label: 'Startup' },
  { id: 'privacy', label: 'Privacy' },
  { id: 'about', label: 'About' },
];

function NavigationIcon({ name }: { name: string }) {
  const paths: Record<string, ReactNode> = {
    home: (
      <>
        <path d="m3 10 9-7 9 7" />
        <path d="M5 9v11h14V9M9 20v-6h6v6" />
      </>
    ),
    book: (
      <>
        <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v17H6.5A2.5 2.5 0 0 0 4 22z" />
        <path d="M4 5.5v14A2.5 2.5 0 0 1 6.5 17H20" />
      </>
    ),
    image: (
      <>
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <circle cx="8.5" cy="9" r="1.5" />
        <path d="m21 15-5-5L5 20" />
      </>
    ),
    desktop: (
      <>
        <rect x="3" y="4" width="18" height="13" rx="2" />
        <path d="M8 21h8m-4-4v4" />
      </>
    ),
    settings: (
      <>
        <circle cx="12" cy="12" r="3" />
        <path
          d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.7-.7a8 8 0 0 1-1.6.9l-.3 1.8h-2.8l-.3-1.8a8 8 0 0 1-1.6-.9l-1.7.7-1.4-2.4 1.4-1.1a7 7 0 0 1 0-1.9l-1.4-1.1 1.4-2.4 1.7.7a8 8 0 0 1 1.6-.9l.3-1.8h2.8l.3 1.8a8 8 0 0 1 1.6.9l1.7-.7 1.4 2.4-1.4 1.1a7 7 0 0 1 0 1.8Z"
          transform="translate(-1 -1)"
        />
      </>
    ),
  };

  return (
    <svg
      aria-hidden="true"
      className="nav-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths[name]}
    </svg>
  );
}

function KhatamMark() {
  return (
    <svg className="brand-mark" viewBox="-50 -50 100 100" aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth="4" strokeLinejoin="miter">
        <rect x="-29" y="-29" width="58" height="58" />
        <rect x="-29" y="-29" width="58" height="58" transform="rotate(45)" />
      </g>
      <path d="M0-12 12 0 0 12-12 0Z" className="brand-mark-center" />
    </svg>
  );
}

async function loadIpcData<T>(channel: string, request: Promise<IpcResult<T>>): Promise<T> {
  let timeoutId: number | undefined;
  try {
    const result = await Promise.race([
      request,
      new Promise<never>((_, reject) => {
        timeoutId = window.setTimeout(
          () => reject(new Error('No response after 15 seconds')),
          15_000,
        );
      }),
    ]);
    if (!result.ok) throw new Error(`${result.code}: ${result.message}`);
    return result.data;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`${channel} failed: ${message}`, { cause: err });
  } finally {
    if (timeoutId !== undefined) window.clearTimeout(timeoutId);
  }
}

function readThemeMode(): ThemeMode {
  const saved = window.localStorage.getItem('versewall.theme');
  return saved === 'light' || saved === 'dark' ? saved : 'system';
}

export function App() {
  const [tab, setTab] = useState<TabId>('now');
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('appearance');
  const [themeMode, setThemeMode] = useState<ThemeMode>(readThemeMode);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [content, setContent] = useState<ContentListPayload | null>(null);
  const [monitors, setMonitors] = useState<MonitorInfo[]>([]);
  const [overrides, setOverrides] = useState<MonitorOverrideRow[]>([]);
  const [selectedScreenId, setSelectedScreenId] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  // Fatal: only shown when the very first load of settings/content failed.
  const [startupError, setStartupError] = useState<string | null>(null);
  // Non-blocking, dismissible notices.
  const [loadNotice, setLoadNotice] = useState<string | null>(null);
  const [windowNotice, setWindowNotice] = useState<string | null>(null);
  const loadSeqRef = useRef(0);
  const hasLoadedRef = useRef(false);

  async function handleWindowControl(action: 'minimize' | 'toggleMaximize' | 'close') {
    try {
      const result = await window.versewall.windowControl(action);
      if (!result.ok) setWindowNotice(`The window could not be changed: ${result.message}`);
    } catch (err: unknown) {
      setWindowNotice(
        `The window could not be changed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  const loadAll = useCallback(async () => {
    // Last call wins: results of an older, slower load are discarded.
    const seq = ++loadSeqRef.current;
    const problems: string[] = [];
    const [settingsResult, contentResult, monitorsResult, overridesResult] =
      await Promise.allSettled([
        loadIpcData('settings:get', window.versewall.settingsGet()),
        loadIpcData('content:list', window.versewall.contentList()),
        loadIpcData('monitors:list', window.versewall.monitorsList()),
        loadIpcData('override:list', window.versewall.overrideList()),
      ]);
    if (seq !== loadSeqRef.current) return;

    const reason = (result: PromiseRejectedResult): string =>
      result.reason instanceof Error ? result.reason.message : String(result.reason);

    if (settingsResult.status === 'rejected' || contentResult.status === 'rejected') {
      const message = [settingsResult, contentResult]
        .filter((r): r is PromiseRejectedResult => r.status === 'rejected')
        .map(reason)
        .join('; ');
      if (!hasLoadedRef.current) {
        setStartupError(message);
      } else {
        setLoadNotice(`VerseWall could not refresh its data. ${message}`);
      }
      return;
    }

    if (monitorsResult.status === 'fulfilled') {
      setMonitors(monitorsResult.value);
    } else {
      setMonitors([]);
      problems.push(
        `VerseWall could not read your screens, so previews use a default screen size. ${reason(monitorsResult)}`,
      );
    }
    if (overridesResult.status === 'fulfilled') {
      setOverrides(overridesResult.value);
    } else {
      problems.push(`Per-screen settings could not be loaded. ${reason(overridesResult)}`);
    }

    hasLoadedRef.current = true;
    setStartupError(null);
    setSettings(settingsResult.value);
    setContent(contentResult.value);
    setLoadNotice(problems.length > 0 ? problems.join(' ') : null);
    setRefreshKey((k) => k + 1);
  }, []);

  const openScreen = useCallback((monitorId: string) => {
    setSelectedScreenId(monitorId);
    setTab('screens');
  }, []);

  useEffect(() => {
    if (themeMode === 'system') {
      document.documentElement.removeAttribute('data-theme');
      window.localStorage.removeItem('versewall.theme');
    } else {
      document.documentElement.setAttribute('data-theme', themeMode);
      window.localStorage.setItem('versewall.theme', themeMode);
    }
  }, [themeMode]);

  useEffect(() => {
    void loadAll();
    const unsub = window.versewall.onStateChanged(() => {
      void loadAll();
    });
    return unsub;
  }, [loadAll]);

  if (startupError) {
    return (
      <main className="startup-state">
        <div className="startup-card" role="alert">
          <KhatamMark />
          <h1>VerseWall couldn’t start</h1>
          <p>{startupError}</p>
          <button type="button" className="btn btn-secondary" onClick={() => void loadAll()}>
            Try again
          </button>
        </div>
      </main>
    );
  }

  if (!settings || !content) {
    return (
      <main className="startup-state">
        <div className="startup-card">
          <KhatamMark />
          <p className="muted">Loading VerseWall…</p>
        </div>
      </main>
    );
  }

  return (
    <div className="app-shell">
      <header className="window-titlebar">
        <div className="window-title">
          <KhatamMark />
          <span>VerseWall</span>
        </div>
        <div className="window-controls" aria-label="Window controls">
          <button
            type="button"
            aria-label="Minimize"
            onClick={() => void handleWindowControl('minimize')}
          >
            <svg viewBox="0 0 12 12" aria-hidden="true">
              <path d="M2 6h8" />
            </svg>
          </button>
          <button
            type="button"
            aria-label="Maximize or restore"
            onClick={() => void handleWindowControl('toggleMaximize')}
          >
            <svg viewBox="0 0 12 12" aria-hidden="true">
              <rect x="2.5" y="2.5" width="7" height="7" />
            </svg>
          </button>
          <button
            type="button"
            className="window-close"
            aria-label="Close to tray"
            onClick={() => void handleWindowControl('close')}
          >
            <svg viewBox="0 0 12 12" aria-hidden="true">
              <path d="m3 3 6 6m0-6L3 9" />
            </svg>
          </button>
        </div>
      </header>
      <aside className="sidebar">
        <div className="brand">
          <KhatamMark />
          <span>VerseWall</span>
        </div>
        <nav className="primary-nav" aria-label="Primary navigation">
          {MAIN_TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              className="nav-btn"
              title={item.label}
              aria-current={tab === item.id ? 'page' : undefined}
              onClick={() => setTab(item.id)}
            >
              <NavigationIcon name={item.icon} />
              <span>{item.label}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <button
            type="button"
            className="nav-btn"
            title="Settings"
            aria-current={tab === 'settings' ? 'page' : undefined}
            onClick={() => setTab('settings')}
          >
            <NavigationIcon name="settings" />
            <span>Settings</span>
          </button>
          <div
            className="sidebar-status"
            title={settings.paused ? 'Rotation paused' : 'Rotation active'}
            aria-label={settings.paused ? 'Rotation paused' : 'Rotation active'}
          >
            <span className={`status-dot${settings.paused ? ' is-paused' : ''}`} />
            {settings.paused ? 'Rotation paused' : 'Rotation active'}
          </div>
        </div>
      </aside>

      <main className="main-pane">
        <div className="content-container">
          {[
            { key: 'load', message: loadNotice, dismiss: () => setLoadNotice(null) },
            { key: 'window', message: windowNotice, dismiss: () => setWindowNotice(null) },
          ].map(
            (notice) =>
              notice.message && (
                <div key={notice.key} className="app-notice" role="alert">
                  <span>{notice.message}</span>
                  <button type="button" className="btn btn-quiet" onClick={notice.dismiss}>
                    Dismiss
                  </button>
                </div>
              ),
          )}
          {tab === 'now' && (
            <HomePage
              settings={settings}
              content={content}
              monitors={monitors}
              overrides={overrides}
              refreshKey={refreshKey}
              onRefresh={() => void loadAll()}
              onOpenScreen={openScreen}
            />
          )}
          {tab === 'verses' && (
            <LibraryPage
              section="verses"
              content={content}
              monitors={monitors}
              onRefresh={() => void loadAll()}
            />
          )}
          {tab === 'backgrounds' && (
            <LibraryPage
              section="backgrounds"
              content={content}
              monitors={monitors}
              onRefresh={() => void loadAll()}
            />
          )}
          {tab === 'screens' && (
            <ScreensPage
              settings={settings}
              content={content}
              monitors={monitors}
              overrides={overrides}
              refreshKey={refreshKey}
              selectedMonitorId={selectedScreenId}
              onSelectMonitor={setSelectedScreenId}
              onRefresh={() => void loadAll()}
            />
          )}
          {tab === 'settings' && (
            <section className="settings-layout" aria-label="Settings">
              <aside className="settings-rail">
                <h1>Settings</h1>
                <nav aria-label="Settings navigation">
                  {SETTINGS_TABS.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className="settings-nav-btn"
                      aria-current={settingsTab === item.id ? 'page' : undefined}
                      onClick={() => setSettingsTab(item.id)}
                    >
                      {item.label}
                    </button>
                  ))}
                </nav>
              </aside>
              <div className="settings-content">
                {settingsTab === 'appearance' && (
                  <section aria-labelledby="appearance-heading">
                    <div className="page-header">
                      <div>
                        <h2 id="appearance-heading">Appearance</h2>
                        <p className="page-description">
                          Choose how VerseWall looks on this device.
                        </p>
                      </div>
                    </div>
                    <div className="settings-group">
                      <h3>Theme</h3>
                      <div className="setting-row">
                        <div>
                          <label htmlFor="theme-mode">App theme</label>
                          <p className="muted">Follow Windows or choose a theme.</p>
                        </div>
                        <select
                          id="theme-mode"
                          value={themeMode}
                          onChange={(event) => setThemeMode(event.target.value as ThemeMode)}
                        >
                          <option value="system">Use system setting</option>
                          <option value="light">Light</option>
                          <option value="dark">Dark</option>
                        </select>
                      </div>
                    </div>
                  </section>
                )}
                {settingsTab === 'wallpaper' && (
                  <StylePage
                    settings={settings}
                    content={content}
                    onRefresh={() => void loadAll()}
                  />
                )}
                {settingsTab === 'rotation' && (
                  <TimerPage settings={settings} onRefresh={() => void loadAll()} />
                )}
                {settingsTab === 'startup' && (
                  <GeneralPage settings={settings} onRefresh={() => void loadAll()} />
                )}
                {settingsTab === 'privacy' && <PrivacyPage />}
                {settingsTab === 'about' && <AboutPage content={content} />}
              </div>
            </section>
          )}
        </div>
      </main>
    </div>
  );
}

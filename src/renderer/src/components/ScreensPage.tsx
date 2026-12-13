import { useEffect, useState } from 'react';
import type { ContentListPayload } from '@shared/ipc';
import {
  DEFAULT_TEXT_STYLE,
  type AppSettings,
  type BackgroundMode,
  type MonitorInfo,
  type MonitorOverrideRow,
  type TextStyle,
} from '@shared/types';

interface ScreensPageProps {
  settings: AppSettings;
  content: ContentListPayload;
  monitors: MonitorInfo[];
  onRefresh: () => void;
}

export function ScreensPage({ settings, content, monitors, onRefresh }: ScreensPageProps) {
  const [selectedId, setSelectedId] = useState<string>(monitors[0]?.id ?? '');
  const [override, setOverride] = useState<MonitorOverrideRow | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    if (monitors.length > 0 && !monitors.some((m) => m.id === selectedId)) {
      setSelectedId(monitors[0]!.id);
    }
  }, [monitors, selectedId]);

  useEffect(() => {
    if (!selectedId) return;
    let cancelled = false;
    void window.versewall.overrideGet({ monitorId: selectedId }).then((res) => {
      if (cancelled || !res.ok) return;
      setOverride(
        res.data ?? {
          monitorId: selectedId,
          backgroundMode: 'inherit',
          pinnedBackgroundId: content.backgrounds[0]?.id ?? null,
          pool: [],
          textStyle: null,
        },
      );
    });
    return () => {
      cancelled = true;
    };
  }, [selectedId, content.backgrounds]);

  // Compute bounding box of all monitors for proportional diagram.
  const minX = monitors.length > 0 ? Math.min(...monitors.map((m) => m.x)) : 0;
  const minY = monitors.length > 0 ? Math.min(...monitors.map((m) => m.y)) : 0;
  const maxX = monitors.length > 0 ? Math.max(...monitors.map((m) => m.x + m.width)) : 1920;
  const maxY = monitors.length > 0 ? Math.max(...monitors.map((m) => m.y + m.height)) : 1080;
  const spanW = Math.max(1, maxX - minX);
  const spanH = Math.max(1, maxY - minY);

  async function saveOverride(applyNow: boolean): Promise<void> {
    if (!override) return;
    setStatusMsg(null);
    const res = await window.versewall.overrideSet(override);
    if (!res.ok) {
      setStatusMsg(res.message);
      return;
    }
    if (applyNow) {
      await window.versewall.wallpaperApplyNow();
    }
    setStatusMsg(applyNow ? 'Saved and applied to display.' : 'Saved override.');
    onRefresh();
  }

  function togglePoolBg(bgId: string): void {
    if (!override) return;
    const exists = override.pool.includes(bgId);
    const nextPool = exists ? override.pool.filter((id) => id !== bgId) : [...override.pool, bgId];
    setOverride({ ...override, pool: nextPool });
  }

  function updateCustomStyle(patch: Partial<TextStyle>): void {
    if (!override) return;
    const base = override.textStyle ?? settings.style ?? DEFAULT_TEXT_STYLE;
    setOverride({ ...override, textStyle: { ...base, ...patch } });
  }

  const selectedMonitor = monitors.find((m) => m.id === selectedId);

  return (
    <section aria-labelledby="screens-heading">
      <div className="page-header">
        <div>
          <h1 id="screens-heading">Screens</h1>
          <p className="page-description">
            Choose a display to adjust its wallpaper and text settings.
          </p>
        </div>
      </div>

      <div className="card">
        <h2>Connected displays</h2>
        {monitors.length === 0 ? (
          <p className="muted">No monitors reported by wallpaper helper.</p>
        ) : (
          <div className="monitor-diagram" aria-label="Monitor layout diagram">
            {monitors.map((m, idx) => {
              const leftPct = ((m.x - minX) / spanW) * 84 + 8;
              const topPct = ((m.y - minY) / spanH) * 76 + 12;
              const widthPct = Math.max(14, (m.width / spanW) * 84);
              const heightPct = Math.max(22, (m.height / spanH) * 76);
              return (
                <button
                  key={m.id}
                  type="button"
                  className="monitor-box"
                  aria-pressed={m.id === selectedId}
                  style={{
                    left: `${leftPct}%`,
                    top: `${topPct}%`,
                    width: `${widthPct}%`,
                    height: `${heightPct}%`,
                  }}
                  onClick={() => setSelectedId(m.id)}
                >
                  <strong>Display {idx + 1}</strong>
                  <span>
                    {m.width}×{m.height}
                  </span>
                  <span className="muted">
                    ({m.x}, {m.y})
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {selectedMonitor && override && (
        <div className="card">
          <h2>
            Overrides for {selectedMonitor.width}×{selectedMonitor.height}
          </h2>
          <p className="muted">Windows uses the same wallpaper on every virtual desktop.</p>
          <p className="muted" style={{ wordBreak: 'break-all' }}>
            Device ID: {selectedMonitor.id}
          </p>

          <div className="field">
            <label htmlFor="screen-bg-mode">Background mode</label>
            <select
              id="screen-bg-mode"
              value={override.backgroundMode}
              onChange={(e) =>
                setOverride({
                  ...override,
                  backgroundMode: e.target.value as BackgroundMode,
                })
              }
            >
              <option value="inherit">Inherit global background</option>
              <option value="pinned">Pin one background</option>
              <option value="pool">Rotate from a selected pool</option>
            </select>
          </div>

          {override.backgroundMode === 'pinned' && (
            <div className="field">
              <label htmlFor="screen-pinned-bg">Pinned background</label>
              <select
                id="screen-pinned-bg"
                value={override.pinnedBackgroundId ?? ''}
                onChange={(e) =>
                  setOverride({
                    ...override,
                    pinnedBackgroundId: e.target.value || null,
                  })
                }
              >
                {content.backgrounds.map((bg) => (
                  <option key={bg.id} value={bg.id}>
                    {bg.id} ({bg.width}×{bg.height})
                  </option>
                ))}
              </select>
            </div>
          )}

          {override.backgroundMode === 'pool' && (
            <div className="field">
              <span>Background pool</span>
              {content.backgrounds.map((bg) => (
                <label key={bg.id} className="row" style={{ cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={override.pool.includes(bg.id)}
                    onChange={() => togglePoolBg(bg.id)}
                  />
                  {bg.id} ({bg.width}×{bg.height})
                </label>
              ))}
            </div>
          )}

          <div className="field">
            <label className="row" style={{ cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={override.textStyle !== null}
                onChange={(e) =>
                  setOverride({
                    ...override,
                    textStyle: e.target.checked ? { ...settings.style } : null,
                  })
                }
              />
              Use custom text style for this display
            </label>
          </div>

          {override.textStyle && (
            <div style={{ paddingLeft: 12, borderLeft: '2px solid var(--border)' }}>
              <div className="row" style={{ gap: 16, marginBottom: 10 }}>
                <label className="field" style={{ marginBottom: 0 }}>
                  <span>Arabic</span>
                  <input
                    type="color"
                    value={override.textStyle.arabicColor}
                    onChange={(e) =>
                      updateCustomStyle({ arabicColor: e.target.value.toUpperCase() })
                    }
                  />
                </label>
                <label className="field" style={{ marginBottom: 0 }}>
                  <span>English</span>
                  <input
                    type="color"
                    value={override.textStyle.englishColor}
                    onChange={(e) =>
                      updateCustomStyle({ englishColor: e.target.value.toUpperCase() })
                    }
                  />
                </label>
                <label className="field" style={{ marginBottom: 0 }}>
                  <span>Reference</span>
                  <input
                    type="color"
                    value={override.textStyle.referenceColor}
                    onChange={(e) =>
                      updateCustomStyle({ referenceColor: e.target.value.toUpperCase() })
                    }
                  />
                </label>
              </div>
              <div className="field">
                <label htmlFor="mon-backdrop">
                  Backdrop: {Math.round(override.textStyle.backdropStrength * 100)}%
                </label>
                <input
                  id="mon-backdrop"
                  type="range"
                  min={0}
                  max={0.8}
                  step={0.05}
                  value={override.textStyle.backdropStrength}
                  onChange={(e) => updateCustomStyle({ backdropStrength: Number(e.target.value) })}
                />
              </div>
            </div>
          )}

          <div className="row">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void saveOverride(true)}
            >
              Save & apply now
            </button>
            {statusMsg && <span className="muted">{statusMsg}</span>}
          </div>
        </div>
      )}
    </section>
  );
}

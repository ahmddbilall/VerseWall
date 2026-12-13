import { useEffect, useState } from 'react';
import type { ContrastCheckResult } from '@shared/contrast';
import type { ContentListPayload } from '@shared/ipc';
import { DEFAULT_TEXT_STYLE, type AppSettings, type TextStyle } from '@shared/types';
import { PreviewCanvas } from './PreviewCanvas';

interface StylePageProps {
  settings: AppSettings;
  content: ContentListPayload;
  onRefresh: () => void;
}

export function StylePage({ settings, content, onRefresh }: StylePageProps) {
  const [draft, setDraft] = useState<TextStyle>(settings.style);
  const [contrast, setContrast] = useState<ContrastCheckResult | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft(settings.style);
  }, [settings.style]);

  async function saveAndApply(nextStyle: TextStyle): Promise<void> {
    setSaving(true);
    try {
      await window.versewall.settingsSet({ style: nextStyle });
      await window.versewall.wallpaperApplyNow();
      onRefresh();
    } finally {
      setSaving(false);
    }
  }

  async function saveOnly(nextStyle: TextStyle): Promise<void> {
    await window.versewall.settingsSet({ style: nextStyle });
    onRefresh();
  }

  function applySuggestedColor(): void {
    if (!contrast) return;
    const c = contrast.suggestedTextColor;
    const next = { ...draft, arabicColor: c, englishColor: c, referenceColor: c };
    setDraft(next);
    void saveOnly(next);
  }

  function applySuggestedBackdrop(): void {
    if (!contrast?.suggestedBackdropStrength) return;
    const next = { ...draft, backdropStrength: contrast.suggestedBackdropStrength };
    setDraft(next);
    void saveOnly(next);
  }

  return (
    <section aria-labelledby="style-heading">
      <div className="page-header">
        <div>
          <h1 id="style-heading">Wallpaper text</h1>
          <p className="page-description">
            Adjust the text color, clarity and size on your wallpaper.
          </p>
        </div>
        <div className="row">
          <button
            type="button"
            className="btn"
            disabled={saving}
            onClick={() => {
              setDraft(DEFAULT_TEXT_STYLE);
              void saveAndApply(DEFAULT_TEXT_STYLE);
            }}
          >
            Reset to defaults
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={saving}
            onClick={() => void saveAndApply(draft)}
          >
            Save and apply
          </button>
        </div>
      </div>

      <div className="card">
        <PreviewCanvas
          styleOverride={draft}
          fontBuffers={content.fontBuffers}
          onContrastComputed={setContrast}
        />
      </div>

      {contrast?.hasWarning && (
        <div className="banner-warn" role="alert" data-testid="contrast-warning">
          <div>
            <strong>Low contrast:</strong>{' '}
            {contrast.hasArabic
              ? 'Arabic needs 7:1 and translation needs 4.5:1.'
              : 'Translation needs 4.5:1.'}{' '}
            Current minimum: {contrast.minRatio.toFixed(2)}:1.
          </div>
          <div className="row" style={{ marginTop: 8 }}>
            <button type="button" className="btn" onClick={applySuggestedColor}>
              Use suggested text color ({contrast.suggestedTextColor})
            </button>
            {contrast.suggestedBackdropStrength !== null && (
              <button type="button" className="btn" onClick={applySuggestedBackdrop}>
                Raise backdrop to {Math.round(contrast.suggestedBackdropStrength * 100)}%
              </button>
            )}
          </div>
        </div>
      )}

      <div className="card">
        <div className="row" style={{ gap: 24, marginBottom: 14 }}>
          <label className="field" style={{ marginBottom: 0 }}>
            <span>Arabic color</span>
            <input
              type="color"
              value={draft.arabicColor}
              onChange={(e) => {
                const next = { ...draft, arabicColor: e.target.value.toUpperCase() };
                setDraft(next);
                void saveOnly(next);
              }}
            />
          </label>
          <label className="field" style={{ marginBottom: 0 }}>
            <span>English color</span>
            <input
              type="color"
              value={draft.englishColor}
              onChange={(e) => {
                const next = { ...draft, englishColor: e.target.value.toUpperCase() };
                setDraft(next);
                void saveOnly(next);
              }}
            />
          </label>
          <label className="field" style={{ marginBottom: 0 }}>
            <span>Reference color</span>
            <input
              type="color"
              value={draft.referenceColor}
              onChange={(e) => {
                const next = { ...draft, referenceColor: e.target.value.toUpperCase() };
                setDraft(next);
                void saveOnly(next);
              }}
            />
          </label>
        </div>

        <div className="field">
          <label htmlFor="backdrop-slider">
            Backdrop strength: {Math.round(draft.backdropStrength * 100)}%
          </label>
          <input
            id="backdrop-slider"
            type="range"
            min={0}
            max={0.8}
            step={0.05}
            value={draft.backdropStrength}
            onChange={(e) => {
              const next = { ...draft, backdropStrength: Number(e.target.value) };
              setDraft(next);
              void saveOnly(next);
            }}
          />
        </div>

        <div className="field">
          <label htmlFor="font-scale-slider">Font scale: {draft.fontScale.toFixed(2)}×</label>
          <input
            id="font-scale-slider"
            type="range"
            min={0.8}
            max={1.3}
            step={0.05}
            value={draft.fontScale}
            onChange={(e) => {
              const next = { ...draft, fontScale: Number(e.target.value) };
              setDraft(next);
              void saveOnly(next);
            }}
          />
        </div>

        <label className="row" style={{ cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={draft.showTranslatorCredit}
            onChange={(e) => {
              const next = { ...draft, showTranslatorCredit: e.target.checked };
              setDraft(next);
              void saveOnly(next);
            }}
          />
          Show translator or source credit on wallpaper
        </label>
      </div>
    </section>
  );
}

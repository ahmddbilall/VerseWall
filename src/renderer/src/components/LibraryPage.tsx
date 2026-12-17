import {
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import type { BackgroundWithThumbnail, ContentListPayload } from '@shared/ipc';
import { computeCoverCrop } from '@shared/layout';
import type { MonitorInfo, MonitorOverrideRow, VerseRow } from '@shared/types';
import { blankOverride, numberMonitors, screenLabel, screenName } from '../screens';

interface LibraryPageProps {
  section: 'verses' | 'backgrounds';
  content: ContentListPayload;
  monitors: MonitorInfo[];
  onRefresh: () => void;
}

interface CropDraft {
  focalX: number;
  focalY: number;
  zoom: number;
}

interface CropGesture extends CropDraft {
  pointerId: number;
  action: 'move' | 'resize';
  startX: number;
  startY: number;
}

/** Short, readable name of a verse for accessible labels (never its id). */
function verseTitle(verse: VerseRow): string {
  if (verse.reference) return verse.reference;
  const text = (verse.arabic || verse.english).trim();
  return text.length > 40 ? `${text.slice(0, 40)}…` : text;
}

export function LibraryPage({ section, content, monitors, onRefresh }: LibraryPageProps) {
  const [kindFilter, setKindFilter] = useState<'all' | 'quran' | 'hadith' | 'dua' | 'user'>('all');
  const [search, setSearch] = useState('');
  const [showVerseForm, setShowVerseForm] = useState(false);
  const [backgroundGroup, setBackgroundGroup] = useState<'builtin' | 'user'>('builtin');

  // Add/Edit verse state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [arabicInput, setArabicInput] = useState('');
  const [englishInput, setEnglishInput] = useState('');
  const [referenceInput, setReferenceInput] = useState('');
  const [verseError, setVerseError] = useState<string | null>(null);

  // Backgrounds focal picker state
  const [focalBgId, setFocalBgId] = useState<string | null>(null);
  const [cropDraft, setCropDraft] = useState<CropDraft | null>(null);
  const cropGestureRef = useRef<CropGesture | null>(null);
  const [bgNotice, setBgNotice] = useState<string | null>(null);
  const [verseNotice, setVerseNotice] = useState<string | null>(null);
  const [cropMonitorId, setCropMonitorId] = useState<string | null>(null);
  const [useOnScreenBusy, setUseOnScreenBusy] = useState(false);
  const numberedMonitors = useMemo(() => numberMonitors(monitors), [monitors]);
  const multiScreen = numberedMonitors.length > 1;

  const filteredVerses = content.verses.filter((v) => {
    if (kindFilter !== 'all' && v.kind !== kindFilter) return false;
    if (search.trim().length > 0) {
      const q = search.trim().toLowerCase();
      const hay = `${v.arabic ?? ''} ${v.english} ${v.reference ?? ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  function startEdit(verse: VerseRow): void {
    setShowVerseForm(true);
    setEditingId(verse.id);
    setArabicInput(verse.arabic ?? '');
    setEnglishInput(verse.english);
    setReferenceInput(verse.reference ?? '');
    setVerseError(null);
  }

  function resetVerseForm(): void {
    setShowVerseForm(false);
    setEditingId(null);
    setArabicInput('');
    setEnglishInput('');
    setReferenceInput('');
    setVerseError(null);
  }

  async function handleSaveVerse(e: FormEvent): Promise<void> {
    e.preventDefault();
    setVerseError(null);

    const payload = {
      arabic: arabicInput,
      english: englishInput,
      reference: referenceInput.trim().length > 0 ? referenceInput : null,
    };

    const res = editingId
      ? await window.versewall.verseUpdate({ id: editingId, ...payload })
      : await window.versewall.verseAdd(payload);

    if (!res.ok) {
      setVerseError(res.message);
      return;
    }

    resetVerseForm();
    onRefresh();
  }

  async function handleToggleVerse(verse: VerseRow): Promise<void> {
    await window.versewall.verseSetEnabled({ id: verse.id, enabled: !verse.enabled });
    onRefresh();
  }

  async function handleDeleteVerse(id: string): Promise<void> {
    await window.versewall.verseDelete({ id });
    if (editingId === id) resetVerseForm();
    onRefresh();
  }

  async function handleImportBackground(): Promise<void> {
    setBgNotice(null);
    const res = await window.versewall.backgroundImport();
    if (!res.ok) {
      setBgNotice(res.message);
      return;
    }
    if (!res.data.canceled) {
      setBackgroundGroup('user');
      if (res.data.upscaleWarning) {
        setBgNotice('Imported image is smaller than one or more displays and may be upscaled.');
      } else {
        setBgNotice('Background imported successfully.');
      }
      onRefresh();
    }
  }

  async function handleImportBackgroundFolder(): Promise<void> {
    setBgNotice(null);
    const res = await window.versewall.backgroundImportFolder();
    if (!res.ok) {
      setBgNotice(res.message);
      return;
    }
    if (!res.data.canceled) {
      setBgNotice(
        `Imported ${res.data.importedCount} image(s); skipped ${res.data.skippedCount} unsupported or invalid file(s).`,
      );
      setBackgroundGroup('user');
      onRefresh();
    }
  }

  async function handleToggleBackgroundGroup(): Promise<void> {
    if (groupBackgrounds.length === 0) return;
    const res = await window.versewall.backgroundSetGroupEnabled({
      builtin: backgroundGroup === 'builtin',
      enabled: !allGroupEnabled,
    });
    if (!res.ok) {
      setBgNotice(res.message);
      return;
    }
    onRefresh();
  }

  async function handleToggleBackground(bg: BackgroundWithThumbnail): Promise<void> {
    await window.versewall.backgroundUpdate({ id: bg.id, enabled: !bg.enabled });
    onRefresh();
  }

  async function handleDeleteBackground(id: string): Promise<void> {
    await window.versewall.backgroundDelete({ id });
    if (focalBgId === id) setFocalBgId(null);
    onRefresh();
  }

  /**
   * Changes only the given fields of one screen's saved settings (everything else, including the
   * other half of image/text and the text style, is kept), then applies. Returns a user message.
   */
  async function changeScreenSettings(
    monitorId: string,
    patch: Partial<MonitorOverrideRow>,
    success: string,
    partial: string,
  ): Promise<string> {
    const existing = await window.versewall.overrideGet({ monitorId });
    const previous = (existing.ok ? existing.data : null) ?? blankOverride(monitorId);
    const saved = await window.versewall.overrideSet({ ...previous, ...patch, monitorId });
    if (!saved.ok) return saved.message;
    const applied = await window.versewall.wallpaperApplyNow();
    onRefresh();
    return applied.ok ? success : `${partial} ${applied.message}`;
  }

  async function handleUseOnScreen(
    bg: BackgroundWithThumbnail,
    monitorId: string,
    screenNumber: number,
  ): Promise<void> {
    setBgNotice(null);
    setUseOnScreenBusy(true);
    try {
      const name = screenName(screenNumber);
      setBgNotice(
        await changeScreenSettings(
          monitorId,
          { backgroundMode: 'pinned', pinnedBackgroundId: bg.id },
          `This image is now pinned to ${name} and applied.`,
          `Pinned to ${name}, but the wallpaper could not be updated.`,
        ),
      );
    } catch (err: unknown) {
      setBgNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setUseOnScreenBusy(false);
    }
  }

  async function handleUseVerseOnScreen(
    verse: VerseRow,
    monitorId: string,
    screenNumber: number,
  ): Promise<void> {
    setVerseNotice(null);
    setUseOnScreenBusy(true);
    try {
      const name = screenName(screenNumber);
      setVerseNotice(
        await changeScreenSettings(
          monitorId,
          { verseMode: 'pinned', pinnedVerseId: verse.id },
          `This text is now pinned to ${name} and applied.`,
          `Pinned to ${name}, but the wallpaper could not be updated.`,
        ),
      );
    } catch (err: unknown) {
      setVerseNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setUseOnScreenBusy(false);
    }
  }

  function getCropTarget(): { width: number; height: number } {
    const monitor = (
      numberedMonitors.find((entry) => entry.monitor.id === cropMonitorId) ?? numberedMonitors[0]
    )?.monitor;
    return monitor
      ? { width: monitor.width, height: monitor.height }
      : { width: 1920, height: 1080 };
  }

  function constrainCropCenter(
    bg: BackgroundWithThumbnail,
    crop: CropDraft,
    focalX: number,
    focalY: number,
  ): CropDraft {
    const target = getCropTarget();
    const rect = computeCoverCrop(
      bg.width,
      bg.height,
      target.width,
      target.height,
      focalX,
      focalY,
      crop.zoom,
    );
    const halfWidth = rect.sw / (2 * bg.width);
    const halfHeight = rect.sh / (2 * bg.height);
    return {
      ...crop,
      focalX: Math.max(halfWidth, Math.min(1 - halfWidth, focalX)),
      focalY: Math.max(halfHeight, Math.min(1 - halfHeight, focalY)),
    };
  }

  function handleCropPointerDown(
    bg: BackgroundWithThumbnail,
    crop: CropDraft,
    e: PointerEvent<HTMLDivElement>,
  ): void {
    const target = e.target instanceof Element ? e.target : null;
    const isResize = Boolean(target?.closest('.crop-resize-handle'));
    const isSelection = Boolean(target?.closest('.crop-selection'));
    if (!isSelection) {
      const bounds = e.currentTarget.getBoundingClientRect();
      const moved = constrainCropCenter(
        bg,
        crop,
        (e.clientX - bounds.left) / bounds.width,
        (e.clientY - bounds.top) / bounds.height,
      );
      setCropDraft(moved);
      return;
    }

    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    cropGestureRef.current = {
      ...crop,
      pointerId: e.pointerId,
      action: isResize ? 'resize' : 'move',
      startX: e.clientX,
      startY: e.clientY,
    };
  }

  function handleCropPointerMove(
    bg: BackgroundWithThumbnail,
    e: PointerEvent<HTMLDivElement>,
  ): void {
    const gesture = cropGestureRef.current;
    if (!gesture || gesture.pointerId !== e.pointerId) return;
    const bounds = e.currentTarget.getBoundingClientRect();
    const dx = (e.clientX - gesture.startX) / bounds.width;
    const dy = (e.clientY - gesture.startY) / bounds.height;
    if (gesture.action === 'resize') {
      const zoomDelta = (dx + dy) / 2;
      const zoom = Math.max(1, Math.min(3, gesture.zoom * Math.exp(-zoomDelta * 2)));
      setCropDraft(constrainCropCenter(bg, { ...gesture, zoom }, gesture.focalX, gesture.focalY));
      return;
    }
    setCropDraft(constrainCropCenter(bg, gesture, gesture.focalX + dx, gesture.focalY + dy));
  }

  function handleCropPointerUp(e: PointerEvent<HTMLDivElement>): void {
    if (cropGestureRef.current?.pointerId !== e.pointerId) return;
    cropGestureRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  }

  function handleCropKeyDown(
    bg: BackgroundWithThumbnail,
    crop: CropDraft,
    e: KeyboardEvent<HTMLDivElement>,
  ): void {
    const step = 0.05;
    let dx = 0;
    let dy = 0;
    if (e.key === 'ArrowLeft') dx = -step;
    else if (e.key === 'ArrowRight') dx = step;
    else if (e.key === 'ArrowUp') dy = -step;
    else if (e.key === 'ArrowDown') dy = step;
    else return;

    e.preventDefault();
    setCropDraft(constrainCropCenter(bg, crop, crop.focalX + dx, crop.focalY + dy));
  }

  async function handleSaveCrop(bg: BackgroundWithThumbnail, crop: CropDraft): Promise<void> {
    setBgNotice(null);
    const res = await window.versewall.backgroundUpdate({
      id: bg.id,
      focalX: Number(crop.focalX.toFixed(3)),
      focalY: Number(crop.focalY.toFixed(3)),
      zoom: Number(crop.zoom.toFixed(1)),
    });
    if (!res.ok) {
      setBgNotice(res.message);
      return;
    }
    cropGestureRef.current = null;
    setFocalBgId(null);
    setCropDraft(null);
    onRefresh();
  }

  const optimalWidth = Math.max(1920, ...monitors.map((monitor) => monitor.width));
  const optimalHeight = Math.max(1080, ...monitors.map((monitor) => monitor.height));
  const groupBackgrounds = content.backgrounds.filter(
    (bg) => bg.builtin === (backgroundGroup === 'builtin'),
  );
  const allGroupEnabled =
    groupBackgrounds.length > 0 && groupBackgrounds.every((background) => background.enabled);
  const activeFocalBg = focalBgId
    ? (content.backgrounds.find((b) => b.id === focalBgId) ?? null)
    : null;
  const activeCrop = activeFocalBg
    ? (cropDraft ?? {
        focalX: activeFocalBg.focalX,
        focalY: activeFocalBg.focalY,
        zoom: activeFocalBg.zoom,
      })
    : null;
  const cropTarget = getCropTarget();
  const activeCropRect =
    activeFocalBg && activeCrop
      ? computeCoverCrop(
          activeFocalBg.width,
          activeFocalBg.height,
          cropTarget.width,
          cropTarget.height,
          activeCrop.focalX,
          activeCrop.focalY,
          activeCrop.zoom,
        )
      : null;

  return (
    <section aria-labelledby="library-heading">
      <div className="page-header">
        <div>
          <h1 id="library-heading">{section === 'verses' ? 'Verses' : 'Backgrounds'}</h1>
          <p className="page-description">
            {section === 'verses'
              ? 'Choose what appears in your rotation and manage your own verses.'
              : 'Choose the images VerseWall can use for your wallpaper.'}
          </p>
        </div>
        {section === 'verses' && (
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              resetVerseForm();
              setShowVerseForm(true);
              window.setTimeout(() => document.getElementById('verse-primary')?.focus(), 0);
            }}
          >
            Add verse
          </button>
        )}
      </div>

      {section === 'verses' ? (
        <>
          {showVerseForm && (
            <form className="card verse-editor" onSubmit={(e) => void handleSaveVerse(e)}>
              <h2 style={{ marginTop: 0, fontSize: '1.05rem' }}>
                {editingId ? 'Edit your text' : 'Add your own text'}
              </h2>
              {verseError && <div className="banner-error">{verseError}</div>}
              <div className="field">
                <label htmlFor="verse-primary">Primary text (required)</label>
                <textarea
                  id="verse-primary"
                  rows={2}
                  required
                  value={arabicInput}
                  onChange={(e) => setArabicInput(e.target.value)}
                  placeholder="Enter the primary text in any language..."
                />
              </div>
              <div className="field">
                <label htmlFor="verse-translation">Translation (optional)</label>
                <textarea
                  id="verse-translation"
                  rows={2}
                  value={englishInput}
                  onChange={(e) => setEnglishInput(e.target.value)}
                  placeholder="Enter an optional translation..."
                />
              </div>
              <div className="field">
                <label htmlFor="verse-reference">Reference (optional)</label>
                <input
                  id="verse-reference"
                  type="text"
                  value={referenceInput}
                  onChange={(e) => setReferenceInput(e.target.value)}
                  placeholder="e.g. Personal note"
                />
              </div>
              <div className="row">
                <button type="submit" className="btn btn-primary">
                  {editingId ? 'Save changes' : 'Add verse'}
                </button>
                {editingId && (
                  <button type="button" className="btn" onClick={resetVerseForm}>
                    Cancel edit
                  </button>
                )}
                <button type="button" className="btn" onClick={resetVerseForm}>
                  Cancel
                </button>
              </div>
            </form>
          )}

          {verseNotice && (
            <div className="banner-warn" role="status">
              {verseNotice}
            </div>
          )}

          <div className="card">
            <div className="library-tabs" role="tablist" aria-label="Verse categories">
              {(
                [
                  ['all', 'All'],
                  ['quran', 'Quran'],
                  ['hadith', 'Hadith'],
                  ['dua', 'Duas'],
                  ['user', 'My texts'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={kindFilter === id}
                  className="library-tab"
                  onClick={() => setKindFilter(id)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="row verse-toolbar">
              <label htmlFor="verse-search">Search</label>
              <input
                id="verse-search"
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search verses and references"
                style={{ flex: 1, minWidth: 180 }}
              />
            </div>

            <div className="verse-list">
              {filteredVerses.map((v) => (
                <div key={v.id} className="verse-row">
                  <div className="verse-content">
                    <div className="verse-meta">
                      <span className="badge">{v.kind}</span>
                      {v.builtin && <span className="muted">Built-in</span>}
                      {v.demo && <span className="badge">Demo</span>}
                      {v.reference && <span className="muted verse-reference">{v.reference}</span>}
                    </div>
                    <p className="arabic-preview-text" dir="auto">
                      {v.arabic || v.english}
                    </p>
                    {v.arabic && v.english && <p className="verse-translation">{v.english}</p>}
                  </div>
                  <div className="verse-actions">
                    <label className="checkbox-label">
                      <input
                        type="checkbox"
                        checked={v.enabled}
                        onChange={() => void handleToggleVerse(v)}
                      />
                      <span>In rotation</span>
                    </label>
                    {multiScreen && (
                      <select
                        className="use-on-screen"
                        aria-label={`Use ${verseTitle(v)} on a screen`}
                        value=""
                        disabled={useOnScreenBusy}
                        onChange={(e) => {
                          const chosen = numberedMonitors.find(
                            (entry) => entry.monitor.id === e.target.value,
                          );
                          if (chosen) {
                            void handleUseVerseOnScreen(v, chosen.monitor.id, chosen.number);
                          }
                        }}
                      >
                        <option value="" disabled>
                          Use on screen…
                        </option>
                        {numberedMonitors.map((entry) => (
                          <option key={entry.monitor.id} value={entry.monitor.id}>
                            {screenLabel(entry)}
                          </option>
                        ))}
                      </select>
                    )}
                    {!v.builtin && (
                      <>
                        <button
                          type="button"
                          className="btn btn-quiet"
                          onClick={() => startEdit(v)}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger btn-quiet"
                          onClick={() => void handleDeleteVerse(v.id)}
                        >
                          Delete
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
              {filteredVerses.length === 0 && (
                <div className="empty-state">
                  <svg className="empty-mark" viewBox="-50 -50 100 100" aria-hidden="true">
                    <g fill="none" stroke="currentColor" strokeWidth="3" strokeLinejoin="miter">
                      <rect x="-30" y="-30" width="60" height="60" />
                      <rect x="-30" y="-30" width="60" height="60" transform="rotate(45)" />
                    </g>
                  </svg>
                  <p>
                    {content.verses.length === 0
                      ? "You haven't added any verses yet."
                      : 'No verses match this search.'}
                  </p>
                </div>
              )}
            </div>
          </div>
        </>
      ) : (
        <>
          <div className="card">
            <p className="muted">
              JPG, PNG and WebP up to 100 MP. For crisp results, use at least {optimalWidth} ×{' '}
              {optimalHeight} px; smaller images are accepted and scaled to fill your display.
            </p>
            <div className="row">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void handleImportBackground()}
              >
                Add image
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => void handleImportBackgroundFolder()}
              >
                Add folder
              </button>
            </div>
            {bgNotice && (
              <div className="banner-warn" role="status" style={{ marginTop: 12, marginBottom: 0 }}>
                {bgNotice}
              </div>
            )}
          </div>

          <div className="library-tabs" role="tablist" aria-label="Background groups">
            {(
              [
                ['builtin', 'Built-in images'],
                ['user', 'Your images'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={backgroundGroup === id}
                className="library-tab"
                onClick={() => setBackgroundGroup(id)}
              >
                {label}
              </button>
            ))}
            <label className="checkbox-label">
              <input
                type="checkbox"
                aria-label={`Select all ${backgroundGroup === 'builtin' ? 'built-in' : 'user'} images`}
                checked={allGroupEnabled}
                disabled={groupBackgrounds.length === 0}
                onChange={() => void handleToggleBackgroundGroup()}
              />
              Select all
            </label>
          </div>

          {activeFocalBg && activeCrop && activeCropRect && (
            <div className="card">
              <div className="page-header crop-editor-header">
                <h2>Crop background</h2>
                <div className="row">
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      setFocalBgId(null);
                      setCropDraft(null);
                      cropGestureRef.current = null;
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void handleSaveCrop(activeFocalBg, activeCrop)}
                  >
                    Apply crop
                  </button>
                </div>
              </div>
              <p className="muted">
                Drag the outlined rectangle to choose what stays visible. Drag its corner or use
                zoom to resize the crop. The text will be centered at the marker.
              </p>
              {multiScreen && (
                <div className="field crop-screen-field">
                  <label htmlFor="crop-screen">Show the crop outline for</label>
                  <select
                    id="crop-screen"
                    value={
                      numberedMonitors.find((entry) => entry.monitor.id === cropMonitorId)?.monitor
                        .id ?? numberedMonitors[0]!.monitor.id
                    }
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setCropMonitorId(nextId);
                    }}
                  >
                    {numberedMonitors.map((entry) => (
                      <option key={entry.monitor.id} value={entry.monitor.id}>
                        {screenLabel(entry)}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div
                className="focal-stage"
                onPointerDown={(e) => handleCropPointerDown(activeFocalBg, activeCrop, e)}
                onPointerMove={(e) => handleCropPointerMove(activeFocalBg, e)}
                onPointerUp={handleCropPointerUp}
                onPointerCancel={handleCropPointerUp}
                role="group"
                aria-label="Background crop preview"
              >
                {activeFocalBg.thumbnailDataUrl ? (
                  <img src={activeFocalBg.thumbnailDataUrl} alt="Full background image" />
                ) : (
                  <div className="bg-missing">Preview unavailable</div>
                )}
                <div
                  className="crop-selection"
                  style={{
                    left: `${(activeCropRect.sx / activeFocalBg.width) * 100}%`,
                    top: `${(activeCropRect.sy / activeFocalBg.height) * 100}%`,
                    width: `${(activeCropRect.sw / activeFocalBg.width) * 100}%`,
                    height: `${(activeCropRect.sh / activeFocalBg.height) * 100}%`,
                  }}
                  tabIndex={0}
                  onKeyDown={(e) => handleCropKeyDown(activeFocalBg, activeCrop, e)}
                  aria-label="Crop selection. Use arrow keys to move."
                >
                  <button
                    type="button"
                    className="crop-resize-handle"
                    aria-label="Resize crop area"
                    title="Drag to resize crop"
                  />
                </div>
                <div
                  className="focal-marker"
                  style={{
                    left: `${activeCrop.focalX * 100}%`,
                    top: `${activeCrop.focalY * 100}%`,
                  }}
                />
              </div>
              <div className="field" style={{ maxWidth: 420, marginTop: 16 }}>
                <label htmlFor="background-zoom">Crop scale ({activeCrop.zoom.toFixed(1)}×)</label>
                <input
                  id="background-zoom"
                  type="range"
                  min={1}
                  max={3}
                  step={0.1}
                  value={activeCrop.zoom}
                  onChange={(e) => setCropDraft({ ...activeCrop, zoom: Number(e.target.value) })}
                />
              </div>
            </div>
          )}

          <div className="bg-grid">
            {groupBackgrounds.map((bg) => (
              <article key={bg.id} className={`bg-card${bg.enabled ? ' is-selected' : ''}`}>
                <div className="bg-image-wrap">
                  {bg.thumbnailDataUrl && !bg.missing ? (
                    <img src={bg.thumbnailDataUrl} alt={bg.credit ?? 'Background image'} />
                  ) : (
                    <div className="bg-missing" role="img" aria-label="Image file not found">
                      {bg.missing ? 'Image file not found' : 'No preview'}
                    </div>
                  )}
                  {bg.enabled && (
                    <span className="bg-selected-check" aria-label="In rotation">
                      ✓
                    </span>
                  )}
                </div>
                <div className="bg-card-body">
                  <div className="row" style={{ justifyContent: 'space-between' }}>
                    <span className="muted">
                      {bg.width}×{bg.height}
                    </span>
                    {bg.builtin ? (
                      <span className="badge">Built-in</span>
                    ) : (
                      <span className="badge">User</span>
                    )}
                  </div>
                  {bg.missing && (
                    <span className="badge badge-warning">
                      The image file is missing. Remove it or add it again.
                    </span>
                  )}
                  {bg.upscaleWarning && (
                    <span className="badge" title="Smaller than display resolution">
                      Low resolution
                    </span>
                  )}
                  <span className="muted">{bg.credit}</span>
                  <div className="row">
                    <label className="checkbox-label">
                      <input
                        type="checkbox"
                        checked={bg.enabled}
                        onChange={() => void handleToggleBackground(bg)}
                      />
                      In rotation
                    </label>
                    <button
                      type="button"
                      className="btn btn-quiet"
                      disabled={bg.missing}
                      onClick={() => {
                        setBgNotice(null);
                        setCropDraft({ focalX: bg.focalX, focalY: bg.focalY, zoom: bg.zoom });
                        setFocalBgId(bg.id);
                      }}
                    >
                      Adjust crop
                    </button>
                    {multiScreen && (
                      <select
                        className="use-on-screen"
                        aria-label={`Use ${bg.credit ?? 'this image'} on a screen`}
                        value=""
                        disabled={bg.missing || useOnScreenBusy}
                        onChange={(e) => {
                          const chosen = numberedMonitors.find(
                            (entry) => entry.monitor.id === e.target.value,
                          );
                          if (chosen) void handleUseOnScreen(bg, chosen.monitor.id, chosen.number);
                        }}
                      >
                        <option value="" disabled>
                          Use on screen…
                        </option>
                        {numberedMonitors.map((entry) => (
                          <option key={entry.monitor.id} value={entry.monitor.id}>
                            {screenLabel(entry)}
                          </option>
                        ))}
                      </select>
                    )}
                    {!bg.builtin && (
                      <button
                        type="button"
                        className="btn btn-danger btn-quiet"
                        onClick={() => void handleDeleteBackground(bg.id)}
                      >
                        Delete
                      </button>
                    )}
                  </div>
                </div>
              </article>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

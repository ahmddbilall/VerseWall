import { useMemo, useState } from 'react';
import type { ContentListPayload } from '@shared/ipc';
import {
  DEFAULT_TEXT_STYLE,
  type AppSettings,
  type BackgroundAssignment,
  type BackgroundMode,
  type MonitorInfo,
  type MonitorOverrideRow,
  type TextStyle,
  type VerseAssignment,
  type VerseMode,
} from '@shared/types';
import {
  backgroundDisplayNames,
  canAdvanceScreenImage,
  canAdvanceScreenVerse,
  currentBackgroundId,
  currentVerseId,
  numberMonitors,
  screenLabel,
  screenName,
  type NumberedMonitor,
} from '../screens';
import { BackgroundPicker, pickerAvailability } from './BackgroundPicker';
import { PreviewCanvas } from './PreviewCanvas';
import { ScreenLayoutDiagram } from './ScreenLayoutDiagram';
import { VersePicker, verseAvailability } from './VersePicker';

interface ScreensPageProps {
  settings: AppSettings;
  content: ContentListPayload;
  monitors: MonitorInfo[];
  overrides: MonitorOverrideRow[];
  refreshKey: number;
  selectedMonitorId: string | null;
  onSelectMonitor: (monitorId: string) => void;
  onRefresh: () => void;
}

/** The unsaved, editable form of a screen's settings. */
interface Draft {
  backgroundMode: BackgroundMode;
  pinnedBackgroundId: string | null;
  pool: string[];
  verseMode: VerseMode;
  pinnedVerseId: string | null;
  versePool: string[];
  textStyle: TextStyle | null;
}

interface StatusMessage {
  kind: 'ok' | 'error';
  text: string;
}

type BusyAction = 'assignment' | 'save' | 'next' | 'nextVerse' | 'copy' | 'reset' | 'add';

interface ModeOption<M> {
  mode: M;
  title: string;
  description: string;
}

function imageModeOptions(multi: boolean): ModeOption<BackgroundMode>[] {
  return [
    {
      mode: 'inherit',
      title: 'Follow the main setting',
      description: multi
        ? 'Uses the wallpaper image choice at the top of this page.'
        : 'Changes with the normal rotation.',
    },
    {
      mode: 'pinned',
      title: 'One image',
      description: 'This screen always shows the image you choose.',
    },
    {
      mode: 'pool',
      title: 'Rotate selected images',
      description: 'This screen rotates through the images you choose.',
    },
  ];
}

function verseModeOptions(multi: boolean): ModeOption<VerseMode>[] {
  return [
    {
      mode: 'inherit',
      title: 'Follow the main setting',
      description: multi
        ? 'Uses the text choice at the top of this page.'
        : 'Changes with the normal rotation.',
    },
    {
      mode: 'pinned',
      title: 'One verse',
      description: 'This screen always shows the verse you choose.',
    },
    {
      mode: 'pool',
      title: 'Rotate selected verses',
      description: 'This screen rotates through the verses you choose.',
    },
  ];
}

function toDraft(stored: MonitorOverrideRow | undefined): Draft {
  return {
    backgroundMode: stored?.backgroundMode ?? 'inherit',
    pinnedBackgroundId: stored?.pinnedBackgroundId ?? null,
    pool: stored ? [...stored.pool] : [],
    verseMode: stored?.verseMode ?? 'inherit',
    pinnedVerseId: stored?.pinnedVerseId ?? null,
    versePool: stored ? [...stored.versePool] : [],
    textStyle: stored?.textStyle ?? null,
  };
}

function draftKey(draft: Draft): string {
  return JSON.stringify({
    ...draft,
    pool: [...draft.pool].sort(),
    versePool: [...draft.versePool].sort(),
  });
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function ScreensPage({
  settings,
  content,
  monitors,
  overrides,
  refreshKey,
  selectedMonitorId,
  onSelectMonitor,
  onRefresh,
}: ScreensPageProps) {
  const numbered = useMemo(() => numberMonitors(monitors), [monitors]);
  const selected: NumberedMonitor | undefined =
    numbered.find((entry) => entry.monitor.id === selectedMonitorId) ?? numbered[0];
  const [assignmentBusy, setAssignmentBusy] = useState(false);
  const [assignmentError, setAssignmentError] = useState<string | null>(null);
  const [pending, setPending] = useState<{
    background?: BackgroundAssignment;
    verse?: VerseAssignment;
  }>({});
  const multi = numbered.length > 1;

  async function changeAssignment(
    kind: 'background' | 'verse',
    next: BackgroundAssignment | VerseAssignment,
  ): Promise<void> {
    const current =
      kind === 'background' ? settings.backgroundAssignment : settings.verseAssignment;
    if (next === current) return;
    setAssignmentBusy(true);
    setAssignmentError(null);
    setPending(kind === 'background' ? { background: next } : { verse: next });
    try {
      const res = await window.versewall.settingsSet(
        kind === 'background' ? { backgroundAssignment: next } : { verseAssignment: next },
      );
      if (!res.ok) {
        setAssignmentError(res.message);
        return;
      }
      onRefresh();
    } catch (err: unknown) {
      setAssignmentError(errorText(err));
    } finally {
      setAssignmentBusy(false);
      setPending({});
    }
  }

  return (
    <section aria-labelledby="screens-heading">
      <div className="page-header">
        <div>
          <h1 id="screens-heading">Screens</h1>
          <p className="page-description">
            {multi
              ? 'Choose whether your screens share one wallpaper image and one text, then adjust any single screen.'
              : 'Adjust the wallpaper image and text settings for your screen.'}
          </p>
        </div>
      </div>

      {multi && (
        <div className="card assignment-card">
          <div className="assignment-groups">
            <AssignmentGroup
              title="Wallpaper image on your screens"
              name="background-assignment"
              options={[
                ['same', 'Same wallpaper image on every screen'],
                ['different', 'Different wallpaper image on each screen'],
              ]}
              value={pending.background ?? settings.backgroundAssignment}
              disabled={assignmentBusy}
              onChange={(value) => void changeAssignment('background', value)}
            />
            <AssignmentGroup
              title="Text on your screens"
              name="verse-assignment"
              options={[
                ['same', 'Same text on every screen'],
                ['different', 'Different text on each screen'],
              ]}
              value={pending.verse ?? settings.verseAssignment}
              disabled={assignmentBusy}
              onChange={(value) => void changeAssignment('verse', value)}
            />
          </div>
          <p className="muted">
            {assignmentBusy
              ? 'Updating your wallpapers…'
              : 'Changing these updates your wallpapers right away. Screens set to one image or verse, or to a rotating selection, below keep their own choice.'}
          </p>
          {assignmentError && (
            <p className="banner-error" role="alert">
              {assignmentError}
            </p>
          )}
        </div>
      )}

      {numbered.length === 0 && (
        <div className="card">
          <h2>No screens found</h2>
          <p className="muted">
            Windows did not report any screens. Reconnect a display, then open this page again.
          </p>
        </div>
      )}

      {multi && (
        <div className="card">
          <h2>Your screens</h2>
          <ScreenLayoutDiagram
            monitors={numbered}
            content={content}
            overrides={overrides}
            assignment={settings.backgroundAssignment}
            verseAssignment={settings.verseAssignment}
            selectedId={selected?.monitor.id ?? null}
            onSelect={onSelectMonitor}
          />
          <p className="muted diagram-hint">
            Select a screen to change its wallpaper image and text.
          </p>
        </div>
      )}

      {selected && (
        <ScreenEditor
          key={selected.monitor.id}
          entry={selected}
          settings={settings}
          content={content}
          overrides={overrides}
          screenCount={numbered.length}
          otherScreens={numbered.filter((e) => e.monitor.id !== selected.monitor.id)}
          refreshKey={refreshKey}
          onRefresh={onRefresh}
        />
      )}

      <p className="muted virtual-desktop-note">
        If you use a different wallpaper on each Windows virtual desktop, VerseWall changes the
        desktop you are on.
      </p>
    </section>
  );
}

interface AssignmentGroupProps {
  title: string;
  name: string;
  options: readonly (readonly ['same' | 'different', string])[];
  value: 'same' | 'different';
  disabled: boolean;
  onChange: (value: 'same' | 'different') => void;
}

function AssignmentGroup({
  title,
  name,
  options,
  value,
  disabled,
  onChange,
}: AssignmentGroupProps) {
  return (
    <fieldset className="assignment-group" disabled={disabled}>
      <legend>{title}</legend>
      <div className="choice-list" role="radiogroup" aria-label={title}>
        {options.map(([optionValue, label]) => (
          <label key={optionValue} className="choice-item">
            <input
              type="radio"
              name={name}
              value={optionValue}
              checked={value === optionValue}
              onChange={() => onChange(optionValue)}
            />
            <span>{label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

interface ScreenEditorProps {
  entry: NumberedMonitor;
  settings: AppSettings;
  content: ContentListPayload;
  overrides: MonitorOverrideRow[];
  screenCount: number;
  otherScreens: NumberedMonitor[];
  refreshKey: number;
  onRefresh: () => void;
}

function ScreenEditor({
  entry,
  settings,
  content,
  overrides,
  screenCount,
  otherScreens,
  refreshKey,
  onRefresh,
}: ScreenEditorProps) {
  const { monitor } = entry;
  const stored = overrides.find((o) => o.monitorId === monitor.id);
  const storedDraft = useMemo(() => toDraft(stored), [stored]);
  // `edits` is null until the user changes something. Until then the form follows the saved
  // settings; once edited it is never overwritten by a background refresh.
  const [edits, setEdits] = useState<Draft | null>(null);
  const [busy, setBusy] = useState<BusyAction | null>(null);
  const [status, setStatus] = useState<StatusMessage | null>(null);
  const [confirmCopy, setConfirmCopy] = useState(false);

  const draft = edits ?? storedDraft;
  const dirty = edits !== null && draftKey(edits) !== draftKey(storedDraft);
  const names = useMemo(() => backgroundDisplayNames(content.backgrounds), [content.backgrounds]);
  const backgroundsById = useMemo(
    () => new Map(content.backgrounds.map((bg) => [bg.id, bg])),
    [content.backgrounds],
  );
  const label = screenName(entry.number);
  const assignment = settings.backgroundAssignment;
  const canNext = canAdvanceScreenImage(stored, assignment);
  const canNextVerse = canAdvanceScreenVerse(stored, settings.verseAssignment);
  const verseById = useMemo(() => new Map(content.verses.map((v) => [v.id, v])), [content.verses]);
  const isBusy = busy !== null;

  function update(patch: Partial<Draft>): void {
    setStatus(null);
    setConfirmCopy(false);
    setEdits({ ...draft, ...patch });
  }

  const currentId = currentBackgroundId(content, monitor.id);
  const usableCurrent = (mode: 'single' | 'multi'): string | null => {
    const bg = currentId ? backgroundsById.get(currentId) : undefined;
    return bg && pickerAvailability(bg, mode).selectable ? bg.id : null;
  };

  function chooseMode(mode: BackgroundMode): void {
    if (mode === draft.backgroundMode) return;
    const patch: Partial<Draft> = { backgroundMode: mode };
    if (mode === 'pinned' && !draft.pinnedBackgroundId) {
      patch.pinnedBackgroundId = usableCurrent('single');
    }
    if (mode === 'pool' && draft.pool.length === 0) {
      const current = usableCurrent('multi');
      patch.pool = current ? [current] : [];
    }
    update(patch);
  }

  const currentVerse = currentVerseId(content, monitor.id);
  const usableCurrentVerse = (mode: 'single' | 'multi'): string | null => {
    const verse = currentVerse ? verseById.get(currentVerse) : undefined;
    return verse && verseAvailability(verse, mode).selectable ? verse.id : null;
  };

  function chooseVerseMode(mode: VerseMode): void {
    if (mode === draft.verseMode) return;
    const patch: Partial<Draft> = { verseMode: mode };
    if (mode === 'pinned' && !draft.pinnedVerseId) {
      patch.pinnedVerseId = usableCurrentVerse('single');
    }
    if (mode === 'pool' && draft.versePool.length === 0) {
      const current = usableCurrentVerse('multi');
      patch.versePool = current ? [current] : [];
    }
    update(patch);
  }

  function updateCustomStyle(patch: Partial<TextStyle>): void {
    const base = draft.textStyle ?? settings.style ?? DEFAULT_TEXT_STYLE;
    update({ textStyle: { ...base, ...patch } });
  }

  // Which image the live preview shows for the unsaved settings.
  const previewBackgroundId = ((): string | undefined => {
    if (draft.backgroundMode === 'pinned')
      return draft.pinnedBackgroundId ?? currentId ?? undefined;
    if (draft.backgroundMode === 'pool') {
      if (currentId && draft.pool.includes(currentId)) return currentId;
      return (
        draft.pool.find((id) => backgroundsById.get(id)?.missing === false) ??
        currentId ??
        undefined
      );
    }
    const global = content.lastApplied?.globalBackgroundId;
    return (assignment === 'same' ? global : currentId) ?? currentId ?? undefined;
  })();
  // Which verse the live preview shows for the unsaved settings.
  const previewVerseId = ((): string | undefined => {
    if (draft.verseMode === 'pinned') return draft.pinnedVerseId ?? currentVerse ?? undefined;
    if (draft.verseMode === 'pool') {
      if (currentVerse && draft.versePool.includes(currentVerse)) return currentVerse;
      return (
        draft.versePool.find((id) => verseById.get(id)?.enabled === true) ??
        currentVerse ??
        undefined
      );
    }
    const shared = content.lastApplied?.verseId;
    return (
      (settings.verseAssignment === 'same' ? shared : currentVerse) ?? currentVerse ?? undefined
    );
  })();
  const previewStyle = useMemo(
    () => draft.textStyle ?? settings.style,
    [draft.textStyle, settings.style],
  );

  /** Returns an error message when the draft cannot be saved. */
  function validate(candidate: Draft): string | null {
    if (candidate.backgroundMode === 'pinned') {
      const bg = candidate.pinnedBackgroundId
        ? backgroundsById.get(candidate.pinnedBackgroundId)
        : undefined;
      if (!bg) return 'Choose an image for this screen.';
      if (bg.missing) return 'That image file could not be found. Choose another image.';
    }
    if (candidate.backgroundMode === 'pool') {
      const usable = candidate.pool.filter((id) => {
        const bg = backgroundsById.get(id);
        return bg !== undefined && pickerAvailability(bg, 'multi').selectable;
      });
      if (usable.length === 0) return 'Choose at least one image to rotate on this screen.';
    }
    if (candidate.verseMode === 'pinned') {
      if (!candidate.pinnedVerseId || !verseById.has(candidate.pinnedVerseId)) {
        return 'Choose a verse for this screen.';
      }
    }
    if (candidate.verseMode === 'pool') {
      if (candidate.versePool.filter((id) => verseById.get(id)?.enabled === true).length === 0) {
        return 'Choose at least one verse to rotate on this screen.';
      }
    }
    return null;
  }

  function toRow(monitorId: string, candidate: Draft): MonitorOverrideRow {
    const pool = candidate.pool.filter((id) => {
      const bg = backgroundsById.get(id);
      return bg !== undefined && pickerAvailability(bg, 'multi').selectable;
    });
    return {
      monitorId,
      backgroundMode: candidate.backgroundMode,
      pinnedBackgroundId: candidate.pinnedBackgroundId,
      pool,
      verseMode: candidate.verseMode,
      pinnedVerseId: candidate.pinnedVerseId,
      versePool: candidate.versePool.filter((id) => verseById.get(id)?.enabled === true),
      textStyle: candidate.textStyle,
    };
  }

  /** Stores one screen's settings; a plain "follow the main setting" simply removes its row. */
  async function storeFor(monitorId: string, candidate: Draft): Promise<string | null> {
    const plain =
      candidate.backgroundMode === 'inherit' &&
      candidate.verseMode === 'inherit' &&
      candidate.textStyle === null;
    const res = plain
      ? await window.versewall.overrideReset({ monitorId })
      : await window.versewall.overrideSet(toRow(monitorId, candidate));
    return res.ok ? null : res.message;
  }

  async function run(action: BusyAction, task: () => Promise<StatusMessage | null>): Promise<void> {
    setBusy(action);
    setStatus(null);
    setConfirmCopy(false);
    try {
      const result = await task();
      if (result) setStatus(result);
    } catch (err: unknown) {
      setStatus({ kind: 'error', text: errorText(err) });
    } finally {
      setBusy(null);
    }
  }

  async function applyAll(prefix: string, success: string): Promise<StatusMessage> {
    const res = await window.versewall.wallpaperApplyNow();
    onRefresh();
    return res.ok
      ? { kind: 'ok', text: success }
      : { kind: 'error', text: `${prefix} ${res.message}` };
  }

  const saveAndApply = (): Promise<void> =>
    run('save', async () => {
      const problem = validate(draft);
      if (problem) return { kind: 'error', text: problem };
      const failure = await storeFor(monitor.id, draft);
      if (failure) return { kind: 'error', text: failure };
      setEdits(null);
      return applyAll(
        'Your changes were saved, but the wallpaper could not be updated.',
        `Saved and applied to ${label}.`,
      );
    });

  const nextImage = (): Promise<void> =>
    run('next', async () => {
      const res = await window.versewall.monitorNextBackground({ monitorId: monitor.id });
      if (!res.ok) return { kind: 'error', text: res.message };
      onRefresh();
      return { kind: 'ok', text: `${label} now shows a new image.` };
    });

  const nextVerse = (): Promise<void> =>
    run('nextVerse', async () => {
      const res = await window.versewall.monitorNextVerse({ monitorId: monitor.id });
      if (!res.ok) return { kind: 'error', text: res.message };
      onRefresh();
      return { kind: 'ok', text: `${label} now shows a new verse.` };
    });

  const copyToAll = (): Promise<void> =>
    run('copy', async () => {
      const problem = validate(draft);
      if (problem) return { kind: 'error', text: problem };
      for (const target of [entry, ...otherScreens]) {
        const failure = await storeFor(target.monitor.id, draft);
        if (failure) {
          return {
            kind: 'error',
            text: `Could not save ${screenName(target.number)}. ${failure}`,
          };
        }
      }
      setEdits(null);
      return applyAll(
        'The settings were saved on every screen, but the wallpaper could not be updated.',
        `These settings now apply to all ${screenCount} screens.`,
      );
    });

  const resetScreen = (): Promise<void> =>
    run('reset', async () => {
      const res = await window.versewall.overrideReset({ monitorId: monitor.id });
      if (!res.ok) return { kind: 'error', text: res.message };
      setEdits(null);
      return applyAll(
        'The screen was reset, but the wallpaper could not be updated.',
        `${label} now follows the main setting.`,
      );
    });

  const addImage = (): Promise<void> =>
    run('add', async () => {
      const res = await window.versewall.backgroundImport();
      if (!res.ok) return { kind: 'error', text: res.message };
      if (res.data.canceled || !res.data.background) return null;
      const added = res.data.background;
      if (draft.backgroundMode === 'pinned') update({ pinnedBackgroundId: added.id });
      else if (draft.backgroundMode === 'pool') update({ pool: [...draft.pool, added.id] });
      onRefresh();
      return {
        kind: 'ok',
        text: res.data.upscaleWarning
          ? 'Image added. It is smaller than one or more screens and may look soft.'
          : 'Image added and selected for this screen.',
      };
    });

  const customStyle = draft.textStyle;

  return (
    <div className="card screen-editor" aria-labelledby="screen-editor-heading">
      <div className="screen-editor-header">
        <h2 id="screen-editor-heading">{screenLabel(entry)}</h2>
        {dirty && (
          <span className="badge badge-warning" data-testid="unsaved-hint">
            Unsaved changes
          </span>
        )}
      </div>

      <div className="screen-editor-top">
        <div
          className="screen-editor-preview"
          style={{ maxWidth: `${Math.round((monitor.width / monitor.height) * 340)}px` }}
        >
          <PreviewCanvas
            monitorId={monitor.id}
            backgroundId={previewBackgroundId}
            verseId={previewVerseId}
            styleOverride={previewStyle}
            refreshKey={refreshKey}
            fontBuffers={content.fontBuffers}
            maxRenderWidth={960}
            variant="compact"
            aspect={monitor}
            hideMeta
            label={label}
          />
          <p className="muted">Preview of your changes. Nothing is applied until you save.</p>
        </div>

        <fieldset className="mode-fieldset" disabled={isBusy}>
          <legend>Wallpaper image for {label}</legend>
          <div
            className="choice-list"
            role="radiogroup"
            aria-label={`Wallpaper image for ${label}`}
          >
            {imageModeOptions(screenCount > 1).map((option) => (
              <label key={option.mode} className="choice-item choice-item-block">
                <input
                  type="radio"
                  name="screen-background-mode"
                  value={option.mode}
                  checked={draft.backgroundMode === option.mode}
                  onChange={() => chooseMode(option.mode)}
                />
                <span>
                  <strong>{option.title}</strong>
                  <span className="muted choice-description">{option.description}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      </div>

      {draft.backgroundMode !== 'inherit' && (
        <BackgroundPicker
          key={draft.backgroundMode}
          backgrounds={content.backgrounds}
          names={names}
          monitor={monitor}
          mode={draft.backgroundMode === 'pinned' ? 'single' : 'multi'}
          label={
            draft.backgroundMode === 'pinned'
              ? `Image for ${label}`
              : `Images to rotate on ${label}`
          }
          selectedIds={
            draft.backgroundMode === 'pinned'
              ? draft.pinnedBackgroundId
                ? [draft.pinnedBackgroundId]
                : []
              : draft.pool
          }
          disabled={isBusy}
          onChange={(ids) =>
            draft.backgroundMode === 'pinned'
              ? update({ pinnedBackgroundId: ids[0] ?? null })
              : update({ pool: ids })
          }
          onAddImage={() => void addImage()}
        />
      )}

      <div className="text-section">
        <fieldset className="mode-fieldset" disabled={isBusy}>
          <legend>Text for {label}</legend>
          <div className="choice-list" role="radiogroup" aria-label={`Text for ${label}`}>
            {verseModeOptions(screenCount > 1).map((option) => (
              <label key={option.mode} className="choice-item choice-item-block">
                <input
                  type="radio"
                  name="screen-verse-mode"
                  value={option.mode}
                  checked={draft.verseMode === option.mode}
                  onChange={() => chooseVerseMode(option.mode)}
                />
                <span>
                  <strong>{option.title}</strong>
                  <span className="muted choice-description">{option.description}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        {draft.verseMode !== 'inherit' && (
          <VersePicker
            key={draft.verseMode}
            verses={content.verses}
            mode={draft.verseMode === 'pinned' ? 'single' : 'multi'}
            label={
              draft.verseMode === 'pinned' ? `Verse for ${label}` : `Verses to rotate on ${label}`
            }
            selectedIds={
              draft.verseMode === 'pinned'
                ? draft.pinnedVerseId
                  ? [draft.pinnedVerseId]
                  : []
                : draft.versePool
            }
            disabled={isBusy}
            onChange={(ids) =>
              draft.verseMode === 'pinned'
                ? update({ pinnedVerseId: ids[0] ?? null })
                : update({ versePool: ids })
            }
          />
        )}
      </div>

      <div className="field style-field">
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={customStyle !== null}
            disabled={isBusy}
            onChange={(e) => update({ textStyle: e.target.checked ? { ...settings.style } : null })}
          />
          Use a custom text style for this screen
        </label>
      </div>

      {customStyle && (
        <div className="style-controls">
          <div className="row style-colors">
            <label className="field">
              <span>Arabic</span>
              <input
                type="color"
                value={customStyle.arabicColor}
                disabled={isBusy}
                onChange={(e) => updateCustomStyle({ arabicColor: e.target.value.toUpperCase() })}
              />
            </label>
            <label className="field">
              <span>English</span>
              <input
                type="color"
                value={customStyle.englishColor}
                disabled={isBusy}
                onChange={(e) => updateCustomStyle({ englishColor: e.target.value.toUpperCase() })}
              />
            </label>
            <label className="field">
              <span>Reference</span>
              <input
                type="color"
                value={customStyle.referenceColor}
                disabled={isBusy}
                onChange={(e) =>
                  updateCustomStyle({ referenceColor: e.target.value.toUpperCase() })
                }
              />
            </label>
          </div>
          <div className="field">
            <label htmlFor="screen-backdrop">
              Backdrop: {Math.round(customStyle.backdropStrength * 100)}%
            </label>
            <input
              id="screen-backdrop"
              type="range"
              min={0}
              max={0.8}
              step={0.05}
              value={customStyle.backdropStrength}
              disabled={isBusy}
              onChange={(e) => updateCustomStyle({ backdropStrength: Number(e.target.value) })}
            />
          </div>
          <div className="field">
            <label htmlFor="screen-font-scale">
              Text size: {Math.round(customStyle.fontScale * 100)}%
            </label>
            <input
              id="screen-font-scale"
              type="range"
              min={0.8}
              max={1.3}
              step={0.05}
              value={customStyle.fontScale}
              disabled={isBusy}
              onChange={(e) => updateCustomStyle({ fontScale: Number(e.target.value) })}
            />
          </div>
          <button
            type="button"
            className="btn btn-quiet"
            disabled={isBusy}
            onClick={() => update({ textStyle: null })}
          >
            Reset to global style
          </button>
        </div>
      )}

      <div className="screen-actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={isBusy}
          onClick={() => void saveAndApply()}
        >
          Save and apply
        </button>
        {canNext && (
          <button
            type="button"
            className="btn btn-secondary"
            disabled={isBusy || dirty}
            title={dirty ? 'Save your changes first.' : undefined}
            onClick={() => void nextImage()}
          >
            Next image for this screen
          </button>
        )}
        {canNextVerse && (
          <button
            type="button"
            className="btn btn-secondary"
            disabled={isBusy || dirty}
            title={dirty ? 'Save your changes first.' : undefined}
            onClick={() => void nextVerse()}
          >
            Next verse for this screen
          </button>
        )}
        {screenCount > 1 &&
          (confirmCopy ? (
            <span className="confirm-inline" role="group" aria-label="Confirm copy">
              <span>Replace the settings of the other {screenCount - 1} screens?</span>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={isBusy}
                onClick={() => void copyToAll()}
              >
                Copy
              </button>
              <button type="button" className="btn btn-quiet" onClick={() => setConfirmCopy(false)}>
                Cancel
              </button>
            </span>
          ) : (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={isBusy}
              onClick={() => setConfirmCopy(true)}
            >
              Copy these settings to all screens
            </button>
          ))}
        <button
          type="button"
          className="btn btn-danger btn-quiet"
          disabled={isBusy}
          onClick={() => void resetScreen()}
        >
          Reset this screen
        </button>
      </div>
      {(canNext || canNextVerse) && dirty && (
        <p className="muted">
          Save your changes before choosing the next {canNext ? 'image' : 'verse'}
          {canNext && canNextVerse ? ' or verse' : ''}.
        </p>
      )}
      {status && (
        <p
          key={status.kind}
          className={status.kind === 'error' ? 'banner-error' : 'inline-status'}
          role={status.kind === 'error' ? 'alert' : 'status'}
        >
          {status.text}
        </p>
      )}

      <details className="tech-details">
        <summary>Technical details</summary>
        <p className="muted">Device ID: {monitor.id}</p>
        <p className="muted">
          Position ({monitor.x}, {monitor.y})
        </p>
      </details>
    </div>
  );
}

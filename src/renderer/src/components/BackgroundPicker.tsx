import { useId } from 'react';
import type { BackgroundWithThumbnail } from '@shared/ipc';
import type { MonitorInfo } from '@shared/types';
import { isLowResolutionFor, screenSize } from '../screens';

interface BackgroundPickerProps {
  backgrounds: BackgroundWithThumbnail[];
  names: Map<string, string>;
  monitor: MonitorInfo;
  /** `single` picks one image (radio buttons); `multi` picks several (checkboxes). */
  mode: 'single' | 'multi';
  /** Accessible name of the whole picker. */
  label: string;
  selectedIds: string[];
  disabled?: boolean;
  onChange: (ids: string[]) => void;
  onAddImage: () => void;
}

/**
 * Whether an image can be chosen here. Rotation pools only use images that are turned on in the
 * Backgrounds page and whose file can be read; a pinned image only needs a readable file.
 */
export function pickerAvailability(
  bg: BackgroundWithThumbnail,
  mode: 'single' | 'multi',
): { selectable: boolean; reason: string | null } {
  if (bg.missing) return { selectable: false, reason: 'Image file not found' };
  if (mode === 'multi' && !bg.enabled) {
    return { selectable: false, reason: 'Turned off in Backgrounds' };
  }
  return { selectable: true, reason: null };
}

export function BackgroundPicker({
  backgrounds,
  names,
  monitor,
  mode,
  label,
  selectedIds,
  disabled = false,
  onChange,
  onAddImage,
}: BackgroundPickerProps) {
  const groupName = useId();
  const selectable = backgrounds.filter((bg) => pickerAvailability(bg, mode).selectable);
  const selectedSet = new Set(selectedIds);
  const selectedCount = selectable.filter((bg) => selectedSet.has(bg.id)).length;

  function toggle(id: string): void {
    if (mode === 'single') {
      onChange([id]);
    } else {
      onChange(selectedSet.has(id) ? selectedIds.filter((x) => x !== id) : [...selectedIds, id]);
    }
  }

  return (
    <fieldset className="bg-picker" disabled={disabled}>
      <legend>{label}</legend>
      <div className="bg-picker-toolbar">
        {mode === 'multi' ? (
          <>
            <span className="muted" aria-live="polite">
              {selectedCount} of {selectable.length} selected
            </span>
            <button
              type="button"
              className="btn btn-quiet btn-small"
              onClick={() => onChange(selectable.map((bg) => bg.id))}
              disabled={selectable.length === 0 || selectedCount === selectable.length}
            >
              Select all
            </button>
            <button
              type="button"
              className="btn btn-quiet btn-small"
              onClick={() => onChange([])}
              disabled={selectedCount === 0}
            >
              Clear
            </button>
          </>
        ) : (
          <span className="muted">Choose one image.</span>
        )}
        <button
          type="button"
          className="btn btn-secondary btn-small bg-picker-add"
          onClick={onAddImage}
        >
          Add image
        </button>
      </div>
      {backgrounds.length === 0 ? (
        <p className="muted">Add an image to use it as a background.</p>
      ) : (
        <div className="bg-picker-grid">
          {backgrounds.map((bg) => {
            const name = names.get(bg.id) ?? 'Image';
            const { selectable: canSelect, reason } = pickerAvailability(bg, mode);
            const lowRes = isLowResolutionFor(bg, monitor);
            const checked = selectedSet.has(bg.id);
            const accessibleName = [
              name,
              `${bg.width}×${bg.height}`,
              lowRes ? 'low resolution for this screen' : null,
              reason,
            ]
              .filter(Boolean)
              .join(', ');
            return (
              <label
                key={bg.id}
                className={`bg-picker-item${checked ? ' is-checked' : ''}${canSelect ? '' : ' is-unavailable'}`}
                title={reason ?? name}
              >
                <input
                  type={mode === 'single' ? 'radio' : 'checkbox'}
                  name={groupName}
                  checked={checked}
                  disabled={!canSelect}
                  aria-label={accessibleName}
                  onChange={() => toggle(bg.id)}
                />
                <span className="bg-picker-thumb">
                  {bg.thumbnailDataUrl && !bg.missing ? (
                    <img src={bg.thumbnailDataUrl} alt="" />
                  ) : (
                    <span className="bg-picker-placeholder">
                      {bg.missing ? 'File not found' : 'No preview'}
                    </span>
                  )}
                  {checked && (
                    <span className="bg-picker-check" aria-hidden="true">
                      ✓
                    </span>
                  )}
                </span>
                <span className="bg-picker-meta">
                  <span className="bg-picker-name">{name}</span>
                  <span className="muted">{screenSize(bg)}</span>
                  {lowRes && canSelect && (
                    <span className="badge" title="Smaller than this screen; it may look soft.">
                      Low resolution
                    </span>
                  )}
                  {reason && <span className="badge">{reason}</span>}
                </span>
              </label>
            );
          })}
        </div>
      )}
    </fieldset>
  );
}

import { useId, useState } from 'react';
import type { VerseRow } from '@shared/types';
import { filterVerses, VERSE_FILTERS, type VerseFilter } from '../screens';

interface VersePickerProps {
  verses: VerseRow[];
  /** `single` picks one verse (radio buttons); `multi` picks several (checkboxes). */
  mode: 'single' | 'multi';
  /** Accessible name of the whole picker. */
  label: string;
  selectedIds: string[];
  disabled?: boolean;
  onChange: (ids: string[]) => void;
}

/**
 * Whether a verse can be chosen here. A rotating selection only uses verses that are in rotation
 * (turned on in the Verses page); a single pinned verse may be any verse.
 */
export function verseAvailability(
  verse: VerseRow,
  mode: 'single' | 'multi',
): { selectable: boolean; reason: string | null } {
  if (mode === 'multi' && !verse.enabled) {
    return { selectable: false, reason: 'Not in rotation' };
  }
  return { selectable: true, reason: null };
}

export function VersePicker({
  verses,
  mode,
  label,
  selectedIds,
  disabled = false,
  onChange,
}: VersePickerProps) {
  const groupName = useId();
  const searchId = useId();
  const [filter, setFilter] = useState<VerseFilter>('all');
  const [query, setQuery] = useState('');

  const shown = filterVerses(verses, filter, query);
  const selectable = verses.filter((v) => verseAvailability(v, mode).selectable);
  const shownSelectable = shown.filter((v) => verseAvailability(v, mode).selectable);
  const selectedSet = new Set(selectedIds);
  const selectedCount = selectable.filter((v) => selectedSet.has(v.id)).length;
  const allShownSelected =
    shownSelectable.length > 0 && shownSelectable.every((v) => selectedSet.has(v.id));
  const hasOwnTexts = verses.some((v) => v.kind === 'user');

  function toggle(id: string): void {
    if (mode === 'single') {
      onChange([id]);
    } else {
      onChange(selectedSet.has(id) ? selectedIds.filter((x) => x !== id) : [...selectedIds, id]);
    }
  }

  function selectAllShown(): void {
    const merged = new Set(selectedIds);
    for (const v of shownSelectable) merged.add(v.id);
    onChange([...merged]);
  }

  return (
    <fieldset className="verse-picker" disabled={disabled}>
      <legend>{label}</legend>
      <div className="verse-picker-filters" role="group" aria-label="Category">
        {VERSE_FILTERS.map((option) => (
          <button
            key={option.id}
            type="button"
            className="library-tab"
            aria-pressed={filter === option.id}
            onClick={() => setFilter(option.id)}
          >
            {option.label}
          </button>
        ))}
      </div>
      <div className="verse-picker-toolbar">
        <label htmlFor={searchId} className="visually-hidden">
          Search texts
        </label>
        <input
          id={searchId}
          type="search"
          value={query}
          placeholder="Search texts and references"
          onChange={(e) => setQuery(e.target.value)}
        />
        {mode === 'multi' ? (
          <>
            <span className="muted" aria-live="polite">
              {selectedCount} of {selectable.length} selected
            </span>
            <button
              type="button"
              className="btn btn-quiet btn-small"
              onClick={selectAllShown}
              disabled={shownSelectable.length === 0 || allShownSelected}
            >
              Select all shown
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
          <span className="muted">Choose one verse.</span>
        )}
      </div>
      {shown.length === 0 ? (
        <p className="muted verse-picker-empty">
          {filter === 'user' && !hasOwnTexts && query.trim() === ''
            ? 'You have not added any texts of your own yet. Add one on the Verses page.'
            : 'No texts match this search.'}
        </p>
      ) : (
        <div className="verse-picker-list">
          {shown.map((verse) => {
            const { selectable: canSelect, reason } = verseAvailability(verse, mode);
            const checked = selectedSet.has(verse.id);
            const primary = verse.arabic || verse.english;
            const accessibleName = [
              primary,
              verse.arabic ? verse.english : null,
              verse.reference,
              reason ?? (!verse.enabled ? 'not in rotation' : null),
            ]
              .filter(Boolean)
              .join(', ');
            return (
              <label
                key={verse.id}
                className={`verse-picker-item${checked ? ' is-checked' : ''}${canSelect ? '' : ' is-unavailable'}`}
              >
                <input
                  type={mode === 'single' ? 'radio' : 'checkbox'}
                  name={groupName}
                  checked={checked}
                  disabled={!canSelect}
                  aria-label={accessibleName}
                  onChange={() => toggle(verse.id)}
                />
                <span className="verse-picker-body">
                  <span className="verse-picker-primary" dir="auto">
                    {primary}
                  </span>
                  {verse.arabic && verse.english && (
                    <span className="verse-picker-translation muted">{verse.english}</span>
                  )}
                  <span className="verse-picker-meta">
                    {verse.reference && <span className="muted">{verse.reference}</span>}
                    {!verse.enabled && <span className="badge">Not in rotation</span>}
                  </span>
                </span>
              </label>
            );
          })}
        </div>
      )}
    </fieldset>
  );
}

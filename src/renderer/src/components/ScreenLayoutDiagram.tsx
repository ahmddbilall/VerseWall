import type { ContentListPayload } from '@shared/ipc';
import type { MonitorOverrideRow } from '@shared/types';
import {
  computeMonitorLayout,
  currentBackgroundId,
  describeScreenBackground,
  describeScreenVerse,
  screenLabel,
  screenName,
  screenSize,
  shortModeLabel,
  shortVerseModeLabel,
  type NumberedMonitor,
} from '../screens';

interface ScreenLayoutDiagramProps {
  monitors: NumberedMonitor[];
  content: ContentListPayload;
  overrides: MonitorOverrideRow[];
  assignment: 'same' | 'different';
  verseAssignment: 'same' | 'different';
  selectedId: string | null;
  onSelect: (monitorId: string) => void;
}

/** Tallest the diagram gets, in CSS pixels; its width follows the real arrangement's shape. */
const DIAGRAM_MAX_HEIGHT = 300;

export function ScreenLayoutDiagram({
  monitors,
  content,
  overrides,
  assignment,
  verseAssignment,
  selectedId,
  onSelect,
}: ScreenLayoutDiagramProps) {
  const layout = computeMonitorLayout(monitors.map((entry) => entry.monitor));
  const ratio = layout.spanWidth / layout.spanHeight;

  return (
    <div
      className="monitor-diagram"
      role="group"
      aria-label="Screen layout"
      style={{
        aspectRatio: `${layout.spanWidth} / ${layout.spanHeight}`,
        width: `min(100%, ${Math.round(DIAGRAM_MAX_HEIGHT * ratio)}px)`,
      }}
    >
      {monitors.map((entry) => {
        const box = layout.boxes.find((b) => b.monitorId === entry.monitor.id);
        if (!box) return null;
        const override = overrides.find((o) => o.monitorId === entry.monitor.id);
        const bgId = currentBackgroundId(content, entry.monitor.id);
        const bg = bgId ? content.backgrounds.find((b) => b.id === bgId) : undefined;
        const thumbnail = bg && !bg.missing && bg.thumbnailDataUrl ? bg.thumbnailDataUrl : null;
        const selected = entry.monitor.id === selectedId;
        return (
          <button
            key={entry.monitor.id}
            type="button"
            className="monitor-box"
            aria-pressed={selected}
            aria-label={`${screenLabel(entry)}. Image: ${describeScreenBackground(override, assignment)}. Text: ${describeScreenVerse(override, verseAssignment)}`}
            style={{
              left: `${box.leftPct}%`,
              top: `${box.topPct}%`,
              width: `${box.widthPct}%`,
              height: `${box.heightPct}%`,
              backgroundImage: thumbnail ? `url("${thumbnail}")` : undefined,
            }}
            onClick={() => onSelect(entry.monitor.id)}
          >
            <span className="monitor-box-pill monitor-box-name">{screenName(entry.number)}</span>
            <span className="monitor-box-pill monitor-box-size">{screenSize(entry.monitor)}</span>
            <span className="monitor-box-pill monitor-box-mode">
              Image: {shortModeLabel(override)}
            </span>
            <span className="monitor-box-pill monitor-box-mode">
              Text: {shortVerseModeLabel(override)}
            </span>
          </button>
        );
      })}
    </div>
  );
}

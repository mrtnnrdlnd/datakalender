import React from 'react';
import { Check, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { CalendarColumnUnit, CalendarSpec } from '../core/schema';
import { keyframeAtZoom, upsertAngleKeyframe } from '../state/angleKeyframes';
import { columnKeyframeAtZoom, upsertColumnKeyframe } from '../state/columnKeyframes';
import { useAppStore } from '../state/store';
import { resolveBreakAngle, resolveCameraAngle, resolveColumnUnit } from '../viz/projection';

const COLUMN_UNITS: { unit: CalendarColumnUnit; label: string }[] = [
  { unit: 'week', label: 'Vecka' },
  { unit: 'day', label: 'Dag' },
  { unit: 'hour', label: 'Timme' },
];

interface ColumnUnitPickerProps {
  value: CalendarColumnUnit;
  pinned: boolean;
  canReset: boolean;
  onChange: (unit: CalendarColumnUnit) => void;
  onReset: () => void;
}

/** Kalenderkolumnen som ett trevägsval, med värdet och återställning av zoomnivåerna. */
const ColumnUnitPicker: React.FC<ColumnUnitPickerProps> = ({
  value,
  pinned,
  canReset,
  onChange,
  onReset,
}) => (
  <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 px-3 py-2">
    <div className="flex items-center justify-between gap-2">
      <span className="flex min-w-0 items-center gap-1.5 text-[11px] text-zinc-400">
        <span className="truncate">Kalenderkolumn</span>
        {pinned && (
          <span
            className="shrink-0 rounded-full bg-sky-500/20 px-1.5 py-0.5 text-[9px] font-medium text-sky-300"
            title="Kolumnen är sparad vid den här zoomnivån"
          >
            sparad
          </span>
        )}
      </span>
      <button
        type="button"
        onClick={onReset}
        disabled={!canReset}
        className="shrink-0 rounded-md p-0.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200 disabled:opacity-30"
        title="Återställ zoomnivåerna för kalenderkolumnen"
      >
        <RotateCcw className="h-3 w-3" />
      </button>
    </div>
    <div className="mt-1 grid grid-cols-3 gap-1">
      {COLUMN_UNITS.map(({ unit, label }) => {
        const active = unit === value;
        return (
          <button
            key={unit}
            type="button"
            onClick={() => onChange(unit)}
            aria-pressed={active}
            className={`rounded-lg border px-1 py-1 text-[10px] font-medium ${
              active
                ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                : 'border-zinc-700 text-zinc-400 hover:bg-zinc-800'
            }`}
          >
            {label}
          </button>
        );
      })}
    </div>
  </div>
);

interface AngleSliderProps {
  label: string;
  value: number;
  pinned: boolean;
  canReset: boolean;
  hint?: string;
  onChange: (angle: number) => void;
  onReset: () => void;
}

/** En vinkel som reglage, med värdet och en återställning av zoomnivåerna. */
const AngleSlider: React.FC<AngleSliderProps> = ({
  label,
  value,
  pinned,
  canReset,
  hint,
  onChange,
  onReset,
}) => (
  <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 px-3 py-2">
    <div className="flex items-center justify-between gap-2">
      <span className="flex min-w-0 items-center gap-1.5 text-[11px] text-zinc-400">
        <span className="truncate">{label}</span>
        {pinned && (
          <span
            className="shrink-0 rounded-full bg-sky-500/20 px-1.5 py-0.5 text-[9px] font-medium text-sky-300"
            title="Vinkeln är sparad vid den här zoomnivån"
          >
            sparad
          </span>
        )}
      </span>
      <div className="flex shrink-0 items-center gap-1.5">
        <span className="tabular-nums text-[11px] font-medium text-zinc-100">
          {Math.round(value)}°
        </span>
        <button
          type="button"
          onClick={onReset}
          disabled={!canReset}
          className="rounded-md p-0.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200 disabled:opacity-30"
          title="Återställ zoomnivåerna för vinkeln"
        >
          <RotateCcw className="h-3 w-3" />
        </button>
      </div>
    </div>
    <input
      type="range"
      min={0}
      max={360}
      step={1}
      value={Math.round(value)}
      onChange={(e) => onChange(Number(e.target.value))}
      aria-label={label}
      className="mt-1 w-full cursor-pointer accent-sky-500"
    />
    {hint && <p className="mt-0.5 text-[10px] text-zinc-500">{hint}</p>}
  </div>
);

/**
 * Reglageläge: reglage längs skärmens nederkant som ställer in kameravinkel,
 * brytning och kalenderkolumn för den aktuella zoomnivån. Ändringarna sparas
 * som zoomnivåer i vyns kalender, så de följer med vyn.
 */
export const VizEditBar: React.FC = () => {
  const editMode = useAppStore((s) => s.editMode);
  const calendar = useAppStore((s) => s.calendar);
  const zoom = useAppStore((s) => s.camera.zoom);
  const setCalendar = useAppStore((s) => s.setCalendar);
  const setEditMode = useAppStore((s) => s.setEditMode);

  if (!editMode) return null;

  // Läs kalendern vid varje ändring, så att snabba drag inte skriver över
  // varandra med en gammal render.
  const updateCalendar = (patch: Partial<CalendarSpec>) => {
    const current = useAppStore.getState().calendar;
    setCalendar({ ...current, ...patch });
  };

  const cameraAngle = resolveCameraAngle(calendar, zoom);
  const breakAngle = resolveBreakAngle(calendar, zoom);
  const columnUnit = resolveColumnUnit(calendar, zoom);
  const cameraPinned = keyframeAtZoom(calendar.cameraAngleByZoom, zoom) !== undefined;
  const breakPinned = keyframeAtZoom(calendar.breakAngleByZoom, zoom) !== undefined;
  const columnPinned = columnKeyframeAtZoom(calendar.columnUnitByZoom, zoom) !== undefined;
  const unrollStart = Math.min(calendar.unrollStart ?? 1.05, calendar.unrollEnd ?? 2.4);
  const cameraHint =
    zoom <= unrollStart
      ? `Kamerarörelsen syns först när hjulet rätas ut (zoom över ${unrollStart.toFixed(2)}x).`
      : undefined;

  // Läs zoom och keyframes ur storen vid varje drag, så att en snabb följd av
  // ändringar alltid bygger på den senaste listan.
  const updateAngle = (field: 'breakAngleByZoom' | 'cameraAngleByZoom', angle: number) => {
    const state = useAppStore.getState();
    const current = state.calendar;
    const keyframes = upsertAngleKeyframe(current[field], state.camera.zoom, angle);
    setCalendar({
      ...current,
      ...(field === 'cameraAngleByZoom'
        ? { cameraAngleByZoom: keyframes }
        : { breakAngleByZoom: keyframes }),
    });
  };

  const setCameraAngle = (angle: number) => updateAngle('cameraAngleByZoom', angle);
  const setBreakAngle = (angle: number) => updateAngle('breakAngleByZoom', angle);

  const setColumnUnit = (unit: CalendarColumnUnit) => {
    const state = useAppStore.getState();
    const current = state.calendar;
    setCalendar({
      ...current,
      columnUnitByZoom: upsertColumnKeyframe(current.columnUnitByZoom, state.camera.zoom, unit),
    });
  };

  const resetCameraAngles = () => updateCalendar({ cameraAngleByZoom: undefined });
  const resetBreakAngles = () => updateCalendar({ breakAngleByZoom: undefined });
  const resetColumnUnits = () => updateCalendar({ columnUnitByZoom: undefined });

  return (
    <aside
      aria-label="Redigera vy"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-zinc-800 bg-zinc-950/95 backdrop-blur"
      style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
    >
      <div
        className="mx-auto w-full max-w-3xl px-4 py-2.5"
        style={{
          paddingLeft: 'calc(env(safe-area-inset-left, 0px) + 1rem)',
          paddingRight: 'calc(env(safe-area-inset-right, 0px) + 1rem)',
        }}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 shrink-0 text-sky-400" />
            <span className="shrink-0 text-xs font-semibold text-zinc-100">Redigera vy</span>
            <span className="shrink-0 rounded-full border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 text-[10px] tabular-nums text-sky-200">
              {zoom.toFixed(2)}x
            </span>
            <span className="hidden truncate text-[10px] text-zinc-500 sm:inline">
              Inställningarna sparas vid den här zoomnivån
            </span>
          </div>
          <button
            type="button"
            onClick={() => setEditMode(false)}
            className="flex shrink-0 items-center gap-1 rounded-full border border-zinc-700 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:bg-zinc-800"
            title="Stäng reglageläget"
          >
            <Check className="h-3.5 w-3.5 text-sky-400" />
            Klar
          </button>
        </div>

        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3 sm:gap-3">
          <AngleSlider
            label="Kameravinkel"
            value={cameraAngle}
            pinned={cameraPinned}
            canReset={(calendar.cameraAngleByZoom?.length ?? 0) > 0}
            hint={cameraHint}
            onChange={setCameraAngle}
            onReset={resetCameraAngles}
          />
          <AngleSlider
            label="Brytning"
            value={breakAngle}
            pinned={breakPinned}
            canReset={(calendar.breakAngleByZoom?.length ?? 0) > 0}
            onChange={setBreakAngle}
            onReset={resetBreakAngles}
          />
          <ColumnUnitPicker
            value={columnUnit}
            pinned={columnPinned}
            canReset={(calendar.columnUnitByZoom?.length ?? 0) > 0}
            onChange={setColumnUnit}
            onReset={resetColumnUnits}
          />
        </div>
      </div>
    </aside>
  );
};

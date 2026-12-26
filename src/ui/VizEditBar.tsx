import React from 'react';
import { Check, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { CalendarSpec } from '../core/schema';
import { keyframeAtZoom, upsertAngleKeyframe } from '../state/angleKeyframes';
import { columnSpanKeyframeAtZoom, upsertColumnSpanKeyframe } from '../state/columnSpanKeyframes';
import { useAppStore } from '../state/store';
import { useExactViewportZoom, viewportStore } from '../state/viewportStore';
import {
  COLUMN_STEPS,
  columnStepIndex,
  dominantColumnStep,
  formatColumnSpan,
  formatColumnSpanValue,
  spanFromColumnUnit,
} from '../viz/columnScale';
import { resolveBreakAngle, resolveCameraAngle } from '../viz/projection';
import { DEFAULT_CULLING } from '../viz/culling';

interface ColumnSpanPickerProps {
  stepIndex: number;
  pinned: boolean;
  canReset: boolean;
  onChange: (stepIndex: number) => void;
  onReset: () => void;
}

/** Kalenderkolumnen som ett reglage genom 10–1 dagar, 24–1 timmar, minuter och sekunder. */
const ColumnSpanPicker: React.FC<ColumnSpanPickerProps> = ({
  stepIndex,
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
            title="Kolumnlängden är sparad vid den här zoomnivån"
          >
            sparad
          </span>
        )}
      </span>
      <div className="flex shrink-0 items-center gap-1.5">
        <span className="tabular-nums text-[11px] font-medium text-zinc-100">
          {formatColumnSpan(COLUMN_STEPS[stepIndex])}
        </span>
        <button
          type="button"
          onClick={onReset}
          disabled={!canReset}
          className="rounded-md p-0.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200 disabled:opacity-30"
          title="Återställ zoomnivåerna för kalenderkolumnen"
        >
          <RotateCcw className="h-3 w-3" />
        </button>
      </div>
    </div>
    <input
      type="range"
      min={0}
      max={COLUMN_STEPS.length - 1}
      step={1}
      value={stepIndex}
      onChange={(e) => onChange(Number(e.target.value))}
      aria-label="Kalenderkolumn"
      className="mt-1 w-full cursor-pointer accent-sky-500"
    />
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

interface BreakAngleSliderProps {
  angle: number;
  gap: number;
  pinned: boolean;
  canReset: boolean;
  onChangeAngle: (angle: number) => void;
  onChangeGap: (gap: number) => void;
  onReset: () => void;
}

/** Brytningens placering och hur stor öppning som klipps bort vid den. */
const BreakAngleSlider: React.FC<BreakAngleSliderProps> = ({
  angle,
  gap,
  pinned,
  canReset,
  onChangeAngle,
  onChangeGap,
  onReset,
}) => (
  <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 px-3 py-2">
    <div className="flex items-center justify-between gap-2">
      <span className="flex min-w-0 items-center gap-1.5 text-[11px] text-zinc-400">
        <span className="truncate">Brytning</span>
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
          {Math.round(angle)}°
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
      value={Math.round(angle)}
      onChange={(e) => onChangeAngle(Number(e.target.value))}
      aria-label="Brytning"
      className="mt-1 w-full cursor-pointer accent-sky-500"
    />

    <div className="mt-1.5 flex items-center justify-between gap-2 border-t border-zinc-800 pt-1.5">
      <span
        className="truncate text-[11px] text-zinc-400"
        title="Hur stor sektor som klipps bort vid brytningen. Gäller hela vyn."
      >
        Brytgap
      </span>
      <div className="flex shrink-0 items-center gap-1.5">
        <span className="tabular-nums text-[11px] font-medium text-zinc-100">
          {Math.round(gap)}°
        </span>
        <button
          type="button"
          onClick={() => onChangeGap(0)}
          disabled={gap === 0}
          className="rounded-md p-0.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200 disabled:opacity-30"
          title="Återställ brytgapet"
        >
          <RotateCcw className="h-3 w-3" />
        </button>
      </div>
    </div>
    <input
      type="range"
      min={0}
      max={180}
      step={1}
      value={Math.round(gap)}
      onChange={(e) => onChangeGap(Number(e.target.value))}
      aria-label="Brytgap"
      className="mt-1 w-full cursor-pointer accent-sky-500"
    />
  </div>
);

/**
 * Reglageläge: reglage längs skärmens nederkant som ställer in kameravinkel,
 * brytning och kalenderkolumn för den aktuella zoomnivån, samt culling för
 * hela appen. Ändringarna sparas som zoomnivåer i vyns kalender, så de följer
 * med vyn.
 */
export const VizEditBar: React.FC = () => {
  const editMode = useAppStore((s) => s.editMode);
  const calendar = useAppStore((s) => s.calendar);
  const zoom = useExactViewportZoom();
  const setCalendar = useAppStore((s) => s.setCalendar);
  const setEditMode = useAppStore((s) => s.setEditMode);
  const culling = useAppStore((s) => s.culling);
  const setCulling = useAppStore((s) => s.setCulling);

  if (!editMode) return null;

  // Läs kalendern vid varje ändring, så att snabba drag inte skriver över
  // varandra med en gammal render.
  const updateCalendar = (patch: Partial<CalendarSpec>) => {
    const current = useAppStore.getState().calendar;
    setCalendar({ ...current, ...patch });
  };

  const cameraAngle = resolveCameraAngle(calendar, zoom);
  const breakAngle = resolveBreakAngle(calendar, zoom);
  const columnStep = dominantColumnStep(calendar, zoom);
  const columnStepValue = columnStepIndex(columnStep);
  const cameraPinned = keyframeAtZoom(calendar.cameraAngleByZoom, zoom) !== undefined;
  const breakPinned = keyframeAtZoom(calendar.breakAngleByZoom, zoom) !== undefined;
  const columnKeyframes =
    calendar.columnSpanByZoom ??
    (calendar.columnUnitByZoom ?? []).map((keyframe) => ({
      zoom: keyframe.zoom,
      span: spanFromColumnUnit(keyframe.unit),
    }));
  const columnPinned = columnSpanKeyframeAtZoom(columnKeyframes, zoom) !== undefined;
  const hasColumnKeyframes = columnKeyframes.length > 0;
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
    const liveZoom = viewportStore.getSnapshot().camera.zoom;
    const keyframes = upsertAngleKeyframe(current[field], liveZoom, angle);
    setCalendar({
      ...current,
      ...(field === 'cameraAngleByZoom'
        ? { cameraAngleByZoom: keyframes }
        : { breakAngleByZoom: keyframes }),
    });
  };

  const setCameraAngle = (angle: number) => updateAngle('cameraAngleByZoom', angle);
  const setBreakAngle = (angle: number) => updateAngle('breakAngleByZoom', angle);

  const setColumnStep = (index: number) => {
    const state = useAppStore.getState();
    const current = state.calendar;
    const liveZoom = viewportStore.getSnapshot().camera.zoom;
    // Äldre nivåer (week/day/hour) migreras till kolumnlängder när de skrivs över.
    const keyframes =
      current.columnSpanByZoom ??
      (current.columnUnitByZoom ?? []).map((keyframe) => ({
        zoom: keyframe.zoom,
        span: spanFromColumnUnit(keyframe.unit),
      }));
    setCalendar({
      ...current,
      columnSpanByZoom: upsertColumnSpanKeyframe(
        keyframes,
        liveZoom,
        formatColumnSpanValue(COLUMN_STEPS[index])
      ),
      columnUnitByZoom: undefined,
    });
  };

  const resetCameraAngles = () => updateCalendar({ cameraAngleByZoom: undefined });
  const resetBreakAngles = () => updateCalendar({ breakAngleByZoom: undefined });
  const resetColumnSpans = () =>
    updateCalendar({ columnSpanByZoom: undefined, columnUnitByZoom: undefined });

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
              Vinkel och kolumn sparas vid den här zoomnivån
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
          <BreakAngleSlider
            angle={breakAngle}
            gap={calendar.breakGap ?? 0}
            pinned={breakPinned}
            canReset={(calendar.breakAngleByZoom?.length ?? 0) > 0}
            onChangeAngle={setBreakAngle}
            onChangeGap={(gap) => updateCalendar({ breakGap: gap })}
            onReset={resetBreakAngles}
          />
          <ColumnSpanPicker
            stepIndex={columnStepValue}
            pinned={columnPinned}
            canReset={hasColumnKeyframes}
            onChange={setColumnStep}
            onReset={resetColumnSpans}
          />
        </div>

        <div className="mt-2 rounded-xl border border-zinc-800 bg-zinc-900/70 px-3 py-2">
          <div className="flex items-center justify-between gap-2">
            <span
              className="flex min-w-0 items-center gap-1.5 text-[11px] text-zinc-400"
              title="Hur mycket renderaren får klippa bort utanför vyn och förenkla täta layouter. Gäller alla vyer."
            >
              <span className="truncate">Culling</span>
              <span className="hidden shrink-0 text-[10px] text-zinc-500 sm:inline">
                gäller alla vyer
              </span>
            </span>
            <div className="flex shrink-0 items-center gap-1.5">
              <span className="tabular-nums text-[11px] font-medium text-zinc-100">
                {Math.round(culling * 100)} %
              </span>
              <button
                type="button"
                onClick={() => setCulling(DEFAULT_CULLING)}
                disabled={Math.abs(culling - DEFAULT_CULLING) < 0.001}
                className="rounded-md p-0.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200 disabled:opacity-30"
                title="Återställ culling"
              >
                <RotateCcw className="h-3 w-3" />
              </button>
            </div>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={Math.round(culling * 100)}
            onChange={(e) => setCulling(Number(e.target.value) / 100)}
            aria-label="Culling"
            className="mt-1 w-full cursor-pointer accent-sky-500"
          />
          <p className="mt-0.5 text-[10px] text-zinc-500">
            Låg = ritar mer utanför vyn. Hög = klipper bort mer och går snabbare.
          </p>
        </div>
      </div>
    </aside>
  );
};

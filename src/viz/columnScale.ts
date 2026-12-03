import { MS_PER_DAY, MS_PER_HOUR } from '../core/datetime';
import type { CalendarSpec, ColumnSpanUnit } from '../core/schema';

export type { ColumnSpanUnit } from '../core/schema';

/** En kolumnlängd i stegen 10–1 dagar, 24–1 timmar, 60–1 minuter, 60–1 sekunder. */
export interface ColumnStep {
  unit: ColumnSpanUnit;
  count: number;
  /** Tid per kolumn. */
  columnMs: number;
  /** Tid per ruta/ring. */
  cellMs: number;
  /** Antal rutor/ringar per kolumn. */
  rings: number;
}

const UNIT_MS: Record<ColumnSpanUnit, number> = {
  day: MS_PER_DAY,
  hour: MS_PER_HOUR,
  minute: 60_000,
  second: 1_000,
};

const UNIT_MAX: Record<ColumnSpanUnit, number> = {
  day: 10,
  hour: 24,
  minute: 60,
  second: 60,
};

/** Stegens ordning, från grövst till finast. */
export const COLUMN_UNITS: ColumnSpanUnit[] = ['day', 'hour', 'minute', 'second'];

function makeStep(unit: ColumnSpanUnit, count: number): ColumnStep {
  const cellMs = UNIT_MS[unit];
  return {
    unit,
    count,
    columnMs: count * cellMs,
    cellMs,
    rings: count,
  };
}

/** Alla kolumnlängder i den ordning zoomen går igenom dem. */
export const COLUMN_STEPS: ColumnStep[] = COLUMN_UNITS.flatMap((unit) => {
  const max = UNIT_MAX[unit];
  return Array.from({ length: max }, (_, index) => makeStep(unit, max - index));
});

export const DEFAULT_COLUMN_STEP = COLUMN_STEPS.find(
  (step) => step.unit === 'day' && step.count === 7
)!;

const STEP_OFFSETS: Record<ColumnSpanUnit, number> = COLUMN_UNITS.reduce(
  (offsets, unit, index, units) => {
    offsets[unit] = units.slice(0, index).reduce((sum, previous) => sum + UNIT_MAX[previous], 0);
    return offsets;
  },
  {} as Record<ColumnSpanUnit, number>
);

/** Fler rutor än så ritas som en sammanhängande ring i stället för cell för cell. */
export const MAX_RENDERED_CELLS = 12_000;

/** Stegens position i COLUMN_STEPS (0 = 10 dagar, sista = 1 sekund). */
export function columnStepIndex(step: Pick<ColumnStep, 'unit' | 'count'>): number {
  const max = UNIT_MAX[step.unit];
  return STEP_OFFSETS[step.unit] + (max - Math.min(max, Math.max(1, step.count)));
}

/** Stegen vid ett kontinuerligt nivåvärde, med övergång till nästa steg. */
export function columnStepsAtLevel(level: number): {
  from: ColumnStep;
  to: ColumnStep;
  t: number;
} {
  const maxIndex = COLUMN_STEPS.length - 1;
  const clamped = Math.min(maxIndex, Math.max(0, level));
  const fromIndex = Math.floor(clamped);
  const toIndex = Math.min(maxIndex, fromIndex + 1);
  return {
    from: COLUMN_STEPS[fromIndex],
    to: COLUMN_STEPS[toIndex],
    t: clamped - fromIndex,
  };
}

const SPAN_PATTERN = /^(\d+(?:\.\d+)?)\s*(min|m|h|d|w|s)$/i;

/**
 * Tolkar en kolumnlängd som t.ex. '10d', '7d', '24h', '45m' eller '30s'.
 * Veckor ('1w') motsvarar 7 dygn. Antalet avrundas till stegets heltal.
 */
export function parseColumnSpan(span: string | undefined): ColumnStep | undefined {
  if (!span) return undefined;
  const match = span.trim().match(SPAN_PATTERN);
  if (!match) return undefined;

  const amount = Number(match[1]);
  if (!Number.isFinite(amount) || amount <= 0) return undefined;

  const rawUnit = match[2].toLowerCase();
  if (rawUnit === 'w') {
    const count = Math.min(UNIT_MAX.day, Math.max(1, Math.round(amount * 7)));
    return makeStep('day', count);
  }

  const unit: ColumnSpanUnit =
    rawUnit === 'd'
      ? 'day'
      : rawUnit === 'h'
        ? 'hour'
        : rawUnit === 'm' || rawUnit === 'min'
          ? 'minute'
          : 'second';
  const count = Math.min(UNIT_MAX[unit], Math.max(1, Math.round(amount)));
  return makeStep(unit, count);
}

/** Läsvärd längd, t.ex. "7 dagar" eller "45 minuter". */
export function formatColumnSpan(step: Pick<ColumnStep, 'unit' | 'count'>): string {
  const names: Record<ColumnSpanUnit, [string, string]> = {
    day: ['dag', 'dagar'],
    hour: ['timme', 'timmar'],
    minute: ['minut', 'minuter'],
    second: ['sekund', 'sekunder'],
  };
  const [singular, plural] = names[step.unit];
  return `${step.count} ${step.count === 1 ? singular : plural}`;
}

/** Kort form som schema och agenten använder, t.ex. "7d" eller "45m". */
export function formatColumnSpanValue(step: Pick<ColumnStep, 'unit' | 'count'>): string {
  const suffix: Record<ColumnSpanUnit, string> = {
    day: 'd',
    hour: 'h',
    minute: 'm',
    second: 's',
  };
  return `${step.count}${suffix[step.unit]}`;
}

/** Äldre columnUnit → kolumnlängd. */
export function spanFromColumnUnit(unit: 'week' | 'day' | 'hour'): string {
  return unit === 'week' ? '7d' : unit === 'day' ? '1d' : '1h';
}

/** Måndag 1970-01-05; dygnskolumner ligger på samma veckogrid som veckan. */
const DAY_ALIGN_ANCHOR = Date.UTC(1970, 0, 5);

/** Starten av den kolumn som tiden tillhör. */
export function startOfColumn(ms: number, step: Pick<ColumnStep, 'unit' | 'columnMs'>): number {
  const anchor = step.unit === 'day' ? DAY_ALIGN_ANCHOR : 0;
  return anchor + Math.floor((ms - anchor) / step.columnMs) * step.columnMs;
}

/** Startkolumnen innanför den valda kolumnlängden. */
export function baseColumnStep(calendar: CalendarSpec): ColumnStep {
  return (
    parseColumnSpan(calendar.columnSpan) ??
    parseColumnSpan(spanFromColumnUnit(calendar.columnUnit)) ??
    DEFAULT_COLUMN_STEP
  );
}

/** Nyckelpositionerna (zoom → nivå) som övergången interpolerar mellan. */
function columnLevelKeyframes(calendar: CalendarSpec): { zoom: number; level: number }[] {
  if (calendar.columnSpanByZoom) {
    return calendar.columnSpanByZoom
      .map((keyframe) => ({
        zoom: keyframe.zoom,
        level: columnStepIndex(parseColumnSpan(keyframe.span) ?? DEFAULT_COLUMN_STEP),
      }))
      .filter((keyframe) => Number.isFinite(keyframe.zoom))
      .sort((a, b) => a.zoom - b.zoom);
  }

  // Äldre vyer med columnUnitByZoom läses som motsvarande kolumnlängder.
  return (calendar.columnUnitByZoom ?? [])
    .map((keyframe) => ({
      zoom: keyframe.zoom,
      level: columnStepIndex(parseColumnSpan(spanFromColumnUnit(keyframe.unit))!),
    }))
    .filter((keyframe) => Number.isFinite(keyframe.zoom))
    .sort((a, b) => a.zoom - b.zoom);
}

export interface ColumnScaleTransition {
  from: ColumnStep;
  to: ColumnStep;
  /** 0 = helt `from`, 1 = helt `to`. */
  t: number;
}

/**
 * Kalenderkolumnen vid en zoomnivå. Basen är startkolumnen vid zoom 1; sedan
 * interpoleras nivån genom stegen 10–1 dagar, 24–1 timmar, 60–1 minuter och
 * 60–1 sekunder, så att bytet sker gradvis utan trappsteg.
 */
export function resolveColumnScale(calendar: CalendarSpec, zoom: number): ColumnScaleTransition {
  const baseLevel = columnStepIndex(baseColumnStep(calendar));
  const keyframes = columnLevelKeyframes(calendar);

  let fromLevel = baseLevel;
  let fromZoom = 1;
  for (const keyframe of keyframes) {
    if (zoom <= keyframe.zoom + 1e-9) {
      const span = keyframe.zoom - fromZoom;
      const t = span <= 1e-9 ? 1 : Math.min(1, Math.max(0, (zoom - fromZoom) / span));
      return columnStepsAtLevel(fromLevel + (keyframe.level - fromLevel) * t);
    }
    fromLevel = keyframe.level;
    fromZoom = keyframe.zoom;
  }

  return columnStepsAtLevel(fromLevel);
}

/** Den kolumn som väger tyngst just nu (används för träffytor och standardtider). */
export function dominantColumnStep(calendar: CalendarSpec, zoom: number): ColumnStep {
  const { from, to, t } = resolveColumnScale(calendar, zoom);
  return t >= 0.5 ? to : from;
}

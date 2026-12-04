import { clamp } from '../core/math';
import { MS_PER_DAY, MS_PER_HOUR } from '../core/datetime';
import type { ColumnStep } from './columnScale';

/** Tidsenheten som etikettraden närmast kalenderbandet visar. */
export type WheelLabelUnit = 'week' | 'weekday' | 'hour' | 'minute' | 'second';

/** Var primärraden hör hemma: varje kolumn eller vid en grövre tidsgräns. */
export type WheelLabelBoundary = 'column' | 'week' | 'day' | 'hour' | 'minute';

export interface WheelLabelPlan {
  primaryUnit: WheelLabelUnit;
  primaryBoundary: WheelLabelBoundary;
  primaryFont: number;
  monthFont: number;
  yearFont: number;
  /** Veckodagsrad innanför primärraden, när rutorna är minuter. */
  showDay: boolean;
  /** Veckonummerrad innanför primärraden, när primären är veckodag. */
  showWeek: boolean;
  /** Månadsnamn behövs bara när perioden kan innehålla en månadsgräns. */
  showMonth: boolean;
  /** Årtalet behövs bara när perioden kan nå över ett årsskifte. */
  showYear: boolean;
  /** Vertikalt utrymme innanför/under bandet som etiketterna behöver, i px. */
  reserve: number;
}

export interface WheelLabelPlanOptions {
  zoom: number;
  step: ColumnStep;
  /** Hjulets period i dygn. */
  spanDays: number;
}

/** Etiketternas storlek vid den zoom som det reserverade utrymmet räknas på. */
const RESERVE_REFERENCE_ZOOM = 3.2;

/**
 * Nästa grövre enhet än cellerna. Etikettraden får aldrig visa samma enhet som
 * rutorna: dagrutor visar vecka, timrutor visar dygn, minutrutor visar timme
 * och sekundrutor visar minut.
 */
export function labelUnitForStep(step: ColumnStep): WheelLabelUnit {
  if (step.cellMs >= MS_PER_DAY) return 'week';
  if (step.cellMs >= MS_PER_HOUR) return 'weekday';
  if (step.cellMs >= 60_000) return 'hour';
  return 'minute';
}

/** Hur ofta primärraden ritas: varje kolumn eller vid en grövre gräns. */
export function labelBoundaryForStep(step: ColumnStep): WheelLabelBoundary {
  const unit = labelUnitForStep(step);
  if (unit === 'week') return 'week';
  if (unit === 'weekday') return step.columnMs >= MS_PER_DAY ? 'column' : 'day';
  if (unit === 'hour') return step.columnMs >= MS_PER_HOUR ? 'column' : 'hour';
  return step.columnMs >= 60_000 ? 'column' : 'minute';
}

export function labelZoomScale(zoom: number): number {
  return Math.sqrt(Math.max(1, zoom));
}

export function wheelLabelFonts(zoom: number): {
  primaryFont: number;
  monthFont: number;
  yearFont: number;
} {
  const scale = labelZoomScale(zoom);
  return {
    primaryFont: clamp(7.5 * scale, 6, 10),
    monthFont: clamp(9 * scale, 8, 13),
    yearFont: clamp(10 * scale, 9, 14),
  };
}

/** Utgångslägen innan trängseln flyttar månad och år mot bandet. */
export function labelRowY(
  zoom: number,
  showDay: boolean,
  showWeek: boolean
): { primaryY: number; dayY: number; weekY: number; monthY: number; yearY: number } {
  const scale = labelZoomScale(zoom);
  const hasInnerRow = showDay || showWeek;
  return {
    primaryY: -9 * scale,
    dayY: -24 * scale,
    weekY: -24 * scale,
    monthY: hasInnerRow ? -40 * scale : -24 * scale,
    yearY: hasInnerRow ? -56 * scale : -40 * scale,
  };
}

/**
 * Plan för etiketterna innanför kalenderbandet. Bara de rader som kan bli
 * synliga i den valda perioden räknas in i det reserverade utrymmet: korta
 * perioder slipper reservera för dag, vecka, månad och år och hjulet får mer
 * plats.
 *
 * Utrymmet dimensioneras efter en referenszoom i stället för den aktuella, så
 * att hjulet inte krymper när etiketterna växer vid zoomning.
 */
export function wheelLabelPlan({ zoom, step, spanDays }: WheelLabelPlanOptions): WheelLabelPlan {
  const primaryUnit = labelUnitForStep(step);
  const primaryBoundary = labelBoundaryForStep(step);
  const fonts = wheelLabelFonts(zoom);
  // En veckodag står i varje dygnskolumn; då måste texten vara lite mindre för
  // att rymmas även när kolumnerna är smala. Vid dygnsgränsen är det gott om plats.
  if (primaryUnit === 'weekday' && primaryBoundary === 'column') {
    fonts.primaryFont = Math.min(fonts.primaryFont, 7);
  }
  const showDay = step.unit === 'minute' && spanDays >= 1;
  const showWeek = primaryUnit === 'weekday' && spanDays >= 2;
  const showMonth = spanDays >= 2;
  const showYear = spanDays >= 60;
  const reserveFonts = wheelLabelFonts(RESERVE_REFERENCE_ZOOM);
  const reserveRows = labelRowY(RESERVE_REFERENCE_ZOOM, showDay, showWeek);
  const innerY = showYear
    ? reserveRows.yearY - reserveFonts.yearFont / 2
    : showMonth
      ? reserveRows.monthY - reserveFonts.monthFont / 2
      : showDay
        ? reserveRows.dayY - reserveFonts.primaryFont / 2
        : showWeek
          ? reserveRows.weekY - reserveFonts.primaryFont / 2
          : reserveRows.primaryY - reserveFonts.primaryFont / 2;

  return {
    primaryUnit,
    primaryBoundary,
    ...fonts,
    showDay,
    showWeek,
    showMonth,
    showYear,
    reserve: Math.max(18, -innerY + 10),
  };
}

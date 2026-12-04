import { clamp01 } from '../../core/math';
import { MS_PER_DAY } from '../../core/datetime';
import { WheelLabelPlan, WheelLabelUnit, labelRowY } from '../labelPlan';

export const MONTHS_SV = [
  'JAN',
  'FEB',
  'MARS',
  'APR',
  'MAJ',
  'JUNI',
  'JULI',
  'AUG',
  'SEP',
  'OKT',
  'NOV',
  'DEC',
];

/** Veckodagar med måndag först, samma ordning som ringarna i en veckokolumn. */
export const WEEKDAYS_SV = ['MÅ', 'TI', 'ON', 'TO', 'FR', 'LÖ', 'SÖ'];

/** ISO 8601-veckonummer (1–53) för en tidpunkt, UTC-baserat. */
export function isoWeekNumber(ms: number): number {
  const date = new Date(ms);
  const target = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const weekday = (target.getUTCDay() + 6) % 7;
  target.setUTCDate(target.getUTCDate() - weekday + 3);

  const firstThursday = new Date(Date.UTC(target.getUTCFullYear(), 0, 4));
  const firstWeekday = (firstThursday.getUTCDay() + 6) % 7;
  firstThursday.setUTCDate(firstThursday.getUTCDate() - firstWeekday + 3);

  return 1 + Math.round((target.getTime() - firstThursday.getTime()) / (7 * MS_PER_DAY));
}

export interface WheelLabelLayout {
  plan: WheelLabelPlan;
  primaryFont: number;
  /** 1 = primäretiketterna syns fullt, 0 = de har tonat bort. */
  primaryAlpha: number;
  primaryY: number;
  /** Steg mellan primäretiketter; 0 = de ryms inte alls. */
  primaryStride: number;
  /** Veckodagsraden innanför primärraden, när rutorna är minuter. */
  showDay: boolean;
  dayAlpha: number;
  dayY: number;
  /** Veckonummerraden innanför primärraden, när primären är veckodag. */
  showWeek: boolean;
  weekAlpha: number;
  weekY: number;
  monthFont: number;
  monthY: number;
  yearFont: number;
  yearY: number;
  showMonth: boolean;
  showYear: boolean;
  /** Innersta etikettkanten (negativt y), för nu-markören. */
  innerY: number;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/** Jämna steg som etiketterna kan visas med när varje kolumn är för smal. */
const PRIMARY_STRIDES: Record<WheelLabelUnit, number[]> = {
  week: [1],
  weekday: [1, 2, 3, 4, 7],
  hour: [1, 2, 3, 4, 6, 8, 12, 24],
  minute: [1, 2, 3, 4, 5, 6, 10, 12, 15, 20, 30, 60],
  second: [1, 2, 3, 4, 5, 6, 10, 12, 15, 20, 30, 60],
};

function strideFor(unit: WheelLabelUnit, minimum: number): number {
  return PRIMARY_STRIDES[unit].find((stride) => stride >= minimum) ?? 0;
}

/**
 * Text för den primära etikettraden vid en kolumnstart. Veckosiffran visas
 * bara när kolumnen börjar en vecka; övriga enheter visas vid varje kolumn.
 */
export function primaryLabelText(
  unit: WheelLabelUnit,
  ms: number,
  startsWeek: boolean
): string | null {
  if (unit === 'week') return startsWeek ? String(isoWeekNumber(ms)) : null;
  const date = new Date(ms);
  switch (unit) {
    case 'weekday':
      return WEEKDAYS_SV[(date.getUTCDay() + 6) % 7];
    case 'hour':
      return pad2(date.getUTCHours());
    case 'minute':
      return pad2(date.getUTCMinutes());
    case 'second':
      return pad2(date.getUTCSeconds());
    default:
      return null;
  }
}

/** Veckodagsradens text, med veckonumret bredvid sig på måndagar. */
export function dayLabelText(ms: number, startsWeek: boolean): string {
  const day = WEEKDAYS_SV[(new Date(ms).getUTCDay() + 6) % 7];
  return startsWeek ? `${day} ${isoWeekNumber(ms)}` : day;
}

/**
 * Placering av primäretiketterna (vecka, veckodag, timme, minut eller sekund),
 * veckodagsraden, månadsnamn och årtal innanför kalenderbandet.
 *
 * Etiketterna sitter på mindre radie än bandet, så ju längre in de ligger
 * desto kortare båge har de till grannarna. Utrymmet mäts som ett mjukt
 * `tightness` i [0, 1]: 0 när etiketterna har god marginal, 1 när den trängsta
 * av dem precis ryms. Därpå glider månadsnamnen (och årtalet med dem) ut mot
 * bandet medan de yttre raderna tonar bort — ingen tröskel att hoppa över.
 */
export function computeWheelLabelLayout(opts: {
  plan: WheelLabelPlan;
  columnWidth: number;
  /** Hjulets innerradie (geom.R); Infinity när hjulet är uträtat. */
  radius: number;
  zoom: number;
  /** Antal kolumner mellan två primäretiketter. */
  primaryGapColumns: number;
  /** Antal kolumner mellan två veckodagsrader (dygnets längd i kolumner). */
  dayGapColumns: number;
  /** Antal kolumner mellan två veckonummer. */
  weekGapColumns: number;
  /** Antal kolumner mellan två månadsnamn (minst en). */
  monthGapColumns: number;
  /** Uppmätt textbredd i pixlar för en given text och teckenstorlek. */
  measure: (text: string, fontPx: number) => number;
}): WheelLabelLayout {
  const {
    plan,
    columnWidth,
    radius,
    zoom,
    primaryGapColumns,
    dayGapColumns,
    weekGapColumns,
    monthGapColumns,
    measure,
  } = opts;
  const { primaryFont, monthFont, yearFont } = plan;
  const rows = labelRowY(zoom, plan.showDay, plan.showWeek);
  const primaryY = rows.primaryY;
  const dayY = rows.dayY;
  const weekY = rows.weekY;

  // Båglängden per kolumn på radiellt avstånd y: etiketten ligger på radien R + y.
  const arcPerColumn = (y: number) =>
    Number.isFinite(radius) ? (columnWidth * Math.max(1, radius + y)) / radius : columnWidth;

  // Bredaste tänkbara text i primärraden: vecka 53, veckodag MÅ, timme 00.
  const primarySample =
    plan.primaryUnit === 'week' ? '53' : plan.primaryUnit === 'weekday' ? 'MÅ' : '00';
  const primaryWidth = measure(primarySample, primaryFont);
  const widestMonth = Math.max(...MONTHS_SV.map((name) => measure(name, monthFont)));
  // Marginal som texten behöver utöver sin egen bredd.
  const primaryPadding = 3;
  const monthPadding = 4;

  // 1 = etiketten ryms precis, över 1 = den har marginal kvar.
  const primaryFit = (arcPerColumn(primaryY) * primaryGapColumns) / (primaryWidth + primaryPadding);
  const dayFit = plan.showDay
    ? (dayGapColumns * arcPerColumn(dayY)) / (measure('MÅ 49', primaryFont) + primaryPadding)
    : Infinity;
  const weekFit = plan.showWeek
    ? (weekGapColumns * arcPerColumn(weekY)) / (measure('53', primaryFont) + primaryPadding)
    : Infinity;
  const monthFit = plan.showMonth
    ? (monthGapColumns * arcPerColumn(rows.monthY)) / (widestMonth + monthPadding)
    : Infinity;

  // Omläggningen tar slut när den trängsta etiketten precis ryms och börjar
  // först när alla har rejält med luft, så att den aldrig sker i ett hopp.
  // Veckodagsraden får nöja sig med mindre marginal – den ska synas även när
  // varje dygn är en smal kolumn.
  const comfort = plan.showWeek ? 1.2 : 1.35;

  // När primärraden inte får plats i varje kolumn visas den med jämna steg
  // (t.ex. varannan veckodag eller var sjätte timme) i stället för att tonas bort.
  const requiredStride = Math.ceil(comfort / Math.max(primaryFit, 1e-9));
  const primaryStride =
    plan.primaryUnit === 'week' || primaryFit >= comfort
      ? 1
      : strideFor(plan.primaryUnit, requiredStride);
  const effectivePrimaryFit = primaryFit * Math.max(1, primaryStride);

  const tightness = clamp01(
    (comfort - Math.min(effectivePrimaryFit, dayFit, weekFit, monthFit)) / (comfort - 1)
  );

  // Närmast bandet som månadstexten kan sitta utan att gå in i bandet.
  const monthYLimit = -(monthFont * 0.5 + 4);
  const monthY = plan.showMonth
    ? rows.monthY + (monthYLimit - rows.monthY) * tightness
    : rows.monthY;
  // Årtalet följer med månaderna med samma inbördes avstånd som förut.
  const yearY = plan.showYear ? monthY + (rows.yearY - rows.monthY) : rows.yearY;

  // Primärraden tonar bort först när det blir riktigt trångt; veckodags- och
  // veckorader hålls kvar längre eftersom de ger dygnskontext.
  const primaryAlpha =
    primaryStride === 0
      ? 0
      : plan.showDay || plan.showWeek || plan.showMonth
        ? clamp01((0.35 - tightness) / 0.2)
        : clamp01((primaryFit - 0.5) / 0.5);
  const dayAlpha = plan.showDay ? clamp01((0.45 - tightness) / 0.15) : 0;
  const weekAlpha = plan.showWeek ? clamp01((0.4 - tightness) / 0.15) : 0;

  const innerY = plan.showYear
    ? yearY - yearFont / 2
    : plan.showMonth
      ? monthY - monthFont / 2
      : plan.showDay
        ? dayY - primaryFont / 2
        : plan.showWeek
          ? weekY - primaryFont / 2
          : primaryY - primaryFont / 2;

  return {
    plan,
    primaryFont,
    primaryAlpha,
    primaryY,
    primaryStride,
    showDay: plan.showDay,
    dayAlpha,
    dayY,
    showWeek: plan.showWeek,
    weekAlpha,
    weekY,
    monthFont,
    monthY,
    yearFont,
    yearY,
    showMonth: plan.showMonth,
    showYear: plan.showYear,
    innerY,
  };
}

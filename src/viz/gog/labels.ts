import { MS_PER_DAY } from '../projection';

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

/** ISO 8601-veckonummer (1–53) för en tidpunkt, UTC-baserat. */
export function isoWeekNumber(ms: number): number {
  const date = new Date(ms);
  const target = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
  );
  const weekday = (target.getUTCDay() + 6) % 7;
  target.setUTCDate(target.getUTCDate() - weekday + 3);

  const firstThursday = new Date(Date.UTC(target.getUTCFullYear(), 0, 4));
  const firstWeekday = (firstThursday.getUTCDay() + 6) % 7;
  firstThursday.setUTCDate(firstThursday.getUTCDate() - firstWeekday + 3);

  return 1 + Math.round((target.getTime() - firstThursday.getTime()) / (7 * MS_PER_DAY));
}

export interface WheelLabelLayout {
  weekFont: number;
  monthFont: number;
  /** 1 = veckosiffrorna syns fullt, 0 = de har tonat bort. */
  weekAlpha: number;
  weekY: number;
  monthY: number;
  yearY: number;
}

/**
 * Placering av veckosiffror, månadsnamn och årtal innanför kalenderbandet.
 *
 * Etiketterna sitter på mindre radie än bandet, så ju längre in de ligger
 * desto kortare båge har de till grannarna. Utrymmet mäts som ett mjukt
 * `tightness` i [0, 1]: 0 när etiketterna har god marginal, 1 när den trängsta
 * av dem precis ryms. Därpå glider månadsnamnen (och årtalet med dem) ut mot
 * bandet medan veckosiffrorna tonar bort — ingen tröskel att hoppa över och
 * ingen fördröjning mellan de två.
 */
export function computeWheelLabelLayout(opts: {
  columnWidth: number;
  /** Hjulets innerradie (geom.R); Infinity när hjulet är uträtat. */
  radius: number;
  zoom: number;
  /** Antal kolumner mellan två veckosiffror (1 för veckoläge, 7 för dygn, 168 för timmar). */
  weekNumberSpanColumns: number;
  /** Uppmätt textbredd i pixlar för en given text och teckenstorlek. */
  measure: (text: string, fontPx: number) => number;
}): WheelLabelLayout {
  const { columnWidth, radius, zoom, weekNumberSpanColumns, measure } = opts;
  const zoomScale = Math.sqrt(zoom);
  const weekFont = Math.max(6, Math.min(10, 7.5 * zoomScale));
  const monthFont = Math.max(8, Math.min(13, 9 * zoomScale));

  // Båglängden per kolumn på radiellt avstånd y: etiketten ligger på radien R + y.
  const arcPerColumn = (y: number) =>
    Number.isFinite(radius)
      ? (columnWidth * Math.max(1, radius + y)) / radius
      : columnWidth;

  const weekY = -9 * zoomScale;
  const defaultMonthY = -24 * zoomScale;
  const defaultYearY = -40 * zoomScale;

  const widestMonth = Math.max(...MONTHS_SV.map((name) => measure(name, monthFont)));
  // Kortaste månaden är fyra veckokolumner (28 dygn), så det är den trängsta luckan.
  const monthGapColumns = 4;
  // Marginal som texten behöver utöver sin egen bredd.
  const weekPadding = 3;
  const monthPadding = 4;

  // 1 = etiketten ryms precis, över 1 = den har marginal kvar.
  const weekFit =
    (arcPerColumn(weekY) * weekNumberSpanColumns) /
    (measure('53', weekFont) + weekPadding);
  const monthFit =
    (monthGapColumns * arcPerColumn(defaultMonthY)) / (widestMonth + monthPadding);

  // Omläggningen tar slut när den trängsta etiketten precis ryms och börjar
  // först när båda har rejält med luft, så att den aldrig sker i ett hopp.
  const comfort = 1.35;
  const tightness = clamp01((comfort - Math.min(weekFit, monthFit)) / (comfort - 1));

  // Närmast bandet som månadstexten kan sitta utan att gå in i bandet.
  const monthYLimit = -(monthFont * 0.5 + 4);
  const monthY = defaultMonthY + (monthYLimit - defaultMonthY) * tightness;
  // Årtalet följer med månaderna med samma inbördes avstånd som förut.
  const yearY = monthY + (defaultYearY - defaultMonthY);
  // Veckosiffrorna hålls kvar medan månadsnamnen börjar glida ut och tonar
  // bort innan de hinner fram till siffrornas gamla plats (~40 % av vägen).
  const weekAlpha = clamp01((0.4 - tightness) / 0.2);

  return {
    weekFont,
    monthFont,
    weekAlpha,
    weekY,
    monthY,
    yearY,
  };
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

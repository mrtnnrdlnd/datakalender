import { scaleLinear } from 'd3-scale';
import { Atom, CalendarSpec, GogLayer } from '../../core/schema';
import {
  BendingGeometry,
  getBendingGeometry,
  MS_PER_DAY,
  projectPoint,
  toCanvasAngle,
  WheelCamera,
} from '../projection';
import type { WheelData } from './wheelData';

const MONTHS_SV = ['JAN', 'FEB', 'MARS', 'APR', 'MAJ', 'JUNI', 'JULI', 'AUG', 'SEP', 'OKT', 'NOV', 'DEC'];

export interface RenderedHitBox {
  atom: Atom;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

export interface RenderWheelOptions {
  ctx: CanvasRenderingContext2D;
  data: WheelData;
  layers: GogLayer[];
  calendar: CalendarSpec;
  centerTime: number;
  width: number;
  height: number;
  camera: WheelCamera;
  selectedAtomId: string | null;
}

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

/** Starten av den kolumn (vecka, dygn eller timme) som tiden tillhör. */
function startOfColumnUtc(ms: number, columnUnit: CalendarSpec['columnUnit']): number {
  const d = new Date(ms);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth();
  const date = d.getUTCDate();

  switch (columnUnit) {
    case 'hour':
      return Date.UTC(year, month, date, d.getUTCHours());
    case 'day':
      return Date.UTC(year, month, date);
    case 'week':
    default: {
      const weekday = (d.getUTCDay() + 6) % 7;
      return Date.UTC(year, month, date - weekday);
    }
  }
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
  const tightness = clamp01(
    (comfort - Math.min(weekFit, monthFit)) / (comfort - 1)
  );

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
    yearY
  };
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/** Datavärde som kort text: 4.2, 12, 0.35 … */
function formatValue(value: number, decimals: number): string {
  return String(Number(value.toFixed(decimals)));
}

function drawCurvedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  geom: BendingGeometry
) {
  const pos = projectPoint(x, y, geom);
  if (
    pos.sx < -60 ||
    pos.sx > geom.width + 60 ||
    pos.sy < -60 ||
    pos.sy > geom.height + 60
  ) {
    return;
  }

  if (!geom.isPolar) {
    ctx.fillText(text, pos.sx, pos.sy);
    return;
  }

  ctx.save();
  ctx.translate(pos.sx, pos.sy);
  ctx.rotate(geom.kappa * x);
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

interface CellLabel {
  text: string;
  y: number;
  color: string;
  bold: boolean;
}

/**
 * Ritar alla sifferetiketter i en kolumn med en enda transformering.
 * I polärt läge motsvarar det en translation+rotation per kolumn istället för
 * en per ruta, vilket är betydligt billigare vid panering.
 */
function drawCellLabels(
  ctx: CanvasRenderingContext2D,
  labels: CellLabel[],
  x: number,
  geom: BendingGeometry,
  fontSize: number
) {
  if (labels.length === 0) return;

  const inner = projectPoint(x, 0, geom);
  const outer = projectPoint(x, geom.calThickness, geom);
  const margin = 60;
  if (
    Math.max(inner.sx, outer.sx) < -margin ||
    Math.min(inner.sx, outer.sx) > geom.width + margin ||
    Math.max(inner.sy, outer.sy) < -margin ||
    Math.min(inner.sy, outer.sy) > geom.height + margin
  ) {
    return;
  }

  let lastFont = '';
  let lastColor = '';

  if (!geom.isPolar) {
    for (const label of labels) {
      const font = `${label.bold ? '700' : '500'} ${fontSize}px ui-sans-serif, system-ui, sans-serif`;
      if (font !== lastFont) {
        ctx.font = font;
        lastFont = font;
      }
      if (label.color !== lastColor) {
        ctx.fillStyle = label.color;
        lastColor = label.color;
      }
      ctx.fillText(label.text, inner.sx, inner.sy - label.y);
    }
    return;
  }

  ctx.save();
  ctx.translate(inner.sx, inner.sy);
  ctx.rotate(geom.kappa * x);

  for (const label of labels) {
    const font = `${label.bold ? '700' : '500'} ${fontSize}px ui-sans-serif, system-ui, sans-serif`;
    if (font !== lastFont) {
      ctx.font = font;
      lastFont = font;
    }
    if (label.color !== lastColor) {
      ctx.fillStyle = label.color;
      lastColor = label.color;
    }
    ctx.fillText(label.text, 0, -label.y);
  }

  ctx.restore();
}

/**
 * Ritar en rundad cell längs antingen rektangulärt rutnät (k=0) eller polär cirkelsektor (k>0).
 */
function traceRoundedCell(
  ctx: CanvasRenderingContext2D,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  cornerRadius: number,
  geom: BendingGeometry
) {
  const w = Math.max(0.5, x1 - x0);
  const h = Math.max(0.5, y1 - y0);
  const r = Math.max(0, Math.min(cornerRadius, w * 0.42, h * 0.42));

  if (!geom.isPolar) {
    const tl = projectPoint(x0, y1, geom);
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(tl.sx, tl.sy, w, h, r);
    } else {
      ctx.rect(tl.sx, tl.sy, w, h);
    }
    return;
  }

  const rIn = Math.max(1, geom.R + y0);
  const rOut = Math.max(rIn + 0.5, geom.R + y1);
  const a0 = toCanvasAngle(x0, geom);
  const a1 = toCanvasAngle(x1, geom);
  const dA = Math.max(1e-5, a1 - a0);

  // Vinkelradie för de rundade hörnen anpassad efter cellens båglängd
  const daIn = Math.min(dA * 0.42, r / rIn);
  const daOut = Math.min(dA * 0.42, r / rOut);

  const p0 = { x: geom.cx + (rIn + r) * Math.cos(a0), y: geom.cy + (rIn + r) * Math.sin(a0) };
  const p1 = { x: geom.cx + (rOut - r) * Math.cos(a0), y: geom.cy + (rOut - r) * Math.sin(a0) };
  const p2 = { x: geom.cx + rOut * Math.cos(a0 + daOut), y: geom.cy + rOut * Math.sin(a0 + daOut) };
  const p4 = { x: geom.cx + (rOut - r) * Math.cos(a1), y: geom.cy + (rOut - r) * Math.sin(a1) };
  const p5 = { x: geom.cx + (rIn + r) * Math.cos(a1), y: geom.cy + (rIn + r) * Math.sin(a1) };
  const p6 = { x: geom.cx + rIn * Math.cos(a1 - daIn), y: geom.cy + rIn * Math.sin(a1 - daIn) };

  const cTL = { x: geom.cx + rOut * Math.cos(a0), y: geom.cy + rOut * Math.sin(a0) };
  const cTR = { x: geom.cx + rOut * Math.cos(a1), y: geom.cy + rOut * Math.sin(a1) };
  const cBR = { x: geom.cx + rIn * Math.cos(a1), y: geom.cy + rIn * Math.sin(a1) };
  const cBL = { x: geom.cx + rIn * Math.cos(a0), y: geom.cy + rIn * Math.sin(a0) };

  ctx.beginPath();
  ctx.moveTo(p0.x, p0.y);
  ctx.lineTo(p1.x, p1.y);
  ctx.quadraticCurveTo(cTL.x, cTL.y, p2.x, p2.y);
  ctx.arc(geom.cx, geom.cy, rOut, a0 + daOut, a1 - daOut, false);
  ctx.quadraticCurveTo(cTR.x, cTR.y, p4.x, p4.y);
  ctx.lineTo(p5.x, p5.y);
  ctx.quadraticCurveTo(cBR.x, cBR.y, p6.x, p6.y);
  ctx.arc(geom.cx, geom.cy, rIn, a1 - daIn, a0 + daIn, true);
  ctx.quadraticCurveTo(cBL.x, cBL.y, p0.x, p0.y);
  ctx.closePath();
}

export function renderBendingWheel(opts: RenderWheelOptions): RenderedHitBox[] {
  const { ctx, data, layers, calendar, centerTime, width, height, camera, selectedAtomId } = opts;
  const hitBoxes: RenderedHitBox[] = [];

  ctx.clearRect(0, 0, width, height);

  const geom = getBendingGeometry(width, height, camera, calendar);
  const { calThickness, plotThickness, curvature, columnMs, cellMs, rings, columnWidth } = geom;
  const ringStep = calThickness / rings;

  // Färger och träffytor utgår från alla aktiviteter (förberäknat per dataändring)
  const colorAtomsByCell = data.cellAtoms;
  const cellColors = data.cellColors;

  const centerColumnMs = startOfColumnUtc(centerTime, calendar.columnUnit);
  const maxHalfColumns = Math.floor(geom.columnsAround / 2);
  const halfColumns =
    curvature > 0.85
      ? maxHalfColumns
      : Math.min(maxHalfColumns, Math.ceil(width / columnWidth / 2) + 3);
  const nowMs = Date.now();
  const todayKey = String(Math.floor(nowMs / cellMs));
  const todayColumnMs = startOfColumnUtc(nowMs, calendar.columnUnit);
  const todayRingIndex = Math.min(
    rings - 1,
    Math.max(0, Math.floor((nowMs - todayColumnMs) / cellMs))
  );

  // 1. Koncentriskt/horisontellt rutnät i den gemensamma grafytaan
  ctx.save();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.11)';
  ctx.lineWidth = 1;
  const gridRings = 4;
  for (let g = 1; g <= gridRings; g++) {
    const gy = calThickness + (plotThickness / gridRings) * g;
    if (!geom.isPolar) {
      ctx.beginPath();
      ctx.moveTo(0, geom.Yc - gy);
      ctx.lineTo(width, geom.Yc - gy);
      ctx.stroke();
    } else {
      const halfArc = Math.PI * curvature;
      ctx.beginPath();
      ctx.arc(geom.cx, geom.cy, geom.R + gy, -Math.PI / 2 - halfArc, -Math.PI / 2 + halfArc);
      ctx.stroke();
    }
  }

  // 2. Tidskolumner × ringar med rundade datumceller och luftmellanrum
  // Jämnt mellanrum runt varje ruta ger kvadratiska celler som ligger tätt
  const gapX = Math.min(2.5, columnWidth * 0.08);
  const gapY = Math.min(2.5, ringStep * 0.08);
  const cellWidth = Math.max(0.01, columnWidth - gapX);
  const cellHeight = Math.max(0.01, ringStep - gapY);
  const cellCornerRadius = Math.max(
    0,
    Math.min(7, Math.min(cellWidth, cellHeight) * 0.28)
  );
  const fontSize = Math.max(6, Math.min(13, Math.min(cellWidth, cellHeight) * 0.5));
  // Vid årsöversikt kan tim-/dygnsceller bli mindre än en bildpunkt: rita då
  // kalenderbandet som en sammanhängande ring istället för tusentals osynliga rutor.
  const drawCells = Math.min(cellWidth, cellHeight) >= 0.75;

  if (!drawCells) {
    ctx.save();
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.82)';
    ctx.lineWidth = Math.max(2, calThickness);
    if (geom.isPolar) {
      const halfArc = Math.PI * curvature;
      ctx.beginPath();
      ctx.arc(
        geom.cx,
        geom.cy,
        geom.R + calThickness * 0.5,
        -Math.PI / 2 - halfArc,
        -Math.PI / 2 + halfArc
      );
    } else {
      const y = geom.Yc - calThickness * 0.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
    }
    ctx.stroke();
    ctx.restore();
  }

  // Etiketterna innanför bandet har kortare båge ju djupare de sitter, så smala
  // kolumner gör veckosiffror och månadsnamn oläsliga. Layouten avgör om
  // veckosiffrorna får plats och hur långt månadsnamnen behöver flyttas ut.
  const labels = computeWheelLabelLayout({
    columnWidth,
    radius: geom.R,
    zoom: camera.zoom,
    weekNumberSpanColumns:
      calendar.columnUnit === 'week' ? 1 : calendar.columnUnit === 'day' ? 7 : 7 * 24,
    measure: (text, fontPx) => {
      ctx.font = `600 ${fontPx}px ui-sans-serif, system-ui, sans-serif`;
      return ctx.measureText(text).width;
    }
  });

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  for (let c = -halfColumns; c < halfColumns; c++) {
    const columnStartMs = centerColumnMs + c * columnMs;
    const x0 = ((columnStartMs - centerTime) / columnMs) * columnWidth;
    const x1 = x0 + columnWidth;
    const xMid = (x0 + x1) * 0.5;
    const columnDate = new Date(columnStartMs);
    const columnWeekday = (columnDate.getUTCDay() + 6) % 7;
    const showWeekNumber =
      calendar.columnUnit === 'week' ||
      (columnWeekday === 0 &&
        (calendar.columnUnit !== 'hour' || columnDate.getUTCHours() === 0));

    if (showWeekNumber && labels.weekAlpha > 0.02) {
      ctx.font = `600 ${labels.weekFont}px ui-sans-serif, system-ui, sans-serif`;
      ctx.fillStyle = 'rgba(148, 163, 184, 0.72)';
      ctx.globalAlpha = labels.weekAlpha;
      drawCurvedText(ctx, String(isoWeekNumber(columnStartMs)), xMid, labels.weekY, geom);
      ctx.globalAlpha = 1;
    }

    if (Math.abs(c) % 2 === 0) {
      const p0 = projectPoint(x0, calThickness, geom);
      const p1 = projectPoint(x0, calThickness + plotThickness, geom);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.09)';
      ctx.beginPath();
      ctx.moveTo(p0.sx, p0.sy);
      ctx.lineTo(p1.sx, p1.sy);
      ctx.stroke();
    }

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
    ctx.lineWidth = 0.85;

    const cellLabels: CellLabel[] = [];

    for (let ringIndex = 0; ringIndex < rings; ringIndex++) {
      const ring = rings - 1 - ringIndex;
      const cellStartMs = columnStartMs + ringIndex * cellMs;
      const cellDate = new Date(cellStartMs);
      const cellKey = String(Math.floor(cellStartMs / cellMs));
      const cellAtoms = colorAtomsByCell.get(cellKey) ?? [];

      const yMid = (ring + 0.5) * ringStep;
      const cxMid = xMid;
      const y0 = yMid - cellHeight * 0.5;
      const y1 = yMid + cellHeight * 0.5;
      const cx0 = cxMid - cellWidth * 0.5;
      const cx1 = cxMid + cellWidth * 0.5;

      const isToday = cellKey === todayKey;
      const hasEvents = cellAtoms.length > 0;
      const isSelected = cellAtoms.some((a) => a.id === selectedAtomId);
      const cellColor = cellColors.get(cellKey);

      let cellFill = 'rgba(15, 23, 42, 0.82)';
      let cellText = 'rgba(148, 163, 184, 0.62)';
      if (calendar.columnUnit === 'week' && ringIndex === 6) {
        cellText = 'rgba(248, 113, 113, 0.88)';
      }

      if (isToday) {
        cellFill = '#f8fafc';
        cellText = '#09090b';
      } else if (isSelected) {
        cellFill = '#bae6fd';
        cellText = '#09090b';
      } else if (hasEvents && cellColor) {
        cellFill = cellColor.color;
        cellText = cellColor.textColor;
      }

      ctx.fillStyle = cellFill;

      if (drawCells) {
        traceRoundedCell(ctx, cx0, cx1, y0, y1, cellCornerRadius, geom);
        ctx.fill();
        ctx.stroke();
      }

      if (drawCells && Math.min(cellWidth, cellHeight) >= 6) {
        const text =
          calendar.columnUnit === 'hour'
            ? String(cellDate.getUTCHours()).padStart(2, '0')
            : String(cellDate.getUTCDate());

        cellLabels.push({
          text,
          y: yMid,
          color: cellText,
          bold: isToday || hasEvents,
        });
      }

      // Månadsetikett innanför/under kalenderbandet (årtal visas stabilt i toppanelen)
      const isMonthStart =
        cellDate.getUTCDate() === 1 &&
        (calendar.columnUnit !== 'hour' || cellDate.getUTCHours() === 0);
      if (isMonthStart) {
        const m = cellDate.getUTCMonth();
        ctx.font = `600 ${labels.monthFont}px ui-sans-serif, system-ui, sans-serif`;
        ctx.fillStyle = 'rgba(212, 212, 216, 0.82)';
        drawCurvedText(ctx, MONTHS_SV[m], xMid, labels.monthY, geom);

        if (m === 0) {
          const yearFont = Math.max(9, Math.min(14, 10 * Math.sqrt(camera.zoom)));
          ctx.font = `700 ${yearFont}px ui-sans-serif, system-ui, sans-serif`;
          ctx.fillStyle = 'rgba(226, 232, 240, 0.88)';
          drawCurvedText(
            ctx,
            String(cellDate.getUTCFullYear()),
            xMid,
            labels.yearY,
            geom
          );
        }
      }

      if (drawCells && hasEvents) {
        hitBoxes.push({
          atom: cellAtoms[0],
          x0: cx0,
          x1: cx1,
          y0,
          y1,
        });
      }
    }

    drawCellLabels(ctx, cellLabels, xMid, geom, fontSize);
  }

  // 3. Yttre Grammar of Graphics-spår: lagren delar grafyta, men varje yTrack
  //    får en egen rad i bandet.
  const trackCount = Math.max(
    1,
    ...layers.map((layer) => Math.max(0, Math.floor(layer.yTrack ?? 0)) + 1)
  );
  const trackHeight = plotThickness / trackCount;
  // Marginalen krymper när bandet delas i många spår, så att raden alltid får plats.
  const trackMargin = Math.min(6, trackHeight * 0.18);

  // Vid extremt täta kolumner (t.ex. timläget i årsöversikt) samplas den
  // aggregerade serien i stället för att skapa tusentals punkter varje frame.
  const maxSeriesPoints = 1200;
  const seriesStride = Math.max(1, Math.ceil((halfColumns * 2) / maxSeriesPoints));

  const seriesForLayer = (
    layer: GogLayer
  ): { x: number; value: number; primaryAtom?: Atom }[] => {
    const aggregate = layer.aggregate ?? 'sum';

    if (aggregate === 'none') {
      // Varje post ritas för sig, på sin egen tid — även i vecko-/dygnsvy.
      const minX = -halfColumns * columnWidth;
      const maxX = halfColumns * columnWidth;
      return (data.layerPoints.get(layer.id) ?? [])
        .map((point) => ({
          x: ((point.timeMs - centerTime) / columnMs) * columnWidth,
          value: point.value,
          primaryAtom: point.primaryAtom,
        }))
        .filter((point) => point.x >= minX && point.x <= maxX);
    }

    const cellValues = data.layerValues.get(layer.id);
    const series: { x: number; value: number; primaryAtom?: Atom }[] = [];

    for (let c = -halfColumns; c < halfColumns; c += seriesStride) {
      const columnStartMs = centerColumnMs + c * columnMs;
      const x = ((columnStartMs - centerTime) / columnMs) * columnWidth + columnWidth * 0.5;
      // Kolumnen summerar sina celler enligt spårets aggregering: mean viktas
      // med antalet poster, min/max tar ytterligheterna och sum/count summerar.
      let total = 0;
      let count = 0;
      let min = Infinity;
      let max = -Infinity;
      let primaryAtom: Atom | undefined;

      for (let ringIndex = 0; ringIndex < rings; ringIndex++) {
        const cellStartMs = columnStartMs + ringIndex * cellMs;
        const cellKey = String(Math.floor(cellStartMs / cellMs));
        const cell = cellValues?.get(cellKey);
        if (!cell) continue;

        if (!primaryAtom) primaryAtom = cell.primaryAtom;
        if (aggregate === 'mean') {
          total += cell.value * cell.count;
          count += cell.count;
        } else if (aggregate === 'min') {
          min = Math.min(min, cell.value);
        } else if (aggregate === 'max') {
          max = Math.max(max, cell.value);
        } else {
          total += cell.value;
        }
      }

      const value =
        aggregate === 'mean'
          ? count > 0
            ? total / count
            : 0
          : aggregate === 'min'
            ? Number.isFinite(min)
              ? min
              : 0
            : aggregate === 'max'
              ? Number.isFinite(max)
                ? max
                : 0
              : total;

      series.push({ x, value, primaryAtom });
    }

    return series;
  };

  for (const layer of layers) {
    const aggregate = layer.aggregate ?? 'sum';
    const trackIndex = Math.max(0, Math.floor(layer.yTrack ?? 0));
    const bandInner = calThickness + trackIndex * trackHeight + trackMargin;
    const bandOuter = calThickness + (trackIndex + 1) * trackHeight - trackMargin;

    const series = seriesForLayer(layer);
    const values = series.map((point) => point.value);
    // reduce i stället för spread: "none" kan ge tiotusentals punkter.
    const valueMin = values.reduce((min, value) => Math.min(min, value), 0);
    const valueMax = values.reduce((max, value) => Math.max(max, value), 1);
    const rawMin = layer.yMin ?? valueMin;
    const rawMax = layer.yMax ?? valueMax;
    const domainMin = Math.min(rawMin, rawMax);
    const domainMax = Math.max(rawMin, rawMax) > domainMin ? Math.max(rawMin, rawMax) : domainMin + 1;

    const yScale = scaleLinear().domain([domainMin, domainMax]).range([bandInner, bandOuter]);
    const zeroY = yScale(Math.min(Math.max(0, domainMin), domainMax));
    const points = series
      .filter((point) => (aggregate === 'none' ? true : point.value !== 0))
      .map((point) => ({
        ...point,
        yVal: yScale(point.value),
        screen: projectPoint(point.x, yScale(point.value), geom),
      }));

    if (points.length === 0) continue;

    const color = layer.color ?? '#facc15';
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';

    if (layer.mark === 'interval') {
      ctx.lineWidth = Math.max(2, Math.min(columnWidth * 0.55, plotThickness * 0.35));
      for (const pt of points) {
        const base = projectPoint(pt.x, zeroY, geom);
        ctx.beginPath();
        ctx.moveTo(base.sx, base.sy);
        ctx.lineTo(pt.screen.sx, pt.screen.sy);
        ctx.stroke();
      }
    } else if (layer.mark === 'point') {
      const radius = Math.max(2, Math.min(3.5, plotThickness * 0.03));
      for (const pt of points) {
        ctx.beginPath();
        ctx.arc(pt.screen.sx, pt.screen.sy, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (layer.mark === 'rule') {
      const mean = values.length > 0 ? values.reduce((sum, v) => sum + v, 0) / values.length : 0;
      const y = yScale(mean);
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      if (geom.isPolar) {
        ctx.arc(
          geom.cx,
          geom.cy,
          geom.R + y,
          toCanvasAngle(-halfColumns * columnWidth, geom),
          toCanvasAngle(halfColumns * columnWidth, geom)
        );
      } else {
        const p0 = projectPoint(-halfColumns * columnWidth, y, geom);
        const p1 = projectPoint(halfColumns * columnWidth, y, geom);
        ctx.moveTo(p0.sx, p0.sy);
        ctx.lineTo(p1.sx, p1.sy);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    } else {
      ctx.beginPath();
      points.forEach((pt, idx) => {
        if (idx === 0) ctx.moveTo(pt.screen.sx, pt.screen.sy);
        else ctx.lineTo(pt.screen.sx, pt.screen.sy);
      });
      ctx.stroke();

      if (layer.mark === 'area') {
        ctx.globalAlpha = 0.14;
        for (let i = points.length - 1; i >= 0; i--) {
          const base = projectPoint(points[i].x, zeroY, geom);
          ctx.lineTo(base.sx, base.sy);
        }
        ctx.closePath();
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }

    // Datalabels: värdetext vid varje punkt (hoppas över om det är för många).
    if (layer.showLabels && points.length <= 200) {
      const decimals = layer.labelDecimals ?? 1;
      ctx.font = '600 9px ui-sans-serif, system-ui, sans-serif';
      ctx.fillStyle = 'rgba(226, 232, 240, 0.92)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const pt of points) {
        const labelPos = projectPoint(pt.x, pt.yVal + 10, geom);
        ctx.fillText(formatValue(pt.value, decimals), labelPos.sx, labelPos.sy);
      }
    }

    // Värdeaxel: min/mitt/max-etiketter längs en radiell axel vid mitten av tiden.
    if (layer.showAxis) {
      const decimals = layer.labelDecimals ?? 1;
      const ticks = [domainMin, (domainMin + domainMax) / 2, domainMax];
      ctx.font = '600 9px ui-sans-serif, system-ui, sans-serif';
      ctx.fillStyle = 'rgba(148, 163, 184, 0.95)';
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.5)';
      ctx.lineWidth = 1;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      for (const tick of ticks) {
        const y = yScale(tick);
        const pos = projectPoint(0, y, geom);
        const tickEnd = projectPoint(0, y + 4, geom);
        ctx.beginPath();
        ctx.moveTo(pos.sx, pos.sy);
        ctx.lineTo(tickEnd.sx, tickEnd.sy);
        ctx.stroke();
        ctx.fillText(formatValue(tick, decimals), pos.sx + 5, pos.sy);
      }
    }

    for (const pt of points) {
      if (pt.primaryAtom) {
        hitBoxes.push({
          atom: pt.primaryAtom,
          x0: pt.x - columnWidth * 0.45,
          x1: pt.x + columnWidth * 0.45,
          y0: pt.yVal - Math.max(4, Math.min(10, plotThickness * 0.06)),
          y1: pt.yVal + Math.max(4, Math.min(10, plotThickness * 0.06)),
        });
      }
    }

    ctx.restore();
  }

  // 4. Streckad cyan-markör för aktuell tid. Bara när "nu" ligger i det spann
  // hjulet visar: annars viker vinkeln runt cirkeln och markören hamnar på måfå
  // — syns tydligast när hjulet är roterat till ett annat år.
  const todayX =
    ((todayColumnMs - centerTime) / columnMs) * columnWidth +
    ((todayRingIndex + 0.5) / rings) * calThickness;
  const nowInView = Math.abs(todayX) <= halfColumns * columnWidth;

  if (nowInView) {
    // Börja strax utanför månadsnamnen så att markören inte skär genom dem när
    // de flyttat ut mot bandet.
    const cursorInnerY = Math.max(-20, labels.monthY + labels.monthFont * 0.5 + 2);
    const cursorInner = projectPoint(todayX, cursorInnerY, geom);
    const cursorOuter = projectPoint(todayX, calThickness + plotThickness, geom);

    ctx.save();
    ctx.strokeStyle = 'rgba(34, 211, 238, 0.75)';
    ctx.lineWidth = 1.25;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(cursorInner.sx, cursorInner.sy);
    ctx.lineTo(cursorOuter.sx, cursorOuter.sy);
    ctx.stroke();
    ctx.restore();
  }

  ctx.restore();
  return hitBoxes;
}

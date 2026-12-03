import { Atom, CalendarSpec, GogLayer } from '../../core/schema';
import { clamp } from '../../core/math';
import {
  BendingGeometry,
  getBendingGeometry,
  MS_PER_DAY,
  projectPoint,
  viewCenterX,
  WheelCamera,
} from '../projection';
import { MAX_RENDERED_CELLS, startOfColumn } from '../columnScale';
import { CellLabel, drawCellLabels, drawCurvedText } from './canvasText';
import { traceRoundedCell } from './cells';
import { font } from './font';
import { MONTHS_SV, WheelLabelLayout, computeWheelLabelLayout, isoWeekNumber } from './labels';
import { drawLegends, LegendSpec } from './legends';
import { renderGogLayers } from './renderGog';
import type { RenderedHitBox } from './types';
import type { WheelData } from './wheelData';

/** Fler synliga rutor än så ritas bandet som en ring medan en gest pågår. */
const MOTION_MAX_CELLS = 2_500;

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
  /**
   * full: kalender + grafer (standard). band: bara kalenderbandet, för
   * korsövergången. gog: bara graferna, ritade ovanpå de sammanslagna banden.
   */
  mode?: 'full' | 'band' | 'gog';
  /**
   * En gest pågår. Täta layouter ritas då som en sammanhängande ring i stället
   * för tusentals rutor; full detalj återkommer när rörelsen stannat.
   */
  moving?: boolean;
}

/** Måtten för kalenderbandets celler, härledda ur geometrin. */
interface CellMetrics {
  cellWidth: number;
  cellHeight: number;
  cornerRadius: number;
  fontSize: number;
  /** Vid årsöversikt kan celler bli mindre än en bildpunkt; då ritas bara en sammanhängande ring. */
  drawCells: boolean;
}

/** Vad som beror på "nu": dagens cell och dess position i bandet. */
interface TodayMarker {
  key: string;
  columnMs: number;
  ringIndex: number;
}

export function renderBendingWheel(opts: RenderWheelOptions): RenderedHitBox[] {
  const { ctx, data, layers, calendar, centerTime, width, height, camera, selectedAtomId } = opts;
  const mode = opts.mode ?? 'full';
  const drawBand = mode !== 'gog';
  const drawGog = mode !== 'band';
  const hitBoxes: RenderedHitBox[] = [];

  if (drawBand) ctx.clearRect(0, 0, width, height);

  const geom = getBendingGeometry(width, height, camera, calendar);
  const { calThickness, curvature, columnMs, rings, columnWidth, columnUnit } = geom;
  const legends: LegendSpec[] = [];

  // Kameran sitter på vald vinkel runt hjulet: kalenderbandets mitt flyttas
  // till kamerans sida och hela vyn roterar, så veckorna pekar i hjulets
  // tangentriktning (90° = nedåt).
  ctx.save();
  if (geom.cameraRotation !== 0) {
    ctx.translate(geom.viewAnchor.sx, geom.viewAnchor.sy);
    ctx.rotate(geom.cameraRotation);
    ctx.translate(-geom.viewCenter.sx, -geom.viewCenter.sy);
  }

  // Kameravinkeln panorerar också tiden: celler och spår hämtas kring vyens mitt.
  const viewCenter = viewCenterX(geom);
  const viewCenterTime = centerTime + (viewCenter / columnWidth) * columnMs;
  const centerColumnMs = startOfColumn(viewCenterTime, { unit: columnUnit, columnMs });
  const maxHalfColumns = Math.floor(geom.columnsAround / 2);
  const halfColumns =
    curvature > 0.85
      ? maxHalfColumns
      : Math.min(maxHalfColumns, Math.ceil(width / columnWidth / 2) + 3);
  // Minut- och sekundkolumner över ett helt år blir hundratusentals rutor i
  // det polära läget. När de ändå är för små för att ritas hoppar vi över
  // columnloopen och ritar bara den sammanhängande kalenderringen; grafen får
  // fortfarande sin egen begränsade serie. När hjulet rätats ut ritas bara de
  // kolumner som ryms på skärmen. Under en korsövergång ritas bandet med en
  // lägre budget, eftersom två lager annars blir dubbelt så dyra.
  const cellBudget = mode === 'band' || opts.moving ? 4_000 : MAX_RENDERED_CELLS;
  const calendarCellCount = geom.columnsAround * rings;
  // Under en gest ritas täta layouter som en sammanhängande ring: en frame med
  // tusentals rutor gör panoreringen hackig. Full detalj ritas när rörelsen stannat.
  const motionDense = opts.moving === true && halfColumns * 2 * rings > MOTION_MAX_CELLS;
  const calendarHalfColumns =
    motionDense || (curvature > 0.85 && calendarCellCount > cellBudget) ? 0 : halfColumns;
  const today = todayMarker(Date.now(), geom);

  if (drawGog) drawPlotGrid(ctx, geom);

  let cells: CellMetrics | null = null;
  if (drawBand) {
    // I korsövergången och under en gest hoppar vi över celler som ändå bara
    // är ett par pixlar.
    cells = cellMetrics(geom, mode === 'band' || opts.moving ? 2.5 : 0.75);
    // Täta layouter (t.ex. 24 timringsar över ett år) ritas som en ring tills
    // cellerna blir tillräckligt stora, i stället för tusentals små rutor.
    if (calendarCellCount > 4_000 && Math.min(cells.cellWidth, cells.cellHeight) < 2.5) {
      cells = { ...cells, drawCells: false };
    }
    if (calendarHalfColumns === 0 || !cells.drawCells) drawCalendarRing(ctx, geom);
  }

  // Etiketterna innanför bandet har kortare båge ju djupare de sitter, så smala
  // kolumner gör veckosiffror och månadsnamn oläsliga. Layouten avgör om
  // veckosiffrorna får plats och hur långt månadsnamnen behöver flyttas ut.
  const labels = computeWheelLabelLayout({
    columnWidth,
    radius: geom.R,
    zoom: camera.zoom,
    weekNumberSpanColumns: (7 * MS_PER_DAY) / columnMs,
    measure: (text, fontPx) => {
      ctx.font = font(600, fontPx);
      return ctx.measureText(text).width;
    },
  });

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  if (drawBand && cells) {
    for (let c = -calendarHalfColumns; c < calendarHalfColumns; c++) {
      hitBoxes.push(
        ...drawColumn({
          ctx,
          geom,
          data,
          labels,
          cells,
          today,
          selectedAtomId,
          zoom: camera.zoom,
          centerTime,
          columnStartMs: centerColumnMs + c * columnMs,
          evenColumn: Math.abs(c) % 2 === 0,
        })
      );
    }
  }

  if (drawGog) {
    hitBoxes.push(
      ...renderGogLayers({
        ctx,
        data,
        layers,
        geom,
        centerTime,
        centerColumnMs,
        viewCenterTime,
        halfColumns,
        legendSink: legends,
      })
    );

    // 4. Streckad cyan-markör för aktuell tid. Bara när "nu" ligger i det spann
    // hjulet visar: annars viker vinkeln runt cirkeln och markören hamnar på måfå
    // — syns tydligast när hjulet är roterat till ett annat år.
    const todayX =
      ((today.columnMs - centerTime) / columnMs) * columnWidth +
      ((today.ringIndex + 0.5) / rings) * calThickness;
    if (Math.abs(todayX - viewCenter) <= halfColumns * columnWidth) {
      drawNowMarker(ctx, geom, labels, todayX);
    }
  }

  ctx.restore();
  // drawPlotGrid lämnar en save öppen för sin egen stilåterställning.
  if (drawGog) ctx.restore();
  if (drawGog) drawLegends(ctx, legends);
  return hitBoxes;
}

function todayMarker(nowMs: number, geom: BendingGeometry): TodayMarker {
  const columnMs = startOfColumn(nowMs, { unit: geom.columnUnit, columnMs: geom.columnMs });
  return {
    key: String(Math.floor(nowMs / geom.cellMs)),
    columnMs,
    ringIndex: Math.min(geom.rings - 1, Math.max(0, Math.floor((nowMs - columnMs) / geom.cellMs))),
  };
}

/** Bågen (polärt) eller linjen (uträtat) för höjden `y` i den gemensamma grafytan. */
function traceBandLine(
  ctx: CanvasRenderingContext2D,
  geom: BendingGeometry,
  y: number,
  fromX = 0,
  toX = geom.width
): void {
  ctx.beginPath();
  if (geom.isPolar) {
    const halfArc = Math.PI * geom.curvature;
    ctx.arc(
      geom.cx,
      geom.cy,
      geom.R + y,
      -Math.PI / 2 + geom.rotation - halfArc,
      -Math.PI / 2 + geom.rotation + halfArc
    );
  } else {
    ctx.moveTo(fromX, geom.Yc - y);
    ctx.lineTo(toX, geom.Yc - y);
  }
}

/**
 * 1. Koncentriskt/horisontellt rutnät i den gemensamma grafytan.
 * Låter ctx-tillståndet vara kvar: den matchande `restore()` ligger sist i renderBendingWheel.
 */
function drawPlotGrid(ctx: CanvasRenderingContext2D, geom: BendingGeometry): void {
  ctx.save();
  ctx.strokeStyle = 'rgba(160, 160, 165, 0.12)';
  ctx.lineWidth = 1;
  const gridRings = 4;
  for (let g = 1; g <= gridRings; g++) {
    traceBandLine(ctx, geom, geom.calThickness + (geom.plotThickness / gridRings) * g);
    ctx.stroke();
  }
}

/**
 * 2. Tidskolumner × ringar med rundade datumceller och luftmellanrum.
 * Jämnt mellanrum runt varje ruta ger kvadratiska celler som ligger tätt.
 */
function cellMetrics(geom: BendingGeometry, minDrawPx = 0.75): CellMetrics {
  const ringStep = geom.calThickness / geom.rings;
  const gapX = Math.min(2.5, geom.columnWidth * 0.08);
  const gapY = Math.min(2.5, ringStep * 0.08);
  const cellWidth = Math.max(0.01, geom.columnWidth - gapX);
  const cellHeight = Math.max(0.01, ringStep - gapY);
  const smallest = Math.min(cellWidth, cellHeight);
  return {
    cellWidth,
    cellHeight,
    cornerRadius: Math.max(0, Math.min(7, smallest * 0.28)),
    fontSize: Math.max(6, Math.min(13, smallest * 0.5)),
    drawCells: smallest >= minDrawPx,
  };
}

/** Kalenderbandet som en sammanhängande ring, när cellerna är för små för att ritas var för sig. */
function drawCalendarRing(ctx: CanvasRenderingContext2D, geom: BendingGeometry): void {
  ctx.save();
  ctx.strokeStyle = 'rgba(10, 10, 11, 0.82)';
  ctx.lineWidth = Math.max(2, geom.calThickness);
  traceBandLine(ctx, geom, geom.calThickness * 0.5);
  ctx.stroke();
  ctx.restore();
}

interface ColumnOptions {
  ctx: CanvasRenderingContext2D;
  geom: BendingGeometry;
  data: WheelData;
  labels: WheelLabelLayout;
  cells: CellMetrics;
  today: TodayMarker;
  selectedAtomId: string | null;
  zoom: number;
  centerTime: number;
  columnStartMs: number;
  /** Varannan kolumn får en lodrät skiljelinje genom grafytan. */
  evenColumn: boolean;
}

/** En tidskolumn: veckonummer, skiljelinje, alla dess celler och cellernas siffror. */
function drawColumn(opts: ColumnOptions): RenderedHitBox[] {
  const { ctx, geom, labels, cells, centerTime, columnStartMs } = opts;
  const { calThickness, plotThickness, columnMs, cellMs, rings, columnWidth } = geom;
  const ringStep = calThickness / rings;

  const x0 = ((columnStartMs - centerTime) / columnMs) * columnWidth;
  const x1 = x0 + columnWidth;
  const xMid = (x0 + x1) * 0.5;
  const columnDate = new Date(columnStartMs);
  const columnWeekday = (columnDate.getUTCDay() + 6) % 7;
  const startsWeek =
    columnWeekday === 0 &&
    columnDate.getUTCHours() === 0 &&
    columnDate.getUTCMinutes() === 0 &&
    columnDate.getUTCSeconds() === 0;
  const showWeekNumber = startsWeek && columnMs <= 7 * MS_PER_DAY;

  if (showWeekNumber && labels.weekAlpha > 0.02) {
    ctx.font = font(600, labels.weekFont);
    ctx.fillStyle = 'rgba(161, 161, 170, 0.75)';
    ctx.globalAlpha = labels.weekAlpha;
    drawCurvedText(ctx, String(isoWeekNumber(columnStartMs)), xMid, labels.weekY, geom);
    ctx.globalAlpha = 1;
  }

  if (opts.evenColumn) {
    const p0 = projectPoint(x0, calThickness, geom);
    const p1 = projectPoint(x0, calThickness + plotThickness, geom);
    ctx.strokeStyle = 'rgba(160, 160, 165, 0.10)';
    ctx.beginPath();
    ctx.moveTo(p0.sx, p0.sy);
    ctx.lineTo(p1.sx, p1.sy);
    ctx.stroke();
  }

  ctx.strokeStyle = 'rgba(160, 160, 165, 0.16)';
  ctx.lineWidth = 0.85;

  const cellLabels: CellLabel[] = [];
  const hitBoxes: RenderedHitBox[] = [];

  for (let ringIndex = 0; ringIndex < rings; ringIndex++) {
    const cellStartMs = columnStartMs + ringIndex * cellMs;
    const yMid = (rings - 1 - ringIndex + 0.5) * ringStep;
    const hit = drawCell(opts, { ringIndex, cellStartMs, xMid, yMid }, cellLabels);
    if (hit) hitBoxes.push(hit);
  }

  drawCellLabels(ctx, cellLabels, xMid, geom, cells.fontSize);
  return hitBoxes;
}

/** Fyllning och siffertext för en cell: dagens cell, vald post, cellens färg eller grundfärgen. */
function cellAppearance(
  opts: ColumnOptions,
  cellKey: string,
  cellAtoms: Atom[],
  isSunday: boolean,
  isToday: boolean
): { fill: string; text: string; isToday: boolean; hasEvents: boolean } {
  const hasEvents = cellAtoms.length > 0;
  const isSelected = cellAtoms.some((a) => a.id === opts.selectedAtomId);
  const cellColor = opts.data.cellColors.get(cellKey);

  let fill = 'rgba(24, 24, 27, 0.9)';
  let text = 'rgba(161, 161, 170, 0.7)';
  if (isSunday) {
    text = 'rgba(248, 113, 113, 0.88)';
  }

  if (isToday) {
    fill = '#fafafa';
    text = '#09090b';
  } else if (isSelected) {
    fill = '#bae6fd';
    text = '#09090b';
  } else if (hasEvents && cellColor) {
    fill = cellColor.color;
    text = cellColor.textColor;
  }
  return { fill, text, isToday, hasEvents };
}

/** Ritar en cell med sin siffra och månadsetikett. Ger cellens träffyta när cellen ritas. */
function drawCell(
  opts: ColumnOptions,
  cell: { ringIndex: number; cellStartMs: number; xMid: number; yMid: number },
  cellLabels: CellLabel[]
): RenderedHitBox | null {
  const { ctx, geom, labels, cells } = opts;
  const { cellStartMs, xMid, yMid } = cell;
  const cellDate = new Date(cellStartMs);
  const cellKey = String(Math.floor(cellStartMs / geom.dataCellMs));
  const displayKey = String(Math.floor(cellStartMs / geom.cellMs));
  const cellAtoms = opts.data.cellAtoms.get(cellKey) ?? [];

  const y0 = yMid - cells.cellHeight * 0.5;
  const y1 = yMid + cells.cellHeight * 0.5;
  const cx0 = xMid - cells.cellWidth * 0.5;
  const cx1 = xMid + cells.cellWidth * 0.5;

  const look = cellAppearance(
    opts,
    cellKey,
    cellAtoms,
    geom.columnUnit === 'day' && cellDate.getUTCDay() === 0,
    displayKey === opts.today.key
  );
  ctx.fillStyle = look.fill;

  if (cells.drawCells) {
    traceRoundedCell(ctx, cx0, cx1, y0, y1, cells.cornerRadius, geom);
    ctx.fill();
    ctx.stroke();
  }

  if (cells.drawCells && Math.min(cells.cellWidth, cells.cellHeight) >= 6) {
    const text =
      geom.columnUnit === 'day'
        ? String(cellDate.getUTCDate())
        : geom.columnUnit === 'hour'
          ? String(cellDate.getUTCHours()).padStart(2, '0')
          : geom.columnUnit === 'minute'
            ? String(cellDate.getUTCMinutes()).padStart(2, '0')
            : String(cellDate.getUTCSeconds()).padStart(2, '0');

    cellLabels.push({
      text,
      y: yMid,
      color: look.text,
      bold: look.isToday || look.hasEvents,
    });
  }

  // Månadsetikett innanför/under kalenderbandet (årtal visas stabilt i toppanelen)
  const isMonthStart =
    cellDate.getUTCDate() === 1 &&
    cellDate.getUTCHours() === 0 &&
    cellDate.getUTCMinutes() === 0 &&
    cellDate.getUTCSeconds() === 0;
  if (isMonthStart) {
    const m = cellDate.getUTCMonth();
    ctx.font = font(600, labels.monthFont);
    ctx.fillStyle = 'rgba(212, 212, 216, 0.82)';
    drawCurvedText(ctx, MONTHS_SV[m], xMid, labels.monthY, geom);

    if (m === 0) {
      const yearFont = clamp(10 * Math.sqrt(opts.zoom), 9, 14);
      ctx.font = font(700, yearFont);
      ctx.fillStyle = 'rgba(228, 228, 231, 0.9)';
      drawCurvedText(ctx, String(cellDate.getUTCFullYear()), xMid, labels.yearY, geom);
    }
  }

  // Alla synliga celler är klickbara: en tom cell öppnar snabbregistrering
  // och en cell med poster väljer posten.
  if (!cells.drawCells) return null;
  return {
    atom: cellAtoms[0] ?? null,
    atoms: cellAtoms,
    cellStartMs,
    cellEndMs: cellStartMs + geom.cellMs,
    x0: cx0,
    x1: cx1,
    y0,
    y1,
  };
}

/** Streckad markör från månadsnamnen ut genom grafytan vid aktuell tid. */
function drawNowMarker(
  ctx: CanvasRenderingContext2D,
  geom: BendingGeometry,
  labels: WheelLabelLayout,
  todayX: number
): void {
  // Börja strax utanför månadsnamnen så att markören inte skär genom dem när
  // de flyttat ut mot bandet.
  const cursorInnerY = Math.max(-20, labels.monthY + labels.monthFont * 0.5 + 2);
  const cursorInner = projectPoint(todayX, cursorInnerY, geom);
  const cursorOuter = projectPoint(todayX, geom.calThickness + geom.plotThickness, geom);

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

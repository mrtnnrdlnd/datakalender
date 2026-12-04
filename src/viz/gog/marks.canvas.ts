import { Atom, CalendarSpec, GogLayer } from '../../core/schema';
import {
  BendingGeometry,
  getBendingGeometry,
  MS_PER_DAY,
  MS_PER_HOUR,
  parseWheelSpanDays,
  projectPoint,
  viewCenterX,
  WheelCamera,
} from '../projection';
import { startOfColumn, type ColumnStep } from '../columnScale';
import { DEFAULT_CULLING, resolveCulling } from '../culling';
import { wheelLabelPlan } from '../labelPlan';
import { CellLabel, drawCellLabels, drawCurvedText } from './canvasText';
import { traceRoundedCell } from './cells';
import { font } from './font';
import {
  MONTHS_SV,
  WheelLabelLayout,
  computeWheelLabelLayout,
  dayLabelText,
  isoWeekNumber,
  primaryLabelText,
} from './labels';
import { drawLegends, LegendSpec } from './legends';
import { renderGogLayers } from './renderGog';
import type { RenderedHitBox } from './types';
import type { WheelData } from './wheelData';

/** Måndag 1970-01-05; samma veckogrid som dygnskolumnerna ankras på. */
const WEEK_ANCHOR_MS = Date.UTC(1970, 0, 5);

/** Över den här krökningen ritas hela perioden; annars kan välvda kolumner utanför skärmbredden försvinna. */
const CURVED_ALL_COLUMNS = 0.25;

function isWeekStart(ms: number): boolean {
  return (ms - WEEK_ANCHOR_MS) % (7 * MS_PER_DAY) === 0;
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
  /** 0 = rita allt, 1 = klipp bort allt utanför vyn. Standard 0,5. */
  culling?: number;
}

/** Måtten för kalenderbandets celler, härledda ur geometrin. */
interface CellMetrics {
  cellWidth: number;
  cellHeight: number;
  cornerRadius: number;
  fontSize: number;
  /** Vid årsöversikt kan celler bli mindre än en bildpunkt; då ritas bara en sammanhängande ring. */
  drawCells: boolean;
  /** Sifferetiketterna cullas tidigare än själva rutorna. */
  drawLabels: boolean;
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
  const culling = resolveCulling(opts.culling ?? DEFAULT_CULLING);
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

  // Brytgapet klipper bort en sektor runt brytningen. Hjulets geometri och
  // cellpositioner lämnas orörda – det som hamnar i gapet ritas helt enkelt inte.
  if (geom.breakGap > 0 && geom.curvature > 0) {
    const halfGap = (geom.breakGap * geom.curvature) / 2;
    const gapCenter = geom.rotation + Math.PI / 2;
    ctx.beginPath();
    ctx.rect(-1e6, -1e6, 2e6, 2e6);
    ctx.moveTo(geom.cx, geom.cy);
    ctx.arc(geom.cx, geom.cy, 1e6, gapCenter - halfGap, gapCenter + halfGap);
    ctx.closePath();
    ctx.clip('evenodd');
  }

  // Kameravinkeln panorerar också tiden: celler och spår hämtas kring vyens mitt.
  const viewCenter = viewCenterX(geom);
  const viewCenterTime = centerTime + (viewCenter / columnWidth) * columnMs;
  const centerColumnMs = startOfColumn(viewCenterTime, { unit: columnUnit, columnMs });
  const maxHalfColumns = Math.floor(geom.columnsAround / 2);
  // När hjulet är välvt kan kolumner långt från vyens mitt synas nedtill i
  // vyn även om de ligger utanför skärmens bredd. Då ritas hela perioden.
  // Först när hjulet nästan är uträtat räcker det med det som ryms på bredden.
  const allColumns = curvature > CURVED_ALL_COLUMNS;
  const halfColumns = allColumns
    ? maxHalfColumns
    : Math.min(maxHalfColumns, Math.ceil(width / columnWidth / 2) + culling.marginColumns);
  // Minut- och sekundkolumner över ett helt år blir hundratusentals rutor i
  // det polära läget. När de ändå är för små för att ritas hoppar vi över
  // columnloopen och ritar bara den sammanhängande kalenderringen; grafen får
  // fortfarande sin egen begränsade serie. När hjulet rätats ut ritas bara de
  // kolumner som ryms på skärmen. Culling-reglaget skalar budgetarna.
  const cellBudget =
    mode === 'band' || opts.moving
      ? Math.round(culling.polarCellBudget / 3)
      : culling.polarCellBudget;
  const calendarCellCount = geom.columnsAround * rings;
  // Under en gest ritas täta layouter som en sammanhängande ring: en frame med
  // tusentals rutor gör panoreringen hackig. Full detalj ritas när rörelsen stannat.
  const motionDense = opts.moving === true && halfColumns * 2 * rings > culling.motionMaxCells;
  const calendarHalfColumns =
    motionDense || (allColumns && calendarCellCount > cellBudget) ? 0 : halfColumns;
  const today = todayMarker(Date.now(), geom);

  if (drawGog) drawPlotGrid(ctx, geom);

  let cells: CellMetrics | null = null;
  if (drawBand) {
    // Under en gest (och i bandläget) hoppar vi över celler som ändå bara
    // är ett par pixlar. Culling-reglaget avgör hur små de får bli.
    cells = cellMetrics(
      geom,
      mode === 'band' || opts.moving ? culling.minCellSize : 0.75,
      culling.minLabelCellSize
    );
    // Täta layouter (t.ex. 24 timringsar över ett år) ritas som en ring tills
    // cellerna blir tillräckligt stora, i stället för tusentals små rutor.
    if (
      calendarCellCount > culling.cellCountBudget &&
      Math.min(cells.cellWidth, cells.cellHeight) < culling.minCellSize
    ) {
      cells = { ...cells, drawCells: false };
    }
    if (calendarHalfColumns === 0 || !cells.drawCells) drawCalendarRing(ctx, geom);
  }

  // Etiketterna innanför bandet har kortare båge ju djupare de sitter, så smala
  // kolumner gör etiketterna oläsliga. Planen avgör vilken enhet som är aktuell
  // och hur mycket plats raderna behöver; layouten avgör hur de får plats.
  const labelStep: ColumnStep = {
    unit: geom.columnUnit,
    count: rings,
    columnMs,
    cellMs: geom.cellMs,
    rings,
  };
  const labelPlan = wheelLabelPlan({
    zoom: camera.zoom,
    step: labelStep,
    spanDays: parseWheelSpanDays(calendar.span),
  });
  const labels = computeWheelLabelLayout({
    plan: labelPlan,
    columnWidth,
    radius: geom.R,
    zoom: camera.zoom,
    primaryGapColumns:
      labelPlan.primaryBoundary === 'week'
        ? (7 * MS_PER_DAY) / columnMs
        : labelPlan.primaryBoundary === 'day'
          ? MS_PER_DAY / columnMs
          : labelPlan.primaryBoundary === 'hour'
            ? MS_PER_HOUR / columnMs
            : labelPlan.primaryBoundary === 'minute'
              ? 60_000 / columnMs
              : 1,
    dayGapColumns: Math.max(1, MS_PER_DAY / columnMs),
    weekGapColumns: Math.max(1, (7 * MS_PER_DAY) / columnMs),
    monthGapColumns: Math.max(1, (28 * MS_PER_DAY) / columnMs),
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
          cullMarginPx: culling.marginPx,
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
function cellMetrics(geom: BendingGeometry, minDrawPx = 0.75, minLabelPx = 6): CellMetrics {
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
    drawLabels: smallest >= minLabelPx,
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
  /** Marginal i px där etiketter fortfarande ritas utanför vyn. */
  cullMarginPx: number;
  centerTime: number;
  columnStartMs: number;
  /** Varannan kolumn får en lodrät skiljelinje genom grafytan. */
  evenColumn: boolean;
}

/** En tidskolumn: veckonummer, skiljelinje, alla dess celler och cellernas siffror. */
function drawColumn(opts: ColumnOptions): RenderedHitBox[] {
  const { ctx, geom, labels, cells, centerTime, columnStartMs, cullMarginPx } = opts;
  const { calThickness, plotThickness, columnMs, cellMs, rings, columnWidth } = geom;
  const ringStep = calThickness / rings;

  const x0 = ((columnStartMs - centerTime) / columnMs) * columnWidth;
  const x1 = x0 + columnWidth;
  const xMid = (x0 + x1) * 0.5;
  const columnEndMs = columnStartMs + columnMs;

  // Etiketterna sitter vid gränsen för sin enhet, inte bara när en kolumn
  // råkar börja exakt på gränsen. Annars tappas t.ex. varje dygnsstart när
  // kolumnen är fem timmar, och varje timme när kolumnen är sju minuter.
  const boundaryAt = (unitMs: number, anchorMs = 0): number | null => {
    const boundary = anchorMs + Math.ceil((columnStartMs - anchorMs) / unitMs) * unitMs;
    return boundary < columnEndMs ? boundary : null;
  };
  const boundaryX = (boundaryMs: number): number =>
    boundaryMs === columnStartMs
      ? xMid
      : x0 + ((boundaryMs - columnStartMs) / columnMs) * columnWidth;

  const boundary = labels.plan.primaryBoundary;
  const primaryBoundaryMs =
    boundary === 'column'
      ? columnStartMs
      : boundary === 'week'
        ? boundaryAt(7 * MS_PER_DAY, WEEK_ANCHOR_MS)
        : boundary === 'day'
          ? boundaryAt(MS_PER_DAY)
          : boundary === 'hour'
            ? boundaryAt(MS_PER_HOUR)
            : boundaryAt(60_000);
  const primaryBoundaryIndex =
    boundary === 'column'
      ? columnStartMs / columnMs
      : boundary === 'week'
        ? (primaryBoundaryMs ?? 0) / (7 * MS_PER_DAY)
        : boundary === 'day'
          ? (primaryBoundaryMs ?? 0) / MS_PER_DAY
          : boundary === 'hour'
            ? (primaryBoundaryMs ?? 0) / MS_PER_HOUR
            : (primaryBoundaryMs ?? 0) / 60_000;
  const primaryStartsWeek = boundary === 'week' || isWeekStart(primaryBoundaryMs ?? columnStartMs);
  const primaryText =
    primaryBoundaryMs === null
      ? null
      : primaryLabelText(labels.plan.primaryUnit, primaryBoundaryMs, primaryStartsWeek);

  if (
    primaryBoundaryMs !== null &&
    primaryText &&
    labels.primaryStride > 0 &&
    Math.round(primaryBoundaryIndex) % labels.primaryStride === 0 &&
    labels.primaryAlpha > 0.02
  ) {
    ctx.font = font(600, labels.primaryFont);
    ctx.fillStyle = 'rgba(161, 161, 170, 0.75)';
    ctx.globalAlpha = labels.primaryAlpha;
    drawCurvedText(
      ctx,
      primaryText,
      boundaryX(primaryBoundaryMs),
      labels.primaryY,
      geom,
      cullMarginPx
    );
    ctx.globalAlpha = 1;
  }

  // Veckodagsraden finns bara när rutorna är minuter. På måndagar får den
  // veckonumret bredvid sig, så att vecka och dag visas tillsammans.
  if (labels.showDay && labels.dayAlpha > 0.02) {
    const dayMs = boundaryAt(MS_PER_DAY);
    if (dayMs !== null) {
      ctx.font = font(600, labels.primaryFont);
      ctx.fillStyle = 'rgba(161, 161, 170, 0.75)';
      ctx.globalAlpha = labels.dayAlpha;
      drawCurvedText(
        ctx,
        dayLabelText(dayMs, isWeekStart(dayMs)),
        boundaryX(dayMs),
        labels.dayY,
        geom,
        cullMarginPx
      );
      ctx.globalAlpha = 1;
    }
  }

  // När primären är veckodag (timrutor i dygnskolumner) får veckonumret en
  // egen rad, eftersom "MÅ 49" inte ryms i varje dygnskolumn.
  if (labels.showWeek && labels.weekAlpha > 0.02) {
    const weekMs = boundaryAt(7 * MS_PER_DAY, WEEK_ANCHOR_MS);
    if (weekMs !== null) {
      ctx.font = font(600, labels.primaryFont);
      ctx.fillStyle = 'rgba(161, 161, 170, 0.75)';
      ctx.globalAlpha = labels.weekAlpha;
      drawCurvedText(
        ctx,
        String(isoWeekNumber(weekMs)),
        boundaryX(weekMs),
        labels.weekY,
        geom,
        cullMarginPx
      );
      ctx.globalAlpha = 1;
    }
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

  drawCellLabels(ctx, cellLabels, xMid, geom, cells.fontSize, cullMarginPx);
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

  if (cells.drawCells && cells.drawLabels) {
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
  if (labels.showMonth) {
    const isMonthStart =
      cellDate.getUTCDate() === 1 &&
      cellDate.getUTCHours() === 0 &&
      cellDate.getUTCMinutes() === 0 &&
      cellDate.getUTCSeconds() === 0;
    if (isMonthStart) {
      const m = cellDate.getUTCMonth();
      ctx.font = font(600, labels.monthFont);
      ctx.fillStyle = 'rgba(212, 212, 216, 0.82)';
      drawCurvedText(ctx, MONTHS_SV[m], xMid, labels.monthY, geom, opts.cullMarginPx);

      if (m === 0 && labels.showYear) {
        ctx.font = font(700, labels.yearFont);
        ctx.fillStyle = 'rgba(228, 228, 231, 0.9)';
        drawCurvedText(
          ctx,
          String(cellDate.getUTCFullYear()),
          xMid,
          labels.yearY,
          geom,
          opts.cullMarginPx
        );
      }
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
  // Börja strax utanför månadsnamnen (eller vecko-/primärraden när de inte
  // visas) så att markören inte skär genom etiketterna.
  const labelOuterY = labels.showMonth
    ? labels.monthY + labels.monthFont * 0.5
    : labels.showDay
      ? labels.dayY + labels.primaryFont * 0.5
      : labels.showWeek
        ? labels.weekY + labels.primaryFont * 0.5
        : labels.primaryY + labels.primaryFont * 0.5;
  const cursorInnerY = Math.max(-20, labelOuterY + 2);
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

import type { CalendarSpec, ColumnSpanUnit } from '../core/schema';
import { MS_PER_DAY, MS_PER_HOUR } from '../core/datetime';
import { clamp } from '../core/math';
import { baseColumnStep, dominantColumnStep } from './columnScale';
import { wheelLabelPlan } from './labelPlan';

export { MS_PER_DAY, MS_PER_HOUR };

export interface WheelCamera {
  zoom: number; // 1.0 = slutet 360° årshjul (k=1), >= 3.2 = helt uträtad tidslinje (k=0)
}

export interface BendingGeometry {
  isPolar: boolean;
  width: number;
  height: number;
  zoom: number;
  curvature: number; // k i [0, 1]
  pixelsPerDay: number;
  calThickness: number; // Höjd/tjocklek för kalenderringarna
  plotThickness: number; // Höjd/tjocklek för det yttre GoG-spåret
  columnMs: number; // Tid per kolumn (vecka, dag eller timme)
  cellMs: number; // Tid per ruta (kolumnens tid delat på antal ringar)
  /** Cellstorlek för databuckets; grövre än cellMs när perioden är stor. */
  dataCellMs: number;
  /** Kalenderkolumnens rutenhet som gäller vid den här zoomen. */
  columnUnit: ColumnSpanUnit;
  rings: number; // Antal ringar i kalenderbandet
  columnWidth: number; // Kolumnens bredd i pixlar (lika stor som en ringhöjd)
  referenceColumnWidth: number; // Veckans cellbredd vid zoom 1 (normalstor ruta)
  columnsAround: number; // Antal kolumner runt hela hjulet
  /** Hjulets rotation i radianer; flyttar brytningen/gapet. */
  rotation: number;
  /** Öppningens bredd vid full krökning, i radianer (0 = bara den naturliga sömmen). */
  breakGap: number;
  /** Kameravinkel vid denna zoom (0–360°); 0 = kameran rakt ovanifrån. */
  cameraAngle: number;
  /** Kameravinkeln i radianer; roterar hela vyn medurs. */
  cameraRotation: number;
  /** Kalenderbandets mitt i den oroterade geometrin. */
  viewCenter: ScreenPoint;
  /** Kamerans plats på skärmen: bandets mitt efter kamerarörelsen. */
  viewAnchor: ScreenPoint;
  /** Tidspanorering i lokala pixlar; läggs på x i projektionen. */
  panOffset: number;
  Xc: number;
  Yc: number;
  kappa: number;
  R: number;
  cx: number;
  cy: number;
}

export interface CalendarLayout {
  columnMs: number;
  cellMs: number;
  rings: number;
}

export interface ScreenPoint {
  sx: number;
  sy: number;
}

export interface LocalCoords {
  x: number; // pixlar längs bågen från centerTime (0 = mitt i fönstret)
  y: number; // pixlar radiellt utåt / uppåt från söndagsringen
}

export const WHEEL_SPAN_DAYS = 368; // 52 veckor + ~0.5 veckas årsskarv
export const COLUMNS_AROUND_WEEK = WHEEL_SPAN_DAYS / 7;
export const MIN_ZOOM = 1.0;
export const MAX_ZOOM = 4.5;
const UNROLL_START_ZOOM = 1.05;
const UNROLL_END_ZOOM = 2.4;

const SPAN_UNIT_DAYS: Record<string, number> = {
  min: 1 / 1440,
  m: 1 / 1440,
  h: 1 / 24,
  d: 1,
  w: 7,
  mo: 30,
  y: WHEEL_SPAN_DAYS,
};

/** Tolkning av hjulets period, t.ex. "1y", "6mo", "1w", "1d" eller "12h". */
export function parseWheelSpanDays(span: string | undefined): number {
  if (!span) return WHEEL_SPAN_DAYS;
  const match = span.trim().match(/^(\d+(?:\.\d+)?)\s*(min|mo|m|h|d|w|y)$/i);
  if (!match) return WHEEL_SPAN_DAYS;

  const amount = Number(match[1]);
  const days = amount * SPAN_UNIT_DAYS[match[2].toLowerCase()];
  return Number.isFinite(days) && days > 0 ? days : WHEEL_SPAN_DAYS;
}

/** Ungefärligt tak för hur många databuckets ett hjul får bygga. */
const DATA_CELL_BUDGET = 50_000;

/** Hjälpbuckets som är jämna nog att gruppera data i. */
const NICE_DATA_CELLS_MS = [
  1_000, 2_000, 5_000, 10_000, 15_000, 30_000, 60_000, 120_000, 300_000, 600_000, 900_000,
  1_800_000, 3_600_000, 7_200_000, 10_800_000, 21_600_000, 43_200_000, 86_400_000, 172_800_000,
  259_200_000, 432_000_000, 604_800_000, 1_209_600_000, 2_592_000_000, 7_776_000_000,
  31_536_000_000,
];

/**
 * Databuckets får inte bli fler än att indexeringen ryms. Särskilt viktigt
 * för sekund- och minutkolumner över en lång period, där långa intervall
 * annars skulle kopieras till miljontals celler.
 */
export function resolveDataCellMs(cellMs: number, calendar: CalendarSpec): number {
  const spanMs = parseWheelSpanDays(calendar.span) * MS_PER_DAY;
  const minimum = spanMs / DATA_CELL_BUDGET;
  if (minimum <= cellMs) return cellMs;
  return (
    NICE_DATA_CELLS_MS.find((candidate) => candidate >= minimum) ??
    Math.ceil(minimum / MS_PER_DAY) * MS_PER_DAY
  );
}

/** Startkolumnens layout, eller den dominerande kolumnen vid en zoomnivå. */
export function getCalendarLayout(
  calendar: CalendarSpec = { columnUnit: 'week' },
  zoom?: number
): CalendarLayout {
  const step = zoom === undefined ? baseColumnStep(calendar) : dominantColumnStep(calendar, zoom);
  return { columnMs: step.columnMs, cellMs: step.cellMs, rings: step.rings };
}

/**
 * Hur mycket tid (ms) en horisontell scroll-/dragrörelse motsvarar.
 * Mappningen går via `pixelsPerDay` (som beror på zoomnivån), men dämpas när
 * cellerna är mindre än en normal veckocell. Då panorerar man inte genom
 * massor av timmar/dygn på en enda scrollrörelse.
 */
export function computeTimeScrollDeltaMs(deltaPixels: number, geom: BendingGeometry): number {
  const raw = (deltaPixels / geom.pixelsPerDay) * MS_PER_DAY;
  const cellScale = Math.min(1, geom.columnWidth / geom.referenceColumnWidth);
  return raw * cellScale;
}

/**
 * Zoomsteg från mushjulet, anpassat efter zoomnivån:
 * - steget blir mindre (finare) ju längre in man är
 * - större scroll-delta ger större steg
 * - positiva deltaY (scroll ner) zoomar ut, negativa zoomar in
 */
export function computeWheelZoomTarget(currentZoom: number, deltaY: number): number {
  if (!Number.isFinite(deltaY) || deltaY === 0) return currentZoom;

  const direction = deltaY < 0 ? 1 : -1;
  const notches = clamp(Math.abs(deltaY) / 100, 0.35, 2.5);
  const step = 0.12 / Math.sqrt(Math.max(1, currentZoom));

  return clamp(currentZoom + direction * notches * step, MIN_ZOOM, MAX_ZOOM);
}

/** Vinkel vid en zoomnivå; keyframes interpoleras och kläms vid ändarna. */
function resolveAngleKeyframes(
  keyframes: CalendarSpec['breakAngleByZoom'],
  zoom: number,
  fallback: number
): number {
  const sorted = [...(keyframes ?? [])]
    .filter((keyframe) => Number.isFinite(keyframe.zoom) && Number.isFinite(keyframe.angle))
    .sort((a, b) => a.zoom - b.zoom);

  if (sorted.length === 0) return fallback;
  if (zoom <= sorted[0].zoom) return sorted[0].angle;

  const last = sorted[sorted.length - 1];
  if (zoom >= last.zoom) return last.angle;

  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1];
    const b = sorted[i];
    if (zoom > b.zoom) continue;

    const span = b.zoom - a.zoom;
    if (span <= 1e-9) return b.angle;
    const t = (zoom - a.zoom) / span;
    // Gå kortaste vägen runt 360°, så att 350° → 10° blir 0° och inte 180°.
    let delta = ((b.angle - a.angle + 540) % 360) - 180;
    // Exakt ett halvt varv är båda vägarna lika korta; välj framåt.
    if (delta === -180) delta = 180;
    return (a.angle + delta * t + 360) % 360;
  }

  return last.angle;
}

/** Brytningsvinkel vid en zoomnivå (standard 180° = nederst). */
export function resolveBreakAngle(calendar: CalendarSpec, zoom: number): number {
  return resolveAngleKeyframes(calendar.breakAngleByZoom, zoom, calendar.breakAngle ?? 180);
}

/**
 * Kameravinkel vid en zoomnivå: var kameran står runt hjulet.
 * 0° = ovanifrån, 90° = till höger (veckorna går nedåt i bild), 180° =
 * nederst, 270° = vänster. Tiden panorerar så att kameran ser en fjärdedels
 * period framåt vid 90°.
 */
export function resolveCameraAngle(calendar: CalendarSpec, zoom: number): number {
  return resolveAngleKeyframes(calendar.cameraAngleByZoom, zoom, 0);
}

export function computeCurvature(
  zoom: number,
  unrollStart = UNROLL_START_ZOOM,
  unrollEnd = UNROLL_END_ZOOM
): number {
  const start = Math.max(MIN_ZOOM, Math.min(unrollStart, unrollEnd));
  const end = Math.max(start + 1e-3, Math.max(unrollStart, unrollEnd));
  if (zoom <= start) return 1;
  if (zoom >= end) return 0;
  const t = (zoom - start) / (end - start);
  return 1 - t * t * (3 - 2 * t);
}

/** Avstånd från vyns mitt till kanten i en viss riktning (radianer). */
function edgeDistance(width: number, height: number, angle: number): number {
  const originX = width / 2;
  const originY = height / 2;
  const dx = Math.sin(angle);
  const dy = -Math.cos(angle);
  const tx = dx > 1e-9 ? (width - originX) / dx : dx < -1e-9 ? -originX / dx : Infinity;
  const ty = dy > 1e-9 ? (height - originY) / dy : dy < -1e-9 ? -originY / dy : Infinity;
  return Math.min(tx, ty);
}

/**
 * Kamerans plats på skärmen: etiketter, kalenderband och grafspår bildar
 * tillsammans en enhet som centreras i vyn. Grafspåret ligger på kamerans sida
 * om bandet, så bandet flyttas åt motsatt håll och hela ytan används i stället
 * för att bara den ena halvan fylls.
 */
function cameraAnchor(
  viewCenter: ScreenPoint,
  width: number,
  height: number,
  plotThickness: number,
  labelReserve: number,
  rotation: number,
  cameraRotation: number,
  blend: number,
  cameraEffect: number
): ScreenPoint {
  if (cameraRotation === 0 || blend <= 0) return viewCenter;

  const origin = { sx: width / 2, sy: height / 2 };
  const angle = rotation + cameraRotation;
  const dir = { sx: Math.sin(angle), sy: -Math.cos(angle) };
  // Etiketterna sitter på bandets motsatta sida om grafen. Blockets mitt
  // ligger därför (graf − etiketter) / 2 från bandets mitt räknat.
  const offset = (plotThickness - labelReserve) * 0.5;
  const t = blend * cameraEffect;
  return {
    sx: viewCenter.sx + (origin.sx - dir.sx * offset - viewCenter.sx) * t,
    sy: viewCenter.sy + (origin.sy - dir.sy * offset - viewCenter.sy) * t,
  };
}

export function getBendingGeometry(
  width: number,
  height: number,
  camera: WheelCamera,
  calendar: CalendarSpec = { columnUnit: 'week' }
): BendingGeometry {
  const zoom = clamp(camera.zoom, MIN_ZOOM, MAX_ZOOM);
  const baseOuter = Math.min(width, height) * 0.48;
  const k = computeCurvature(zoom, calendar.unrollStart, calendar.unrollEnd);
  const columnStep = dominantColumnStep(calendar, zoom);
  const { columnMs, cellMs, rings, unit: columnUnit } = columnStep;
  const dataCellMs = resolveDataCellMs(cellMs, calendar);

  // Hjulet visar den valda perioden (standard ett år). Antalet kolumner runt
  // cirkeln blir period / kolumnlängd (veckor, dygn eller timmar).
  const columnDays = columnMs / MS_PER_DAY;
  const spanDays = parseWheelSpanDays(calendar.span);
  const columnsAround = Math.max(2, spanDays / columnDays);
  const weekColumnWidth = baseOuter * 0.04; // veckans cellbredd vid zoom 1
  const baseColumnWidth = weekColumnWidth * (COLUMNS_AROUND_WEEK / columnsAround);

  // Vid maxzoom ska alla kolumnenheter vara minst MAX_ZOOM gånger större än vid
  // zoom 1, så att zoomningen både magnifierar och böjer ut hjulet. Korta
  // perioder har redan breda kolumner och får då en egen, större målbredd.
  const targetColumnWidth = Math.max(weekColumnWidth * MAX_ZOOM, baseColumnWidth * MAX_ZOOM);
  const zoomExponent = Math.log(targetColumnWidth / baseColumnWidth) / Math.log(MAX_ZOOM);

  let columnWidth = baseColumnWidth * Math.pow(zoom, zoomExponent);

  // Etikettområdet innanför bandet behöver bara den plats som de aktuella
  // raderna (vecka/dag/timme, månad, år) faktiskt tar. Korta perioder slipper
  // därför reservera för månad och år, och hjulet får mer plats.
  const labelReserve = wheelLabelPlan({ zoom, step: columnStep, spanDays }).reserve;
  const availableBandThickness = height * 0.96 - labelReserve;
  // Många rutor (t.ex. 24 timmar eller 60 minuter) får mindre rutor, så att
  // kalenderbandet ryms. Veckans 7 ringar och färre påverkas inte.
  if (rings > 7) {
    const maxWidth = Math.max(4, (availableBandThickness * 0.78) / rings);
    columnWidth = Math.min(columnWidth, maxWidth);
  }

  // Cellerna ska vara kvadratiska även när man zoomar: ringhöjden följer
  // kolumnbredden, så tidszoomen gör rutorna större både på bredden och höjden.
  // Grafen (GoG-spåret) får sedan den yta som blir kvar.
  const ringHeight = columnWidth;
  const calThickness = rings * ringHeight;

  // Kameran kopplas in i takt med att hjulet rätas ut (blend 0 vid zoom 1,
  // 1 när det är helt uträtat). Då står hjulet stilla centrerat vid zoom 1 och
  // kameran glider mjukt ut till vald sida utan hopp.
  const cameraAngle = resolveCameraAngle(calendar, zoom);
  const cameraBlend = 1 - k;
  const effectiveCameraAngle = cameraAngle * cameraBlend;
  const cameraRotation = (effectiveCameraAngle * Math.PI) / 180;

  // Brytningen definieras som gapets mitt, i grader medurs från toppen.
  // Standard 180° = nederst. breakAngleByZoom interpoleras per zoomnivå.
  const breakAngle = resolveBreakAngle(calendar, zoom);
  const rotation = ((breakAngle - 180) * Math.PI) / 180;
  // Öppningen klipper bort en sektor ur hjulet. Hjulets geometri behålls, så
  // resten av hjulet varken krymper eller flyttas när gapet ändras.
  const breakGap = (Math.min(180, Math.max(0, calendar.breakGap ?? 0)) * Math.PI) / 180;
  const cameraEffect = Math.min(1, Math.abs(effectiveCameraAngle) / (Math.PI / 2));

  // När hjulet rätas ut (k -> 0) växer grafen till nästan hela skärmhöjden.
  // Vikten följer uträtningen direkt, så ytan fylls successivt i stället för
  // att hoppa till i slutet av zoomintervallet. Nedtill reserveras plats för
  // vecko-, månads- och årtalsetiketterna som sitter innanför kalenderbandet.
  const basePlotThickness = baseOuter * 0.34 * Math.pow(zoom, 0.25);
  const fillWeight = 1 - k;
  const margin = Math.min(width, height) * 0.02;
  // När kameran står åt sidan ligger grafspåret längs skärmens bredd. Då får
  // det växa ända ut till kanten (etiketterna räknas bort på andra sidan),
  // i stället för att bara fylla den halva som bandet inte tar.
  const plotBaseAngle = k < 1e-6 ? 0 : rotation;
  const plotAngle = plotBaseAngle + cameraRotation;
  const plotEdge =
    cameraRotation === 0
      ? height / 2
      : Math.min(
          edgeDistance(width, height, plotAngle),
          edgeDistance(width, height, plotAngle + Math.PI)
        );
  const plotBudget = Math.max(0, 2 * (plotEdge - margin) - labelReserve);
  const availablePlot =
    availableBandThickness + (plotBudget - availableBandThickness) * cameraBlend * cameraEffect;
  const desiredPlotThickness =
    basePlotThickness + fillWeight * Math.max(0, availablePlot - calThickness - basePlotThickness);
  // Kalenderbandet kan aldrig bli tunnare än sina kvadratiska rutor; när det
  // fyller nästan hela ytan får grafspåret nöja sig med resten.
  const rawPlotThickness = Math.max(
    0,
    Math.min(desiredPlotThickness, availablePlot - calThickness)
  );
  const plotThickness = rawPlotThickness;

  // Begränsa båglängden så att hjulet inte växer ur bild vid mellanzoom.
  // Veckoläget behåller sin nuvarande geometri; finare kolumner hålls nära årscirkeln.
  const arcCap =
    columnMs === 7 * MS_PER_DAY
      ? COLUMNS_AROUND_WEEK * targetColumnWidth
      : COLUMNS_AROUND_WEEK * weekColumnWidth * 2;
  const spanArcLength = Math.min(columnsAround * columnWidth, arcCap);
  const pixelsPerDay = (columnWidth / columnMs) * MS_PER_DAY;
  const panOffset = -(effectiveCameraAngle / 360) * spanArcLength;

  const kappa = (2 * Math.PI * k) / spanArcLength;
  const Xc = width * 0.5;

  // Bandets överkant placeras direkt (Yc - band = top). Så länge hjulet får
  // plats sitter det centrerat; när det vuxit förbi skärmen låser vi överkanten
  // strax under skärmkanten i stället för att klippa grafen.
  const bandThickness = calThickness + plotThickness;
  const wheelRadius = kappa > 1e-6 ? 1 / kappa : Infinity;
  const bandTop = Math.max(height * 0.02, height * 0.5 - (wheelRadius + bandThickness));
  const Yc = bandTop + bandThickness;

  if (kappa < 1e-6) {
    return {
      isPolar: false,
      width,
      height,
      zoom,
      curvature: 0,
      pixelsPerDay,
      calThickness,
      plotThickness,
      columnMs,
      cellMs,
      dataCellMs,
      columnUnit,
      rings,
      columnWidth,
      referenceColumnWidth: weekColumnWidth,
      columnsAround,
      rotation: 0,
      breakGap,
      cameraAngle,
      cameraRotation,
      viewCenter: { sx: Xc, sy: Yc - calThickness / 2 },
      viewAnchor: cameraAnchor(
        { sx: Xc, sy: Yc - calThickness / 2 },
        width,
        height,
        plotThickness,
        labelReserve,
        0,
        cameraRotation,
        cameraBlend,
        cameraEffect
      ),
      panOffset,
      Xc,
      Yc,
      kappa: 0,
      R: Infinity,
      cx: Xc,
      cy: Infinity,
    };
  }

  const R = 1 / kappa;
  const cx = Xc;
  const cy = Yc + R;
  const viewRadius = R + calThickness / 2;
  const viewCenter = {
    sx: cx + viewRadius * Math.sin(rotation),
    sy: cy - viewRadius * Math.cos(rotation),
  };
  return {
    isPolar: true,
    width,
    height,
    zoom,
    curvature: k,
    pixelsPerDay,
    calThickness,
    plotThickness,
    columnMs,
    cellMs,
    dataCellMs,
    columnUnit,
    rings,
    columnWidth,
    referenceColumnWidth: weekColumnWidth,
    columnsAround,
    rotation,
    breakGap,
    cameraAngle,
    cameraRotation,
    viewCenter,
    viewAnchor: cameraAnchor(
      viewCenter,
      width,
      height,
      plotThickness,
      labelReserve,
      rotation,
      cameraRotation,
      cameraBlend,
      cameraEffect
    ),
    panOffset,
    Xc,
    Yc,
    kappa,
    R,
    cx,
    cy,
  };
}

export function projectPoint(x: number, y: number, geom: BendingGeometry): ScreenPoint {
  const localX = x + geom.panOffset;
  if (!geom.isPolar) {
    return {
      sx: geom.Xc + localX,
      sy: geom.Yc - y,
    };
  }

  const angle = geom.kappa * localX + geom.rotation;
  const radius = geom.R + y;
  return {
    sx: geom.cx + radius * Math.sin(angle),
    sy: geom.cy - radius * Math.cos(angle),
  };
}

export function toCanvasAngle(x: number, geom: BendingGeometry): number {
  if (!geom.isPolar) return 0;
  return geom.kappa * (x + geom.panOffset) - Math.PI / 2 + geom.rotation;
}

/** Lokal x där vyens mitt ligger; 0 utan kameravinkel. */
export function viewCenterX(geom: BendingGeometry): number {
  return -geom.panOffset;
}

/**
 * Roterar en skärmpunkt med kameravyn (medurs kring viewAnchor).
 * inverse = true tar tillbaka en pekarposition till den oroterade geometrin.
 */
export function rotateScreenPoint(
  point: ScreenPoint,
  geom: BendingGeometry,
  inverse = false
): ScreenPoint {
  if (geom.cameraRotation === 0) return point;
  const angle = inverse ? -geom.cameraRotation : geom.cameraRotation;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const origin = inverse ? geom.viewAnchor : geom.viewCenter;
  const target = inverse ? geom.viewCenter : geom.viewAnchor;
  const dx = point.sx - origin.sx;
  const dy = point.sy - origin.sy;
  return {
    sx: target.sx + dx * cos - dy * sin,
    sy: target.sy + dx * sin + dy * cos,
  };
}

export function unprojectPoint(
  sx: number,
  sy: number,
  geom: BendingGeometry,
  clampAngle = false
): LocalCoords | null {
  if (!geom.isPolar) {
    return {
      x: sx - geom.Xc - geom.panOffset,
      y: geom.Yc - sy,
    };
  }

  const dx = sx - geom.cx;
  const dy = geom.cy - sy;
  const r = Math.hypot(dx, dy);
  let theta = Math.atan2(dx, dy) - geom.rotation;
  theta = Math.atan2(Math.sin(theta), Math.cos(theta));

  const maxTheta = Math.PI * geom.curvature - (geom.breakGap * geom.curvature) / 2;
  if (Math.abs(theta) > maxTheta + 0.05) {
    if (!clampAngle) return null;
    theta = Math.max(-maxTheta, Math.min(maxTheta, theta));
  }

  return {
    x: theta / geom.kappa - geom.panOffset,
    y: r - geom.R,
  };
}

export function computeDragDeltaDays(
  sx0: number,
  sy0: number,
  sx1: number,
  sy1: number,
  geom: BendingGeometry
): number {
  if (!geom.isPolar) {
    return -(sx1 - sx0) / geom.pixelsPerDay;
  }

  const theta0 = Math.atan2(sx0 - geom.cx, geom.cy - sy0);
  const theta1 = Math.atan2(sx1 - geom.cx, geom.cy - sy1);
  let dTheta = theta1 - theta0;
  if (dTheta > Math.PI) dTheta -= 2 * Math.PI;
  if (dTheta < -Math.PI) dTheta += 2 * Math.PI;

  const dx = dTheta / geom.kappa;
  return -dx / geom.pixelsPerDay;
}

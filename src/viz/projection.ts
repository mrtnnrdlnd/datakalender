import type { CalendarSpec } from '../core/schema';

export interface WheelCamera {
  zoom: number; // 1.0 = slutet 360° årshjul (k=1), >= 3.2 = helt uträtad tidslinje (k=0)
}

export interface BendingGeometry {
  isPolar: boolean;
  width: number;
  height: number;
  zoom: number;
  curvature: number;      // k i [0, 1]
  pixelsPerDay: number;
  calThickness: number;   // Höjd/tjocklek för kalenderringarna
  plotThickness: number;  // Höjd/tjocklek för det yttre GoG-spåret
  columnMs: number;       // Tid per kolumn (vecka, dag eller timme)
  cellMs: number;         // Tid per ruta (kolumnens tid delat på antal ringar)
  rings: number;          // Antal ringar i kalenderbandet
  columnWidth: number;    // Kolumnens bredd i pixlar (lika stor som en ringhöjd)
  referenceColumnWidth: number; // Veckans cellbredd vid zoom 1 (normalstor ruta)
  columnsAround: number;  // Antal kolumner runt hela hjulet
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

export const MS_PER_HOUR = 3_600_000;
export const MS_PER_DAY = 86_400_000;
export const WHEEL_SPAN_DAYS = 368; // 52 veckor + ~0.5 veckas årsskarv
export const COLUMNS_AROUND_WEEK = WHEEL_SPAN_DAYS / 7;
export const MIN_ZOOM = 1.0;
export const MAX_ZOOM = 4.5;
const UNROLL_START_ZOOM = 1.05;
const UNROLL_END_ZOOM = 2.4;

/** Vecka = 7 dygnsringar, dag och timme = 1 ring (rutan är hela dygnet/timmen). */
export function getCalendarLayout(calendar: CalendarSpec = { columnUnit: 'week' }): CalendarLayout {
  switch (calendar.columnUnit) {
    case 'day':
      return { columnMs: MS_PER_DAY, cellMs: MS_PER_DAY, rings: 1 };
    case 'hour':
      return { columnMs: MS_PER_HOUR, cellMs: MS_PER_HOUR, rings: 1 };
    case 'week':
    default:
      return { columnMs: 7 * MS_PER_DAY, cellMs: MS_PER_DAY, rings: 7 };
  }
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
  const notches = Math.max(0.35, Math.min(2.5, Math.abs(deltaY) / 100));
  const step = 0.12 / Math.sqrt(Math.max(1, currentZoom));

  return Math.max(
    MIN_ZOOM,
    Math.min(MAX_ZOOM, currentZoom + direction * notches * step)
  );
}

export function computeCurvature(zoom: number): number {
  if (zoom <= UNROLL_START_ZOOM) return 1;
  if (zoom >= UNROLL_END_ZOOM) return 0;
  const t = (zoom - UNROLL_START_ZOOM) / (UNROLL_END_ZOOM - UNROLL_START_ZOOM);
  return 1 - t * t * (3 - 2 * t);
}

export function getBendingGeometry(
  width: number,
  height: number,
  camera: WheelCamera,
  calendar: CalendarSpec = { columnUnit: 'week' }
): BendingGeometry {
  const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, camera.zoom));
  const baseOuter = Math.min(width, height) * 0.48;
  const k = computeCurvature(zoom);
  const { columnMs, cellMs, rings } = getCalendarLayout(calendar);

  // Hjulet ska alltid visa ett helt år när det är utzoomat. Antalet kolumner runt
  // cirkeln blir därför år / kolumnlängd (veckor, dygn eller timmar).
  const columnDays = columnMs / MS_PER_DAY;
  const columnsAround = WHEEL_SPAN_DAYS / columnDays;
  const weekColumnWidth = baseOuter * 0.04; // veckans cellbredd vid zoom 1
  const baseColumnWidth = weekColumnWidth * (COLUMNS_AROUND_WEEK / columnsAround);

  // Vid maxzoom ska alla kolumnenheter vara MAX_ZOOM gånger större än vid zoom 1,
  // så att zoomningen både magnifierar och böjer ut hjulet.
  const targetColumnWidth = weekColumnWidth * MAX_ZOOM;
  const zoomExponent = Math.log(targetColumnWidth / baseColumnWidth) / Math.log(MAX_ZOOM);

  const columnWidth = baseColumnWidth * Math.pow(zoom, zoomExponent);

  // Cellerna ska vara kvadratiska även när man zoomar: ringhöjden följer
  // kolumnbredden, så tidszoomen gör rutorna större både på bredden och höjden.
  // Grafen (GoG-spåret) får sedan den yta som blir kvar.
  const ringHeight = columnWidth;
  const calThickness = rings * ringHeight;

  // När hjulet rätas ut (k -> 0) växer grafen till nästan hela skärmhöjden.
  // Vikten följer uträtningen direkt, så ytan fylls successivt i stället för
  // att hoppa till i slutet av zoomintervallet. Nedtill reserveras plats för
  // vecko-, månads- och årtalsetiketterna som sitter innanför kalenderbandet.
  const labelReserve = 112;
  const basePlotThickness = baseOuter * 0.34 * Math.pow(zoom, 0.25);
  const availableBandThickness = height * 0.96 - labelReserve;
  const fillWeight = 1 - k;
  const desiredPlotThickness =
    basePlotThickness +
    fillWeight * Math.max(0, availableBandThickness - calThickness - basePlotThickness);
  // Kalenderbandet kan aldrig bli tunnare än sina kvadratiska rutor; när det
  // fyller nästan hela ytan får grafspåret nöja sig med resten.
  const plotThickness = Math.max(
    0,
    Math.min(desiredPlotThickness, availableBandThickness - calThickness)
  );

  // Begränsa båglängden så att hjulet inte växer ur bild vid mellanzoom.
  // Veckoläget behåller sin nuvarande geometri; dygn/timmar hålls kvar nära årscirkeln.
  const arcCap =
    calendar.columnUnit === 'week'
      ? COLUMNS_AROUND_WEEK * targetColumnWidth
      : COLUMNS_AROUND_WEEK * weekColumnWidth * 2;
  const yearArcLength = Math.min(columnsAround * columnWidth, arcCap);
  const pixelsPerDay = (columnWidth / columnMs) * MS_PER_DAY;

  const kappa = (2 * Math.PI * k) / yearArcLength;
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
      rings,
      columnWidth,
      referenceColumnWidth: weekColumnWidth,
      columnsAround,
      Xc,
      Yc,
      kappa: 0,
      R: Infinity,
      cx: Xc,
      cy: Infinity,
    };
  }

  const R = 1 / kappa;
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
    rings,
    columnWidth,
    referenceColumnWidth: weekColumnWidth,
    columnsAround,
    Xc,
    Yc,
    kappa,
    R,
    cx: Xc,
    cy: Yc + R,
  };
}

export function projectPoint(x: number, y: number, geom: BendingGeometry): ScreenPoint {
  if (!geom.isPolar) {
    return {
      sx: geom.Xc + x,
      sy: geom.Yc - y,
    };
  }

  const kx = geom.kappa * x;
  if (Math.abs(kx) < 1e-4) {
    const sinOverK = x * (1 - (kx * kx) / 6);
    const oneMinusCosOverK = 0.5 * geom.kappa * x * x;
    return {
      sx: geom.Xc + sinOverK + y * Math.sin(kx),
      sy: geom.Yc + oneMinusCosOverK - y * Math.cos(kx),
    };
  }

  const radius = geom.R + y;
  return {
    sx: geom.cx + radius * Math.sin(kx),
    sy: geom.cy - radius * Math.cos(kx),
  };
}

export function toCanvasAngle(x: number, geom: BendingGeometry): number {
  if (!geom.isPolar) return 0;
  return geom.kappa * x - Math.PI / 2;
}

export function unprojectPoint(
  sx: number,
  sy: number,
  geom: BendingGeometry,
  clampAngle = false
): LocalCoords | null {
  if (!geom.isPolar) {
    return {
      x: sx - geom.Xc,
      y: geom.Yc - sy,
    };
  }

  const dx = sx - geom.cx;
  const dy = geom.cy - sy;
  const r = Math.hypot(dx, dy);
  let theta = Math.atan2(dx, dy);

  const maxTheta = Math.PI * geom.curvature;
  if (Math.abs(theta) > maxTheta + 0.05) {
    if (!clampAngle) return null;
    theta = Math.max(-maxTheta, Math.min(maxTheta, theta));
  }

  return {
    x: theta / geom.kappa,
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

export function computeZoomCenterTime(
  centerTime: number,
  currentZoom: number,
  nextZoom: number,
  sx: number,
  sy: number,
  width: number,
  height: number,
  msPerDay = 86_400_000,
  calendar: CalendarSpec = { columnUnit: 'week' }
): number {
  if (nextZoom <= currentZoom) {
    return centerTime;
  }

  const geom0 = getBendingGeometry(width, height, { zoom: currentZoom }, calendar);
  const geom1 = getBendingGeometry(width, height, { zoom: nextZoom }, calendar);
  const local0 = unprojectPoint(sx, sy, geom0, false);

  if (!local0 || local0.y < -16 || local0.y > geom0.calThickness + geom0.plotThickness + 24) {
    return centerTime;
  }

  // Några pixlar från mitten är fortfarande samma kolumn; då ska varken hjulet
  // vridas eller tidsaxeln panera när man zoomar.
  if (Math.abs(local0.x) < 8) return centerTime;

  if (!geom0.isPolar && !geom1.isPolar) {
    const local1 = unprojectPoint(sx, sy, geom1, false);
    if (!local1) return centerTime;
    const cursorTime = centerTime + (local0.x / geom0.pixelsPerDay) * msPerDay;
    return cursorTime - (local1.x / geom1.pixelsPerDay) * msPerDay;
  }

  const targetOffsetDays = local0.x / geom0.pixelsPerDay;
  const zoomDeltaRatio = Math.max(0, (nextZoom - currentZoom) / Math.max(1, currentZoom));
  const pull = Math.min(0.22, zoomDeltaRatio * 0.95);
  const deltaDays = Math.max(-10, Math.min(10, targetOffsetDays * pull));

  return centerTime + deltaDays * msPerDay;
}

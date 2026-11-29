import { DAY_MS } from '../../core/time';

/**
 * Grammar-of-Graphics projection layer.
 *
 * Data coordinates are `(x, y)` in pixels: `x` is a time offset from the view
 * centre and `y` is a height above the baseline. The projection bends this
 * plane into a ring as `k` grows from 0 (flat timeline + week calendar) to 1
 * (closed year wheel). At `k = 1` one year's width equals the circumference:
 *
 *   W_year = 365.25 * pixelsPerDay = 2 * PI * R
 *
 * The graph lives above the baseline (`y >= 0`); the calendar lives below it
 * (`y < 0`) and therefore becomes the wheel's inner ring when the circle
 * closes. Both share the same time axis, scales and projection.
 */

export const YEAR_DAYS = 365.25;
export const TAU = Math.PI * 2;
export const FLAT_EPSILON = 1e-4;
export const MAX_PIXELS_PER_DAY = 2000;
export const CALENDAR_ROWS = 7;
export const MIN_PERIOD_DAYS = 1;
export const MAX_PERIOD_DAYS = 10;
/** Extra days rendered outside the viewport so cells and series do not pop in. */
export const SCENE_OVERSCAN_DAYS = 35;

const FLAT_TOP_RATIO = 0.09;
const FLAT_BOTTOM_RATIO = 0.045;
const CALENDAR_SHARE = 0.44;
const CALENDAR_HEADER = 18;
const CALENDAR_GUTTER = 26;
const MIN_CELL = 6;
const MIN_PLOT_RATIO = 0.12;
const MIN_PLOT_PIXELS = 90;
const WHEEL_OUTER_RATIO = 0.4;
const WHEEL_GRAPH_RING_RATIO = 0.27;
const WHEEL_CALENDAR_RING_RATIO = 0.31;
const WHEEL_CENTER_RATIO = 0.52;

export function smoothstep(value: number): number {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
}

/** The calendar period is a whole number of days from 1 (daily) to 10. */
export function clampPeriodDays(days: number): number {
  return Math.min(MAX_PERIOD_DAYS, Math.max(MIN_PERIOD_DAYS, Math.round(days)));
}

export interface WheelGeometry {
  /** Zoom at which the closed wheel exactly fits the viewport. */
  wheelPixelsPerDay: number;
  /** Radius of the baseline between graph and calendar. */
  wheelInnerRadius: number;
  /** Outer radius of the graph ring. */
  wheelOuterRadius: number;
  /** Radial thickness of the inner calendar ring. */
  wheelCalendarHeight: number;
  /** Radial thickness of the outer graph ring. */
  wheelPlotHeight: number;
  /** Vertical centre of the closed wheel. */
  wheelCenterY: number;
}

/** Geometry that does not depend on the current zoom or centre. */
export function wheelGeometry(width: number, height: number): WheelGeometry {
  const w = Math.max(width, 1);
  const h = Math.max(height, 1);
  const shortest = Math.min(w, h);
  const outer = Math.max(shortest * WHEEL_OUTER_RATIO, 40);
  const graphRing = outer * WHEEL_GRAPH_RING_RATIO;
  const calendarRing = outer * WHEEL_CALENDAR_RING_RATIO;
  const inner = outer - graphRing;
  return {
    wheelInnerRadius: inner,
    wheelOuterRadius: outer,
    wheelCalendarHeight: calendarRing,
    wheelPlotHeight: graphRing,
    wheelCenterY: h * WHEEL_CENTER_RATIO,
    wheelPixelsPerDay: (TAU * inner) / YEAR_DAYS,
  };
}

export interface FlatGeometry {
  topMargin: number;
  bottomMargin: number;
  availableHeight: number;
  weekWidth: number;
  cell: number;
  header: number;
  calendarHeight: number;
  baselineY: number;
  plotHeight: number;
}

function flatGeometry(
  height: number,
  pixelsPerDay: number,
  periodDays: number,
): FlatGeometry {
  const h = Math.max(height, 1);
  const rows = clampPeriodDays(periodDays);
  const topMargin = Math.max(h * FLAT_TOP_RATIO, 64);
  const bottomMargin = Math.max(h * FLAT_BOTTOM_RATIO, 24);
  const availableHeight = Math.max(h - topMargin - bottomMargin, 160);
  const header = Math.min(CALENDAR_HEADER, availableHeight * 0.2);
  // Day cells are cubes: their side equals the period's width on the shared time
  // axis, i.e. `periodDays × pixelsPerDay`. Zooming grows the calendar band, and
  // the dynamic maximum zoom (see maxFlatPixelsPerDay) keeps a minimum plot.
  const weekWidth = rows * Math.max(pixelsPerDay, 1e-6);
  const cell = weekWidth;
  const calendarHeight = header + rows * cell;
  const baselineY = h - bottomMargin - calendarHeight;
  const plotHeight = Math.max(baselineY - topMargin, 60);
  return {
    topMargin,
    bottomMargin,
    availableHeight,
    weekWidth,
    cell,
    header,
    calendarHeight,
    baselineY,
    plotHeight,
  };
}

function flatMargins(height: number): {
  topMargin: number;
  bottomMargin: number;
  availableHeight: number;
} {
  const h = Math.max(height, 1);
  const topMargin = Math.max(h * FLAT_TOP_RATIO, 64);
  const bottomMargin = Math.max(h * FLAT_BOTTOM_RATIO, 24);
  return {
    topMargin,
    bottomMargin,
    availableHeight: Math.max(h - topMargin - bottomMargin, 160),
  };
}

/**
 * Largest flat zoom that still leaves the graph a minimum height. Beyond this
 * the calendar would push the baseline off-screen, so the gestures stop there.
 */
export function maxFlatPixelsPerDay(height: number, periodDays = CALENDAR_ROWS): number {
  const h = Math.max(height, 1);
  const rows = clampPeriodDays(periodDays);
  const { availableHeight } = flatMargins(h);
  const header = Math.min(CALENDAR_HEADER, availableHeight * 0.2);
  const minPlot = Math.max(h * MIN_PLOT_RATIO, MIN_PLOT_PIXELS);
  const maxCell = Math.max((availableHeight - header - minPlot) / rows, MIN_CELL);
  return Math.max(maxCell / rows, 1e-6);
}

/**
 * Default zoom: the period calendar fills roughly 44 % of the available height
 * with square day cells and the graph gets the rest. The timeline is flat at
 * this scale. `periodDays` rows of `periodDays × pixelsPerDay` squares give the
 * default cell size.
 */
export function defaultPixelsPerDay(
  width: number,
  height: number,
  periodDays = CALENDAR_ROWS,
): number {
  const h = Math.max(height, 1);
  const rows = clampPeriodDays(periodDays);
  const { availableHeight } = flatMargins(h);
  const calendarTarget = availableHeight * CALENDAR_SHARE;
  const header = Math.min(CALENDAR_HEADER, calendarTarget * 0.2);
  const square = Math.max((calendarTarget - header) / (rows * rows), 0.5);
  const wheel = wheelGeometry(width, height).wheelPixelsPerDay;
  // Stay clearly on the flat side of the bend, even on very short viewports.
  const preferred = Math.max(4, square, wheel * 1.25);
  return Math.max(Math.min(preferred, maxFlatPixelsPerDay(h, rows)), wheel * 1.25);
}

/**
 * Maps the zoom level to a bend. The default calendar zoom is completely flat;
 * at or below the wheel fit the circle is closed. The interpolation is smooth
 * and logarithmic, so pinch gestures bend gradually.
 */
export function bendFromPixelsPerDay(
  pixelsPerDay: number,
  wheelPixelsPerDay: number,
  flatPixelsPerDay: number,
): number {
  const wheel = Math.max(wheelPixelsPerDay, 1e-6);
  const flat = Math.max(flatPixelsPerDay, wheel * 1.001);
  if (pixelsPerDay >= flat) return 0;
  if (pixelsPerDay <= wheel) return 1;
  const t = Math.log(pixelsPerDay / wheel) / Math.log(flat / wheel);
  return 1 - smoothstep(t);
}

export function clampPixelsPerDay(
  pixelsPerDay: number,
  wheelPixelsPerDay: number,
  maxPixelsPerDay: number = MAX_PIXELS_PER_DAY,
): number {
  return Math.max(
    Math.min(
      Math.max(pixelsPerDay, 1e-6),
      Math.max(Math.min(maxPixelsPerDay, MAX_PIXELS_PER_DAY), 1e-6),
    ),
    Math.max(wheelPixelsPerDay, 1e-6),
  );
}

export interface ProjectionFrame {
  width: number;
  height: number;
  centerMs: number;
  pixelsPerDay: number;
  /** Calendar period length in days (1–10). */
  periodDays: number;
  /** Bend factor, 0 = flat, 1 = closed year wheel. */
  k: number;
  W_year: number;
  Xc: number;
  Yc: number;
  R: number;
  cy: number;
  kappa: number;
  /** Usable width for the shared time axis (viewport minus the weekday gutter). */
  viewWidth: number;
  /** Width of the weekday gutter in flat mode; fades out as the wheel closes. */
  contentLeft: number;
  /** Graph height above the baseline. */
  plotHeight: number;
  /** Calendar height below the baseline (positive pixels). */
  calendarHeight: number;
  /** Week-number strip between the baseline and the first day row. */
  calendarHeader: number;
  /** Width of one day cell in pixels. */
  calendarCell: number;
  /** Time width of one calendar column (one period) in pixels. */
  weekWidth: number;
  flatPlotHeight: number;
  flatCalendarHeight: number;
  flatBaselineY: number;
  wheelPixelsPerDay: number;
  wheelRadius: number;
}

export interface ProjectionInput {
  width: number;
  height: number;
  centerMs: number;
  pixelsPerDay: number;
  /** Calendar period length in days; defaults to a week. */
  periodDays?: number;
}

export function computeProjection(input: ProjectionInput): ProjectionFrame {
  const width = Math.max(input.width, 1);
  const height = Math.max(input.height, 1);
  const pixelsPerDay = Math.max(input.pixelsPerDay, 1e-6);
  const periodDays = clampPeriodDays(input.periodDays ?? CALENDAR_ROWS);
  const wheel = wheelGeometry(width, height);
  const flat = flatGeometry(height, pixelsPerDay, periodDays);
  const flatPixelsPerDay = defaultPixelsPerDay(width, height, periodDays);
  const k = bendFromPixelsPerDay(
    pixelsPerDay,
    wheel.wheelPixelsPerDay,
    flatPixelsPerDay,
  );
  const eased = smoothstep(k);
  const W_year = YEAR_DAYS * pixelsPerDay;
  const R = k < FLAT_EPSILON ? Infinity : W_year / (TAU * k);
  const yWheelTangent = wheel.wheelCenterY - wheel.wheelInnerRadius;
  const Yc = flat.baselineY + (yWheelTangent - flat.baselineY) * eased;
  const cy = Number.isFinite(R) ? Yc + R : Yc;
  const kappa = k < FLAT_EPSILON ? 0 : (TAU * k) / W_year;
  const plotHeight =
    flat.plotHeight + (wheel.wheelPlotHeight - flat.plotHeight) * eased;
  // A row may never grow taller than the period is wide on the time axis. With
  // short periods the old fixed wheel ring made one row inherit the whole ring
  // thickness while its arc width shrank, producing tall narrow bars. The row
  // height is the ring split over the period's own rows, so a longer period
  // does not stretch the calendar ring past `wheelCalendarHeight`.
  const wheelRowHeight = wheel.wheelCalendarHeight / periodDays;
  const periodWidth = periodDays * pixelsPerDay;
  const interpolatedCell = flat.cell + (wheelRowHeight - flat.cell) * eased;
  const calendarCell = Math.min(interpolatedCell, periodWidth);
  const calendarHeader = flat.header * (1 - eased);
  const calendarHeight = calendarHeader + periodDays * calendarCell;
  const contentLeft = CALENDAR_GUTTER * (1 - eased);
  const viewWidth = width - contentLeft;

  return {
    width,
    height,
    centerMs: input.centerMs,
    pixelsPerDay,
    periodDays,
    k,
    W_year,
    Xc: contentLeft + viewWidth / 2,
    Yc,
    R,
    cy,
    kappa,
    viewWidth,
    contentLeft,
    plotHeight,
    calendarHeight,
    calendarHeader,
    calendarCell,
    weekWidth: flat.weekWidth,
    flatPlotHeight: flat.plotHeight,
    flatCalendarHeight: flat.calendarHeight,
    flatBaselineY: flat.baselineY,
    wheelPixelsPerDay: wheel.wheelPixelsPerDay,
    wheelRadius: wheel.wheelOuterRadius,
  };
}

export interface ScreenPoint {
  sx: number;
  sy: number;
}

/** Forward projection: data `(x, y)` -> screen `(sx, sy)`. */
export function projectPoint(frame: ProjectionFrame, x: number, y: number): ScreenPoint {
  if (frame.k < FLAT_EPSILON) {
    return { sx: frame.Xc + x, sy: frame.Yc - y };
  }
  const theta = frame.kappa * x;
  const radius = Math.max(frame.R + y, 0.001);
  return {
    sx: frame.Xc + radius * Math.sin(theta),
    sy: frame.cy - radius * Math.cos(theta),
  };
}

/** Inverse projection for hit-testing: screen `(sx, sy)` -> data `(x, y)`. */
export function invertPoint(
  frame: ProjectionFrame,
  sx: number,
  sy: number,
): { x: number; y: number } {
  if (frame.k < FLAT_EPSILON) {
    return { x: sx - frame.Xc, y: frame.Yc - sy };
  }
  const dx = sx - frame.Xc;
  const dy = frame.cy - sy;
  const radius = Math.hypot(dx, dy);
  const theta = Math.atan2(dx, dy);
  return {
    x: theta / frame.kappa,
    y: radius - frame.R,
  };
}

/** Canvas measures angles from 3 o'clock; the projection uses 12 o'clock. */
export function angleToCanvas(theta: number): number {
  return theta - Math.PI / 2;
}

/**
 * Screen rotation of the time axis at a data `x`. Zero on the flat timeline and
 * the tangent angle of the ring once bent, so labels and rounded cells follow
 * the curvature.
 */
export function tangentAngle(frame: ProjectionFrame, x: number): number {
  return frame.k < FLAT_EPSILON ? 0 : frame.kappa * x;
}

/**
 * Screen rotation of the time axis at a screen point. Unlike `tangentAngle` this
 * needs no data coordinate, so gestures can use the point under the finger –
 * including the calendar's inner ring and the graph's outer ring.
 */
export function tangentAngleAtPoint(
  frame: ProjectionFrame,
  sx: number,
  sy: number,
): number {
  if (frame.k < FLAT_EPSILON) return 0;
  return Math.atan2(sx - frame.Xc, frame.cy - sy);
}

/**
 * Shortest signed rotation from `from` to `to`, in radians in (-π, π]. Used
 * when a drag follows the angle around the closed wheel so it can spin past
 * the top without a jump.
 */
export function shortestAngleDelta(from: number, to: number): number {
  let delta = (to - from) % TAU;
  if (delta > Math.PI) delta -= TAU;
  if (delta <= -Math.PI) delta += TAU;
  return delta;
}

/**
 * Converts one screen pixel along the arc into baseline pixels: `1` at the
 * baseline, below `1` out on the graph ring, above `1` on the calendar ring.
 * Clamped so a drag that starts in the empty hub cannot fly away.
 */
export function panScaleAtPoint(
  frame: ProjectionFrame,
  sx: number,
  sy: number,
): number {
  if (frame.k < FLAT_EPSILON) return 1;
  const radius = Math.hypot(sx - frame.Xc, sy - frame.cy);
  if (radius < 1) return 2;
  return Math.min(2, Math.max(0.5, frame.R / radius));
}

export function timeToX(frame: ProjectionFrame, timeMs: number): number {
  return ((timeMs - frame.centerMs) / DAY_MS) * frame.pixelsPerDay;
}

export function xToTime(frame: ProjectionFrame, x: number): number {
  return frame.centerMs + (x / frame.pixelsPerDay) * DAY_MS;
}

/**
 * Time span shown by the view. Flat mode uses the screen width; bending grows
 * the span smoothly towards a full year, never beyond it.
 */
export function windowDaysFor(frame: ProjectionFrame): number {
  const screenDays = frame.viewWidth / frame.pixelsPerDay;
  if (frame.k < FLAT_EPSILON) return screenDays;
  return Math.min(YEAR_DAYS, Math.max(screenDays, YEAR_DAYS * smoothstep(frame.k)));
}

/** CSS pixels per day needed to show `days` across `width` pixels. */
export function pixelsPerDayForDays(width: number, days: number): number {
  return Math.max(width, 1) / Math.max(days, 1e-6);
}

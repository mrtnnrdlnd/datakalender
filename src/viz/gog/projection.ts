import { DAY_MS } from '../../core/time';

/**
 * Grammar-of-Graphics projection layer.
 *
 * Data coordinates are `(x, y)` in pixels: `x` is a time offset from the view
 * centre and `y` is a height above the baseline. The projection bends this
 * plane into a ring as `k` grows from 0 (flat timeline) to 1 (closed year
 * wheel). At `k = 1` one year's width equals the circumference:
 *
 *   W_year = 365.25 * pixelsPerDay = 2 * PI * R
 *
 * The formulas follow the task specification. `Yc` is the screen Y of the
 * baseline at the top of the ring; it is interpolated so that the *wheel*
 * (not the tangent point) is vertically centred when the circle closes.
 */

export const YEAR_DAYS = 365.25;
export const TAU = Math.PI * 2;
export const FLAT_EPSILON = 1e-4;
export const MAX_PIXELS_PER_DAY = 160;

/** Zoom-out factor (relative to the wheel fit) where the timeline is still flat. */
export const FLAT_START_FACTOR = 4;
/** Outer ring radius as a share of the smallest viewport side. */
const WHEEL_OUTER_RATIO = 0.4;
/** Maximum share of the outer radius used by the category rings. */
const WHEEL_PLOT_RATIO = 0.55;
/** Baseline position at k = 0, as a share of the viewport height. */
const FLAT_BASELINE_RATIO = 0.82;
/** Space kept above the flat lane stack for labels. */
const FLAT_TOP_RATIO = 0.12;
/** Vertical centre of the closed wheel, as a share of the viewport height. */
const WHEEL_CENTER_RATIO = 0.52;
const DEFAULT_LANE_HEIGHT = 72;
const MIN_WHEEL_INNER_RATIO = 0.08;

export function smoothstep(value: number): number {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
}

export interface WheelGeometry {
  /** Zoom at which the closed wheel exactly fits the viewport. */
  wheelPixelsPerDay: number;
  wheelInnerRadius: number;
  wheelOuterRadius: number;
  wheelCenterY: number;
  flatBaselineY: number;
  flatPlotHeight: number;
  wheelPlotHeight: number;
}

/** Geometry that does not depend on the current zoom or centre. */
export function wheelGeometry(width: number, height: number, laneCount: number): WheelGeometry {
  const w = Math.max(width, 1);
  const h = Math.max(height, 1);
  const lanes = Math.max(1, Math.round(laneCount));
  const shortest = Math.min(w, h);

  const wheelOuterRadius = Math.max(shortest * WHEEL_OUTER_RATIO, 40);
  const flatBaselineY = h * FLAT_BASELINE_RATIO;
  const flatPlotHeight = Math.min(
    lanes * DEFAULT_LANE_HEIGHT,
    Math.max(flatBaselineY - h * FLAT_TOP_RATIO, 120),
  );
  // The wheel's ring thickness is fixed relative to its outer radius so the
  // bend and the fit do not jump when categories are added or removed.
  const wheelPlotHeight = Math.min(
    wheelOuterRadius * WHEEL_PLOT_RATIO,
    wheelOuterRadius - shortest * MIN_WHEEL_INNER_RATIO,
  );
  const wheelInnerRadius = wheelOuterRadius - wheelPlotHeight;
  const wheelPixelsPerDay = (TAU * wheelInnerRadius) / YEAR_DAYS;

  return {
    wheelPixelsPerDay,
    wheelInnerRadius,
    wheelOuterRadius,
    wheelCenterY: h * WHEEL_CENTER_RATIO,
    flatBaselineY,
    flatPlotHeight,
    wheelPlotHeight: wheelOuterRadius - wheelInnerRadius,
  };
}

/**
 * Maps the zoom level to a bend. `pixelsPerDay >= 4 * wheelPixelsPerDay` is
 * completely flat; at or below the wheel fit the circle is closed. The
 * interpolation is smooth and logarithmic, so pinch gestures bend gradually.
 */
export function bendFromPixelsPerDay(
  pixelsPerDay: number,
  wheelPixelsPerDay: number,
): number {
  const wheel = Math.max(wheelPixelsPerDay, 1e-6);
  const ratio = Math.max(pixelsPerDay, 1e-6) / wheel;
  if (ratio >= FLAT_START_FACTOR) return 0;
  if (ratio <= 1) return 1;
  const t = Math.log(ratio) / Math.log(FLAT_START_FACTOR);
  return 1 - smoothstep(t);
}

export function clampPixelsPerDay(pixelsPerDay: number, wheelPixelsPerDay: number): number {
  return Math.max(
    Math.min(Math.max(pixelsPerDay, 1e-6), MAX_PIXELS_PER_DAY),
    Math.max(wheelPixelsPerDay, 1e-6),
  );
}

export interface ProjectionFrame {
  width: number;
  height: number;
  centerMs: number;
  pixelsPerDay: number;
  laneCount: number;
  /** Bend factor, 0 = flat, 1 = closed year wheel. */
  k: number;
  /** Width of a full year in pixels at the current scale. */
  W_year: number;
  /** Screen X of the view's time centre. */
  Xc: number;
  /** Screen Y of the baseline at the time centre. */
  Yc: number;
  /** Baseline radius. Infinity in the flat case. */
  R: number;
  /** Screen Y of the curvature centre. */
  cy: number;
  /** Curvature in radians per pixel. */
  kappa: number;
  /** Vertical space for all category lanes, in pixels. */
  plotHeight: number;
  laneHeight: number;
  flatPlotHeight: number;
  wheelPlotHeight: number;
  wheelPixelsPerDay: number;
  wheelRadius: number;
}

export interface ProjectionInput {
  width: number;
  height: number;
  centerMs: number;
  pixelsPerDay: number;
  laneCount: number;
}

export function computeProjection(input: ProjectionInput): ProjectionFrame {
  const width = Math.max(input.width, 1);
  const height = Math.max(input.height, 1);
  const laneCount = Math.max(1, Math.round(input.laneCount));
  const pixelsPerDay = Math.max(input.pixelsPerDay, 1e-6);
  const geometry = wheelGeometry(width, height, laneCount);
  const k = bendFromPixelsPerDay(pixelsPerDay, geometry.wheelPixelsPerDay);
  const eased = smoothstep(k);
  const W_year = YEAR_DAYS * pixelsPerDay;
  const R = k < FLAT_EPSILON ? Infinity : W_year / (TAU * k);
  const yFlat = geometry.flatBaselineY;
  const yWheelTangent = geometry.wheelCenterY - geometry.wheelInnerRadius;
  const Yc = yFlat + (yWheelTangent - yFlat) * eased;
  const cy = Number.isFinite(R) ? Yc + R : Yc;
  const kappa = k < FLAT_EPSILON ? 0 : (TAU * k) / W_year;
  const plotHeight =
    geometry.flatPlotHeight + (geometry.wheelPlotHeight - geometry.flatPlotHeight) * eased;

  return {
    width,
    height,
    centerMs: input.centerMs,
    pixelsPerDay,
    laneCount,
    k,
    W_year,
    Xc: width / 2,
    Yc,
    R,
    cy,
    kappa,
    plotHeight,
    laneHeight: plotHeight / laneCount,
    flatPlotHeight: geometry.flatPlotHeight,
    wheelPlotHeight: geometry.wheelPlotHeight,
    wheelPixelsPerDay: geometry.wheelPixelsPerDay,
    wheelRadius: geometry.wheelOuterRadius,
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

/**
 * Inverse projection for hit-testing: screen `(sx, sy)` -> data `(x, y)`.
 * In the bent case the angle wraps to one year around the centre.
 */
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

export function timeToX(frame: ProjectionFrame, timeMs: number): number {
  return ((timeMs - frame.centerMs) / DAY_MS) * frame.pixelsPerDay;
}

export function xToTime(frame: ProjectionFrame, x: number): number {
  return frame.centerMs + (x / frame.pixelsPerDay) * DAY_MS;
}

/**
 * Time span shown by the view. Flat mode uses the screen width; bending grows
 * the span smoothly towards a full year as the wheel closes.
 */
export function windowDaysFor(frame: ProjectionFrame): number {
  const screenDays = frame.width / frame.pixelsPerDay;
  if (frame.k < FLAT_EPSILON) return screenDays;
  return Math.min(YEAR_DAYS, Math.max(screenDays, YEAR_DAYS * smoothstep(frame.k)));
}

/** CSS pixels per day needed to show `days` across `width` pixels. */
export function pixelsPerDayForDays(width: number, days: number): number {
  return Math.max(width, 1) / Math.max(days, 1e-6);
}

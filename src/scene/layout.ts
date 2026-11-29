import {
  MAX_CALENDAR_WEEKS,
  MAX_VISIBLE_WEEKS,
  MIN_VISIBLE_WEEKS,
} from '../core/calendar';

/** Shared world geometry for the 3D calendar. */
export const WORLD_SPAN_X = 26;
export const LANE_WIDTH = 2.6;
export const BAR_DEPTH = 1.15;
export const MAX_BAR_HEIGHT = 9;
export const MIN_BAR_HEIGHT = 0.18;
export const MAX_INSTANCES = 5000;

export const DAY_GRID_DAYS = 7;

export interface DayGridMetrics {
  weeks: number;
  pitch: number;
  cube: number;
  topRowCenter: number;
  lastRowCenter: number;
  top: number;
  bottom: number;
  bottomWithLabels: number;
  labelHeight: number;
  monthY: number;
  panelTop: number;
  panelBottom: number;
  panelWidth: number;
}

/**
 * Picks the number of weeks that lets the combined graph + calendar match the
 * viewport's proportions. More weeks make the calendar shorter, which widens
 * the whole composition; fewer weeks make it taller. The plot width is fixed
 * in world units, so the tight camera fit can then fill both width and height.
 */
export function visibleWeeksForViewport(width: number, height: number): number {
  const aspect = Math.max(width, 1) / Math.max(height, 1);
  // Projected scene width (plot, axes and labels) and the fixed height of the
  // graph, calibrated for the default iso view.
  const projectedWidth = 33.5;
  const graphHeight = 13;
  const calendarHeight = Math.max(projectedWidth / Math.max(aspect, 0.25) - graphHeight, 1);
  const weeks = Math.round((DAY_GRID_DAYS * WORLD_SPAN_X) / calendarHeight);
  return Math.min(MAX_VISIBLE_WEEKS, Math.max(MIN_VISIBLE_WEEKS, weeks));
}

/** Layout for `weeks` adjacent week columns of square day cubes. */
export function dayGridMetrics(visibleWeeks: number): DayGridMetrics {
  const weeks = Math.min(MAX_CALENDAR_WEEKS, Math.max(1, Math.round(visibleWeeks)));
  const pitch = WORLD_SPAN_X / weeks;
  const cube = pitch * 0.86;
  const top = -cube * 0.43;
  const topRowCenter = top - cube / 2;
  const lastRowCenter = topRowCenter - (DAY_GRID_DAYS - 1) * pitch;
  const bottom = lastRowCenter - cube / 2;
  const labelHeight = cube * 0.3;
  const monthY = bottom - labelHeight * 1.35;
  const bottomWithLabels = monthY - labelHeight * 1.1;
  const panelTop = top - labelHeight * 0.45;
  const panelBottom = monthY - labelHeight * 0.85;
  const panelWidth = WORLD_SPAN_X + 1.6;

  return {
    weeks,
    pitch,
    cube,
    topRowCenter,
    lastRowCenter,
    top,
    bottom,
    bottomWithLabels,
    labelHeight,
    monthY,
    panelTop,
    panelBottom,
    panelWidth,
  };
}

export function xForRatio(ratio: number): number {
  return (Math.min(1, Math.max(0, ratio)) - 0.5) * WORLD_SPAN_X;
}

export function widthForRatio(startRatio: number, endRatio: number): number {
  return Math.max(0.14, (endRatio - startRatio) * WORLD_SPAN_X);
}

export function zForLane(index: number, count: number): number {
  return (index - (count - 1) / 2) * LANE_WIDTH;
}

export function heightForValue(value: number, maxValue: number): number {
  if (maxValue <= 0) return MIN_BAR_HEIGHT;
  const ratio = Math.min(1, Math.max(0, value / maxValue));
  return Math.max(MIN_BAR_HEIGHT, ratio * MAX_BAR_HEIGHT);
}

export function laneBounds(count: number): { min: number; max: number; span: number } {
  const span = Math.max(count, 1) * LANE_WIDTH;
  return { min: -span / 2, max: span / 2, span };
}

/** Z of the X-axis week labels. The day columns share it so they line up under the week ticks. */
export function calendarZFor(laneCount: number): number {
  const bounds = laneBounds(laneCount);
  return bounds.max + 1.15 + 0.38;
}

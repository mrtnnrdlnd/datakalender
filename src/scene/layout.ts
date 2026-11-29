/** Shared world geometry for the 3D calendar. */
import { VISIBLE_WEEKS } from '../core/calendar';

export const WORLD_SPAN_X = 26;
export const LANE_WIDTH = 2.6;
export const BAR_DEPTH = 1.15;
export const MAX_BAR_HEIGHT = 9;
export const MIN_BAR_HEIGHT = 0.18;
export const MAX_INSTANCES = 5000;

/** Geometry of the 3D day-cube wall below the X axis. */
export const DAY_GRID_WEEKS = VISIBLE_WEEKS;
export const DAY_GRID_DAYS = 7;
export const DAY_CUBE_SIZE = 1.4;
export const DAY_CUBE_PITCH = WORLD_SPAN_X / VISIBLE_WEEKS;
export const DAY_GRID_TOP_Y = -1.3;

export function dayGridBounds(): {
  width: number;
  top: number;
  bottom: number;
  bottomWithLabels: number;
} {
  const lastDayCenter = DAY_GRID_TOP_Y - (DAY_GRID_DAYS - 1) * DAY_CUBE_PITCH;
  return {
    width: DAY_GRID_WEEKS * DAY_CUBE_PITCH,
    top: DAY_GRID_TOP_Y + DAY_CUBE_SIZE / 2,
    bottom: lastDayCenter - DAY_CUBE_SIZE / 2,
    bottomWithLabels: lastDayCenter - DAY_CUBE_SIZE / 2 - 0.85,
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

/** Shared world geometry for the 3D calendar. */
export const WORLD_SPAN_X = 26;
export const LANE_WIDTH = 2.6;
export const BAR_DEPTH = 1.15;
export const MAX_BAR_HEIGHT = 9;
export const MIN_BAR_HEIGHT = 0.18;
export const MAX_INSTANCES = 5000;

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

/** Center Z of the 3D day-cube calendar, just in front of the floor's front edge. */
export function calendarZFor(laneCount: number): number {
  const bounds = laneBounds(laneCount);
  return bounds.span / 2 + 2.5 + 0.9;
}

import { scaleLinear, scaleOrdinal, scaleUtc } from 'd3-scale';
import { colorForCategory } from '../../core/palette';
import { timeToX, type ProjectionFrame } from './projection';

/**
 * d3-scale configuration for the Grammar of Graphics. Time maps to x pixels
 * relative to the view centre. Every category shares one metric scale above
 * the baseline; colour identifies the dataset.
 */

export function createTimeScale(frame: ProjectionFrame, fromMs: number, toMs: number) {
  return scaleLinear<number, number>()
    .domain([fromMs, toMs])
    .range([timeToX(frame, fromMs), timeToX(frame, toMs)]);
}

/** Share of the plot height used by the tallest weekly value. */
export const METRIC_HEIGHT_SHARE = 0.9;

/** Shared height scale for all categories in the single plot area. */
export function createMetricScale(maxValue: number, plotHeight: number) {
  return scaleLinear<number, number>()
    .domain([0, Math.max(maxValue, 1e-6)])
    .range([0, Math.max(plotHeight * METRIC_HEIGHT_SHARE, 1)])
    .clamp(true);
}

export function createColorScale(categories: readonly string[]) {
  const colors = categories.map((category) => colorForCategory(category));
  return scaleOrdinal<string, string>()
    .domain([...categories])
    .range(colors.length > 0 ? colors : ['#38bdf8']);
}

export function createUtcTicks(fromMs: number, toMs: number, count: number): Date[] {
  return scaleUtc()
    .domain([new Date(fromMs), new Date(toMs)])
    .ticks(count);
}

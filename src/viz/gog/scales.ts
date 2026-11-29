import { scaleBand, scaleLinear, scaleOrdinal, scaleUtc } from 'd3-scale';
import { colorForCategory } from '../../core/palette';
import { timeToX, type ProjectionFrame } from './projection';

/**
 * d3-scale configuration for the Grammar of Graphics. Time maps to x pixels
 * relative to the view centre; categories map to lanes above the baseline;
 * metric values map to heights inside a lane.
 */

export function createTimeScale(frame: ProjectionFrame, fromMs: number, toMs: number) {
  return scaleLinear<number, number>()
    .domain([fromMs, toMs])
    .range([timeToX(frame, fromMs), timeToX(frame, toMs)]);
}

export function createLaneScale(categories: readonly string[], plotHeight: number) {
  const domain = categories.length > 0 ? [...categories] : ['(inga)'];
  return scaleBand<string>()
    .domain(domain)
    .range([0, Math.max(plotHeight, 1)])
    .paddingInner(0.2)
    .paddingOuter(0.03);
}

export function createMetricScale(maxValue: number, laneHeight: number) {
  return scaleLinear<number, number>()
    .domain([0, Math.max(maxValue, 1e-6)])
    .range([0, Math.max(laneHeight * 0.72, 1)])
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

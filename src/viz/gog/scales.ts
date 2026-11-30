import { scaleLinear, scaleOrdinal, scaleUtc } from 'd3-scale';
import { colorForCategory } from '../../core/palette';
import { timeToX, type ProjectionFrame } from './projection';

/**
 * d3-scale configuration for the Grammar of Graphics. Time maps to x pixels
 * relative to the view centre. Every category shares one metric scale with a
 * domain that always contains zero, so negative values are drawn below the
 * zero line; colour identifies the dataset.
 */

export function createTimeScale(frame: ProjectionFrame, fromMs: number, toMs: number) {
  return scaleLinear<number, number>()
    .domain([fromMs, toMs])
    .range([timeToX(frame, fromMs), timeToX(frame, toMs)]);
}

/** Share of the plot height used by the tallest weekly value. */
export const METRIC_HEIGHT_SHARE = 0.9;

/**
 * Pixels kept between the lowest negative value and the calendar band, so a
 * graph value never touches the calendar's top edge.
 */
export const METRIC_ZERO_GAP = 6;

export interface MetricDomain {
  min: number;
  max: number;
}

/**
 * Clamp a measured domain to a scale domain that always contains zero. An
 * empty or all-zero dataset falls back to [0, 1] so the scale stays finite.
 */
export function normalizeMetricDomain(domain: MetricDomain): MetricDomain {
  const rawMin = Number.isFinite(domain.min) ? domain.min : 0;
  const rawMax = Number.isFinite(domain.max) ? domain.max : 0;
  const min = Math.min(0, rawMin);
  const max = Math.max(0, rawMax);
  if (min === 0 && max === 0) return { min: 0, max: 1 };
  return { min, max };
}

/**
 * Shared height scale for all categories in the single plot area. The domain
 * includes zero, so a metric with negative values gets a zero line somewhere
 * inside the plot: positive values extend up from it and negative values down.
 */
export function createMetricScale(domain: MetricDomain, plotHeight: number) {
  const normalized = normalizeMetricDomain(domain);
  const rangeMax = Math.max(plotHeight * METRIC_HEIGHT_SHARE, 1);
  const rangeMin =
    normalized.min < 0 ? Math.min(METRIC_ZERO_GAP, rangeMax * 0.1) : 0;
  return scaleLinear<number, number>()
    .domain([normalized.min, normalized.max])
    .range([rangeMin, rangeMax])
    .clamp(true);
}

/** Nice ticks across the full metric domain, including negative values. */
export function createMetricTicks(domain: MetricDomain, count = 5): number[] {
  const normalized = normalizeMetricDomain(domain);
  return scaleLinear()
    .domain([normalized.min, normalized.max])
    .ticks(count);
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

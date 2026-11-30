import {
  DEFAULT_GRAPH_CONFIG,
  type GraphConfig,
  type GraphSeries,
  type PeriodAggregate,
} from '../../core/schema/graph.schema';
import { compileMetricExpression } from '../../core/metric-expression';
import { colorForSeries } from '../../core/palette';
import {
  isoWeekNumber,
  localDayKey,
  monthShort,
} from '../../core/calendar';
import { DAY_MS, addDays, startOfLocalDay } from '../../core/time';
import {
  SCENE_OVERSCAN_DAYS,
  YEAR_DAYS,
  clampPeriodDays,
  timeToX,
  type ProjectionFrame,
} from './projection';
import { createMetricScale, normalizeMetricDomain } from './scales';
import {
  type AreaMark,
  type BandMark,
  type BoxMark,
  type CalendarDayMark,
  type GogMark,
  type GogScene,
  type IntervalMark,
  type LineMark,
  type PointMark,
  type RuleMark,
} from './schema';

export interface VizEvent {
  id: string;
  title: string;
  category: string;
  startMs: number;
  endMs: number | null;
  value: number;
  color: string;
  /** False when the event lacks the selected metric; it then contributes no mark. */
  hasMetric?: boolean;
  /** All numeric metrics on the event, used by configured graph series. */
  metrics?: Record<string, number>;
}

export interface BuildSceneInput {
  frame: ProjectionFrame;
  events: readonly VizEvent[];
  window: { from: string; to: string };
  maxMetricValue: number;
  /** Lowest event value in the window; kept for callers that report extrema. */
  minMetricValue?: number;
  /** Graph configuration; defaults preserve the original overlay scene. */
  config?: GraphConfig;
  selectedEventId?: string | null;
  /** All selected event ids; falls back to selectedEventId for older callers. */
  selectedEventIds?: readonly string[];
  nowMs: number;
}

const EMPTY_DAY_FILL = '#0f172a';
const TODAY_DAY_FILL = '#e5e7eb';
const SELECTED_DAY_FILL = '#f8fafc';
const MIN_EVENT_MS = 30 * 60 * 1000;
const MAX_DAY_CELLS = 560;
const DAY_RANGE_GUARD = 650;

interface DayStats {
  count: number;
  firstEventId: string;
  firstStartMs: number;
  categories: Map<string, number>;
  eventIds: string[];
}

interface PeriodStats {
  sum: number;
  count: number;
  min: number;
  max: number;
}

function addPeriodValue(stats: PeriodStats, value: number): void {
  stats.sum += value;
  stats.count += 1;
  if (value < stats.min) stats.min = value;
  if (value > stats.max) stats.max = value;
}

function aggregatePeriodValue(
  stats: PeriodStats | undefined,
  aggregate: PeriodAggregate,
): number {
  if (!stats || stats.count === 0) return 0;
  switch (aggregate) {
    case 'sum':
      return stats.sum;
    case 'mean':
      return stats.sum / stats.count;
    case 'min':
      return stats.min;
    case 'max':
      return stats.max;
    case 'count':
      return stats.count;
  }
}

function aggregateSamples(samples: readonly number[], aggregate: PeriodAggregate): number {
  if (samples.length === 0) return 0;
  switch (aggregate) {
    case 'sum':
      return samples.reduce((sum, value) => sum + value, 0);
    case 'mean':
      return samples.reduce((sum, value) => sum + value, 0) / samples.length;
    case 'min':
      return Math.min(...samples);
    case 'max':
      return Math.max(...samples);
    case 'count':
      return samples.length;
  }
}

/** Linear-interpolated quantile (the same definition as d3.quantile). */
function quantile(sorted: readonly number[], fraction: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0] ?? 0;
  const position = (sorted.length - 1) * fraction;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  const a = sorted[lower] ?? 0;
  const b = sorted[upper] ?? a;
  return a + (b - a) * (position - lower);
}

interface BoxStats {
  min: number;
  q1: number;
  median: number;
  q3: number;
  max: number;
  count: number;
}

function computeBoxStats(samples: readonly number[]): BoxStats | null {
  if (samples.length === 0) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    min: sorted[0] ?? 0,
    q1: quantile(sorted, 0.25),
    median: quantile(sorted, 0.5),
    q3: quantile(sorted, 0.75),
    max: sorted[sorted.length - 1] ?? 0,
    count: sorted.length,
  };
}

interface ResolvedSeries {
  spec: GraphSeries;
  color: string;
  /** Aggregated value per period; null when no event matched the period. */
  values: Map<number, number | null>;
  /** Raw event values per period, used by boxplot marks. */
  samples: Map<number, number[]>;
}

function seriesEventValue(
  spec: GraphSeries,
  event: VizEvent,
  expression: ((metrics: Readonly<Record<string, number>>) => number | null) | null,
): number | null {
  if (spec.metric === 'count') return 1;
  if (spec.metric !== undefined) {
    const value = event.metrics?.[spec.metric];
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  }
  if (!expression) return null;
  // `count` is 1 for every event, so derived series can use ratios against the
  // number of events in a period.
  return expression({ count: 1, ...(event.metrics ?? {}) });
}

function resolveSeries(
  config: GraphConfig,
  events: readonly VizEvent[],
  periods: readonly number[],
  periodDays: number,
): ResolvedSeries[] {
  const resolved: ResolvedSeries[] = [];
  for (const spec of config.series) {
    const expression = spec.expression ? compileMetricExpression(spec.expression) : null;
    const samples = new Map<number, number[]>();
    for (const event of events) {
      if (spec.category !== null && event.category !== spec.category) continue;
      const value = seriesEventValue(spec, event, expression);
      if (value === null || !Number.isFinite(value)) continue;
      const periodStartMs = periodStartDate(
        periodIndexFor(event.startMs, periodDays),
        periodDays,
      ).getTime();
      const bucket = samples.get(periodStartMs);
      if (bucket) bucket.push(value);
      else samples.set(periodStartMs, [value]);
    }
    const values = new Map<number, number | null>();
    for (const periodStartMs of periods) {
      const bucket = samples.get(periodStartMs);
      values.set(
        periodStartMs,
        bucket ? aggregateSamples(bucket, spec.aggregate) : null,
      );
    }
    resolved.push({
      spec,
      color: colorForSeries(spec, config.palette),
      values,
      samples,
    });
  }
  return resolved;
}

/** Splits a period-indexed value map into runs of periods with data. */
function valueRuns(
  periods: readonly number[],
  values: ReadonlyMap<number, number | null>,
): Array<Array<{ periodStartMs: number; value: number }>> {
  const runs: Array<Array<{ periodStartMs: number; value: number }>> = [];
  let current: Array<{ periodStartMs: number; value: number }> = [];
  for (const periodStartMs of periods) {
    const value = values.get(periodStartMs);
    if (value === null || value === undefined) {
      if (current.length > 0) runs.push(current);
      current = [];
      continue;
    }
    current.push({ periodStartMs, value });
  }
  if (current.length > 0) runs.push(current);
  return runs;
}

/** Periods where both series have a value, split into contiguous runs. */
function bandRuns(
  periods: readonly number[],
  lower: ReadonlyMap<number, number | null>,
  upper: ReadonlyMap<number, number | null>,
): Array<Array<{ periodStartMs: number; lower: number; upper: number }>> {
  const runs: Array<Array<{ periodStartMs: number; lower: number; upper: number }>> = [];
  let current: Array<{ periodStartMs: number; lower: number; upper: number }> = [];
  for (const periodStartMs of periods) {
    const low = lower.get(periodStartMs);
    const high = upper.get(periodStartMs);
    if (low === null || low === undefined || high === null || high === undefined) {
      if (current.length > 0) runs.push(current);
      current = [];
      continue;
    }
    current.push({ periodStartMs, lower: low, upper: high });
  }
  if (current.length > 0) runs.push(current);
  return runs;
}

interface MonthSegment {
  start: number;
  /** Midpoint of the part of the month that is inside the scene. */
  labelAt: number;
}

/** Every month that intersects the scene, including partial months at the edges. */
function monthSegments(fromMs: number, toMs: number): MonthSegment[] {
  const first = new Date(fromMs);
  const cursor = new Date(first.getFullYear(), first.getMonth(), 1);
  const segments: MonthSegment[] = [];
  for (let guard = 0; guard < 96 && cursor.getTime() <= toMs; guard += 1) {
    const start = cursor.getTime();
    const next = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1).getTime();
    const visibleStart = Math.max(start, fromMs);
    const visibleEnd = Math.min(next, toMs);
    if (visibleEnd > visibleStart) {
      segments.push({ start, labelAt: (visibleStart + visibleEnd) / 2 });
    }
    cursor.setMonth(cursor.getMonth() + 1);
  }
  return segments;
}

/** Fixed Monday anchor so periods stay in place while panning and 7 keeps ISO weeks. */
const PERIOD_EPOCH = new Date(2020, 0, 6);
const PERIOD_EPOCH_MS = startOfLocalDay(PERIOD_EPOCH).getTime();

function dayIndex(dayMs: number): number {
  return Math.round(
    (startOfLocalDay(new Date(dayMs)).getTime() - PERIOD_EPOCH_MS) / DAY_MS,
  );
}

function periodIndexFor(dayMs: number, periodDays: number): number {
  return Math.floor(dayIndex(dayMs) / periodDays);
}

function periodStartDate(index: number, periodDays: number): Date {
  return addDays(PERIOD_EPOCH, index * periodDays);
}

function periodStartsBetween(
  fromMs: number,
  toMs: number,
  periodDays: number,
): number[] {
  const starts: number[] = [];
  let index = periodIndexFor(fromMs, periodDays);
  let cursor = periodStartDate(index, periodDays);
  for (let guard = 0; guard < 500 && cursor.getTime() <= toMs; guard += 1) {
    starts.push(cursor.getTime());
    index += 1;
    cursor = periodStartDate(index, periodDays);
  }
  return starts;
}

function periodLabel(date: Date, periodDays: number): string {
  if (periodDays === 7) return String(isoWeekNumber(date));
  return `${date.getDate()}/${date.getMonth() + 1}`;
}

function collectDayStats(events: readonly VizEvent[]): Map<string, DayStats> {
  const stats = new Map<string, DayStats>();
  for (const event of events) {
    const key = localDayKey(new Date(event.startMs));
    let day = stats.get(key);
    if (!day) {
      day = {
        count: 0,
        firstEventId: event.id,
        firstStartMs: event.startMs,
        categories: new Map(),
        eventIds: [],
      };
      stats.set(key, day);
    }
    day.count += 1;
    day.eventIds.push(event.id);
    day.categories.set(event.category, (day.categories.get(event.category) ?? 0) + 1);
    if (event.startMs < day.firstStartMs) {
      day.firstEventId = event.id;
      day.firstStartMs = event.startMs;
    }
  }
  return stats;
}

function dominantCategory(day: DayStats): string | null {
  let best: string | null = null;
  let bestCount = -1;
  for (const [category, count] of day.categories) {
    if (count > bestCount) {
      best = category;
      bestCount = count;
    }
  }
  return best;
}

/** Builds the GoG scene in data space. Rendering and hit-testing stay separate. */
export function buildWheelScene(input: BuildSceneInput): GogScene {
  const { frame, events, window } = input;
  const config = input.config ?? DEFAULT_GRAPH_CONFIG;
  const selectedIds = new Set(
    input.selectedEventIds ?? (input.selectedEventId ? [input.selectedEventId] : []),
  );
  const hidden = new Set(config.hiddenCategories);
  const visibleEvents = events.filter((event) => !hidden.has(event.category));
  // Events without the selected metric have no encoded value and must not
  // create zero-values in the aggregate or a mark in the graph.
  const metricEvents = visibleEvents.filter((event) => event.hasMetric !== false);
  const fromMs = Date.parse(window.from);
  const toMs = Date.parse(window.to);
  // Render extra periods outside the viewport so cells and series slide in from
  // off-screen instead of popping in at the edge. Near the closed wheel there
  // is no room for overscan: the whole year is already visible.
  const visibleSpanDays = (toMs - fromMs) / DAY_MS;
  const overscanDays = Math.max(
    0,
    Math.min(SCENE_OVERSCAN_DAYS, (YEAR_DAYS - visibleSpanDays) / 2),
  );
  const sceneFromMs = fromMs - overscanDays * DAY_MS;
  const sceneToMs = toMs + overscanDays * DAY_MS;
  const xFrom = timeToX(frame, sceneFromMs);
  const xTo = timeToX(frame, sceneToMs);

  // The calendar keeps every category; only the graph series are filterable.
  const colorByCategory = new Map<string, string>();
  for (const event of events) {
    if (!colorByCategory.has(event.category)) {
      colorByCategory.set(event.category, event.color);
    }
  }
  const seriesColorByCategory = new Map<string, string>();
  for (const event of metricEvents) {
    if (!seriesColorByCategory.has(event.category)) {
      seriesColorByCategory.set(event.category, event.color);
    }
  }

  const dayStats = collectDayStats(events);
  let maxDayCount = 1;
  for (const day of dayStats.values()) maxDayCount = Math.max(maxDayCount, day.count);
  const todayKey = localDayKey(new Date(input.nowMs));
  const selectedDayKeys = new Set(
    events
      .filter((event) => selectedIds.has(event.id))
      .map((event) => localDayKey(new Date(event.startMs))),
  );

  const periodDays = clampPeriodDays(frame.periodDays);
  const periodMs = periodDays * DAY_MS;

  // One shared series per category and calendar period. Missing periods are
  // zero, so the lines and filled areas stay continuous while panning.
  const byPeriod = new Map<string, Map<number, PeriodStats>>();
  const categoryTotals = new Map<string, number>();
  for (const event of metricEvents) {
    const periodStartMs = periodStartDate(
      periodIndexFor(event.startMs, periodDays),
      periodDays,
    ).getTime();
    let series = byPeriod.get(event.category);
    if (!series) {
      series = new Map();
      byPeriod.set(event.category, series);
    }
    let stats = series.get(periodStartMs);
    if (!stats) {
      stats = { sum: 0, count: 0, min: Number.POSITIVE_INFINITY, max: Number.NEGATIVE_INFINITY };
      series.set(periodStartMs, stats);
    }
    addPeriodValue(stats, event.value);
  }

  const periods = periodStartsBetween(sceneFromMs, sceneToMs + periodMs, periodDays);
  const aggregateByCategory = new Map<string, Map<number, number>>();
  for (const [category, series] of byPeriod) {
    const values = new Map<number, number>();
    let total = 0;
    for (const periodStartMs of periods) {
      const value = aggregatePeriodValue(series.get(periodStartMs), config.aggregate);
      values.set(periodStartMs, value);
      total += value;
    }
    aggregateByCategory.set(category, values);
    categoryTotals.set(category, total);
  }

  // Configured series replace the classic category series. They read their own
  // metric (or derived expression) and aggregation, and may be drawn as line,
  // area, points or boxplot. Bands read the aggregated values of two series.
  const customSeries = resolveSeries(config, visibleEvents, periods, periodDays);
  const includePrimaryValues =
    customSeries.length === 0 || config.showEventBars || config.pointMode !== 'none';
  let maxAggregate = 0;
  let minAggregate = 0;
  if (includePrimaryValues) {
    for (const values of aggregateByCategory.values()) {
      for (const value of values.values()) {
        if (value > maxAggregate) maxAggregate = value;
        if (value < minAggregate) minAggregate = value;
      }
    }
  }
  for (const series of customSeries) {
    for (const value of series.values.values()) {
      if (value === null) continue;
      if (value > maxAggregate) maxAggregate = value;
      if (value < minAggregate) minAggregate = value;
    }
    // Only boxplots plot the raw distribution; line/area/point series are
    // aggregated, so their raw extrema must not stretch the shared scale.
    if (series.spec.mark !== 'box') continue;
    for (const samples of series.samples.values()) {
      for (const value of samples) {
        if (value > maxAggregate) maxAggregate = value;
        if (value < minAggregate) minAggregate = value;
      }
    }
  }

  // The auto domain covers the aggregated series of the visible categories.
  // Manual bounds crop that extent but never remove zero, so the baseline stays
  // meaningful for bars and filled series.
  const manualMin = config.yDomainMode === 'manual' ? config.yMin : null;
  const manualMax = config.yDomainMode === 'manual' ? config.yMax : null;
  const metricDomain = normalizeMetricDomain({
    min: manualMin !== null ? Math.min(0, manualMin) : minAggregate,
    max: manualMax !== null ? Math.max(0, manualMax) : maxAggregate,
  });
  const metricScale = createMetricScale(metricDomain, frame.plotHeight);
  // Positive values extend up from the zero line and negative values down; the
  // calendar band stays below the baseline at y < 0.
  const zeroY = metricScale(0);

  const eventSeriesValue = new Map<string, number>();
  for (const event of metricEvents) {
    const periodStartMs = periodStartDate(
      periodIndexFor(event.startMs, periodDays),
      periodDays,
    ).getTime();
    eventSeriesValue.set(
      event.id,
      aggregateByCategory.get(event.category)?.get(periodStartMs) ?? 0,
    );
  }

  const areaMarks: AreaMark[] = [];
  const bandMarks: BandMark[] = [];
  const boxMarks: BoxMark[] = [];
  const ruleMarks: RuleMark[] = [];
  const lineMarks: LineMark[] = [];
  const intervalMarks: IntervalMark[] = [];
  const intervals: IntervalMark[] = [];
  const points: PointMark[] = [];
  const labels: GogScene['labels'] = [];
  const days: CalendarDayMark[] = [];

  // One shared plot surface above the baseline and one calendar band below it.
  areaMarks.push({
    kind: 'area',
    x0: xFrom,
    x1: xTo,
    y0: -frame.calendarHeight,
    y1: 0,
    fill: '#0a1220',
    opacity: 0.72,
  });
  areaMarks.push({
    kind: 'area',
    x0: xFrom,
    x1: xTo,
    y0: 0,
    y1: frame.plotHeight,
    fill: '#0b1424',
    opacity: 0.32,
  });

  const orderedCategories = [...byPeriod.keys()].sort((a, b) => {
    if (config.seriesOrder === 'name') return a.localeCompare(b, 'sv-SE');
    return (categoryTotals.get(b) ?? 0) - (categoryTotals.get(a) ?? 0);
  });

  if (customSeries.length > 0) {
    const seriesById = new Map(customSeries.map((series) => [series.spec.id, series]));
    // Bands sit behind every line and mark so the two edge series stay legible.
    for (const band of config.bands) {
      const lower = seriesById.get(band.lowerSeriesId);
      const upper = seriesById.get(band.upperSeriesId);
      if (!lower || !upper) continue;
      for (const run of bandRuns(periods, lower.values, upper.values)) {
        if (run.length < 2) continue;
        bandMarks.push({
          kind: 'band',
          upper: run.map((period) => ({
            x: timeToX(frame, period.periodStartMs + periodMs / 2),
            y: metricScale(period.upper),
          })),
          lower: run.map((period) => ({
            x: timeToX(frame, period.periodStartMs + periodMs / 2),
            y: metricScale(period.lower),
          })),
          fill: band.color ?? lower.color,
          opacity: band.opacity,
          stroke: band.color ?? lower.color,
          strokeOpacity: 0.35,
        });
      }
    }

    for (const series of customSeries) {
      const { spec, color, values, samples } = series;
      if (spec.mark === 'box') {
        for (const periodStartMs of periods) {
          const bucket = samples.get(periodStartMs);
          const stats = bucket ? computeBoxStats(bucket) : null;
          if (!stats) continue;
          const halfWidth = (config.boxWidth * periodMs) / 2;
          const middle = periodStartMs + periodMs / 2;
          boxMarks.push({
            kind: 'box',
            x0: timeToX(frame, middle - halfWidth),
            x1: timeToX(frame, middle + halfWidth),
            min: metricScale(stats.min),
            q1: metricScale(stats.q1),
            median: metricScale(stats.median),
            q3: metricScale(stats.q3),
            max: metricScale(stats.max),
            count: stats.count,
            stroke: color,
            fill: color,
            opacity: spec.fillOpacity ?? 0.22,
            width: spec.lineWidth ?? 1.1,
          });
        }
        continue;
      }

      for (const run of valueRuns(periods, values)) {
        const seriesPoints = run.map((point) => ({
          x: timeToX(frame, point.periodStartMs + periodMs / 2),
          y: metricScale(point.value),
        }));
        if (spec.mark === 'points') {
          for (const point of seriesPoints) {
            points.push({
              kind: 'point',
              x: point.x,
              y: point.y,
              r: spec.pointRadius ?? config.pointRadius,
              fill: color,
              selected: false,
            });
          }
          continue;
        }
        if (seriesPoints.length < 2) {
          if (config.showPeriodPoints) {
            const only = seriesPoints[0];
            if (only) {
              points.push({
                kind: 'point',
                x: only.x,
                y: only.y,
                r: spec.pointRadius ?? config.pointRadius,
                fill: color,
                selected: false,
              });
            }
          }
          continue;
        }
        lineMarks.push({
          kind: 'line',
          points: seriesPoints,
          stroke: color,
          width: spec.lineWidth ?? config.lineWidth,
          opacity: 0.95,
          strokeOpacity: 1,
          dash: [],
          fill: spec.mark === 'area' ? color : undefined,
          fillOpacity: spec.fillOpacity ?? config.fillOpacity,
          base: zeroY,
          curve: spec.curve ?? config.curve,
          selected: false,
        });
        if (config.showPeriodPoints) {
          for (const point of seriesPoints) {
            points.push({
              kind: 'point',
              x: point.x,
              y: point.y,
              r: spec.pointRadius ?? config.pointRadius,
              fill: color,
              selected: false,
            });
          }
        }
      }
    }
  }

  const filledCategories = new Set(
    config.fillMode === 'all'
      ? orderedCategories
      : config.fillMode === 'top'
        ? orderedCategories.slice(0, 1)
        : [],
  );
  if (customSeries.length === 0) {
    orderedCategories.forEach((category) => {
      const values = aggregateByCategory.get(category);
      if (!values) return;
      const color = seriesColorByCategory.get(category) ?? '#38bdf8';
      const seriesPoints = periods.map((periodStartMs) => {
        const middle = periodStartMs + periodMs / 2;
        return {
          x: timeToX(frame, middle),
          y: metricScale(values.get(periodStartMs) ?? 0),
        };
      });
      if (seriesPoints.length < 2) return;
      const wantsFill = filledCategories.has(category);
      if (!config.showSeriesLine && !wantsFill) return;
      lineMarks.push({
        kind: 'line',
        points: seriesPoints,
        stroke: color,
        width: config.lineWidth,
        opacity: config.showSeriesLine ? 0.95 : 0,
        strokeOpacity: config.showSeriesLine ? 1 : 0,
        dash: [],
        fill: wantsFill ? color : undefined,
        fillOpacity: config.fillOpacity,
        base: zeroY,
        curve: config.curve,
        selected: false,
      });
      if (config.showPeriodPoints) {
        for (const point of seriesPoints) {
          points.push({
            kind: 'point',
            x: point.x,
            y: point.y,
            r: config.pointRadius,
            fill: color,
            selected: false,
          });
        }
      }
    });
  }

  const weekRuleStroke = '#273449';
  const nowRuleStroke = '#22d3ee';
  const calendarBottom = -frame.calendarHeight;
  const cell = Math.max(frame.calendarCell, 1);
  const header = Math.max(frame.calendarHeader, 0);
  const gapY = Math.min(5, cell * 0.1);

  const firstPeriodIndex = periodIndexFor(sceneFromMs, periodDays);
  const lastPeriodIndex = periodIndexFor(sceneToMs, periodDays);
  for (
    let index = firstPeriodIndex, guard = 0;
    index <= lastPeriodIndex && guard < DAY_RANGE_GUARD;
    index += 1, guard += 1
  ) {
    if (days.length >= MAX_DAY_CELLS) break;
    const periodStart = periodStartDate(index, periodDays);
    const periodEnd = addDays(periodStart, periodDays);
    const periodX0 = timeToX(frame, periodStart.getTime());
    const periodX1 = timeToX(frame, periodEnd.getTime());
    const gapX = Math.min(5, Math.abs(periodX1 - periodX0) * 0.1);
    const x0 = Math.min(periodX0, periodX1) + gapX / 2;
    const x1 = Math.max(periodX0, periodX1) - gapX / 2;
    if (x1 <= x0) continue;

    for (let row = 0; row < periodDays; row += 1) {
      if (days.length >= MAX_DAY_CELLS) break;
      const dayDate = addDays(periodStart, row);
      const key = localDayKey(dayDate);
      const stats = dayStats.get(key);
      const count = stats?.count ?? 0;
      const top = -(header + row * cell);
      const bottom = -(header + (row + 1) * cell);
      const y0 = bottom + gapY / 2;
      const y1 = top - gapY / 2;

      let fill = EMPTY_DAY_FILL;
      let opacity = 1;
      if (count > 0 && stats) {
        const dominant = dominantCategory(stats);
        const color = dominant ? colorByCategory.get(dominant) : undefined;
        if (color) {
          fill = color;
          opacity = 0.72 + 0.28 * Math.min(1, Math.sqrt(count / maxDayCount));
        }
      }
      if (key === todayKey) {
        fill = TODAY_DAY_FILL;
        opacity = 1;
      }
      if (selectedDayKeys.has(key)) {
        fill = SELECTED_DAY_FILL;
        opacity = 1;
      }

      intervalMarks.push({
        kind: 'interval',
        x0,
        x1,
        y0,
        y1,
        fill,
        opacity,
        selected: false,
      });
      days.push({
        dayKey: key,
        x0,
        x1,
        y0,
        y1,
        color: fill,
        count,
        isToday: key === todayKey,
        selected: selectedDayKeys.has(key),
        isSunday: dayDate.getDay() === 0,
        firstEventId: stats?.firstEventId,
        eventIds: stats?.eventIds ?? [],
      });
    }
  }

  const showDays = frame.pixelsPerDay >= 26;
  const periodWidth = periodDays * frame.pixelsPerDay;
  const showWeeks = periodWidth >= 8;
  const showWeekLabels = periodWidth >= (periodDays === 7 ? 12 : 20);

  if (showDays && config.showDayRules) {
    let dayCursor = startOfLocalDay(new Date(sceneFromMs));
    for (let guard = 0; guard < 400 && dayCursor.getTime() <= sceneToMs; guard += 1) {
      ruleMarks.push({
        kind: 'rule',
        x: timeToX(frame, dayCursor.getTime()),
        y0: 0,
        y1: frame.plotHeight,
        stroke: '#1e293b',
        width: 0.7,
        dash: [],
        opacity: 0.6,
      });
      dayCursor = addDays(dayCursor, 1);
    }
  }

  if (showWeeks) {
    for (const start of periods) {
      if (start > sceneToMs) continue;
      if (config.showWeekRules) {
        ruleMarks.push({
          kind: 'rule',
          x: timeToX(frame, start),
          y0: calendarBottom,
          y1: frame.plotHeight,
          stroke: weekRuleStroke,
          width: 0.9,
          dash: [3, 5],
          opacity: 0.75,
        });
      }
      if (showWeekLabels) {
        labels.push({
          kind: 'week',
          text: periodLabel(new Date(start), periodDays),
          x: timeToX(frame, start + periodMs / 2),
        });
      }
    }
  }

  const months = monthSegments(sceneFromMs, sceneToMs);
  // Month ticks reach a little toward the hub; January reaches deeper so the
  // start/end of each year is visible in the middle of the wheel. The inward
  // length grows smoothly with the bend instead of jumping at the flat edge.
  const bendProgress = Math.min(1, Math.max(0, frame.k / 0.25));
  const monthTick = 8 + 12 * bendProgress;
  const yearTick = 12 + 42 * bendProgress;
  for (const month of months) {
    const { start, labelAt } = month;
    const date = new Date(start);
    const x = timeToX(frame, start);
    if (start >= sceneFromMs && start <= sceneToMs) {
      if (config.showMonthRules) {
        ruleMarks.push({
          kind: 'rule',
          x,
          y0: calendarBottom - monthTick,
          y1: frame.plotHeight,
          stroke: '#475569',
          width: 1.1,
          dash: [],
          opacity: 0.8,
        });
        if (date.getMonth() === 0) {
          ruleMarks.push({
            kind: 'rule',
            x,
            y0: calendarBottom - yearTick,
            y1: frame.plotHeight,
            stroke: '#94a3b8',
            width: 1.5,
            dash: [],
            opacity: 0.9,
          });
        }
      }
    }
    labels.push({
      kind: 'month',
      text: monthShort(date),
      x: timeToX(frame, labelAt),
    });
  }

  // One year label per calendar year in the visible window. They are drawn
  // inside the month labels and follow the bend, so a rolling year shows both
  // of its years around the hub instead of a single horizontal year. Partial
  // years at the seam keep their label: the seam clips it to its own side, so
  // the year slides in behind the seam instead of being culled.
  const firstYear = new Date(fromMs).getFullYear();
  const lastYear = new Date(toMs).getFullYear();
  for (let year = firstYear; year <= lastYear; year += 1) {
    const yearStart = new Date(year, 0, 1).getTime();
    const yearEnd = new Date(year + 1, 0, 1).getTime();
    const start = Math.max(yearStart, fromMs);
    const end = Math.min(yearEnd, toMs);
    if (end <= start) continue;
    labels.push({
      kind: 'year',
      text: String(year),
      x: timeToX(frame, (start + end) / 2),
    });
  }

  if (config.showNowLine && input.nowMs >= sceneFromMs && input.nowMs <= sceneToMs) {
    ruleMarks.push({
      kind: 'rule',
      x: timeToX(frame, input.nowMs),
      y0: calendarBottom,
      y1: frame.plotHeight,
      stroke: nowRuleStroke,
      width: 1.6,
      dash: [4, 4],
      opacity: 0.9,
    });
  }

  for (const event of metricEvents) {
    const start = timeToX(frame, event.startMs);
    const rawEnd = timeToX(
      frame,
      Math.max(event.endMs ?? event.startMs + MIN_EVENT_MS, event.startMs + MIN_EVENT_MS),
    );
    const end = Math.max(rawEnd, start + Math.max(4, frame.pixelsPerDay * 0.5));
    const seriesValue = eventSeriesValue.get(event.id) ?? 0;
    const seriesY = metricScale(seriesValue);
    const selected = selectedIds.has(event.id);
    if (config.showEventBars) {
      // Keep very small bars visible without letting the minimum-height rule
      // push a negative value above the zero line (or vice versa).
      let barY = seriesY;
      if (seriesValue > 0) barY = Math.max(seriesY, zeroY + 2);
      else if (seriesValue < 0) barY = Math.min(seriesY, zeroY - 2);
      intervals.push({
        kind: 'interval',
        x0: start,
        x1: end,
        y0: zeroY,
        y1: barY,
        fill: event.color,
        opacity: 1,
        id: event.id,
        title: event.title,
        selected,
      });
    }
    if (config.pointMode === 'none') continue;
    if (config.pointMode === 'selected' && !selected) continue;
    points.push({
      kind: 'point',
      x: (start + end) / 2,
      y: seriesY,
      r: selected ? Math.max(3.8, config.pointRadius + 1.2) : config.pointRadius,
      fill: selected ? '#f8fafc' : event.color,
      stroke: selected ? '#e2e8f0' : undefined,
      id: event.id,
      selected,
    });
  }

  intervals.sort(
    (a, b) => Number(a.selected) - Number(b.selected) || a.y1 - b.y1,
  );

  const marks: GogMark[] = [
    ...areaMarks,
    ...bandMarks,
    ...ruleMarks,
    ...lineMarks,
    ...boxMarks,
    ...intervalMarks,
    ...points,
  ];

  return {
    marks,
    intervals,
    labels,
    days,
    valueMin: metricDomain.min,
    valueMax: metricDomain.max,
  };
}

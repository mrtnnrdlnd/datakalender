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
}

export interface BuildSceneInput {
  frame: ProjectionFrame;
  events: readonly VizEvent[];
  window: { from: string; to: string };
  maxMetricValue: number;
  /** Lowest event value in the window; negative values are drawn below zero. */
  minMetricValue?: number;
  selectedEventId: string | null;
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
      };
      stats.set(key, day);
    }
    day.count += 1;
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
  const { frame, events, window, maxMetricValue, minMetricValue = 0, selectedEventId } = input;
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

  const colorByCategory = new Map<string, string>();
  for (const event of events) {
    if (!colorByCategory.has(event.category)) {
      colorByCategory.set(event.category, event.color);
    }
  }

  const dayStats = collectDayStats(events);
  let maxDayCount = 1;
  for (const day of dayStats.values()) maxDayCount = Math.max(maxDayCount, day.count);
  const todayKey = localDayKey(new Date(input.nowMs));
  const selectedEvent = events.find((event) => event.id === selectedEventId);
  const selectedDayKey = selectedEvent
    ? localDayKey(new Date(selectedEvent.startMs))
    : null;

  const periodDays = clampPeriodDays(frame.periodDays);
  const periodMs = periodDays * DAY_MS;

  // One shared series per category and calendar period. Missing periods are
  // zero, so the lines and filled areas stay continuous while panning.
  const byPeriod = new Map<string, Map<number, number>>();
  const categoryTotals = new Map<string, number>();
  for (const event of events) {
    const periodStartMs = periodStartDate(
      periodIndexFor(event.startMs, periodDays),
      periodDays,
    ).getTime();
    let series = byPeriod.get(event.category);
    if (!series) {
      series = new Map();
      byPeriod.set(event.category, series);
    }
    series.set(periodStartMs, (series.get(periodStartMs) ?? 0) + event.value);
    categoryTotals.set(
      event.category,
      (categoryTotals.get(event.category) ?? 0) + event.value,
    );
  }

  const periods = periodStartsBetween(sceneFromMs, sceneToMs + periodMs, periodDays);
  let maxPeriod = 0;
  let minPeriod = 0;
  for (const series of byPeriod.values()) {
    for (const periodStartMs of periods) {
      const sum = series.get(periodStartMs) ?? 0;
      if (sum > maxPeriod) maxPeriod = sum;
      if (sum < minPeriod) minPeriod = sum;
    }
  }
  const metricDomain = normalizeMetricDomain({
    min: Math.min(0, minMetricValue, minPeriod),
    max: Math.max(0, maxMetricValue, maxPeriod),
  });
  const metricScale = createMetricScale(metricDomain, frame.plotHeight);
  // Positive values extend up from the zero line and negative values down; the
  // calendar band stays below the baseline at y < 0.
  const zeroY = metricScale(0);

  const eventPeriodSum = new Map<string, number>();
  for (const event of events) {
    const periodStartMs = periodStartDate(
      periodIndexFor(event.startMs, periodDays),
      periodDays,
    ).getTime();
    eventPeriodSum.set(
      event.id,
      byPeriod.get(event.category)?.get(periodStartMs) ?? 0,
    );
  }

  const areaMarks: AreaMark[] = [];
  const ruleMarks: RuleMark[] = [];
  const lineMarks: LineMark[] = [];
  const intervalMarks: IntervalMark[] = [];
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

  const orderedCategories = [...byPeriod.keys()].sort(
    (a, b) => (categoryTotals.get(b) ?? 0) - (categoryTotals.get(a) ?? 0),
  );
  orderedCategories.forEach((category, index) => {
    const series = byPeriod.get(category);
    if (!series) return;
    const points = periods.map((periodStartMs) => {
      const middle = periodStartMs + periodMs / 2;
      return {
        x: timeToX(frame, middle),
        y: metricScale(series.get(periodStartMs) ?? 0),
      };
    });
    if (points.length < 2) return;
    lineMarks.push({
      kind: 'line',
      points,
      stroke: colorByCategory.get(category) ?? '#38bdf8',
      width: index === 0 ? 3 : 2.2,
      opacity: 0.95,
      dash: [],
      fill: index === 0 ? colorByCategory.get(category) : undefined,
      fillOpacity: 0.24,
      base: zeroY,
      selected: false,
    });
  });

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
      if (key === selectedDayKey) {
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
        selected: key === selectedDayKey,
        isSunday: dayDate.getDay() === 0,
        firstEventId: stats?.firstEventId,
      });
    }
  }

  const showDays = frame.pixelsPerDay >= 26;
  const periodWidth = periodDays * frame.pixelsPerDay;
  const showWeeks = periodWidth >= 8;
  const showWeekLabels = periodWidth >= (periodDays === 7 ? 12 : 20);

  if (showDays) {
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

  if (input.nowMs >= sceneFromMs && input.nowMs <= sceneToMs) {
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

  const intervals: IntervalMark[] = [];
  const points: PointMark[] = [];

  for (const event of events) {
    const start = timeToX(frame, event.startMs);
    const rawEnd = timeToX(
      frame,
      Math.max(event.endMs ?? event.startMs + MIN_EVENT_MS, event.startMs + MIN_EVENT_MS),
    );
    const end = Math.max(rawEnd, start + Math.max(4, frame.pixelsPerDay * 0.5));
    const periodSum = eventPeriodSum.get(event.id) ?? 0;
    const seriesY = metricScale(periodSum);
    // Keep very small bars visible without letting the minimum-height rule
    // push a negative value above the zero line (or vice versa).
    let barY = seriesY;
    if (periodSum > 0) barY = Math.max(seriesY, zeroY + 2);
    else if (periodSum < 0) barY = Math.min(seriesY, zeroY - 2);
    const selected = event.id === selectedEventId;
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
    if (selected) {
      points.push({
        kind: 'point',
        x: (start + end) / 2,
        y: seriesY,
        r: 3.8,
        fill: '#f8fafc',
        stroke: '#e2e8f0',
        id: event.id,
        selected: true,
      });
    }
  }

  intervals.sort(
    (a, b) => Number(a.selected) - Number(b.selected) || a.y1 - b.y1,
  );

  const marks: GogMark[] = [
    ...areaMarks,
    ...ruleMarks,
    ...lineMarks,
    ...intervalMarks,
    ...points,
  ];

  return { marks, intervals, labels, days, valueMin: metricDomain.min, valueMax: metricDomain.max };
}

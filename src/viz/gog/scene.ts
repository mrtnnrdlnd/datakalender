import {
  isoWeekNumber,
  localDayKey,
  monthShort,
  startOfWeek,
} from '../../core/calendar';
import { DAY_MS, addDays, startOfLocalDay } from '../../core/time';
import {
  SCENE_OVERSCAN_DAYS,
  YEAR_DAYS,
  timeToX,
  type ProjectionFrame,
} from './projection';
import { createMetricScale } from './scales';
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

function monthStarts(fromMs: number, toMs: number): number[] {
  const first = new Date(fromMs);
  const cursor = new Date(first.getFullYear(), first.getMonth(), 1);
  const starts: number[] = [];
  for (let guard = 0; guard < 96 && cursor.getTime() <= toMs; guard += 1) {
    if (cursor.getTime() >= fromMs) starts.push(cursor.getTime());
    cursor.setMonth(cursor.getMonth() + 1);
  }
  return starts;
}

function weekStartsBetween(fromMs: number, toMs: number): number[] {
  const starts: number[] = [];
  let cursor = startOfWeek(new Date(fromMs));
  for (let guard = 0; guard < 200 && cursor.getTime() <= toMs; guard += 1) {
    starts.push(cursor.getTime());
    cursor = addDays(cursor, 7);
  }
  return starts;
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
  const { frame, events, window, maxMetricValue, selectedEventId } = input;
  const fromMs = Date.parse(window.from);
  const toMs = Date.parse(window.to);
  // Render extra weeks outside the viewport so cells and series slide in from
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

  // One shared weekly series per category. Missing weeks are zero, so the line
  // and its filled area are continuous instead of popping between buckets.
  const weekly = new Map<string, Map<number, number>>();
  const categoryTotals = new Map<string, number>();
  for (const event of events) {
    const weekStartMs = startOfWeek(new Date(event.startMs)).getTime();
    let byWeek = weekly.get(event.category);
    if (!byWeek) {
      byWeek = new Map();
      weekly.set(event.category, byWeek);
    }
    byWeek.set(weekStartMs, (byWeek.get(weekStartMs) ?? 0) + event.value);
    categoryTotals.set(
      event.category,
      (categoryTotals.get(event.category) ?? 0) + event.value,
    );
  }

  const weeks = weekStartsBetween(sceneFromMs, sceneToMs + 7 * DAY_MS);
  let maxWeekly = 1;
  for (const byWeek of weekly.values()) {
    for (const weekStartMs of weeks) {
      const sum = byWeek.get(weekStartMs) ?? 0;
      if (sum > maxWeekly) maxWeekly = sum;
    }
  }
  const scaleMax = Math.max(1, maxMetricValue, maxWeekly);
  const metricScale = createMetricScale(scaleMax, frame.plotHeight);

  const eventWeekSum = new Map<string, number>();
  for (const event of events) {
    const weekStartMs = startOfWeek(new Date(event.startMs)).getTime();
    eventWeekSum.set(event.id, weekly.get(event.category)?.get(weekStartMs) ?? 0);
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

  const orderedCategories = [...weekly.keys()].sort(
    (a, b) => (categoryTotals.get(b) ?? 0) - (categoryTotals.get(a) ?? 0),
  );
  orderedCategories.forEach((category, index) => {
    const byWeek = weekly.get(category);
    if (!byWeek) return;
    const points = weeks.map((weekStartMs) => {
      const weekEndMs = addDays(new Date(weekStartMs), 7).getTime();
      const middle = (weekStartMs + weekEndMs) / 2;
      return {
        x: timeToX(frame, middle),
        y: metricScale(byWeek.get(weekStartMs) ?? 0),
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
      selected: false,
    });
  });

  const weekRuleStroke = '#273449';
  const nowRuleStroke = '#22d3ee';
  const calendarBottom = -frame.calendarHeight;
  const cell = Math.max(frame.calendarCell, 1);
  const header = Math.max(frame.calendarHeader, 0);
  const gapY = Math.min(5, cell * 0.1);

  let cursor = startOfWeek(new Date(sceneFromMs));
  const lastWeekStart = startOfWeek(new Date(sceneToMs));
  const lastDay = addDays(lastWeekStart, 6).getTime();
  for (let guard = 0; guard < DAY_RANGE_GUARD; guard += 1) {
    if (cursor.getTime() > lastDay) break;
    if (days.length >= MAX_DAY_CELLS) break;
    const weekStart = startOfWeek(cursor);
    const weekEnd = addDays(weekStart, 7);
    const weekX0 = timeToX(frame, weekStart.getTime());
    const weekX1 = timeToX(frame, weekEnd.getTime());
    const key = localDayKey(cursor);
    const stats = dayStats.get(key);
    const count = stats?.count ?? 0;
    const row = (cursor.getDay() + 6) % 7;
    const top = -(header + row * cell);
    const bottom = -(header + (row + 1) * cell);
    const gapX = Math.min(5, Math.abs(weekX1 - weekX0) * 0.1);
    const x0 = Math.min(weekX0, weekX1) + gapX / 2;
    const x1 = Math.max(weekX0, weekX1) - gapX / 2;
    if (x1 > x0) {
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
        firstEventId: stats?.firstEventId,
      });
    }
    cursor = addDays(cursor, 1);
  }

  const showDays = frame.pixelsPerDay >= 26;
  const showWeeks = frame.pixelsPerDay >= 5;
  const showWeekLabels = showWeeks && 7 * frame.pixelsPerDay >= 34;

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
    let weekCursor = startOfWeek(new Date(sceneFromMs));
    for (let guard = 0; guard < 200 && weekCursor.getTime() <= sceneToMs; guard += 1) {
      const start = weekCursor.getTime();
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
          text: String(isoWeekNumber(weekCursor)),
          x: timeToX(frame, start + (7 * DAY_MS) / 2),
        });
      }
      weekCursor = addDays(weekCursor, 7);
    }
  }

  const months = monthStarts(sceneFromMs, sceneToMs);
  // Month ticks reach a little toward the hub; January reaches deeper so the
  // start/end of each year is visible in the middle of the wheel. The inward
  // length grows smoothly with the bend instead of jumping at the flat edge.
  const bendProgress = Math.min(1, Math.max(0, frame.k / 0.25));
  const monthTick = 8 + 12 * bendProgress;
  const yearTick = 12 + 42 * bendProgress;
  for (let index = 0; index < months.length; index += 1) {
    const start = months[index];
    if (start === undefined) continue;
    const next = months[index + 1] ?? sceneToMs;
    const date = new Date(start);
    const x = timeToX(frame, start);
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
    labels.push({
      kind: 'month',
      text: monthShort(date),
      x: timeToX(frame, (start + next) / 2),
    });
  }

  // One year label per calendar year in the visible window. They are drawn
  // inside the month labels and follow the bend, so a rolling year shows both
  // of its years around the hub instead of a single horizontal year.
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
    const seriesY = Math.max(metricScale(eventWeekSum.get(event.id) ?? 0), 0);
    const selected = event.id === selectedEventId;
    intervals.push({
      kind: 'interval',
      x0: start,
      x1: end,
      y0: 0,
      y1: Math.max(seriesY, event.value > 0 ? 2 : 0),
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

  return { marks, intervals, labels, days, valueMax: scaleMax };
}

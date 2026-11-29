import {
  isoWeekNumber,
  localDayKey,
  monthShort,
  startOfWeek,
} from '../../core/calendar';
import { DAY_MS, addDays, startOfLocalDay } from '../../core/time';
import {
  computeProjection,
  timeToX,
  type ProjectionFrame,
} from './projection';
import { createLaneScale, createMetricScale } from './scales';
import {
  GogSceneSchema,
  type CalendarDayMark,
  type GogMark,
  type GogScene,
  type IntervalMark,
  type PointMark,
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

export interface VizLane {
  name: string;
  color: string;
  count: number;
}

export interface BuildSceneInput {
  frame: ProjectionFrame;
  events: readonly VizEvent[];
  lanes: readonly VizLane[];
  window: { from: string; to: string };
  maxMetricValue: number;
  selectedEventId: string | null;
  nowMs: number;
}

const EMPTY_LANE: VizLane = { name: '(inga)', color: '#1e293b', count: 0 };
const EMPTY_DAY_FILL = '#121a2a';
const TODAY_DAY_FILL = '#dbe3ee';
const SELECTED_DAY_FILL = '#f8fafc';
const MIN_EVENT_MS = 30 * 60 * 1000;
const MAX_DAY_CELLS = 400;
const DAY_RANGE_GUARD = 430;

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
  for (let guard = 0; guard < 64 && cursor.getTime() <= toMs; guard += 1) {
    if (cursor.getTime() >= fromMs) starts.push(cursor.getTime());
    cursor.setMonth(cursor.getMonth() + 1);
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
  const lanes = input.lanes.length > 0 ? input.lanes : [EMPTY_LANE];
  const laneScale = createLaneScale(
    lanes.map((lane) => lane.name),
    frame.plotHeight,
  );
  const metricScale = createMetricScale(maxMetricValue, laneScale.bandwidth());
  const fromMs = Date.parse(window.from);
  const toMs = Date.parse(window.to);
  const xFrom = timeToX(frame, fromMs);
  const xTo = timeToX(frame, toMs);
  const laneByName = new Map(lanes.map((lane) => [lane.name, lane]));
  const dayStats = collectDayStats(events);
  let maxDayCount = 1;
  for (const day of dayStats.values()) maxDayCount = Math.max(maxDayCount, day.count);
  const todayKey = localDayKey(new Date(input.nowMs));
  const selectedEvent = events.find((event) => event.id === selectedEventId);
  const selectedDayKey = selectedEvent
    ? localDayKey(new Date(selectedEvent.startMs))
    : null;

  const marks: GogMark[] = [];
  const labels: GogScene['labels'] = [];
  const days: CalendarDayMark[] = [];

  // The calendar panel and the graph share one surface: the calendar is the
  // band below the baseline, the graph the band above it.
  marks.push({
    kind: 'area',
    x0: xFrom,
    x1: xTo,
    y0: -frame.calendarHeight,
    y1: 0,
    fill: '#0a1220',
    opacity: 0.72,
  });

  for (const lane of lanes) {
    const start = laneScale(lane.name);
    if (start === undefined) continue;
    marks.push({
      kind: 'area',
      x0: xFrom,
      x1: xTo,
      y0: start,
      y1: start + laneScale.bandwidth(),
      fill: lane.color,
      opacity: 0.055,
    });
  }

  const weekRuleStroke = '#273449';
  const nowRuleStroke = '#22d3ee';
  const calendarBottom = -frame.calendarHeight;
  const cell = Math.max(frame.calendarCell, 1);
  const header = Math.max(frame.calendarHeader, 0);
  const gapY = Math.min(1.6, cell * 0.08);

  let cursor = startOfWeek(new Date(fromMs));
  for (let guard = 0; guard < DAY_RANGE_GUARD; guard += 1) {
    if (cursor.getTime() > toMs + 7 * DAY_MS) break;
    if (days.length >= MAX_DAY_CELLS) break;
    const weekStart = startOfWeek(cursor);
    const weekEnd = addDays(weekStart, 7);
    const weekX0 = timeToX(frame, weekStart.getTime());
    const weekX1 = timeToX(frame, weekEnd.getTime());
    const visible = Math.max(weekX0, weekX1) >= xFrom && Math.min(weekX0, weekX1) <= xTo;
    if (visible) {
      const key = localDayKey(cursor);
      const stats = dayStats.get(key);
      const count = stats?.count ?? 0;
      const row = (cursor.getDay() + 6) % 7;
      const top = -(header + row * cell);
      const bottom = -(header + (row + 1) * cell);
      const rawLeft = Math.max(Math.min(weekX0, weekX1), xFrom);
      const rawRight = Math.min(Math.max(weekX0, weekX1), xTo);
      if (rawRight > rawLeft) {
        const gapX = Math.min(1.6, (rawRight - rawLeft) * 0.03);
        const x0 = rawLeft + gapX / 2;
        const x1 = rawRight - gapX / 2;
        const y0 = bottom + gapY / 2;
        const y1 = top - gapY / 2;

        let fill = EMPTY_DAY_FILL;
        let opacity = 1;
        if (count > 0 && stats) {
          const dominant = dominantCategory(stats);
          const color = dominant ? laneByName.get(dominant)?.color : undefined;
          if (color) {
            fill = color;
            opacity = 0.55 + 0.45 * Math.min(1, Math.sqrt(count / maxDayCount));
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

        marks.push({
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
    }
    cursor = addDays(cursor, 1);
  }

  const showDays = frame.pixelsPerDay >= 26;
  const showWeeks = frame.pixelsPerDay >= 5;
  const showWeekLabels = showWeeks && 7 * frame.pixelsPerDay >= 34;

  if (showDays) {
    let dayCursor = startOfLocalDay(new Date(fromMs));
    for (let guard = 0; guard < 400 && dayCursor.getTime() <= toMs; guard += 1) {
      const start = dayCursor.getTime();
      if (start >= fromMs) {
        marks.push({
          kind: 'rule',
          x: timeToX(frame, start),
          y0: 0,
          y1: frame.plotHeight,
          stroke: '#1e293b',
          width: 0.7,
          dash: [],
          opacity: 0.6,
        });
      }
      dayCursor = addDays(dayCursor, 1);
    }
  }

  if (showWeeks) {
    let weekCursor = startOfWeek(new Date(fromMs));
    for (let guard = 0; guard < 200 && weekCursor.getTime() <= toMs; guard += 1) {
      const start = weekCursor.getTime();
      if (start >= fromMs) {
        marks.push({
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
            text: `v.${isoWeekNumber(weekCursor)}`,
            x: timeToX(frame, start + (7 * DAY_MS) / 2),
          });
        }
      }
      weekCursor = addDays(weekCursor, 7);
    }
  }

  const months = monthStarts(fromMs, toMs);
  for (let index = 0; index < months.length; index += 1) {
    const start = months[index];
    if (start === undefined) continue;
    const next = months[index + 1] ?? toMs;
    const date = new Date(start);
    marks.push({
      kind: 'rule',
      x: timeToX(frame, start),
      y0: calendarBottom,
      y1: frame.plotHeight,
      stroke: '#475569',
      width: 1.1,
      dash: [],
      opacity: 0.8,
    });
    labels.push({
      kind: 'month',
      text:
        date.getMonth() === 0
          ? `${monthShort(date)} ${date.getFullYear()}`
          : monthShort(date),
      x: timeToX(frame, (start + next) / 2),
    });
  }

  if (input.nowMs >= fromMs && input.nowMs <= toMs) {
    marks.push({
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
    const laneStart = laneScale(event.category);
    if (laneStart === undefined) continue;
    const lane = laneByName.get(event.category);
    if (!lane) continue;
    const start = timeToX(frame, event.startMs);
    const rawEnd = timeToX(
      frame,
      Math.max(event.endMs ?? event.startMs + MIN_EVENT_MS, event.startMs + MIN_EVENT_MS),
    );
    const end = Math.max(rawEnd, start + Math.max(4, frame.pixelsPerDay * 0.5));
    const band = laneScale.bandwidth();
    const y0 = laneStart + band * 0.12;
    const y1 = y0 + metricScale(event.value);
    const selected = event.id === selectedEventId;
    const interval: IntervalMark = {
      kind: 'interval',
      x0: start,
      x1: end,
      y0,
      y1,
      fill: lane.color,
      opacity: selected ? 1 : 0.88,
      id: event.id,
      title: event.title,
      selected,
    };
    intervals.push(interval);
    if (end - start >= 1.2 || selected) {
      points.push({
        kind: 'point',
        x: (start + end) / 2,
        y: y1,
        r: selected ? 3.4 : 2,
        fill: selected ? '#f8fafc' : lane.color,
        stroke: selected ? '#e2e8f0' : undefined,
        selected,
      });
    }
  }

  intervals.sort((a, b) => a.y1 - b.y1);
  marks.push(
    ...intervals.map((interval) => ({ ...interval })),
    ...points,
  );

  return GogSceneSchema.parse({ marks, intervals, labels, days });
}

/** Convenience for tests and storybook-like previews. */
export function projectForInput(input: {
  width: number;
  height: number;
  centerMs: number;
  pixelsPerDay: number;
  laneCount: number;
}): ProjectionFrame {
  return computeProjection(input);
}

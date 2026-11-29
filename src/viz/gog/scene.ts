import { isoWeekNumber, monthShort, startOfWeek } from '../../core/calendar';
import { DAY_MS, addDays, startOfLocalDay } from '../../core/time';
import {
  computeProjection,
  timeToX,
  type ProjectionFrame,
} from './projection';
import { createLaneScale, createMetricScale } from './scales';
import {
  GogSceneSchema,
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
const MIN_EVENT_MS = 30 * 60 * 1000;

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

  const marks: GogMark[] = [];
  const labels: GogScene['labels'] = [];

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

  const showDays = frame.pixelsPerDay >= 26;
  const showWeeks = frame.pixelsPerDay >= 5;
  const showWeekLabels = showWeeks && 7 * frame.pixelsPerDay >= 34;

  if (showDays) {
    let cursor = startOfLocalDay(new Date(fromMs));
    for (let guard = 0; guard < 400 && cursor.getTime() <= toMs; guard += 1) {
      const start = cursor.getTime();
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
        if (frame.pixelsPerDay >= 46) {
          labels.push({
            kind: 'day',
            text: String(cursor.getDate()),
            x: timeToX(frame, start + 12 * 60 * 60 * 1000),
          });
        }
      }
      cursor = addDays(cursor, 1);
    }
  }

  if (showWeeks) {
    let cursor = startOfWeek(new Date(fromMs));
    for (let guard = 0; guard < 200 && cursor.getTime() <= toMs; guard += 1) {
      const start = cursor.getTime();
      if (start >= fromMs) {
        marks.push({
          kind: 'rule',
          x: timeToX(frame, start),
          y0: 0,
          y1: frame.plotHeight,
          stroke: '#273449',
          width: 0.9,
          dash: [3, 5],
          opacity: 0.75,
        });
        if (showWeekLabels) {
          labels.push({
            kind: 'week',
            text: `v.${isoWeekNumber(cursor)}`,
            x: timeToX(frame, start + (7 * DAY_MS) / 2),
          });
        }
      }
      cursor = addDays(cursor, 7);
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
      y0: 0,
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
      y0: 0,
      y1: frame.plotHeight,
      stroke: '#22d3ee',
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
    const end = Math.max(
      rawEnd,
      start + Math.max(4, frame.pixelsPerDay * 0.5),
    );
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

  return GogSceneSchema.parse({ marks, intervals, labels });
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

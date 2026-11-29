import { describe, expect, it } from 'vitest';
import { DAY_MS } from '../../core/time';
import { hitTestIntervals } from './marks.canvas';
import {
  computeProjection,
  windowDaysFor,
  wheelGeometry,
  YEAR_DAYS,
} from './projection';
import { buildWheelScene, type VizEvent, type VizLane } from './scene';

const CENTER = Date.UTC(2026, 5, 15, 12);
const SIZE = { width: 1200, height: 800 };
const LANES: VizLane[] = [
  { name: 'Fokus', color: '#38bdf8', count: 1 },
  { name: 'Möte', color: '#a78bfa', count: 1 },
];
const EVENTS: VizEvent[] = [
  {
    id: 'event-1',
    title: 'Djuparbete',
    category: 'Fokus',
    startMs: CENTER - 2 * DAY_MS,
    endMs: CENTER - 1.5 * DAY_MS,
    value: 8,
    color: '#38bdf8',
  },
  {
    id: 'event-2',
    title: 'Möte',
    category: 'Möte',
    startMs: CENTER + DAY_MS,
    endMs: CENTER + 1.2 * DAY_MS,
    value: 4,
    color: '#a78bfa',
  },
];

function flatFrame() {
  const frame = computeProjection({
    ...SIZE,
    centerMs: CENTER,
    pixelsPerDay: 20,
    laneCount: LANES.length,
  });
  const days = windowDaysFor(frame);
  return {
    frame,
    window: {
      from: new Date(CENTER - (days * DAY_MS) / 2).toISOString(),
      to: new Date(CENTER + (days * DAY_MS) / 2).toISOString(),
    },
  };
}

describe('wheel scene builder', () => {
  it('builds lane areas, rules, intervals and points in the flat mode', () => {
    const { frame, window } = flatFrame();
    const scene = buildWheelScene({
      frame,
      events: EVENTS,
      lanes: LANES,
      window,
      maxMetricValue: 8,
      selectedEventId: 'event-1',
      nowMs: CENTER,
    });

    expect(scene.intervals).toHaveLength(2);
    expect(scene.marks.filter((mark) => mark.kind === 'area')).toHaveLength(2);
    expect(scene.marks.some((mark) => mark.kind === 'rule')).toBe(true);
    expect(scene.marks.filter((mark) => mark.kind === 'point')).toHaveLength(2);
    expect(scene.labels.some((label) => label.kind === 'month')).toBe(true);
    expect(scene.intervals.find((mark) => mark.id === 'event-1')?.selected).toBe(true);
  });

  it('hit-tests the selected interval through inverse coordinates', () => {
    const { frame, window } = flatFrame();
    const scene = buildWheelScene({
      frame,
      events: EVENTS,
      lanes: LANES,
      window,
      maxMetricValue: 8,
      selectedEventId: null,
      nowMs: CENTER,
    });
    const target = scene.intervals.find((mark) => mark.id === 'event-2');
    expect(target).toBeDefined();
    if (!target) return;
    const x = (target.x0 + target.x1) / 2;
    const y = (target.y0 + target.y1) / 2;
    expect(hitTestIntervals(scene.intervals, x, y)?.id).toBe('event-2');
    expect(hitTestIntervals(scene.intervals, x, y + 500)).toBeNull();
  });

  it('spans the whole ring in the closed wheel', () => {
    const geometry = wheelGeometry(SIZE.width, SIZE.height, LANES.length);
    const frame = computeProjection({
      ...SIZE,
      centerMs: CENTER,
      pixelsPerDay: geometry.wheelPixelsPerDay,
      laneCount: LANES.length,
    });
    const scene = buildWheelScene({
      frame,
      events: EVENTS,
      lanes: LANES,
      window: {
        from: new Date(CENTER - (YEAR_DAYS * DAY_MS) / 2).toISOString(),
        to: new Date(CENTER + (YEAR_DAYS * DAY_MS) / 2).toISOString(),
      },
      maxMetricValue: 8,
      selectedEventId: null,
      nowMs: CENTER,
    });
    expect(frame.k).toBe(1);
    const area = scene.marks.find((mark) => mark.kind === 'area');
    expect(area?.kind).toBe('area');
    if (area?.kind !== 'area') return;
    expect(Math.abs(area.x1 - area.x0)).toBeCloseTo(frame.W_year, 4);
    expect(scene.intervals).toHaveLength(2);
  });
});

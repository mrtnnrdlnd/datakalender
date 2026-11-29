import { describe, expect, it } from 'vitest';
import { DAY_MS } from '../../core/time';
import { hitTestDays, hitTestIntervals } from './marks.canvas';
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
    expect(scene.marks.filter((mark) => mark.kind === 'area')).toHaveLength(3);
    expect(scene.marks.some((mark) => mark.kind === 'rule')).toBe(true);
    expect(scene.marks.filter((mark) => mark.kind === 'point')).toHaveLength(2);
    expect(scene.labels.some((label) => label.kind === 'month')).toBe(true);
    expect(scene.labels.some((label) => label.kind === 'week')).toBe(true);
    expect(scene.intervals.find((mark) => mark.id === 'event-1')?.selected).toBe(true);
  });

  it('places the week calendar under the shared baseline', () => {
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

    expect(scene.days.length).toBeGreaterThanOrEqual(49);
    expect(scene.days.length % 7).toBe(0);
    expect(scene.days.every((day) => day.y1 <= 0 && day.y0 < 0)).toBe(true);

    const calendarArea = scene.marks.find(
      (mark) => mark.kind === 'area' && mark.y1 === 0,
    );
    expect(calendarArea?.kind).toBe('area');
    if (calendarArea?.kind !== 'area') return;
    expect(calendarArea.y0).toBeCloseTo(-frame.calendarHeight, 5);

    const selectedDay = scene.days.find((day) => day.selected);
    expect(selectedDay?.firstEventId).toBe('event-1');
    expect(selectedDay?.color).toBe('#f8fafc');

    const eventDay = scene.days.find((day) => day.firstEventId === 'event-2');
    expect(eventDay?.color).toBe('#a78bfa');
    expect(eventDay?.count).toBe(1);
    if (!eventDay) return;
    expect(
      hitTestDays(scene.days, (eventDay.x0 + eventDay.x1) / 2, (eventDay.y0 + eventDay.y1) / 2),
    ).toBe(eventDay);
    expect(hitTestDays(scene.days, (eventDay.x0 + eventDay.x1) / 2, 40)).toBeNull();
  });

  it('spans the calendar and graph with the same week rules', () => {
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
    const weekRule = scene.marks.find(
      (mark) => mark.kind === 'rule' && mark.dash.length === 2,
    );
    expect(weekRule?.kind).toBe('rule');
    if (weekRule?.kind !== 'rule') return;
    expect(weekRule.y0).toBeCloseTo(-frame.calendarHeight, 5);
    expect(weekRule.y1).toBeCloseTo(frame.plotHeight, 5);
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

  it('spans the whole ring with a calendar ring in the closed wheel', () => {
    const geometry = wheelGeometry(SIZE.width, SIZE.height);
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
    const area = scene.marks.find(
      (mark) => mark.kind === 'area' && mark.y1 > frame.plotHeight * 0.9,
    );
    expect(area?.kind).toBe('area');
    if (area?.kind !== 'area') return;
    expect(Math.abs(area.x1 - area.x0)).toBeCloseTo(frame.W_year, 4);
    expect(scene.intervals).toHaveLength(2);
    expect(scene.days.length).toBeGreaterThan(350);
    expect(scene.days.length).toBeLessThanOrEqual(400);
    expect(scene.days.every((day) => day.y0 < 0 && day.y1 < 0)).toBe(true);
  });
});

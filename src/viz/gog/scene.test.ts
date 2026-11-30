import { describe, expect, it } from 'vitest';
import { DAY_MS } from '../../core/time';
import { DEFAULT_GRAPH_CONFIG } from '../../core/schema/graph.schema';
import { hitTestDays, hitTestIntervals } from './marks.canvas';
import {
  computeProjection,
  defaultPixelsPerDay,
  windowDaysFor,
  wheelGeometry,
  YEAR_DAYS,
} from './projection';
import { buildWheelScene, type VizEvent } from './scene';
import { createMetricScale } from './scales';
import { GogSceneSchema } from './schema';

const CENTER = Date.UTC(2026, 5, 15, 12);
const SIZE = { width: 1200, height: 800 };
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
  it('produces scenes that satisfy the Zod schema', () => {
    const { frame, window } = flatFrame();
    const scene = buildWheelScene({
      frame,
      events: EVENTS,
      window,
      maxMetricValue: 8,
      selectedEventId: null,
      nowMs: CENTER,
    });
    expect(() => GogSceneSchema.parse(scene)).not.toThrow();
  });

  it('labels the partial months on both sides of the window seam', () => {
    const center = Date.UTC(2026, 6, 2, 12);
    const frame = computeProjection({
      ...SIZE,
      centerMs: center,
      pixelsPerDay: wheelGeometry(SIZE.width, SIZE.height).wheelPixelsPerDay,
    });
    const days = windowDaysFor(frame);
    const from = center - (days * DAY_MS) / 2;
    const to = center + (days * DAY_MS) / 2;
    const scene = buildWheelScene({
      frame,
      events: [],
      window: {
        from: new Date(from).toISOString(),
        to: new Date(to).toISOString(),
      },
      maxMetricValue: 1,
      selectedEventId: null,
      nowMs: center,
    });
    const months = scene.labels.filter((label) => label.kind === 'month');
    const left = months
      .filter((label) => label.x < 0)
      .sort((a, b) => a.x - b.x);
    const right = months
      .filter((label) => label.x >= 0)
      .sort((a, b) => a.x - b.x);
    expect(left[0]?.text).toBe('DEC');
    expect(right[right.length - 1]?.text).toBe('JAN');
    expect(left[0]?.x ?? 0).toBeLessThan(
      -frame.W_year / 2 + 4 * frame.pixelsPerDay,
    );
    expect(right[right.length - 1]?.x ?? 0).toBeGreaterThan(
      frame.W_year / 2 - 4 * frame.pixelsPerDay,
    );
  });

  it('keeps one shared plot area with overlaid category series', () => {
    const { frame, window } = flatFrame();
    const scene = buildWheelScene({
      frame,
      events: EVENTS,
      window,
      maxMetricValue: 8,
      selectedEventId: 'event-1',
      nowMs: CENTER,
    });

    // Calendar band and one plot panel; the series themselves are line marks.
    expect(scene.marks.filter((mark) => mark.kind === 'area')).toHaveLength(2);
    expect(scene.marks.filter((mark) => mark.kind === 'line')).toHaveLength(2);
    expect(scene.marks.filter((mark) => mark.kind === 'point')).toHaveLength(1);
    expect(scene.intervals).toHaveLength(2);
    expect(scene.intervals.every((mark) => mark.y0 === 0)).toBe(true);
    const first = scene.intervals.find((mark) => mark.id === 'event-1');
    const second = scene.intervals.find((mark) => mark.id === 'event-2');
    expect(first?.y1 ?? 0).toBeGreaterThan(second?.y1 ?? 0);
    expect(scene.valueMax).toBeGreaterThanOrEqual(8);
    expect(
      scene.marks.filter((mark) => mark.kind === 'interval' && mark.id),
    ).toHaveLength(0);
    expect(scene.labels.some((label) => label.kind === 'month')).toBe(true);
    expect(scene.labels.some((label) => label.kind === 'week')).toBe(true);
    expect(scene.labels.some((label) => label.kind === 'year')).toBe(true);
    expect(
      scene.labels
        .filter((label) => label.kind === 'month')
        .every((label) => !/\d/.test(label.text)),
    ).toBe(true);
    expect(scene.intervals.find((mark) => mark.id === 'event-1')?.selected).toBe(true);
  });

  it('uses the same period for calendar rows, labels and series buckets', () => {
    const periodDays = 3;
    const frame = computeProjection({
      ...SIZE,
      centerMs: CENTER,
      pixelsPerDay: defaultPixelsPerDay(SIZE.width, SIZE.height, periodDays),
      periodDays,
    });
    const days = windowDaysFor(frame);
    const scene = buildWheelScene({
      frame,
      events: EVENTS,
      window: {
        from: new Date(CENTER - (days * DAY_MS) / 2).toISOString(),
        to: new Date(CENTER + (days * DAY_MS) / 2).toISOString(),
      },
      maxMetricValue: 8,
      selectedEventId: null,
      nowMs: CENTER,
    });
    const rows = new Set(
      scene.days.map((day) => Math.round((day.y0 + day.y1) / 2)),
    );
    expect(rows.size).toBe(periodDays);
    const periodLabels = scene.labels.filter((label) => label.kind === 'week');
    expect(periodLabels.length).toBeGreaterThan(0);
    expect(periodLabels.every((label) => /^\d+\/\d+$/.test(label.text))).toBe(true);
    const line = scene.marks.find((mark) => mark.kind === 'line');
    expect(line && line.kind === 'line' ? line.points.length : 0).toBeGreaterThan(1);
  });

  it('sums each category per week on one shared y scale', () => {
    const { frame, window } = flatFrame();
    const scene = buildWheelScene({
      frame,
      window,
      events: [
        {
          id: 'focus-a',
          title: 'Fokus A',
          category: 'Fokus',
          startMs: CENTER,
          endMs: CENTER + 30 * 60 * 1000,
          value: 2,
          color: '#38bdf8',
        },
        {
          id: 'focus-b',
          title: 'Fokus B',
          category: 'Fokus',
          startMs: CENTER + DAY_MS,
          endMs: CENTER + DAY_MS + 30 * 60 * 1000,
          value: 3,
          color: '#38bdf8',
        },
        {
          id: 'meeting',
          title: 'Möte',
          category: 'Möte',
          startMs: CENTER,
          endMs: CENTER + 30 * 60 * 1000,
          value: 4,
          color: '#a78bfa',
        },
      ],
      maxMetricValue: 4,
      selectedEventId: null,
      nowMs: CENTER,
    });

    const focus = scene.intervals.find((mark) => mark.id === 'focus-a');
    const meeting = scene.intervals.find((mark) => mark.id === 'meeting');
    expect(focus?.y0).toBe(0);
    expect(meeting?.y0).toBe(0);
    expect((focus?.y1 ?? 0) / (meeting?.y1 ?? 1)).toBeCloseTo(1.25, 2);
    expect(scene.marks.filter((mark) => mark.kind === 'line')).toHaveLength(2);
  });

  it('places the week calendar under the shared baseline', () => {
    const { frame, window } = flatFrame();
    const scene = buildWheelScene({
      frame,
      events: EVENTS,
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

  it('hit-tests event intervals above the shared baseline', () => {
    const { frame, window } = flatFrame();
    const scene = buildWheelScene({
      frame,
      events: EVENTS,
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
    });
    const scene = buildWheelScene({
      frame,
      events: EVENTS,
      window: {
        from: new Date(CENTER - (YEAR_DAYS * DAY_MS) / 2).toISOString(),
        to: new Date(CENTER + (YEAR_DAYS * DAY_MS) / 2).toISOString(),
      },
      maxMetricValue: 8,
      selectedEventId: null,
      nowMs: CENTER,
    });
    expect(frame.k).toBe(1);
    const calendarArea = scene.marks.find(
      (mark) => mark.kind === 'area' && mark.y1 === 0,
    );
    expect(calendarArea?.kind).toBe('area');
    if (calendarArea?.kind !== 'area') return;
    expect(Math.abs(calendarArea.x1 - calendarArea.x0)).toBeCloseTo(frame.W_year, 4);
    expect(scene.marks.some((mark) => mark.kind === 'area' && mark.y1 > 0)).toBe(true);
    expect(scene.intervals).toHaveLength(2);
    expect(scene.days.length).toBeGreaterThan(350);
    expect(scene.days.length).toBeLessThanOrEqual(400);
    expect(scene.days.every((day) => day.y0 < 0 && day.y1 < 0)).toBe(true);
    expect(() => GogSceneSchema.parse(scene)).not.toThrow();
  });

  it('shares one zero line between positive and negative values', () => {
    const { frame, window } = flatFrame();
    const scene = buildWheelScene({
      frame,
      events: [
        {
          id: 'positive',
          title: 'Varm dag',
          category: 'Väder',
          startMs: CENTER,
          endMs: CENTER + 30 * 60 * 1000,
          value: 4,
          color: '#fbbf24',
        },
        {
          id: 'negative',
          title: 'Kall dag',
          category: 'Väder',
          startMs: CENTER + 14 * DAY_MS,
          endMs: CENTER + 14 * DAY_MS + 30 * 60 * 1000,
          value: -6,
          color: '#38bdf8',
        },
      ],
      window,
      maxMetricValue: 4,
      minMetricValue: -6,
      selectedEventId: null,
      nowMs: CENTER,
    });
    const zeroY = createMetricScale({ min: -6, max: 4 }, frame.plotHeight)(0);
    expect(scene.valueMin).toBe(-6);
    expect(scene.valueMax).toBe(4);
    expect(zeroY).toBeGreaterThan(0);
    const positive = scene.intervals.find((mark) => mark.id === 'positive');
    const negative = scene.intervals.find((mark) => mark.id === 'negative');
    expect(positive?.y0).toBeCloseTo(zeroY, 5);
    expect(negative?.y0).toBeCloseTo(zeroY, 5);
    expect(positive?.y1 ?? 0).toBeGreaterThan(zeroY);
    expect(negative?.y1 ?? Infinity).toBeLessThan(zeroY);
    expect(negative?.y1 ?? -1).toBeGreaterThanOrEqual(0);
    const line = scene.marks.find(
      (mark) => mark.kind === 'line' && mark.fill !== undefined,
    );
    expect(line?.kind === 'line' ? line.base : -1).toBeCloseTo(zeroY, 5);
    expect(scene.days.every((day) => day.y1 <= 0 && day.y0 < 0)).toBe(true);
    expect(() => GogSceneSchema.parse(scene)).not.toThrow();
  });

  it('handles an all-negative metric with zero at the top of the plot', () => {
    const { frame, window } = flatFrame();
    const scene = buildWheelScene({
      frame,
      events: [
        {
          id: 'cold',
          title: 'Kall dag',
          category: 'Väder',
          startMs: CENTER,
          endMs: CENTER + 30 * 60 * 1000,
          value: -5,
          color: '#38bdf8',
        },
      ],
      window,
      maxMetricValue: 0,
      minMetricValue: -5,
      selectedEventId: null,
      nowMs: CENTER,
    });
    expect(scene.valueMin).toBe(-5);
    expect(scene.valueMax).toBe(0);
    const zeroY = createMetricScale({ min: -5, max: 0 }, frame.plotHeight)(0);
    const cold = scene.intervals.find((mark) => mark.id === 'cold');
    expect(cold?.y0).toBeCloseTo(zeroY, 5);
    expect(cold?.y1 ?? Infinity).toBeLessThan(zeroY);
    expect(cold?.y1 ?? -1).toBeGreaterThanOrEqual(0);
    expect(() => GogSceneSchema.parse(scene)).not.toThrow();
  });

  it('aggregates each category period with the configured reducer', () => {
    const { frame, window } = flatFrame();
    const events: VizEvent[] = [
      {
        id: 'a',
        title: 'A',
        category: 'Fokus',
        startMs: CENTER,
        endMs: CENTER + 30 * 60 * 1000,
        value: 2,
        color: '#38bdf8',
      },
      {
        id: 'b',
        title: 'B',
        category: 'Fokus',
        startMs: CENTER + 60 * 60 * 1000,
        endMs: CENTER + 90 * 60 * 1000,
        value: 4,
        color: '#38bdf8',
      },
      {
        id: 'missing-metric',
        title: 'Utan mätvärde',
        category: 'Fokus',
        startMs: CENTER + 2 * 60 * 60 * 1000,
        endMs: CENTER + 2.5 * 60 * 60 * 1000,
        value: 100,
        color: '#38bdf8',
        hasMetric: false,
      },
    ];
    const build = (aggregate: 'sum' | 'mean' | 'min' | 'max' | 'count') =>
      buildWheelScene({
        frame,
        events,
        window,
        maxMetricValue: 10,
        minMetricValue: 0,
        config: {
          ...DEFAULT_GRAPH_CONFIG,
          aggregate,
          yDomainMode: 'manual',
          yMin: 0,
          yMax: 10,
        },
        selectedEventId: null,
        nowMs: CENTER,
      });
    const lineY = (aggregate: 'sum' | 'mean' | 'min' | 'max' | 'count') => {
      const mark = build(aggregate).marks.find(
        (item) => item.kind === 'line' && item.fill !== undefined,
      );
      return mark?.kind === 'line'
        ? Math.max(...mark.points.map((point) => point.y))
        : 0;
    };
    const sumY = lineY('sum');
    const meanY = lineY('mean');
    const countY = lineY('count');
    expect(sumY).toBeGreaterThan(0);
    expect(meanY).toBeCloseTo(sumY / 2, 5);
    expect(countY).toBeCloseTo(sumY / 3, 5);
    expect(lineY('min')).toBeLessThan(meanY);
    expect(lineY('max')).toBeGreaterThan(meanY);
    expect(lineY('max')).toBeLessThan(sumY);
  });

  it('honors series visibility, marks and guide toggles', () => {
    const { frame, window } = flatFrame();
    const scene = buildWheelScene({
      frame,
      events: EVENTS,
      window,
      maxMetricValue: 8,
      selectedEventId: null,
      config: {
        ...DEFAULT_GRAPH_CONFIG,
        hiddenCategories: ['Möte'],
        showSeriesLine: false,
        fillMode: 'none',
        showEventBars: false,
        showDayRules: false,
        showWeekRules: false,
        showMonthRules: false,
        showNowLine: false,
      },
      nowMs: CENTER,
    });
    expect(scene.marks.filter((mark) => mark.kind === 'line')).toHaveLength(0);
    expect(scene.intervals).toHaveLength(0);
    expect(scene.marks.filter((mark) => mark.kind === 'rule')).toHaveLength(0);
    // The calendar still counts every category, including hidden ones.
    expect(scene.days.some((day) => day.count > 0)).toBe(true);
    expect(scene.days.find((day) => day.count > 0)?.color).toBeDefined();
  });

  it('uses manual y bounds but always keeps zero in the domain', () => {
    const { frame, window } = flatFrame();
    const scene = buildWheelScene({
      frame,
      events: EVENTS,
      window,
      maxMetricValue: 100,
      selectedEventId: null,
      config: {
        ...DEFAULT_GRAPH_CONFIG,
        yDomainMode: 'manual',
        yMin: -5,
        yMax: 10,
      },
      nowMs: CENTER,
    });
    expect(scene.valueMin).toBe(-5);
    expect(scene.valueMax).toBe(10);
  });

  it('highlights every selected event and its calendar day', () => {
    const { frame, window } = flatFrame();
    const scene = buildWheelScene({
      frame,
      events: EVENTS,
      window,
      maxMetricValue: 8,
      selectedEventIds: ['event-1', 'event-2'],
      config: { ...DEFAULT_GRAPH_CONFIG, pointMode: 'all' },
      nowMs: CENTER,
    });
    expect(scene.intervals.filter((mark) => mark.selected)).toHaveLength(2);
    expect(
      scene.marks.filter((mark) => mark.kind === 'point' && mark.selected),
    ).toHaveLength(2);
    expect(scene.days.filter((day) => day.selected)).toHaveLength(2);
    const eventDay = scene.days.find((day) => day.eventIds.includes('event-1'));
    expect(eventDay?.eventIds).toContain('event-1');
    expect(eventDay?.selected).toBe(true);
  });
});

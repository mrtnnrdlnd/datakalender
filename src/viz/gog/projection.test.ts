import { describe, expect, it } from 'vitest';
import {
  angleToCanvas,
  bendFromPixelsPerDay,
  clampPeriodDays,
  clampPixelsPerDay,
  computeProjection,
  defaultPixelsPerDay,
  invertPoint,
  MAX_PIXELS_PER_DAY,
  maxFlatPixelsPerDay,
  pixelsPerDayForDays,
  projectPoint,
  shortestAngleDelta,
  tangentAngle,
  tangentAngleAtPoint,
  panScaleAtPoint,
  TAU,
  windowDaysFor,
  wheelGeometry,
  YEAR_DAYS,
  type ProjectionFrame,
} from './projection';

const SIZE = { width: 1200, height: 800 };
const CENTER = Date.UTC(2026, 5, 15, 12);
const GEOMETRY = wheelGeometry(SIZE.width, SIZE.height);
const FLAT_PPD = defaultPixelsPerDay(SIZE.width, SIZE.height);

function frameAt(pixelsPerDay: number): ProjectionFrame {
  return computeProjection({
    ...SIZE,
    centerMs: CENTER,
    pixelsPerDay,
  });
}

describe('bending projection', () => {
  it('is a linear, invertible timeline when zoomed in', () => {
    const frame = frameAt(20);
    expect(frame.k).toBe(0);
    expect(frame.R).toBe(Infinity);
    expect(frame.contentLeft).toBeCloseTo(26, 5);
    expect(frame.viewWidth).toBeCloseTo(SIZE.width - 26, 5);
    expect(frame.Xc).toBeCloseTo(SIZE.width / 2 + 13, 5);

    const projected = projectPoint(frame, 120, 75);
    expect(projected.sx).toBeCloseTo(frame.Xc + 120, 6);
    expect(projected.sy).toBeCloseTo(frame.Yc - 75, 6);
    expect(invertPoint(frame, projected.sx, projected.sy)).toMatchObject({
      x: 120,
      y: 75,
    });

    // Calendar cells live below the baseline; the inverse must handle them.
    const below = projectPoint(frame, -60, -40);
    const inverted = invertPoint(frame, below.sx, below.sy);
    expect(inverted.x).toBeCloseTo(-60, 6);
    expect(inverted.y).toBeCloseTo(-40, 6);
  });

  it('starts flat with square day cells that fill the shared surface', () => {
    const frame = frameAt(FLAT_PPD);
    expect(frame.k).toBe(0);
    expect(frame.calendarCell).toBeCloseTo(frame.weekWidth, 2);
    expect(frame.calendarHeight).toBeCloseTo(
      frame.calendarHeader + 7 * frame.calendarCell,
      5,
    );
    expect(frame.calendarHeader).toBeGreaterThan(0);
    expect(frame.plotHeight + frame.calendarHeight).toBeLessThanOrEqual(SIZE.height);
  });

  it('keeps day cells square and the graph above a minimum height while zooming in', () => {
    const maxZoom = maxFlatPixelsPerDay(SIZE.height);
    expect(maxZoom).toBeGreaterThan(FLAT_PPD);
    for (const pixelsPerDay of [FLAT_PPD, (FLAT_PPD + maxZoom) / 2, maxZoom]) {
      const frame = frameAt(pixelsPerDay);
      expect(frame.calendarCell).toBeCloseTo(frame.weekWidth, 5);
      expect(frame.calendarHeight).toBeCloseTo(
        frame.calendarHeader + 7 * frame.calendarCell,
        5,
      );
      expect(frame.plotHeight).toBeGreaterThanOrEqual(60);
      expect(frame.Yc - frame.plotHeight).toBeGreaterThanOrEqual(0);
    }
    expect(frameAt(maxZoom).calendarCell).toBeGreaterThan(
      frameAt(FLAT_PPD).calendarCell * 1.2,
    );
  });

  it('makes the calendar rows follow the period from 1 to 10 days', () => {
    expect(clampPeriodDays(0)).toBe(1);
    expect(clampPeriodDays(11)).toBe(10);
    for (const periodDays of [1, 3, 7, 10]) {
      const pixelsPerDay = defaultPixelsPerDay(
        SIZE.width,
        SIZE.height,
        periodDays,
      );
      const frame = computeProjection({
        ...SIZE,
        centerMs: CENTER,
        pixelsPerDay,
        periodDays,
      });
      expect(frame.periodDays).toBe(periodDays);
      expect(frame.calendarCell).toBeCloseTo(frame.weekWidth, 5);
      expect(frame.calendarCell).toBeCloseTo(periodDays * pixelsPerDay, 5);
      expect(frame.calendarHeight).toBeCloseTo(
        frame.calendarHeader + periodDays * frame.calendarCell,
        5,
      );
      expect(frame.plotHeight).toBeGreaterThan(0);
      expect(frame.Yc - frame.plotHeight).toBeGreaterThanOrEqual(0);
    }
  });

  it('bends monotonically from flat to a closed wheel', () => {
    expect(
      bendFromPixelsPerDay(
        GEOMETRY.wheelPixelsPerDay,
        GEOMETRY.wheelPixelsPerDay,
        FLAT_PPD,
      ),
    ).toBe(1);
    expect(
      bendFromPixelsPerDay(
        FLAT_PPD * 1.1,
        GEOMETRY.wheelPixelsPerDay,
        FLAT_PPD,
      ),
    ).toBe(0);
    const near = bendFromPixelsPerDay(
      GEOMETRY.wheelPixelsPerDay * 1.2,
      GEOMETRY.wheelPixelsPerDay,
      FLAT_PPD,
    );
    const far = bendFromPixelsPerDay(
      GEOMETRY.wheelPixelsPerDay * 1.5,
      GEOMETRY.wheelPixelsPerDay,
      FLAT_PPD,
    );
    expect(near).toBeGreaterThan(0);
    expect(near).toBeLessThan(1);
    expect(near).toBeGreaterThan(far);
  });

  it('never lets a day cell grow taller than the period is wide when zooming out', () => {
    const wheel = GEOMETRY.wheelPixelsPerDay;
    const max = maxFlatPixelsPerDay(SIZE.height);
    for (let periodDays = 1; periodDays <= 10; periodDays += 1) {
      let previous = Infinity;
      for (let step = 0; step <= 24; step += 1) {
        const pixelsPerDay = max - ((max - wheel) * step) / 24;
        const frame = computeProjection({
          ...SIZE,
          centerMs: CENTER,
          pixelsPerDay,
          periodDays,
        });
        const periodWidth = periodDays * pixelsPerDay;
        expect(frame.calendarCell).toBeLessThanOrEqual(periodWidth + 1e-6);
        // Zooming out (smaller pixelsPerDay) must never make cells taller.
        expect(frame.calendarCell).toBeLessThanOrEqual(previous + 1e-6);
        if (step === 24) {
          // At the closed wheel the row never exceeds the ring split over the rows.
          expect(frame.calendarCell).toBeLessThanOrEqual(
            GEOMETRY.wheelCalendarHeight / periodDays + 1e-6,
          );
        }
        previous = frame.calendarCell;
      }
    }
  });

  it('splits the wheel calendar ring over the period instead of a fixed seven rows', () => {
    const wheel = GEOMETRY.wheelPixelsPerDay;
    for (const periodDays of [5, 7, 10]) {
      const frame = computeProjection({
        ...SIZE,
        centerMs: CENTER,
        pixelsPerDay: wheel,
        periodDays,
      });
      expect(frame.calendarCell).toBeCloseTo(
        GEOMETRY.wheelCalendarHeight / periodDays,
        5,
      );
      expect(frame.calendarHeight).toBeCloseTo(GEOMETRY.wheelCalendarHeight, 5);
    }
  });

  it('closes the year into a circle at k = 1', () => {
    const frame = frameAt(GEOMETRY.wheelPixelsPerDay);
    expect(frame.k).toBe(1);
    expect(frame.R).toBeCloseTo(GEOMETRY.wheelInnerRadius, 5);
    expect(frame.cy).toBeCloseTo(GEOMETRY.wheelCenterY, 5);
    expect(frame.Xc).toBeCloseTo(SIZE.width / 2, 5);
    expect(frame.contentLeft).toBeCloseTo(0, 5);
    expect(frame.viewWidth).toBeCloseTo(SIZE.width, 5);
    expect(frame.calendarCell).toBeCloseTo(GEOMETRY.wheelCalendarHeight / 7, 5);
    expect(frame.calendarHeader).toBeCloseTo(0, 5);
    expect(frame.W_year / TAU).toBeCloseTo(frame.R, 5);

    const top = projectPoint(frame, 0, 0);
    expect(top.sx).toBeCloseTo(frame.Xc, 5);
    expect(top.sy).toBeCloseTo(frame.Yc, 5);

    const half = frame.W_year / 2;
    const left = projectPoint(frame, -half, 0);
    const right = projectPoint(frame, half, 0);
    expect(left.sx).toBeCloseTo(right.sx, 4);
    expect(left.sy).toBeCloseTo(right.sy, 4);

    const radius = Math.hypot(top.sx - frame.Xc, top.sy - frame.cy);
    expect(radius).toBeCloseTo(frame.R, 5);

    // The inner calendar ring stays inside the wheel.
    expect(frame.R - frame.calendarHeight).toBeGreaterThan(0);
  });

  it('round-trips hit-test coordinates in both modes', () => {
    for (const pixelsPerDay of [20, GEOMETRY.wheelPixelsPerDay * 1.5, GEOMETRY.wheelPixelsPerDay]) {
      const frame = frameAt(pixelsPerDay);
      for (const [x, y] of [
        [0, 0],
        [120, 60],
        [-80, 30],
        [-120, -60],
        [60, -20],
      ] as const) {
        const projected = projectPoint(frame, x, y);
        const inverted = invertPoint(frame, projected.sx, projected.sy);
        expect(inverted.x).toBeCloseTo(x, 4);
        expect(inverted.y).toBeCloseTo(y, 4);
      }
    }
  });

  it('converts between canvas and projection angles', () => {
    expect(angleToCanvas(0)).toBeCloseTo(-Math.PI / 2, 6);
    expect(angleToCanvas(Math.PI / 2)).toBeCloseTo(0, 6);
  });

  it('gives labels the tangent angle of the bent time axis', () => {
    expect(tangentAngle(frameAt(20), 120)).toBe(0);
    const wheel = frameAt(GEOMETRY.wheelPixelsPerDay);
    expect(tangentAngle(wheel, 240)).toBeCloseTo(wheel.kappa * 240, 6);
    expect(tangentAngle(wheel, 0)).toBe(0);
  });

  it('finds the tangent and local arc scale from a screen point', () => {
    expect(tangentAngleAtPoint(frameAt(20), 300, 200)).toBe(0);
    expect(panScaleAtPoint(frameAt(20), 300, 200)).toBe(1);

    const wheel = frameAt(GEOMETRY.wheelPixelsPerDay);
    expect(
      tangentAngleAtPoint(wheel, wheel.Xc + 50, wheel.cy),
    ).toBeCloseTo(Math.PI / 2, 6);
    expect(tangentAngleAtPoint(wheel, wheel.Xc, wheel.cy - 50)).toBeCloseTo(0, 6);

    // The screen tangent equals the data tangent at the same point.
    for (const x of [-240, -60, 0, 90, 300]) {
      const point = projectPoint(wheel, x, 0);
      const fromPoint = tangentAngleAtPoint(wheel, point.sx, point.sy);
      const fromData = wheel.kappa * x;
      expect(Math.sin(fromPoint)).toBeCloseTo(Math.sin(fromData), 6);
      expect(Math.cos(fromPoint)).toBeCloseTo(Math.cos(fromData), 6);
    }

    // One screen pixel along the arc is worth fewer baseline pixels out on the
    // graph ring and more down on the calendar ring.
    const baseline = projectPoint(wheel, 0, 0);
    const graph = projectPoint(wheel, 0, wheel.plotHeight);
    const calendar = projectPoint(wheel, 0, -wheel.calendarHeight / 2);
    expect(panScaleAtPoint(wheel, baseline.sx, baseline.sy)).toBeCloseTo(1, 6);
    expect(panScaleAtPoint(wheel, graph.sx, graph.sy)).toBeLessThan(1);
    expect(panScaleAtPoint(wheel, calendar.sx, calendar.sy)).toBeGreaterThan(1);
    expect(panScaleAtPoint(wheel, wheel.Xc, wheel.cy)).toBe(2);
  });

  it('takes the shortest rotation across the ±π seam', () => {
    expect(shortestAngleDelta(0.1, 0.2)).toBeCloseTo(0.1, 6);
    expect(shortestAngleDelta(3, -3)).toBeCloseTo(TAU - 6, 6);
    expect(shortestAngleDelta(-3, 3)).toBeCloseTo(6 - TAU, 6);
    expect(shortestAngleDelta(0, TAU + 0.4)).toBeCloseTo(0.4, 6);
    expect(Math.abs(shortestAngleDelta(0, Math.PI))).toBeCloseTo(Math.PI, 6);
  });

  it('grows the window towards one year but never beyond it', () => {
    const flat = frameAt(20);
    expect(windowDaysFor(flat)).toBeCloseTo(flat.viewWidth / 20, 5);
    expect(windowDaysFor(frameAt(FLAT_PPD))).toBeCloseTo(
      frameAt(FLAT_PPD).viewWidth / FLAT_PPD,
      5,
    );
    expect(windowDaysFor(frameAt(GEOMETRY.wheelPixelsPerDay))).toBeCloseTo(YEAR_DAYS, 5);
    for (const pixelsPerDay of [
      GEOMETRY.wheelPixelsPerDay * 1.2,
      GEOMETRY.wheelPixelsPerDay * 1.5,
      GEOMETRY.wheelPixelsPerDay * 2,
    ]) {
      expect(windowDaysFor(frameAt(pixelsPerDay))).toBeLessThanOrEqual(YEAR_DAYS);
    }
  });

  it('clamps the zoom to the wheel fit and the maximum scale', () => {
    expect(clampPixelsPerDay(0.1, GEOMETRY.wheelPixelsPerDay)).toBe(
      GEOMETRY.wheelPixelsPerDay,
    );
    expect(clampPixelsPerDay(10_000, GEOMETRY.wheelPixelsPerDay)).toBe(MAX_PIXELS_PER_DAY);
    expect(clampPixelsPerDay(10_000, GEOMETRY.wheelPixelsPerDay, 9)).toBe(9);
    expect(pixelsPerDayForDays(1200, 60)).toBe(20);
  });
});

import { describe, expect, it } from 'vitest';
import {
  angleToCanvas,
  bendFromPixelsPerDay,
  clampPixelsPerDay,
  computeProjection,
  invertPoint,
  MAX_PIXELS_PER_DAY,
  pixelsPerDayForDays,
  projectPoint,
  TAU,
  windowDaysFor,
  wheelGeometry,
  YEAR_DAYS,
  type ProjectionFrame,
} from './projection';

const SIZE = { width: 1200, height: 800 };
const LANES = 4;
const CENTER = Date.UTC(2026, 5, 15, 12);
const GEOMETRY = wheelGeometry(SIZE.width, SIZE.height, LANES);

function frameAt(pixelsPerDay: number): ProjectionFrame {
  return computeProjection({
    ...SIZE,
    centerMs: CENTER,
    pixelsPerDay,
    laneCount: LANES,
  });
}

describe('bending projection', () => {
  it('is a linear, invertible timeline when zoomed in', () => {
    const frame = frameAt(20);
    expect(frame.k).toBe(0);
    expect(frame.R).toBe(Infinity);
    const projected = projectPoint(frame, 120, 75);
    expect(projected.sx).toBeCloseTo(frame.Xc + 120, 6);
    expect(projected.sy).toBeCloseTo(frame.Yc - 75, 6);
    expect(invertPoint(frame, projected.sx, projected.sy)).toMatchObject({
      x: 120,
      y: 75,
    });
  });

  it('bends monotonically from flat to a closed wheel', () => {
    expect(bendFromPixelsPerDay(GEOMETRY.wheelPixelsPerDay, GEOMETRY.wheelPixelsPerDay)).toBe(1);
    expect(
      bendFromPixelsPerDay(GEOMETRY.wheelPixelsPerDay * 4, GEOMETRY.wheelPixelsPerDay),
    ).toBe(0);
    const near = bendFromPixelsPerDay(
      GEOMETRY.wheelPixelsPerDay * 1.5,
      GEOMETRY.wheelPixelsPerDay,
    );
    const far = bendFromPixelsPerDay(
      GEOMETRY.wheelPixelsPerDay * 3,
      GEOMETRY.wheelPixelsPerDay,
    );
    expect(near).toBeGreaterThan(0);
    expect(near).toBeLessThan(1);
    expect(near).toBeGreaterThan(far);
  });

  it('closes the year into a circle at k = 1', () => {
    const frame = frameAt(GEOMETRY.wheelPixelsPerDay);
    expect(frame.k).toBe(1);
    expect(frame.R).toBeCloseTo(GEOMETRY.wheelInnerRadius, 5);
    expect(frame.cy).toBeCloseTo(GEOMETRY.wheelCenterY, 5);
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
  });

  it('round-trips hit-test coordinates in both modes', () => {
    for (const pixelsPerDay of [20, GEOMETRY.wheelPixelsPerDay * 2, GEOMETRY.wheelPixelsPerDay]) {
      const frame = frameAt(pixelsPerDay);
      for (const [x, y] of [
        [0, 0],
        [120, 60],
        [-80, 30],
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

  it('grows the window towards one year but never beyond it', () => {
    expect(windowDaysFor(frameAt(20))).toBeCloseTo(60, 5);
    expect(windowDaysFor(frameAt(GEOMETRY.wheelPixelsPerDay))).toBeCloseTo(YEAR_DAYS, 5);
    for (const pixelsPerDay of [4, 6, 8, 12]) {
      expect(windowDaysFor(frameAt(pixelsPerDay))).toBeLessThanOrEqual(YEAR_DAYS);
    }
  });

  it('clamps the zoom to the wheel fit and the maximum scale', () => {
    expect(clampPixelsPerDay(0.1, GEOMETRY.wheelPixelsPerDay)).toBe(
      GEOMETRY.wheelPixelsPerDay,
    );
    expect(clampPixelsPerDay(10_000, GEOMETRY.wheelPixelsPerDay)).toBe(MAX_PIXELS_PER_DAY);
    expect(pixelsPerDayForDays(1200, 60)).toBe(20);
  });
});

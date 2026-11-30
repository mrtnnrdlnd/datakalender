import { describe, expect, it } from 'vitest';
import {
  createColorScale,
  createMetricScale,
  createMetricTicks,
  createTimeScale,
  createUtcTicks,
  METRIC_HEIGHT_SHARE,
  METRIC_ZERO_GAP,
} from './scales';
import { computeProjection, timeToX } from './projection';

const FRAME = computeProjection({
  width: 1200,
  height: 800,
  centerMs: Date.UTC(2026, 5, 15, 12),
  pixelsPerDay: 12,
});

describe('GoG scales', () => {
  it('clamps metric heights to the shared plot area', () => {
    const scale = createMetricScale({ min: 0, max: 10 }, 50);
    expect(scale(0)).toBe(0);
    expect(scale(5)).toBeCloseTo(22.5, 5);
    expect(scale(20)).toBeCloseTo(45, 5);
  });

  it('maps a domain with negatives around a shared zero line', () => {
    const plotHeight = 50;
    const scale = createMetricScale({ min: -10, max: 10 }, plotHeight);
    const rangeMax = plotHeight * METRIC_HEIGHT_SHARE;
    const rangeMin = Math.min(METRIC_ZERO_GAP, rangeMax * 0.1);
    expect(scale(-10)).toBeCloseTo(rangeMin, 5);
    expect(scale(0)).toBeCloseTo((rangeMin + rangeMax) / 2, 5);
    expect(scale(10)).toBeCloseTo(rangeMax, 5);
    expect(scale(-10)).toBeGreaterThan(0);
    expect(scale(-20)).toBeCloseTo(rangeMin, 5);
  });

  it('keeps an all-positive domain anchored at zero', () => {
    const scale = createMetricScale({ min: 0, max: 4 }, 100);
    expect(scale(0)).toBe(0);
    expect(scale(-2)).toBe(0);
  });

  it('produces nice ticks across negative and positive values', () => {
    const ticks = createMetricTicks({ min: -10, max: 10 }, 5);
    expect(ticks).toContain(0);
    expect(ticks.some((tick) => tick < 0)).toBe(true);
    expect(ticks.some((tick) => tick > 0)).toBe(true);
    const empty = createMetricTicks({ min: 0, max: 0 }, 5);
    expect(empty[0]).toBe(0);
    expect(empty[empty.length - 1]).toBe(1);
  });

  it('assigns a stable colour to every category', () => {
    const scale = createColorScale(['Fokus', 'Möte']);
    expect(scale('Fokus')).toMatch(/^#[0-9a-f]{6}$/i);
    expect(scale('Fokus')).not.toBe(scale('Möte'));
  });

  it('maps time to projection pixels', () => {
    const from = Date.UTC(2026, 5, 1);
    const to = Date.UTC(2026, 6, 1);
    const scale = createTimeScale(FRAME, from, to);
    expect(scale(from)).toBeCloseTo(timeToX(FRAME, from), 6);
    expect(scale(to)).toBeCloseTo(timeToX(FRAME, to), 6);
  });

  it('generates UTC ticks inside the interval', () => {
    const from = Date.UTC(2026, 0, 1);
    const to = Date.UTC(2026, 3, 1);
    const ticks = createUtcTicks(from, to, 4);
    expect(ticks.length).toBeGreaterThan(0);
    for (const tick of ticks) {
      expect(tick.getTime()).toBeGreaterThanOrEqual(from);
      expect(tick.getTime()).toBeLessThanOrEqual(to);
    }
  });
});

import { describe, expect, it } from 'vitest';
import {
  createColorScale,
  createLaneScale,
  createMetricScale,
  createTimeScale,
  createUtcTicks,
} from './scales';
import { computeProjection, timeToX } from './projection';

const FRAME = computeProjection({
  width: 1200,
  height: 800,
  centerMs: Date.UTC(2026, 5, 15, 12),
  pixelsPerDay: 12,
  laneCount: 3,
});

describe('GoG scales', () => {
  it('maps categories to ordered lanes', () => {
    const scale = createLaneScale(['Fokus', 'Möte', 'Träning'], 300);
    expect(scale('Fokus')).toBeGreaterThanOrEqual(0);
    expect(scale('Träning')).toBeGreaterThan(scale('Fokus') ?? 0);
    expect(scale.bandwidth()).toBeGreaterThan(0);
  });

  it('clamps metric heights to the lane', () => {
    const scale = createMetricScale(10, 50);
    expect(scale(0)).toBe(0);
    expect(scale(5)).toBeCloseTo(18, 5);
    expect(scale(20)).toBeCloseTo(36, 5);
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

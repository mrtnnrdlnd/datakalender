import { describe, expect, it } from 'vitest';
import { MAX_VISIBLE_WEEKS, MIN_VISIBLE_WEEKS } from '../core/calendar';
import { WORLD_SPAN_X, dayGridMetrics, visibleWeeksForViewport } from './layout';

describe('responsive week count', () => {
  it('shows fewer weeks on narrow screens so the scene fills the height', () => {
    expect(visibleWeeksForViewport(390, 705)).toBe(4);
    expect(visibleWeeksForViewport(768, 1024)).toBe(6);
    expect(visibleWeeksForViewport(1024, 768)).toBe(13);
    expect(visibleWeeksForViewport(1440, 848)).toBe(16);
  });

  it('clamps to the supported range', () => {
    expect(visibleWeeksForViewport(200, 2000)).toBe(MIN_VISIBLE_WEEKS);
    expect(visibleWeeksForViewport(4000, 400)).toBe(MAX_VISIBLE_WEEKS);
  });

  it('keeps square day cubes and fills the plot width', () => {
    for (const weeks of [2, 4, 6, 10, 16, 32]) {
      const metrics = dayGridMetrics(weeks);
      expect(metrics.pitch * weeks).toBeCloseTo(WORLD_SPAN_X);
      expect(metrics.cube).toBeCloseTo(metrics.pitch * 0.86);
      expect(metrics.top).toBeLessThan(0);
      expect(metrics.bottom).toBeLessThan(metrics.top);
      expect(metrics.bottomWithLabels).toBeLessThan(metrics.bottom);
    }
  });
});

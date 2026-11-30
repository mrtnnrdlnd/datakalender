import { describe, expect, it } from 'vitest';
import type { GogColorScale } from '../../../core/schema';
import { colorForValue, colorIntervalLabel, colorIntervals, mixHex } from '../colorScale';

const threshold: GogColorScale = {
  type: 'threshold',
  domain: [0],
  range: ['#3b82f6', '#ef4444'],
};

describe('färgskala', () => {
  it('delar värdelinjen i ett intervall per färg', () => {
    const intervals = colorIntervals(threshold);

    expect(intervals).toHaveLength(2);
    expect(intervals[0]).toMatchObject({ high: 0, color: '#3b82f6' });
    expect(intervals[1]).toMatchObject({ low: 0, color: '#ef4444' });
  });

  it('ger blått under och rött över tröskeln', () => {
    expect(colorForValue(-5, threshold, [-10, 10])).toBe('#3b82f6');
    expect(colorForValue(5, threshold, [-10, 10])).toBe('#ef4444');
  });

  it('blandar en linjär skala', () => {
    const scale: GogColorScale = {
      type: 'linear',
      domain: [0, 10],
      range: ['#000000', '#ffffff'],
    };

    expect(colorForValue(0, scale, [0, 10])).toBe('#000000');
    expect(colorForValue(5, scale, [0, 10])).toBe('#808080');
    expect(colorForValue(10, scale, [0, 10])).toBe('#ffffff');
  });

  it('skriver intervall-etiketter med enhet', () => {
    const intervals = colorIntervals(threshold);

    expect(colorIntervalLabel(intervals[0], '°C', 1)).toBe('< 0 °C');
    expect(colorIntervalLabel(intervals[1], '°C', 1)).toBe('≥ 0 °C');
  });

  it('mixHex klarar korta hexfärger', () => {
    expect(mixHex('#000', '#fff', 0.5)).toBe('#808080');
  });
});

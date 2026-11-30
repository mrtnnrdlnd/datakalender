import { describe, expect, it } from 'vitest';
import {
  compileMetricExpression,
  isValidMetricExpression,
  metricExpressionReferences,
} from './metric-expression';

const METRICS = {
  weather_temp_min: -8,
  weather_temp_max: 2,
  focus: 3,
  reading: 1.5,
  zero: 0,
};

describe('metric expressions', () => {
  it('evaluates arithmetic with precedence and parentheses', () => {
    expect(compileMetricExpression('1 + 2 * 3')({})).toBe(7);
    expect(compileMetricExpression('(1 + 2) * 3')({})).toBe(9);
    expect(compileMetricExpression('-2 * -3')({})).toBe(6);
    expect(compileMetricExpression('10 / 4')({})).toBe(2.5);
  });

  it('reads event metrics and handles missing values', () => {
    const range = compileMetricExpression('weather_temp_max - weather_temp_min');
    expect(range(METRICS)).toBe(10);
    expect(range({ weather_temp_max: 2 })).toBeNull();
    expect(compileMetricExpression('missing + 1')(METRICS)).toBeNull();
  });

  it('supports the documented functions', () => {
    expect(compileMetricExpression('abs(weather_temp_min)')(METRICS)).toBe(8);
    expect(compileMetricExpression('min(focus, reading)')(METRICS)).toBe(1.5);
    expect(compileMetricExpression('max(focus, reading, 0)')(METRICS)).toBe(3);
    expect(compileMetricExpression('round(focus / 2)')(METRICS)).toBe(2);
    expect(compileMetricExpression('sqrt(focus + 1)')(METRICS)).toBe(2);
  });

  it('returns null for division by zero and invalid roots', () => {
    expect(compileMetricExpression('focus / zero')(METRICS)).toBeNull();
    expect(compileMetricExpression('sqrt(weather_temp_min)')(METRICS)).toBeNull();
  });

  it('rejects malformed expressions with a Swedish message', () => {
    expect(() => compileMetricExpression('')).toThrow(/tomt/i);
    expect(() => compileMetricExpression('(1 + 2')).toThrow(/parentes/i);
    expect(() => compileMetricExpression('1 + ')).toThrow();
    expect(() => compileMetricExpression('focus + nope(')).toThrow(/funktion/i);
    expect(() => compileMetricExpression('min(1)')).toThrow(/argument/i);
    expect(isValidMetricExpression('focus * 2')).toBe(true);
    expect(isValidMetricExpression('focus *')).toBe(false);
  });

  it('lists referenced metrics without function names', () => {
    expect(metricExpressionReferences('weather_temp_max - weather_temp_min')).toEqual([
      'weather_temp_max',
      'weather_temp_min',
    ]);
    expect(metricExpressionReferences('max(focus, reading) + abs(weather_temp_min)')).toEqual([
      'focus',
      'reading',
      'weather_temp_min',
    ]);
  });
});

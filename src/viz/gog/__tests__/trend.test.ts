import { describe, expect, it } from 'vitest';
import { Atom } from '../../../core/schema';
import {
  loessFit,
  movingAverageFit,
  polynomialFit,
  trendPoints,
} from '../trend';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 0, 1);

function atom(id: string, day: number, values: Record<string, number>): Atom {
  const start = new Date(T0 + day * DAY).toISOString();
  return {
    id,
    stream: 's',
    start,
    end: null,
    tz: 'UTC',
    values,
    tags: {},
    updated_at: start,
    deleted_at: null,
  };
}

describe('trendlinjer', () => {
  it('anpassar en rät linje med minsta kvadraters metod', () => {
    const fit = polynomialFit(
      [
        { x: 0, y: 1 },
        { x: 1, y: 3 },
        { x: 2, y: 5 },
      ],
      1
    );

    expect(fit).not.toBeNull();
    expect(fit!(3)).toBeCloseTo(7, 6);
  });

  it('anpassar ett polynom', () => {
    const fit = polynomialFit(
      [
        { x: -2, y: 4 },
        { x: -1, y: 1 },
        { x: 0, y: 0 },
        { x: 1, y: 1 },
        { x: 2, y: 4 },
      ],
      2
    );

    expect(fit).not.toBeNull();
    expect(fit!(3)).toBeCloseTo(9, 5);
  });

  it('väger närliggande punkter i loess', () => {
    const points = Array.from({ length: 21 }, (_, i) => ({ x: i, y: i * 2 }));
    const fit = loessFit(points, 0.3);

    expect(fit).not.toBeNull();
    expect(fit!(10)).toBeCloseTo(20, 3);
  });

  it('räknar rullande medelvärde över ett tidsfönster', () => {
    const points = Array.from({ length: 10 }, (_, i) => ({ x: i * DAY, y: i }));
    const fit = movingAverageFit(points, 3 * DAY, 'middle');

    expect(fit).not.toBeNull();
    // Fönstret kring dag 4 täcker dag 3, 4 och 5.
    expect(fit!(4 * DAY)).toBeCloseTo(4, 6);
  });

  it('hämtar bara råvärden inom det synliga intervallet', () => {
    const points = trendPoints(
      [atom('a', 0, { v: 1 }), atom('b', 5, { v: 2 })],
      'v',
      T0,
      T0 + 2 * DAY
    );

    expect(points).toHaveLength(1);
    expect(points[0].y).toBe(1);
  });
});

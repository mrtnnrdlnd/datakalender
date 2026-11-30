import { describe, expect, it } from 'vitest';
import { Atom } from '../../../core/schema';
import {
  createResponseModel,
  parseDurationMs,
  responseAt,
  responseDoses,
} from '../response';

const HOUR = 3_600_000;

function atom(stream: string, start: string, values: Record<string, number>): Atom {
  return {
    id: `${stream}-${start}`,
    stream,
    start,
    end: null,
    tz: 'Europe/Stockholm',
    values,
    tags: {},
    updated_at: start,
    deleted_at: null,
  };
}

describe('impuls-respons', () => {
  it('tolkar varaktigheter', () => {
    expect(parseDurationMs('5h')).toBe(5 * HOUR);
    expect(parseDurationMs('42d')).toBe(42 * 24 * HOUR);
    expect(parseDurationMs('15m')).toBe(15 * 60_000);
    expect(parseDurationMs('2.5h')).toBe(2.5 * HOUR);
    expect(parseDurationMs('nope')).toBeUndefined();
  });

  it('avklingar med halveringstid', () => {
    const model = createResponseModel({ type: 'response', halfLife: '5h' });
    const doses = responseDoses(
      [atom('koffein', '2026-01-01T00:00:00.000Z', { mg: 100 })],
      'mg'
    );
    const t0 = Date.parse('2026-01-01T00:00:00.000Z');

    expect(responseAt(t0, doses, model)).toBeCloseTo(100, 6);
    expect(responseAt(t0 + 5 * HOUR, doses, model)).toBeCloseTo(50, 6);
    expect(responseAt(t0 + 10 * HOUR, doses, model)).toBeCloseTo(25, 6);
  });

  it('summerar doser så att kurvan bumpas upp', () => {
    const model = createResponseModel({ type: 'response', halfLife: '5h' });
    const secondDose = '2026-01-01T05:00:00.000Z';
    const doses = responseDoses(
      [
        atom('koffein', '2026-01-01T00:00:00.000Z', { mg: 100 }),
        atom('koffein', secondDose, { mg: 100 }),
      ],
      'mg'
    );

    expect(responseAt(Date.parse(secondDose), doses, model)).toBeCloseTo(150, 6);
  });

  it('ger en mjuk uppgång med absorption', () => {
    const model = createResponseModel({
      type: 'response',
      halfLife: '5h',
      absorption: '15m',
    });
    const doses = responseDoses(
      [atom('koffein', '2026-01-01T00:00:00.000Z', { mg: 100 })],
      'mg'
    );
    const t0 = Date.parse('2026-01-01T00:00:00.000Z');

    expect(responseAt(t0, doses, model)).toBeCloseTo(0, 8);

    let peak = 0;
    for (let i = 0; i <= 48 * 60; i++) {
      peak = Math.max(peak, responseAt(t0 + i * 60_000, doses, model));
    }
    expect(peak).toBeGreaterThan(70);
    expect(peak).toBeLessThan(100);
  });

  it('använder tidskonstant som alternativ till halveringstid', () => {
    const model = createResponseModel({ type: 'response', timeConstant: '1d' });
    const doses = responseDoses(
      [atom('träning', '2026-01-01T00:00:00.000Z', { load: 100 })],
      'load'
    );
    const t0 = Date.parse('2026-01-01T00:00:00.000Z');

    expect(responseAt(t0 + 24 * HOUR, doses, model)).toBeCloseTo(100 / Math.E, 3);
  });
});

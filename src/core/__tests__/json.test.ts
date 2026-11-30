import { describe, expect, it } from 'vitest';
import { toPlainValue } from '../json';

describe('toPlainValue', () => {
  it('gör BigInt till number inom säkert heltalsintervall', () => {
    expect(toPlainValue({ count: 42n })).toEqual({ count: 42 });
    expect(toPlainValue(BigInt(Number.MAX_SAFE_INTEGER))).toBe(Number.MAX_SAFE_INTEGER);
  });

  it('behåller stora BigInt som sträng så att siffror inte tappas', () => {
    expect(toPlainValue(BigInt(Number.MAX_SAFE_INTEGER) + 2n)).toBe('9007199254740993');
  });

  it('omvandlar Date till ISO-sträng', () => {
    expect(toPlainValue({ at: new Date('2026-11-30T10:00:00Z') })).toEqual({
      at: '2026-11-30T10:00:00.000Z',
    });
  });

  it('går igenom nästlade objekt och listor och kan alltid JSON-serialiseras', () => {
    const value = { rows: [{ n: 1n, tags: ['a', 2n] }], missing: undefined };

    expect(toPlainValue(value)).toEqual({ rows: [{ n: 1, tags: ['a', 2] }], missing: null });
    expect(() => JSON.stringify(toPlainValue(value))).not.toThrow();
  });

  it('lämnar enkla värden i fred', () => {
    expect(toPlainValue('text')).toBe('text');
    expect(toPlainValue(3.5)).toBe(3.5);
    expect(toPlainValue(false)).toBe(false);
    expect(toPlainValue(null)).toBeNull();
  });
});

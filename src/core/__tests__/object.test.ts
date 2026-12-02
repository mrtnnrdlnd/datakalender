import { describe, expect, it } from 'vitest';
import { omitUndefined } from '../object';

describe('omitUndefined', () => {
  it('tar bort nycklar med värdet undefined', () => {
    expect(omitUndefined({ a: 1, b: undefined, c: 'x' })).toEqual({ a: 1, c: 'x' });
    expect('b' in omitUndefined({ b: undefined })).toBe(false);
  });

  it('behåller null, 0, tom text, false och tomma listor', () => {
    const value = { n: null, zero: 0, empty: '', no: false, list: [] as number[] };

    expect(omitUndefined(value)).toEqual(value);
  });

  it('ändrar inte originalet', () => {
    const original = { a: 1, b: undefined };

    omitUndefined(original);

    expect('b' in original).toBe(true);
  });

  it('klarar ett tomt objekt', () => {
    expect(omitUndefined({})).toEqual({});
  });
});

import { describe, expect, it } from 'vitest';
import { normalizeDateTimeInput } from '../datetime';

describe('normalizeDateTimeInput', () => {
  it('tolkar datum utan tid som midnatt UTC', () => {
    expect(normalizeDateTimeInput('2026-01-01')).toBe('2026-01-01T00:00:00.000Z');
  });

  it('tolkar lokal tid utan offset som UTC', () => {
    expect(normalizeDateTimeInput('2026-01-01T08:30')).toBe('2026-01-01T08:30:00.000Z');
    expect(normalizeDateTimeInput('2026-01-01 08:30:00')).toBe('2026-01-01T08:30:00.000Z');
  });

  it('normaliserar full ISO med offset till UTC', () => {
    expect(normalizeDateTimeInput('2026-01-01T08:30:00+01:00')).toBe(
      '2026-01-01T07:30:00.000Z'
    );
  });

  it('avvisar ogiltiga datum', () => {
    expect(() => normalizeDateTimeInput('inte-ett-datum')).toThrow('giltigt datum');
    expect(() => normalizeDateTimeInput('')).toThrow('Tiden saknas');
  });
});

import { describe, expect, it } from 'vitest';
import { isoWeekNumber } from '../marks.canvas';

const at = (iso: string) => Date.parse(iso);

describe('ISO-veckonummer', () => {
  it('räknar ISO 8601-veckor enligt torsdagsregeln', () => {
    expect(isoWeekNumber(at('2026-01-01T00:00:00Z'))).toBe(1);
    expect(isoWeekNumber(at('2026-03-02T00:00:00Z'))).toBe(10);
    expect(isoWeekNumber(at('2026-12-31T00:00:00Z'))).toBe(53);
    expect(isoWeekNumber(at('2024-12-30T00:00:00Z'))).toBe(1);
  });
});

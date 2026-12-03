import { describe, expect, it } from 'vitest';
import { defaultEventRange } from '../eventDraft';

const HOUR_MS = 3_600_000;

describe('defaultEventRange', () => {
  it('ger 09–10 lokal tid för en dygnscell i veckovyn', () => {
    const range = defaultEventRange(Date.UTC(2026, 10, 30, 0), 'week');
    const start = new Date(range.startMs);

    expect(start.getFullYear()).toBe(2026);
    expect(start.getMonth()).toBe(10);
    expect(start.getDate()).toBe(30);
    expect(start.getHours()).toBe(9);
    expect(range.endMs - range.startMs).toBe(HOUR_MS);
  });

  it('använder den klickade timmen i timvyn', () => {
    const range = defaultEventRange(Date.UTC(2026, 10, 30, 14), 'hour');
    const start = new Date(range.startMs);

    expect(start.getDate()).toBe(30);
    expect(start.getHours()).toBe(14);
    expect(range.endMs - range.startMs).toBe(HOUR_MS);
  });

  it('ger en timme på cellens datum i dygnsvyn', () => {
    const range = defaultEventRange(Date.UTC(2026, 10, 30, 0), 'day');
    const start = new Date(range.startMs);

    expect(start.getDate()).toBe(30);
    expect(start.getHours()).toBe(9);
  });

  it('startar på den klickade minuten i minutvyn', () => {
    const range = defaultEventRange(Date.UTC(2026, 10, 30, 14, 37), 'minute');
    const start = new Date(range.startMs);

    expect(start.getDate()).toBe(30);
    expect(start.getHours()).toBe(14);
    expect(start.getMinutes()).toBe(37);
    expect(range.endMs - range.startMs).toBe(HOUR_MS);
  });
});

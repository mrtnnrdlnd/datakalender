import { describe, expect, it } from 'vitest';
import { createDemoEvents } from './demo';
import { DAY_MS } from './time';

const NOW = new Date('2026-06-15T12:00:00Z');
const CATEGORIES = ['Admin', 'Fokus', 'Läsning', 'Möte', 'Socialt', 'Träning'];

describe('createDemoEvents', () => {
  const events = createDemoEvents(NOW);

  it('fills a full year on both sides of now', () => {
    expect(events.length).toBeGreaterThan(1500);
    const starts = events.map((event) => Date.parse(event.start));
    const first = Math.min(...starts);
    const last = Math.max(...starts);
    expect(first).toBeLessThan(NOW.getTime() - 250 * DAY_MS);
    expect(last).toBeGreaterThan(NOW.getTime() + 250 * DAY_MS);
    expect(first).toBeGreaterThan(NOW.getTime() - 402 * DAY_MS);
    expect(last).toBeLessThan(NOW.getTime() + 402 * DAY_MS);
  });

  it('covers every category and metric', () => {
    const categories = new Set(events.map((event) => event.category));
    expect([...categories].sort()).toEqual(CATEGORIES);
    for (const event of events) {
      expect(event.metrics.focus).toBeGreaterThan(0);
      expect(event.metrics.duration).toBeGreaterThan(0);
      expect(event.metrics.energy).toBeGreaterThan(0);
      expect(event.metrics.quality).toBeGreaterThan(0);
    }
  });

  it('keeps timestamps consistent', () => {
    for (const event of events) {
      expect(Date.parse(event.end ?? event.start)).toBeGreaterThan(Date.parse(event.start));
      expect(Date.parse(event.created_at)).toBeLessThanOrEqual(Date.parse(event.start));
      expect(event.updated_at).toBe(event.created_at);
    }
  });

  it('is deterministic for a seed', () => {
    const a = createDemoEvents(NOW, 7);
    const b = createDemoEvents(NOW, 7);
    const projection = (list: ReturnType<typeof createDemoEvents>) =>
      list.map((event) => [
        event.title,
        event.start,
        event.end,
        event.category,
        event.metrics,
        event.tags,
      ]);
    expect(projection(a)).toEqual(projection(b));
  });
});

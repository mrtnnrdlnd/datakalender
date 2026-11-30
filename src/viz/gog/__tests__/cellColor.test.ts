import { describe, expect, it } from 'vitest';
import { Atom } from '../../../core/schema';
import { computeCellColors } from '../cellColor';

function atom(stream: string, date: string, values: Record<string, number>): Atom {
  return {
    id: `${stream}-${date}`,
    stream,
    start: `${date}T08:00:00.000Z`,
    end: null,
    tz: 'Europe/Stockholm',
    values,
    tags: {},
    updated_at: `${date}T08:00:00.000Z`,
    deleted_at: null,
  };
}

function index(atoms: Atom[]): Map<string, Atom[]> {
  const map = new Map<string, Atom[]>();
  for (const a of atoms) {
    const key = a.start.slice(0, 10);
    map.set(key, [...(map.get(key) ?? []), a]);
  }
  return map;
}

function channels(hex: string): [number, number, number] {
  const value = hex.replace('#', '');
  return [
    parseInt(value.slice(0, 2), 16),
    parseInt(value.slice(2, 4), 16),
    parseInt(value.slice(4, 6), 16),
  ];
}

describe('datadrivna cellfärger', () => {
  it('ger starkare färg för större mängd av samma aktivitet', () => {
    const colors = computeCellColors(
      index([
        atom('fokus', '2026-01-05', { minutes: 10 }),
        atom('fokus', '2026-01-06', { minutes: 120 }),
      ]),
      []
    );

    const low = channels(colors.get('2026-01-05')!.color).reduce((a, b) => a + b, 0);
    const high = channels(colors.get('2026-01-06')!.color).reduce((a, b) => a + b, 0);

    expect(high).toBeGreaterThan(low);
  });

  it('blandar färgerna när flera aktiviteter sker i samma cell', () => {
    const colors = computeCellColors(
      index([
        atom('fokus', '2026-02-02', { minutes: 60 }),
        atom('träning', '2026-02-02', { calories: 400 }),
      ]),
      [
        { id: 'a', mark: 'point', stream: 'fokus', color: '#ff0000', yTrack: 0 },
        { id: 'b', mark: 'point', stream: 'träning', color: '#0000ff', yTrack: 0 },
      ]
    );

    const [r, g, b] = channels(colors.get('2026-02-02')!.color);
    expect(r).toBeGreaterThan(g);
    expect(b).toBeGreaterThan(g);
  });

  it('färgar temperaturmätvärden från kallt till varmt', () => {
    const colors = computeCellColors(
      index([atom('väder', '2026-03-02', { temp: -10 }), atom('väder', '2026-03-03', { temp: 25 })]),
      []
    );

    const [coldR, , coldB] = channels(colors.get('2026-03-02')!.color);
    const [warmR, , warmB] = channels(colors.get('2026-03-03')!.color);

    expect(coldB).toBeGreaterThan(coldR);
    expect(warmR).toBeGreaterThan(warmB);
  });
});

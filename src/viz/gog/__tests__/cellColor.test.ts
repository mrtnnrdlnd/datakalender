import { describe, expect, it } from 'vitest';
import { Atom } from '../../../core/schema';
import { computeCellColors } from '../cellColor';

function atom(
  stream: string,
  date: string,
  values: Record<string, number>,
  tags: Atom['tags'] = {}
): Atom {
  return {
    id: `${stream}-${date}`,
    stream,
    start: `${date}T08:00:00.000Z`,
    end: null,
    tz: 'Europe/Stockholm',
    values,
    tags,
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

  it('låter vyn sätta en fast färg per stream', () => {
    const colors = computeCellColors(
      index([atom('fokus', '2026-04-01', { minutes: 60 })]),
      [],
      undefined,
      { by: 'stream', colors: { fokus: '#facc15' } }
    );

    expect(colors.get('2026-04-01')?.color).toBe('#facc15');
  });

  it('färgar efter tags-kanal', () => {
    const colors = computeCellColors(
      index([
        atom('träning', '2026-04-02', { minutes: 30 }, { typ: 'styrka' }),
        atom('promenad', '2026-04-03', { minutes: 30 }, { typ: 'kondition' }),
      ]),
      [],
      undefined,
      {
        by: 'tags.typ',
        colors: { styrka: '#ef4444', kondition: '#22c55e' },
      }
    );

    expect(colors.get('2026-04-02')?.color).toBe('#ef4444');
    expect(colors.get('2026-04-03')?.color).toBe('#22c55e');
  });

  it('färgar celler efter en sekventiell metricskala', () => {
    const colors = computeCellColors(
      index([
        atom('väder', '2026-05-01', { temp_c: 0 }),
        atom('väder', '2026-05-02', { temp_c: 20 }),
      ]),
      [],
      undefined,
      { by: 'temp_c', range: ['#000000', '#ffffff'], min: 0, max: 20 }
    );

    expect(colors.get('2026-05-01')?.color).toBe('#000000');
    expect(colors.get('2026-05-02')?.color).toBe('#ffffff');
  });

  it('tolkar en metricsträng som en sekventiell cellfärg', () => {
    const colors = computeCellColors(
      index([
        atom('väder', '2026-07-01', { temp_c: 0 }),
        atom('väder', '2026-07-02', { temp_c: 20 }),
      ]),
      [],
      undefined,
      'temp_c'
    );

    const [coldR, , coldB] = channels(colors.get('2026-07-01')!.color);
    const [warmR, , warmB] = channels(colors.get('2026-07-02')!.color);
    expect(coldB).toBeGreaterThan(coldR);
    expect(warmR).toBeGreaterThan(warmB);
  });

  it('tar emot metric som alias för by i cellfärgen', () => {
    const colors = computeCellColors(
      index([
        atom('väder', '2026-08-02', { temp_c: 0 }),
        atom('väder', '2026-08-03', { temp_c: 20 }),
      ]),
      [],
      undefined,
      { metric: 'temp_c' }
    );

    const [coldR, , coldB] = channels(colors.get('2026-08-02')!.color);
    const [warmR, , warmB] = channels(colors.get('2026-08-03')!.color);
    expect(coldB).toBeGreaterThan(coldR);
    expect(warmR).toBeGreaterThan(warmB);
  });

  it('tolkar en färgliteral som fast färg för alla celler', () => {
    const colors = computeCellColors(
      index([atom('fokus', '2026-08-01', { minutes: 60 })]),
      [],
      undefined,
      '#facc15'
    );

    expect(colors.get('2026-08-01')?.color).toBe('#facc15');
  });

  it('låter vyns färg vinna över automatisk temperaturfärg', () => {
    const colors = computeCellColors(
      index([atom('väder', '2026-06-01', { temp_c: 25 })]),
      [],
      undefined,
      { by: 'stream', colors: { väder: '#38bdf8' } }
    );

    expect(colors.get('2026-06-01')?.color).toBe('#38bdf8');
  });

  it('färgar temperaturmätvärden från kallt till varmt', () => {
    const colors = computeCellColors(
      index([
        atom('väder', '2026-03-02', { temp: -10 }),
        atom('väder', '2026-03-03', { temp: 25 }),
      ]),
      []
    );

    const [coldR, , coldB] = channels(colors.get('2026-03-02')!.color);
    const [warmR, , warmB] = channels(colors.get('2026-03-03')!.color);

    expect(coldB).toBeGreaterThan(coldR);
    expect(warmR).toBeGreaterThan(warmB);
  });
});

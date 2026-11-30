import { describe, expect, it } from 'vitest';
import { buildDemoAtoms } from '../demoData';
import { AtomSchema } from '../schema';

const UPDATED_AT = '2026-01-01T00:00:00.000Z';
const MS_PER_DAY = 86_400_000;

describe('demodata', () => {
  const atoms = buildDemoAtoms(2026, UPDATED_AT);

  it('validerar mot AtomSchema och har unika id', () => {
    expect(atoms.length).toBeGreaterThan(1000);

    for (const atom of atoms) {
      expect(AtomSchema.safeParse(atom).success).toBe(true);
    }

    expect(new Set(atoms.map((atom) => atom.id)).size).toBe(atoms.length);
  });

  it('innehåller olika sorters data', () => {
    const streams = new Set(atoms.map((atom) => atom.stream));

    for (const stream of ['temperatur', 'sömn', 'fokus', 'träning', 'möte', 'humör', 'projekt']) {
      expect(streams.has(stream)).toBe(true);
    }

    const temperature = atoms.find((atom) => atom.stream === 'temperatur');
    expect(typeof temperature?.values.temp).toBe('number');
  });

  it('har flera aktiviteter samma dag', () => {
    const streamsByDate = new Map<string, Set<string>>();
    for (const atom of atoms) {
      const dateKey = atom.start.slice(0, 10);
      const set = streamsByDate.get(dateKey) ?? new Set<string>();
      set.add(atom.stream);
      streamsByDate.set(dateKey, set);
    }

    expect([...streamsByDate.values()].some((streams) => streams.size >= 3)).toBe(true);
  });

  it('har intervall över flera dygn, tomma mätvärden och flera mätvärden', () => {
    expect(
      atoms.some(
        (atom) => atom.end !== null && Date.parse(atom.end) - Date.parse(atom.start) > MS_PER_DAY
      )
    ).toBe(true);
    expect(atoms.some((atom) => atom.stream === 'projekt')).toBe(true);
    expect(atoms.some((atom) => Object.keys(atom.values).length === 0)).toBe(true);
    expect(atoms.some((atom) => Object.keys(atom.values).length >= 2)).toBe(true);
  });
});

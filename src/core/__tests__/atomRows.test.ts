import { describe, expect, it } from 'vitest';
import { parseAtomRows, type ActiveAtomRow } from '../atomRows';

function row(overrides: Partial<ActiveAtomRow> = {}): ActiveAtomRow {
  return {
    id: 'a',
    stream: 'test',
    start: '2026-05-01T08:00:00Z',
    end: null,
    tz: 'Europe/Stockholm',
    values: '{"v":1}',
    tags: '{"k":"x"}',
    note: null,
    updated_at: '2026-05-01T08:00:00Z',
    ...overrides,
  };
}

describe('parseAtomRows', () => {
  it('gör om en rad till en post', () => {
    const { atoms, skipped } = parseAtomRows([
      row({ end: '2026-05-01T09:00:00Z', note: 'titel', values: '{"v":1,"w":2.5}' }),
    ]);

    expect(skipped).toEqual([]);
    expect(atoms).toEqual([
      {
        id: 'a',
        stream: 'test',
        start: '2026-05-01T08:00:00Z',
        end: '2026-05-01T09:00:00Z',
        tz: 'Europe/Stockholm',
        values: { v: 1, w: 2.5 },
        tags: { k: 'x' },
        note: 'titel',
        updated_at: '2026-05-01T08:00:00Z',
        deleted_at: null,
      },
    ]);
  });

  it('använder standardtidszonen för en tom tidszon och tomma objekt för null', () => {
    const [atom] = parseAtomRows([row({ tz: '', values: null, tags: null })]).atoms;

    expect(atom.tz).toBe('Europe/Stockholm');
    expect(atom.values).toEqual({});
    expect(atom.tags).toEqual({});
  });

  it('hoppar över en rad vars mätvärde inte är ett tal, och behåller de andra', () => {
    const { atoms, skipped } = parseAtomRows([
      row({ id: 'bra' }),
      row({ id: 'text', values: '{"v":"n/a"}' }),
      row({ id: 'bra2', values: '{"v":2}' }),
    ]);

    expect(atoms.map((atom) => atom.id)).toEqual(['bra', 'bra2']);
    expect(skipped).toHaveLength(1);
    expect(skipped[0].id).toBe('text');
    expect(skipped[0].reason).toContain('values.v');
  });

  it('hoppar över rader med values eller tags som inte går att tolka', () => {
    const { atoms, skipped } = parseAtomRows([
      row({ id: 'trasig', values: '{inte json' }),
      row({ id: 'lista', tags: '[1,2]' }),
      row({ id: 'taggvärde', tags: '{"k":{"nästlat":1}}' }),
    ]);

    expect(atoms).toEqual([]);
    expect(skipped.map((entry) => entry.id)).toEqual(['trasig', 'lista', 'taggvärde']);
  });

  it('hoppar över rader med en ogiltig starttid', () => {
    const { atoms, skipped } = parseAtomRows([row({ start: 'inte ett datum' })]);

    expect(atoms).toEqual([]);
    expect(skipped[0].reason).toContain('start');
  });

  it('klarar en tom lista', () => {
    expect(parseAtomRows([])).toEqual({ atoms: [], skipped: [] });
  });
});

/**
 * Kör exakt den SQL och den validering som loadActiveAtoms använder, mot riktiga vyer i riktig
 * DuckDB-Wasm. (Själva loadActiveAtoms kräver en webbläsare, men det är bara limmet kring det här.)
 */
import { describe, expect, it } from 'vitest';
import { allowSlowDuckDbStart, createTestDuckDb } from '../../test/duckdb';
import { parseAtomRows, type ActiveAtomRow } from '../atomRows';
import { viewStatements } from '../dbViews';
import { ACTIVE_ATOMS_SQL } from '../sql';

allowSlowDuckDbStart();

// Att starta DuckDB-Wasm tar ~1 s, så alla tester delar en instans och bygger om vyerna över sin egen fil.
const database = createTestDuckDb();
let fileCounter = 0;

async function load(text: string) {
  const db = await database;
  const file = `t${(fileCounter += 1)}.jsonl`;
  db.registerText(file, text);
  for (const sql of viewStatements([file])) db.query(sql);
  const rows = db.query<ActiveAtomRow>(ACTIVE_ATOMS_SQL);
  return { rows, ...parseAtomRows(rows) };
}

const line = (row: Record<string, unknown>) => JSON.stringify(row);
const BASE = {
  stream: 'test',
  start: '2026-05-01T08:00:00Z',
  updated_at: '2026-05-01T08:00:00Z',
};

describe('från JSONL till poster', () => {
  it('ger poster i tidsordning med värden som tal', async () => {
    const { atoms, skipped } = await load(
      [
        line({
          ...BASE,
          id: 'sen',
          start: '2026-05-03T08:00:00Z',
          values: { v: 3 },
          tags: { k: 1 },
        }),
        line({
          ...BASE,
          id: 'tidig',
          values: { v: 1.5 },
          note: 'titel',
          end: '2026-05-01T09:30:00Z',
        }),
      ].join('\n') + '\n'
    );

    expect(skipped).toEqual([]);
    expect(atoms.map((atom) => atom.id)).toEqual(['tidig', 'sen']);
    expect(atoms[0]).toMatchObject({
      values: { v: 1.5 },
      note: 'titel',
      end: '2026-05-01T09:30:00Z',
      tz: 'Europe/Stockholm',
      deleted_at: null,
    });
    expect(atoms[1].tags).toEqual({ k: 1 });
  });

  it('utelämnar interna streams (_schema, _views)', async () => {
    const { atoms } = await load(
      [
        line({ ...BASE, id: 'a' }),
        line({ ...BASE, id: 'intern', stream: '_schema' }),
        line({ ...BASE, id: 'vy', stream: '_views' }),
      ].join('\n') + '\n'
    );

    expect(atoms.map((atom) => atom.id)).toEqual(['a']);
  });

  it('hoppar över poster med ett mätvärde som inte är ett tal, men behåller resten', async () => {
    const { atoms, skipped } = await load(
      [
        line({ ...BASE, id: 'bra', values: { v: 1 } }),
        line({ ...BASE, id: 'text', values: { v: 'n/a' } }),
        line({ ...BASE, id: 'null', values: { v: null } }),
      ].join('\n') + '\n'
    );

    // Vyn hanterar värdena i metrics_long, men en post vars values bryter mot schemat når inte ritningen.
    expect(atoms.map((atom) => atom.id)).toEqual(['bra']);
    expect(skipped.map((entry) => entry.id).sort()).toEqual(['null', 'text']);
  });

  it('klarar en fil med trasiga rader mellan bra rader', async () => {
    const { atoms } = await load(
      [
        line({ ...BASE, id: 'a' }),
        'DETTA ÄR INTE JSON',
        line({ ...BASE, id: 'b', start: '2026-05-02T08:00:00Z' }),
        '{"foo":1}',
      ].join('\n') + '\n'
    );

    expect(atoms.map((atom) => atom.id)).toEqual(['a', 'b']);
  });

  it('tolkar tider med tidszonsoffset och ger dem som UTC', async () => {
    const { atoms } = await load(
      line({
        ...BASE,
        id: 'a',
        start: '2026-05-01T10:00:00+02:00',
        updated_at: '2026-05-01T10:00:00+02:00',
      }) + '\n'
    );

    expect(atoms[0].start).toBe('2026-05-01T08:00:00Z');
    expect(atoms[0].updated_at).toBe('2026-05-01T08:00:00Z');
  });

  it('visar bara den senaste versionen av en uppdaterad post', async () => {
    const { atoms } = await load(
      [
        line({ ...BASE, id: 'a', note: 'v1', updated_at: '2026-05-02T08:00:00Z' }),
        line({ ...BASE, id: 'a', note: 'v2', updated_at: '2026-05-03T08:00:00Z' }),
      ].join('\n') + '\n'
    );

    expect(atoms).toHaveLength(1);
    expect(atoms[0].note).toBe('v2');
  });
});

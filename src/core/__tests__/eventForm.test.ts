import { describe, expect, it } from 'vitest';
import { Atom } from '../schema';
import { composeEventAtom, deleteEventAtom, parseMetricRows } from '../eventForm';

const existing: Atom = {
  id: 'a1',
  stream: 'kalender',
  start: '2026-11-30T09:00:00.000Z',
  end: null,
  tz: 'Europe/Stockholm',
  values: { gammalt: 1 },
  tags: { source: 'ics' },
  note: 'Gammal titel',
  updated_at: '2026-11-30T09:00:00.000Z',
  deleted_at: null,
};

describe('parseMetricRows', () => {
  it('ignorerar tomma rader och tolkar komma samt negativa tal', () => {
    const result = parseMetricRows([
      { id: '1', key: ' caffeine_mg ', value: '100' },
      { id: '2', key: 'temp_c', value: '-4,5' },
      { id: '3', key: '', value: '' },
    ]);

    expect(result).toEqual({ ok: true, values: { caffeine_mg: 100, temp_c: -4.5 } });
  });

  it('kräver namn och värde', () => {
    expect(parseMetricRows([{ id: '1', key: '', value: '10' }])).toEqual({
      ok: false,
      error: 'Ge mätvärdet ett namn.',
    });
    expect(parseMetricRows([{ id: '1', key: 'kg', value: '' }])).toEqual({
      ok: false,
      error: 'Ange ett värde för "kg".',
    });
  });

  it('avvisar icke-tal och dubbla namn', () => {
    expect(parseMetricRows([{ id: '1', key: 'kg', value: 'abc' }])).toMatchObject({
      ok: false,
    });
    expect(
      parseMetricRows([
        { id: '1', key: 'kg', value: '1' },
        { id: '2', key: 'kg', value: '2' },
      ])
    ).toEqual({ ok: false, error: 'Mätvärdet "kg" finns flera gånger.' });
  });
});

describe('composeEventAtom', () => {
  it('behåller id, taggar och tidszon vid redigering', () => {
    const atom = composeEventAtom({
      existing,
      id: 'ignored',
      stream: 'kalender',
      title: 'Ny titel',
      startMs: Date.UTC(2026, 10, 30, 10),
      endMs: Date.UTC(2026, 10, 30, 11),
      tz: 'UTC',
      values: { caffeine_mg: 100 },
      now: '2026-11-30T12:00:00.000Z',
    });

    expect(atom.id).toBe('a1');
    expect(atom.tz).toBe('Europe/Stockholm');
    expect(atom.tags).toEqual({ source: 'ics' });
    expect(atom.note).toBe('Ny titel');
    expect(atom.values).toEqual({ caffeine_mg: 100 });
    expect(atom.start).toBe('2026-11-30T10:00:00.000Z');
    expect(atom.end).toBe('2026-11-30T11:00:00.000Z');
    expect(atom.updated_at).toBe('2026-11-30T12:00:00.000Z');
    expect(atom.deleted_at).toBeNull();
  });

  it('mjukraderar med samma id och behåller värdena', () => {
    const atom = deleteEventAtom(existing, '2026-12-01T00:00:00.000Z');

    expect(atom.id).toBe(existing.id);
    expect(atom.updated_at).toBe('2026-12-01T00:00:00.000Z');
    expect(atom.deleted_at).toBe('2026-12-01T00:00:00.000Z');
    expect(atom.values).toEqual(existing.values);
  });

  it('skapar en ny atom utan titel och slut', () => {
    const atom = composeEventAtom({
      id: 'new',
      stream: 'vikt',
      title: '',
      startMs: Date.UTC(2026, 10, 30, 10),
      endMs: null,
      tz: 'Europe/Stockholm',
      values: { kg: 82.4 },
      now: '2026-11-30T12:00:00.000Z',
    });

    expect(atom.id).toBe('new');
    expect(atom.note).toBeUndefined();
    expect(atom.end).toBeNull();
    expect(atom.tags).toEqual({});
    expect(atom.values).toEqual({ kg: 82.4 });
  });
});

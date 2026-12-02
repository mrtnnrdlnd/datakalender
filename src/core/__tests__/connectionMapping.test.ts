import { describe, expect, it } from 'vitest';
import { DataConnectionSchema } from '../schema';
import {
  buildTombstoneAtom,
  mapRowsToAtoms,
  parseConnectionTime,
  rowsFromColumns,
  rowsFromPayload,
  StoredAtomRow,
} from '../connectionMapping';

const weather = DataConnectionSchema.parse({
  id: 'stockholm-vader',
  name: 'Stockholm väder',
  url: 'https://api.open-meteo.com/v1/forecast?latitude=59.33&longitude=18.07&hourly=temperature_2m',
  stream: 'weather',
  layout: 'columns',
  path: 'hourly',
  timeField: 'time',
  timeFormat: 'iso',
  valueFields: { temperature_2m: 'temp_c' },
  tags: { station: 'stockholm' },
  intervalMinutes: 60,
});

const stocks = DataConnectionSchema.parse({
  id: 'stock-aapl',
  name: 'AAPL',
  url: 'https://example.com/aapl.json',
  stream: 'stock:AAPL',
  timeField: 'date',
  timeFormat: 'date',
  valueFields: { close: 'close_usd' },
});

describe('parseConnectionTime', () => {
  it('läser ISO 8601, epoch och datum', () => {
    expect(parseConnectionTime('2026-11-30T12:00:00Z', 'iso')).toBe(Date.UTC(2026, 10, 30, 12));
    expect(parseConnectionTime(1_800_000_000, 'epoch_s')).toBe(1_800_000_000_000);
    expect(parseConnectionTime(1_800_000_000_000, 'epoch_ms')).toBe(1_800_000_000_000);
    expect(parseConnectionTime('2026-11-30', 'date')).toBe(
      new Date('2026-11-30T00:00:00').getTime()
    );
  });

  it('returnerar null för värden som inte går att läsa', () => {
    expect(parseConnectionTime('inte-ett-datum', 'iso')).toBeNull();
    expect(parseConnectionTime(null, 'epoch_s')).toBeNull();
    expect(parseConnectionTime('', 'date')).toBeNull();
  });
});

describe('rowsFromColumns', () => {
  it('zippar parallella arrayer till poster', () => {
    const rows = rowsFromColumns({
      time: ['2026-11-30T00:00', '2026-11-30T01:00'],
      temperature_2m: [4.2, 3.8],
      extra: ['a', 'b'],
    });

    expect(rows).toEqual([
      { time: '2026-11-30T00:00', temperature_2m: 4.2, extra: 'a' },
      { time: '2026-11-30T01:00', temperature_2m: 3.8, extra: 'b' },
    ]);
  });

  it('ignorerar objekt utan arrayer', () => {
    expect(rowsFromColumns({ temperature: 4 })).toEqual([]);
    expect(rowsFromColumns([1, 2])).toEqual([]);
  });
});

describe('rowsFromPayload', () => {
  it('lindar ett ensamt objekt som en post', () => {
    expect(rowsFromPayload('rows', { time: '2026-11-30', close: 1 })).toEqual([
      { time: '2026-11-30', close: 1 },
    ]);
  });
});

describe('mapRowsToAtoms', () => {
  it('gör Atom-rader av zippade väderkolumner med stabila id', () => {
    const rows = rowsFromPayload(weather.layout, {
      time: ['2026-11-30T00:00:00Z', '2026-11-30T01:00:00Z'],
      temperature_2m: [4.2, 3.8],
    });

    const atoms = mapRowsToAtoms(weather, rows, '2026-11-30T02:00:00Z');
    expect(atoms).toHaveLength(2);
    expect(atoms[0]).toMatchObject({
      id: 'stockholm-vader:2026-11-30T00:00:00.000Z',
      stream: 'weather',
      tz: 'Europe/Stockholm',
      values: { temp_c: 4.2 },
      tags: { station: 'stockholm' },
      updated_at: '2026-11-30T02:00:00Z',
    });

    // Samma koppling och tidpunkt ger samma id, så nästa hämtning uppdaterar raden.
    const again = mapRowsToAtoms(weather, rows, '2026-11-30T03:00:00Z');
    expect(again.map((a) => a.id)).toEqual(atoms.map((a) => a.id));
  });

  it('hoppar över rader utan tid eller numeriskt värde', () => {
    const atoms = mapRowsToAtoms(stocks, [
      { date: '2026-11-27', close: '101.5' },
      { date: 'inte-ett-datum', close: 99 },
      { date: '2026-11-28', close: null },
      { date: '2026-11-28', close: 'n/a' },
    ]);

    expect(atoms).toHaveLength(1);
    expect(atoms[0].values).toEqual({ close_usd: 101.5 });
  });

  it('slår ihop dubbletter på samma tidpunkt', () => {
    const atoms = mapRowsToAtoms(stocks, [
      { date: '2026-11-27', close: 100 },
      { date: '2026-11-27', close: 101 },
    ]);

    expect(atoms).toHaveLength(1);
    expect(atoms[0].values).toEqual({ close_usd: 101 });
  });

  it('märker raderna med kopplingens id så att de kan städas', () => {
    const atoms = mapRowsToAtoms(stocks, [{ date: '2026-11-27', close: 100 }]);

    expect(atoms[0].tags).toMatchObject({ source: 'stock-aapl' });
  });
});

describe('buildTombstoneAtom', () => {
  const row: StoredAtomRow = {
    id: 'stock-aapl:2026-11-27T00:00:00.000Z',
    stream: 'stock:AAPL',
    start: '2026-11-27T00:00:00Z',
    tz: 'Europe/Stockholm',
    values: '{"close_usd":101.5}',
    tags: '{"source":"stock-aapl"}',
    note: null,
  };

  it('mjukraderar samma rad med nytt updated_at', () => {
    const atom = buildTombstoneAtom(row, '2026-11-30T12:00:00Z');

    expect(atom).toMatchObject({
      id: row.id,
      stream: row.stream,
      start: row.start,
      values: { close_usd: 101.5 },
      tags: { source: 'stock-aapl' },
      updated_at: '2026-11-30T12:00:00Z',
      deleted_at: '2026-11-30T12:00:00Z',
    });
  });

  it('faller tillbaka på tomma objekt om JSON-kolumnerna är trasiga', () => {
    const atom = buildTombstoneAtom(
      { ...row, values: 'inte json', tags: '' },
      '2026-11-30T12:00:00Z'
    );

    expect(atom.values).toEqual({});
    expect(atom.tags).toEqual({});
  });
});

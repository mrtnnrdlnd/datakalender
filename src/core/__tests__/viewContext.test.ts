import { describe, expect, it } from 'vitest';
import {
  allStreams,
  collectViewStreams,
  describeViewForPrompt,
  filterAtomsForStreams,
  focusCenterTime,
  toggleViewStream,
} from '../viewContext';
import { Atom, GogLayer } from '../schema';

const layer = (stream?: string): GogLayer => ({
  id: `layer-${stream ?? 'tom'}`,
  mark: 'line',
  stream,
  yTrack: 0,
});

describe('focusCenterTime', () => {
  it('ger mitten av ett sparat fokus', () => {
    expect(
      focusCenterTime({
        focusStart: '2026-01-01T00:00:00Z',
        focusEnd: '2026-01-11T00:00:00Z',
      })
    ).toBe(Date.parse('2026-01-06T00:00:00Z'));
  });

  it('saknar fokus när start saknas eller är ogiltig', () => {
    expect(focusCenterTime({})).toBeNull();
    expect(focusCenterTime({ focusStart: 'inte-ett-datum' })).toBeNull();
  });
});

describe('collectViewStreams', () => {
  it('slår ihop befintliga, ritade och extra streams utan dubbletter', () => {
    expect(
      collectViewStreams(
        ['weather', 'training'],
        [layer('training'), layer('stock:AAPL'), layer(undefined)],
        ['weather', 'sleep']
      )
    ).toEqual(['weather', 'training', 'stock:AAPL', 'sleep']);
  });

  it('behåller ordningen även när inget nytt tillkommer', () => {
    expect(collectViewStreams(['a', 'b'], [])).toEqual(['a', 'b']);
  });
});

const atom = (stream: string): Atom => ({
  id: `${stream}:1`,
  stream,
  start: '2026-11-30T10:00:00Z',
  end: null,
  tz: 'Europe/Stockholm',
  values: {},
  tags: {},
  updated_at: '2026-11-30T10:00:00Z',
  deleted_at: null,
});

describe('filterAtomsForStreams', () => {
  it('visar bara poster från vyns streams', () => {
    const atoms = [atom('training'), atom('weather'), atom('sleep')];

    expect(filterAtomsForStreams(atoms, ['training', 'sleep']).map((a) => a.stream)).toEqual([
      'training',
      'sleep',
    ]);
  });

  it('visar ingen data med tomt filter', () => {
    const atoms = [atom('training'), atom('weather')];

    expect(filterAtomsForStreams(atoms, [])).toEqual([]);
  });
});

describe('allStreams', () => {
  it('listar unika streams i stabil ordning', () => {
    const atoms = [atom('weather'), atom('training'), atom('weather')];

    expect(allStreams(atoms)).toEqual(['training', 'weather']);
  });
});

describe('toggleViewStream', () => {
  it('lägger till och tar bort streams i filtret', () => {
    expect(toggleViewStream([], 'weather')).toEqual(['weather']);
    expect(toggleViewStream(['weather'], 'training')).toEqual(['weather', 'training']);
    expect(toggleViewStream(['weather', 'training'], 'weather')).toEqual(['training']);
  });
});

describe('describeViewForPrompt', () => {
  it('beskriver vy, datakontext, lager och fokus', () => {
    const lines = describeViewForPrompt(
      {
        name: 'Träning',
        streams: ['training', 'sleep'],
        layers: [{ id: 'l1', mark: 'line', stream: 'training', metric: 'calories', yTrack: 0 }],
        calendar: { columnUnit: 'week' },
        focusStart: '2026-01-01T00:00:00Z',
        focusEnd: '2026-01-31T00:00:00Z',
      },
      2
    );

    expect(lines[0]).toBe('Aktiv vy: "Träning".');
    expect(lines[1]).toContain('training, sleep');
    // Lagren skickas som JSON så att agenten kan behålla inställningarna.
    expect(lines.some((line) => line.includes('"stream":"training"'))).toBe(true);
    expect(lines.some((line) => line.includes('"metric":"calories"'))).toBe(true);
    expect(lines.some((line) => line.startsWith('Kalenderkolumn: week'))).toBe(true);
    expect(lines.some((line) => line.includes('2026-01-01T00:00:00Z'))).toBe(true);
  });

  it('säger till när vyn saknar streams, lager och fokus', () => {
    const lines = describeViewForPrompt(
      {
        name: 'Tom',
        streams: [],
        layers: [],
        calendar: { columnUnit: 'day' },
      },
      1
    );

    expect(lines[1]).toContain('inga streams valda');
    expect(lines[1]).toContain('ingen data');
    expect(lines.some((line) => line.trim() === '(inga)')).toBe(true);
    expect(lines.some((line) => line.includes('inget sparat fokus'))).toBe(true);
  });
});

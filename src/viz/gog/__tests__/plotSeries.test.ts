import { describe, expect, it } from 'vitest';
import { Atom, GogLayer } from '../../../core/schema';
import { buildPlotSeries } from '../plotSeries';
import { startOfColumnUtc } from '../time';
import { prepareWheelData } from '../wheelData';

const MS_DAY = 86_400_000;

function atom(
  id: string,
  stream: string,
  date: string,
  hour: number,
  values: Record<string, number>,
  end?: string
): Atom {
  const start = `${date}T${String(hour).padStart(2, '0')}:00:00.000Z`;
  return {
    id,
    stream,
    start,
    end: end ?? null,
    tz: 'Europe/Stockholm',
    values,
    tags: {},
    updated_at: start,
    deleted_at: null,
  };
}

const atoms = [
  atom('a1', 'A', '2026-06-01', 8, { value: 2, lo: 1, hi: 3, other: 5 }),
  atom('a2', 'A', '2026-06-01', 12, { value: 4, lo: 2, hi: 6, other: 7 }),
  atom('a3', 'A', '2026-06-08', 8, { value: 10, lo: 8, hi: 12, other: 9 }),
  atom('b1', 'B', '2026-06-01', 9, { value: 5, lo: 4, hi: 6, other: 1 }),
  atom('b2', 'B', '2026-06-02', 9, { value: 7, lo: 6, hi: 8, other: 2 }),
];

const centerTime = Date.UTC(2026, 5, 3, 12);
const centerColumnMs = startOfColumnUtc(centerTime, 'week');

function make(
  patch: Partial<GogLayer>,
  sourceAtoms: Atom[] = atoms
): ReturnType<typeof buildPlotSeries> {
  const layer: GogLayer = { id: 'l', mark: 'line', yTrack: 0, ...patch };
  return buildPlotSeries(layer, {
    data: prepareWheelData(sourceAtoms, [layer], MS_DAY),
    centerTime,
    centerColumnMs,
    columnMs: 7 * MS_DAY,
    cellMs: MS_DAY,
    rings: 7,
    columnWidth: 10,
    halfColumns: 4,
    stride: 1,
  });
}

describe('buildPlotSeries', () => {
  it('delar upp rader med facet', () => {
    const facets = make({ y: 'value', facet: 'stream' });

    expect(facets.map((facet) => facet.key)).toEqual(['A', 'B']);
    expect(facets[0].groups).toHaveLength(1);
    expect(facets[1].groups).toHaveLength(1);

    const weekA = facets[0].groups[0].points.find((p) => p.samples.length > 0);
    expect(weekA?.samples).toEqual(expect.arrayContaining([2, 4]));
    expect(weekA?.value).toBe(6);
  });

  it('aggregerar kolumnen enligt aggregate', () => {
    const expected: [GogLayer['aggregate'], number][] = [
      ['sum', 6],
      ['mean', 3],
      ['min', 2],
      ['max', 4],
      ['count', 2],
    ];

    for (const [aggregate, value] of expected) {
      const facets = make({ y: 'value', stream: 'A', aggregate });
      const week = facets[0].groups[0].points.find((p) => p.samples.length === 2);
      expect(week?.value).toBeCloseTo(value, 6);
    }
  });

  it('delar upp serier med color utan att skapa fler rader', () => {
    const facets = make({ y: 'value', color: 'stream' });

    expect(facets).toHaveLength(1);
    expect(facets[0].groups.map((group) => group.key)).toEqual(['A', 'B']);
    expect(facets[0].groups[0].color).not.toBe(facets[0].groups[1].color);
  });

  it('behandlar en färgskala som en färg, inte som en kanal', () => {
    const facets = make({
      y: 'value',
      color: { type: 'threshold', domain: [0], range: ['#3b82f6', '#ef4444'] },
    });

    expect(facets).toHaveLength(1);
    expect(facets[0].groups).toHaveLength(1);
  });

  it('ritar en trendlinje över råvärdena', () => {
    const trendAtoms = [
      atom('t1', 'T', '2026-06-01', 8, { value: 2 }),
      atom('t2', 'T', '2026-06-02', 8, { value: 4 }),
      atom('t3', 'T', '2026-06-03', 8, { value: 6 }),
    ];
    const facets = make(
      { mark: 'line', y: 'value', stream: 'T', transform: { type: 'trend', method: 'linear' } },
      trendAtoms
    );

    const points = facets[0].groups[0].points;
    expect(points.length).toBeGreaterThan(10);
    expect(points[points.length - 1].value).toBeGreaterThan(points[0].value);
  });

  it('ritar en beräknad responskurva med puckel vid dosen', () => {
    const responseAtoms = [atom('r1', 'R', '2026-06-03', 12, { value: 100 })];
    const facets = make(
      {
        mark: 'area',
        y: 'value',
        stream: 'R',
        transform: { type: 'response', halfLife: '5h' },
      },
      responseAtoms
    );

    const points = facets[0].groups[0].points;
    expect(points.length).toBeGreaterThan(100);
    expect(Math.max(...points.map((point) => point.value))).toBeGreaterThan(95);
  });

  it('använder y1/y2 som undre och övre gräns', () => {
    const facets = make({ mark: 'errorbar', y: 'value', y1: 'lo', y2: 'hi', stream: 'A' });
    const week = facets[0].groups[0].points.find((p) => p.samples.length > 0);

    expect(week?.lower).toBe(1);
    expect(week?.upper).toBe(6);
  });

  it('faller tillbaka på min/max när y1/y2 saknas', () => {
    const facets = make({ mark: 'band', y: 'value', stream: 'A' });
    const week = facets[0].groups[0].points.find((p) => p.samples.length > 0);

    expect(week?.lower).toBe(2);
    expect(week?.upper).toBe(4);
  });

  it('behåller råvärdena för boxplot', () => {
    const facets = make({ mark: 'boxplot', y: 'value', stream: 'A' });
    const week = facets[0].groups[0].points.find((p) => p.samples.length > 0);

    expect(week?.samples).toEqual([2, 4]);
  });

  it('läser ett numeriskt color-värde för heatmap', () => {
    const facets = make({ mark: 'heatmap', y: 'value', color: 'other', stream: 'A' });
    const week = facets[0].groups[0].points.find((p) => p.samples.length > 0);

    expect(week?.colorValue).toBe(12);
  });

  it('hämtar punkter kring vyens mitt när kameran panorerar', () => {
    const calendarAtoms = [
      atom('j1', 'A', '2026-06-01', 8, { value: 2 }),
      atom('d1', 'A', '2026-12-01', 8, { value: 7 }),
    ];
    const layer: GogLayer = {
      id: 'l',
      mark: 'point',
      y: 'value',
      stream: 'A',
      aggregate: 'none',
      yTrack: 0,
    };
    const viewCenterTime = Date.UTC(2026, 11, 1, 12);

    const facets = buildPlotSeries(layer, {
      data: prepareWheelData(calendarAtoms, [layer], MS_DAY),
      centerTime,
      centerColumnMs: startOfColumnUtc(viewCenterTime, 'week'),
      viewCenterTime,
      columnMs: 7 * MS_DAY,
      cellMs: MS_DAY,
      rings: 7,
      columnWidth: 10,
      halfColumns: 4,
      stride: 1,
    });

    const points = facets[0].groups[0].points;
    expect(points).toHaveLength(1);
    expect(points[0].value).toBe(7);
  });

  it('använder end som x-kanal när den är vald', () => {
    const withEnd = [
      atom('e1', 'E', '2026-06-01', 8, { value: 2 }, '2026-06-02T08:00:00.000Z'),
    ];
    const facets = make(
      { mark: 'point', y: 'value', stream: 'E', aggregate: 'none', x: 'end' },
      withEnd
    );
    const point = facets[0].groups[0].points[0];
    const expectedX = ((Date.parse('2026-06-02T08:00:00.000Z') - centerTime) / (7 * MS_DAY)) * 10;

    expect(point.x).toBeCloseTo(expectedX, 6);
  });
});

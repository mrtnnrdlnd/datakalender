import { describe, expect, it } from 'vitest';
import { Atom, GogLayer } from '../../../core/schema';
import { MARK_RENDERERS } from '../markRenderers';
import { buildLayerSeries } from '../series';
import { startOfColumnUtc } from '../time';
import { prepareWheelData } from '../wheelData';

const MS_DAY = 86_400_000;

function atom(id: string, date: string, value: number): Atom {
  return {
    id,
    stream: 'test',
    start: `${date}T12:00:00.000Z`,
    end: null,
    tz: 'Europe/Stockholm',
    values: { value },
    tags: {},
    updated_at: `${date}T12:00:00.000Z`,
    deleted_at: null,
  };
}

const atoms = [
  atom('a', '2026-06-01', 2),
  atom('b', '2026-06-01', 4),
  atom('c', '2026-06-03', 10),
];

const centerTime = Date.UTC(2026, 5, 3, 12);
const centerColumnMs = startOfColumnUtc(centerTime, 'week');

function layer(aggregate: GogLayer['aggregate']): GogLayer {
  return { id: 'l', mark: 'line', stream: 'test', metric: 'value', yTrack: 0, aggregate };
}

function seriesFor(aggregate: GogLayer['aggregate'], halfColumns = 4) {
  const spec = layer(aggregate);
  return buildLayerSeries(spec, {
    data: prepareWheelData(atoms, [spec], MS_DAY),
    centerTime,
    centerColumnMs,
    columnMs: 7 * MS_DAY,
    cellMs: MS_DAY,
    rings: 7,
    columnWidth: 10,
    halfColumns,
    stride: 1,
  });
}

describe('buildLayerSeries', () => {
  const columnX = ((centerColumnMs - centerTime) / (7 * MS_DAY)) * 10 + 5;

  it('summerar cellerna i veckokolumnen', () => {
    const series = seriesFor('sum');
    const point = series.find((p) => Math.abs(p.x - columnX) < 1e-9);

    expect(point?.value).toBe(16);
  });

  it('viktar mean med antalet poster per cell', () => {
    const series = seriesFor('mean');
    const point = series.find((p) => Math.abs(p.x - columnX) < 1e-9);

    // Dag 1: (2 + 4) / 2 = 3 med två poster, dag 2: 10 med en post.
    expect(point?.value).toBeCloseTo(16 / 3, 6);
  });

  it('behåller varje post när aggregate är none', () => {
    const series = seriesFor('none');

    expect(series).toHaveLength(3);
    expect(series.map((p) => p.value).sort((a, b) => a - b)).toEqual([2, 4, 10]);
  });

  it('har en renderare för varje marktyp', () => {
    const marks: GogLayer['mark'][] = ['line', 'area', 'point', 'interval', 'rule'];
    for (const mark of marks) {
      expect(typeof MARK_RENDERERS[mark]).toBe('function');
    }
  });
});

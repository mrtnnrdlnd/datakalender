import { describe, expect, it } from 'vitest';
import { zodToJsonSchema } from 'zod-to-json-schema';
import { AtomMutationInputSchema, ViewSpecSchema } from '../schema';

/** OpenAI/DeepSeek accepterar bara ett enskilt items-schema, inte JSON Schema-tupler. */
function findTupleItems(node: unknown, path = '$'): string[] {
  if (Array.isArray(node)) {
    return node.flatMap((item, index) => findTupleItems(item, `${path}[${index}]`));
  }
  if (!node || typeof node !== 'object') return [];

  const record = node as Record<string, unknown>;
  const found = Array.isArray(record.items) ? [`${path}.items`] : [];
  for (const [key, value] of Object.entries(record)) {
    found.push(...findTupleItems(value, `${path}.${key}`));
  }
  return found;
}

describe('mutate_atoms-indata', () => {
  it('tar emot detaljerade rader med datum utan tid', () => {
    const parsed = AtomMutationInputSchema.parse({
      stream: 'väder-ifjol',
      start: '2026-01-01',
      values: { temp_min_c: -16.6, temp_medel_c: -11.8, temp_max_c: -8.6 },
    });

    expect(parsed.start).toBe('2026-01-01');
    expect(parsed.values?.temp_medel_c).toBe(-11.8);
  });
});

describe('verktygsschema', () => {
  it('använder inga tuple-items som OpenAI/DeepSeek avvisar', () => {
    const json = zodToJsonSchema(ViewSpecSchema) as unknown;

    expect(findTupleItems(json)).toEqual([]);
  });
});

describe('ViewSpec', () => {
  it('beskriver årshjulets spår, kalender och datakontext', () => {
    const parsed = ViewSpecSchema.parse({
      wheel: {
        calendar: { columnUnit: 'hour' },
        tracks: [{ id: 't1', mark: 'area', stream: 'fokus', color: '#ef4444' }],
        zoom: 2,
      },
      streams: ['fokus'],
    });

    expect(parsed.wheel?.tracks?.[0].stream).toBe('fokus');
    expect(parsed.wheel?.calendar?.columnUnit).toBe('hour');
    expect(parsed.wheel?.zoom).toBe(2);
    expect(parsed.streams).toEqual(['fokus']);
  });

  it('tar emot Plot-lika kanaler och de nya marktyperna', () => {
    const parsed = ViewSpecSchema.parse({
      wheel: {
        tracks: [
          {
            id: 'box',
            mark: 'boxplot',
            x: 'start',
            y: 'temp_c',
            color: 'stream',
            facet: 'stream',
            yTrack: 1,
            y1: 'temp_min',
            y2: 'temp_max',
            text: '{value}',
            unit: '°C',
          },
        ],
      },
    });

    const track = parsed.wheel?.tracks?.[0];
    expect(track?.mark).toBe('boxplot');
    expect(track?.x).toBe('start');
    expect(track?.y).toBe('temp_c');
    expect(track?.color).toBe('stream');
    expect(track?.facet).toBe('stream');
    expect(track?.yTrack).toBe(1);
    expect(track?.y1).toBe('temp_min');
    expect(track?.y2).toBe('temp_max');
    expect(track?.text).toBe('{value}');
    expect(track?.unit).toBe('°C');
  });

  it('tar emot period, upprullning och brytning i kalendern', () => {
    const parsed = ViewSpecSchema.parse({
      wheel: {
        calendar: {
          span: '1d',
          columnUnit: 'hour',
          unrollStart: 1.4,
          unrollEnd: 3,
          breakAngle: 90,
          breakGap: 30,
        },
      },
    });

    expect(parsed.wheel?.calendar).toMatchObject({
      span: '1d',
      columnUnit: 'hour',
      unrollStart: 1.4,
      unrollEnd: 3,
      breakAngle: 90,
      breakGap: 30,
    });
  });

  it('tar emot kameravinkel per zoom', () => {
    const parsed = ViewSpecSchema.parse({
      wheel: {
        calendar: {
          cameraAngleByZoom: [
            { zoom: 1, angle: 0 },
            { zoom: 2.4, angle: 90 },
          ],
        },
      },
    });

    expect(parsed.wheel?.calendar?.cameraAngleByZoom).toHaveLength(2);
    expect(parsed.wheel?.calendar?.cameraAngleByZoom?.[1]).toMatchObject({
      zoom: 2.4,
      angle: 90,
    });
  });

  it('tar emot brytning per zoom', () => {
    const parsed = ViewSpecSchema.parse({
      wheel: {
        calendar: {
          breakAngleByZoom: [
            { zoom: 1, angle: 180 },
            { zoom: 2.4, angle: 90 },
          ],
        },
      },
    });

    expect(parsed.wheel?.calendar?.breakAngleByZoom).toHaveLength(2);
    expect(parsed.wheel?.calendar?.breakAngleByZoom?.[1]).toMatchObject({
      zoom: 2.4,
      angle: 90,
    });
  });

  it('tar emot kalenderkolumn per zoom', () => {
    const parsed = ViewSpecSchema.parse({
      wheel: {
        calendar: {
          columnUnitByZoom: [
            { zoom: 1, unit: 'week' },
            { zoom: 2.4, unit: 'day' },
            { zoom: 3.5, unit: 'hour' },
          ],
        },
      },
    });

    expect(parsed.wheel?.calendar?.columnUnitByZoom).toHaveLength(3);
    expect(parsed.wheel?.calendar?.columnUnitByZoom?.[1]).toMatchObject({
      zoom: 2.4,
      unit: 'day',
    });
  });

  it('tar emot kolumnlängder per zoom', () => {
    const parsed = ViewSpecSchema.parse({
      wheel: {
        calendar: {
          columnSpan: '7d',
          columnSpanByZoom: [
            { zoom: 1, span: '7d' },
            { zoom: 2.4, span: '1d' },
            { zoom: 3.5, span: '45m' },
            { zoom: 4.5, span: '30s' },
          ],
        },
      },
    });

    expect(parsed.wheel?.calendar?.columnSpan).toBe('7d');
    expect(parsed.wheel?.calendar?.columnSpanByZoom).toHaveLength(4);
    expect(parsed.wheel?.calendar?.columnSpanByZoom?.[2]).toMatchObject({
      zoom: 3.5,
      span: '45m',
    });
  });

  it('tar emot en respons-transform för beräknade kurvor', () => {
    const parsed = ViewSpecSchema.parse({
      wheel: {
        tracks: [
          {
            id: 'koffein',
            mark: 'area',
            y: 'caffeine_mg',
            transform: { type: 'response', halfLife: '5h', absorption: '15m' },
          },
        ],
      },
    });

    expect(parsed.wheel?.tracks?.[0].transform).toMatchObject({
      type: 'response',
      halfLife: '5h',
      absorption: '15m',
    });
  });

  it('tar emot en trend-transform', () => {
    const parsed = ViewSpecSchema.parse({
      wheel: {
        tracks: [
          {
            id: 'trend',
            mark: 'line',
            y: 'vikt_kg',
            transform: { type: 'trend', method: 'loess', bandwidth: 0.4 },
          },
        ],
      },
    });

    expect(parsed.wheel?.tracks?.[0].transform).toMatchObject({
      type: 'trend',
      method: 'loess',
      bandwidth: 0.4,
    });
  });

  it('tar emot en tröskelfärg i color-kanalen', () => {
    const parsed = ViewSpecSchema.parse({
      wheel: {
        tracks: [
          {
            id: 'temp',
            mark: 'band',
            y: 'temp_c',
            y1: 'temp_min',
            y2: 'temp_max',
            color: {
              type: 'threshold',
              domain: [0],
              range: ['#3b82f6', '#ef4444'],
            },
          },
        ],
      },
    });

    expect(parsed.wheel?.tracks?.[0].color).toMatchObject({
      type: 'threshold',
      domain: [0],
      range: ['#3b82f6', '#ef4444'],
    });
  });

  it('tar emot datumcellernas färgkanal som en delvis kalenderpatch', () => {
    const parsed = ViewSpecSchema.parse({
      wheel: {
        calendar: {
          color: {
            by: 'stream',
            colors: { fokus: '#facc15' },
            palette: ['#38bdf8'],
          },
        },
      },
    });

    // Utelämnad columnUnit ska inte skriva över vyns kalenderläge.
    expect(parsed.wheel?.calendar?.columnUnit).toBeUndefined();
    const color = parsed.wheel?.calendar?.color;
    expect(typeof color).toBe('object');
    if (typeof color !== 'object' || color === null) {
      throw new Error('Färgen ska vara ett objekt');
    }
    expect(color.by).toBe('stream');
    expect(color.colors).toEqual({ fokus: '#facc15' });
    expect(color.palette).toEqual(['#38bdf8']);
  });

  it('tar emot kortformen för cellfärg och null för oförändrat fokus', () => {
    const parsed = ViewSpecSchema.parse({
      wheel: {
        calendar: { color: 'temp_medel_c' },
        focusStart: null,
        focusEnd: null,
      },
    });

    expect(parsed.wheel?.calendar?.color).toBe('temp_medel_c');
    expect(parsed.wheel?.focusStart).toBeNull();
    expect(parsed.wheel?.focusEnd).toBeNull();
  });

  it('kan rensa datumcellernas färg med color: null', () => {
    const parsed = ViewSpecSchema.parse({ wheel: { calendar: { color: null } } });

    expect(parsed.wheel?.calendar?.color).toBeNull();
  });

  it('tar inte emot graf-specar för chatten', () => {
    const parsed = ViewSpecSchema.parse({
      plot: { marks: [{ type: 'dot' }] },
      wheel: { zoom: 1 },
    });

    expect('plot' in parsed).toBe(false);
  });
});

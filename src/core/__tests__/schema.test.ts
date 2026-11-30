import { describe, expect, it } from 'vitest';
import { PlotSpecSchema, ViewSpecSchema } from '../schema';

describe('PlotSpec', () => {
  it('tar emot Plot-nära marks och options inklusive facet', () => {
    const parsed = PlotSpecSchema.parse({
      data: [{ månad: 'jan', summa: 4 }],
      options: {
        facet: { data: ['a', 'b'] },
        scales: { y: { nice: true } },
      },
      marks: [
        {
          type: 'barY',
          options: { x: 'månad', y: 'summa', fill: '#38bdf8' },
        },
      ],
    });

    expect(parsed.marks[0].type).toBe('barY');
    expect(parsed.marks[0].options.x).toBe('månad');
    expect(parsed.options.facet).toBeDefined();
  });

  it('kräver minst en mark', () => {
    expect(() => PlotSpecSchema.parse({ marks: [] })).toThrow();
  });
});

describe('ViewSpec', () => {
  it('håller isär Plot-spec och årshjul', () => {
    const parsed = ViewSpecSchema.parse({
      plot: {
        marks: [{ type: 'dot', data: [], options: { x: 'a', y: 'b' } }],
      },
      wheel: {
        calendar: { columnUnit: 'hour' },
        tracks: [{ id: 't1', mark: 'area', stream: 'fokus', color: '#ef4444' }],
        zoom: 2,
      },
    });

    expect(parsed.plot?.marks).toHaveLength(1);
    expect(parsed.wheel?.tracks?.[0].stream).toBe('fokus');
    expect(parsed.wheel?.calendar?.columnUnit).toBe('hour');
    expect(parsed.wheel?.zoom).toBe(2);
  });
});

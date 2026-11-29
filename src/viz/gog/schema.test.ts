import { describe, expect, it } from 'vitest';
import {
  GogSceneSchema,
  PlotChartSpecSchema,
  PlotRowsSchema,
  RuleMarkSchema,
} from './schema';

describe('GoG schemas', () => {
  it('parses all four mark types and applies defaults', () => {
    const scene = GogSceneSchema.parse({
      marks: [
        { kind: 'area', x0: -10, x1: 10, y0: 0, y1: 20, fill: '#123456' },
        { kind: 'rule', x: 0, y0: 0, y1: 20, stroke: '#ffffff' },
        {
          kind: 'interval',
          x0: 0,
          x1: 5,
          y0: 0,
          y1: 10,
          fill: '#abcdef',
          id: 'event-1',
        },
        { kind: 'point', x: 2, y: 10, fill: '#abcdef' },
      ],
      intervals: [
        {
          kind: 'interval',
          x0: 0,
          x1: 5,
          y0: 0,
          y1: 10,
          fill: '#abcdef',
          id: 'event-1',
        },
      ],
      labels: [{ kind: 'month', text: 'JUN', x: 0 }],
    });
    expect(scene.marks).toHaveLength(4);
    const rule = scene.marks.find((mark) => mark.kind === 'rule');
    expect(rule?.dash).toEqual([]);
    const interval = scene.marks.find((mark) => mark.kind === 'interval');
    expect(interval?.opacity).toBe(1);
    expect(interval?.selected).toBe(false);
  });

  it('rejects invalid rules and marks', () => {
    expect(() => RuleMarkSchema.parse({ kind: 'rule', x: 0, y0: 0, y1: 1 })).toThrow();
    expect(() =>
      GogSceneSchema.parse({
        marks: [{ kind: 'interval', x0: 0, x1: 1, y0: 0, y1: 1, fill: '#fff', opacity: 2 }],
        intervals: [],
        labels: [],
      }),
    ).toThrow();
  });

  it('parses plot specs and rows', () => {
    const spec = PlotChartSpecSchema.parse({ kind: 'bar', x: 'dag', y: 'antal' });
    expect(spec.height).toBe(140);
    expect(() =>
      PlotChartSpecSchema.parse({ kind: 'pie', x: 'dag', y: 'antal' }),
    ).toThrow();

    const rows = PlotRowsSchema.parse([
      { datum: new Date('2026-01-01'), antal: 2, etikett: 'nyår', aktiv: true },
    ]);
    expect(rows[0]?.antal).toBe(2);
  });
});

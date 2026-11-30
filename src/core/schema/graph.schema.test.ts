import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GRAPH_CONFIG,
  GraphConfigPatchSchema,
  GraphConfigSchema,
  graphConfigWithPatch,
} from './graph.schema';

describe('graph config', () => {
  it('fills every option with a usable default', () => {
    const config = GraphConfigSchema.parse({});
    expect(config.aggregate).toBe('sum');
    expect(config.fillMode).toBe('top');
    expect(config.pointMode).toBe('selected');
    expect(config.yDomainMode).toBe('auto');
    expect(config.yTicks).toBe(5);
    expect(config.palette).toBe('default');
    expect(config.hiddenCategories).toEqual([]);
    expect(config).toEqual(DEFAULT_GRAPH_CONFIG);
  });

  it('accepts a partial patch and merges it over the current config', () => {
    const patch = GraphConfigPatchSchema.parse({ aggregate: 'mean', fillOpacity: 0.5 });
    expect(patch).toEqual({ aggregate: 'mean', fillOpacity: 0.5 });
    const next = graphConfigWithPatch(DEFAULT_GRAPH_CONFIG, patch);
    expect(next.aggregate).toBe('mean');
    expect(next.fillOpacity).toBe(0.5);
    expect(next.fillMode).toBe(DEFAULT_GRAPH_CONFIG.fillMode);
  });

  it('rejects invalid values', () => {
    expect(() => GraphConfigSchema.parse({ aggregate: 'median' })).toThrow();
    expect(() => GraphConfigSchema.parse({ fillOpacity: 2 })).toThrow();
    expect(() => GraphConfigSchema.parse({ palette: 'neon' })).toThrow();
    expect(() => GraphConfigSchema.parse({ yTicks: 1 })).toThrow();
  });

  it('requires manual y bounds to be ordered', () => {
    expect(() =>
      graphConfigWithPatch(DEFAULT_GRAPH_CONFIG, {
        yDomainMode: 'manual',
        yMin: 10,
        yMax: -10,
      }),
    ).toThrow(/Y-domän/);
    const valid = graphConfigWithPatch(DEFAULT_GRAPH_CONFIG, {
      yDomainMode: 'manual',
      yMin: -10,
      yMax: 10,
    });
    expect(valid.yMin).toBe(-10);
    expect(valid.yMax).toBe(10);
  });

  it('accepts configured series, bands and defaults', () => {
    const config = GraphConfigSchema.parse({
      series: [
        { id: 'min', metric: 'weather_temp_min', category: 'Väder', mark: 'line' },
        {
          id: 'range',
          label: 'Dygnsspann',
          expression: 'weather_temp_max - weather_temp_min',
          mark: 'area',
        },
      ],
      bands: [
        { id: 'temp', lowerSeriesId: 'min', upperSeriesId: 'range', opacity: 0.2 },
      ],
    });
    expect(config.series).toHaveLength(2);
    expect(config.series[0]?.aggregate).toBe('sum');
    expect(config.series[0]?.category).toBe('Väder');
    expect(config.series[1]?.category).toBeNull();
    expect(config.bands[0]?.opacity).toBe(0.2);
    expect(config.boxWidth).toBe(0.62);
    expect(config.series[0]?.curve).toBeUndefined();

    const patched = GraphConfigPatchSchema.parse({
      series: [{ id: 'max', metric: 'weather_temp_max', category: 'Väder' }],
      bands: [],
    });
    const next = graphConfigWithPatch(config, patched);
    expect(next.series.map((series) => series.id)).toEqual(['max']);
    expect(next.bands).toEqual([]);
  });

  it('prunes bands that reference removed series when only series is patched', () => {
    const config = GraphConfigSchema.parse({
      series: [
        { id: 'min', metric: 'low' },
        { id: 'max', metric: 'high' },
      ],
      bands: [{ id: 'span', lowerSeriesId: 'min', upperSeriesId: 'max' }],
    });
    const next = graphConfigWithPatch(
      config,
      GraphConfigPatchSchema.parse({
        series: [
          { id: 'min', metric: 'low', category: 'Väder' },
          { id: 'max', metric: 'high', category: 'Väder' },
        ],
      }),
    );
    expect(next.bands).toHaveLength(1);

    const removed = graphConfigWithPatch(
      config,
      GraphConfigPatchSchema.parse({ series: [{ id: 'max', metric: 'high' }] }),
    );
    expect(removed.bands).toEqual([]);
  });

  it('rejects ambiguous series and impossible bands', () => {
    expect(() =>
      GraphConfigSchema.parse({
        series: [{ id: 'bad', metric: 'a', expression: 'a + 1' }],
      }),
    ).toThrow(/antingen metric eller expression/);
    expect(() => GraphConfigSchema.parse({ series: [{ id: 'bad' }] })).toThrow(
      /antingen metric eller expression/,
    );
    expect(() =>
      GraphConfigSchema.parse({
        series: [{ id: 'bad', expression: 'a +' }],
      }),
    ).toThrow(/uttryck/i);
    expect(() =>
      GraphConfigSchema.parse({
        series: [
          { id: 'same', metric: 'a' },
          { id: 'same', metric: 'b' },
        ],
      }),
    ).toThrow(/mer än en gång/);
    expect(() =>
      GraphConfigSchema.parse({
        series: [{ id: 'only', metric: 'a' }],
        bands: [{ id: 'band', lowerSeriesId: 'only', upperSeriesId: 'missing' }],
      }),
    ).toThrow(/okänd serie/);
    expect(() =>
      GraphConfigSchema.parse({
        series: [{ id: 'only', metric: 'a' }],
        bands: [{ id: 'band', lowerSeriesId: 'only', upperSeriesId: 'only' }],
      }),
    ).toThrow(/två olika serier/);
  });
});

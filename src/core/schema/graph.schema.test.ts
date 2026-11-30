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
});

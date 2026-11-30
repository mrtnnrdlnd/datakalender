import { describe, expect, it, vi } from 'vitest';
import { createAgentTools } from './tools';
import type { DuckDbCatalogState } from '../core/db/duckdb.protocol';
import type { CalendarMutationPlan } from '../core/storage/events.repository';
import {
  DEFAULT_GRAPH_CONFIG,
  graphConfigWithPatch,
  type GraphConfig,
  type GraphConfigPatch,
} from '../core/schema/graph.schema';

const EVENT_ROW: Record<string, unknown> = {
  id: '11111111-1111-4111-8111-111111111111',
  title: 'Djuparbete åäö',
  description: null,
  start: '2026-02-03T09:00:00Z',
  end: '2026-02-03T10:00:00Z',
  timezone: 'Europe/Stockholm',
  category: 'Fokus',
  metric_keys: ['focus'],
  metric_values: [8],
  tags: ['djuparbete'],
  created_at: '2026-02-01T00:00:00Z',
  updated_at: '2026-02-01T00:00:00Z',
  duration_minutes: 60,
};

const CATALOG: DuckDbCatalogState = {
  ready: true,
  partitionCount: 1,
  eventCount: 1,
  metricKeys: ['focus'],
  categories: ['Fokus'],
  invalidLines: 0,
  refreshedAt: '2026-02-01T00:00:00.000Z',
};

function createFakeDb() {
  return {
    queryRows: vi.fn(async (sql: string) => {
      if (sql.includes('event_count') && !sql.includes('GROUP BY')) {
        return [{ event_count: 1 }];
      }
      if (sql.includes('GROUP BY 1, 2')) {
        return [
          {
            bucket: '2026-02-03',
            category: 'Fokus',
            event_count: 1,
            metric_sum: 8,
            metric_avg: 8,
          },
        ];
      }
      if (sql.includes('lead("start")')) {
        return [
          {
            gap_start: '2026-02-03T10:00:00Z',
            gap_end: '2026-02-03T12:00:00Z',
            minutes: 120,
          },
        ];
      }
      return [EVENT_ROW];
    }),
  };
}

function createTools(overrides: Partial<Parameters<typeof createAgentTools>[0]> = {}) {
  const stageMutation = vi.fn((plan: CalendarMutationPlan) => ({ token: `token-${plan.kind}` }));
  const focusView = vi.fn(() => ({ ok: true as const, message: 'Veckofönstret flyttat.' }));
  let graphConfig: GraphConfig = DEFAULT_GRAPH_CONFIG;
  const getGraphConfig = vi.fn(() => graphConfig);
  const configureGraph = vi.fn((patch: GraphConfigPatch) => {
    graphConfig = graphConfigWithPatch(graphConfig, patch);
    return graphConfig;
  });
  const resetGraphConfig = vi.fn(() => {
    graphConfig = DEFAULT_GRAPH_CONFIG;
  });
  const tools = createAgentTools({
    db: createFakeDb(),
    getCatalog: () => CATALOG,
    getWindow: () => ({
      from: '2026-02-01T00:00:00.000Z',
      to: '2026-02-08T00:00:00.000Z',
    }),
    stageMutation,
    focusView,
    getGraphConfig,
    configureGraph,
    resetGraphConfig,
    defaultTimezone: () => 'Europe/Stockholm',
    ...overrides,
  });
  return { tools, stageMutation, focusView, configureGraph, resetGraphConfig };
}

const OPTIONS = { toolCallId: 'test', messages: [] };

describe('agent tools', () => {
  it('queries and parses events with metrics and tags', async () => {
    const { tools } = createTools();
    const result = await tools.query_events.execute(
      {
        from: '2026-02-01T00:00:00Z',
        to: '2026-02-08T00:00:00Z',
        limit: 10,
      },
      OPTIONS,
    );
    expect(result).toMatchObject({
      count: 1,
      total_in_range: 1,
      truncated: false,
    });
    if ('error' in result) throw new Error(result.error);
    expect(result.events[0]?.metrics.focus).toBe(8);
    expect(result.events[0]?.tags).toEqual(['djuparbete']);
  });

  it('aggregates a known metric and rejects unknown ones', async () => {
    const { tools } = createTools();
    const result = await tools.aggregate_metric.execute(
      {
        metric: 'focus',
        bucket: 'day',
        from: '2026-02-01T00:00:00Z',
        to: '2026-02-08T00:00:00Z',
      },
      OPTIONS,
    );
    if ('error' in result) throw new Error(result.error);
    expect(result.total_sum).toBe(8);
    expect(result.rows[0]?.bucket).toBe('2026-02-03');

    const unknown = await tools.aggregate_metric.execute(
      {
        metric: 'okand',
        bucket: 'day',
        from: '2026-02-01T00:00:00Z',
        to: '2026-02-08T00:00:00Z',
      },
      OPTIONS,
    );
    expect(unknown).toHaveProperty('error');
  });

  it('finds gaps', async () => {
    const { tools } = createTools();
    const result = await tools.find_gaps.execute(
      {
        from: '2026-02-01T00:00:00Z',
        to: '2026-02-08T00:00:00Z',
        min_duration_minutes: 30,
      },
      OPTIONS,
    );
    if ('error' in result) throw new Error(result.error);
    expect(result.gaps).toHaveLength(1);
    expect(result.gaps[0]?.minutes).toBe(120);
  });

  it('stages create mutations only with dry_run=true', async () => {
    const { tools, stageMutation } = createTools();
    const result = await tools.create_events.execute(
      {
        dry_run: true,
        events: [
          {
            title: 'Fokuspass',
            start: '2026-02-03T09:00:00Z',
            end: '2026-02-03T10:00:00Z',
            category: 'Fokus',
            metrics: { focus: 8 },
          },
        ],
      },
      OPTIONS,
    );
    if ('error' in result) throw new Error(result.error);
    expect(result.status).toBe('awaiting_confirmation');
    expect(result.confirmation_token).toBe('token-create');
    expect(stageMutation).toHaveBeenCalledTimes(1);
    expect(stageMutation.mock.calls[0]?.[0].events[0]?.timezone).toBe('Europe/Stockholm');
  });

  it('refuses direct execution', async () => {
    const { tools, stageMutation } = createTools();
    const result = await tools.create_events.execute(
      {
        dry_run: false,
        events: [{ title: 'Fokuspass', start: '2026-02-03T09:00:00Z' }],
      },
      OPTIONS,
    );
    expect(result).toHaveProperty('error');
    expect(stageMutation).not.toHaveBeenCalled();
  });

  it('moves and zooms the view through focusView', async () => {
    const { tools, focusView } = createTools();
    const result = await tools.focus_view.execute(
      {
        from: '2026-02-01T00:00:00Z',
        to: '2026-02-08T00:00:00Z',
        category: 'Fokus',
        metric: 'focus',
        zoom: 'month',
      },
      OPTIONS,
    );
    if ('error' in result) throw new Error(result.error);
    expect(result.ok).toBe(true);
    expect(focusView).toHaveBeenCalledWith({
      from: '2026-02-01T00:00:00.000Z',
      to: '2026-02-08T00:00:00.000Z',
      category: 'Fokus',
      metric: 'focus',
      zoom: 'month',
    });
  });

  it('selects multiple categories through focus_view', async () => {
    const { tools, focusView } = createTools();
    const result = await tools.focus_view.execute(
      { categories: ['Fokus', 'Möte'] },
      OPTIONS,
    );
    if ('error' in result) throw new Error(result.error);
    expect(focusView).toHaveBeenCalledWith(
      expect.objectContaining({ categories: ['Fokus', 'Möte'] }),
    );
  });

  it('configures the graph and reports the effective config', async () => {
    const { tools, configureGraph } = createTools();
    const result = await tools.configure_graph.execute(
      {
        aggregate: 'mean',
        yDomainMode: 'manual',
        yMin: -10,
        yMax: 10,
        hiddenCategories: ['Möte'],
        fillMode: 'all',
      },
      OPTIONS,
    );
    if ('error' in result) throw new Error(result.error);
    expect(result.ok).toBe(true);
    expect(result.config.aggregate).toBe('mean');
    expect(result.config.yDomainMode).toBe('manual');
    expect(result.config.hiddenCategories).toEqual(['Möte']);
    expect(result.changed).toEqual(
      expect.arrayContaining(['aggregate', 'yDomainMode', 'yMin', 'yMax', 'hiddenCategories', 'fillMode']),
    );
    expect(configureGraph).toHaveBeenCalledTimes(1);
  });

  it('configures multiple series, a band and a derived expression', async () => {
    const { tools } = createTools();
    const result = await tools.configure_graph.execute(
      {
        series: [
          {
            id: 'min',
            label: 'Min',
            metric: 'focus',
            category: 'Fokus',
            aggregate: 'mean',
            mark: 'line',
          },
          {
            id: 'max',
            label: 'Max',
            metric: 'focus',
            category: 'Fokus',
            aggregate: 'max',
            mark: 'box',
          },
          {
            id: 'derived',
            expression: 'focus * 2',
            category: 'Fokus',
            aggregate: 'mean',
            mark: 'area',
          },
        ],
        bands: [
          { id: 'span', lowerSeriesId: 'min', upperSeriesId: 'max', opacity: 0.2 },
        ],
        boxWidth: 0.5,
      },
      OPTIONS,
    );
    if ('error' in result) throw new Error(result.error);
    expect(result.config.series).toHaveLength(3);
    expect(result.config.series.map((series) => series.mark)).toEqual([
      'line',
      'box',
      'area',
    ]);
    expect(result.config.series[2]?.expression).toBe('focus * 2');
    expect(result.config.bands[0]?.lowerSeriesId).toBe('min');
    expect(result.config.boxWidth).toBe(0.5);
    expect(result.changed).toEqual(
      expect.arrayContaining(['series', 'bands', 'boxWidth']),
    );
  });

  it('rejects series metrics and expressions the catalog does not know', async () => {
    const { tools, configureGraph } = createTools();
    const unknownMetric = await tools.configure_graph.execute(
      {
        series: [
          {
            id: 'bad',
            metric: 'nope',
            category: null,
            aggregate: 'mean',
            mark: 'line',
          },
        ],
      },
      OPTIONS,
    );
    if (!('error' in unknownMetric)) throw new Error('Okänt mätvärde accepterades.');
    expect(unknownMetric.error).toContain('nope');

    const unknownExpression = await tools.configure_graph.execute(
      {
        series: [
          {
            id: 'bad-expression',
            expression: 'focus - missing',
            category: null,
            aggregate: 'mean',
            mark: 'line',
          },
        ],
      },
      OPTIONS,
    );
    if (!('error' in unknownExpression)) throw new Error('Okänt uttryck accepterades.');
    expect(unknownExpression.error).toContain('missing');
    expect(configureGraph).not.toHaveBeenCalled();
  });

  it('resets the graph config through configure_graph', async () => {
    const { tools, resetGraphConfig } = createTools();
    const configured = await tools.configure_graph.execute({ fillMode: 'none' }, OPTIONS);
    if ('error' in configured) throw new Error(configured.error);
    expect(configured.config.fillMode).toBe('none');
    const reset = await tools.configure_graph.execute({ reset: true }, OPTIONS);
    if ('error' in reset) throw new Error(reset.error);
    expect(reset.config.fillMode).toBe(DEFAULT_GRAPH_CONFIG.fillMode);
    expect(resetGraphConfig).toHaveBeenCalledTimes(1);
  });
});

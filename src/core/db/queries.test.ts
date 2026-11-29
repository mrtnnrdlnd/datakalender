import { describe, expect, it } from 'vitest';
import {
  buildEventWindowQuery,
  buildGapQuery,
  buildInsertEventMetricsSql,
  buildInsertEventRowsSql,
  buildInsertEventTagsSql,
  buildMetricRollupQuery,
  MAX_EVENT_LIMIT,
  parseEventWindowRow,
  parseGapRow,
  parseMetricRollupRow,
  rowToCalendarEvent,
  sqlString,
  sqlTimestamp,
} from './queries';
import { createEventRecord } from '../schema/event.schema';

describe('SQL helpers', () => {
  it('escapes single quotes', () => {
    expect(sqlString("O'Brien")).toBe("'O''Brien'");
  });

  it('builds UTC timestamp literals', () => {
    expect(sqlTimestamp('2026-02-03T09:00:00.000Z')).toBe(
      "TIMESTAMP '2026-02-03 09:00:00.000'",
    );
  });
});

describe('query builders', () => {
  const range = { from: '2026-02-01T00:00:00.000Z', to: '2026-02-08T00:00:00.000Z' };

  it('builds a filtered event window query', () => {
    const sql = buildEventWindowQuery({
      ...range,
      category: "O'Brien",
      tags: ['fokus'],
      limit: 50,
    });
    expect(sql).toContain('deleted = false');
    expect(sql).toContain("'O''Brien'");
    expect(sql).toContain("list_contains(tags, 'fokus')");
    expect(sql).toContain('ORDER BY "start" ASC');
    expect(sql).toContain('LIMIT 50');
    expect(sql).toContain('metric_keys');
  });

  it('clamps the scene limit and paginates with a stable order', () => {
    expect(buildEventWindowQuery({ ...range, limit: 999_999 })).toContain(
      `LIMIT ${MAX_EVENT_LIMIT}`,
    );
    expect(buildEventWindowQuery({ ...range, limit: 0 })).toContain('LIMIT 1');
    const page = buildEventWindowQuery({ ...range, limit: 50, offset: 100 });
    expect(page).toContain('ORDER BY "start" ASC, id ASC');
    expect(page).toContain('LIMIT 50 OFFSET 100');
    expect(buildEventWindowQuery({ ...range, offset: -5 })).not.toContain('OFFSET');
  });

  it('rejects invalid ranges', () => {
    expect(() =>
      buildEventWindowQuery({ from: '2026-02-08T00:00:00Z', to: '2026-02-01T00:00:00Z' }),
    ).toThrow(/Start måste ligga före slut/);
  });

  it('builds a metric rollup with a safe key', () => {
    const sql = buildMetricRollupQuery({ ...range, metric: 'focus', bucket: 'week' });
    expect(sql).toContain("map_extract_value(metrics, 'focus')");
    expect(sql).toContain("date_trunc('week'");
    expect(sql).toContain('GROUP BY 1, 2');
  });

  it('rejects unsafe metric keys', () => {
    expect(() =>
      buildMetricRollupQuery({ ...range, metric: 'focus; DROP TABLE events', bucket: 'day' }),
    ).toThrow(/Mätvärdesnycklar/);
  });

  it('builds gap queries with a minimum and cap', () => {
    const sql = buildGapQuery({ ...range, minDurationMinutes: 30 });
    expect(sql).toContain('lead("start")');
    expect(sql).toContain('>= 30');
    const capped = buildGapQuery({ ...range, minDurationMinutes: 99999 });
    expect(capped).toContain('>= 1440');
  });

  it('builds escaped inserts for the relational snapshot', () => {
    const event = createEventRecord(
      {
        title: "O'Brien åäö",
        start: '2026-02-03T09:00:00Z',
        timezone: 'Europe/Stockholm',
        category: 'Fokus',
        metrics: { focus: 8 },
        tags: ["O'Brien"],
      },
      new Date('2026-02-01T00:00:00.000Z'),
      '11111111-1111-4111-8111-111111111111',
    );
    const rowsSql = buildInsertEventRowsSql([event]);
    expect(rowsSql).toContain("'O''Brien åäö'");
    expect(rowsSql).toContain("TIMESTAMP '2026-02-03 09:00:00.000'");
    expect(rowsSql).toContain("'Fokus'");
    const metricsSql = buildInsertEventMetricsSql([event]);
    expect(metricsSql).toContain("'focus', 8");
    const tagsSql = buildInsertEventTagsSql([event]);
    expect(tagsSql).toContain("'O''Brien'");
    expect(buildInsertEventMetricsSql([])).toBeNull();
    expect(buildInsertEventTagsSql([])).toBeNull();
  });
});

describe('row parsers', () => {
  const row: Record<string, unknown> = {
    id: '11111111-1111-4111-8111-111111111111',
    title: 'Fika å ä ö',
    description: null,
    start: '2026-02-03T09:00:00Z',
    end: '2026-02-03T10:00:00Z',
    timezone: 'Europe/Stockholm',
    category: 'Fokus',
    metric_keys: ['focus', 'duration'],
    metric_values: [8, 60],
    tags: ['åäö', '🚀'],
    created_at: '2026-02-01T00:00:00Z',
    updated_at: '2026-02-01T00:00:00Z',
    duration_minutes: 60,
  };

  it('parses an event row into a validated calendar event', () => {
    const parsedRow = parseEventWindowRow(row);
    expect(parsedRow).not.toBeNull();
    if (!parsedRow) return;
    const event = rowToCalendarEvent(parsedRow);
    expect(event.title).toBe('Fika å ä ö');
    expect(event.metrics.focus).toBe(8);
    expect(event.tags).toEqual(['åäö', '🚀']);
    expect(event.description).toBeUndefined();
    expect(event.start).toBe('2026-02-03T09:00:00.000Z');
  });

  it('skips malformed rows', () => {
    expect(parseEventWindowRow({ id: 'x' })).toBeNull();
    expect(parseMetricRollupRow({ bucket: '2026-02-01' })).toBeNull();
    expect(parseGapRow({ gap_start: 'x' })).toBeNull();
  });

  it('handles events without metrics or tags', () => {
    const parsedRow = parseEventWindowRow({ ...row, metric_keys: null, metric_values: null, tags: null });
    expect(parsedRow).not.toBeNull();
    if (!parsedRow) return;
    const event = rowToCalendarEvent(parsedRow);
    expect(event.metrics).toEqual({});
    expect(event.tags).toEqual([]);
  });

  it('parses rollup and gap rows', () => {
    expect(
      parseMetricRollupRow({
        bucket: '2026-02-01',
        category: 'Fokus',
        event_count: 3,
        metric_sum: 12.5,
        metric_avg: 4.16,
      }),
    ).toEqual({
      bucket: '2026-02-01',
      category: 'Fokus',
      event_count: 3,
      metric_sum: 12.5,
      metric_avg: 4.16,
    });
    expect(
      parseGapRow({
        gap_start: '2026-02-01T09:00:00Z',
        gap_end: '2026-02-01T12:00:00Z',
        minutes: 180,
      }),
    ).toEqual({
      gap_start: '2026-02-01T09:00:00Z',
      gap_end: '2026-02-01T12:00:00Z',
      minutes: 180,
    });
  });
});

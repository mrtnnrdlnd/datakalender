import {
  CalendarEventSchema,
  METRIC_KEY_PATTERN,
  TagsSchema,
  type CalendarEvent,
} from '../schema/event.schema';
import type { EventSummary, MetricRollupRow } from '../schema/tools.schema';

/** SQL string literal with escaped single quotes. */
export function sqlString(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function utcLiteral(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) throw new Error(`Ogiltig tid: ${iso}`);
  return date.toISOString().slice(0, 23).replace('T', ' ');
}

/** UTC TIMESTAMP literal for DuckDB (no ICU/timezone extension required). */
export function sqlTimestamp(iso: string): string {
  return `TIMESTAMP ${sqlString(utcLiteral(iso))}`;
}

export function assertMetricKey(metric: string): string {
  if (!METRIC_KEY_PATTERN.test(metric)) {
    throw new Error(
      'Mätvärdesnycklar får bara innehålla A-Z, a-z, 0-9 och _. Använd en av de tillgängliga nycklarna.',
    );
  }
  return sqlString(metric);
}

export interface TimeRange {
  from: string;
  to: string;
}

function rangeCondition(range: TimeRange): string {
  const from = Date.parse(range.from);
  const to = Date.parse(range.to);
  if (Number.isNaN(from) || Number.isNaN(to)) throw new Error('Ogiltigt tidsintervall.');
  if (from >= to) throw new Error('Start måste ligga före slut.');
  return `"start" >= ${sqlTimestamp(range.from)} AND "start" < ${sqlTimestamp(range.to)}`;
}

function filterConditions(options: TimeRange & {
  category?: string | null;
  tags?: readonly string[];
}): string[] {
  const conditions = ['deleted = false', rangeCondition(options)];
  if (options.category) conditions.push(`category = ${sqlString(options.category)}`);
  for (const tag of options.tags ?? []) {
    conditions.push(`list_contains(tags, ${sqlString(tag)})`);
  }
  return conditions;
}

const EVENT_SELECT = `
  id,
  title,
  description,
  strftime("start", '%Y-%m-%dT%H:%M:%SZ') AS "start",
  CASE
    WHEN "end" IS NULL THEN NULL
    ELSE strftime("end", '%Y-%m-%dT%H:%M:%SZ')
  END AS "end",
  timezone,
  category,
  map_keys(metrics) AS metric_keys,
  map_values(metrics) AS metric_values,
  tags,
  strftime(created_at, '%Y-%m-%dT%H:%M:%SZ') AS created_at,
  strftime(updated_at, '%Y-%m-%dT%H:%M:%SZ') AS updated_at,
  CAST(date_diff('minute', "start", "end") AS INTEGER) AS duration_minutes
`;

export interface EventWindowQueryOptions extends TimeRange {
  category?: string | null;
  tags?: readonly string[];
  limit?: number;
  offset?: number;
}

/** Upper bound for one calendar cache load. */
export const MAX_EVENT_LIMIT = 12_000;

export interface EventWindowRow {
  id: string;
  title: string;
  description: string | null;
  start: string;
  end: string | null;
  timezone: string;
  category: string;
  metric_keys: string[] | null;
  metric_values: number[] | null;
  tags: string[] | null;
  created_at: string;
  updated_at: string;
  duration_minutes: number | null;
}

export function buildEventWindowQuery(options: EventWindowQueryOptions): string {
  const limit = Math.max(1, Math.min(Math.trunc(options.limit ?? 2000), MAX_EVENT_LIMIT));
  const offset = Math.max(0, Math.trunc(options.offset ?? 0));
  return `SELECT ${EVENT_SELECT}
FROM events
WHERE ${filterConditions(options).join(' AND ')}
ORDER BY "start" ASC, id ASC
LIMIT ${limit}${offset > 0 ? ` OFFSET ${offset}` : ''}`;
}

export function buildEventCountQuery(options: Omit<EventWindowQueryOptions, 'limit'>): string {
  return `SELECT CAST(COUNT(*) AS INTEGER) AS event_count
FROM events
WHERE ${filterConditions(options).join(' AND ')}`;
}

export function bucketExpression(bucket: 'day' | 'week' | 'month'): string {
  if (bucket !== 'day' && bucket !== 'week' && bucket !== 'month') {
    throw new Error(`Ogiltig bucket: ${bucket}`);
  }
  return `date_trunc('${bucket}', "start")`;
}

export interface MetricRollupQueryOptions extends TimeRange {
  metric: string;
  bucket: 'day' | 'week' | 'month';
  category?: string | null;
}

export function buildMetricRollupQuery(options: MetricRollupQueryOptions): string {
  const metric = assertMetricKey(options.metric);
  const conditions = filterConditions(options).join(' AND ');
  return `SELECT
  strftime(${bucketExpression(options.bucket)}, '%Y-%m-%d') AS bucket,
  category,
  CAST(COUNT(*) AS INTEGER) AS event_count,
  COALESCE(SUM(CAST(map_extract_value(metrics, ${metric}) AS DOUBLE)), 0) AS metric_sum,
  COALESCE(AVG(CAST(map_extract_value(metrics, ${metric}) AS DOUBLE)), 0) AS metric_avg
FROM events
WHERE ${conditions}
GROUP BY 1, 2
ORDER BY 1 ASC, 2 ASC`;
}

export interface GapQueryOptions extends TimeRange {
  minDurationMinutes: number;
  category?: string | null;
}

export function buildGapQuery(options: GapQueryOptions): string {
  const minimum = Math.max(5, Math.min(Math.trunc(options.minDurationMinutes), 24 * 60));
  const conditions = filterConditions(options).join(' AND ');
  return `WITH ordered AS (
  SELECT
    COALESCE("end", "start") AS busy_until,
    lead("start") OVER (ORDER BY "start") AS next_start
  FROM events
  WHERE ${conditions}
)
SELECT
  strftime(busy_until, '%Y-%m-%dT%H:%M:%SZ') AS gap_start,
  strftime(next_start, '%Y-%m-%dT%H:%M:%SZ') AS gap_end,
  CAST(date_diff('minute', busy_until, next_start) AS INTEGER) AS minutes
FROM ordered
WHERE next_start IS NOT NULL
  AND next_start > busy_until
  AND date_diff('minute', busy_until, next_start) >= ${minimum}
ORDER BY minutes DESC
LIMIT 50`;
}

export function buildEventsByIdsQuery(ids: readonly string[]): string {
  if (ids.length === 0) throw new Error('Inga id:n angavs.');
  const list = ids.map((id) => sqlString(id)).join(', ');
  return `SELECT ${EVENT_SELECT}
FROM events
WHERE deleted = false AND id IN (${list})
ORDER BY "start" ASC`;
}

/**
 * The relational snapshot replaces the JSONL extension. OPFS stays canonical,
 * but JSONL is parsed by Zod in the worker and inserted into these typed tables.
 * Everything below uses DuckDB core functions only, so no extensions are
 * downloaded at runtime and the app works offline.
 */
export const EVENT_TABLES_SQL: readonly string[] = [
  `CREATE OR REPLACE TABLE event_rows (
    id VARCHAR NOT NULL,
    title VARCHAR NOT NULL,
    description VARCHAR,
    "start" TIMESTAMP NOT NULL,
    "end" TIMESTAMP,
    timezone VARCHAR NOT NULL,
    category VARCHAR NOT NULL,
    deleted BOOLEAN NOT NULL,
    created_at TIMESTAMP NOT NULL,
    updated_at TIMESTAMP NOT NULL
  )`,
  `CREATE OR REPLACE TABLE event_metrics (
    event_id VARCHAR NOT NULL,
    metric VARCHAR NOT NULL,
    value DOUBLE NOT NULL
  )`,
  `CREATE OR REPLACE TABLE event_tags (
    event_id VARCHAR NOT NULL,
    tag VARCHAR NOT NULL
  )`,
];

export const EVENTS_VIEW_SQL = `
CREATE OR REPLACE VIEW events AS
SELECT
  e.id,
  e.title,
  e.description,
  e."start",
  e."end",
  e.timezone,
  e.category,
  (
    SELECT map_from_entries(list({'key': m.metric, 'value': m.value}))
    FROM event_metrics m
    WHERE m.event_id = e.id
  ) AS metrics,
  (
    SELECT list(t.tag)
    FROM event_tags t
    WHERE t.event_id = e.id
  ) AS tags,
  e.deleted,
  e.created_at,
  e.updated_at
FROM event_rows e`;

export function buildInsertEventRowsSql(events: readonly CalendarEvent[]): string {
  if (events.length === 0) throw new Error('Inga händelser att infoga.');
  const rows = events.map((event) => {
    const values = [
      sqlString(event.id),
      sqlString(event.title),
      event.description == null ? 'NULL' : sqlString(event.description),
      sqlTimestamp(event.start),
      event.end == null ? 'NULL' : sqlTimestamp(event.end),
      sqlString(event.timezone),
      sqlString(event.category),
      event.deleted ? 'TRUE' : 'FALSE',
      sqlTimestamp(event.created_at),
      sqlTimestamp(event.updated_at),
    ];
    return `(${values.join(', ')})`;
  });
  return `INSERT INTO event_rows VALUES ${rows.join(',\n')}`;
}

export function buildInsertEventMetricsSql(events: readonly CalendarEvent[]): string | null {
  const rows: string[] = [];
  for (const event of events) {
    for (const [key, value] of Object.entries(event.metrics ?? {})) {
      if (!Number.isFinite(value)) continue;
      rows.push(`(${sqlString(event.id)}, ${sqlString(key)}, ${value})`);
    }
  }
  if (rows.length === 0) return null;
  return `INSERT INTO event_metrics VALUES ${rows.join(',\n')}`;
}

export function buildInsertEventTagsSql(events: readonly CalendarEvent[]): string | null {
  const rows: string[] = [];
  for (const event of events) {
    for (const tag of event.tags ?? []) {
      rows.push(`(${sqlString(event.id)}, ${sqlString(tag)})`);
    }
  }
  if (rows.length === 0) return null;
  return `INSERT INTO event_tags VALUES ${rows.join(',\n')}`;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function asNullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : typeof value === 'string' ? value : null;
}

function asNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'bigint') return Number(value);
  return null;
}

function asNullableNumber(value: unknown): number | null {
  return value === null || value === undefined ? null : asNumber(value);
}

function asStringArray(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  return value.filter((item): item is string => typeof item === 'string');
}

function asNumberArray(value: unknown): number[] | null {
  if (!Array.isArray(value)) return null;
  return value.flatMap((item) => {
    const parsed = asNumber(item);
    return parsed === null ? [] : [parsed];
  });
}

/** Validate a DuckDB row before parsing domain objects, so bad rows are skipped. */
export function parseEventWindowRow(row: Record<string, unknown>): EventWindowRow | null {
  const id = asString(row.id);
  const title = asString(row.title);
  const start = asString(row.start);
  const timezone = asString(row.timezone);
  const category = asString(row.category);
  const createdAt = asString(row.created_at);
  const updatedAt = asString(row.updated_at);
  if (!id || !title || !start || !timezone || !category) return null;
  if (!createdAt || !updatedAt) return null;
  return {
    id,
    title,
    description: asNullableString(row.description),
    start,
    end: asNullableString(row.end),
    timezone,
    category,
    metric_keys: asStringArray(row.metric_keys),
    metric_values: asNumberArray(row.metric_values),
    tags: asStringArray(row.tags),
    created_at: createdAt,
    updated_at: updatedAt,
    duration_minutes: asNullableNumber(row.duration_minutes),
  };
}

function metricsFromRow(row: EventWindowRow): Record<string, number> {
  const keys = row.metric_keys ?? [];
  const values = row.metric_values ?? [];
  const metrics: Record<string, number> = {};
  const count = Math.min(keys.length, values.length);
  for (let index = 0; index < count; index += 1) {
    const key = keys[index];
    const value = values[index];
    if (key && METRIC_KEY_PATTERN.test(key) && typeof value === 'number' && Number.isFinite(value)) {
      metrics[key] = value;
    }
  }
  return metrics;
}

export function rowToCalendarEvent(row: EventWindowRow): CalendarEvent {
  const metrics = metricsFromRow(row);
  const tags = TagsSchema.safeParse(row.tags ?? []);
  return CalendarEventSchema.parse({
    id: row.id,
    title: row.title,
    description: row.description ?? undefined,
    start: row.start,
    end: row.end ?? undefined,
    timezone: row.timezone,
    category: row.category,
    metrics,
    tags: tags.success ? tags.data : [],
    deleted: false,
    created_at: row.created_at,
    updated_at: row.updated_at,
  });
}

export function rowToEventSummary(row: EventWindowRow): EventSummary {
  const event = rowToCalendarEvent(row);
  return {
    id: event.id,
    title: event.title,
    start: event.start,
    end: event.end ?? null,
    timezone: event.timezone,
    category: event.category,
    metrics: event.metrics,
    tags: event.tags,
    description: event.description ?? null,
    duration_minutes: row.duration_minutes,
  };
}

/** Aggregate metric value for an event, or null when the metric is absent. */
export function metricValue(
  metrics: Readonly<Record<string, number>>,
  metric: string,
): number | null {
  const value = metrics[metric];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export interface RawMetricRollupRow {
  bucket: string;
  category: string;
  event_count: number;
  metric_sum: number;
  metric_avg: number;
}

export function parseMetricRollupRow(row: Record<string, unknown>): RawMetricRollupRow | null {
  const bucket = asString(row.bucket);
  const category = asString(row.category);
  const eventCount = asNumber(row.event_count);
  const metricSum = asNumber(row.metric_sum);
  const metricAvg = asNumber(row.metric_avg);
  if (!bucket || !category || eventCount === null || metricSum === null || metricAvg === null) {
    return null;
  }
  return {
    bucket,
    category,
    event_count: eventCount,
    metric_sum: metricSum,
    metric_avg: metricAvg,
  };
}

export function toMetricRollupRow(row: RawMetricRollupRow): MetricRollupRow {
  return {
    bucket: row.bucket,
    category: row.category,
    event_count: Math.trunc(row.event_count),
    metric_sum: Number(row.metric_sum),
    metric_avg: Number(row.metric_avg),
  };
}

export interface GapQueryRow {
  gap_start: string;
  gap_end: string;
  minutes: number;
}

export function parseGapRow(row: Record<string, unknown>): GapQueryRow | null {
  const gapStart = asString(row.gap_start);
  const gapEnd = asString(row.gap_end);
  const minutes = asNumber(row.minutes);
  if (!gapStart || !gapEnd || minutes === null) return null;
  return { gap_start: gapStart, gap_end: gapEnd, minutes: Math.trunc(minutes) };
}

export function parseCountRow(row: Record<string, unknown>): number {
  return Math.max(0, Math.trunc(asNumber(row.event_count) ?? 0));
}

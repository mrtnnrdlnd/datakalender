import { tool } from 'ai';
import type { DuckDbCatalogState } from '../core/db/duckdb.protocol';
import {
  buildEventCountQuery,
  buildEventWindowQuery,
  buildGapQuery,
  buildMetricRollupQuery,
  parseCountRow,
  parseEventWindowRow,
  parseGapRow,
  parseMetricRollupRow,
  rowToEventSummary,
  toMetricRollupRow,
} from '../core/db/queries';
import {
  planCreateEvents,
  planDeleteEvents,
  planUpdateEvents,
  type CalendarMutationPlan,
  type EventPatch,
} from '../core/storage/events.repository';
import type { NewEventInput } from '../core/schema/event.schema';
import type { GraphConfig, GraphConfigPatch } from '../core/schema/graph.schema';
import {
  AggregateMetricInputSchema,
  AggregateMetricOutputSchema,
  ConfigureGraphInputSchema,
  ConfigureGraphOutputSchema,
  CreateEventsInputSchema,
  DeleteEventsInputSchema,
  FindGapsInputSchema,
  FindGapsOutputSchema,
  FocusViewInputSchema,
  FocusViewOutputSchema,
  QueryEventsInputSchema,
  QueryEventsOutputSchema,
  StagedMutationOutputSchema,
  UpdateEventsInputSchema,
  type StagedMutationOutput,
} from '../core/schema/tools.schema';
import { formatRangeLabel, resolvedTimeZone } from '../core/time';
import { metricExpressionReferences } from '../core/metric-expression';

export interface AgentQueryEngine {
  queryRows(sql: string): Promise<Record<string, unknown>[]>;
}

export interface AgentToolDeps {
  db: AgentQueryEngine;
  getCatalog: () => DuckDbCatalogState;
  getWindow: () => { from: string; to: string };
  stageMutation: (plan: CalendarMutationPlan) => { token: string };
  focusView: (target: {
    from?: string;
    to?: string;
    category?: string;
    categories?: string[];
    metric?: string;
    zoom?: 'year' | 'quarter' | 'month' | 'week';
  }) => { ok: true; message: string } | { error: string };
  getGraphConfig: () => GraphConfig;
  configureGraph: (patch: GraphConfigPatch) => GraphConfig;
  resetGraphConfig: () => void;
  defaultTimezone?: () => string;
}

interface ResolvedRange {
  from: string;
  to: string;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function toIso(value: string): string {
  return new Date(value).toISOString();
}

function resolveRange(
  input: { from?: string; to?: string },
  fallback: { from: string; to: string },
): ResolvedRange {
  const from = input.from ? toIso(input.from) : fallback.from;
  const to = input.to ? toIso(input.to) : fallback.to;
  if (Date.parse(from) >= Date.parse(to)) {
    throw new Error('Start måste ligga före slut i tidsintervallet.');
  }
  return { from, to };
}

function rangeLabel(range: ResolvedRange): string {
  return formatRangeLabel(range.from, range.to);
}

async function runSafely<T>(fn: () => Promise<T> | T): Promise<T | { error: string }> {
  try {
    return await fn();
  } catch (error) {
    return { error: errorText(error) };
  }
}

function stagedResult(plan: CalendarMutationPlan, token: string): StagedMutationOutput {
  return StagedMutationOutputSchema.parse({
    status: 'awaiting_confirmation',
    confirmation_token: token,
    summary: plan.preview.title,
    details: plan.preview.lines,
    notes: plan.preview.notes,
    affected: plan.affectedIds.length,
    dry_run: true,
    message:
      'Ändringen är förberedd men inte verkställd. Sammanfatta för användaren att hen måste klicka på Bekräfta i chatten. Anropa inte verktyget igen med dry_run=false.',
  });
}

function buildEventDrafts(
  input: { events: Array<{ title: string; start: string; end?: string; timezone?: string; category?: string; description?: string; metrics?: Record<string, number>; tags?: string[] }> },
  timezone: string,
): NewEventInput[] {
  return input.events.map((event) => ({
    title: event.title,
    start: toIso(event.start),
    end: event.end ? toIso(event.end) : undefined,
    timezone: event.timezone ?? timezone,
    category: event.category,
    description: event.description,
    metrics: event.metrics,
    tags: event.tags,
  }));
}

function buildPatches(
  input: {
    updates: Array<{
      id: string;
      title?: string;
      start?: string;
      end?: string;
      timezone?: string;
      category?: string;
      description?: string;
      metrics?: Record<string, number>;
      tags?: string[];
    }>;
  },
): EventPatch[] {
  return input.updates.map((update) => {
    const patch: EventPatch = { id: update.id };
    if (update.title !== undefined) patch.title = update.title;
    if (update.start !== undefined) patch.start = toIso(update.start);
    if (update.end !== undefined) patch.end = toIso(update.end);
    if (update.timezone !== undefined) patch.timezone = update.timezone;
    if (update.category !== undefined) patch.category = update.category;
    if (update.description !== undefined) patch.description = update.description;
    if (update.metrics !== undefined) patch.metrics = update.metrics;
    if (update.tags !== undefined) patch.tags = update.tags;
    return patch;
  });
}

export function createAgentTools(deps: AgentToolDeps) {
  const fallbackTimezone = (): string => deps.defaultTimezone?.() ?? resolvedTimeZone();

  const queryEvents = tool({
    description:
      'Läs kalenderhändelser i ett tidsintervall. Använd för att svara på frågor, hitta id:n eller granska detaljer. Ändrar inget.',
    parameters: QueryEventsInputSchema,
    execute: async (input) =>
      runSafely(async () => {
        const range = resolveRange(input, deps.getWindow());
        const rows = await deps.db.queryRows(
          buildEventWindowQuery({
            ...range,
            category: input.category,
            tags: input.tags,
            limit: input.limit,
          }),
        );
        const events = rows
          .map(parseEventWindowRow)
          .filter((row): row is NonNullable<typeof row> => row !== null)
          .flatMap((row) => {
            try {
              return [rowToEventSummary(row)];
            } catch {
              return [];
            }
          });
        const countRows = await deps.db.queryRows(
          buildEventCountQuery({
            ...range,
            category: input.category,
            tags: input.tags,
          }),
        );
        const total = countRows[0] ? parseCountRow(countRows[0]) : events.length;
        return QueryEventsOutputSchema.parse({
          count: events.length,
          total_in_range: total,
          truncated: events.length < total,
          events,
        });
      }),
  });

  const aggregateMetric = tool({
    description:
      'Aggregera ett numeriskt mätvärde per dag, vecka eller månad och kategori. Använd till trender och summeringar. Ändrar inget.',
    parameters: AggregateMetricInputSchema,
    execute: async (input) =>
      runSafely(async () => {
        const catalog = deps.getCatalog();
        if (!catalog.metricKeys.includes(input.metric)) {
          throw new Error(
            `Mätvärdet "${input.metric}" finns inte. Tillgängliga: ${
              catalog.metricKeys.length > 0 ? catalog.metricKeys.join(', ') : '(inga)'
            }.`,
          );
        }
        const range = resolveRange(input, deps.getWindow());
        const rows = await deps.db.queryRows(
          buildMetricRollupQuery({
            ...range,
            metric: input.metric,
            bucket: input.bucket,
            category: input.category,
          }),
        );
        const parsed = rows
          .map(parseMetricRollupRow)
          .filter((row): row is NonNullable<typeof row> => row !== null)
          .map(toMetricRollupRow);
        const total = parsed.reduce((sum, row) => sum + row.metric_sum, 0);
        return AggregateMetricOutputSchema.parse({
          metric: input.metric,
          bucket: input.bucket,
          rows: parsed,
          total_sum: total,
          ...(parsed.length === 0
            ? { note: `Inga händelser med mätvärdet ${input.metric} i ${rangeLabel(range)}.` }
            : {}),
        });
      }),
  });

  const findGaps = tool({
    description:
      'Hitta de största luckorna mellan händelser i ett tidsintervall, t.ex. för att föreslå fokuspass eller vila. Ändrar inget.',
    parameters: FindGapsInputSchema,
    execute: async (input) =>
      runSafely(async () => {
        const range = resolveRange(input, deps.getWindow());
        const rows = await deps.db.queryRows(
          buildGapQuery({
            ...range,
            minDurationMinutes: input.min_duration_minutes,
            category: input.category,
          }),
        );
        const gaps = rows
          .map(parseGapRow)
          .filter((row): row is NonNullable<typeof row> => row !== null)
          .map((row) => ({
            gap_start: row.gap_start,
            gap_end: row.gap_end,
            minutes: row.minutes,
          }));
        return FindGapsOutputSchema.parse({
          gaps,
          ...(gaps.length === 0
            ? { note: `Inga luckor på minst ${input.min_duration_minutes} minuter i ${rangeLabel(range)}.` }
            : {}),
        });
      }),
  });

  const createEvents = tool({
    description:
      'Förbered nya kalenderhändelser. Verkställs först när användaren klickar Bekräfta i chatten. dry_run måste vara true; anropa aldrig med false.',
    parameters: CreateEventsInputSchema,
    execute: async (input) =>
      runSafely(async () => {
        if (!input.dry_run) {
          throw new Error(
            'Direktverkställning är blockerad. Anropa igen med dry_run: true så att användaren kan bekräfta i panelen.',
          );
        }
        const plan = planCreateEvents(buildEventDrafts(input, fallbackTimezone()));
        const { token } = deps.stageMutation(plan);
        return stagedResult(plan, token);
      }),
  });

  const updateEvents = tool({
    description:
      'Förbered ändringar av befintliga händelser (hämta id:n med query_events först). Verkställs först efter Bekräfta i chatten. dry_run måste vara true.',
    parameters: UpdateEventsInputSchema,
    execute: async (input) =>
      runSafely(async () => {
        if (!input.dry_run) {
          throw new Error(
            'Direktverkställning är blockerad. Anropa igen med dry_run: true så att användaren kan bekräfta i panelen.',
          );
        }
        const plan = await planUpdateEvents(buildPatches(input));
        const { token } = deps.stageMutation(plan);
        return stagedResult(plan, token);
      }),
  });

  const deleteEvents = tool({
    description:
      'Förbered borttagning av händelser via id (hämta id:n med query_events först). Verkställs först efter Bekräfta i chatten. dry_run måste vara true.',
    parameters: DeleteEventsInputSchema,
    execute: async (input) =>
      runSafely(async () => {
        if (!input.dry_run) {
          throw new Error(
            'Direktverkställning är blockerad. Anropa igen med dry_run: true så att användaren kan bekräfta i panelen.',
          );
        }
        const plan = await planDeleteEvents(input.ids);
        const { token } = deps.stageMutation(plan);
        return stagedResult(plan, token);
      }),
  });

  const focusViewTool = tool({
    description:
      'Flytta tidsfönstret och zooma tidslinjen eller det böjda årshjulet, samt byt kategori(er) eller mätvärde. Använd categories för flerval; en tom lista visar alla kategorier. Ändrar ingen data.',
    parameters: FocusViewInputSchema,
    execute: async (input) =>
      runSafely(async () => {
        const result = deps.focusView({
          from: input.from ? toIso(input.from) : undefined,
          to: input.to ? toIso(input.to) : undefined,
          category: input.category,
          categories: input.categories,
          metric: input.metric,
          zoom: input.zoom,
        });
        if ('error' in result) throw new Error(result.error);
        return FocusViewOutputSchema.parse(result);
      }),
  });

  const configureGraph = tool({
    description:
      'Konfigurera grafen utan att ändra data. Klassiska fält: aggregering per period (sum/mean/min/max/count), serieordning, dolda kategorier, linje/fyllning, brytning, punkter, händelsestaplar, Y-domän (auto/manual), ticks, nollinje, rutnät, värdeetiketter, dag-/vecko-/månadsregler, nu-linje och palett. Flera mätvärden samtidigt: sätt series (max 24), där varje serie har id, antingen metric eller expression, category (null = alla), aggregate, mark (line/area/points/box), color, curve, lineWidth, fillOpacity och pointRadius. bands fyller mellan två serier (lowerSeriesId/upperSeriesId). Exempel: series=[{id:"min",metric:"weather_temp_min",category:"Väder",aggregate:"mean",mark:"line"},{id:"max",metric:"weather_temp_max",category:"Väder",aggregate:"mean",mark:"line"}], bands=[{id:"spann",lowerSeriesId:"min",upperSeriesId:"max",opacity:0.18}]. series=[] återgår till en serie per kategori. Skicka bara ändrade fält; reset=true återställer först till standard.',
    parameters: ConfigureGraphInputSchema,
    execute: async (input) =>
      runSafely(async () => {
        const { reset, ...patch } = input;
        if (patch.series !== undefined) {
          const catalog = deps.getCatalog();
          const available = new Set(catalog.metricKeys);
          const availableLabel =
            catalog.metricKeys.length > 0 ? catalog.metricKeys.join(', ') : '(inga)';
          for (const series of patch.series) {
            if (
              series.metric !== undefined &&
              series.metric !== 'count' &&
              !available.has(series.metric)
            ) {
              throw new Error(
                `Mätvärdet "${series.metric}" i serien "${series.id}" finns inte. Tillgängliga: ${availableLabel}.`,
              );
            }
            if (series.expression !== undefined) {
              const missing = metricExpressionReferences(series.expression).filter(
                (name) => name !== 'count' && !available.has(name),
              );
              if (missing.length > 0) {
                throw new Error(
                  `Uttrycket i serien "${series.id}" använder okända mätvärden: ${missing.join(', ')}. Tillgängliga: ${availableLabel}.`,
                );
              }
            }
          }
        }
        if (reset) deps.resetGraphConfig();
        const before = deps.getGraphConfig();
        const config = deps.configureGraph(patch);
        const changed = Object.keys(patch).filter((key) => {
          const field = key as keyof GraphConfig;
          return JSON.stringify(before[field]) !== JSON.stringify(config[field]);
        });
        return ConfigureGraphOutputSchema.parse({
          ok: true,
          message:
            changed.length > 0
              ? `Grafen uppdaterades: ${changed.join(', ')}.`
              : reset
                ? 'Grafinställningarna återställdes.'
                : 'Grafen är oförändrad.',
          changed,
          config,
        });
      }),
  });

  return {
    query_events: queryEvents,
    aggregate_metric: aggregateMetric,
    find_gaps: findGaps,
    create_events: createEvents,
    update_events: updateEvents,
    delete_events: deleteEvents,
    focus_view: focusViewTool,
    configure_graph: configureGraph,
  };
}

export type AgentTools = ReturnType<typeof createAgentTools>;

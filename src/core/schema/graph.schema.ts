import { z } from 'zod';
import { PALETTE_IDS } from '../palette';

/**
 * User-facing configuration for the Grammar-of-Graphics view. Every option is
 * consumed by the pure scene builder, the canvas guide layer or the category
 * color scale, so the agent and the UI configure exactly the same parameters.
 */

export const PeriodAggregateSchema = z.enum(['sum', 'mean', 'min', 'max', 'count']);
export type PeriodAggregate = z.infer<typeof PeriodAggregateSchema>;

export const SeriesOrderSchema = z.enum(['total', 'name']);
export const CurveSchema = z.enum(['linear', 'monotone']);
export const FillModeSchema = z.enum(['top', 'all', 'none']);
export const PointModeSchema = z.enum(['selected', 'all', 'none']);
export const YDomainModeSchema = z.enum(['auto', 'manual']);
export const GraphCategorySchema = z.string().trim().min(1).max(60);

export const GraphConfigSchema = z.object({
  /** How event values are reduced into one value per category and period. */
  aggregate: PeriodAggregateSchema.default('sum').describe(
    'Aggregering per period: sum, mean, min, max eller count.',
  ),
  /** Draw order for the category series. */
  seriesOrder: SeriesOrderSchema.default('total').describe(
    'Ritordning: total (största serien först) eller name (alfabetiskt).',
  ),
  /** Categories hidden from the graph series, bars and points. The calendar keeps them. */
  hiddenCategories: z
    .array(GraphCategorySchema)
    .max(200)
    .default([])
    .describe('Kategorier som döljs i grafen men finns kvar i kalendern.'),

  /** Line interpolation in the flat timeline (the bent wheel always uses straight segments). */
  curve: CurveSchema.default('monotone').describe(
    'Linjebrytning i platt läge: monotone (mjuk) eller linear (rak).',
  ),
  showSeriesLine: z.boolean().default(true).describe('Rita kategoriernas linjer.'),
  fillMode: FillModeSchema.default('top').describe(
    'Fyllning under serierna: top (största), all (alla) eller none.',
  ),
  fillOpacity: z
    .number()
    .min(0)
    .max(1)
    .default(0.22)
    .describe('Fyllningens opacitet 0–1.'),
  lineWidth: z.number().min(1).max(6).default(2.5).describe('Linjebredd i px (1–6).'),

  /** Small dots at every category/period series point. */
  showPeriodPoints: z
    .boolean()
    .default(false)
    .describe('Visa en punkt för varje kategori och period.'),
  pointRadius: z.number().min(1).max(7).default(2.6).describe('Punktradie i px (1–7).'),

  /** Event-scale marks. */
  showEventBars: z
    .boolean()
    .default(true)
    .describe('Visa händelsestaplar från nolllinjen till periodens värde.'),
  pointMode: PointModeSchema.default('selected').describe(
    'Händelsepunkter: selected (endast vald), all (alla) eller none.',
  ),

  /** Guide lines in the shared plot area. */
  showDayRules: z.boolean().default(true).describe('Visa dagens rutnätslinjer.'),
  showWeekRules: z.boolean().default(true).describe('Visa period-/veckolinjer.'),
  showMonthRules: z.boolean().default(true).describe('Visa månads- och årslinjer.'),
  showNowLine: z.boolean().default(true).describe('Visa linjen för nuvarande tidpunkt.'),

  /** Shared y scale. Manual bounds are expanded to include zero. */
  yDomainMode: YDomainModeSchema.default('auto').describe(
    'Y-domän: auto (från data) eller manual (använd yMin/yMax).',
  ),
  yMin: z
    .number()
    .finite()
    .nullable()
    .default(null)
    .describe('Manuell undre gräns; utökas alltid till att omfatta 0.'),
  yMax: z
    .number()
    .finite()
    .nullable()
    .default(null)
    .describe('Manuell övre gräns; utökas alltid till att omfatta 0.'),
  yTicks: z.number().int().min(2).max(10).default(5).describe('Antal Y-ticks (2–10).'),
  showZeroLine: z.boolean().default(true).describe('Visa nolllinjen/noll-ringen.'),
  showGrid: z.boolean().default(true).describe('Visa horisontella Y-rutnätslinjer.'),
  showValueLabels: z.boolean().default(true).describe('Visa Y-axelns värdeetiketter.'),

  /** Category color preset. */
  palette: z
    .enum(PALETTE_IDS)
    .default('default')
    .describe('Färgpalett: default, cool, warm eller mono.'),
});

export type GraphConfig = z.infer<typeof GraphConfigSchema>;

/** A partial update, as used by the UI and the agent tool. */
export const GraphConfigPatchSchema = GraphConfigSchema.partial();
export type GraphConfigPatch = z.infer<typeof GraphConfigPatchSchema>;

export const DEFAULT_GRAPH_CONFIG: GraphConfig = GraphConfigSchema.parse({});

export function graphConfigWithPatch(
  current: GraphConfig,
  patch: GraphConfigPatch,
): GraphConfig {
  const next = GraphConfigSchema.parse({ ...current, ...patch });
  if (
    next.yDomainMode === 'manual' &&
    next.yMin !== null &&
    next.yMax !== null &&
    next.yMin >= next.yMax
  ) {
    throw new Error('Manuell Y-domän kräver att minsta värdet är mindre än största värdet.');
  }
  return next;
}

/** Human-readable Swedish labels shared by the UI and tool messages. */
export const AGGREGATE_LABELS: Record<PeriodAggregate, string> = {
  sum: 'Summa',
  mean: 'Medel',
  min: 'Min',
  max: 'Max',
  count: 'Antal',
};

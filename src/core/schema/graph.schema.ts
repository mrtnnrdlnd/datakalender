import { z } from 'zod';
import { PALETTE_IDS } from '../palette';
import { isValidMetricExpression } from '../metric-expression';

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
export const GraphColorSchema = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Färgen måste vara #rrggbb');
export const GraphMetricSchema = z.string().trim().min(1).max(40);

/** How one configured data series is drawn. */
export const GraphSeriesMarkSchema = z.enum(['line', 'area', 'points', 'box']);
export type GraphSeriesMark = z.infer<typeof GraphSeriesMarkSchema>;

/**
 * A single, independent dataset in the shared plot. It can read one metric or
 * a safe arithmetic expression over the event's metrics, optionally limited to
 * one category, and is reduced per period with its own aggregation.
 */
export const GraphSeriesSchema = z
  .object({
    id: z.string().trim().min(1).max(40),
    label: z.string().trim().min(1).max(60).optional(),
    metric: GraphMetricSchema.optional().describe(
      "Mätvärdesnyckel eller 'count'. Utelämna om expression används.",
    ),
    expression: z
      .string()
      .trim()
      .min(1)
      .max(160)
      .optional()
      .describe(
        'Beräknat värde per händelse, t.ex. "weather_temp_max - weather_temp_min".',
      ),
    category: GraphCategorySchema.nullable().default(null).describe(
      'Begränsa serien till en kategori. null = alla kategorier.',
    ),
    aggregate: PeriodAggregateSchema.default('sum').describe(
      'Aggregering per period för den här serien.',
    ),
    mark: GraphSeriesMarkSchema.default('line').describe(
      'Marktyp: line, area, points (endast periodpunkter) eller box (boxplot).',
    ),
    color: GraphColorSchema.optional().describe('Egen färg som #rrggbb.'),
    curve: CurveSchema.optional().describe('Egen linjebrytning; annars global.'),
    lineWidth: z.number().min(1).max(6).optional().describe('Egen linjebredd i px.'),
    fillOpacity: z.number().min(0).max(1).optional().describe('Egen fyllnadsopacitet.'),
    pointRadius: z.number().min(1).max(7).optional().describe('Egen punktradie i px.'),
  })
  .superRefine((series, context) => {
    const hasMetric = series.metric !== undefined;
    const hasExpression = series.expression !== undefined;
    if (hasMetric === hasExpression) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'En serie måste ha antingen metric eller expression (inte båda).',
        path: ['metric'],
      });
    }
    if (hasExpression && !isValidMetricExpression(series.expression ?? '')) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Ogiltigt uttryck. Använd tal, mätvärdesnycklar, + - * / och parenteser.',
        path: ['expression'],
      });
    }
  });
export type GraphSeries = z.infer<typeof GraphSeriesSchema>;

/** A filled band between two configured series, e.g. min and max temperature. */
export const GraphBandSchema = z.object({
  id: z.string().trim().min(1).max(40),
  label: z.string().trim().min(1).max(60).optional(),
  lowerSeriesId: z.string().trim().min(1).max(40),
  upperSeriesId: z.string().trim().min(1).max(40),
  color: GraphColorSchema.optional(),
  opacity: z.number().min(0).max(1).default(0.18),
});
export type GraphBand = z.infer<typeof GraphBandSchema>;

const GraphConfigObjectSchema = z.object({
  /**
   * Configured data series. Empty keeps the classic mode: one series per
   * category for the active metric, reduced with `aggregate`.
   */
  series: z
    .array(GraphSeriesSchema)
    .max(24)
    .default([])
    .describe(
      'Egna dataserier. Tom lista = en serie per kategori för aktivt mätvärde.',
    ),
  bands: z
    .array(GraphBandSchema)
    .max(16)
    .default([])
    .describe('Fyllda band mellan två serier, t.ex. min–max.'),
  boxWidth: z
    .number()
    .min(0.2)
    .max(0.95)
    .default(0.62)
    .describe('Boxplotens bredd som andel av perioden (0,2–0,95).'),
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

/**
 * The whole graph configuration. Validation is deliberately strict: duplicate
 * series ids and bands pointing at missing series would otherwise fail silently
 * in the scene builder.
 */
export const GraphConfigSchema = GraphConfigObjectSchema.superRefine((config, context) => {
  const seriesIds = new Set<string>();
  config.series.forEach((series, index) => {
    if (seriesIds.has(series.id)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Serie-id:t "${series.id}" används mer än en gång.`,
        path: ['series', index, 'id'],
      });
    }
    seriesIds.add(series.id);
  });
  const bandIds = new Set<string>();
  config.bands.forEach((band, index) => {
    if (bandIds.has(band.id)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Band-id:t "${band.id}" används mer än en gång.`,
        path: ['bands', index, 'id'],
      });
    }
    bandIds.add(band.id);
    if (band.lowerSeriesId === band.upperSeriesId) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Ett band måste spänna mellan två olika serier.',
        path: ['bands', index, 'upperSeriesId'],
      });
    }
    if (!seriesIds.has(band.lowerSeriesId)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Bandet pekar på en okänd serie: ${band.lowerSeriesId}.`,
        path: ['bands', index, 'lowerSeriesId'],
      });
    }
    if (!seriesIds.has(band.upperSeriesId)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Bandet pekar på en okänd serie: ${band.upperSeriesId}.`,
        path: ['bands', index, 'upperSeriesId'],
      });
    }
  });
});

export type GraphConfig = z.infer<typeof GraphConfigSchema>;

/** A partial update, as used by the UI and the agent tool. */
export const GraphConfigPatchSchema = GraphConfigObjectSchema.partial();
export type GraphConfigPatch = z.infer<typeof GraphConfigPatchSchema>;

export const DEFAULT_GRAPH_CONFIG: GraphConfig = GraphConfigSchema.parse({});

export function graphConfigWithPatch(
  current: GraphConfig,
  patch: GraphConfigPatch,
): GraphConfig {
  const merged = {
    ...current,
    ...patch,
    // Replacing the series list without naming bands must not fail on bands
    // that pointed at removed series; prune those instead of throwing.
    bands:
      patch.series !== undefined && patch.bands === undefined
        ? current.bands.filter((band) => {
            const ids = new Set(patch.series?.map((series) => series.id) ?? []);
            return ids.has(band.lowerSeriesId) && ids.has(band.upperSeriesId);
          })
        : (patch.bands ?? current.bands),
  };
  const next = GraphConfigSchema.parse(merged);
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

export const SERIES_MARK_LABELS: Record<GraphSeriesMark, string> = {
  line: 'Linje',
  area: 'Yta',
  points: 'Punkter',
  box: 'Boxplot',
};

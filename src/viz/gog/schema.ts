import { z } from 'zod';

/**
 * Zod is the single source of truth for the Grammar-of-Graphics scenes and for
 * the declarative Observable Plot specifications. The canvas validates every
 * scene before drawing; PlotChart validates its props before handing them to
 * @observablehq/plot.
 */

export const GogMarkKindSchema = z.enum(['interval', 'area', 'point', 'rule']);
export type GogMarkKind = z.infer<typeof GogMarkKindSchema>;

const GeometrySchema = z.object({
  x0: z.number(),
  x1: z.number(),
  y0: z.number(),
  y1: z.number(),
});

export const IntervalMarkSchema = GeometrySchema.extend({
  kind: z.literal('interval'),
  fill: z.string().min(1),
  opacity: z.number().min(0).max(1).default(1),
  id: z.string().min(1).optional(),
  title: z.string().optional(),
  selected: z.boolean().default(false),
});
export type IntervalMark = z.infer<typeof IntervalMarkSchema>;

export const AreaMarkSchema = GeometrySchema.extend({
  kind: z.literal('area'),
  fill: z.string().min(1),
  opacity: z.number().min(0).max(1).default(0.08),
});
export type AreaMark = z.infer<typeof AreaMarkSchema>;

export const RuleMarkSchema = z.object({
  kind: z.literal('rule'),
  x: z.number(),
  y0: z.number(),
  y1: z.number(),
  stroke: z.string().min(1),
  width: z.number().min(0.25).default(1),
  dash: z.array(z.number().min(0)).default([]),
  opacity: z.number().min(0).max(1).default(1),
});
export type RuleMark = z.infer<typeof RuleMarkSchema>;

export const PointMarkSchema = z.object({
  kind: z.literal('point'),
  x: z.number(),
  y: z.number(),
  r: z.number().min(0.5).default(2.4),
  fill: z.string().min(1),
  stroke: z.string().optional(),
  id: z.string().min(1).optional(),
  selected: z.boolean().default(false),
});
export type PointMark = z.infer<typeof PointMarkSchema>;

export const LineMarkSchema = z.object({
  kind: z.literal('line'),
  points: z.array(z.object({ x: z.number(), y: z.number() })).min(2),
  stroke: z.string().min(1),
  width: z.number().min(0.5).default(2),
  opacity: z.number().min(0).max(1).default(1),
  strokeOpacity: z.number().min(0).max(1).default(1),
  dash: z.array(z.number().min(0)).default([]),
  fill: z.string().min(1).optional(),
  fillOpacity: z.number().min(0).max(1).default(0.16),
  /** Data-space y the filled area closes against (the metric zero line). */
  base: z.number().default(0),
  curve: z.enum(['linear', 'monotone']).default('monotone'),
  selected: z.boolean().default(false),
});
export type LineMark = z.infer<typeof LineMarkSchema>;

/** A filled band between two data series, e.g. min and max temperature. */
export const BandMarkSchema = z.object({
  kind: z.literal('band'),
  upper: z.array(z.object({ x: z.number(), y: z.number() })).min(2),
  lower: z.array(z.object({ x: z.number(), y: z.number() })).min(2),
  fill: z.string().min(1),
  opacity: z.number().min(0).max(1).default(0.18),
  stroke: z.string().min(1).optional(),
  strokeOpacity: z.number().min(0).max(1).default(0),
});
export type BandMark = z.infer<typeof BandMarkSchema>;

/** A boxplot for one series and period, in data coordinates. */
export const BoxMarkSchema = z.object({
  kind: z.literal('box'),
  x0: z.number(),
  x1: z.number(),
  min: z.number(),
  q1: z.number(),
  median: z.number(),
  q3: z.number(),
  max: z.number(),
  count: z.number().int().min(1).default(1),
  stroke: z.string().min(1),
  fill: z.string().min(1),
  opacity: z.number().min(0).max(1).default(0.22),
  width: z.number().min(0.5).default(1),
});
export type BoxMark = z.infer<typeof BoxMarkSchema>;

export const GogMarkSchema = z.discriminatedUnion('kind', [
  IntervalMarkSchema,
  AreaMarkSchema,
  RuleMarkSchema,
  PointMarkSchema,
  LineMarkSchema,
  BandMarkSchema,
  BoxMarkSchema,
]);
export type GogMark = z.infer<typeof GogMarkSchema>;

/** One square week-calendar cell below the shared time axis. */
export const CalendarDayMarkSchema = z.object({
  dayKey: z.string().min(1),
  x0: z.number(),
  x1: z.number(),
  y0: z.number(),
  y1: z.number(),
  color: z.string().min(1),
  count: z.number().int().min(0),
  isToday: z.boolean().default(false),
  selected: z.boolean().default(false),
  isSunday: z.boolean().default(false),
  firstEventId: z.string().min(1).optional(),
  /** Every event on the day, in start order, used by additive day selection. */
  eventIds: z.array(z.string().min(1)).default([]),
});
export type CalendarDayMark = z.infer<typeof CalendarDayMarkSchema>;

export const GogSceneSchema = z.object({
  marks: z.array(GogMarkSchema),
  intervals: z.array(IntervalMarkSchema),
  days: z.array(CalendarDayMarkSchema).default([]),
  /** Lowest plotted value; negative when the metric has negative values. */
  valueMin: z.number().default(0),
  /** Highest plotted weekly value used by the shared y scale. */
  valueMax: z.number().min(0).default(1),
  labels: z.array(
    z.object({
      kind: z.enum(['month', 'week', 'day', 'year']),
      text: z.string().min(1),
      x: z.number(),
    }),
  ),
});
export type GogScene = z.infer<typeof GogSceneSchema>;

export const PlotChartKindSchema = z.enum(['bar', 'line', 'area', 'dot']);
export type PlotChartKind = z.infer<typeof PlotChartKindSchema>;

export const PlotChartSpecSchema = z.object({
  kind: PlotChartKindSchema,
  x: z.string().min(1),
  y: z.string().min(1),
  color: z.string().min(1).optional(),
  title: z.string().optional(),
  xLabel: z.string().optional(),
  yLabel: z.string().optional(),
  height: z.number().int().min(80).max(260).default(140),
});
export type PlotChartSpec = z.infer<typeof PlotChartSpecSchema>;

const PlotValueSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.date(),
  z.null(),
]);

export const PlotRowSchema = z.record(PlotValueSchema);
export type PlotRow = z.infer<typeof PlotRowSchema>;
export const PlotRowsSchema = z.array(PlotRowSchema);

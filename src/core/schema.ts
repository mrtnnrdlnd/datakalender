import { z } from 'zod';

export const AtomSchema = z.object({
  id: z.string().min(1),
  stream: z.string().min(1),
  start: z.string().datetime({ offset: true }),
  end: z.string().datetime({ offset: true }).nullable().default(null),
  tz: z.string().default('Europe/Stockholm'),
  values: z.record(z.string(), z.number()).default({}),
  tags: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
  note: z.string().optional(),
  updated_at: z.string().datetime({ offset: true }),
  deleted_at: z.string().datetime({ offset: true }).nullable().default(null),
});

export type Atom = z.infer<typeof AtomSchema>;

export const AtomMutationSchema = AtomSchema.partial({
  id: true,
  updated_at: true,
});

export const GogLayerSchema = z.object({
  id: z.string(),
  mark: z.enum(['interval', 'point', 'area', 'rule', 'line']),
  stream: z.string().optional(),
  metric: z.string().optional(),
  color: z.string().optional(),
  yTrack: z.number().default(0),
});

export type GogLayer = z.infer<typeof GogLayerSchema>;

/**
 * Serialiserbar Plot-mark som mappar nästan 1:1 mot @observablehq/plot.
 * `type` är namnet på mark-konstruktorn (t.ex. barY, lineY, dot, rectY, areaY, ruleY, text)
 * och `options` skickas direkt till Plot utan egen tolkning.
 */
export const PlotMarkSpecSchema = z.object({
  type: z.string().min(1).describe('Plot-markkonstruktor, t.ex. barY, lineY, dot, rectY, areaY, ruleY, text.'),
  data: z.array(z.unknown()).optional(),
  options: z.record(z.string(), z.unknown()).default({}).describe('Mark-options som skickas direkt till Plot, t.ex. x, y, fill, facet, bin, tip.'),
});

export type PlotMarkSpec = z.infer<typeof PlotMarkSpecSchema>;

/** Plot.plot-options (scales, axes, legend, color, facet, margin …) plus marks, nästan 1:1. */
export const PlotSpecSchema = z.object({
  data: z.array(z.unknown()).optional(),
  options: z.record(z.string(), z.unknown()).default({}).describe('Plot.plot-options som skickas direkt till Plot, t.ex. scales, axes, legend, color, facet, margin.'),
  marks: z.array(PlotMarkSpecSchema).min(1),
});

export type PlotSpec = z.infer<typeof PlotSpecSchema>;

/** App-specifika vyval för årshjulet, åtskilda från Plot-specen. */
export const CalendarColumnUnitSchema = z.enum(['week', 'day', 'hour']);
export type CalendarColumnUnit = z.infer<typeof CalendarColumnUnitSchema>;

export const CalendarSpecSchema = z.object({
  columnUnit: CalendarColumnUnitSchema.default('week').describe(
    'Kolumnens tidsenhet: week = 7 dagar med 7 dygnsringar, day = 1 dag med 1 ring, hour = 1 timme med 1 ring.'
  ),
});

export type CalendarSpec = z.infer<typeof CalendarSpecSchema>;

export const WheelViewSchema = z.object({
  tracks: z.array(GogLayerSchema).optional().describe('Spår i årshjulets yttre GoG-band.'),
  calendar: CalendarSpecSchema.optional(),
  zoom: z.number().min(1.0).max(6.0).optional(),
  focusStart: z.string().datetime({ offset: true }).optional(),
  focusEnd: z.string().datetime({ offset: true }).optional(),
});

export type WheelView = z.infer<typeof WheelViewSchema>;

export const ViewSpecSchema = z.object({
  plot: PlotSpecSchema.optional().describe('Analysgraf i chatten, som en serialiserbar Plot-spec.'),
  wheel: WheelViewSchema.optional().describe('Årshjulets spår, zoom och fokus.'),
});

export type ViewSpec = z.infer<typeof ViewSpecSchema>;

export interface AppConfig {
  provider: 'openai' | 'anthropic' | 'google';
  apiKey: string;
  model: string;
  githubToken?: string;
  githubOwner?: string;
  githubRepo?: string;
  githubBranch?: string;
}

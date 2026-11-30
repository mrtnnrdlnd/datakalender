import { z } from 'zod';
import { MetricsSchema, TagSchema } from './event.schema';
import { GraphConfigPatchSchema, GraphConfigSchema } from './graph.schema';

/**
 * Zod contracts for every LLM tool. Inputs are also used by the AI SDK for
 * function calling; outputs are validated before they are returned to the model.
 */

const InstantSchema = z
  .string()
  .trim()
  .min(4)
  .refine((value) => !Number.isNaN(Date.parse(value)), 'Ogiltigt datum')
  .describe('ISO 8601-tid, helst UTC med Z, t.ex. 2026-01-31T09:00:00Z');

const OptionalInstantSchema = InstantSchema.optional();

export const TimeWindowInputSchema = z.object({
  from: OptionalInstantSchema.describe(
    'Start för intervallet (ISO 8601). Utelämna för att använda det aktiva fönstret.',
  ),
  to: OptionalInstantSchema.describe(
    'Slut (exklusivt) för intervallet (ISO 8601). Utelämna för att använda det aktiva fönstret.',
  ),
});

export const QueryEventsInputSchema = TimeWindowInputSchema.extend({
  category: z.string().min(1).max(60).optional().describe('Filtrera på exakt kategori.'),
  tags: z.array(TagSchema).max(10).optional().describe('Alla angivna taggar måste finnas.'),
  limit: z.number().int().min(1).max(500).default(100).describe('Max antal händelser (1–500).'),
});

export const EventSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  start: z.string(),
  end: z.string().nullable(),
  timezone: z.string(),
  category: z.string(),
  metrics: z.record(z.number()),
  tags: z.array(z.string()),
  description: z.string().nullable(),
  duration_minutes: z.number().nullable(),
});

export const QueryEventsOutputSchema = z.object({
  count: z.number().int(),
  total_in_range: z.number().int(),
  truncated: z.boolean(),
  events: z.array(EventSummarySchema),
});

export const AggregateMetricInputSchema = TimeWindowInputSchema.extend({
  metric: z
    .string()
    .min(1)
    .max(40)
    .describe('Mätvärdesnyckel, t.ex. focus eller duration. Använd listade nycklar.'),
  bucket: z.enum(['day', 'week', 'month']).default('day').describe('Tidsbucket för aggregeringen.'),
  category: z.string().min(1).max(60).optional().describe('Filtrera på exakt kategori.'),
});

export const MetricRollupRowSchema = z.object({
  bucket: z.string(),
  category: z.string(),
  event_count: z.number().int(),
  metric_sum: z.number(),
  metric_avg: z.number(),
});

export const AggregateMetricOutputSchema = z.object({
  metric: z.string(),
  bucket: z.enum(['day', 'week', 'month']),
  rows: z.array(MetricRollupRowSchema),
  total_sum: z.number(),
  note: z.string().optional(),
});

export const FindGapsInputSchema = TimeWindowInputSchema.extend({
  min_duration_minutes: z
    .number()
    .int()
    .min(5)
    .max(24 * 60)
    .default(30)
    .describe('Minsta lucka i minuter som ska rapporteras.'),
  category: z.string().min(1).max(60).optional().describe('Filtrera på exakt kategori.'),
});

export const GapRowSchema = z.object({
  gap_start: z.string(),
  gap_end: z.string(),
  minutes: z.number().int(),
});

export const FindGapsOutputSchema = z.object({
  gaps: z.array(GapRowSchema),
  note: z.string().optional(),
});

export const EventDraftSchema = z.object({
  title: z.string().trim().min(1).max(200).describe('Kort rubrik.'),
  start: InstantSchema.describe('Starttid, ISO 8601 i UTC.'),
  end: OptionalInstantSchema.describe('Sluttid, ISO 8601 i UTC. Får inte vara före start.'),
  timezone: z
    .string()
    .min(1)
    .max(64)
    .optional()
    .describe('IANA-tidszon, t.ex. Europe/Stockholm. Standard: användarens tidszon.'),
  category: z.string().min(1).max(60).optional().describe('Kategori, t.ex. Fokus eller Möte.'),
  description: z.string().max(4000).optional(),
  metrics: MetricsSchema.optional().describe(
    'Platta numeriska mätvärden. Nycklar: A-Z, a-z, 0-9, _.',
  ),
  tags: z.array(TagSchema).max(20).optional(),
});

const MutationBase = {
  dry_run: z
    .boolean()
    .default(true)
    .describe(
      'Måste vara true. Verktyget förbereder ändringen och den verkställs först när användaren klickar Bekräfta i chatten.',
    ),
};

export const CreateEventsInputSchema = z.object({
  ...MutationBase,
  events: z.array(EventDraftSchema).min(1).max(50).describe('Händelserna som ska skapas.'),
});

export const UpdatePatchSchema = z.object({
  id: z.string().min(1).describe('Exakt id för händelsen som ska ändras.'),
  title: z.string().trim().min(1).max(200).optional(),
  start: OptionalInstantSchema,
  end: OptionalInstantSchema,
  timezone: z.string().min(1).max(64).optional(),
  category: z.string().min(1).max(60).optional(),
  description: z.string().max(4000).optional(),
  metrics: MetricsSchema.optional().describe('Ersätter hela metrics-objektet.'),
  tags: z.array(TagSchema).max(20).optional().describe('Ersätter hela tagglistan.'),
});

export const UpdateEventsInputSchema = z.object({
  ...MutationBase,
  updates: z.array(UpdatePatchSchema).min(1).max(50),
});

export const DeleteEventsInputSchema = z.object({
  ...MutationBase,
  ids: z.array(z.string().min(1)).min(1).max(50).describe('Id:n för händelser som ska tas bort.'),
});

export const StagedMutationOutputSchema = z.object({
  status: z.literal('awaiting_confirmation'),
  confirmation_token: z.string(),
  summary: z.string(),
  details: z.array(z.string()),
  notes: z.array(z.string()),
  affected: z.number().int(),
  dry_run: z.boolean(),
  message: z.string(),
});

export const FocusViewInputSchema = z.object({
  from: OptionalInstantSchema.describe('Valfri ny start för tidsfönstret.'),
  to: OptionalInstantSchema.describe('Valfritt nytt slut (exklusivt) för tidsfönstret.'),
  category: z.string().min(1).max(60).optional().describe('Filtrera på en kategori.'),
  categories: z
    .array(z.string().min(1).max(60))
    .max(30)
    .optional()
    .describe('Filtrera på flera kategorier. Tom lista visar alla kategorier.'),
  metric: z.string().min(1).max(40).optional().describe('Byt aktivt mätvärde.'),
  zoom: z
    .enum(['year', 'quarter', 'month', 'week'])
    .optional()
    .describe(
      'Zoomnivå: year visar det slutna årshjulet, quarter/month/week zoomar in tidslinjen.',
    ),
});

export const FocusViewOutputSchema = z.object({
  ok: z.literal(true),
  message: z.string(),
});

export const ConfigureGraphInputSchema = GraphConfigPatchSchema.extend({
  reset: z
    .boolean()
    .optional()
    .describe('Återställ alla grafikinställningar till standard innan patchen appliceras.'),
});

export const ConfigureGraphOutputSchema = z.object({
  ok: z.literal(true),
  message: z.string(),
  changed: z.array(z.string()),
  config: GraphConfigSchema,
});

export const ToolErrorSchema = z.object({
  error: z.string(),
});

export type QueryEventsInput = z.infer<typeof QueryEventsInputSchema>;
export type AggregateMetricInput = z.infer<typeof AggregateMetricInputSchema>;
export type FindGapsInput = z.infer<typeof FindGapsInputSchema>;
export type CreateEventsInput = z.infer<typeof CreateEventsInputSchema>;
export type UpdateEventsInput = z.infer<typeof UpdateEventsInputSchema>;
export type DeleteEventsInput = z.infer<typeof DeleteEventsInputSchema>;
export type FocusViewInput = z.infer<typeof FocusViewInputSchema>;
export type ConfigureGraphInput = z.infer<typeof ConfigureGraphInputSchema>;
export type EventSummary = z.infer<typeof EventSummarySchema>;
export type StagedMutationOutput = z.infer<typeof StagedMutationOutputSchema>;
export type MetricRollupRow = z.infer<typeof MetricRollupRowSchema>;
export type GapRow = z.infer<typeof GapRowSchema>;

import { z } from 'zod';

/** Hur ett spårs värden räknas per cell. `none` ritar varje post för sig. */
export const GogAggregateSchema = z.enum(['sum', 'mean', 'min', 'max', 'count', 'none']);
export type GogAggregate = z.infer<typeof GogAggregateSchema>;

/** Marktyperna följer Observable Plot:s mark-namn där de finns. */
export const GogMarkSchema = z.enum([
  'interval',
  'point',
  'area',
  'rule',
  'line',
  'bar',
  'boxplot',
  'errorbar',
  'band',
  'heatmap',
  'step',
  'text',
]);
export type GogMark = z.infer<typeof GogMarkSchema>;

/**
 * Färgskala i Plot-anda. `threshold` ger hårda intervall (en färg per intervall),
 * `linear` ger en mjuk gradient. Renderaren klipper band/area/linje vid tröskeln,
 * så datan behöver inte delas upp i flera serier.
 */
export const GogColorScaleSchema = z.object({
  type: z
    .enum(['threshold', 'linear'])
    .default('threshold')
    .describe(
      'threshold = hårda gränser vid domain-trösklarna, linear = mjuk gradient över domain.'
    ),
  domain: z
    .array(z.number())
    .optional()
    .describe('Tröskelvärden i datans enhet (threshold, standard [0]) eller [min, max] (linear).'),
  range: z
    .array(z.string())
    .min(2)
    .describe(
      'Färger: en per intervall (threshold, n+1 för n trösklar) eller [låg, hög] (linear).'
    ),
});

export type GogColorScale = z.infer<typeof GogColorScaleSchema>;

/**
 * Beräknad impulskurva: varje post är en dos som avklingar exponentiellt och
 * summeras (superposition). Samma modell används för koffein i kroppen och för
 * träningsbelastning (CTL/ATL).
 */
export const GogResponseTransformSchema = z.object({
  type: z
    .literal('response')
    .describe('Impuls-respons: doser avklingar exponentiellt och summeras.'),
  halfLife: z
    .string()
    .optional()
    .describe('Halveringstid som varaktighet, t.ex. "5h" (koffein) eller "29d".'),
  timeConstant: z
    .string()
    .optional()
    .describe('Tidskonstant (tau) som varaktighet, t.ex. "42d". Alternativ till halfLife.'),
  absorption: z
    .string()
    .optional()
    .describe('Upptagstid som halveringstid, t.ex. "15m". Standard 0 = momentan dos.'),
  baseline: z
    .number()
    .optional()
    .describe('Konstant nivå som läggs till kurvan (t.ex. en grundbelastning).'),
});

export type GogResponseTransform = z.infer<typeof GogResponseTransformSchema>;

/**
 * Trendlinje/regression över spårets råvärden, i Plot-anda.
 * Anpassas till det som syns i vyn och ritas över datans utsträckning.
 */
export const GogTrendTransformSchema = z.object({
  type: z.literal('trend').describe('Beräknad trendlinje/regression över spårets råvärden.'),
  method: z
    .enum(['linear', 'polynomial', 'loess', 'movingAverage'])
    .default('linear')
    .describe(
      'linear = minsta kvadraters räta linje, polynomial = gradtal, loess = lokal regression, movingAverage = rullande medelvärde.'
    ),
  degree: z
    .number()
    .int()
    .min(2)
    .max(5)
    .optional()
    .describe('Gradtal för polynomial (2–5, standard 2).'),
  bandwidth: z
    .number()
    .min(0.05)
    .max(1)
    .optional()
    .describe('Andel närmaste punkter som vägs in i loess (standard 0.35).'),
  window: z
    .string()
    .optional()
    .describe('Tidsfönster för movingAverage som varaktighet, t.ex. "7d" (standard).'),
  anchor: z
    .enum(['middle', 'trailing'])
    .optional()
    .describe('Om movingAverage-fönstret är centrerat (standard) eller släpar efter värdet.'),
});

export type GogTrendTransform = z.infer<typeof GogTrendTransformSchema>;

/** Alla spår-transformer. `type` avgör vilka fält som används. */
export const GogTransformSchema = z.discriminatedUnion('type', [
  GogResponseTransformSchema,
  GogTrendTransformSchema,
]);

export type GogTransform = z.infer<typeof GogTransformSchema>;

export const GogLayerSchema = z.object({
  id: z.string(),
  mark: GogMarkSchema.describe(
    'Plot-marktyp: line, area, point, interval, rule, bar, boxplot, errorbar, band, heatmap, step eller text.'
  ),
  x: z
    .string()
    .optional()
    .describe("Plot x-kanal. I hjulet är x tiden: 'start' (standard) eller 'end'."),
  y: z
    .string()
    .optional()
    .describe("Plot y-kanal: metric i Atom.values, t.ex. 'temp_c'. metric är ett äldre alias."),
  color: z
    .union([z.string(), GogColorScaleSchema])
    .optional()
    .describe(
      "Plot color-kanal: '#facc15' som fast färg, 'stream'/'tags.<namn>' för kategorier, ett metricnamn för heatmap, eller en färgskala { type: 'threshold'|'linear', domain, range } — t.ex. ett band som är rött över 0 och blått under 0."
    ),
  facet: z
    .string()
    .optional()
    .describe(
      "Plot facet-kanal: 'stream' eller 'tags.<namn>'. Varje grupp får en egen rad i bandet, med början på yTrack."
    ),
  y1: z
    .string()
    .optional()
    .describe(
      'Undre kanal för errorbar/band: metric i Atom.values. Standard: min ur kolumnens värden.'
    ),
  y2: z
    .string()
    .optional()
    .describe(
      'Övre kanal för errorbar/band: metric i Atom.values. Standard: max ur kolumnens värden.'
    ),
  text: z
    .string()
    .optional()
    .describe("Textkanal för mark 'text': metricnamn eller mall med {value}, {stream} och {x}."),
  stream: z.string().optional().describe('Datafilter: bara atomer från den här streamen.'),
  metric: z.string().optional().describe('Äldre alias för y.'),
  transform: GogTransformSchema.optional().describe(
    'Beräknad kurva i stället för aggregerade kolumnvärden: respons (doser som avklingar och summeras) eller trend (linear/polynomial/loess/movingAverage över råvärdena).'
  ),
  yTrack: z.number().default(0).describe('Rad i GoG-bandet (0 = innerst, närmast kalenderbandet).'),
  aggregate: GogAggregateSchema.optional().describe(
    "sum (standard) | mean | min | max | count | none. 'none' ritar varje post för sig i stället för att summeras per cell — även i vecko- och dygnsvy."
  ),
  yMin: z
    .number()
    .optional()
    .describe('Låst nedre gräns för spårets skala (annars anpassas den till datan).'),
  yMax: z.number().optional().describe('Låst övre gräns för spårets skala.'),
  unit: z
    .string()
    .optional()
    .describe('Enhet som visas vid y-axelns topp, t.ex. "°C", "min" eller "kr".'),
  showLabels: z.boolean().optional().describe('Visa värdetext vid punkter/staplar.'),
  labelDecimals: z
    .number()
    .int()
    .min(0)
    .max(3)
    .optional()
    .describe('Antal decimaler i datalabels (standard 1).'),
  showAxis: z
    .boolean()
    .optional()
    .describe('Visa värdeaxel med min/mitt/max-etiketter för spåret.'),
});

export type GogLayer = z.infer<typeof GogLayerSchema>;

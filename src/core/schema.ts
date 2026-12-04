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

/**
 * Indata till agentens mutate_atoms. Datum får vara ISO 8601 eller YYYY-MM-DD;
 * agent.ts normaliserar till full ISO innan AtomSchema validerar raden.
 */
export const AtomMutationInputSchema = z.object({
  id: z.string().optional().describe('Befintligt id vid uppdatering; utelämna för en ny post.'),
  stream: z.string().min(1).describe('Dataström, t.ex. "väder-ifjol".'),
  start: z
    .string()
    .min(1)
    .describe('ISO 8601 med offset, eller YYYY-MM-DD (tolkas som midnatt UTC).'),
  end: z
    .string()
    .nullable()
    .optional()
    .describe('Slut, samma format som start. Utelämna eller null när posten saknar slut.'),
  tz: z.string().optional().describe('IANA-tidszon, standard Europe/Stockholm.'),
  values: z
    .record(z.string(), z.number())
    .optional()
    .describe(
      'Numeriska mätvärden, t.ex. { temp_c: -4.2 }. En rad per observation, inte aggregerat.'
    ),
  tags: z
    .record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
    .optional()
    .describe('Kategorier, t.ex. { enhet: "celsius" }.'),
  note: z.string().optional().describe('Titel/anteckning.'),
  deleted_at: z
    .string()
    .nullable()
    .optional()
    .describe('Sätts för mjuk radering; samma datumformat som start.'),
});

export type AtomMutationInput = z.infer<typeof AtomMutationInputSchema>;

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

/** Enhet för en kalenderkolumns rutor (en ring per enhet). */
export const ColumnSpanUnitSchema = z.enum(['day', 'hour', 'minute', 'second']);
export type ColumnSpanUnit = z.infer<typeof ColumnSpanUnitSchema>;

/** App-specifika vyval för årshjulet. */
export const CalendarColumnUnitSchema = z.enum(['week', 'day', 'hour']);
export type CalendarColumnUnit = z.infer<typeof CalendarColumnUnitSchema>;

/**
 * Datumcellernas färgkanal (motsvarar Plot:s fill-kanal på kalendern).
 * Kategoriell kanal ger en färg per värde; en metric ger en sekventiell skala.
 */
export const CalendarColorSchema = z.object({
  by: z
    .string()
    .optional()
    .describe(
      "Kanal som styr färgen: 'stream' (standard när colors/palette anges), 'tags.<namn>' eller ett metricnamn (t.ex. 'temp_c') för en sekventiell skala."
    ),
  metric: z.string().optional().describe('Äldre alias för by.'),
  colors: z
    .record(z.string(), z.string())
    .optional()
    .describe('Kategorivärde → färg, t.ex. { "fokus": "#facc15", "träning": "#f472b6" }.'),
  palette: z
    .array(z.string())
    .optional()
    .describe(
      'Färger för kategorier som saknar en egen färg i colors, t.ex. ["#facc15", "#38bdf8"].'
    ),
  range: z
    .array(z.string())
    .min(2)
    .max(2)
    .optional()
    .describe('Sekventiell skala från lågt till högt värde, t.ex. ["#1d4ed8", "#f97316"].'),
  min: z.number().optional().describe('Låst nedre gräns för den sekventiella skalan.'),
  max: z.number().optional().describe('Låst övre gräns för den sekventiella skalan.'),
});

export type CalendarColor = z.infer<typeof CalendarColorSchema>;

/** Kortform som sträng: kanalnamn (stream/tags/metric) eller en fast färg (#hex). */
export const CalendarColorValueSchema = z.union([z.string(), CalendarColorSchema]);
export type CalendarColorValue = z.infer<typeof CalendarColorValueSchema>;

/** En vinkel vid en viss zoomnivå (används av brytning och kamera). */
export const AngleKeyframeSchema = z.object({
  zoom: z.number().min(1).max(6).describe('Zoomnivå.'),
  angle: z.number().min(0).max(360).describe('Vinkel i grader (0–360).'),
});
export type AngleKeyframe = z.infer<typeof AngleKeyframeSchema>;

/** En kalenderkolumn som gäller från en viss zoomnivå och uppåt. */
export const ColumnUnitKeyframeSchema = z.object({
  zoom: z.number().min(1).max(6).describe('Zoomnivån där kolumnen är helt framblandad.'),
  unit: CalendarColumnUnitSchema.describe(
    'Kolumnens tidsenhet: week = 7 dygnsringar, day = 1 ring per dygn, hour = 1 ring per timme.'
  ),
});
export type ColumnUnitKeyframe = z.infer<typeof ColumnUnitKeyframeSchema>;

/** En kolumnlängd vid en zoomnivå, t.ex. '10d', '7d', '24h', '45m' eller '30s'. */
export const ColumnSpanKeyframeSchema = z.object({
  zoom: z.number().min(1).max(6).describe('Zoomnivån där kolumnlängden är helt framblandad.'),
  span: z
    .string()
    .describe("Kolumnens tidslängd: 10d–1d, 24h–1h, 60m–1m eller 60s–1s, t.ex. '7d' eller '45m'."),
});
export type ColumnSpanKeyframe = z.infer<typeof ColumnSpanKeyframeSchema>;

export const CalendarSpecSchema = z.object({
  columnUnit: CalendarColumnUnitSchema.default('week').describe(
    'Äldre startkolumn: week = 7 dagar med 7 dygnsringar, day = 1 dag med 1 ring, hour = 1 timme med 1 ring. Använd columnSpan för de kontinuerliga kolumnlängderna.'
  ),
  columnSpan: z
    .string()
    .optional()
    .describe(
      "Startkolumn vid zoom 1: en längd i stegen 10d–1d, 24h–1h, 60m–1m eller 60s–1s, t.ex. '7d' (vecka), '10d', '24h', '45m' eller '30s'."
    ),
  columnSpanByZoom: z
    .array(ColumnSpanKeyframeSchema)
    .optional()
    .describe(
      "Kolumnlängder per zoomnivå med kontinuerlig övergång: nivån interpoleras genom hela stegen 10–1 dagar, 24–1 timmar, 60–1 minuter och 60–1 sekunder, så att kolumnen gradvis blir finare. T.ex. [{ zoom:1, span:'7d' }, { zoom:2.4, span:'1d' }, { zoom:4, span:'15m' }]. [] återställer."
    ),
  columnUnitByZoom: z
    .array(ColumnUnitKeyframeSchema)
    .optional()
    .describe(
      'Äldre kolumn per zoom (week/day/hour). Läses bara när columnSpanByZoom saknas. Använd columnSpanByZoom i stället.'
    ),
  span: z
    .string()
    .optional()
    .describe(
      "Perioden som hjulet omfattar, t.ex. '1y' (standard), '6mo', '1w', '1d' eller '12h'. Välj columnUnit så att perioden blir flera kolumner runt hjulet, t.ex. span:'1d' + columnUnit:'hour'."
    ),
  unrollStart: z
    .number()
    .min(1)
    .max(6)
    .optional()
    .describe(
      'Zoom där hjulet börjar rätas ut (standard 1.05). Högre värde = hjulet sitter ihop längre.'
    ),
  unrollEnd: z
    .number()
    .min(1)
    .max(6)
    .optional()
    .describe('Zoom där hjulet är helt uträtat (standard 2.4).'),
  breakAngle: z
    .number()
    .min(0)
    .max(360)
    .optional()
    .describe(
      'Var brytningen/gapet hamnar i grader medurs från toppen (standard 180 = nederst). 0 = överst, 90 = höger, 270 = vänster.'
    ),
  breakGap: z
    .number()
    .min(0)
    .max(180)
    .optional()
    .describe(
      'Hur stor sektor av hjulet som klipps bort vid brytningen, i grader (0–180). 0 = inget extra kapas bort; resten av hjulet behåller sin storlek och sina positioner.'
    ),
  breakAngleByZoom: z
    .array(AngleKeyframeSchema)
    .optional()
    .describe(
      'Brytningsvinkel per zoomnivå. Interpoleras linjärt (kortaste vägen) mellan punkterna och kläms vid ändarna; listan ersätter breakAngle.'
    ),
  cameraAngleByZoom: z
    .array(AngleKeyframeSchema)
    .optional()
    .describe(
      'Kameravinkel per zoomnivå (0–360° runt hjulet): 0° = kameran ovanifrån, 90° = kameran till höger (veckorna går nedåt i bild), 180° = nederst, 270° = vänster. Tiden panorerar så att kameran ser en fjärdedels period framåt vid 90°. Vid zoom 1 står hjulet alltid centrerat; kamerarörelsen ökar när hjulet rätas ut. Interpoleras linjärt (kortaste vägen) och kläms vid ändarna; [] återställer.'
    ),
  color: CalendarColorValueSchema.optional().describe(
    "Datumcellernas färg. Kortform: en kanal som sträng ('stream', 'tags.<namn>' eller ett metricnamn) eller en fast färg ('#facc15'). Full form: { by, colors, palette, range, min, max }. Utan color färgas cellerna automatiskt."
  ),
});

export type CalendarSpec = z.infer<typeof CalendarSpecSchema>;

/** Kalenderändring i set_view: fält som utelämnas behåller vyns värden. color: null återställer automatik. */
export const CalendarPatchSchema = z.object({
  columnUnit: CalendarColumnUnitSchema.optional(),
  columnSpan: z.string().optional(),
  columnSpanByZoom: z.array(ColumnSpanKeyframeSchema).optional(),
  columnUnitByZoom: z.array(ColumnUnitKeyframeSchema).optional(),
  span: z.string().optional(),
  unrollStart: z.number().min(1).max(6).optional(),
  unrollEnd: z.number().min(1).max(6).optional(),
  breakAngle: z.number().min(0).max(360).optional(),
  breakGap: z.number().min(0).max(180).optional(),
  breakAngleByZoom: z.array(AngleKeyframeSchema).optional(),
  cameraAngleByZoom: z.array(AngleKeyframeSchema).optional(),
  color: CalendarColorValueSchema.nullable().optional(),
});

export const WheelViewSchema = z.object({
  tracks: z
    .array(GogLayerSchema)
    .nullable()
    .optional()
    .describe(
      'Spår i årshjulets yttre GoG-band, med Plot-lika kanaler (mark/x/y/color/facet). null = behåll.'
    ),
  calendar: CalendarPatchSchema.nullable()
    .optional()
    .describe(
      'Kalenderläge och datumcellernas färg. Utelämnade fält behålls; color: null återställer automatisk färg.'
    ),
  zoom: z
    .number()
    .min(1.0)
    .max(6.0)
    .nullable()
    .optional()
    .describe('Zoom 1–6. null = behåll vyns zoom.'),
  focusStart: z
    .string()
    .datetime({ offset: true })
    .nullable()
    .optional()
    .describe('Fokusets starttid. null = behåll vyns fokus.'),
  focusEnd: z
    .string()
    .datetime({ offset: true })
    .nullable()
    .optional()
    .describe('Fokusets sluttid. null = behåll vyns fokus.'),
});

export type WheelView = z.infer<typeof WheelViewSchema>;

export const ViewSpecSchema = z.object({
  wheel: WheelViewSchema.optional().describe(
    'Årshjulets spår, zoom, fokus, kalenderläge och datumcellernas färg. Grafer ritas som spår (tracks) i hjulets yttre GoG-band.'
  ),
  streams: z
    .array(z.string())
    .nullable()
    .optional()
    .describe(
      'Streams som hör till vyns datakontext. Ett tomt filter visar ingen data — lista alla streams för att visa allt. null = behåll.'
    ),
});

export type ViewSpec = z.infer<typeof ViewSpecSchema>;

/** En sparad vy: egen datakontext, lager, kalenderläge, zoom och fokus. */
export const AppViewSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  streams: z
    .array(z.string())
    .default([])
    .describe('Streams som hör till vyns datakontext. Tomt filter visar ingen data.'),
  layers: z.array(GogLayerSchema).default([]),
  calendar: CalendarSpecSchema.default({ columnUnit: 'week' }),
  zoom: z.number().min(1).max(6).default(1),
  focusStart: z.string().datetime({ offset: true }).optional(),
  focusEnd: z.string().datetime({ offset: true }).optional(),
});

export type AppView = z.infer<typeof AppViewSchema>;

export type ReasoningLevel = 'auto' | 'none' | 'low' | 'medium' | 'high';

export interface AppConfig {
  provider: 'openai' | 'anthropic' | 'google' | 'deepseek';
  apiKey: string;
  model: string;
  /** Hur mycket modellen får resonera innan den svarar. 'auto' = leverantörens standard. */
  reasoning?: ReasoningLevel;
  githubToken?: string;
  githubOwner?: string;
  githubRepo?: string;
  githubBranch?: string;
}

/** Standardmodell per leverantör, används när användaren inte angett någon. */
export const DEFAULT_MODELS: Record<AppConfig['provider'], string> = {
  openai: 'gpt-4o',
  anthropic: 'claude-sonnet-4-20250514',
  google: 'gemini-2.5-pro',
  deepseek: 'deepseek-chat',
};

/** Indata till agentens `fetch_url`-verktyg för extern data (väder, aktier, …). */
export const FetchUrlInputSchema = z.object({
  url: z
    .string()
    .url()
    .describe('Fullständig https-URL till ett API som svarar med JSON eller text.'),
  headers: z
    .record(z.string(), z.string())
    .optional()
    .describe(
      'Extra HTTP-headers, t.ex. { "Authorization": "Bearer …" } för API:er som kräver nyckel.'
    ),
  path: z
    .string()
    .optional()
    .describe('Punktnotation till listan i svaret, t.ex. "data" eller "results.items".'),
  limit: z.number().int().min(1).max(50).default(10).describe('Antal poster som returneras.'),
});

export type FetchUrlInput = z.infer<typeof FetchUrlInputSchema>;

/** Hur ett API-svar blir poster: array av objekt, eller parallella arrayer som zippas. */
export const ConnectionLayoutSchema = z.enum(['rows', 'columns']);

/** json = API som svarar med JSON, ics = prenumeration på en iCal/ICS-kalender. */
export const ConnectionKindSchema = z.enum(['json', 'ics']);

/** En sparad datakoppling: hur ett API-svar blir Atom-rader och hur ofta det hämtas. */
export const ConnectionDefinitionSchema = z.object({
  id: z
    .string()
    .min(1)
    .describe(
      'Stabilt id (a-z, 0-9, bindestreck). Återanvänd samma id för att uppdatera kopplingen.'
    ),
  name: z.string().min(1).describe('Visningsnamn, t.ex. "Stockholm väder" eller "Arbetskalender".'),
  kind: ConnectionKindSchema.default('json').describe(
    'json = data-API som svarar med JSON; ics = iCal/ICS-kalender att prenumerera på. För ics används bara url, stream, tz och intervall — fältmappningen ignoreras.'
  ),
  url: z
    .string()
    .url()
    .describe('Fullständig https-URL som svarar med JSON (json) eller ICS (ics).'),
  stream: z
    .string()
    .min(1)
    .describe('Atom-stream som posterna skrivs till, t.ex. "weather" eller "kalender:arbete".'),
  layout: ConnectionLayoutSchema.default('rows').describe(
    'rows = svaret/`path` är en array av poster; columns = svaret/`path` är parallella arrayer (t.ex. Open-Meteos hourly) som zippas till poster.'
  ),
  path: z
    .string()
    .optional()
    .describe('Punktnotation till listan/objektet i svaret, t.ex. "hourly" eller "data.rows".'),
  timeField: z
    .string()
    .default('time')
    .describe('Postfältet som anger tiden, t.ex. "time" eller "date".'),
  timeFormat: z
    .enum(['iso', 'date', 'epoch_s', 'epoch_ms'])
    .default('iso')
    .describe(
      'iso = ISO 8601, date = YYYY-MM-DD (lokal midnatt), epoch_s/epoch_ms = sekunder/millisekunder.'
    ),
  valueFields: z
    .record(z.string(), z.string())
    .default({})
    .describe(
      'Postfält → metriknamn, t.ex. { "temperature_2m": "temp_c" }. Endast numeriska fält.'
    ),
  headers: z
    .record(z.string(), z.string())
    .optional()
    .describe('Extra HTTP-headers (API-nycklar m.m.).'),
  tz: z.string().default('Europe/Stockholm').describe('Tidszon för Atom-raderna.'),
  intervalMinutes: z
    .number()
    .int()
    .min(0)
    .max(10080)
    .default(0)
    .describe('Automatisk uppdatering i minuter medan appen är öppen; 0 = bara manuellt.'),
  reconcile: z
    .boolean()
    .default(true)
    .describe(
      'Ta bort poster som kopplingen skrev tidigare men som inte längre finns i svaret. Sätt false för rullande fönster (prognoser, "senaste N dagar") där en utebliven rad inte betyder borttagen data.'
    ),
  enabled: z.boolean().default(true),
  tags: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
});

export const DataConnectionSchema = ConnectionDefinitionSchema.extend({
  lastRunAt: z.string().datetime({ offset: true }).optional(),
  lastError: z.string().optional(),
  lastCount: z.number().int().optional(),
});

export type ConnectionLayout = z.infer<typeof ConnectionLayoutSchema>;
export type ConnectionKind = z.infer<typeof ConnectionKindSchema>;
export type ConnectionDefinition = z.infer<typeof ConnectionDefinitionSchema>;
export type DataConnection = z.infer<typeof DataConnectionSchema>;

/** Indata till agentens save_connection: samma definition, men id kan utelämnas. */
export const SaveConnectionInputSchema = ConnectionDefinitionSchema.partial({ id: true });
export type SaveConnectionInput = z.infer<typeof SaveConnectionInputSchema>;

/** Indata till agentens run_connection. */
export const RunConnectionInputSchema = z.object({
  id: z.string().describe('Kopplingens id.'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(2000)
    .default(1000)
    .describe('Max antal poster som skrivs vid den här körningen.'),
});

export type RunConnectionInput = z.infer<typeof RunConnectionInputSchema>;

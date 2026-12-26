import { z } from 'zod';
import { GogLayerSchema } from './gog';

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

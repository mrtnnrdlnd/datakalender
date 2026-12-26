import { z } from 'zod';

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

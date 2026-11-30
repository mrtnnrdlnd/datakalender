import { z } from 'zod';
import { createEventRecord, type CalendarEvent } from '../schema/event.schema';
import { dateInputValue, zonedDateTimeToIso } from '../time';

/**
 * Weather import from Open-Meteo. No API key and no backend: the browser calls
 * the public API directly and the result is stored as ordinary calendar events,
 * so everything keeps working offline after the import.
 */

export const WEATHER_CATEGORY = 'Väder';
export const WEATHER_TAG = 'väder';
export const WEATHER_SOURCE_TAG = 'open-meteo';

export const WEATHER_METRICS = {
  tempMax: 'weather_temp_max',
  tempMin: 'weather_temp_min',
  precipitation: 'weather_precipitation',
  windMax: 'weather_wind_max',
  code: 'weather_code',
} as const;

export interface WeatherLocation {
  name: string;
  latitude: number;
  longitude: number;
  country?: string;
  admin1?: string;
  timezone?: string;
}

export const DEFAULT_WEATHER_LOCATION: WeatherLocation = {
  name: 'Stockholm',
  country: 'Sverige',
  latitude: 59.3293,
  longitude: 18.0686,
  timezone: 'Europe/Stockholm',
};

const GeocodingResponseSchema = z.object({
  results: z
    .array(
      z.object({
        name: z.string(),
        latitude: z.number(),
        longitude: z.number(),
        country: z.string().optional(),
        admin1: z.string().optional(),
        timezone: z.string().optional(),
      }),
    )
    .optional(),
});

const DailyResponseSchema = z.object({
  daily: z.object({
    time: z.array(z.string()),
    weather_code: z.array(z.number().nullable()).optional(),
    temperature_2m_max: z.array(z.number().nullable()),
    temperature_2m_min: z.array(z.number().nullable()),
    precipitation_sum: z.array(z.number().nullable()),
    wind_speed_10m_max: z.array(z.number().nullable()),
  }),
});

export interface WeatherDay {
  /** Local date at the location, `YYYY-MM-DD`. */
  date: string;
  code: number | null;
  tempMax: number | null;
  tempMin: number | null;
  precipitation: number | null;
  windMax: number | null;
}

export interface WeatherFetchResult {
  days: WeatherDay[];
  sources: Array<'archive' | 'forecast'>;
  /** Requested calendar days the API could not deliver (e.g. far into the future). */
  missing: number;
}

/** Open-Meteo keeps roughly the last 3 months of forecasts, plus 16 days ahead. */
const FORECAST_PAST_DAYS = 92;
const FORECAST_FUTURE_DAYS = 15;
/** The archive API lags a few days behind; overlap is handled by the forecast. */
const ARCHIVE_LAG_DAYS = 5;

const DAILY_VARIABLES = [
  'weather_code',
  'temperature_2m_max',
  'temperature_2m_min',
  'precipitation_sum',
  'wind_speed_10m_max',
].join(',');

const numberFormatter = new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 1 });

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function fetchJson(url: URL, signal?: AbortSignal): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, { signal });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new Error(
      'Kunde inte nå open-meteo.com. Kontrollera nätverket och försök igen.',
    );
  }
  if (!response.ok) {
    throw new Error(`Open-Meteo svarade med HTTP ${response.status}.`);
  }
  return response.json();
}

export async function searchWeatherLocations(
  query: string,
  signal?: AbortSignal,
): Promise<WeatherLocation[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];
  const url = new URL('https://geocoding-api.open-meteo.com/v1/search');
  url.searchParams.set('name', trimmed);
  url.searchParams.set('count', '6');
  url.searchParams.set('language', 'sv');
  url.searchParams.set('format', 'json');
  let parsed: z.infer<typeof GeocodingResponseSchema>;
  try {
    parsed = GeocodingResponseSchema.parse(await fetchJson(url, signal));
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new Error('Open-Meteo returnerade ett oväntat svar på platssökningen.');
  }
  return (parsed.results ?? []).map((result) => ({
    name: result.name,
    latitude: result.latitude,
    longitude: result.longitude,
    country: result.country,
    admin1: result.admin1,
    timezone: result.timezone,
  }));
}

function addIsoDays(dateValue: string, days: number): string {
  const ms = Date.parse(`${dateValue}T00:00:00Z`);
  return new Date(ms + days * 86_400_000).toISOString().slice(0, 10);
}

function minDate(a: string, b: string): string {
  return a <= b ? a : b;
}

function maxDate(a: string, b: string): string {
  return a >= b ? a : b;
}

function daysBetweenInclusive(from: string, to: string): number {
  const fromMs = Date.parse(`${from}T00:00:00Z`);
  const toMs = Date.parse(`${to}T00:00:00Z`);
  return Math.round((toMs - fromMs) / 86_400_000) + 1;
}

function toDayArrays(payload: unknown): WeatherDay[] {
  let parsed: z.infer<typeof DailyResponseSchema>;
  try {
    parsed = DailyResponseSchema.parse(payload);
  } catch {
    throw new Error('Open-Meteo returnerade ett oväntat svar. Försök igen senare.');
  }
  const daily = parsed.daily;
  const days: WeatherDay[] = [];
  daily.time.forEach((date, index) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    const pick = (values: Array<number | null> | undefined): number | null => {
      const value = values?.[index];
      return typeof value === 'number' && Number.isFinite(value) ? value : null;
    };
    days.push({
      date,
      code: pick(daily.weather_code),
      tempMax: pick(daily.temperature_2m_max),
      tempMin: pick(daily.temperature_2m_min),
      precipitation: pick(daily.precipitation_sum),
      windMax: pick(daily.wind_speed_10m_max),
    });
  });
  return days;
}

async function fetchDailySegment(
  kind: 'archive' | 'forecast',
  location: WeatherLocation,
  from: string,
  to: string,
  signal?: AbortSignal,
): Promise<WeatherDay[]> {
  const base =
    kind === 'archive'
      ? 'https://archive-api.open-meteo.com/v1/archive'
      : 'https://api.open-meteo.com/v1/forecast';
  const url = new URL(base);
  url.searchParams.set('latitude', location.latitude.toFixed(4));
  url.searchParams.set('longitude', location.longitude.toFixed(4));
  url.searchParams.set('start_date', from);
  url.searchParams.set('end_date', to);
  url.searchParams.set('daily', DAILY_VARIABLES);
  url.searchParams.set('wind_speed_unit', 'ms');
  url.searchParams.set('timezone', 'auto');
  return toDayArrays(await fetchJson(url, signal));
}

/**
 * Fetch daily weather for a date range. The archive endpoint covers older
 * dates; the forecast endpoint covers the recent past and the coming days.
 * Overlapping dates prefer the forecast, which is closer to the archive update.
 */
export async function fetchDailyWeather(
  location: WeatherLocation,
  fromDate: string,
  toDate: string,
  signal?: AbortSignal,
): Promise<WeatherFetchResult> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate)) {
    throw new Error('Ange ett giltigt datumintervall (ÅÅÅÅ-MM-DD).');
  }
  if (fromDate > toDate) {
    throw new Error('Startdatum måste ligga före slutdatum.');
  }

  const today = dateInputValue(new Date().toISOString());
  const forecastWindowStart = addIsoDays(today, -FORECAST_PAST_DAYS);
  const archiveTo = minDate(toDate, addIsoDays(today, -ARCHIVE_LAG_DAYS));
  const forecastFrom = maxDate(fromDate, forecastWindowStart);
  const forecastTo = minDate(toDate, addIsoDays(today, FORECAST_FUTURE_DAYS));

  const requests: Array<{ kind: 'archive' | 'forecast'; from: string; to: string }> = [];
  // The archive only needs the part that lies before the forecast window; for
  // a recent range the forecast endpoint alone covers everything.
  if (fromDate < forecastWindowStart && fromDate <= archiveTo) {
    requests.push({
      kind: 'archive',
      from: fromDate,
      to: minDate(archiveTo, addIsoDays(forecastWindowStart, -1)),
    });
  }
  if (forecastFrom <= forecastTo) {
    requests.push({ kind: 'forecast', from: forecastFrom, to: forecastTo });
  }
  if (requests.length === 0) {
    throw new Error(
      'Open-Meteo har prognoser cirka 16 dagar framåt och historik från 1940. Välj ett tidigare slutdatum.',
    );
  }

  const results = await Promise.all(
    requests.map(async (request) => ({
      kind: request.kind,
      days: await fetchDailySegment(request.kind, location, request.from, request.to, signal),
    })),
  );

  const byDate = new Map<string, WeatherDay>();
  for (const result of results) {
    for (const day of result.days) byDate.set(day.date, day);
  }
  const days = [...byDate.values()]
    .filter((day) => day.date >= fromDate && day.date <= toDate)
    .sort((a, b) => a.date.localeCompare(b.date));

  if (days.length === 0) {
    throw new Error('Open-Meteo returnerade ingen väderdata för intervallet.');
  }

  return {
    days,
    sources: results.map((result) => result.kind),
    missing: Math.max(0, daysBetweenInclusive(fromDate, toDate) - days.length),
  };
}

const WEATHER_CODE_LABELS: Record<number, string> = {
  0: 'Klart',
  1: 'Mestadels klart',
  2: 'Delvis molnigt',
  3: 'Mulet',
  45: 'Dimma',
  48: 'Underkyld dimma',
  51: 'Lätt duggregn',
  53: 'Duggregn',
  55: 'Tätt duggregn',
  56: 'Lätt underkylt duggregn',
  57: 'Underkylt duggregn',
  61: 'Lätt regn',
  63: 'Regn',
  65: 'Tätt regn',
  66: 'Lätt underkylt regn',
  67: 'Underkylt regn',
  71: 'Lätt snöfall',
  73: 'Snöfall',
  75: 'Tätt snöfall',
  77: 'Snökorn',
  80: 'Lätta regnskurar',
  81: 'Regnskurar',
  82: 'Kraftiga regnskurar',
  85: 'Lätta snöbyar',
  86: 'Snöbyar',
  95: 'Åska',
  96: 'Åska med lätt hagel',
  99: 'Åska med hagel',
};

export function weatherCodeLabel(code: number | null): string {
  if (code === null) return 'Väder';
  return WEATHER_CODE_LABELS[code] ?? `Väderkod ${code}`;
}

function formatValue(value: number | null, unit: string): string | null {
  if (value === null) return null;
  return `${numberFormatter.format(value)}${unit}`;
}

function weatherDescription(day: WeatherDay): string {
  const parts = [weatherCodeLabel(day.code)];
  const max = formatValue(day.tempMax, '°');
  const min = formatValue(day.tempMin, '°');
  if (max || min) {
    parts.push(`Max ${max ?? '–'}, min ${min ?? '–'}.`);
  }
  const precipitation = formatValue(day.precipitation, ' mm');
  if (precipitation) parts.push(`${precipitation} nederbörd.`);
  const wind = formatValue(day.windMax, ' m/s');
  if (wind) parts.push(`Vind upp till ${wind}.`);
  return parts.join(' ');
}

function locationSlug(name: string): string {
  const slug = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return slug || 'plats';
}

function fnv1a(value: string, seed = 2166136261): number {
  let hash = seed >>> 0;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/**
 * Deterministic UUID-shaped id, so re-importing the same day for the same
 * location updates the existing event instead of duplicating it.
 */
export function weatherEventId(location: WeatherLocation, date: string): string {
  const key = `${WEATHER_SOURCE_TAG}:${location.latitude.toFixed(4)}:${location.longitude.toFixed(4)}:${date}`;
  const hex = [
    fnv1a(key),
    fnv1a(key, 0x811c9dc5 ^ 0x9e3779b9),
    fnv1a(`${key}|c`),
    fnv1a(`${key}|d`),
  ]
    .map((part) => part.toString(16).padStart(8, '0'))
    .join('');
  const variant = (8 + (parseInt(hex[16] ?? '0', 16) % 4)).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export function buildWeatherEvents(
  location: WeatherLocation,
  days: readonly WeatherDay[],
  timezone: string,
  now: Date = new Date(),
): CalendarEvent[] {
  const events: CalendarEvent[] = [];
  for (const day of days) {
    const hasData = [day.tempMax, day.tempMin, day.precipitation, day.windMax, day.code].some(
      (value) => value !== null,
    );
    if (!hasData) continue;
    const start = zonedDateTimeToIso(day.date, '12:00', timezone);
    const end = zonedDateTimeToIso(day.date, '13:00', timezone);
    if (!start || !end) continue;

    const metrics: Record<string, number> = {};
    if (day.tempMax !== null) metrics[WEATHER_METRICS.tempMax] = day.tempMax;
    if (day.tempMin !== null) metrics[WEATHER_METRICS.tempMin] = day.tempMin;
    if (day.precipitation !== null) metrics[WEATHER_METRICS.precipitation] = day.precipitation;
    if (day.windMax !== null) metrics[WEATHER_METRICS.windMax] = day.windMax;
    if (day.code !== null) metrics[WEATHER_METRICS.code] = day.code;

    try {
      events.push(
        createEventRecord(
          {
            title: `Väder · ${location.name}`,
            description: weatherDescription(day),
            start,
            end,
            timezone,
            category: WEATHER_CATEGORY,
            metrics,
            tags: [WEATHER_TAG, WEATHER_SOURCE_TAG, locationSlug(location.name)],
          },
          now,
          weatherEventId(location, day.date),
        ),
      );
    } catch (error) {
      throw new Error(`Kunde inte skapa väderhändelse för ${day.date}: ${errorText(error)}`);
    }
  }
  return events;
}

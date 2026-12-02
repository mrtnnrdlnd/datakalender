import { Atom, AtomSchema, DataConnection } from './schema';
import { MS_PER_DAY } from './datetime';
// Återkommande händelser expanderas bara kring "nu" — årshjulet behöver inget mer,
// och utan gräns skulle en evig RRULE fylla minnet.
const RECURRENCE_LOOKBACK_DAYS = 90;
const RECURRENCE_HORIZON_DAYS = 400;
const MAX_OCCURRENCES = 1000;

export interface IcsEvent {
  uid: string;
  summary: string;
  location?: string;
  /** ISO 8601 i UTC. */
  start: string;
  end?: string;
  allDay: boolean;
}

interface WallTime {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

interface DateValue {
  wall: WallTime;
  /** IANA-zon, eller null för UTC (Z-tider). */
  zone: string | null;
  allDay: boolean;
}

interface RecurrenceRule {
  freq: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
  interval: number;
  count?: number;
  until?: number;
  /** 1 = måndag … 7 = söndag. */
  byDay: number[];
}

interface Property {
  name: string;
  params: Record<string, string>;
  value: string;
}

const WEEKDAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];

/** Delar upp ICS-text i uppvikta logiska rader (RFC 5545 §3.1). */
function unfoldIcs(text: string): string[] {
  return text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
}

function findValueSeparator(line: string): number {
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (ch === ':' && !inQuotes) return i;
  }
  return -1;
}

function parseProperty(line: string): Property | null {
  const separator = findValueSeparator(line);
  if (separator < 0) return null;

  const head = line.slice(0, separator);
  const value = line.slice(separator + 1);
  const [rawName, ...rawParams] = head.split(';');
  const params: Record<string, string> = {};

  for (const rawParam of rawParams) {
    const eq = rawParam.indexOf('=');
    if (eq < 0) continue;
    let paramValue = rawParam.slice(eq + 1);
    if (paramValue.startsWith('"') && paramValue.endsWith('"')) {
      paramValue = paramValue.slice(1, -1);
    }
    params[rawParam.slice(0, eq).toUpperCase()] = paramValue;
  }

  return { name: rawName.toUpperCase(), params, value };
}

function unescapeText(value: string): string {
  return value.replace(/\\([\\;,nN])/g, (_, ch: string) => (ch === 'n' || ch === 'N' ? '\n' : ch));
}

function parseDateValue(
  value: string,
  params: Record<string, string>,
  defaultTz: string
): DateValue | null {
  const raw = value.trim();

  const dateOnly = /^(\d{4})(\d{2})(\d{2})$/.exec(raw);
  if (dateOnly) {
    return {
      wall: {
        year: Number(dateOnly[1]),
        month: Number(dateOnly[2]),
        day: Number(dateOnly[3]),
        hour: 0,
        minute: 0,
        second: 0,
      },
      zone: defaultTz,
      allDay: true,
    };
  }

  const dateTime = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(raw);
  if (!dateTime) return null;

  const wall: WallTime = {
    year: Number(dateTime[1]),
    month: Number(dateTime[2]),
    day: Number(dateTime[3]),
    hour: Number(dateTime[4]),
    minute: Number(dateTime[5]),
    second: Number(dateTime[6]),
  };

  if (dateTime[7] === 'Z') return { wall, zone: null, allDay: false };
  return { wall, zone: params.TZID ?? defaultTz, allDay: false };
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function timeZoneFormatter(timeZone: string): Intl.DateTimeFormat {
  const cached = formatterCache.get(timeZone);
  if (cached) return cached;

  const options: Intl.DateTimeFormatOptions = {
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  };

  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat('en-US', { ...options, timeZone });
  } catch {
    // Okänd TZID i flödet: fall tillbaka på UTC i stället för att krascha.
    formatter = new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' });
  }
  formatterCache.set(timeZone, formatter);
  return formatter;
}

function zoneOffsetAt(utcMs: number, timeZone: string): number {
  const parts = timeZoneFormatter(timeZone).formatToParts(new Date(utcMs));
  const get = (type: string) => {
    const found = parts.find((p) => p.type === type)?.value;
    return found === undefined ? 0 : Number(found);
  };
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour') % 24,
    get('minute'),
    get('second')
  );
  return asUtc - utcMs;
}

/** Väggklocka i en IANA-zon → UTC-ms. Två pass hanterar sommartidsskiften. */
function zonedWallTimeToUtc(wall: WallTime, timeZone: string): number {
  const asUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second);
  const firstPass = asUtc - zoneOffsetAt(asUtc, timeZone);
  return asUtc - zoneOffsetAt(firstPass, timeZone);
}

function wallTimeToUtcMs(wall: WallTime, zone: string | null): number {
  if (zone === null) {
    return Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second);
  }
  return zonedWallTimeToUtc(wall, zone);
}

function addDays(wall: WallTime, days: number): WallTime {
  const date = new Date(
    Date.UTC(wall.year, wall.month - 1, wall.day + days, wall.hour, wall.minute, wall.second)
  );
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
    hour: wall.hour,
    minute: wall.minute,
    second: wall.second,
  };
}

function weekdayOf(wall: WallTime): number {
  const day = new Date(Date.UTC(wall.year, wall.month - 1, wall.day)).getUTCDay();
  return ((day + 6) % 7) + 1;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function parseDuration(value: string): number | null {
  const match = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(
    value.trim().toUpperCase()
  );
  if (!match) return null;

  const [, weeks, days, hours, minutes, seconds] = match;
  const totalSeconds =
    ((Number(weeks ?? 0) * 7 + Number(days ?? 0)) * 24 + Number(hours ?? 0)) * 3600 +
    Number(minutes ?? 0) * 60 +
    Number(seconds ?? 0);
  return totalSeconds * 1000;
}

function parseRecurrence(value: string, defaultTz: string): RecurrenceRule | null {
  const fields = new Map<string, string>();
  for (const part of value.split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0) fields.set(part.slice(0, eq).toUpperCase(), part.slice(eq + 1));
  }

  const freq = fields.get('FREQ')?.toUpperCase();
  if (freq !== 'DAILY' && freq !== 'WEEKLY' && freq !== 'MONTHLY' && freq !== 'YEARLY') return null;

  const interval = Math.max(1, Number(fields.get('INTERVAL') ?? '1') || 1);
  const countRaw = Number(fields.get('COUNT'));
  const count = Number.isFinite(countRaw) && countRaw > 0 ? countRaw : undefined;

  let until: number | undefined;
  const untilRaw = fields.get('UNTIL');
  if (untilRaw) {
    const parsed = parseDateValue(untilRaw, {}, defaultTz);
    if (parsed) {
      until = wallTimeToUtcMs(parsed.wall, parsed.zone);
      // Datum utan klockslag gäller hela dagen.
      if (parsed.allDay) until += MS_PER_DAY - 1;
    }
  }

  const byDay = (fields.get('BYDAY') ?? '')
    .split(',')
    .map((token) => WEEKDAYS.indexOf(token.trim().toUpperCase().slice(-2)) + 1)
    .filter((day) => day > 0);

  return { freq, interval, count, until, byDay };
}

function expandOccurrences(
  start: DateValue,
  rule: RecurrenceRule,
  windowStart: number,
  windowEnd: number
): WallTime[] {
  const walls: WallTime[] = [];
  let produced = 0;

  const accept = (wall: WallTime): boolean => {
    const ms = wallTimeToUtcMs(wall, start.zone);
    if (rule.until !== undefined && ms > rule.until) return false;
    if (rule.count !== undefined && produced >= rule.count) return false;
    if (ms > windowEnd) return false;

    produced += 1;
    if (ms >= windowStart) walls.push(wall);
    return true;
  };

  if (rule.freq === 'WEEKLY' && rule.byDay.length > 0) {
    const weekStart = addDays(start.wall, -(weekdayOf(start.wall) - 1));
    const days = [...new Set(rule.byDay)].sort((a, b) => a - b);
    const firstMs = wallTimeToUtcMs(start.wall, start.zone);

    for (let week = 0; week < MAX_OCCURRENCES; week++) {
      const base = addDays(weekStart, week * 7 * rule.interval);
      for (const day of days) {
        const wall = addDays(base, day - 1);
        if (wallTimeToUtcMs(wall, start.zone) < firstMs) continue;
        if (!accept(wall)) return walls;
      }
    }
    return walls;
  }

  if (rule.freq === 'DAILY' || rule.freq === 'WEEKLY') {
    const stepDays = rule.freq === 'DAILY' ? rule.interval : 7 * rule.interval;
    const stepMs = stepDays * MS_PER_DAY;
    const firstMs = wallTimeToUtcMs(start.wall, start.zone);
    // Hoppa fram till fönstret i stället för att räkna igenom decennier av
    // förekomster; de överhoppade räknas ändå mot COUNT.
    const skip = Math.max(0, Math.floor((windowStart - firstMs) / stepMs) - 1);
    produced = skip;

    for (let k = skip; k < skip + MAX_OCCURRENCES; k++) {
      if (!accept(addDays(start.wall, k * stepDays))) return walls;
    }
    return walls;
  }

  if (rule.freq === 'MONTHLY') {
    for (let k = 0; k < MAX_OCCURRENCES; k++) {
      const monthIndex = start.wall.month - 1 + k * rule.interval;
      const year = start.wall.year + Math.floor(monthIndex / 12);
      const month = (monthIndex % 12) + 1;
      // RFC 5545: ogiltiga datum (31 februari) hoppas över.
      if (start.wall.day > daysInMonth(year, month)) continue;
      if (!accept({ ...start.wall, year, month })) return walls;
    }
    return walls;
  }

  for (let k = 0; k < MAX_OCCURRENCES; k++) {
    const year = start.wall.year + k * rule.interval;
    if (start.wall.month === 2 && start.wall.day === 29 && daysInMonth(year, 2) < 29) continue;
    if (!accept({ ...start.wall, year })) return walls;
  }
  return walls;
}

function parseEventBlock(
  lines: string[],
  defaultTz: string,
  windowStart: number,
  windowEnd: number
): IcsEvent[] {
  const props = new Map<string, Property[]>();
  for (const line of lines) {
    const property = parseProperty(line);
    if (!property) continue;
    const list = props.get(property.name) ?? [];
    list.push(property);
    props.set(property.name, list);
  }

  if (props.get('STATUS')?.[0]?.value?.toUpperCase() === 'CANCELLED') return [];

  const dtstart = props.get('DTSTART')?.[0];
  if (!dtstart) return [];
  const start = parseDateValue(dtstart.value, dtstart.params, defaultTz);
  if (!start) return [];

  let durationMs = 0;
  let durationDays = start.allDay ? 1 : 0;

  const dtend = props.get('DTEND')?.[0];
  const endValue = dtend ? parseDateValue(dtend.value, dtend.params, defaultTz) : null;

  if (endValue) {
    if (start.allDay) {
      durationDays = Math.max(
        0,
        Math.round(
          (Date.UTC(endValue.wall.year, endValue.wall.month - 1, endValue.wall.day) -
            Date.UTC(start.wall.year, start.wall.month - 1, start.wall.day)) /
            MS_PER_DAY
        )
      );
    } else {
      durationMs = Math.max(
        0,
        wallTimeToUtcMs(endValue.wall, endValue.zone) - wallTimeToUtcMs(start.wall, start.zone)
      );
    }
  } else {
    const durationValue = props.get('DURATION')?.[0]?.value;
    const parsedDuration = durationValue ? parseDuration(durationValue) : null;
    if (parsedDuration !== null) {
      if (start.allDay) durationDays = Math.max(1, Math.round(parsedDuration / MS_PER_DAY));
      else durationMs = parsedDuration;
    }
  }

  const summary = unescapeText(props.get('SUMMARY')?.[0]?.value ?? '').trim();
  const location = unescapeText(props.get('LOCATION')?.[0]?.value ?? '').trim();
  const startIso = new Date(wallTimeToUtcMs(start.wall, start.zone)).toISOString();
  const uid = props.get('UID')?.[0]?.value?.trim() || `${summary || 'event'}:${startIso}`;

  const exdates = new Set<number>();
  for (const property of props.get('EXDATE') ?? []) {
    for (const raw of property.value.split(',')) {
      const value = parseDateValue(raw, property.params, defaultTz);
      if (value) exdates.add(wallTimeToUtcMs(value.wall, value.zone));
    }
  }

  const ruleProperty = props.get('RRULE')?.[0];
  const rule = ruleProperty ? parseRecurrence(ruleProperty.value, defaultTz) : null;
  const walls = rule ? expandOccurrences(start, rule, windowStart, windowEnd) : [start.wall];

  const events: IcsEvent[] = [];
  for (const wall of walls) {
    const startMs = wallTimeToUtcMs(wall, start.zone);
    if (exdates.has(startMs)) continue;

    const endMs = start.allDay
      ? wallTimeToUtcMs(addDays(wall, durationDays), start.zone)
      : startMs + durationMs;

    events.push({
      uid,
      summary: summary || '(utan titel)',
      location: location || undefined,
      start: new Date(startMs).toISOString(),
      end: endMs > startMs ? new Date(endMs).toISOString() : undefined,
      allDay: start.allDay,
    });
  }

  return events;
}

/**
 * Tolkar en iCal/ICS-ström till enskilda händelser. Stöder VEVENT med DTSTART/
 * DTEND/DURATION, TZID, hela dagar och en enkel RRULE (DAILY, WEEKLY, MONTHLY,
 * YEARLY med INTERVAL/COUNT/UNTIL/BYDAY) samt EXDATE.
 */
export function parseIcsEvents(text: string, opts: { tz: string; now?: number }): IcsEvent[] {
  const timeZone = opts.tz || 'Europe/Stockholm';
  const now = opts.now ?? Date.now();
  const windowStart = now - RECURRENCE_LOOKBACK_DAYS * MS_PER_DAY;
  const windowEnd = now + RECURRENCE_HORIZON_DAYS * MS_PER_DAY;

  const lines = unfoldIcs(text);
  const events: IcsEvent[] = [];

  let block: string[] | null = null;
  for (const line of lines) {
    const upper = line.trim().toUpperCase();
    if (upper === 'BEGIN:VEVENT') {
      block = [];
      continue;
    }
    if (upper === 'END:VEVENT') {
      if (block) events.push(...parseEventBlock(block, timeZone, windowStart, windowEnd));
      block = null;
      continue;
    }
    if (block) block.push(line);
  }

  return events.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
}

/**
 * Mappar kalenderhändelser till Atom-rader. Id:t är stabilt per koppling, UID och
 * starttid, så en ny hämtning uppdaterar samma poster i stället för att dubbla dem.
 */
export function mapIcsEventsToAtoms(
  connection: DataConnection,
  events: IcsEvent[],
  updatedAt: string = new Date().toISOString()
): Atom[] {
  const byId = new Map<string, Atom>();

  for (const event of events) {
    const id = `${connection.id}:${event.uid}:${event.start}`;
    byId.set(
      id,
      AtomSchema.parse({
        id,
        stream: connection.stream,
        start: event.start,
        end: event.end ?? null,
        tz: connection.tz,
        values: {},
        tags: {
          ...connection.tags,
          source: connection.id,
          uid: event.uid,
          ...(event.location ? { location: event.location } : {}),
        },
        note: event.summary,
        updated_at: updatedAt,
      })
    );
  }

  return [...byId.values()];
}

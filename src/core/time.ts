export const DAY_MS = 24 * 60 * 60 * 1000;

export function toIsoUtc(date: Date): string {
  return date.toISOString();
}

export function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

/** Local midnight for the given instant, expressed as a UTC ISO string. */
export function startOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function defaultTimeWindow(now: Date = new Date(), days = 30): { from: string; to: string } {
  const start = startOfLocalDay(addDays(now, -(days - 1)));
  const end = startOfLocalDay(addDays(now, 1));
  return { from: start.toISOString(), to: end.toISOString() };
}

/** Hive-style partition for the UTC month the event starts in. */
export function partitionKey(startIso: string): string {
  const date = new Date(startIso);
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `year=${year}/month=${month}`;
}

export function partitionLabel(key: string): string {
  const match = /^year=(\d{4})\/month=(\d{2})$/.exec(key);
  return match ? `${match[1]}-${match[2]}` : key;
}

export function isValidPartitionKey(key: string): boolean {
  return /^year=\d{4}\/month=\d{2}$/.test(key);
}

export function formatInTimeZone(
  iso: string,
  timeZone: string,
  options: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' },
): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '–';
  try {
    return new Intl.DateTimeFormat('sv-SE', { ...options, timeZone }).format(date);
  } catch {
    return new Intl.DateTimeFormat('sv-SE', options).format(date);
  }
}

export function formatDayLabel(iso: string, timeZone?: string): string {
  return formatInTimeZone(iso, timeZone ?? resolvedTimeZone(), {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
}

const rangeLabelCache = new Map<string, string>();

export function formatRangeLabel(fromIso: string, toIso: string): string {
  const from = new Date(fromIso);
  const to = new Date(new Date(toIso).getTime() - 1);
  const sameYear = from.getFullYear() === to.getFullYear();
  // The label only changes when the calendar day changes; cache it so the
  // per-frame view updates do not recreate Intl formatters.
  const cacheKey = `${from.getFullYear()}-${from.getMonth()}-${from.getDate()}|${to.getFullYear()}-${to.getMonth()}-${to.getDate()}|${sameYear ? 1 : 0}`;
  const cached = rangeLabelCache.get(cacheKey);
  if (cached) return cached;
  const fromLabel = new Intl.DateTimeFormat('sv-SE', {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
  }).format(from);
  const toLabel = new Intl.DateTimeFormat('sv-SE', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(to);
  const label = `${fromLabel} – ${toLabel}`;
  if (rangeLabelCache.size > 16) rangeLabelCache.clear();
  rangeLabelCache.set(cacheKey, label);
  return label;
}

export function resolvedTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function nowContext(timeZone: string = resolvedTimeZone()): {
  nowIso: string;
  localTime: string;
  weekday: string;
  timeZone: string;
} {
  const now = new Date();
  const localTime = new Intl.DateTimeFormat('sv-SE', {
    dateStyle: 'full',
    timeStyle: 'long',
    timeZone,
  }).format(now);
  const weekday = new Intl.DateTimeFormat('sv-SE', { weekday: 'long', timeZone }).format(now);
  return { nowIso: now.toISOString(), localTime, weekday, timeZone };
}

export function humanDuration(minutes: number): string {
  if (!Number.isFinite(minutes)) return '–';
  const total = Math.round(minutes);
  const sign = total < 0 ? '−' : '';
  const abs = Math.abs(total);
  const hours = Math.floor(abs / 60);
  const rest = abs % 60;
  if (hours === 0) return `${sign}${rest} min`;
  if (rest === 0) return `${sign}${hours} h`;
  return `${sign}${hours} h ${rest} min`;
}

export function dateInputValue(iso: string): string {
  const date = new Date(iso);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Inclusive local date input -> exclusive end of that day in UTC. */
export function localDateRange(dateValue: string): { from: string; to: string } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateValue);
  if (!match) return null;
  const from = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (Number.isNaN(from.getTime())) return null;
  return { from: from.toISOString(), to: addDays(from, 1).toISOString() };
}

export function shiftWindow(
  window: { from: string; to: string },
  days: number,
): { from: string; to: string } {
  return {
    from: new Date(Date.parse(window.from) + days * DAY_MS).toISOString(),
    to: new Date(Date.parse(window.to) + days * DAY_MS).toISOString(),
  };
}

export function isoToMs(iso: string): number {
  const value = Date.parse(iso);
  return Number.isNaN(value) ? 0 : value;
}

import { addDays, DAY_MS, startOfLocalDay } from './time';

/** Number of week columns in the initial window before the viewport auto-fit runs. */
export const VISIBLE_WEEKS = 16;
export const MIN_VISIBLE_WEEKS = 4;
/** Manual cube zoom: effective week count and zoom limits. */
export const MIN_CALENDAR_WEEKS = 2;
export const MAX_CALENDAR_WEEKS = 32;
export const MIN_CALENDAR_ZOOM = 0.5;
export const MAX_CALENDAR_ZOOM = 2.5;
/** The auto-fit may use the whole week range so the scene fills wide screens too. */
export const MAX_VISIBLE_WEEKS = MAX_CALENDAR_WEEKS;

export function effectiveWeeks(autoWeeks: number, zoom: number): number {
  const weeks = Math.round(autoWeeks / Math.max(zoom, 0.01));
  return Math.min(MAX_CALENDAR_WEEKS, Math.max(MIN_CALENDAR_WEEKS, weeks));
}
/** How far back/forward the scrollable calendar extends around the current window. */
export const CALENDAR_WEEKS_BACK = 52;
export const CALENDAR_WEEKS_FORWARD = 13;

export const WEEKDAY_SHORT = ['M', 'T', 'O', 'T', 'F', 'L', 'S'] as const;
export const WEEKDAY_LONG = [
  'Måndag',
  'Tisdag',
  'Onsdag',
  'Torsdag',
  'Fredag',
  'Lördag',
  'Söndag',
] as const;

/** Monday 00:00 in the user's local time zone. */
export function startOfWeek(date: Date): Date {
  const start = startOfLocalDay(date);
  const offset = (start.getDay() + 6) % 7;
  start.setDate(start.getDate() - offset);
  return start;
}

export function addWeeks(date: Date, weeks: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + weeks * 7);
  return next;
}

/** ISO-8601 week number (week 1 is the week containing the first Thursday). */
export function isoWeekNumber(date: Date): number {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil(((d.getTime() - yearStart.getTime()) / DAY_MS + 1) / 7);
}

export function isoWeekYear(date: Date): number {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  return d.getUTCFullYear();
}

export function localDayKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function dayKeyFromIso(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : localDayKey(date);
}

export function sameLocalDay(a: Date, b: Date): boolean {
  return localDayKey(a) === localDayKey(b);
}

export interface WeekWindow {
  from: string;
  to: string;
  weekStart: Date;
}

/** Window of `weeks` whole weeks: Monday 00:00 → Monday 00:00, both local. */
export function weekWindow(
  weekStart: Date,
  weeks: number = VISIBLE_WEEKS,
): WeekWindow {
  const start = startOfWeek(weekStart);
  return {
    from: start.toISOString(),
    to: addWeeks(start, Math.max(1, weeks)).toISOString(),
    weekStart: start,
  };
}

export function defaultWeekWindow(
  now: Date = new Date(),
  weeks: number = VISIBLE_WEEKS,
): WeekWindow {
  const currentWeek = startOfWeek(now);
  // Keep today near the middle of the visible span.
  return weekWindow(addWeeks(currentWeek, -Math.floor((weeks - 1) / 2)), weeks);
}

/** Initial long scroll range: one year back and a quarter forward. */
export function initialCalendarRange(now: Date = new Date()): { from: string; to: string } {
  const currentWeek = startOfWeek(now);
  return {
    from: addWeeks(currentWeek, -CALENDAR_WEEKS_BACK).toISOString(),
    to: addWeeks(currentWeek, CALENDAR_WEEKS_FORWARD).toISOString(),
  };
}

/** Recenter the scrollable calendar around a requested window. */
export function calendarRangeAroundWeek(
  weekStart: Date,
  weeks: number = VISIBLE_WEEKS,
): { from: string; to: string } {
  const start = startOfWeek(weekStart);
  return {
    from: addWeeks(start, -CALENDAR_WEEKS_BACK).toISOString(),
    to: addWeeks(start, Math.max(1, weeks) + CALENDAR_WEEKS_FORWARD).toISOString(),
  };
}

export function weeksBetween(rangeFromIso: string, weekStartIso: string): number {
  const from = startOfWeek(new Date(rangeFromIso));
  const to = startOfWeek(new Date(weekStartIso));
  return Math.round((to.getTime() - from.getTime()) / (DAY_MS * 7));
}

export interface CalendarWeek {
  start: Date;
  days: Date[];
  weekNumber: number;
  weekYear: number;
}

export function buildCalendarWeeks(range: { from: string; to: string }): CalendarWeek[] {
  const from = startOfWeek(new Date(range.from));
  const end = startOfWeek(new Date(range.to));
  const weeks: CalendarWeek[] = [];
  let cursor = new Date(from);
  while (cursor < end) {
    const days = Array.from({ length: 7 }, (_, index) => addDays(cursor, index));
    const thursday = days[3] ?? cursor;
    weeks.push({
      start: new Date(cursor),
      days,
      weekNumber: isoWeekNumber(thursday),
      weekYear: isoWeekYear(thursday),
    });
    cursor = addDays(cursor, 7);
  }
  return weeks;
}

export function monthShort(date: Date): string {
  return new Intl.DateTimeFormat('sv-SE', { month: 'short' })
    .format(date)
    .replace('.', '')
    .toUpperCase();
}

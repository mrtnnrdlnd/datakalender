import { describe, expect, it } from 'vitest';
import {
  VISIBLE_WEEKS,
  buildCalendarWeeks,
  calendarRangeAroundWeek,
  defaultWeekWindow,
  initialCalendarRange,
  isoWeekNumber,
  isoWeekYear,
  localDayKey,
  monthShort,
  startOfWeek,
  weekWindow,
  weeksBetween,
} from './calendar';

describe('calendar weeks', () => {
  it('starts weeks on Monday', () => {
    const wednesday = new Date(2026, 10, 11, 15, 30);
    const start = startOfWeek(wednesday);
    expect(start.getFullYear()).toBe(2026);
    expect(start.getMonth()).toBe(10);
    expect(start.getDate()).toBe(9);
    expect(start.getHours()).toBe(0);
  });

  it('calculates ISO week numbers and years', () => {
    expect(isoWeekNumber(new Date(2026, 10, 9))).toBe(46);
    expect(isoWeekNumber(new Date(2026, 0, 1))).toBe(1);
    expect(isoWeekNumber(new Date(2027, 0, 1))).toBe(53);
    expect(isoWeekYear(new Date(2027, 0, 1))).toBe(2026);
  });

  it('builds a six-week window aligned to Mondays with today in the third column', () => {
    const window = defaultWeekWindow(new Date(2026, 10, 11));
    expect(window.from).toBe(new Date(2026, 9, 26).toISOString());
    expect(window.to).toBe(new Date(2026, 11, 7).toISOString());
    expect(weeksBetween(window.from, window.to)).toBe(VISIBLE_WEEKS);
    expect(isoWeekNumber(new Date(2026, 10, 11))).toBe(46);
    expect(isoWeekNumber(new Date(2026, 9, 26))).toBe(44);
  });

  it('creates a long scroll range around the current week', () => {
    const range = initialCalendarRange(new Date(2026, 10, 11));
    const weeks = buildCalendarWeeks(range);
    expect(weeks.length).toBe(52 + 13);
    expect(weeks[0]?.start.getDay()).toBe(1);
    expect(weeks.at(-1)?.start.getDay()).toBe(1);
    expect(weeks[0]?.weekNumber).toBe(isoWeekNumber(weeks[0]?.days[3] ?? new Date()));
  });

  it('recenters around an arbitrary week', () => {
    const range = calendarRangeAroundWeek(new Date(2024, 0, 1));
    const weeks = buildCalendarWeeks(range);
    expect(weeks.length).toBe(52 + 13 + VISIBLE_WEEKS);
    expect(weeksBetween(range.from, new Date(2024, 0, 1).toISOString())).toBe(52);
  });

  it('formats local day keys and month labels', () => {
    const date = new Date(2026, 10, 9, 23, 15);
    expect(localDayKey(date)).toBe('2026-11-09');
    expect(monthShort(date)).toBe('NOV');
    expect(weekWindow(date).from).toBe(new Date(2026, 10, 9).toISOString());
  });
});

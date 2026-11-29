import { describe, expect, it } from 'vitest';
import {
  MAX_CALENDAR_WEEKS,
  MAX_VISIBLE_WEEKS,
  MIN_CALENDAR_WEEKS,
  VISIBLE_WEEKS,
  buildCalendarWeeks,
  calendarRangeAroundWeek,
  defaultWeekWindow,
  effectiveWeeks,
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

  it('builds a 16-week window with today near the middle', () => {
    const window = defaultWeekWindow(new Date(2026, 10, 11));
    expect(window.from).toBe(new Date(2026, 8, 21).toISOString());
    expect(window.to).toBe(new Date(2027, 0, 11).toISOString());
    expect(weeksBetween(window.from, window.to)).toBe(VISIBLE_WEEKS);
    expect(isoWeekNumber(new Date(2026, 10, 11))).toBe(46);
    expect(isoWeekNumber(new Date(2026, 8, 21))).toBe(39);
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

describe('day cube zoom', () => {
  it('turns the zoom factor into a week count around the auto-fit', () => {
    expect(effectiveWeeks(16, 0.5)).toBe(MAX_CALENDAR_WEEKS);
    expect(effectiveWeeks(16, 1)).toBe(MAX_VISIBLE_WEEKS);
    expect(effectiveWeeks(16, 2)).toBe(8);
    expect(effectiveWeeks(16, 2.5)).toBe(6);
  });

  it('clamps to the supported zoom range on small and large viewports', () => {
    expect(effectiveWeeks(4, 2.5)).toBe(MIN_CALENDAR_WEEKS);
    expect(effectiveWeeks(4, 0.5)).toBe(8);
    expect(effectiveWeeks(16, 10)).toBe(MIN_CALENDAR_WEEKS);
    expect(effectiveWeeks(32, 0.5)).toBe(MAX_CALENDAR_WEEKS);
  });

  it('builds windows with the requested number of weeks', () => {
    const start = new Date(2026, 10, 9);
    const window = weekWindow(start, 32);
    expect(weeksBetween(window.from, window.to)).toBe(32);
    expect(calendarRangeAroundWeek(start, 32).to).toBe(
      new Date(2026, 10, 9 + 32 * 7 + 13 * 7).toISOString(),
    );
  });
});

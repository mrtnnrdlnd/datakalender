import { CalendarSpec } from '../../core/schema';

/** Starten av den kolumn (vecka, dygn eller timme) som tiden tillhör. */
export function startOfColumnUtc(ms: number, columnUnit: CalendarSpec['columnUnit']): number {
  const d = new Date(ms);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth();
  const date = d.getUTCDate();

  switch (columnUnit) {
    case 'hour':
      return Date.UTC(year, month, date, d.getUTCHours());
    case 'day':
      return Date.UTC(year, month, date);
    case 'week':
    default: {
      const weekday = (d.getUTCDay() + 6) % 7;
      return Date.UTC(year, month, date - weekday);
    }
  }
}

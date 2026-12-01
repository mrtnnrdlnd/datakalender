export const MS_PER_HOUR = 3_600_000;
export const MS_PER_DAY = 86_400_000;

/**
 * Gör om agentens datumindata till full ISO 8601.
 * - "2026-01-01" tolkas som midnatt UTC (kalenderns dygnsceller är UTC-baserade)
 * - "2026-01-01T08:30" utan offset tolkas som UTC
 * - full ISO med offset normaliseras till UTC
 */
export function normalizeDateTimeInput(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) throw new Error('Tiden saknas.');

  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return `${trimmed}T00:00:00.000Z`;
  }

  const naive = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?)$/.exec(trimmed);
  if (naive) {
    const date = new Date(`${naive[1]}T${naive[2]}Z`);
    if (Number.isNaN(date.getTime())) {
      throw new Error(`"${value}" är inte ett giltigt datum.`);
    }
    return date.toISOString();
  }

  const date = new Date(trimmed);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`"${value}" är inte ett giltigt datum. Använd ISO 8601 eller YYYY-MM-DD.`);
  }
  return date.toISOString();
}

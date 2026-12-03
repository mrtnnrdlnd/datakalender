import type { Atom, CalendarColumnUnit, ColumnSpanUnit } from './schema';
import { MS_PER_HOUR } from './datetime';

/** Start och slut för en ny händelse, i epoch-millisekunder. */
export interface EventDraft {
  startMs: number;
  endMs: number;
  /** Sätts när en befintlig post redigeras i stället för att en ny skapas. */
  atom?: Atom;
}

/** Flera poster i samma kalendercell, med cellens tidsintervall. */
export interface CellSelection {
  atoms: Atom[];
  startMs: number;
  endMs: number;
}

/**
 * Standardtid när man klickar på en kalendercell:
 * - vecka/dygn: 09:00–10:00 lokal tid på cellens datum
 * - timme: den klickade timmen
 * Cellens etikett ritas i UTC, så datumet/dygnstimmen läses ur UTC-delarna.
 */
export function defaultEventRange(
  cellStartMs: number,
  columnUnit: CalendarColumnUnit | ColumnSpanUnit
): EventDraft {
  const cell = new Date(cellStartMs);
  const start =
    columnUnit === 'hour'
      ? new Date(
          cell.getUTCFullYear(),
          cell.getUTCMonth(),
          cell.getUTCDate(),
          cell.getUTCHours(),
          0,
          0,
          0
        )
      : columnUnit === 'minute' || columnUnit === 'second'
        ? new Date(
            cell.getUTCFullYear(),
            cell.getUTCMonth(),
            cell.getUTCDate(),
            cell.getUTCHours(),
            cell.getUTCMinutes(),
            cell.getUTCSeconds(),
            0
          )
        : new Date(cell.getUTCFullYear(), cell.getUTCMonth(), cell.getUTCDate(), 9, 0, 0, 0);

  return { startMs: start.getTime(), endMs: start.getTime() + MS_PER_HOUR };
}

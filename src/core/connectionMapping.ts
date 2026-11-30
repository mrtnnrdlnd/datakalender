import { Atom, AtomSchema, ConnectionLayout, DataConnection } from './schema';
import { pickPath } from './externalData';

/** Tolkning av tidsfältet i en kopplings poster; null när värdet inte går att läsa. */
export function parseConnectionTime(
  value: unknown,
  format: DataConnection['timeFormat']
): number | null {
  if (format === 'epoch_s' || format === 'epoch_ms') {
    const num =
      typeof value === 'number'
        ? value
        : typeof value === 'string' && value.trim() !== ''
          ? Number(value)
          : NaN;
    if (!Number.isFinite(num)) return null;
    return format === 'epoch_s' ? num * 1000 : num;
  }

  if (typeof value !== 'string' || value.trim() === '') return null;
  // Datum utan klockslag tolkas som lokal midnatt, så dygnsrader hamnar rätt i
  // användarens tidszon i stället för att förskjutas av UTC.
  const ms =
    format === 'date' ? Date.parse(`${value.trim()}T00:00:00`) : Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

/** Numeriska värden; tomma strängar, null och text räknas inte som noll. */
function toNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const num = Number(value);
    return Number.isFinite(num) ? num : null;
  }
  return null;
}

/** Zippar parallella arrayer, t.ex. Open-Meteos { time: [...], temperature_2m: [...] }. */
export function rowsFromColumns(value: unknown): Record<string, unknown>[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];

  const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) =>
    Array.isArray(v)
  );
  if (entries.length === 0) return [];

  const length = Math.min(...entries.map(([, v]) => (v as unknown[]).length));
  const rows: Record<string, unknown>[] = [];
  for (let i = 0; i < length; i++) {
    const row: Record<string, unknown> = {};
    for (const [key, v] of entries) row[key] = (v as unknown[])[i];
    rows.push(row);
  }
  return rows;
}

/** Gör om svaret till poster enligt kopplingens layout. */
export function rowsFromPayload(layout: ConnectionLayout, payload: unknown): unknown[] {
  if (layout === 'columns') return rowsFromColumns(payload);
  if (Array.isArray(payload)) return payload;
  return payload === undefined || payload === null ? [] : [payload];
}

/**
 * Mappar API-poster till Atom-rader. Id:t är deterministiskt per koppling och
 * tidpunkt, så en ny hämtning uppdaterar samma rader i stället för att dubbla dem.
 */
export function mapRowsToAtoms(
  connection: DataConnection,
  rows: unknown[],
  updatedAt: string = new Date().toISOString()
): Atom[] {
  const byId = new Map<string, Atom>();

  for (const row of rows) {
    const timeValue = pickPath(row, connection.timeField);
    const startMs = parseConnectionTime(timeValue, connection.timeFormat);
    if (startMs === null) continue;

    const values: Record<string, number> = {};
    for (const [field, metric] of Object.entries(connection.valueFields)) {
      const num = toNumber(pickPath(row, field));
      if (num !== null) values[metric] = num;
    }
    if (Object.keys(values).length === 0) continue;

    const start = new Date(startMs).toISOString();
    const atom = AtomSchema.parse({
      id: `${connection.id}:${start}`,
      stream: connection.stream,
      start,
      tz: connection.tz,
      values,
      tags: { ...connection.tags, source: connection.id },
      updated_at: updatedAt,
    });

    byId.set(atom.id, atom);
  }

  return [...byId.values()];
}

/** En rad läst ur active_atoms, redo att mjukraderas. */
export interface StoredAtomRow {
  id: string;
  stream: string;
  start: string;
  tz: string;
  values: string;
  tags: string;
  note: string | null;
}

/** Bygger en tombstone: samma post igen, men med deleted_at satt. */
export function buildTombstoneAtom(row: StoredAtomRow, deletedAt: string): Atom {
  return AtomSchema.parse({
    id: row.id,
    stream: row.stream,
    start: row.start,
    tz: row.tz || 'Europe/Stockholm',
    values: parseJsonObject(row.values),
    tags: parseJsonObject(row.tags),
    note: row.note ?? undefined,
    updated_at: deletedAt,
    deleted_at: deletedAt,
  });
}

function parseJsonObject(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

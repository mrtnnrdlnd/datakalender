import { Atom, AtomSchema } from './schema';

/** En rad i formulärets mätvärdeslista. */
export interface MetricRow {
  id: string;
  key: string;
  value: string;
}

export type MetricParseResult =
  | { ok: true; values: Record<string, number> }
  | { ok: false; error: string };

/** Tolkar mätvärdesrader; helt tomma rader ignoreras. */
export function parseMetricRows(rows: MetricRow[]): MetricParseResult {
  const values: Record<string, number> = {};

  for (const row of rows) {
    const key = row.key.trim();
    const raw = row.value.trim();
    if (!key && !raw) continue;
    if (!key) return { ok: false, error: 'Ge mätvärdet ett namn.' };
    if (!raw) return { ok: false, error: `Ange ett värde för "${key}".` };

    const value = Number(raw.replace(',', '.'));
    if (!Number.isFinite(value)) {
      return { ok: false, error: `"${raw}" är inte ett tal.` };
    }
    if (Object.prototype.hasOwnProperty.call(values, key)) {
      return { ok: false, error: `Mätvärdet "${key}" finns flera gånger.` };
    }
    values[key] = value;
  }

  return { ok: true, values };
}

/**
 * Bygger atomen som skrivs. Vid redigering behålls id, taggar och tidszon, och
 * `updated_at` får en ny tid så att DuckDB-vyn väljer den nya raden.
 */
/** Mjuk radering: samma post med deleted_at satt, så DuckDB-vyn filtrerar bort den. */
export function deleteEventAtom(atom: Atom, now: string): Atom {
  return AtomSchema.parse({
    ...atom,
    updated_at: now,
    deleted_at: now,
  });
}

export function composeEventAtom(options: {
  existing?: Atom;
  id: string;
  stream: string;
  title: string;
  startMs: number;
  endMs: number | null;
  tz: string;
  values: Record<string, number>;
  now?: string;
}): Atom {
  return AtomSchema.parse({
    ...(options.existing ?? {}),
    id: options.existing?.id ?? options.id,
    stream: options.stream,
    start: new Date(options.startMs).toISOString(),
    end: options.endMs !== null ? new Date(options.endMs).toISOString() : null,
    tz: options.existing?.tz ?? options.tz,
    values: options.values,
    tags: options.existing?.tags ?? {},
    note: options.title.trim() || undefined,
    updated_at: options.now ?? new Date().toISOString(),
    deleted_at: null,
  });
}

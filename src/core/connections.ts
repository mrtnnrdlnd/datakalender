import { get, set } from 'idb-keyval';
import { Atom, DataConnection, DataConnectionSchema, SaveConnectionInput } from './schema';
import { appendAtoms } from './storage';
import { queryStoredAtomRows, refreshDb } from './db';
import { fetchExternalData, fetchExternalText } from './externalData';
import { errorMessage, logWarning } from './log';
import {
  buildTombstoneAtom,
  mapRowsToAtoms,
  rowsFromPayload,
  StoredAtomRow,
} from './connectionMapping';
import { mapIcsEventsToAtoms, parseIcsEvents } from './ics';

const CONNECTIONS_KEY = 'datakalender_connections_v1';

export interface ConnectionRunResult {
  ok: boolean;
  id: string;
  count?: number;
  /** Poster som mjukraderades för att de inte längre finns i källan. */
  removed?: number;
  message?: string;
}

export interface ConnectionRefreshSummary {
  ran: number;
  written: number;
}

export async function getConnections(): Promise<DataConnection[]> {
  const stored = await get<unknown>(CONNECTIONS_KEY);
  if (!Array.isArray(stored)) return [];

  return stored.flatMap((entry) => {
    const parsed = DataConnectionSchema.safeParse(entry);
    return parsed.success ? [parsed.data] : [];
  });
}

async function writeConnections(connections: DataConnection[]): Promise<void> {
  await set(
    CONNECTIONS_KEY,
    [...connections].sort((a, b) => a.name.localeCompare(b.name, 'sv'))
  );
}

/** Id från visningsnamnet: "Stockholm väder" → "stockholm-vader". */
export function slugifyConnectionId(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[åä]/g, 'a')
    .replace(/ö/g, 'o')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'koppling';
}

function uniqueId(base: string, connections: DataConnection[]): string {
  if (!connections.some((c) => c.id === base)) return base;
  let suffix = 2;
  while (connections.some((c) => c.id === `${base}-${suffix}`)) suffix += 1;
  return `${base}-${suffix}`;
}

/**
 * Skapar eller uppdaterar en koppling. Runtime-fälten (senaste körning och fel)
 * behålls när en befintlig koppling uppdateras.
 */
export async function upsertConnection(input: SaveConnectionInput): Promise<DataConnection> {
  const connections = await getConnections();
  const existing = input.id ? connections.find((c) => c.id === input.id) : undefined;
  const id = existing?.id ?? uniqueId(input.id ?? slugifyConnectionId(input.name), connections);

  const next = DataConnectionSchema.parse({
    ...input,
    id,
    lastRunAt: existing?.lastRunAt,
    lastError: existing?.lastError,
    lastCount: existing?.lastCount,
  });

  await writeConnections([...connections.filter((c) => c.id !== id), next]);
  return next;
}

export async function deleteConnection(id: string): Promise<boolean> {
  const connections = await getConnections();
  const remaining = connections.filter((c) => c.id !== id);
  await writeConnections(remaining);
  return remaining.length !== connections.length;
}

export async function setConnectionEnabled(id: string, enabled: boolean): Promise<void> {
  const connections = await getConnections();
  await writeConnections(connections.map((c) => (c.id === id ? { ...c, enabled } : c)));
}

async function updateConnectionState(
  id: string,
  patch: Partial<Pick<DataConnection, 'lastRunAt' | 'lastError' | 'lastCount'>>
): Promise<void> {
  const connections = await getConnections();
  await writeConnections(connections.map((c) => (c.id === id ? { ...c, ...patch } : c)));
}

/**
 * Kör en koppling: hämtar API:et eller kalendern, mappar till Atom-rader och
 * skriver dem. Rader med samma id uppdateras, så upprepade körningar dubblar
 * inte data.
 */
export async function runConnection(
  connection: DataConnection,
  limit = 1000
): Promise<ConnectionRunResult> {
  const nowIso = new Date().toISOString();
  const loaded =
    connection.kind === 'ics'
      ? await loadCalendarAtoms(connection, limit, nowIso)
      : await loadJsonAtoms(connection, limit, nowIso);

  if (!loaded.ok) {
    await updateConnectionState(connection.id, {
      lastRunAt: nowIso,
      lastError: loaded.message,
    });
    return { ok: false, id: connection.id, message: loaded.message };
  }

  const keep = new Set(loaded.atoms.map((atom) => atom.id));
  const staleRows =
    !connection.reconcile || loaded.truncated ? [] : await findStaleRows(connection, keep);
  const tombstones: Atom[] = [];
  for (const row of staleRows) {
    try {
      tombstones.push(buildTombstoneAtom(row, nowIso));
    } catch (error) {
      // En rad som inte går att återskapa får ligga kvar hellre än att stoppa körningen.
      logWarning(
        `Kunde inte mjukradera posten ${row.id} som kopplingen ${connection.id} skrivit`,
        error
      );
    }
  }

  await appendAtoms([...loaded.atoms, ...tombstones]);
  await refreshDb();
  await updateConnectionState(connection.id, {
    lastRunAt: nowIso,
    lastCount: loaded.atoms.length,
    lastError: undefined,
  });

  return {
    ok: true,
    id: connection.id,
    count: loaded.atoms.length,
    removed: tombstones.length,
  };
}

type LoadedAtoms =
  { ok: true; atoms: Atom[]; truncated?: boolean } | { ok: false; message: string };

/**
 * Poster som kopplingen skrev vid ett tidigare tillfälle men som inte finns i
 * den senaste hämtningen. Slås upp via källtaggen i active_atoms.
 */
async function findStaleRows(
  connection: DataConnection,
  keep: Set<string>
): Promise<StoredAtomRow[]> {
  try {
    const rows = await queryStoredAtomRows({
      stream: connection.stream,
      tags: { source: connection.id },
    });

    return rows.filter((row) => !keep.has(row.id));
  } catch (error) {
    // Avstämningen är en bonus; en trasig fråga ska inte stoppa hämtningen.
    logWarning(`Avstämningen för kopplingen ${connection.id} hoppades över`, error);
    return [];
  }
}

async function loadJsonAtoms(
  connection: DataConnection,
  limit: number,
  nowIso: string
): Promise<LoadedAtoms> {
  const response = await fetchExternalData({
    url: connection.url,
    headers: connection.headers,
    path: connection.path,
    limit,
  });

  if (!response.ok) {
    return { ok: false, message: withHint(response.error, response.hint) };
  }

  if (response.format !== 'json' || response.preview === undefined) {
    return {
      ok: false,
      message: 'Svaret var inte JSON — kopplingen kräver ett API som svarar med JSON.',
    };
  }

  const rows = rowsFromPayload(connection.layout, response.preview);
  const atoms = mapRowsToAtoms(connection, rows.slice(0, limit), nowIso);

  if (atoms.length === 0) {
    return {
      ok: false,
      message:
        'Inga rader med både tid och numeriska värden hittades — kontrollera layout, path, timeField och valueFields.',
    };
  }

  return { ok: true, atoms, truncated: rows.length > limit || response.truncated === true };
}

async function loadCalendarAtoms(
  connection: DataConnection,
  limit: number,
  nowIso: string
): Promise<LoadedAtoms> {
  const response = await fetchExternalText({
    url: connection.url,
    headers: connection.headers,
  });

  if (!response.ok) {
    return { ok: false, message: withHint(response.error, response.hint) };
  }

  const events = parseIcsEvents(response.text, { tz: connection.tz });
  const atoms = mapIcsEventsToAtoms(connection, events, nowIso);

  if (atoms.length === 0) {
    return {
      ok: false,
      message:
        'Inga VEVENT-händelser hittades — kontrollera att URL:en pekar på en ICS-kalender (webcal:// byts automatiskt till https://).',
    };
  }

  return { ok: true, atoms: atoms.slice(0, limit), truncated: atoms.length > limit };
}

function withHint(error: string, hint?: string): string {
  return hint ? `${error}\n${hint}` : error;
}

/**
 * Kör alla aktiva kopplingar vars intervall har passerat. Anropas med jämna
 * mellanrum medan appen är öppen, så data hålls färsk utan agenten.
 */
export async function refreshDueConnections(
  now: number = Date.now()
): Promise<ConnectionRefreshSummary> {
  const connections = await getConnections();
  let ran = 0;
  let written = 0;

  for (const connection of connections) {
    if (!connection.enabled || connection.intervalMinutes <= 0) continue;

    const last = connection.lastRunAt ? Date.parse(connection.lastRunAt) : NaN;
    const due = Number.isNaN(last) || now - last >= connection.intervalMinutes * 60_000;
    if (!due) continue;

    ran += 1;
    try {
      const result = await runConnection(connection);
      if (result.ok) written += result.count ?? 0;
    } catch (error) {
      // En trasig koppling ska inte stoppa de övriga. Felet sparas på kopplingen så att det syns i
      // inställningarna, och den väntar till nästa intervall i stället för att köras om varje minut.
      logWarning(`Kopplingen ${connection.id} misslyckades`, error);
      await updateConnectionState(connection.id, {
        lastRunAt: new Date(now).toISOString(),
        lastError: errorMessage(error, 'Körningen misslyckades'),
      }).catch((stateError: unknown) =>
        logWarning(`Kunde inte spara felet på kopplingen ${connection.id}`, stateError)
      );
    }
  }

  return { ran, written };
}

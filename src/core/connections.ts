import { get, set } from 'idb-keyval';
import {
  DataConnection,
  DataConnectionSchema,
  SaveConnectionInput,
} from './schema';
import { appendAtoms } from './storage';
import { refreshDb } from './db';
import { fetchExternalData } from './externalData';
import { mapRowsToAtoms, rowsFromPayload } from './connectionMapping';

const CONNECTIONS_KEY = 'datakalender_connections_v1';

export interface ConnectionRunResult {
  ok: boolean;
  id: string;
  count?: number;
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
  await writeConnections(
    connections.map((c) => (c.id === id ? { ...c, ...patch } : c))
  );
}

/**
 * Kör en koppling: hämtar API:et, mappar posterna till Atom-rader och skriver
 * dem. Rader med samma id uppdateras, så upprepade körningar dubblar inte data.
 */
export async function runConnection(
  connection: DataConnection,
  limit = 1000
): Promise<ConnectionRunResult> {
  const response = await fetchExternalData({
    url: connection.url,
    headers: connection.headers,
    path: connection.path,
    limit,
  });
  const nowIso = new Date().toISOString();

  if (!response.ok) {
    await updateConnectionState(connection.id, {
      lastRunAt: nowIso,
      lastError: response.error,
    });
    return { ok: false, id: connection.id, message: response.error };
  }

  if (response.format !== 'json' || response.preview === undefined) {
    const message = 'Svaret var inte JSON — kopplingen kräver ett API som svarar med JSON.';
    await updateConnectionState(connection.id, { lastRunAt: nowIso, lastError: message });
    return { ok: false, id: connection.id, message };
  }

  const rows = rowsFromPayload(connection.layout, response.preview).slice(0, limit);
  const atoms = mapRowsToAtoms(connection, rows, nowIso);

  if (atoms.length === 0) {
    const message =
      'Inga rader med både tid och numeriska värden hittades — kontrollera layout, path, timeField och valueFields.';
    await updateConnectionState(connection.id, { lastRunAt: nowIso, lastError: message });
    return { ok: false, id: connection.id, message };
  }

  await appendAtoms(atoms);
  await refreshDb();
  await updateConnectionState(connection.id, {
    lastRunAt: nowIso,
    lastCount: atoms.length,
    lastError: undefined,
  });

  return { ok: true, id: connection.id, count: atoms.length };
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
    } catch {
      // En trasig koppling ska inte stoppa de övriga.
    }
  }

  return { ran, written };
}

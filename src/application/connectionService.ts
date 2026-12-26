import {
  Atom,
  DataConnection,
  DataConnectionSchema,
  SaveConnectionInput,
} from '../domain';
import type {
  ConnectionStorePort,
  HttpClientPort,
  LockPort,
  PartitionStoragePort,
  QueryEnginePort,
  StoredAtomRow,
} from '../ports';
import type { ConnectorRegistry } from '../plugins/connectors';
import { buildTombstoneAtom } from '../core/connectionMapping';
import { errorMessage, logWarning } from '../core/log';

const CONNECTIONS_REFRESH_LOCK = 'datakalender-connections-refresh';
const CONNECTIONS_STATE_LOCK = 'datakalender-connections-state';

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

export interface ConnectionServiceDeps {
  connectionStore: ConnectionStorePort;
  storage: PartitionStoragePort;
  queryEngine: QueryEnginePort;
  http: HttpClientPort;
  lock: LockPort;
  connectorRegistry: ConnectorRegistry;
}

export interface ConnectionService {
  list(): Promise<DataConnection[]>;
  upsert(input: SaveConnectionInput): Promise<DataConnection>;
  delete(id: string): Promise<boolean>;
  setEnabled(id: string, enabled: boolean): Promise<void>;
  run(connection: DataConnection, limit?: number): Promise<ConnectionRunResult>;
  refreshDue(now?: number): Promise<ConnectionRefreshSummary>;
}

/**
 * Hanterar datakopplingar via `ConnectorRegistry` och skyddar både statusuppdateringar och
 * schemalagda bakgrundskörningar över flera webbläsarflikar med `LockPort`.
 */
export function createConnectionService(deps: ConnectionServiceDeps): ConnectionService {
  async function updateState(
    id: string,
    patch: Partial<Pick<DataConnection, 'lastRunAt' | 'lastError' | 'lastCount'>>
  ): Promise<void> {
    await deps.lock.withLock(CONNECTIONS_STATE_LOCK, async () => {
      const connections = await deps.connectionStore.getConnections();
      await deps.connectionStore.saveConnections(
        connections.map((c) => (c.id === id ? { ...c, ...patch } : c))
      );
    });
  }

  async function findStaleRows(
    connection: DataConnection,
    keep: Set<string>
  ): Promise<StoredAtomRow[]> {
    try {
      const rows = await deps.queryEngine.queryStoredAtomRows({
        stream: connection.stream,
        tags: { source: connection.id },
      });
      return rows.filter((row) => !keep.has(row.id));
    } catch (error) {
      logWarning(`Avstämningen för kopplingen ${connection.id} hoppades över`, error);
      return [];
    }
  }

  const service: ConnectionService = {
    list: () => deps.connectionStore.getConnections(),

    upsert(input: SaveConnectionInput): Promise<DataConnection> {
      return deps.lock.withLock(CONNECTIONS_STATE_LOCK, async () => {
        const connections = await deps.connectionStore.getConnections();
        const existing = input.id ? connections.find((c) => c.id === input.id) : undefined;
        const id =
          existing?.id ?? uniqueId(input.id ?? slugifyConnectionId(input.name), connections);

        const next = DataConnectionSchema.parse({
          ...input,
          id,
          lastRunAt: existing?.lastRunAt,
          lastError: existing?.lastError,
          lastCount: existing?.lastCount,
        });

        await deps.connectionStore.saveConnections([
          ...connections.filter((c) => c.id !== id),
          next,
        ]);
        return next;
      });
    },

    delete(id: string): Promise<boolean> {
      return deps.lock.withLock(CONNECTIONS_STATE_LOCK, async () => {
        const connections = await deps.connectionStore.getConnections();
        const remaining = connections.filter((c) => c.id !== id);
        await deps.connectionStore.saveConnections(remaining);
        return remaining.length !== connections.length;
      });
    },

    setEnabled(id: string, enabled: boolean): Promise<void> {
      return deps.lock.withLock(CONNECTIONS_STATE_LOCK, async () => {
        const connections = await deps.connectionStore.getConnections();
        await deps.connectionStore.saveConnections(
          connections.map((c) => (c.id === id ? { ...c, enabled } : c))
        );
      });
    },

    async run(connection: DataConnection, limit = 1000): Promise<ConnectionRunResult> {
      const nowIso = new Date().toISOString();
      const plugin = deps.connectorRegistry.require(connection.kind);
      const loaded = await plugin.load(connection, { http: deps.http, limit, nowIso });

      if (!loaded.ok) {
        await updateState(connection.id, {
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
          logWarning(
            `Kunde inte mjukradera posten ${row.id} som kopplingen ${connection.id} skrivit`,
            error
          );
        }
      }

      const writtenPaths = await deps.storage.appendAtoms([...loaded.atoms, ...tombstones]);
      if (writtenPaths.length > 0) {
        await deps.queryEngine.syncPartitions(writtenPaths);
      }

      await updateState(connection.id, {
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
    },

    refreshDue(now: number = Date.now()): Promise<ConnectionRefreshSummary> {
      // Fliklås hindrar att två öppna flikar hämtar samma koppling samtidigt.
      return deps.lock.withLock(CONNECTIONS_REFRESH_LOCK, async () => {
        const connections = await deps.connectionStore.getConnections();
        let ran = 0;
        let written = 0;

        for (const connection of connections) {
          if (!connection.enabled || connection.intervalMinutes <= 0) continue;

          const last = connection.lastRunAt ? Date.parse(connection.lastRunAt) : NaN;
          const due = Number.isNaN(last) || now - last >= connection.intervalMinutes * 60_000;
          if (!due) continue;

          ran += 1;
          try {
            const result = await service.run(connection);
            if (result.ok) written += result.count ?? 0;
          } catch (error) {
            logWarning(`Kopplingen ${connection.id} misslyckades`, error);
            await updateState(connection.id, {
              lastRunAt: new Date(now).toISOString(),
              lastError: errorMessage(error, 'Körningen misslyckades'),
            }).catch((stateError: unknown) =>
              logWarning(`Kunde inte spara felet på kopplingen ${connection.id}`, stateError)
            );
          }
        }

        return { ran, written };
      });
    },
  };

  return service;
}

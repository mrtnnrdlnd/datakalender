import { describe, expect, it, vi } from 'vitest';
import { AtomSchema, DataConnectionSchema, type DataConnection } from '../../domain';
import type {
  ConnectionStorePort,
  HttpClientPort,
  LockPort,
  PartitionStoragePort,
  QueryEnginePort,
} from '../../ports';
import { createPluginRegistry } from '../../plugins/registry';
import type { ConnectorPlugin } from '../../plugins/connectors';
import { createConnectionService } from '../connectionService';

describe('ConnectionService (plugin-delegering + fliklås)', () => {
  it('delegerar körning till registrerat connector-plugin och synkar ändrade partitioner inkrementellt', async () => {
    let savedConnections: DataConnection[] = [
      DataConnectionSchema.parse({
        id: 'weather',
        name: 'Väder',
        kind: 'json',
        url: 'https://example.com/weather.json',
        stream: 'weather',
        intervalMinutes: 60,
        enabled: true,
        reconcile: false,
      }),
    ];

    const acquiredLocks: string[] = [];
    const lock: LockPort = {
      async withLock(name, fn) {
        acquiredLocks.push(name);
        return fn();
      },
    };

    const connectionStore: ConnectionStorePort = {
      getConnections: vi.fn(async () => savedConnections),
      saveConnections: vi.fn(async (next) => {
        savedConnections = next;
      }),
    };

    const storage: PartitionStoragePort = {
      appendAtoms: vi.fn(async () => ['data/year=2026/month=05/atoms.jsonl']),
      readAllPartitions: vi.fn(async () => ({})),
      readPartition: vi.fn(async () => ''),
      writeMergedPartition: vi.fn(async () => {}),
    };

    const queryEngine = {
      syncPartitions: vi.fn(async () => true),
      queryStoredAtomRows: vi.fn(async () => []),
    } as unknown as QueryEnginePort;

    const http: HttpClientPort = {
      fetchJson: vi.fn(),
      fetchText: vi.fn(),
    };

    const connectorRegistry = createPluginRegistry<DataConnection['kind'], ConnectorPlugin>(
      'connector'
    );
    connectorRegistry.register('json', {
      kind: 'json',
      label: 'Test-JSON',
      promptGuide: 'test guide',
      load: vi.fn(async (_connection, { nowIso }) => ({
        ok: true as const,
        atoms: [
          AtomSchema.parse({
            id: 'weather:2026-05-01',
            start: '2026-05-01T12:00:00Z',
            tz: 'Europe/Stockholm',
            stream: 'weather',
            values: { temp_c: 18 },
            tags: { source: 'weather' },
            updated_at: nowIso,
          }),
        ],
        truncated: false,
      })),
    });

    const service = createConnectionService({
      connectionStore,
      storage,
      queryEngine,
      http,
      lock,
      connectorRegistry,
    });

    const summary = await service.refreshDue(Date.parse('2026-05-01T12:00:00Z'));

    expect(summary).toEqual({ ran: 1, written: 1 });
    expect(acquiredLocks).toContain('datakalender-connections-refresh');
    expect(acquiredLocks).toContain('datakalender-connections-state');
    expect(queryEngine.syncPartitions).toHaveBeenCalledWith(['data/year=2026/month=05/atoms.jsonl']);
    expect(savedConnections[0].lastCount).toBe(1);
    expect(savedConnections[0].lastError).toBeUndefined();
  });
});

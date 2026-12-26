import type { QueryEnginePort, SyncPort, SyncResult } from '../ports';

export interface SyncServiceDeps {
  syncPort: SyncPort;
  queryEngine: QueryEnginePort;
}

export interface SyncService {
  sync(commitMessage?: string): Promise<SyncResult>;
}

/** Samordnar tvåvägssynk mot fjärrlagring och inkrementell uppdatering av DuckDB. */
export function createSyncService(deps: SyncServiceDeps): SyncService {
  return {
    async sync(commitMessage?: string): Promise<SyncResult> {
      const result = await deps.syncPort.sync(commitMessage);
      if (result.changedLocalPaths.length > 0) {
        await deps.queryEngine.syncPartitions(result.changedLocalPaths);
      }
      return result;
    },
  };
}

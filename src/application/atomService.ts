import type { Atom } from '../domain';
import type { PartitionStoragePort, QueryEnginePort, StoredAtomFilter } from '../ports';
import { buildTombstoneAtom } from '../core/connectionMapping';
import { buildDemoAtoms } from '../core/demoData';

const DEMO_ATOMS: StoredAtomFilter = { idPrefix: 'demo-' };

export interface AtomServiceDeps {
  storage: PartitionStoragePort;
  queryEngine: QueryEnginePort;
}

export interface AtomService {
  init(): Promise<void>;
  loadActiveAtoms(): Promise<Atom[]>;
  syncPartitions(changedPaths?: string[]): Promise<boolean>;
  appendAtoms(atoms: Atom[]): Promise<string[]>;
  seedDemoAtoms(): Promise<string[]>;
  demoAtomCount(): Promise<number>;
  deleteDemoAtoms(): Promise<number>;
  querySql<T = Record<string, unknown>>(sql: string): Promise<T[]>;
}

/** Use cases för atomer, demodata och inkrementell uppdatering av frågemotorn. */
export function createAtomService(deps: AtomServiceDeps): AtomService {
  return {
    init: () => deps.queryEngine.init(),

    loadActiveAtoms: () => deps.queryEngine.loadActiveAtoms(),

    syncPartitions: (changedPaths) => deps.queryEngine.syncPartitions(changedPaths),

    async appendAtoms(atoms: Atom[]): Promise<string[]> {
      const paths = await deps.storage.appendAtoms(atoms);
      if (paths.length > 0) {
        await deps.queryEngine.syncPartitions(paths);
      }
      return paths;
    },

    async seedDemoAtoms(): Promise<string[]> {
      const now = new Date();
      const atoms = buildDemoAtoms(now.getUTCFullYear(), now.toISOString());
      const paths = await deps.storage.appendAtoms(atoms);
      if (paths.length > 0) {
        await deps.queryEngine.syncPartitions(paths);
      }
      return paths;
    },

    demoAtomCount: () => deps.queryEngine.countActiveAtoms(DEMO_ATOMS),

    async deleteDemoAtoms(): Promise<number> {
      const rows = await deps.queryEngine.queryStoredAtomRows(DEMO_ATOMS);
      if (rows.length === 0) return 0;

      const now = new Date().toISOString();
      const paths = await deps.storage.appendAtoms(
        rows.map((row) => buildTombstoneAtom(row, now))
      );
      await deps.queryEngine.syncPartitions(paths);
      return rows.length;
    },

    querySql: <T = Record<string, unknown>>(sql: string) => deps.queryEngine.querySql<T>(sql),
  };
}

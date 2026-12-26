import { createDuckDbQueryAdapter } from '../adapters/duckdbQueryAdapter';
import type { Atom } from '../domain';
import type { StoredAtomFilter, StoredAtomRow } from '../ports';
import { readAllPartitions } from './storage';

export type { StoredAtomFilter } from '../ports';

const engine = createDuckDbQueryAdapter({
  storage: {
    appendAtoms: async () => [],
    readPartition: async (path) => (await readAllPartitions())[path] ?? '',
    readAllPartitions,
    writeMergedPartition: async () => {},
  },
});

export function initDb(): Promise<void> {
  return engine.init();
}

export function refreshDb(): Promise<void> {
  return engine.refresh({ force: true });
}

export function syncDbPartitions(changedPaths?: string[]): Promise<boolean> {
  return engine.syncPartitions(changedPaths);
}

export function querySql<T = Record<string, unknown>>(sql: string): Promise<T[]> {
  return engine.querySql<T>(sql);
}

export function loadActiveAtoms(): Promise<Atom[]> {
  return engine.loadActiveAtoms();
}

export function queryStoredAtomRows(filter: StoredAtomFilter): Promise<StoredAtomRow[]> {
  return engine.queryStoredAtomRows(filter);
}

export function countActiveAtoms(filter: StoredAtomFilter): Promise<number> {
  return engine.countActiveAtoms(filter);
}

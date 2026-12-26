import type { AppConfig, Atom, DataConnection } from '../domain';

/** Lagring av Hive-partitionerade JSONL-filer (OPFS med IndexedDB-fallback eller minne i test). */
export interface PartitionStoragePort {
  appendAtoms(atoms: Atom[]): Promise<string[]>;
  readPartition(path: string): Promise<string>;
  readAllPartitions(): Promise<Record<string, string>>;
  writeMergedPartition(path: string, merged: string): Promise<void>;
}

/** Lagring av applikationskonfiguration (BYOK-nycklar, GitHub-inställningar). */
export interface ConfigStorePort {
  getConfig(): Promise<AppConfig | undefined>;
  saveConfig(cfg: AppConfig): Promise<void>;
}

/** Lagring av sparade datakopplingar. */
export interface ConnectionStorePort {
  getConnections(): Promise<DataConnection[]>;
  saveConnections(connections: DataConnection[]): Promise<void>;
}

/** Cache för synkade filers SHA-hashar (används av fjärrsynk-adaptrar). */
export interface ShaCachePort {
  getShas(): Promise<Record<string, string>>;
  saveShas(shas: Record<string, string>): Promise<void>;
}

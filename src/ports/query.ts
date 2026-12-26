import type { Atom } from '../domain';

/** Urval av lagrade rader. Alla angivna villkor måste stämma. */
export interface StoredAtomFilter {
  /** Id som börjar med texten. */
  idPrefix?: string;
  stream?: string;
  /** Nyckel i `tags` med exakt värde, t.ex. `{ source: 'koppling-1' }`. */
  tags?: Record<string, string>;
}

/** En rad läst ur active_atoms, redo att mjukraderas som tombstone. */
export interface StoredAtomRow {
  id: string;
  stream: string;
  start: string;
  tz: string;
  values: string;
  tags: string;
  note: string | null;
}

export interface RefreshOptions {
  /** Tvinga full omskrivning av alla registrerade filer även om innehållet är oförändrat. */
  force?: boolean;
}

/** Frågemotor (DuckDB-Wasm i produktion, minnesimplementation eller test-DuckDB i test). */
export interface QueryEnginePort {
  init(): Promise<void>;
  refresh(options?: RefreshOptions): Promise<void>;
  /**
   * Inkrementell uppdatering av partitioner. Om `changedPaths` anges läses och uppdateras bara
   * dessa månadsfiler; utan argument diffas alla partitioner mot vad som redan är registrerat.
   * Returnerar true om vyer byggdes om.
   */
  syncPartitions(changedPaths?: string[]): Promise<boolean>;
  querySql<T = Record<string, unknown>>(sql: string): Promise<T[]>;
  loadActiveAtoms(): Promise<Atom[]>;
  queryStoredAtomRows(filter: StoredAtomFilter): Promise<StoredAtomRow[]>;
  countActiveAtoms(filter: StoredAtomFilter): Promise<number>;
}

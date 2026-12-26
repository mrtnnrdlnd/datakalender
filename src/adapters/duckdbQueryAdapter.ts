/// <reference types="vite/client" />
import * as duckdb from '@duckdb/duckdb-wasm';
import duckdb_wasm from '@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url';
import mvp_worker from '@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url';
import duckdb_wasm_eh from '@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url';
import eh_worker from '@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url';
import type { Atom } from '../domain';
import type {
  PartitionStoragePort,
  QueryEnginePort,
  RefreshOptions,
  StoredAtomFilter,
  StoredAtomRow,
} from '../ports';
import { parseAtomRows, type ActiveAtomRow } from '../core/atomRows';
import { viewStatements } from '../core/dbViews';
import { toPlainValue } from '../core/json';
import { createTaskQueue } from '../core/lock';
import { logWarning } from '../core/log';
import {
  ACTIVE_ATOMS_SQL,
  assertReadOnlySql,
  countAtomsSql,
  storedAtomRowsSql,
} from '../core/sql';

const MANUAL_BUNDLES: duckdb.DuckDBBundles = {
  mvp: {
    mainModule: duckdb_wasm,
    mainWorker: mvp_worker,
  },
  eh: {
    mainModule: duckdb_wasm_eh,
    mainWorker: eh_worker,
  },
};

export interface DuckDbHandle {
  db: {
    dropFile(name: string): Promise<unknown>;
    registerFileText(name: string, text: string): Promise<void>;
  };
  conn: {
    query(sql: string): Promise<{ toArray(): { toJSON(): unknown }[] }>;
  };
}

/** Snabb, minnessnål innehållsfingeravtryck (längd + FNV-1a 32-bit) för inkrementell diff. */
export function fingerprintPartition(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${text.length}:${(hash >>> 0).toString(16)}`;
}

export function flatPartitionName(path: string): string {
  return path.replace(/\//g, '_');
}

async function defaultStartDuckDb(): Promise<DuckDbHandle> {
  const { mainModule, mainWorker, pthreadWorker } = await duckdb.selectBundle(MANUAL_BUNDLES);
  if (!mainWorker) throw new Error('DuckDB-Wasm-paketet saknar en worker.');

  const worker = new Worker(mainWorker);
  try {
    const db = new duckdb.AsyncDuckDB(new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING), worker);
    await db.instantiate(mainModule, pthreadWorker);
    return { db, conn: await db.connect() };
  } catch (error) {
    worker.terminate();
    throw error;
  }
}

export interface DuckDbQueryAdapterDeps {
  storage: PartitionStoragePort;
  /** Injicerbar fabrik för tester utan WebWorker. */
  startDb?: () => Promise<DuckDbHandle>;
}

/**
 * Inkrementell DuckDB-Wasm-adapter:
 * - `syncPartitions(changedPaths)` läser och byter enbart ut de månadsfiler som ändrats,
 *   och hoppar över vy-ombyggnad helt om fingeravtrycken är oförändrade.
 * - `refresh({ force: true })` gör en full omläsning (behövs vid explicit återställning).
 */
export function createDuckDbQueryAdapter(deps: DuckDbQueryAdapterDeps): QueryEnginePort {
  const startDb = deps.startDb ?? defaultStartDuckDb;
  let handlePromise: Promise<DuckDbHandle> | null = null;
  let readyPromise: Promise<void> | null = null;
  let viewsBuilt = false;
  /** Registrerade filnamn → innehållsfingeravtryck. */
  const registered = new Map<string, string>();
  const refreshQueue = createTaskQueue();

  function connect(): Promise<DuckDbHandle> {
    handlePromise ??= startDb().catch((error: unknown) => {
      handlePromise = null;
      throw error;
    });
    return handlePromise;
  }

  async function rebuildViews(conn: DuckDbHandle['conn']): Promise<void> {
    const files = Array.from(registered.keys()).sort();
    for (const statement of viewStatements(files)) {
      await conn.query(statement);
    }
    viewsBuilt = true;
  }

  async function syncAllNow(force: boolean): Promise<boolean> {
    const { db, conn } = await connect();

    // Läs först: OPFS-läsningen tar tid, och frågor som körs under tiden ska ha kvar sina filer.
    const partitions = await deps.storage.readAllPartitions();

    if (force) {
      for (const oldName of registered.keys()) {
        await db.dropFile(oldName);
      }
      registered.clear();

      for (const [path, text] of Object.entries(partitions)) {
        if (!text.trim()) continue;
        const flatName = flatPartitionName(path);
        await db.registerFileText(flatName, text);
        registered.set(flatName, fingerprintPartition(text));
      }

      await rebuildViews(conn);
      return true;
    }

    const nextEntries = new Map<string, { text: string; fp: string }>();
    for (const [path, text] of Object.entries(partitions)) {
      if (!text.trim()) continue;
      nextEntries.set(flatPartitionName(path), { text, fp: fingerprintPartition(text) });
    }

    let changed = !viewsBuilt;

    // Släpp filer som försvunnit eller ändrats.
    for (const [oldName, oldFp] of Array.from(registered.entries())) {
      const next = nextEntries.get(oldName);
      if (!next || next.fp !== oldFp) {
        await db.dropFile(oldName);
        registered.delete(oldName);
        changed = true;
      }
    }

    // Registrera nya eller ändrade filer.
    for (const [flatName, entry] of nextEntries) {
      if (registered.has(flatName)) continue;
      await db.registerFileText(flatName, entry.text);
      registered.set(flatName, entry.fp);
      changed = true;
    }

    if (changed) {
      await rebuildViews(conn);
    }
    return changed;
  }

  async function syncChangedPathsNow(paths: string[]): Promise<boolean> {
    if (!viewsBuilt) {
      return syncAllNow(false);
    }

    const uniquePaths = [...new Set(paths)];
    if (uniquePaths.length === 0) return false;

    const { db, conn } = await connect();
    // Läs enbart de berörda månadsfilerna innan vi rör DuckDB:s registrerade filer.
    const readResults = await Promise.all(
      uniquePaths.map(async (path) => ({
        flatName: flatPartitionName(path),
        text: await deps.storage.readPartition(path),
      }))
    );

    let changed = false;
    for (const { flatName, text } of readResults) {
      const hasContent = text.trim().length > 0;
      const oldFp = registered.get(flatName);

      if (!hasContent) {
        if (oldFp !== undefined) {
          await db.dropFile(flatName);
          registered.delete(flatName);
          changed = true;
        }
        continue;
      }

      const nextFp = fingerprintPartition(text);
      if (oldFp === nextFp) continue;

      if (oldFp !== undefined) {
        await db.dropFile(flatName);
      }
      await db.registerFileText(flatName, text);
      registered.set(flatName, nextFp);
      changed = true;
    }

    if (changed) {
      await rebuildViews(conn);
    }
    return changed;
  }

  function trackReady(run: Promise<unknown>): Promise<void> {
    const voidRun = run.then(() => undefined);
    if (!readyPromise) {
      readyPromise = voidRun;
      voidRun.catch(() => {
        if (readyPromise === voidRun) readyPromise = null;
      });
    }
    return voidRun;
  }

  const engine: QueryEnginePort = {
    init(): Promise<void> {
      return readyPromise ?? engine.refresh({ force: false });
    },

    refresh(options: RefreshOptions = {}): Promise<void> {
      const force = options.force ?? true;
      const run = refreshQueue.run(() => syncAllNow(force));
      return trackReady(run);
    },

    syncPartitions(changedPaths?: string[]): Promise<boolean> {
      const run = refreshQueue.run(() =>
        changedPaths && changedPaths.length > 0
          ? syncChangedPathsNow(changedPaths)
          : syncAllNow(false)
      );
      void trackReady(run);
      return run;
    },

    async querySql<T = Record<string, unknown>>(sql: string): Promise<T[]> {
      assertReadOnlySql(sql);
      await engine.init();
      await refreshQueue.idle();
      const { conn } = await connect();
      const table = await conn.query(sql);
      return table.toArray().map((row) => toPlainValue(row.toJSON()) as T);
    },

    async loadActiveAtoms(): Promise<Atom[]> {
      const rows = await engine.querySql<ActiveAtomRow>(ACTIVE_ATOMS_SQL);
      const { atoms, skipped } = parseAtomRows(rows);

      if (skipped.length > 0) {
        logWarning(
          `${skipped.length} av ${rows.length} poster hoppades över eftersom de inte följer schemat.`,
          skipped.slice(0, 5)
        );
      }
      return atoms;
    },

    queryStoredAtomRows(filter: StoredAtomFilter): Promise<StoredAtomRow[]> {
      return engine.querySql<StoredAtomRow>(storedAtomRowsSql(filter));
    },

    async countActiveAtoms(filter: StoredAtomFilter): Promise<number> {
      const rows = await engine.querySql<{ n: number }>(countAtomsSql(filter));
      return Number(rows[0]?.n ?? 0);
    },
  };

  return engine;
}

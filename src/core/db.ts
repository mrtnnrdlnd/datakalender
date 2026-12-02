/// <reference types="vite/client" />
import * as duckdb from '@duckdb/duckdb-wasm';
import duckdb_wasm from '@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url';
import mvp_worker from '@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url';
import duckdb_wasm_eh from '@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url';
import eh_worker from '@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url';
import { Atom } from './schema';
import { parseAtomRows, type ActiveAtomRow } from './atomRows';
import type { StoredAtomRow } from './connectionMapping';
import { viewStatements } from './dbViews';
import { toPlainValue } from './json';
import { createTaskQueue } from './lock';
import { logWarning } from './log';
import {
  ACTIVE_ATOMS_SQL,
  assertReadOnlySql,
  countAtomsSql,
  storedAtomRowsSql,
  type StoredAtomFilter,
} from './sql';
import { readAllPartitions } from './storage';

export type { StoredAtomFilter } from './sql';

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

interface DuckDbHandle {
  db: duckdb.AsyncDuckDB;
  conn: duckdb.AsyncDuckDBConnection;
}

let handlePromise: Promise<DuckDbHandle> | null = null;
let readyPromise: Promise<void> | null = null;
let registeredFiles: string[] = [];
/**
 * En uppdatering byter ut filer och vyer i flera steg och ändrar `registeredFiles`. Två
 * uppdateringar som överlappar skulle släppa varandras filer, så de körs en i taget.
 */
const refreshQueue = createTaskQueue();

async function startDuckDb(): Promise<DuckDbHandle> {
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

/** Startar DuckDB-Wasm första gången. Samtidiga anrop delar instans; efter ett fel börjar nästa om. */
function connect(): Promise<DuckDbHandle> {
  handlePromise ??= startDuckDb().catch((error: unknown) => {
    handlePromise = null;
    throw error;
  });
  return handlePromise;
}

/**
 * Löses när DuckDB är igång och vyerna finns. Misslyckas den första uppdateringen får nästa
 * anrop börja om i stället för att få samma fel igen.
 */
export function initDb(): Promise<void> {
  return readyPromise ?? refreshDb();
}

/** Läser om alla partitioner och bygger om vyerna. Anropen köas och körs en i taget. */
export function refreshDb(): Promise<void> {
  const run = refreshQueue.run(refreshNow);
  if (!readyPromise) {
    readyPromise = run;
    run.catch(() => {
      if (readyPromise === run) readyPromise = null;
    });
  }
  return run;
}

async function refreshNow(): Promise<void> {
  const { db, conn } = await connect();

  // Läs först: OPFS-läsningen tar tid, och frågor som körs under tiden ska ha kvar sina filer.
  const partitions = await readAllPartitions();

  for (const oldName of registeredFiles) {
    await db.dropFile(oldName);
  }
  registeredFiles = [];

  for (const [path, text] of Object.entries(partitions)) {
    if (!text.trim()) continue;
    const flatName = path.replace(/\//g, '_');
    await db.registerFileText(flatName, text);
    registeredFiles.push(flatName);
  }

  for (const statement of viewStatements(registeredFiles)) {
    await conn.query(statement);
  }
}

/**
 * Kör en läsande SQL-fråga och ger raderna som vanliga JS-värden. Bara en enda läsande sats
 * tillåts: DuckDB kör annars alla satser i ett anrop, även efter ett `;`.
 */
export async function querySql<T = Record<string, unknown>>(sql: string): Promise<T[]> {
  assertReadOnlySql(sql);
  await initDb();
  // En uppdatering byter ut filer och vyer i flera steg; vänta tills den är klar.
  await refreshQueue.idle();
  const { conn } = await connect();
  const table = await conn.query(sql);
  // BigInt/Date från Arrow gör annars att verktygsresultatet inte kan skickas
  // som JSON till LLM:en ("Do not know how to serialize a BigInt").
  return table.toArray().map((row) => toPlainValue(row.toJSON()) as T);
}

/**
 * Alla aktiva poster. Rader som inte stämmer med AtomSchema hoppas över och rapporteras i konsolen,
 * så att en trasig rad inte kan nå ritningen och ge NaN i färger och grafer.
 */
export async function loadActiveAtoms(): Promise<Atom[]> {
  const rows = await querySql<ActiveAtomRow>(ACTIVE_ATOMS_SQL);
  const { atoms, skipped } = parseAtomRows(rows);

  if (skipped.length > 0) {
    logWarning(
      `${skipped.length} av ${rows.length} poster hoppades över eftersom de inte följer schemat.`,
      skipped.slice(0, 5)
    );
  }
  return atoms;
}

/** Hämtar aktiva rader i det format som `buildTombstoneAtom` behöver. */
export function queryStoredAtomRows(filter: StoredAtomFilter): Promise<StoredAtomRow[]> {
  return querySql<StoredAtomRow>(storedAtomRowsSql(filter));
}

/** Antal aktiva poster som matchar filtret. */
export async function countActiveAtoms(filter: StoredAtomFilter): Promise<number> {
  const rows = await querySql<{ n: number }>(countAtomsSql(filter));
  return Number(rows[0]?.n ?? 0);
}

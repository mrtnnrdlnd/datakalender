import * as duckdb from '@duckdb/duckdb-wasm';
import mvpWasmUrl from '@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url';
import mvpWorkerUrl from '@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url';
import ehWasmUrl from '@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url';
import ehWorkerUrl from '@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url';
import coiWasmUrl from '@duckdb/duckdb-wasm/dist/duckdb-coi.wasm?url';
import coiWorkerUrl from '@duckdb/duckdb-wasm/dist/duckdb-browser-coi.worker.js?url';
import coiPthreadWorkerUrl from '@duckdb/duckdb-wasm/dist/duckdb-browser-coi.pthread.worker.js?url';
import { mergeEvents, type CalendarEvent } from '../schema/event.schema';
import { readAllPartitions } from '../storage/events.repository';
import {
  EVENTS_VIEW_SQL,
  EVENT_TABLES_SQL,
  buildInsertEventMetricsSql,
  buildInsertEventRowsSql,
  buildInsertEventTagsSql,
} from './queries';
import {
  EMPTY_DB_STATE,
  type DuckDbCatalogState,
  type DuckDbWorkerRequest,
  type DuckDbWorkerResponse,
} from './duckdb.protocol';

/**
 * This module is our dedicated module worker. DuckDB-Wasm itself runs in a
 * nested worker, so the main thread never executes SQL or Wasm.
 *
 * OPFS remains canonical. Each refresh rebuilds a typed relational snapshot
 * (events, metrics, tags) from the JSONL partitions. We deliberately avoid
 * read_json_auto/ICU here: those DuckDB extensions are downloaded at runtime
 * and fail inside a threaded COI worker, which breaks offline use.
 */

const BUNDLES: duckdb.DuckDBBundles = {
  mvp: {
    mainModule: mvpWasmUrl,
    mainWorker: mvpWorkerUrl,
  },
  eh: {
    mainModule: ehWasmUrl,
    mainWorker: ehWorkerUrl,
  },
  coi: {
    mainModule: coiWasmUrl,
    mainWorker: coiWorkerUrl,
    pthreadWorker: coiPthreadWorkerUrl,
  },
};

interface WorkerScope {
  onmessage: ((event: MessageEvent<DuckDbWorkerRequest>) => void) | null;
  postMessage(message: DuckDbWorkerResponse): void;
}

const scope = self as unknown as WorkerScope;

const BATCH_SIZE = 400;

let databasePromise: Promise<duckdb.AsyncDuckDB> | null = null;
let connection: duckdb.AsyncDuckDBConnection | null = null;
let state: DuckDbCatalogState = { ...EMPTY_DB_STATE };
let work: Promise<void> = Promise.resolve();

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

async function createDatabase(): Promise<duckdb.AsyncDuckDB> {
  const bundle = await duckdb.selectBundle(BUNDLES);
  if (!bundle.mainWorker) throw new Error('DuckDB-Wasm saknar worker för den här webbläsaren.');
  const logger = new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING);
  const worker = new Worker(bundle.mainWorker);
  const db = new duckdb.AsyncDuckDB(logger, worker);
  await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
  const isolated = typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated;
  const hardwareThreads =
    typeof navigator !== 'undefined' && typeof navigator.hardwareConcurrency === 'number'
      ? navigator.hardwareConcurrency
      : 2;
  await db.open({
    path: ':memory:',
    query: {
      castBigIntToDouble: true,
      castTimestampToDate: false,
      castDecimalToDouble: true,
    },
    ...(isolated ? { maximumThreads: Math.max(1, Math.min(4, hardwareThreads)) } : {}),
  });
  return db;
}

function getDatabase(): Promise<duckdb.AsyncDuckDB> {
  databasePromise ??= createDatabase().catch((error: unknown) => {
    databasePromise = null;
    throw error;
  });
  return databasePromise;
}

async function getConnection(): Promise<duckdb.AsyncDuckDBConnection> {
  if (connection) return connection;
  const db = await getDatabase();
  connection = await db.connect();
  return connection;
}

function normalizeValue(value: unknown): unknown {
  if (typeof value === 'bigint') return Number(value);
  if (value instanceof Date) return value.toISOString();
  if (ArrayBuffer.isView(value) && !(value instanceof DataView)) {
    return Array.from(value as unknown as ArrayLike<number>, normalizeValue);
  }
  if (Array.isArray(value)) return value.map(normalizeValue);
  if (value !== null && typeof value === 'object') {
    const withToArray = value as { toArray?: unknown };
    if (typeof withToArray.toArray === 'function') {
      return normalizeValue((withToArray as { toArray: () => unknown }).toArray());
    }
    const record = value as Record<string, unknown>;
    const result: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(record)) {
      result[key] = normalizeValue(nested);
    }
    return result;
  }
  return value;
}

function normalizeRows(rows: Iterable<unknown>): Record<string, unknown>[] {
  return Array.from(rows, (row) => {
    const withJson = row as { toJSON?: () => unknown };
    const value = typeof withJson.toJSON === 'function' ? withJson.toJSON() : row;
    const normalized = normalizeValue(value);
    return normalized !== null && typeof normalized === 'object'
      ? (normalized as Record<string, unknown>)
      : {};
  });
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    result.push(items.slice(index, index + size));
  }
  return result;
}

async function buildSnapshot(
  conn: duckdb.AsyncDuckDBConnection,
  events: readonly CalendarEvent[],
): Promise<void> {
  for (const statement of EVENT_TABLES_SQL) {
    await conn.query(statement);
  }
  for (const batch of chunk(events, BATCH_SIZE)) {
    await conn.query(buildInsertEventRowsSql(batch));
    const metricsSql = buildInsertEventMetricsSql(batch);
    if (metricsSql) await conn.query(metricsSql);
    const tagsSql = buildInsertEventTagsSql(batch);
    if (tagsSql) await conn.query(tagsSql);
  }
  await conn.query(EVENTS_VIEW_SQL);
}

async function refreshCatalog(): Promise<DuckDbCatalogState> {
  const conn = await getConnection();
  const { partitions, warnings } = await readAllPartitions();

  const events = mergeEvents(...partitions.values());
  const liveEvents = events.filter((event) => !event.deleted);
  const metricKeys = new Set<string>();
  const categories = new Set<string>();
  for (const event of liveEvents) {
    categories.add(event.category);
    for (const key of Object.keys(event.metrics)) metricKeys.add(key);
  }

  await buildSnapshot(conn, events);

  state = {
    ready: true,
    partitionCount: partitions.size,
    eventCount: liveEvents.length,
    metricKeys: [...metricKeys].sort((a, b) => a.localeCompare(b)),
    categories: [...categories].sort((a, b) => a.localeCompare(b)),
    invalidLines: warnings.length,
    refreshedAt: new Date().toISOString(),
  };
  return state;
}

async function handle(request: DuckDbWorkerRequest): Promise<DuckDbWorkerResponse> {
  try {
    switch (request.type) {
      case 'init': {
        await getDatabase();
        await getConnection();
        return { id: request.id, ok: true, result: state, state };
      }
      case 'refresh': {
        const nextState = await refreshCatalog();
        return { id: request.id, ok: true, result: nextState, state: nextState };
      }
      case 'query': {
        const conn = await getConnection();
        const table = await conn.query(request.sql);
        const rows = normalizeRows(table.toArray());
        return { id: request.id, ok: true, result: rows, state };
      }
      case 'close': {
        if (connection) {
          await connection.close();
          connection = null;
        }
        if (databasePromise) {
          const db = await databasePromise.catch(() => null);
          if (db) await db.terminate();
          databasePromise = null;
        }
        state = { ...EMPTY_DB_STATE };
        return { id: request.id, ok: true, result: null };
      }
    }
  } catch (error) {
    return { id: request.id, ok: false, error: errorText(error) };
  }
}

scope.onmessage = (event: MessageEvent<DuckDbWorkerRequest>) => {
  const request = event.data;
  work = work.then(async () => {
    const response = await handle(request);
    scope.postMessage(response);
  });
};

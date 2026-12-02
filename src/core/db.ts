/// <reference types="vite/client" />
import * as duckdb from '@duckdb/duckdb-wasm';
import duckdb_wasm from '@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url';
import mvp_worker from '@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url';
import duckdb_wasm_eh from '@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url';
import eh_worker from '@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url';
import { Atom } from './schema';
import type { StoredAtomRow } from './connectionMapping';
import { readAllPartitions } from './storage';
import { toPlainValue } from './json';
import { createTaskQueue } from './lock';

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

  if (registeredFiles.length === 0) {
    await conn.query(`
      CREATE OR REPLACE VIEW active_atoms AS
      SELECT
        NULL::VARCHAR AS id,
        NULL::VARCHAR AS stream,
        NULL::TIMESTAMPTZ AS start,
        NULL::TIMESTAMPTZ AS "end",
        'Europe/Stockholm'::VARCHAR AS tz,
        '{}'::JSON AS values,
        '{}'::JSON AS tags,
        NULL::VARCHAR AS note,
        NULL::TIMESTAMPTZ AS updated_at,
        NULL::TIMESTAMPTZ AS deleted_at
      WHERE FALSE;
    `);
  } else {
    const fileList = registeredFiles.map((f) => `'${f}'`).join(', ');
    await conn.query(`
      CREATE OR REPLACE VIEW active_atoms AS
      WITH raw AS (
        SELECT
          id,
          stream,
          start::TIMESTAMPTZ AS start,
          NULLIF("end", '')::TIMESTAMPTZ AS "end",
          COALESCE(NULLIF(tz, ''), 'Europe/Stockholm') AS tz,
          COALESCE(values, '{}'::JSON) AS values,
          COALESCE(tags, '{}'::JSON) AS tags,
          note,
          updated_at::TIMESTAMPTZ AS updated_at,
          NULLIF(deleted_at, '')::TIMESTAMPTZ AS deleted_at
        FROM read_json([${fileList}], format='newline_delimited', union_by_name=true, columns={
          id: 'VARCHAR',
          stream: 'VARCHAR',
          start: 'VARCHAR',
          "end": 'VARCHAR',
          tz: 'VARCHAR',
          values: 'JSON',
          tags: 'JSON',
          note: 'VARCHAR',
          updated_at: 'VARCHAR',
          deleted_at: 'VARCHAR'
        })
      ),
      latest AS (
        SELECT * FROM raw
        QUALIFY row_number() OVER (PARTITION BY id ORDER BY updated_at DESC) = 1
      )
      SELECT * FROM latest WHERE deleted_at IS NULL;
    `);
  }

  await conn.query(`
    CREATE OR REPLACE VIEW metrics_long AS
    SELECT
      a.id,
      a.stream,
      a.start,
      a."end",
      a.tz,
      a.tags,
      m.key AS metric,
      CAST(m.value AS DOUBLE) AS value
    FROM active_atoms a,
    LATERAL json_each(a.values) AS m;
  `);

  await conn.query(`
    CREATE OR REPLACE VIEW daily_slices AS
    WITH spans AS (
      SELECT
        id,
        stream,
        tz,
        tags,
        metric,
        value,
        timezone(tz, start) AS local_start,
        timezone(tz, COALESCE("end", start)) AS local_end
      FROM metrics_long
    )
    SELECT
      id,
      stream,
      tz,
      tags,
      metric,
      day_start::DATE AS local_date,
      CASE
        WHEN local_end <= local_start THEN value
        ELSE value * (
          epoch(LEAST(local_end, day_start + INTERVAL 1 DAY) - GREATEST(local_start, day_start))
          / epoch(local_end - local_start)
        )
      END AS sliced_value
    FROM spans,
    UNNEST(
      generate_series(
        DATE_TRUNC('day', local_start),
        DATE_TRUNC('day', local_end),
        INTERVAL 1 DAY
      )
    ) AS gs(day_start);
  `);
}

export async function querySql<T = Record<string, unknown>>(sql: string): Promise<T[]> {
  if (!/^\s*(SELECT|WITH|DESCRIBE|SHOW|EXPLAIN)\b/i.test(sql)) {
    throw new Error('Endast läsande SQL-frågor (SELECT/WITH) är tillåtna.');
  }
  await initDb();
  // En uppdatering byter ut filer och vyer i flera steg; vänta tills den är klar.
  await refreshQueue.idle();
  const { conn } = await connect();
  const table = await conn.query(sql);
  // BigInt/Date från Arrow gör annars att verktygsresultatet inte kan skickas
  // som JSON till LLM:en ("Do not know how to serialize a BigInt").
  return table.toArray().map((row) => toPlainValue(row.toJSON()) as T);
}

export async function loadActiveAtoms(): Promise<Atom[]> {
  const rows = await querySql<{
    id: string;
    stream: string;
    start: string | number;
    end: string | number | null;
    tz: string;
    values: string;
    tags: string;
    note: string | null;
    updated_at: string | number;
    deleted_at: string | number | null;
  }>(`
    SELECT
      id,
      stream,
      strftime(start AT TIME ZONE 'UTC', '%Y-%m-%dT%H:%M:%SZ') AS start,
      CASE WHEN "end" IS NOT NULL THEN strftime("end" AT TIME ZONE 'UTC', '%Y-%m-%dT%H:%M:%SZ') ELSE NULL END AS "end",
      tz,
      CAST(values AS VARCHAR) AS values,
      CAST(tags AS VARCHAR) AS tags,
      note,
      strftime(updated_at AT TIME ZONE 'UTC', '%Y-%m-%dT%H:%M:%SZ') AS updated_at,
      NULL AS deleted_at
    FROM active_atoms
    WHERE left(stream, 1) <> '_'
    ORDER BY start ASC
  `);

  return rows.map((r) => ({
    id: r.id,
    stream: r.stream,
    start: String(r.start),
    end: r.end ? String(r.end) : null,
    tz: r.tz || 'Europe/Stockholm',
    values: typeof r.values === 'string' ? JSON.parse(r.values) : (r.values ?? {}),
    tags: typeof r.tags === 'string' ? JSON.parse(r.tags) : (r.tags ?? {}),
    note: r.note ?? undefined,
    updated_at: String(r.updated_at),
    deleted_at: null,
  }));
}

/** Hämtar aktiva rader i det format som `buildTombstoneAtom` behöver. */
export async function queryStoredAtomRows(whereClause: string): Promise<StoredAtomRow[]> {
  return querySql<StoredAtomRow>(`
    SELECT
      id,
      stream,
      strftime(start AT TIME ZONE 'UTC', '%Y-%m-%dT%H:%M:%SZ') AS start,
      tz,
      CAST(values AS VARCHAR) AS values,
      CAST(tags AS VARCHAR) AS tags,
      note
    FROM active_atoms
    WHERE ${whereClause}
  `);
}

import { createRequire } from 'node:module';
import { vi } from 'vitest';
import { toPlainValue } from '../core/json';

/**
 * Att starta DuckDB-Wasm tar ~1 s ensam och mycket mer när många testfiler startar den samtidigt,
 * så Vitests standardgräns på 5 s räcker inte. Anropas en gång i varje testfil som använder DuckDB.
 */
export function allowSlowDuckDbStart(): void {
  vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });
}

/** Riktiga DuckDB-Wasm i Node (den blockerande varianten), för tester av SQL-vyerna. */
export interface TestDuckDb {
  /** Registrerar en textfil som read_json kan läsa. */
  registerText(name: string, text: string): void;
  /** Kör SQL och ger raderna som vanliga JS-värden (BigInt blir number). */
  query<T = Record<string, unknown>>(sql: string): T[];
}

type BlockingApi = typeof import('@duckdb/duckdb-wasm/blocking');

export async function createTestDuckDb(): Promise<TestDuckDb> {
  const require = createRequire(import.meta.url);
  const imported = (await import('@duckdb/duckdb-wasm/blocking')) as BlockingApi & {
    default?: BlockingApi;
  };
  // CJS-bunten kan komma som namnrymd eller som default, beroende på vem som laddar den.
  const api: BlockingApi =
    typeof imported.createDuckDB === 'function' ? imported : imported.default!;

  const bundles = {
    mvp: {
      mainModule: require.resolve('@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm'),
      mainWorker: require.resolve('@duckdb/duckdb-wasm/dist/duckdb-node-mvp.worker.cjs'),
    },
    eh: {
      mainModule: require.resolve('@duckdb/duckdb-wasm/dist/duckdb-eh.wasm'),
      mainWorker: require.resolve('@duckdb/duckdb-wasm/dist/duckdb-node-eh.worker.cjs'),
    },
  };
  const db = await api.createDuckDB(bundles, new api.VoidLogger(), api.NODE_RUNTIME);
  await db.instantiate(() => {});
  const connection = db.connect();

  return {
    registerText: (name, text) => db.registerFileText(name, text),
    query: <T>(sql: string) =>
      connection
        .query(sql)
        .toArray()
        .map((row) => toPlainValue(row.toJSON()) as T),
  };
}

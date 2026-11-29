/** Message protocol between the main thread client and the DuckDB worker. */

export interface DuckDbCatalogState {
  ready: boolean;
  partitionCount: number;
  eventCount: number;
  metricKeys: string[];
  categories: string[];
  invalidLines: number;
  refreshedAt: string | null;
}

export const EMPTY_DB_STATE: DuckDbCatalogState = {
  ready: false,
  partitionCount: 0,
  eventCount: 0,
  metricKeys: [],
  categories: [],
  invalidLines: 0,
  refreshedAt: null,
};

export type DuckDbWorkerRequest =
  | { id: number; type: 'init' }
  | { id: number; type: 'refresh' }
  | { id: number; type: 'query'; sql: string }
  | { id: number; type: 'close' };

export type DuckDbWorkerResponse =
  | { id: number; ok: true; result: unknown; state?: DuckDbCatalogState }
  | { id: number; ok: false; error: string };

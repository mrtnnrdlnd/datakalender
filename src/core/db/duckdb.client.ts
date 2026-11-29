import {
  EMPTY_DB_STATE,
  type DuckDbCatalogState,
  type DuckDbWorkerRequest,
  type DuckDbWorkerResponse,
} from './duckdb.protocol';

type RequestBody =
  | { type: 'init' }
  | { type: 'refresh' }
  | { type: 'query'; sql: string }
  | { type: 'close' };

function withId(body: RequestBody, id: number): DuckDbWorkerRequest {
  switch (body.type) {
    case 'query':
      return { id, type: 'query', sql: body.sql };
    default:
      return { id, type: body.type };
  }
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

/**
 * Typed promise interface to `duckdb.worker.ts`. Requests are serialized, so
 * a refresh always completes before the next query is sent.
 */
export class DuckDbClient {
  private worker: Worker | null = null;
  private pending = new Map<number, PendingRequest>();
  private nextId = 1;
  private queue: Promise<unknown> = Promise.resolve();
  private state: DuckDbCatalogState = { ...EMPTY_DB_STATE };
  private initPromise: Promise<DuckDbCatalogState> | null = null;

  getState(): DuckDbCatalogState {
    return this.state;
  }

  get hasData(): boolean {
    return this.state.eventCount > 0;
  }

  async init(): Promise<DuckDbCatalogState> {
    if (!this.initPromise) {
      this.initPromise = this.start().catch((error: unknown) => {
        this.initPromise = null;
        throw error;
      });
    }
    return this.initPromise;
  }

  private async start(): Promise<DuckDbCatalogState> {
    const worker = new Worker(new URL('./duckdb.worker.ts', import.meta.url), {
      type: 'module',
      name: 'datakalender-duckdb',
    });
    this.worker = worker;
    worker.addEventListener('message', (event: MessageEvent<DuckDbWorkerResponse>) => {
      this.onMessage(event.data);
    });
    worker.addEventListener('error', (event: ErrorEvent) => {
      this.failAll(new Error(event.message || 'DuckDB-arbetaren kraschade.'));
    });
    worker.addEventListener('messageerror', () => {
      this.failAll(new Error('Kunde inte läsa ett meddelande från DuckDB-arbetaren.'));
    });

    await this.send<DuckDbCatalogState>({ type: 'init' });
    return this.refreshCatalog();
  }

  async refreshCatalog(): Promise<DuckDbCatalogState> {
    return this.send<DuckDbCatalogState>({ type: 'refresh' });
  }

  async queryRows(sql: string): Promise<Record<string, unknown>[]> {
    return this.send<Record<string, unknown>[]>({ type: 'query', sql });
  }

  async close(): Promise<void> {
    if (!this.worker) return;
    try {
      await this.send<null>({ type: 'close' });
    } catch {
      // Ignore shutdown errors.
    }
    this.worker.terminate();
    this.worker = null;
    this.initPromise = null;
    this.state = { ...EMPTY_DB_STATE };
  }

  private send<T>(body: RequestBody): Promise<T> {
    const run = (): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        const worker = this.worker;
        if (!worker) {
          reject(new Error('DuckDB är inte initierad.'));
          return;
        }
        const id = this.nextId;
        this.nextId += 1;
        this.pending.set(id, {
          resolve: resolve as (value: unknown) => void,
          reject,
        });
        worker.postMessage(withId(body, id));
      });

    const result = this.queue.then(run, run);
    this.queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private onMessage(message: DuckDbWorkerResponse): void {
    if (message.ok && message.state) this.state = message.state;
    const pending = this.pending.get(message.id);
    if (!pending) return;
    this.pending.delete(message.id);
    if (message.ok) {
      pending.resolve(message.result);
    } else {
      pending.reject(new Error(message.error));
    }
  }

  private failAll(error: Error): void {
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
  }
}

let sharedClient: DuckDbClient | null = null;

export function getDuckDbClient(): DuckDbClient {
  sharedClient ??= new DuckDbClient();
  return sharedClient;
}

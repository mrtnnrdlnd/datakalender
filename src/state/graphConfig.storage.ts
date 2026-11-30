import { createStore, get, set } from 'idb-keyval';
import {
  DEFAULT_GRAPH_CONFIG,
  GraphConfigSchema,
  type GraphConfig,
} from '../core/schema/graph.schema';

/** Graph configuration is non-sensitive UI state, kept in IndexedDB like settings. */
const KEY = 'graph-config';
let store: ReturnType<typeof createStore> | null = null;

function graphStore(): ReturnType<typeof createStore> {
  store ??= createStore('datakalender-graph', 'kv');
  return store;
}

export async function loadGraphConfig(): Promise<GraphConfig> {
  try {
    const raw = await get<unknown>(KEY, graphStore());
    if (raw === undefined || raw === null) return DEFAULT_GRAPH_CONFIG;
    const parsed = GraphConfigSchema.safeParse(raw);
    return parsed.success ? parsed.data : DEFAULT_GRAPH_CONFIG;
  } catch {
    return DEFAULT_GRAPH_CONFIG;
  }
}

export async function saveGraphConfig(config: GraphConfig): Promise<void> {
  try {
    await set(KEY, config, graphStore());
  } catch {
    // The graph still works without persistence (private mode, blocked IDB).
  }
}

import { buildSync } from 'esbuild';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';
import WebWorker from 'web-worker';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const tmp = resolve(root, 'node_modules/.tmp');
mkdirSync(tmp, { recursive: true });

buildSync({
  entryPoints: [resolve(root, 'src/core/db/queries.ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  outfile: resolve(tmp, 'queries.mjs'),
  logLevel: 'silent',
});
const q = await import(pathToFileURL(resolve(tmp, 'queries.mjs')).href);

const duckdb = await import('@duckdb/duckdb-wasm');
const dist = resolve(root, 'node_modules/@duckdb/duckdb-wasm/dist');
const bundles = {
  mvp: {
    mainModule: pathToFileURL(resolve(dist, 'duckdb-mvp.wasm')).href,
    mainWorker: pathToFileURL(resolve(dist, 'duckdb-node-mvp.worker.cjs')).href,
  },
  eh: {
    mainModule: pathToFileURL(resolve(dist, 'duckdb-eh.wasm')).href,
    mainWorker: pathToFileURL(resolve(dist, 'duckdb-node-eh.worker.cjs')).href,
  },
};

const bundle = await duckdb.selectBundle(bundles);
const logger = new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING);
const worker = new WebWorker(new URL(bundle.mainWorker), { type: 'module' });
const db = new duckdb.AsyncDuckDB(logger, worker);
await db.instantiate(fileURLToPath(bundle.mainModule), null);
await db.open({ path: ':memory:', query: { castBigIntToDouble: true } });
const conn = await db.connect();
await conn.query('SET autoload_known_extensions = false; SET autoinstall_known_extensions = false;');

const base = {
  title: 'Test',
  description: null,
  timezone: 'Europe/Stockholm',
  category: 'Fokus',
  deleted: false,
  created_at: '2026-02-01T00:00:00.000Z',
  updated_at: '2026-02-01T00:00:00.000Z',
};
const events = [
  {
    ...base,
    id: '11111111-1111-4111-8111-111111111111',
    title: 'Djuparbete åäö',
    start: '2026-02-03T09:00:00.000Z',
    end: '2026-02-03T10:30:00.000Z',
    metrics: { focus: 8, duration: 90 },
    tags: ['djuparbete'],
  },
  {
    ...base,
    id: '22222222-2222-4222-8222-222222222222',
    title: 'Möte',
    start: '2026-02-03T12:00:00.000Z',
    end: '2026-02-03T13:00:00.000Z',
    category: 'Möte',
    metrics: { focus: 3 },
    tags: [],
  },
  {
    ...base,
    id: '33333333-3333-4333-8333-333333333333',
    title: 'Fokus igen',
    start: '2026-02-04T09:00:00.000Z',
    end: '2026-02-04T10:00:00.000Z',
    metrics: { focus: 9 },
    tags: ['djuparbete'],
  },
  {
    ...base,
    id: '44444444-4444-4444-8444-444444444444',
    title: 'Borttagen',
    start: '2026-02-04T14:00:00.000Z',
    metrics: { focus: 100 },
    deleted: true,
  },
];

for (const statement of q.EVENT_TABLES_SQL) await conn.query(statement);
await conn.query(q.buildInsertEventRowsSql(events));
const metricsSql = q.buildInsertEventMetricsSql(events);
if (metricsSql) await conn.query(metricsSql);
const tagsSql = q.buildInsertEventTagsSql(events);
if (tagsSql) await conn.query(tagsSql);
await conn.query(q.EVENTS_VIEW_SQL);

function normalize(value) {
  if (ArrayBuffer.isView(value) && !(value instanceof DataView)) {
    return Array.from(value, normalize);
  }
  if (Array.isArray(value)) return value.map(normalize);
  if (value !== null && typeof value === 'object') {
    if (typeof value.toArray === 'function') return normalize(value.toArray());
    const result = {};
    for (const [key, nested] of Object.entries(value)) result[key] = normalize(nested);
    return result;
  }
  return value;
}

const range = { from: '2026-02-01T00:00:00.000Z', to: '2026-02-08T00:00:00.000Z' };
const rows = await conn.query(q.buildEventWindowQuery({ ...range, limit: 100 }));
const rawRows = rows.toArray().map((row) => normalize(row.toJSON()));
console.log('raw first:', rawRows[0]);
const parsed = rawRows.map(q.parseEventWindowRow);
console.log('event rows:', rawRows.length, 'parsed:', parsed.filter(Boolean).length);
const first = parsed.find(Boolean);
if (!first) throw new Error('No parsed event rows');
const domain = q.rowToCalendarEvent(first);
console.log('first event:', domain.title, domain.start, domain.metrics, domain.tags);
if (domain.tags[0] !== 'djuparbete') throw new Error('tags failed');
if (domain.metrics.focus !== 8) throw new Error('metrics failed');

const countRows = await conn.query(q.buildEventCountQuery(range));
console.log('count:', countRows.toArray()[0].toJSON().event_count);

const tagged = await conn.query(
  q.buildEventWindowQuery({ ...range, category: 'Fokus', tags: ['djuparbete'] }),
);
console.log('filtered rows:', tagged.toArray().length);
if (tagged.toArray().length !== 2) throw new Error('filter failed');

const rollupRows = await conn.query(
  q.buildMetricRollupQuery({ ...range, metric: 'focus', bucket: 'day' }),
);
const rollups = rollupRows.toArray().map((row) => q.parseMetricRollupRow(row.toJSON()));
console.log('rollups:', rollups);
const total = rollups.reduce((sum, row) => sum + (row?.metric_sum ?? 0), 0);
if (total !== 20) throw new Error(`rollup total was ${total}, expected 20`);

const gapRows = await conn.query(q.buildGapQuery({ ...range, minDurationMinutes: 30 }));
const gaps = gapRows.toArray().map((row) => q.parseGapRow(row.toJSON()));
console.log('gaps:', gaps.length, gaps[0]);

await conn.close();
await db.terminate();
console.log('SQL verification OK');

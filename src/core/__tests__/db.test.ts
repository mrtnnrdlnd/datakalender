import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// DuckDB-Wasm kräver en webbläsare. Den här fejken har samma metoder som db.ts använder och
// väntar en tick i varje anrop, så att överlappande uppdateringar syns i loggen över anropen.
const fake = vi.hoisted(() => ({
  log: [] as string[],
  instances: 0,
  partitions: {} as Record<string, string>,
  readFailures: 0,
  tick: () => new Promise<void>((resolve) => setTimeout(resolve, 2)),
}));

vi.mock('@duckdb/duckdb-wasm', () => {
  class FakeConnection {
    async query(sql: string) {
      await fake.tick();
      const view = /CREATE OR REPLACE VIEW (\w+)/.exec(sql)?.[1];
      fake.log.push(view ? `view:${view}` : 'query');
      return { toArray: () => [] };
    }
  }

  class FakeDb {
    constructor() {
      fake.instances += 1;
    }
    async instantiate() {
      await fake.tick();
    }
    async connect() {
      await fake.tick();
      return new FakeConnection();
    }
    async registerFileText(name: string) {
      await fake.tick();
      fake.log.push(`register:${name}`);
    }
    async dropFile(name: string) {
      await fake.tick();
      fake.log.push(`drop:${name}`);
    }
  }

  return {
    selectBundle: async () => ({ mainModule: 'duckdb.wasm', mainWorker: 'duckdb.worker.js' }),
    AsyncDuckDB: FakeDb,
    ConsoleLogger: class {},
    LogLevel: { WARNING: 2 },
  };
});

vi.mock('../storage', () => ({
  readAllPartitions: async () => {
    await fake.tick();
    fake.log.push('read');
    if (fake.readFailures > 0) {
      fake.readFailures -= 1;
      throw new Error('OPFS otillgängligt');
    }
    return { ...fake.partitions };
  },
}));

const FILE = 'data_year=2026_month=05_atoms.jsonl';
const VIEWS = ['view:active_atoms', 'view:metrics_long', 'view:daily_slices'];
/** En hel uppdatering: partitionerna läses först, sedan byts filer och vyer ut. */
const cycle = (drops: string[]) => [
  'read',
  ...drops.map((f) => `drop:${f}`),
  `register:${FILE}`,
  ...VIEWS,
];

const loadDb = () => import('../db');

beforeEach(() => {
  vi.resetModules();
  fake.log.length = 0;
  fake.instances = 0;
  fake.readFailures = 0;
  fake.partitions = { 'data/year=2026/month=05/atoms.jsonl': '{"id":"a"}\n' };
  vi.stubGlobal(
    'Worker',
    class {
      terminate() {}
    }
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('initDb och refreshDb', () => {
  it('skapar en enda DuckDB-instans när init och uppdateringar startar samtidigt', async () => {
    const db = await loadDb();

    await Promise.all([db.initDb(), db.refreshDb(), db.refreshDb()]);

    expect(fake.instances).toBe(1);
    expect(fake.log.filter((entry) => entry === 'view:daily_slices')).not.toHaveLength(0);
  });

  it('kör överlappande uppdateringar en i taget, utan att blanda ihop filer och vyer', async () => {
    const db = await loadDb();
    await db.initDb();
    fake.log.length = 0;

    await Promise.all([db.refreshDb(), db.refreshDb()]);

    expect(fake.log).toEqual([...cycle([FILE]), ...cycle([FILE])]);
  });

  it('läser partitionerna innan de gamla filerna släpps', async () => {
    const db = await loadDb();
    await db.initDb();
    fake.log.length = 0;

    await db.refreshDb();

    expect(fake.log.indexOf('read')).toBeLessThan(fake.log.indexOf(`drop:${FILE}`));
  });

  it('kan försöka igen när den första uppdateringen misslyckas', async () => {
    const db = await loadDb();
    fake.readFailures = 1;

    await expect(db.initDb()).rejects.toThrow('OPFS otillgängligt');
    await expect(db.initDb()).resolves.toBeUndefined();

    expect(fake.instances).toBe(1);
    expect(fake.log.filter((entry) => entry === 'view:daily_slices')).toHaveLength(1);
  });
});

describe('querySql', () => {
  it('väntar på en pågående uppdatering i stället för att läsa mitt i bytet', async () => {
    const db = await loadDb();
    await db.initDb();
    fake.log.length = 0;

    const refresh = db.refreshDb();
    const rows = db.querySql('SELECT 1');
    await Promise.all([refresh, rows]);

    expect(fake.log.indexOf('query')).toBeGreaterThan(fake.log.lastIndexOf('view:daily_slices'));
  });

  it('avvisar frågor som inte är läsande', async () => {
    const db = await loadDb();

    await expect(db.querySql('DELETE FROM active_atoms')).rejects.toThrow('Endast läsande');
  });
});

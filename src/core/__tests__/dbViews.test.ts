/**
 * Testar vyernas SQL mot riktig DuckDB-Wasm. `oldViewStatements` är den ursprungliga definitionen,
 * oförändrad, och visar vilka fel som fanns. `viewStatements` är den som appen använder nu.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { viewStatements } from '../dbViews';
import { allowSlowDuckDbStart, createTestDuckDb, type TestDuckDb } from '../../test/duckdb';

allowSlowDuckDbStart();

/** Den tidigare definitionen i db.ts, ordagrant. */
function oldViewStatements(files: string[]): string[] {
  const fileList = files.map((f) => `'${f}'`).join(', ');
  return [
    `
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
    `,
    `
    CREATE OR REPLACE VIEW metrics_long AS
    SELECT a.id, a.stream, a.start, a."end", a.tz, a.tags, m.key AS metric,
      CAST(m.value AS DOUBLE) AS value
    FROM active_atoms a,
    LATERAL json_each(a.values) AS m;
  `,
    viewStatements([])[2],
  ];
}

interface Row {
  id: string;
  stream: string;
  start: string;
  end?: string | null;
  tz?: string;
  values?: unknown;
  tags?: unknown;
  note?: string;
  updated_at?: string;
  deleted_at?: string | null;
}

const jsonl = (...rows: (Row | string)[]) =>
  rows.map((row) => (typeof row === 'string' ? row : JSON.stringify(row))).join('\n') + '\n';

let counter = 0;
// Att starta DuckDB-Wasm tar ~1 s, så alla tester delar en instans. Varje test registrerar en egen fil och
// bygger om vyerna över just den, så testerna påverkar inte varandra.
const database = createTestDuckDb();

/** Ger DuckDB med vyerna byggda över filen, enligt vald definition. */
async function open(text: string, statements: (files: string[]) => string[]): Promise<TestDuckDb> {
  const db = await database;
  const file = `atoms-${(counter += 1)}.jsonl`;
  db.registerText(file, text);
  for (const sql of statements([file])) db.query(sql);
  return db;
}

const ids = (db: TestDuckDb) =>
  db.query<{ id: string }>('SELECT id FROM active_atoms ORDER BY id').map((row) => row.id);

const GOOD: Row = {
  id: 'bra',
  stream: 'test',
  start: '2026-01-01T08:00:00Z',
  values: { v: 1 },
  updated_at: '2026-01-01T08:00:00Z',
};

describe('active_atoms: det som alltid ska fungera', () => {
  for (const [name, statements] of [
    ['ursprunglig definition', oldViewStatements],
    ['ny definition', viewStatements],
  ] as const) {
    describe(name, () => {
      let db: TestDuckDb;
      beforeAll(async () => {
        db = await open(
          jsonl(
            { ...GOOD, id: 'a', updated_at: '2026-01-01T09:00:00Z', note: 'äldre' },
            { ...GOOD, id: 'a', updated_at: '2026-01-01T10:00:00Z', note: 'nyast' },
            { ...GOOD, id: 'b', updated_at: '2026-01-02T09:00:00Z' },
            {
              ...GOOD,
              id: 'b',
              updated_at: '2026-01-02T10:00:00Z',
              deleted_at: '2026-01-02T10:00:00Z',
            },
            { ...GOOD, id: 'c', end: '' },
            { ...GOOD, id: 'd', tz: '' }
          ),
          statements
        );
      });

      it('behåller bara den senaste raden per id', () => {
        expect(db.query<{ note: string }>("SELECT note FROM active_atoms WHERE id = 'a'")).toEqual([
          { note: 'nyast' },
        ]);
      });

      it('döljer poster vars senaste rad är raderad', () => {
        expect(ids(db)).not.toContain('b');
      });

      it('tolkar tom sluttid som saknad och tom tidszon som standard', () => {
        expect(db.query('SELECT "end" IS NULL AS e FROM active_atoms WHERE id = \'c\'')).toEqual([
          { e: true },
        ]);
        expect(db.query("SELECT tz FROM active_atoms WHERE id = 'd'")).toEqual([
          { tz: 'Europe/Stockholm' },
        ]);
      });
    });
  }
});

describe('active_atoms: trasiga rader', () => {
  const BROKEN = jsonl(
    GOOD,
    'DETTA ÄR INTE JSON',
    '42',
    '[1,2]',
    { id: 'baddate', stream: 'test', start: 'garbage', updated_at: '2026-01-01T00:00:00Z' },
    '{"id":"nostart","stream":"test"}',
    '{"id":"nostream","start":"2026-01-01T00:00:00Z"}',
    '{"foo":1}'
  );

  it('ursprunglig definition: en enda trasig rad fäller hela vyn', async () => {
    const db = await open(BROKEN, oldViewStatements);

    expect(() => ids(db)).toThrow(/Malformed JSON|Conversion Error/);
  });

  it('ny definition: hoppar över de trasiga raderna och behåller de bra', async () => {
    const db = await open(BROKEN, viewStatements);

    expect(ids(db)).toEqual(['bra']);
  });

  it('ny definition: values och tags som inte är objekt blir tomma objekt', async () => {
    const db = await open(
      jsonl(
        { ...GOOD, id: 'nullvalues', values: null, tags: null },
        { ...GOOD, id: 'listvalues', values: [1, 2], tags: 'x' },
        { ...GOOD, id: 'ok', values: { a: 1 }, tags: { k: 'v' } }
      ),
      viewStatements
    );

    expect(
      db.query<{ id: string; v: string; t: string }>(
        'SELECT id, CAST(values AS VARCHAR) AS v, CAST(tags AS VARCHAR) AS t FROM active_atoms ORDER BY id'
      )
    ).toEqual([
      { id: 'listvalues', v: '{}', t: '{}' },
      { id: 'nullvalues', v: '{}', t: '{}' },
      { id: 'ok', v: '{"a":1}', t: '{"k":"v"}' },
    ]);
  });

  it('ny definition: ogiltig sluttid eller updated_at fäller inte posten', async () => {
    const db = await open(
      jsonl(
        { ...GOOD, id: 'badend', end: 'garbage' },
        { ...GOOD, id: 'badupdated', updated_at: 'garbage' },
        { ...GOOD, id: 'noupdated', updated_at: undefined }
      ),
      viewStatements
    );

    expect(ids(db)).toEqual(['badend', 'badupdated', 'noupdated']);
  });

  it('ny definition: en ogiltig updated_at förlorar mot en giltig för samma id', async () => {
    const db = await open(
      jsonl(
        { ...GOOD, id: 'x', updated_at: 'garbage', note: 'trasig' },
        { ...GOOD, id: 'x', updated_at: '2026-01-01T07:00:00Z', note: 'giltig' }
      ),
      viewStatements
    );

    expect(db.query("SELECT note FROM active_atoms WHERE id = 'x'")).toEqual([{ note: 'giltig' }]);
  });

  it('ny definition: en trasig raderingsstämpel återuppliver inte en post', async () => {
    const db = await open(
      jsonl(
        { ...GOOD, id: 'borta', updated_at: '2026-01-01T09:00:00Z' },
        { ...GOOD, id: 'borta', updated_at: '2026-01-01T10:00:00Z', deleted_at: 'garbage' }
      ),
      viewStatements
    );

    expect(ids(db)).toEqual([]);
  });
});

describe('metrics_long och daily_slices', () => {
  it('ursprunglig definition: ett värde som inte är ett tal fäller metrics_long', async () => {
    const db = await open(
      jsonl({ ...GOOD, id: 'text', values: { a: 'n/a', b: 2 } }),
      oldViewStatements
    );

    expect(() => db.query('SELECT * FROM metrics_long')).toThrow(
      /Conversion Error|Could not convert/
    );
  });

  it('ny definition: hoppar över värden som inte är tal och behåller resten', async () => {
    const db = await open(
      jsonl(
        { ...GOOD, id: 'text', values: { a: 'n/a', b: 2 } },
        { ...GOOD, id: 'nul', values: { a: null, b: 3 } },
        { ...GOOD, id: 'bool', values: { flag: true } }
      ),
      viewStatements
    );

    expect(db.query('SELECT id, metric, value FROM metrics_long ORDER BY id, metric')).toEqual([
      { id: 'bool', metric: 'flag', value: 1 },
      { id: 'nul', metric: 'b', value: 3 },
      { id: 'text', metric: 'b', value: 2 },
    ]);
  });

  it('ursprunglig definition: en ogiltig tidszon fäller daily_slices för alla', async () => {
    const db = await open(
      jsonl(GOOD, { ...GOOD, id: 'mars', tz: 'Mars/Phobos' }),
      oldViewStatements
    );

    expect(() => db.query('SELECT * FROM daily_slices')).toThrow(/Unknown TimeZone/);
  });

  it('ny definition: en ogiltig tidszon byts mot Europe/Stockholm', async () => {
    const db = await open(jsonl(GOOD, { ...GOOD, id: 'mars', tz: 'Mars/Phobos' }), viewStatements);

    expect(db.query('SELECT id, tz FROM active_atoms ORDER BY id')).toEqual([
      { id: 'bra', tz: 'Europe/Stockholm' },
      { id: 'mars', tz: 'Europe/Stockholm' },
    ]);
    expect(db.query('SELECT count(*) AS n FROM daily_slices')).toEqual([{ n: 2 }]);
  });

  it('ny definition: behåller giltiga tidszoner, även med annat skiftläge', async () => {
    const db = await open(
      jsonl(
        { ...GOOD, id: 'ny', tz: 'America/New_York' },
        { ...GOOD, id: 'gemener', tz: 'europe/stockholm' },
        { ...GOOD, id: 'utc', tz: 'UTC' }
      ),
      viewStatements
    );

    expect(db.query('SELECT id, tz FROM active_atoms ORDER BY id')).toEqual([
      { id: 'gemener', tz: 'europe/stockholm' },
      { id: 'ny', tz: 'America/New_York' },
      { id: 'utc', tz: 'UTC' },
    ]);
    expect(db.query('SELECT count(*) AS n FROM daily_slices')).toEqual([{ n: 3 }]);
  });

  it('klipper ett värde proportionellt över lokal midnatt', async () => {
    // 22:00–02:00 lokal tid (Stockholm, UTC+1 i januari) = 21:00Z–01:00Z: två timmar per dygn.
    const db = await open(
      jsonl({
        id: 'natt',
        stream: 'sömn',
        start: '2026-01-10T21:00:00Z',
        end: '2026-01-11T01:00:00Z',
        tz: 'Europe/Stockholm',
        values: { timmar: 4 },
        updated_at: '2026-01-11T01:00:00Z',
      }),
      viewStatements
    );

    expect(
      db.query(
        "SELECT strftime(local_date, '%Y-%m-%d') AS d, sliced_value FROM daily_slices ORDER BY local_date"
      )
    ).toEqual([
      { d: '2026-01-10', sliced_value: 2 },
      { d: '2026-01-11', sliced_value: 2 },
    ]);
  });

  it('räknar dygnet efter postens tidszon, inte UTC', async () => {
    // 23:30–00:30 UTC är 00:30–01:30 i Stockholm: allt hamnar på samma lokala dag.
    const db = await open(
      jsonl({
        id: 'sent',
        stream: 'test',
        start: '2026-01-10T23:30:00Z',
        end: '2026-01-11T00:30:00Z',
        tz: 'Europe/Stockholm',
        values: { v: 10 },
        updated_at: '2026-01-11T00:30:00Z',
      }),
      viewStatements
    );

    expect(
      db.query("SELECT strftime(local_date, '%Y-%m-%d') AS d, sliced_value FROM daily_slices")
    ).toEqual([{ d: '2026-01-11', sliced_value: 10 }]);
  });

  it('ger hela värdet till startdygnet för en post utan sluttid', async () => {
    const db = await open(jsonl({ ...GOOD, id: 'punkt', values: { v: 7 } }), viewStatements);

    expect(
      db.query("SELECT strftime(local_date, '%Y-%m-%d') AS d, sliced_value FROM daily_slices")
    ).toEqual([{ d: '2026-01-01', sliced_value: 7 }]);
  });
});

describe('viewStatements', () => {
  it('ger en tom men frågbar active_atoms när det inte finns några filer', async () => {
    const db = await database;
    for (const sql of viewStatements([])) db.query(sql);

    expect(db.query('SELECT count(*) AS n FROM active_atoms')).toEqual([{ n: 0 }]);
    expect(db.query('SELECT count(*) AS n FROM metrics_long')).toEqual([{ n: 0 }]);
    expect(db.query('SELECT count(*) AS n FROM daily_slices')).toEqual([{ n: 0 }]);
  });

  it('citerar filnamn med apostrof', () => {
    expect(viewStatements(["it's.jsonl"])[0]).toContain("'it''s.jsonl'");
  });
});

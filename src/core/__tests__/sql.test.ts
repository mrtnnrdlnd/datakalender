import { describe, expect, it } from 'vitest';
import { allowSlowDuckDbStart, createTestDuckDb } from '../../test/duckdb';
import { viewStatements } from '../dbViews';
import {
  assertReadOnlySql,
  countAtomsSql,
  sqlString,
  storedAtomRowsSql,
  storedAtomWhere,
  stripSqlLiterals,
} from '../sql';

allowSlowDuckDbStart();

/** Den tidigare kontrollen i querySql, ordagrant. */
const oldGuardAccepts = (sql: string) => /^\s*(SELECT|WITH|DESCRIBE|SHOW|EXPLAIN)\b/i.test(sql);

const accepts = (sql: string) => {
  try {
    assertReadOnlySql(sql);
    return true;
  } catch {
    return false;
  }
};

describe('assertReadOnlySql', () => {
  it.each([
    'SELECT 1',
    'select * from active_atoms',
    '  SELECT 1;',
    'SELECT 1 ;  \n',
    'WITH t AS (SELECT 1 AS x) SELECT x FROM t',
    'DESCRIBE active_atoms',
    'SHOW TABLES',
    'EXPLAIN SELECT 1',
    'EXPLAIN ANALYZE SELECT 1',
    '-- kommentar först\nSELECT 1',
    '/* block */ SELECT 1',
    "SELECT 'a;b' AS text",
    'SELECT "kolumn;namn" FROM (SELECT 1 AS "kolumn;namn")',
    "SELECT 'it''s; fine'",
    'SELECT 1 -- avslutande kommentar; DROP VIEW x',
    'SELECT /* ; */ 1',
    'SELECT $$a;b$$',
  ])('godkänner %j', (sql) => {
    expect(accepts(sql)).toBe(true);
  });

  it.each([
    ['en andra sats', 'SELECT 1; DROP VIEW active_atoms'],
    ['en andra sats efter blanksteg', 'SELECT 1;\n\n  INSERT INTO t VALUES (1)'],
    ['flera satser med avslutande ;', 'SELECT 1; SELECT 2;'],
    ['en dold andra sats efter en kommentar', 'SELECT 1; /* x */ DROP TABLE t'],
    ['DELETE', 'DELETE FROM active_atoms'],
    ['DROP', 'DROP VIEW active_atoms'],
    ['CREATE', 'CREATE TABLE t AS SELECT 1'],
    ['COPY', "COPY (SELECT 1) TO 'x.csv'"],
    ['ATTACH', "ATTACH 'x.db'"],
    ['PRAGMA', 'PRAGMA version'],
    ['EXPLAIN ANALYZE av en skrivande sats', 'EXPLAIN ANALYZE DELETE FROM active_atoms'],
    ['EXPLAIN av CREATE', 'EXPLAIN CREATE TABLE t AS SELECT 1'],
    ['bara en kommentar', '-- bara en kommentar'],
    ['tom text', ''],
    ['bara blanksteg', '   \n  '],
    ['en sträng som aldrig avslutas', "SELECT 'abc"],
    ['ett citerat namn som aldrig avslutas', 'SELECT "abc'],
    ['en blockkommentar som aldrig avslutas', 'SELECT 1 /* oavslutad'],
    ['en dollarsträng som aldrig avslutas', 'SELECT $$abc'],
    [
      'en satsavskiljare efter en sträng som ser ut som slut',
      "SELECT 'a'; DROP VIEW x; SELECT 'b'",
    ],
  ])('avvisar %s', (_name, sql) => {
    expect(accepts(sql)).toBe(false);
  });

  it('ger ett meddelande som säger vad som är fel', () => {
    expect(() => assertReadOnlySql('SELECT 1; SELECT 2')).toThrow('Bara en SQL-sats');
    expect(() => assertReadOnlySql('DROP VIEW x')).toThrow('Endast läsande');
    expect(() => assertReadOnlySql("SELECT 'x")).toThrow('aldrig avslutas');
  });

  it('den tidigare kontrollen släppte igenom det som den nya stoppar', () => {
    for (const sql of [
      'SELECT 1; DROP VIEW active_atoms',
      'EXPLAIN ANALYZE DELETE FROM active_atoms',
      'SELECT 1; INSERT INTO t VALUES (1)',
    ]) {
      expect(oldGuardAccepts(sql)).toBe(true);
      expect(accepts(sql)).toBe(false);
    }
  });

  it('stoppar en andra sats som riktig DuckDB annars hade kört', async () => {
    // Egen instans: testet förstör en vy med DROP VIEW, vilket inte får synas i andra tester.
    const db = await createTestDuckDb();
    for (const sql of viewStatements([])) db.query(sql);
    const attack = 'SELECT 1 AS a; DROP VIEW daily_slices';

    // Utan vakt körs båda satserna: vyn försvinner.
    db.query(attack);
    expect(() => db.query('SELECT * FROM daily_slices')).toThrow(/does not exist/);

    // Med vakt når satsen aldrig motorn.
    expect(accepts(attack)).toBe(false);
  });
});

describe('stripSqlLiterals', () => {
  it('byter ut strängar och citerade namn mot tomma platshållare', () => {
    expect(stripSqlLiterals(`SELECT 'a;b', "c;d" FROM t`)).toBe(`SELECT '', "" FROM t`);
  });

  it('tar bort kommentarer', () => {
    expect(stripSqlLiterals('SELECT 1 -- x; y\n, 2 /* z; */')).toBe('SELECT 1  \n, 2  ');
  });

  it('hanterar nästlade blockkommentarer', () => {
    expect(stripSqlLiterals('SELECT /* a /* b */ ; */ 1')).toBe('SELECT   1');
  });

  it('ger null för oavslutade konstruktioner', () => {
    expect(stripSqlLiterals("SELECT 'x")).toBeNull();
    expect(stripSqlLiterals('SELECT /* x')).toBeNull();
  });
});

describe('sqlString', () => {
  it('citerar och dubblar apostrofer', () => {
    expect(sqlString('abc')).toBe("'abc'");
    expect(sqlString("it's")).toBe("'it''s'");
    expect(sqlString("'; DROP VIEW x; --")).toBe("'''; DROP VIEW x; --'");
  });
});

describe('storedAtomWhere och SQL mot riktig DuckDB', () => {
  const rows = [
    { id: 'demo-1', stream: 'a', tags: { source: 'k1' } },
    { id: 'demo-2', stream: 'b', tags: { source: 'k2' } },
    { id: 'riktig-1', stream: 'a', tags: { source: 'k1' } },
    { id: "ap'ostrof", stream: "str'eam", tags: { source: "k'3" } },
    { id: 'demo_x', stream: 'a', tags: {} },
    { id: 'demoX', stream: 'a', tags: {} },
  ].map((row) => ({
    ...row,
    start: '2026-01-01T08:00:00Z',
    values: { v: 1 },
    updated_at: '2026-01-01T08:00:00Z',
  }));

  // Att starta DuckDB-Wasm tar ~1 s, så testerna delar en instans och bygger om vyerna över sin fil.
  const database = createTestDuckDb();
  let fileCounter = 0;

  async function setup() {
    const db = await database;
    const file = `rader${(fileCounter += 1)}.jsonl`;
    db.registerText(file, rows.map((row) => JSON.stringify(row)).join('\n') + '\n');
    for (const sql of viewStatements([file])) db.query(sql);
    return db;
  }
  const idsOf = (
    db: Awaited<ReturnType<typeof setup>>,
    filter: Parameters<typeof storedAtomRowsSql>[0]
  ) =>
    db
      .query<{ id: string }>(storedAtomRowsSql(filter))
      .map((row) => row.id)
      .sort();

  it('filtrerar på id-prefix utan att tolka _ eller % som jokertecken', async () => {
    const db = await setup();

    expect(idsOf(db, { idPrefix: 'demo-' })).toEqual(['demo-1', 'demo-2']);
    expect(idsOf(db, { idPrefix: 'demo_' })).toEqual(['demo_x']);
  });

  it('filtrerar på stream och tagg, och kombinerar villkor med OCH', async () => {
    const db = await setup();

    expect(idsOf(db, { stream: 'a' })).toEqual(['demo-1', 'demoX', 'demo_x', 'riktig-1']);
    expect(idsOf(db, { stream: 'a', tags: { source: 'k1' } })).toEqual(['demo-1', 'riktig-1']);
    expect(idsOf(db, { tags: { source: 'k2' } })).toEqual(['demo-2']);
  });

  it('klarar apostrofer i värden', async () => {
    const db = await setup();

    expect(idsOf(db, { stream: "str'eam" })).toEqual(["ap'ostrof"]);
    expect(idsOf(db, { tags: { source: "k'3" } })).toEqual(["ap'ostrof"]);
  });

  it('kan inte injiceras genom ett värde', async () => {
    const db = await setup();

    expect(idsOf(db, { stream: "a' OR '1'='1" })).toEqual([]);
    expect(idsOf(db, { idPrefix: "x' OR '1'='1" })).toEqual([]);
  });

  it('ger alla rader utan villkor och räknar med countAtomsSql', async () => {
    const db = await setup();

    expect(storedAtomWhere({})).toBe('TRUE');
    expect(idsOf(db, {})).toHaveLength(rows.length);
    expect(db.query(countAtomsSql({ idPrefix: 'demo-' }))).toEqual([{ n: 2 }]);
  });
});

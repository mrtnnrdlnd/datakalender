import { describe, expect, it } from 'vitest';
import { allowSlowDuckDbStart, createTestDuckDb } from '../duckdb';

allowSlowDuckDbStart();

describe('createTestDuckDb', () => {
  it('kör riktig DuckDB i Node', async () => {
    const db = await createTestDuckDb();

    expect(db.query<{ n: number }>('SELECT 40 + 2 AS n')).toEqual([{ n: 42 }]);
  });

  it('läser en registrerad JSONL-fil', async () => {
    const db = await createTestDuckDb();
    db.registerText('rader.jsonl', '{"a":1}\n{"a":2}\n');

    const rows = db.query<{ a: number }>(
      "SELECT a FROM read_json(['rader.jsonl'], format='newline_delimited') ORDER BY a"
    );

    expect(rows.map((row) => row.a)).toEqual([1, 2]);
  });
});

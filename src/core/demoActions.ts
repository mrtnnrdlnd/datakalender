import { querySql, refreshDb } from './db';
import { appendAtoms } from './storage';
import { buildTombstoneAtom, StoredAtomRow } from './connectionMapping';

/** Demoposterna har id som börjar med "demo-" (se buildDemoAtoms). */
const DEMO_FILTER = "id LIKE 'demo-%'";

export async function demoAtomCount(): Promise<number> {
  const rows = await querySql<{ n: number }>(
    `SELECT COUNT(*) AS n FROM active_atoms WHERE ${DEMO_FILTER}`
  );
  return Number(rows[0]?.n ?? 0);
}

/**
 * Mjukraderar alla demoposter. Raderna skrivs som tombstone med deleted_at, så
 * historiken finns kvar men posterna försvinner ur vyerna och hjulet.
 */
export async function deleteDemoAtoms(): Promise<number> {
  const rows = await querySql<StoredAtomRow>(`
    SELECT
      id,
      stream,
      strftime(start AT TIME ZONE 'UTC', '%Y-%m-%dT%H:%M:%SZ') AS start,
      tz,
      CAST(values AS VARCHAR) AS values,
      CAST(tags AS VARCHAR) AS tags,
      note
    FROM active_atoms
    WHERE ${DEMO_FILTER}
  `);

  if (rows.length === 0) return 0;

  const now = new Date().toISOString();
  await appendAtoms(rows.map((row) => buildTombstoneAtom(row, now)));
  await refreshDb();
  return rows.length;
}

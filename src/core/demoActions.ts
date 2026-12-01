import { querySql, queryStoredAtomRows, refreshDb } from './db';
import { appendAtoms } from './storage';
import { buildTombstoneAtom } from './connectionMapping';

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
  const rows = await queryStoredAtomRows(DEMO_FILTER);

  if (rows.length === 0) return 0;

  const now = new Date().toISOString();
  await appendAtoms(rows.map((row) => buildTombstoneAtom(row, now)));
  await refreshDb();
  return rows.length;
}

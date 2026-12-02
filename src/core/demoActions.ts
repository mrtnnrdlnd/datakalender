import { countActiveAtoms, queryStoredAtomRows, refreshDb, type StoredAtomFilter } from './db';
import { appendAtoms } from './storage';
import { buildTombstoneAtom } from './connectionMapping';

/** Demoposterna har id som börjar med "demo-" (se buildDemoAtoms). */
const DEMO_ATOMS: StoredAtomFilter = { idPrefix: 'demo-' };

export function demoAtomCount(): Promise<number> {
  return countActiveAtoms(DEMO_ATOMS);
}

/**
 * Mjukraderar alla demoposter. Raderna skrivs som tombstone med deleted_at, så
 * historiken finns kvar men posterna försvinner ur vyerna och hjulet.
 */
export async function deleteDemoAtoms(): Promise<number> {
  const rows = await queryStoredAtomRows(DEMO_ATOMS);

  if (rows.length === 0) return 0;

  const now = new Date().toISOString();
  await appendAtoms(rows.map((row) => buildTombstoneAtom(row, now)));
  await refreshDb();
  return rows.length;
}

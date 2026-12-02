import { AtomSchema, type Atom } from './schema';

/** En rad ur active_atoms, så som loadActiveAtoms frågar efter den (värden som text). */
export interface ActiveAtomRow {
  id: string;
  stream: string;
  start: string | number;
  end: string | number | null;
  tz: string;
  values: string | null;
  tags: string | null;
  note: string | null;
  updated_at: string | number;
}

export interface ParsedAtomRows {
  atoms: Atom[];
  /** Rader som inte höll för AtomSchema och därför hoppades över. */
  skipped: { id: string; reason: string }[];
}

/** Markör för text som inte går att tolka. Schemat avvisar den, medan undefined skulle bli standardvärdet {}. */
const INVALID = Symbol('invalid json');

function parseJson(text: string | null): unknown {
  if (text === null) return {};
  try {
    return JSON.parse(text);
  } catch {
    return INVALID;
  }
}

/**
 * Gör om databasrader till poster och kontrollerar dem mot AtomSchema, som är sanningen om hur en
 * post ser ut. En rad som inte stämmer (t.ex. ett mätvärde som inte är ett tal) hoppas över i stället
 * för att nå ritningen, där ett värde som inte är ett tal skulle ge NaN i färger och grafer.
 */
export function parseAtomRows(rows: ActiveAtomRow[]): ParsedAtomRows {
  const atoms: Atom[] = [];
  const skipped: ParsedAtomRows['skipped'] = [];

  for (const row of rows) {
    const parsed = AtomSchema.safeParse({
      id: row.id,
      stream: row.stream,
      start: String(row.start),
      end: row.end ? String(row.end) : null,
      tz: row.tz || 'Europe/Stockholm',
      values: parseJson(row.values),
      tags: parseJson(row.tags),
      note: row.note ?? undefined,
      updated_at: String(row.updated_at),
      deleted_at: null,
    });

    if (parsed.success) {
      atoms.push(parsed.data);
    } else {
      const issue = parsed.error.issues[0];
      skipped.push({
        id: row.id,
        reason: `${issue.path.join('.') || 'rad'}: ${issue.message}`,
      });
    }
  }

  return { atoms, skipped };
}

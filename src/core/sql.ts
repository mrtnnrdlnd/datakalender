/** Ett SQL-textvärde: `it's` blir `'it''s'`. */
export function sqlString(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/**
 * Tar bort kommentarer och byter ut textliteraler och citerade namn mot tomma platshållare, så att
 * det som är kvar är SQL-koden själv. Då kan en `;` i en sträng eller kommentar inte förväxlas med en
 * satsavskiljare. Ger null när en sträng, ett citerat namn eller en kommentar aldrig avslutas.
 */
export function stripSqlLiterals(sql: string): string | null {
  let code = '';
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (ch === '-' && next === '-') {
      const end = sql.indexOf('\n', i);
      i = end === -1 ? sql.length : end;
      code += ' ';
    } else if (ch === '/' && next === '*') {
      // DuckDB tillåter nästlade blockkommentarer.
      let depth = 1;
      i += 2;
      while (i < sql.length && depth > 0) {
        if (sql[i] === '/' && sql[i + 1] === '*') {
          depth += 1;
          i += 2;
        } else if (sql[i] === '*' && sql[i + 1] === '/') {
          depth -= 1;
          i += 2;
        } else {
          i += 1;
        }
      }
      if (depth > 0) return null;
      code += ' ';
    } else if (ch === "'" || ch === '"') {
      i += 1;
      for (;;) {
        if (i >= sql.length) return null;
        if (sql[i] === ch) {
          if (sql[i + 1] === ch) {
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      code += `${ch}${ch}`;
    } else if (ch === '$' && next === '$') {
      const end = sql.indexOf('$$', i + 2);
      if (end === -1) return null;
      i = end + 2;
      code += "''";
    } else {
      code += ch;
      i += 1;
    }
  }
  return code;
}

const READ_ONLY_START =
  /^(?:SELECT|WITH|DESCRIBE|SHOW)\b|^EXPLAIN(?:\s+ANALYZE)?\s+(?:SELECT|WITH)\b/i;

/**
 * Kontrollerar att texten är en enda läsande sats. DuckDB kör alla satser i ett anrop, så
 * `SELECT 1; DROP VIEW active_atoms` skulle annars passera en kontroll av bara första ordet.
 * Kastar ett felmeddelande som agenten kan rätta sig efter.
 */
export function assertReadOnlySql(sql: string): void {
  const code = stripSqlLiterals(sql);
  if (code === null) {
    throw new Error(
      'SQL-frågan har en sträng, ett citerat namn eller en kommentar som aldrig avslutas.'
    );
  }

  const statement = code.trim().replace(/;\s*$/, '').trim();
  if (statement.includes(';')) {
    throw new Error('Bara en SQL-sats åt gången är tillåten. Ta bort allt efter första ;.');
  }
  if (!READ_ONLY_START.test(statement)) {
    throw new Error(
      'Endast läsande SQL-frågor (SELECT, WITH, DESCRIBE, SHOW eller EXPLAIN av en SELECT) är tillåtna.'
    );
  }
}

/** Urval av lagrade rader. Alla angivna villkor måste stämma. */
export interface StoredAtomFilter {
  /** Id som börjar med texten. */
  idPrefix?: string;
  stream?: string;
  /** Nyckel i `tags` med exakt värde, t.ex. `{ source: 'koppling-1' }`. */
  tags?: Record<string, string>;
}

/** WHERE-villkoret för ett urval. Texten är alltid citerad här, så anroparna slipper bygga SQL själva. */
export function storedAtomWhere(filter: StoredAtomFilter): string {
  const conditions: string[] = [];
  if (filter.idPrefix !== undefined) {
    conditions.push(`left(id, ${filter.idPrefix.length}) = ${sqlString(filter.idPrefix)}`);
  }
  if (filter.stream !== undefined) {
    conditions.push(`stream = ${sqlString(filter.stream)}`);
  }
  for (const [key, value] of Object.entries(filter.tags ?? {})) {
    conditions.push(
      `json_extract_string(tags, ${sqlString(`$."${key.replace(/"/g, '')}"`)}) = ${sqlString(value)}`
    );
  }
  return conditions.length > 0 ? conditions.join(' AND ') : 'TRUE';
}

/** Rader i det format som tombstones byggs av (se buildTombstoneAtom). */
export function storedAtomRowsSql(filter: StoredAtomFilter): string {
  return `
    SELECT
      id,
      stream,
      strftime(start AT TIME ZONE 'UTC', '%Y-%m-%dT%H:%M:%SZ') AS start,
      tz,
      CAST(values AS VARCHAR) AS values,
      CAST(tags AS VARCHAR) AS tags,
      note
    FROM active_atoms
    WHERE ${storedAtomWhere(filter)}
  `;
}

export function countAtomsSql(filter: StoredAtomFilter): string {
  return `SELECT COUNT(*) AS n FROM active_atoms WHERE ${storedAtomWhere(filter)}`;
}

/** Alla aktiva poster utom interna streams (de som börjar med _), äldst först. */
export const ACTIVE_ATOMS_SQL = `
    SELECT
      id,
      stream,
      strftime(start AT TIME ZONE 'UTC', '%Y-%m-%dT%H:%M:%SZ') AS start,
      CASE WHEN "end" IS NOT NULL THEN strftime("end" AT TIME ZONE 'UTC', '%Y-%m-%dT%H:%M:%SZ') ELSE NULL END AS "end",
      tz,
      CAST(values AS VARCHAR) AS values,
      CAST(tags AS VARCHAR) AS tags,
      note,
      strftime(updated_at AT TIME ZONE 'UTC', '%Y-%m-%dT%H:%M:%SZ') AS updated_at
    FROM active_atoms
    WHERE left(stream, 1) <> '_'
    ORDER BY start ASC
  `;

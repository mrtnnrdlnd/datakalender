const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
const MIN_SAFE_BIGINT = BigInt(Number.MIN_SAFE_INTEGER);

/**
 * Gör om ett värde till något som `JSON.stringify` klarar. DuckDB/Arrow ger
 * 64-bitarskolumner som BigInt, och Date-instanser blir inte heller JSON utan
 * vidare — båda kraschar LLM-anropet när verktygsresultatet serialiseras.
 *
 * BigInt inom det säkra heltalsintervallet blir number, annars en sträng så att
 * inga siffror tappas.
 */
export function toPlainValue(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return null;

  switch (typeof value) {
    case 'bigint':
      return value >= MIN_SAFE_BIGINT && value <= MAX_SAFE_BIGINT
        ? Number(value)
        : value.toString();
    case 'number':
    case 'string':
    case 'boolean':
      return value;
    case 'object':
      break;
    default:
      return String(value);
  }

  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map((entry) => toPlainValue(entry, depth + 1));
  if (depth > 6) return String(value);

  const plain: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    plain[key] = toPlainValue(entry, depth + 1);
  }
  return plain;
}

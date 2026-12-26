import { z } from 'zod';
import type { AgentToolPlugin } from './types';

/** Gör DuckDB-fel begripliga för modellen så att den kan rätta frågan själv. */
export function describeSqlError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);

  if (/Binder Error/i.test(message) && /timezone|epoch_ms/i.test(message)) {
    return `${message}\nTips: start, "end" och updated_at är redan TIMESTAMPTZ. Använd start AT TIME ZONE 'Europe/Stockholm' eller timezone(tz, start) — inte epoch_ms(start) AT TIME ZONE ....`;
  }

  if (/Catalog Error/i.test(message) && /Table with name/i.test(message)) {
    return `${message}\nTips: använd active_atoms, metrics_long eller daily_slices.`;
  }

  return `${message}\nRätta frågan och försök igen.`;
}

const QuerySqlParams = z.object({
  sql: z.string().describe('Giltig SELECT- eller WITH-fråga i DuckDB SQL.'),
});

export const querySqlTool: AgentToolPlugin<z.infer<typeof QuerySqlParams>> = {
  name: 'query_sql',
  description:
    'Kör en läsande DuckDB SQL-fråga mot active_atoms, metrics_long eller daily_slices.',
  parameters: QuerySqlParams,
  promptRules: [
    'Kör alltid query_sql för att utforska aktiva streams/metrics innan du gissar kolumnnamn.',
    `Tidskolumnerna start, "end" och updated_at är TIMESTAMPTZ. Använd timezone(tz, start) eller start AT TIME ZONE 'Europe/Stockholm' — epoch_ms(start) ger BIGINT och kan inte användas med AT TIME ZONE.`,
  ],
  async execute({ sql }, ctx) {
    try {
      const rows = await ctx.querySql(sql);
      return { ok: true, rowCount: rows.length, rows: rows.slice(0, 100) };
    } catch (error) {
      return { ok: false, error: describeSqlError(error) };
    }
  },
};

import { generateText, tool, CoreMessage } from 'ai';
import { createOpenAI } from '@ai-sdk/openai';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { z } from 'zod';
import { AtomMutationSchema, AtomSchema, ViewSpecSchema, ViewSpec } from './schema';
import { appendAtoms, getConfig, syncWithGithub } from './storage';
import { querySql, refreshDb } from './db';

function resolveModel(cfg: NonNullable<Awaited<ReturnType<typeof getConfig>>>) {
  switch (cfg.provider) {
    case 'openai':
      return createOpenAI({ apiKey: cfg.apiKey })(cfg.model || 'gpt-4o');
    case 'anthropic':
      return createAnthropic({
        apiKey: cfg.apiKey,
        headers: { 'anthropic-dangerous-direct-browser-access': 'true' },
      })(cfg.model || 'claude-sonnet-4-20250514');
    case 'google':
      return createGoogleGenerativeAI({ apiKey: cfg.apiKey })(cfg.model || 'gemini-2.5-pro');
  }
}

export async function runAgentTurn(
  messages: CoreMessage[],
  onDataChanged?: () => Promise<void>,
  onViewChange?: (spec: ViewSpec) => void
) {
  const cfg = await getConfig();
  if (!cfg?.apiKey) throw new Error('API-nyckel saknas i inställningarna.');

  const localTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Stockholm';
  const nowIso = new Date().toISOString();

  const systemPrompt = [
    `Du är en analytisk kalender- och dataagent.`,
    `Aktuell tid (UTC): ${nowIso}. Användarens tidszon: ${localTz}.`,
    `Databasvyer i DuckDB:`,
    `- active_atoms(id, stream, start, "end", tz, values, tags, note)`,
    `- metrics_long(id, stream, start, "end", tz, tags, metric, value)`,
    `- daily_slices(id, stream, tz, tags, metric, local_date, sliced_value) -- använd denna för dygns-/vecko-/månadsaggregeringar.`,
    `Regler:`,
    `1. Kör alltid query_sql för att utforska aktiva streams/metrics innan du gissar kolumnnamn.`,
    `2. Använd mutate_atoms med dry_run=true först och be om bekräftelse innan du skriver med dry_run=false.`,
    `3. Använd set_view när användaren ber om att visualisera data, zooma in på en period i årshjulet eller visa ett diagram.`, 
    `   plot är en serialiserbar Plot-spec som skickas nästan direkt till @observablehq/plot: { options: { scales, axes, legend, facet, ... }, marks: [{ type: 'barY', data: [...], options: { x, y, fill, ... } }] }.`, 
    `   wheel styr årshjulet: { tracks: [{ mark, stream, metric, color, yTrack }], calendar: { columnUnit: 'week' | 'day' | 'hour' }, zoom, focusStart, focusEnd }.`,
    `   calendar.columnUnit: week = 7 dygnsringar per veckokolumn, day = 1 ring per dygnskolumn, hour = 1 ring per timkolumn.`,
  ].join('\n');

  return generateText({
    model: resolveModel(cfg),
    system: systemPrompt,
    messages,
    maxSteps: 8,
    tools: {
      query_sql: tool({
        description: 'Kör en läsande DuckDB SQL-fråga mot active_atoms, metrics_long eller daily_slices.',
        parameters: z.object({
          sql: z.string().describe('Giltig SELECT- eller WITH-fråga i DuckDB SQL.'),
        }),
        execute: async ({ sql }) => {
          const rows = await querySql(sql);
          return { rowCount: rows.length, rows: rows.slice(0, 100) };
        },
      }),

      mutate_atoms: tool({
        description: 'Skapa, uppdatera eller mjukradera (sätt deleted_at) kalender- och dataposter.',
        parameters: z.object({
          atoms: z.array(AtomMutationSchema),
          commitMessage: z.string().default('agent: uppdaterade poster'),
          dry_run: z.boolean().default(true),
        }),
        execute: async ({ atoms, commitMessage, dry_run }) => {
          const now = new Date().toISOString();
          const prepared = atoms.map((a) =>
            AtomSchema.parse({
              ...a,
              id: a.id ?? crypto.randomUUID(),
              updated_at: now,
            })
          );

          if (dry_run) {
            return {
              status: 'dry_run',
              previewCount: prepared.length,
              preview: prepared,
              instruction: 'Visa ändringen för användaren och invänta bekräftelse innan dry_run=false.',
            };
          }

          const paths = await appendAtoms(prepared);
          await refreshDb();
          await onDataChanged?.();
          if (cfg.githubToken && cfg.githubOwner && cfg.githubRepo) {
            await syncWithGithub(commitMessage);
          }
          return { status: 'committed', count: prepared.length, paths };
        },
      }),

      set_view: tool({
        description:
          'Styr årshjulet eller rita en analysgraf. plot skickas nästan 1:1 till @observablehq/plot (options + marks med typ, data och mark-options, inkl. facet); wheel styr spår, zoom och fokus i årshjulet.',
        parameters: ViewSpecSchema,
        execute: async (spec) => {
          onViewChange?.(spec);
          return { status: 'updated', applied: spec };
        },
      }),
    },
  });
}

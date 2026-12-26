import { z } from 'zod';
import { AtomMutationInputSchema } from '../../domain';
import { prepareAtomMutation } from '../../core/atomMutation';
import type { AgentToolPlugin } from './types';

const MutateAtomsParams = z.object({
  atoms: z.array(AtomMutationInputSchema),
  commitMessage: z.string().default('agent: uppdaterade poster'),
  dry_run: z.boolean().default(true),
});

export const mutateAtomsTool: AgentToolPlugin<z.infer<typeof MutateAtomsParams>> = {
  name: 'mutate_atoms',
  description:
    'Skapa, uppdatera eller mjukradera (sätt deleted_at) kalender- och dataposter. Skriv detaljerade rader — en post per observation; aggregering görs i SQL/vyerna. start/end får vara ISO 8601 med offset eller YYYY-MM-DD (midnatt UTC); tider utan offset tolkas som UTC.',
  parameters: MutateAtomsParams,
  promptRules: [
    'Använd mutate_atoms med dry_run=true först och be om bekräftelse innan du skriver med dry_run=false.',
    'Skriv extern data som Atom-rader med mutate_atoms eller via en koppling: stream = datakällans namn (t.ex. "weather" eller "stock:AAPL"), start = ISO 8601 med offset eller YYYY-MM-DD (midnatt UTC), values = numeriska fält med enhet i namnet (t.ex. { temp_c: 4.2 }). Skriv detaljerade observationer — en rad per timme/dygn — och låt query_sql, daily_slices eller grafens aggregate räkna fram vecko-/månadsaggregat.',
  ],
  async execute({ atoms, commitMessage, dry_run }, ctx) {
    try {
      const now = new Date().toISOString();
      const prepared = atoms.map((a) => prepareAtomMutation(a, now, crypto.randomUUID()));

      if (dry_run) {
        return {
          status: 'dry_run',
          previewCount: prepared.length,
          preview: prepared,
          instruction:
            'Visa ändringen för användaren och invänta bekräftelse innan dry_run=false.',
        };
      }

      const paths = await ctx.appendAtoms(prepared);
      await ctx.onDataChanged?.();
      if (ctx.config.githubToken && ctx.config.githubOwner && ctx.config.githubRepo) {
        await ctx.syncRemote(commitMessage);
      }
      return { status: 'committed', count: prepared.length, paths };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  },
};

import { z } from 'zod';
import type { AgentToolPlugin } from './types';

const DeleteDemoParams = z.object({
  dry_run: z
    .boolean()
    .default(true)
    .describe('true = visa bara hur många poster som skulle tas bort.'),
});

export const deleteDemoDataTool: AgentToolPlugin<z.infer<typeof DeleteDemoParams>> = {
  name: 'delete_demo_data',
  description:
    'Tar bort alla demoposter (id börjar med demo-) som skapats med "Ladda demodata". Kör med dry_run=true först och be om bekräftelse.',
  parameters: DeleteDemoParams,
  promptRules: [
    'Demodata: poster med id som börjar med demo- tas bort med delete_demo_data (dry_run=true först, sedan dry_run=false efter bekräftelse) i stället för SQL.',
  ],
  async execute({ dry_run }, ctx) {
    try {
      const count = await ctx.demoAtomCount();
      if (count === 0) {
        return { ok: true, status: 'empty', message: 'Det finns inga demoposter.' };
      }

      if (dry_run) {
        return {
          ok: true,
          status: 'dry_run',
          count,
          instruction:
            'Visa antalet för användaren och kör med dry_run=false först efter bekräftelse.',
        };
      }

      const removed = await ctx.deleteDemoAtoms();
      await ctx.onDataChanged?.();
      return { ok: true, status: 'deleted', removed };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  },
};

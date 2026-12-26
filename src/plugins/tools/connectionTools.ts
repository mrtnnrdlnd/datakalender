import { z } from 'zod';
import {
  RunConnectionInputSchema,
  SaveConnectionInputSchema,
  type RunConnectionInput,
  type SaveConnectionInput,
} from '../../domain';
import type { AgentToolPlugin } from './types';

export const saveConnectionTool: AgentToolPlugin<SaveConnectionInput> = {
  name: 'save_connection',
  description:
    'Skapar eller uppdaterar en sparad koppling som appen sedan hämtar själv enligt intervalMinutes. kind="json" beskriver hur ett API-svar blir Atom-rader; kind="ics" prenumererar på en iCal/ICS-kalender.',
  parameters: SaveConnectionInputSchema,
  promptRules: [
    'Återkommande data: sätt upp en sparad koppling med save_connection i stället för engångshämtningar och kör run_connection direkt efteråt för att verifiera. reconcile (standard true) mjukraderar borttagna poster; sätt false för rullande fönster (prognoser).',
  ],
  async execute(input, ctx) {
    try {
      const connection = await ctx.upsertConnection(input);
      return {
        status: 'saved',
        connection,
        instruction:
          'Kör run_connection med samma id för att verifiera att raderna skrivs, och berätta för användaren vilken stream och vilket intervall kopplingen fick.',
      };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  },
};

const EmptyParams = z.object({});

export const listConnectionsTool: AgentToolPlugin<z.infer<typeof EmptyParams>> = {
  name: 'list_connections',
  description:
    'Listar sparade datakopplingar med intervall, senaste körning och eventuellt fel.',
  parameters: EmptyParams,
  async execute(_input, ctx) {
    return { connections: await ctx.listConnections() };
  },
};

export const runConnectionTool: AgentToolPlugin<RunConnectionInput> = {
  name: 'run_connection',
  description:
    'Kör en sparad koppling nu: hämtar API:et och skriver Atom-rader. Använd direkt efter save_connection för att verifiera.',
  parameters: RunConnectionInputSchema,
  async execute({ id, limit }, ctx) {
    const connection = (await ctx.listConnections()).find((c) => c.id === id);
    if (!connection) return { ok: false, error: `Ingen koppling med id "${id}".` };
    const result = await ctx.runConnection(connection, limit);
    if (result.ok) await ctx.onDataChanged?.();
    return result;
  },
};

const DeleteConnectionParams = z.object({
  id: z.string().describe('Kopplingens id.'),
});

export const deleteConnectionTool: AgentToolPlugin<z.infer<typeof DeleteConnectionParams>> = {
  name: 'delete_connection',
  description:
    'Tar bort en sparad datakoppling. Atom-raderna som redan skrivits ligger kvar i kalendern.',
  parameters: DeleteConnectionParams,
  async execute({ id }, ctx) {
    return { removed: await ctx.deleteConnection(id) };
  },
};

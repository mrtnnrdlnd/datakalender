import type { ConnectorPlugin } from './types';
import { mapRowsToAtoms, rowsFromPayload } from '../../core/connectionMapping';

function withHint(error: string, hint?: string): string {
  return hint ? `${error}\n${hint}` : error;
}

export const jsonConnectorPlugin: ConnectorPlugin = {
  kind: 'json',
  label: 'API',
  promptGuide:
    "kind='json': anger url, path, layout ('rows' = array av poster, 'columns' = parallella arrayer som i Open-Meteos hourly), timeField, timeFormat, valueFields (API-fält → metriknamn) och intervalMinutes (0 = bara manuellt).",
  async load(connection, ctx) {
    const response = await ctx.http.fetchJson({
      url: connection.url,
      headers: connection.headers,
      path: connection.path,
      limit: ctx.limit,
    });

    if (!response.ok) {
      return { ok: false, message: withHint(response.error, response.hint) };
    }

    if (response.format !== 'json' || response.preview === undefined) {
      return {
        ok: false,
        message: 'Svaret var inte JSON — kopplingen kräver ett API som svarar med JSON.',
      };
    }

    const rows = rowsFromPayload(connection.layout, response.preview);
    const atoms = mapRowsToAtoms(connection, rows.slice(0, ctx.limit), ctx.nowIso);

    if (atoms.length === 0) {
      return {
        ok: false,
        message:
          'Inga rader med både tid och numeriska värden hittades — kontrollera layout, path, timeField och valueFields.',
      };
    }

    return {
      ok: true,
      atoms,
      truncated: rows.length > ctx.limit || response.truncated === true,
    };
  },
};

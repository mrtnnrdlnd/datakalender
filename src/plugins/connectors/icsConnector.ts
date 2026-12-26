import type { ConnectorPlugin } from './types';
import { mapIcsEventsToAtoms, parseIcsEvents } from '../../core/ics';

function withHint(error: string, hint?: string): string {
  return hint ? `${error}\n${hint}` : error;
}

export const icsConnectorPlugin: ConnectorPlugin = {
  kind: 'ics',
  label: 'kalender',
  promptGuide:
    "kind='ics': kalenderprenumeration med url, stream (t.ex. \"kalender:arbete\"), tz och intervalMinutes (t.ex. 360). timeField och valueFields behövs inte, och webcal:// fungerar också.",
  async load(connection, ctx) {
    const response = await ctx.http.fetchText({
      url: connection.url,
      headers: connection.headers,
    });

    if (!response.ok) {
      return { ok: false, message: withHint(response.error, response.hint) };
    }

    const events = parseIcsEvents(response.text, { tz: connection.tz });
    const atoms = mapIcsEventsToAtoms(connection, events, ctx.nowIso);

    if (atoms.length === 0) {
      return {
        ok: false,
        message:
          'Inga VEVENT-händelser hittades — kontrollera att URL:en pekar på en ICS-kalender (webcal:// byts automatiskt till https://).',
      };
    }

    return {
      ok: true,
      atoms: atoms.slice(0, ctx.limit),
      truncated: atoms.length > ctx.limit,
    };
  },
};

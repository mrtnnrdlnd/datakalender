import { FetchUrlInputSchema, type FetchUrlInput } from '../../domain';
import type { AgentToolPlugin } from './types';

export const fetchUrlTool: AgentToolPlugin<FetchUrlInput> = {
  name: 'fetch_url',
  description:
    'Hämtar extern data (väder, aktier, valutor, statistik …) med en GET direkt från webbläsaren. Svaret samplas: limit första poster, och path pekar ut listan i svaret. Används för engångshämtningar och för att prova en URL innan en koppling sparas.',
  parameters: FetchUrlInputSchema,
  promptRules: [
    'Extern data: använd fetch_url för engångshämtningar eller för att prova en URL. Anropet sker i webbläsaren (kräver CORS). Skicka aldrig användarens kalenderinnehåll eller poster till ett externt API utan att användaren uttryckligen bett om det.',
  ],
  async execute(input, ctx) {
    return ctx.http.fetchJson(input);
  },
};

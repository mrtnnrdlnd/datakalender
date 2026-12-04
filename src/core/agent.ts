import { generateText, tool, CoreMessage } from 'ai';
import { createOpenAI } from '@ai-sdk/openai';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { z } from 'zod';
import {
  AtomMutationInputSchema,
  CalendarSpec,
  DEFAULT_MODELS,
  FetchUrlInputSchema,
  GogLayer,
  RunConnectionInputSchema,
  SaveConnectionInputSchema,
  ViewSpecSchema,
  ViewSpec,
} from './schema';
import { appendAtoms, getConfig, syncWithGithub } from './storage';
import { querySql, refreshDb } from './db';
import { prepareAtomMutation } from './atomMutation';
import { fetchExternalData } from './externalData';
import { deleteConnection, getConnections, runConnection, upsertConnection } from './connections';
import { describeViewForPrompt } from './viewContext';
import { PROVIDERS, providerLabel } from './providers';
import { describeAgentError } from './llmErrors';
import { deleteDemoAtoms, demoAtomCount } from './demoActions';
import { getReasoningRequest, ReasoningRequest } from './reasoning';

/** Den aktiva vyns kontext, så att agenten vet vad användaren tittar på. */
export interface AgentViewContext {
  name: string;
  streams: string[];
  layers: GogLayer[];
  calendar: CalendarSpec;
  zoom: number;
  centerTime: number;
  focusStart?: string;
  focusEnd?: string;
}

export interface AgentTurnOptions {
  view?: AgentViewContext;
  viewNames?: string[];
  onDataChanged?: () => Promise<void>;
  onViewChange?: (spec: ViewSpec) => void;
  /** Returnerar false när ingen vy har det namnet. */
  onSwitchView?: (name: string) => boolean;
  /** Skapar en vy som ärver den aktiva vyns data och gör den aktiv. */
  onCreateView?: (name: string) => void;
}

function resolveModel(
  cfg: NonNullable<Awaited<ReturnType<typeof getConfig>>>,
  reasoning: ReasoningRequest
) {
  switch (cfg.provider) {
    case 'openai':
      return createOpenAI({ apiKey: cfg.apiKey })(
        cfg.model || DEFAULT_MODELS.openai,
        reasoning.openaiEffort ? { reasoningEffort: reasoning.openaiEffort } : undefined
      );
    case 'anthropic':
      return createAnthropic({
        apiKey: cfg.apiKey,
        headers: { 'anthropic-dangerous-direct-browser-access': 'true' },
      })(cfg.model || DEFAULT_MODELS.anthropic);
    case 'google':
      return createGoogleGenerativeAI({ apiKey: cfg.apiKey })(cfg.model || DEFAULT_MODELS.google);
    case 'deepseek':
      // DeepSeek är OpenAI-kompatibelt: samma klient, men annan baseURL.
      // Standardläget 'compatible' låter bli OpenAI-specifika fält som DeepSeek inte känner igen.
      return createOpenAI({
        apiKey: cfg.apiKey,
        baseURL: PROVIDERS.deepseek.baseUrl,
        name: 'deepseek',
      })(cfg.model || DEFAULT_MODELS.deepseek);
  }
}

export async function runAgentTurn(messages: CoreMessage[], options: AgentTurnOptions = {}) {
  const { view, viewNames = [], onDataChanged, onViewChange, onSwitchView, onCreateView } = options;
  const cfg = await getConfig();
  if (!cfg?.apiKey) throw new Error('API-nyckel saknas i inställningarna.');

  const reasoning = getReasoningRequest(cfg);
  type ProviderOptions = NonNullable<Parameters<typeof generateText>[0]['providerOptions']>;
  const providerOptions: ProviderOptions = {};
  if (reasoning.anthropicDisabled) {
    providerOptions.anthropic = { thinking: { type: 'disabled' } };
  } else if (reasoning.anthropicBudget) {
    providerOptions.anthropic = {
      thinking: { type: 'enabled', budgetTokens: reasoning.anthropicBudget },
    };
  }
  if (reasoning.googleBudget !== undefined) {
    providerOptions.google = { thinkingConfig: { thinkingBudget: reasoning.googleBudget } };
  }

  const localTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Stockholm';
  const nowIso = new Date().toISOString();

  const viewLines = view ? describeViewForPrompt(view, view.zoom) : [];
  if (viewNames.length > 0) {
    viewLines.push(`Sparade vyer: ${viewNames.join(', ')}.`);
  }

  const systemPrompt = [
    `Du är en analytisk kalender- och dataagent.`,
    `Aktuell tid (UTC): ${nowIso}. Användarens tidszon: ${localTz}.`,
    ...viewLines,
    `Databasvyer i DuckDB:`,
    `- active_atoms(id, stream, start, "end", tz, values, tags, note)`,
    `- metrics_long(id, stream, start, "end", tz, tags, metric, value)`,
    `- daily_slices(id, stream, tz, tags, metric, local_date, sliced_value) -- använd denna för dygns-/vecko-/månadsaggregeringar.`,
    `Regler:`,
    `1. Kör alltid query_sql för att utforska aktiva streams/metrics innan du gissar kolumnnamn.`,
    `   Tidskolumnerna start, "end" och updated_at är TIMESTAMPTZ. Använd timezone(tz, start) eller start AT TIME ZONE 'Europe/Stockholm' — epoch_ms(start) ger BIGINT och kan inte användas med AT TIME ZONE.`,
    `2. Använd mutate_atoms med dry_run=true först och be om bekräftelse innan du skriver med dry_run=false.`,
    `3. Visualisera alltid i årshjulets yttre GoG-band med set_view — rita aldrig grafer som bilder, tabeller eller ASCII i chatten.`,
    `   wheel.tracks följer Observable Plot:s kanaler: [{ id, mark, x, y, color, facet, stream, yTrack, … }]. mark: line | area | step | point | bar | boxplot | errorbar | band | heatmap | text | interval | rule.`,
    `   x är tiden ('start' standard eller 'end'); y är metric i Atom.values (t.ex. 'temp_c'); metric är äldre alias. color är '#hex' eller en kanal ('stream'/'tags.<namn>'/metric); facet ('stream'/'tags.<namn>') ger en rad per grupp från yTrack. yTrack är radnumret i bandet (0 = innerst, närmast kalendern).`,
    `   Mark-specifika kanaler: y1/y2 för errorbar/band (metricnamn; annars min/max ur kolumnen), text för text (fält eller mall med {value}, {stream}, {x}), boxplot använder råvärdena i kolumnen och heatmap färgar per värde.`,
    `   Välj mark efter syfte: line/step för tidsserier, bar för kolumnvärden, boxplot för fördelning per kolumn, errorbar/band för y1/y2 eller min/max, heatmap för täthet och text för annotationer. facet skapar en rad per grupp — sätt yTrack så raderna inte krockar med andra spår.`,
    `   Spårets inställningar: aggregate ('sum' standard | 'mean' | 'min' | 'max' | 'count' | 'none'). 'none' ritar varje post för sig, även när kalendern visas i dagar eller veckor, i stället för att summeras per cell. yMin/yMax låser skalans gränser, unit visas vid y-axelns topp, showLabels + labelDecimals visar värdetext vid punkterna och showAxis visar min/mitt/max på en värdeaxel.`,
    `   När flera spår delar samma yTrack får de separata y-axlar bredvid varandra, så siffrorna inte hamnar ovanpå varandra.`,
    `   Legends ritas automatiskt när ett spår har flera color-grupper eller är en heatmap.`,
    `   color kan också vara en färgskala: { type:'threshold', domain:[0], range:['#3b82f6','#ef4444'] } ger hårda intervall — t.ex. ett band som är blått under 0 och rött över 0 i samma rad, utan att datan skrivs om. { type:'linear', domain:[min,max], range:['#…','#…'] } ger en mjuk gradient. Tröskeln klipps i renderaren, så y1/y2 och raden är oförändrade.`,
    `   Exempel: set_view({ wheel: { tracks: [{ id:'temp', mark:'band', x:'start', y:'temp_c', y1:'temp_min', y2:'temp_max', color:{ type:'threshold', domain:[0], range:['#3b82f6','#ef4444'] }, unit:'°C', yTrack:0 }] } })`,
    `   transform: { type:'response', halfLife:'5h', absorption:'15m' } ritar en beräknad halveringskurva: varje post är en dos (y-metric, t.ex. 'caffeine_mg') som avklingar och summeras — registrera bara doserna, kurvan räknas ut. Utan absorption blir dosen momentan; absorption ger en mjuk uppgång. Typiska värden: koffein halfLife:'5h' absorption:'15m'; träningsbelastning timeConstant:'42d' (CTL) och '7d' (ATL) som två spår. baseline lägger en konstant grundnivå.`,
    `   Exempel: set_view({ wheel: { tracks: [{ id:'koffein', mark:'area', x:'start', y:'caffeine_mg', stream:'koffein', transform:{ type:'response', halfLife:'5h', absorption:'15m' }, unit:'mg', yTrack:0 }] } })`,
    `   transform: { type:'trend', method:'linear' | 'polynomial' | 'loess' | 'movingAverage' } ritar en trendlinje/regression över spårets råvärden (y-metric). linear = minsta kvadraters räta linje, polynomial med degree 2–5, loess med bandwidth 0.05–1, movingAverage med window ('7d') och anchor ('middle'|'trailing'). Trenden anpassas till punkterna i vyn och ritas över datans utsträckning. Kombinera med en point-rad (aggregate:'none') för scatter + trend.`,
    `   Exempel: set_view({ wheel: { tracks: [{ id:'scatter', mark:'point', x:'start', y:'vikt_kg', aggregate:'none', color:'#a1a1aa', yTrack:0 }, { id:'trend', mark:'line', x:'start', y:'vikt_kg', transform:{ type:'trend', method:'linear' }, color:'#38bdf8', yTrack:0 }] } })`,
    `   Exempel: set_view({ wheel: { tracks: [{ id:'temp', mark:'band', x:'start', y:'temp_c', y1:'temp_min', y2:'temp_max', color:'#facc15', unit:'°C', yTrack:0 }, { id:'per-stream', mark:'line', x:'start', y:'temp_c', color:'stream', facet:'stream', yTrack:1 }] } })`,
    `   wheel.tracks ersätter vyns lager — skicka med alla spår som ska finnas kvar, inte bara det nya.`,
    `   wheel.calendar.columnSpan: startkolumnen vid zoom 1, t.ex. '7d' (vecka), '10d', '24h', '45m' eller '30s'. Kolumnlängden går genom stegen 10–1 dagar, 24–1 timmar, 60–1 minuter och 60–1 sekunder; antalet ringar följer antalet enheter (7d = 7 dygnsringar, 24h = 24 timringsar). columnUnit (week/day/hour) finns kvar som äldre fallback. Zoom och fokus: wheel.zoom, wheel.focusStart/focusEnd.`,
    `   wheel.calendar.columnSpanByZoom: [{ zoom:1, span:'7d' }, { zoom:2.4, span:'1d' }, { zoom:4, span:'15m' }] ger en kontinuerlig övergång genom kolumnstegen: mellan nivåerna glider kolumnen gradvis genom 10–1 dagar, 24–1 timmar, 60–1 minuter och 60–1 sekunder. Över sista nivån gäller sista kolumnen. Skicka [] för att återställa.`,
    `   wheel.calendar.span: hjulets period, t.ex. '1y' (standard), '6mo', '1w', '1d' eller '12h'. Välj kolumnlängd (columnSpan) så att perioden blir flera kolumner runt hjulet (span:'1d' + columnSpan:'1h' ger timkolumner). unrollStart/unrollEnd styr zoomintervallet där hjulet sitter ihop och rätas ut (standard 1.05/2.4; högre = håller ihop längre). breakAngle (0–360°, standard 180 = nederst, 0 = överst, 90 = höger) flyttar brytningen/gapet. breakGap (0–180°, standard 0) klipper bort en sektor av hjulet vid brytningen; resten av hjulet behåller sin storlek och sina positioner.`,
    `   wheel.calendar.breakAngleByZoom: [{ zoom:1, angle:180 }, { zoom:2.4, angle:90 }] ger olika brytning per zoom. Vinkeln interpoleras linjärt (kortaste vägen) mellan punkterna och kläms vid ändarna; listan ersätter breakAngle.`,
    `   wheel.calendar.cameraAngleByZoom: [{ zoom:1, angle:0 }, { zoom:2.4, angle:90 }] flyttar kameran runt hjulet per zoom: 0° = ovanifrån, 90° = till höger (veckorna går nedåt i bild), 180° = nederst, 270° = vänster. Tiden panorerar så att kameran ser en fjärdedels period framåt vid 90°; hjulets innehåll roterar inte. Vid zoom 1 står hjulet alltid centrerat och kamerarörelsen ökar när hjulet rätas ut. Vinkeln interpoleras (kortaste vägen) och kläms vid ändarna. Zoom ändrar bara zoomnivån — cameraAngleByZoom avgör kamerans plats och orientering, aldrig pekarens position. Skicka [] för att återställa.`,
    `   Exempel: set_view({ wheel: { calendar: { span:'1d', columnUnit:'hour', unrollStart:1.4, unrollEnd:3, breakAngle:90 } } })`,
    `   wheel.calendar.color sätter datumcellernas färg — det är kalendern, inte ett spår. Kortform: color:'temp_medel_c' (sekventiell skala över metricen), color:'stream' eller color:'#facc15' (fast färg). Full form: { by: 'stream' | 'tags.<namn>' | '<metric>', colors: { värde: '#hex' }, palette: ['#…'], range: ['#låg', '#hög'], min, max }. Kategoriell by (stream/tags) tar colors först, sedan palette, sedan lagrets färg; sekventiell by (metric) färgar cellens medelvärde på en skala (range/min/max valfritt). Utan color färgas cellerna automatiskt. Sätt color: null för att återgå till automatik. Exempel: set_view({ wheel: { calendar: { color: 'temp_medel_c' } } }) eller set_view({ wheel: { calendar: { color: { by: 'stream', colors: { fokus: '#facc15', träning: '#f472b6' } } } } }).`,
    `   Ändra bara det du vill: utelämnade fält behålls, och focusStart/focusEnd/zoom/tracks kan skickas som null utan att ändras.`,
    `4. Extern data: använd fetch_url för att hämta JSON från öppna API:er (väder, aktier, valutor, statistik …) när det gäller en engångshämtning eller för att prova URL:en. Anropet sker i webbläsaren och kräver att API:et tillåter CORS — misslyckas det, föreslå ett annat API i stället för att gissa värden.`,
    `5. Återkommande data: när användaren vill ha data löpande (väder varje timme, kurser varje dag …) sätter du upp en sparad koppling med save_connection i stället för att hämta manuellt. Användaren ska inte behöva be dig ladda in samma data igen.`,
    `   En koppling anger url, path, layout ('rows' = array av poster, 'columns' = parallella arrayer som i Open-Meteos hourly), timeField, timeFormat, valueFields (API-fält → metriknamn) och intervalMinutes (0 = bara manuellt). Kör run_connection direkt efteråt för att verifiera.`,
    `   reconcile (standard true) tar bort poster som kopplingen skrev tidigare men som inte längre finns i svaret. Sätt reconcile=false för rullande fönster (prognoser eller "senaste N dagar") där en utebliven rad inte betyder borttagen data.`,
    `   Kalenderprenumeration: för en ICS/iCal-länk sätter du kind='ics' med url, stream (t.ex. "kalender:arbete"), tz och intervalMinutes (t.ex. 360). timeField och valueFields behövs inte, och webcal:// fungerar också. Händelserna blir poster med tid, slut och titel i note.`,
    `6. Skriv extern data som Atom-rader med mutate_atoms eller via en koppling: stream = datakällans namn (t.ex. "weather" eller "stock:AAPL"), start = ISO 8601 med offset eller YYYY-MM-DD (midnatt UTC), values = numeriska fält med enhet i namnet (t.ex. { temp_c: 4.2 }). Skriv detaljerade observationer — en rad per timme/dygn — och låt query_sql, daily_slices eller grafens aggregate räkna fram vecko-/månadsaggregat.`,
    `7. Skicka aldrig användarens kalenderinnehåll eller poster till ett externt API utan att användaren uttryckligen bett om det.`,
    `8. Vyer: appen har flera vyer, och din kontext är den aktiva vyn. Vyn filtrerar hjulet — bara poster från vyns streams visas, och ett tomt filter visar ingen data alls. Streams kan även innehålla data som inte ritas.`,
    `   Chatten är knuten till vyn: historiken du ser kommer endast från samtal i den här vyn.`,
    `   Samma data kan visas olika i olika vyer: streams är datan, medan lager, kalenderläge och zoom är vyns presentation. Skapa en ny vy med create_view (den ärver vyns data) och ställ in presentationen med set_view.`,
    `   Svara utifrån vyn när användaren säger "vyn" eller "den här datan", filtrera query_sql mot vyns streams när frågan gäller vyn, och använd set_view med streams för att sätta vyns data. Vill användaren se allt, lista alla streams (hämta dem med query_sql: SELECT DISTINCT stream FROM active_atoms) — [] betyder ingen data. Använd switch_view för att byta vy.`,
    `9. Demodata: poster skapade med "Ladda demodata" har id som börjar med demo-. Ta bort dem med delete_demo_data (dry_run=true först, sedan dry_run=false efter bekräftelse) i stället för att skriva SQL.`,
  ].join('\n');

  return generateText({
    model: resolveModel(cfg, reasoning),
    system: systemPrompt,
    messages,
    maxSteps: 8,
    providerOptions,
    ...(reasoning.maxTokens ? { maxTokens: reasoning.maxTokens } : {}),
    tools: {
      query_sql: tool({
        description:
          'Kör en läsande DuckDB SQL-fråga mot active_atoms, metrics_long eller daily_slices.',
        parameters: z.object({
          sql: z.string().describe('Giltig SELECT- eller WITH-fråga i DuckDB SQL.'),
        }),
        execute: async ({ sql }) => {
          try {
            const rows = await querySql(sql);
            return { ok: true, rowCount: rows.length, rows: rows.slice(0, 100) };
          } catch (error) {
            // Felet går tillbaka till modellen som ett verktygsresultat, så att
            // den kan rätta frågan i stället för att hela svaret fallerar.
            return { ok: false, error: describeSqlError(error) };
          }
        },
      }),

      mutate_atoms: tool({
        description:
          'Skapa, uppdatera eller mjukradera (sätt deleted_at) kalender- och dataposter. Skriv detaljerade rader — en post per observation; aggregering görs i SQL/vyerna. start/end får vara ISO 8601 med offset eller YYYY-MM-DD (midnatt UTC); tider utan offset tolkas som UTC.',
        parameters: z.object({
          atoms: z.array(AtomMutationInputSchema),
          commitMessage: z.string().default('agent: uppdaterade poster'),
          dry_run: z.boolean().default(true),
        }),
        execute: async ({ atoms, commitMessage, dry_run }) => {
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

            const paths = await appendAtoms(prepared);
            await refreshDb();
            await onDataChanged?.();
            if (cfg.githubToken && cfg.githubOwner && cfg.githubRepo) {
              await syncWithGithub(commitMessage);
            }
            return { status: 'committed', count: prepared.length, paths };
          } catch (error) {
            return { ok: false, error: error instanceof Error ? error.message : String(error) };
          }
        },
      }),

      set_view: tool({
        description:
          'Styr den aktiva vyn: årshjulets spår i yttre GoG-bandet (tracks), kalenderläge (columnSpan/columnSpanByZoom, span, unrollStart/unrollEnd, breakAngle/breakAngleByZoom/breakGap, cameraAngleByZoom), datumcellernas färg (wheel.calendar.color), zoom, fokus och vyns datakontext (streams). Varje spår följer Observable Plot:s kanaler mark/x/y/color/facet, plus yTrack, stream, aggregate, yMin/yMax, unit, showLabels och showAxis. color kan även vara en färgskala { type: threshold|linear, domain, range }, t.ex. ett band som är rött över 0 och blått under 0. transform styr beräknade kurvor: { type: response, halfLife/timeConstant, absorption } för halverings-/belastningskurvor och { type: trend, method: linear|polynomial|loess|movingAverage } för trendlinjer/regression. Marktyper: line, area, step, point, bar, boxplot, errorbar, band, heatmap, text, interval, rule. y1/y2 används av errorbar/band och text av text. tracks ersätter vyns lager, så skicka med alla spår som ska finnas kvar.',
        parameters: ViewSpecSchema,
        execute: async (spec) => {
          onViewChange?.(spec);
          return { status: 'updated', applied: spec };
        },
      }),

      switch_view: tool({
        description:
          'Byter aktiv vy i appen. Använd när användaren vill arbeta i en annan sparad vy.',
        parameters: z.object({
          name: z.string().describe('Vyns namn, som i listan över sparade vyer.'),
        }),
        execute: async ({ name }) => {
          if (!onSwitchView) return { ok: false, error: 'Vybyte är inte tillgängligt.' };
          const switched = onSwitchView(name);
          return switched
            ? { ok: true, view: name }
            : { ok: false, error: `Ingen vy heter "${name}".` };
        },
      }),

      create_view: tool({
        description:
          'Skapar en ny vy som ärver den aktiva vyns data (streams) och inställningar, och gör den aktiv. Använd för att visa samma data på ett annat sätt, och ställ sedan in presentationen med set_view.',
        parameters: z.object({
          name: z.string().describe('Namn på den nya vyn, t.ex. "Träning – punkter".'),
        }),
        execute: async ({ name }) => {
          if (!onCreateView) return { ok: false, error: 'Vyhantering är inte tillgänglig.' };
          const trimmed = name.trim();
          if (!trimmed) return { ok: false, error: 'Vyn behöver ett namn.' };
          onCreateView(trimmed);
          return {
            ok: true,
            view: trimmed,
            instruction:
              'Vyn är aktiv och ärver datan. Använd set_view för att ställa in lager, kalenderläge, zoom och graf.',
          };
        },
      }),

      fetch_url: tool({
        description:
          'Hämtar extern data (väder, aktier, valutor, statistik …) med en GET direkt från webbläsaren. Svaret samplas: limit första poster, och path pekar ut listan i svaret. Används för engångshämtningar och för att prova en URL innan en koppling sparas.',
        parameters: FetchUrlInputSchema,
        execute: async (input) => fetchExternalData(input),
      }),

      save_connection: tool({
        description:
          'Skapar eller uppdaterar en sparad koppling som appen sedan hämtar själv enligt intervalMinutes. kind="json" beskriver hur ett API-svar blir Atom-rader; kind="ics" prenumererar på en iCal/ICS-kalender.',
        parameters: SaveConnectionInputSchema,
        execute: async (input) => {
          try {
            const connection = await upsertConnection(input);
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
      }),

      list_connections: tool({
        description:
          'Listar sparade datakopplingar med intervall, senaste körning och eventuellt fel.',
        parameters: z.object({}),
        execute: async () => ({ connections: await getConnections() }),
      }),

      run_connection: tool({
        description:
          'Kör en sparad koppling nu: hämtar API:et och skriver Atom-rader. Använd direkt efter save_connection för att verifiera.',
        parameters: RunConnectionInputSchema,
        execute: async ({ id, limit }) => {
          const connection = (await getConnections()).find((c) => c.id === id);
          if (!connection) return { ok: false, error: `Ingen koppling med id "${id}".` };
          const result = await runConnection(connection, limit);
          if (result.ok) await onDataChanged?.();
          return result;
        },
      }),

      delete_connection: tool({
        description:
          'Tar bort en sparad datakoppling. Atom-raderna som redan skrivits ligger kvar i kalendern.',
        parameters: z.object({ id: z.string().describe('Kopplingens id.') }),
        execute: async ({ id }) => ({ removed: await deleteConnection(id) }),
      }),

      delete_demo_data: tool({
        description:
          'Tar bort alla demoposter (id börjar med demo-) som skapats med "Ladda demodata". Kör med dry_run=true först och be om bekräftelse.',
        parameters: z.object({
          dry_run: z
            .boolean()
            .default(true)
            .describe('true = visa bara hur många poster som skulle tas bort.'),
        }),
        execute: async ({ dry_run }) => {
          try {
            const count = await demoAtomCount();
            if (count === 0)
              return { ok: true, status: 'empty', message: 'Det finns inga demoposter.' };

            if (dry_run) {
              return {
                ok: true,
                status: 'dry_run',
                count,
                instruction:
                  'Visa antalet för användaren och kör med dry_run=false först efter bekräftelse.',
              };
            }

            const removed = await deleteDemoAtoms();
            await onDataChanged?.();
            return { ok: true, status: 'deleted', removed };
          } catch (error) {
            return { ok: false, error: error instanceof Error ? error.message : String(error) };
          }
        },
      }),
    },
  }).catch((error) => {
    // Gör nätverks-/CORS-fel och HTTP-fel begripliga i chatten.
    throw new Error(describeAgentError(error, providerLabel(cfg.provider)));
  });
}

/** Gör DuckDB-fel begripliga för modellen så att den kan rätta frågan själv. */
function describeSqlError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);

  if (/Binder Error/i.test(message) && /timezone|epoch_ms/i.test(message)) {
    return `${message}\nTips: start, "end" och updated_at är redan TIMESTAMPTZ. Använd start AT TIME ZONE 'Europe/Stockholm' eller timezone(tz, start) — inte epoch_ms(start) AT TIME ZONE ....`;
  }

  if (/Catalog Error/i.test(message) && /Table with name/i.test(message)) {
    return `${message}\nTips: använd active_atoms, metrics_long eller daily_slices.`;
  }

  return `${message}\nRätta frågan och försök igen.`;
}

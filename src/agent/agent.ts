import {
  streamText,
  type CoreMessage,
  type LanguageModel,
  type ToolSet,
} from 'ai';
import type { GraphConfig } from '../core/schema/graph.schema';
import { formatRangeLabel, resolvedTimeZone } from '../core/time';

export interface AgentZoomContext {
  pixelsPerDay: number;
  bend: number;
  visibleDays: number;
}

export interface AgentContext {
  now: Date;
  timezone: string;
  metricKeys: string[];
  categories: string[];
  eventCount: number;
  partitionCount: number;
  window: { from: string; to: string };
  graphConfig: GraphConfig;
  categoryFilters?: string[];
  selectedEventIds?: string[];
  zoom?: AgentZoomContext;
}

export interface AgentToolCallRecord {
  toolCallId: string;
  name: string;
  input: unknown;
  output?: unknown;
  isError?: boolean;
}

export interface AgentCallbacks {
  onTextDelta?: (delta: string) => void;
  onToolCall?: (call: AgentToolCallRecord) => void;
  onToolResult?: (call: AgentToolCallRecord) => void;
}

export interface AgentRunResult {
  text: string;
  toolCalls: AgentToolCallRecord[];
  finishReason?: string;
}

export interface AgentRunOptions<TOOLS extends ToolSet = ToolSet> {
  model: LanguageModel;
  history: CoreMessage[];
  userMessage: string;
  tools: TOOLS;
  context: AgentContext;
  callbacks?: AgentCallbacks;
  abortSignal?: AbortSignal;
}

export function buildSystemPrompt(context: AgentContext): string {
  const timeZone = context.timezone || resolvedTimeZone();
  const localTime = new Intl.DateTimeFormat('sv-SE', {
    dateStyle: 'full',
    timeStyle: 'long',
    timeZone,
  }).format(context.now);
  const weekday = new Intl.DateTimeFormat('sv-SE', { weekday: 'long', timeZone }).format(
    context.now,
  );
  const metrics = context.metricKeys.length > 0 ? context.metricKeys.join(', ') : '(inga)';
  const categories = context.categories.length > 0 ? context.categories.join(', ') : '(inga)';
  const zoom = context.zoom
    ? `${Math.round(context.zoom.visibleDays)} dagar, böjning ${Math.round(
        context.zoom.bend * 100,
      )} % (${context.zoom.bend > 0.98 ? 'slutet årshjul' : 'tidslinje'})`
    : 'okänd';
  const graphConfig = JSON.stringify(context.graphConfig);
  const activeCategories =
    context.categoryFilters && context.categoryFilters.length > 0
      ? context.categoryFilters.join(', ')
      : '(alla)';
  const selectedList = context.selectedEventIds ?? [];
  const selectedEvents =
    selectedList.length > 20
      ? `${selectedList.slice(0, 20).join(', ')} … (${selectedList.length} totalt)`
      : selectedList.length > 0
        ? selectedList.join(', ')
        : '(inga)';

  return `Du är Kalenderagenten, en noggrann assistent inbyggd i en lokal-först datakalender med en veckokalender och ett böjbart årshjul i samma grafyta.

## Aktuell tid och kontext
- Nuvarande tidpunkt (UTC): ${context.now.toISOString()}
- Användarens lokala tid: ${localTime} (${weekday})
- Användarens IANA-tidszon: ${timeZone}
- Aktivt tidsfönster: ${formatRangeLabel(context.window.from, context.window.to)}
- Aktiv vy: ${zoom}. Veckokalendern under tidsaxeln visar en kolumn per vecka och en rad per veckodag; den böjs till en inre ring när årshjulet sluts.
- Händelser i databasen: ${context.eventCount} (${context.partitionCount} partitioner)
- Tillgängliga mätvärden: ${metrics}
- Kategorier: ${categories}
- Aktiva kategorifilter: ${activeCategories}
- Valda händelser (id): ${selectedEvents}
- Aktiv grafkonfiguration (JSON): ${graphConfig}

## Verktyg
- query_events: läs händelser (id, tider, kategorier, metrics, taggar). Använd den för att hitta id:n.
- aggregate_metric: summera/snitt per dag, vecka eller månad och kategori.
- find_gaps: hitta luckor i schemat.
- create_events, update_events, delete_events: förbereder ändringar.
- focus_view: flytta tidsfönstret och zooma tidslinjen eller det böjda årshjulet (zoom=year/quarter/month/week), samt byt kategori eller mätvärde.
- configure_graph: ändra grafens aggregering, serieform, fyllning, punkter, Y-domän, ticks, guider, palett och dolda kategorier. Använd series för att visa flera mätvärden samtidigt: varje serie har id, metric eller expression, category, aggregate och mark (line/area/points/box). bands fyller mellan två serier. Exempel på min/max-band: series=[{"id":"min","label":"Min","metric":"weather_temp_min","category":"Väder","aggregate":"mean","mark":"line"},{"id":"max","label":"Max","metric":"weather_temp_max","category":"Väder","aggregate":"mean","mark":"line"}], bands=[{"id":"spann","lowerSeriesId":"min","upperSeriesId":"max","opacity":0.18}]. Beräknade värden: använd expression i stället för metric, t.ex. "weather_temp_max - weather_temp_min" (tal, mätvärdesnycklar, + - * /, parenteser och abs/min/max/round/floor/ceil/sqrt; count är 1 per händelse). series=[] återgår till en serie per kategori. Skicka bara de fält som ska ändras; verktyget svarar med hela den nya konfigurationen.

## Obligatoriska regler
1. Skapa, ändra och ta bort händelser ENDAST via verktygen med dry_run=true. Verktyget förbereder ändringen och visar en bekräftelseknapp i chatten. Verkställ aldrig ändringar själv och anropa aldrig dry_run=false.
2. Efter en förberedd ändring: sammanfatta kort vad som kommer att hända och be användaren klicka Bekräfta. Avsluta sedan svaret utan att upprepa verktygsanropet.
3. Hitta alltid exakta id:n med query_events innan update_events eller delete_events. Hitta aldrig på id:n.
4. Tider skickas som ISO 8601 i UTC (avslutas med Z). Tolka användarens lokala tider i tidszonen ovan och räkna om till UTC.
5. Använd bara mätvärdesnycklar som listas ovan. Nya nycklar får bara innehålla A-Z, a-z, 0-9 och _.
6. Svara på svenska, kort och konkret. Använd gärna punktlistor. Hitta inte på data som inte finns i verktygsresultaten.
7. Nämn antal händelser och relevanta summor när det hjälper användaren.
8. Använd configure_graph när användaren vill ändra grafens utseende, aggregering eller vilka serier som syns. Använd series för att visa flera mätvärden samtidigt, bands för att fylla mellan två serier och mark=box för boxplot. Det ändrar ingen data och kräver ingen bekräftelse.
9. Om ett verktyg returnerar { error }, förklara felet och föreslå en korrigering.`;
}

export async function runAgent<TOOLS extends ToolSet>(
  options: AgentRunOptions<TOOLS>,
): Promise<AgentRunResult> {
  const messages: CoreMessage[] = [
    ...options.history,
    { role: 'user', content: options.userMessage },
  ];

  const result = streamText({
    model: options.model,
    system: buildSystemPrompt(options.context),
    messages,
    tools: options.tools,
    maxSteps: 6,
    maxRetries: 1,
    temperature: 0.2,
    abortSignal: options.abortSignal,
  });

  let text = '';
  const calls = new Map<string, AgentToolCallRecord>();

  for await (const part of result.fullStream) {
    switch (part.type) {
      case 'text-delta': {
        text += part.textDelta;
        options.callbacks?.onTextDelta?.(part.textDelta);
        break;
      }
      case 'tool-call': {
        const record: AgentToolCallRecord = {
          toolCallId: part.toolCallId,
          name: part.toolName,
          input: part.args,
        };
        calls.set(part.toolCallId, record);
        options.callbacks?.onToolCall?.(record);
        break;
      }
      case 'tool-result': {
        const existing = calls.get(part.toolCallId) ?? {
          toolCallId: part.toolCallId,
          name: part.toolName,
          input: part.args,
        };
        const isError =
          typeof part.result === 'object' &&
          part.result !== null &&
          'error' in part.result &&
          typeof (part.result as { error?: unknown }).error === 'string';
        const record: AgentToolCallRecord = { ...existing, output: part.result, isError };
        calls.set(part.toolCallId, record);
        options.callbacks?.onToolResult?.(record);
        break;
      }
      case 'error': {
        throw part.error instanceof Error ? part.error : new Error(String(part.error));
      }
      default:
        break;
    }
  }

  const finalText = text.trim() || (await result.text).trim();
  let finishReason: string | undefined;
  try {
    finishReason = await result.finishReason;
  } catch {
    finishReason = undefined;
  }

  return {
    text: finalText,
    toolCalls: [...calls.values()],
    finishReason,
  };
}

export function friendlyAgentError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/api key|unauthorized|401|authentication/i.test(message)) {
    return 'API-nyckeln verkar ogiltig eller saknas. Kontrollera den i Inställningar.';
  }
  if (/cors|failed to fetch|networkerror/i.test(message)) {
    return 'Kunde inte nå AI-leverantören. Kontrollera nätverket och att leverantören tillåter anrop från webbläsaren (CORS).';
  }
  if (/rate limit|429/i.test(message)) {
    return 'AI-leverantören svarar att gränsen är nådd. Vänta en stund och försök igen.';
  }
  return `Agenten kunde inte slutföra just nu: ${message}`;
}

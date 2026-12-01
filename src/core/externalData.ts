import { FetchUrlInput } from './schema';

const TIMEOUT_MS = 20_000;
const TEXT_PREVIEW_CHARS = 2_000;
// Skydd mot att en enda förfrågan drar in ett orimligt stort svar i webbläsaren.
const MAX_BODY_CHARS = 2_000_000;

const HTTP_REASONS: Record<number, string> = {
  400: 'Servern avvisade begäran.',
  401: 'Servern kräver inloggning — API:et eller kalendern är inte publik.',
  403: 'Åtkomst nekad — kontrollera nyckel eller behörighet.',
  404: 'Adressen finns inte — kontrollera URL:en.',
  408: 'Servern hann inte svara (timeout).',
  410: 'Resursen är borttagen.',
  429: 'För många anrop — vänta en stund och försök igen.',
  500: 'Servern hade ett internt fel.',
  502: 'En gateway eller proxy fick inget svar från servern.',
  503: 'Tjänsten är tillfälligt otillgänglig.',
  504: 'En gateway eller proxy fick timeout från servern.',
};

/** Byter webcal:// mot https:// så att kalenderlänkar kan hämtas med fetch. */
export function normalizeExternalUrl(url: string): string {
  return url.trim().replace(/^webcals?:\/\//i, 'https://');
}

export function hostOf(url: string): string {
  try {
    return new URL(normalizeExternalUrl(url)).host;
  } catch {
    return url;
  }
}

function looksLikeHtml(body: string): boolean {
  return /^\s*<!doctype html|^\s*<html[\s>]/i.test(body);
}

/** Gör en HTML-felsida läsbar i stället för att visa rå markup. */
export function readableBody(body: string): string {
  const trimmed = body.trim();
  if (!trimmed) return '';

  if (looksLikeHtml(trimmed)) {
    const text = trimmed
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return text.slice(0, 200);
  }

  return trimmed.slice(0, 200);
}

/**
 * Förklarar ett HTTP-fel från en extern källa: status, vad den brukar betyda
 * och serverns egen text (HTML avkodas till läsbar text).
 */
export function describeFetchFailure(status: number, body: string, url: string): string {
  const host = hostOf(url);
  const reason =
    HTTP_REASONS[status] ??
    (status >= 500 ? 'Servern svarade med ett fel.' : 'Servern avvisade begäran.');
  const readable = readableBody(body);

  return [
    `${host} svarade ${status}: ${reason}`,
    looksLikeHtml(body)
      ? 'Svaret var en HTML-sida, inte data — ofta en proxy-, gateway- eller inloggningssida.'
      : null,
    readable ? `Serverns text: "${readable}"` : null,
  ]
    .filter(Boolean)
    .join('\n');
}

/** Sammanfattning av ett API-svar, nedkortad så att den ryms i en LLM-kontext. */
export interface PayloadSummary {
  format: 'json' | 'text';
  /** Längden på listan innan den kortades ned. */
  total?: number;
  /** Posterna som följer med tillbaka till agenten. */
  preview?: unknown;
  truncated?: boolean;
  /** Textutdrag när svaret inte gick att tolka som JSON. */
  text?: string;
  /** Sätts när `path` inte matchar något i svaret. */
  error?: string;
  /** Rotnycklarna, så att agenten kan hitta rätt `path`. */
  keys?: string[];
}

export type ExternalDataResult =
  | ({ ok: true; status: number; url: string; contentType: string } & PayloadSummary)
  | { ok: false; status?: number; url: string; error: string; hint?: string };

/** Följer en punktnotation genom objekt och arrayindex, t.ex. "results.items.0.close". */
export function pickPath(value: unknown, path: string): unknown {
  return path
    .split('.')
    .filter((key) => key.length > 0)
    .reduce<unknown>((acc, key) => {
      if (Array.isArray(acc)) {
        const index = Number(key);
        return Number.isInteger(index) ? acc[index] : undefined;
      }
      if (acc && typeof acc === 'object') {
        return (acc as Record<string, unknown>)[key];
      }
      return undefined;
    }, value);
}

/** Kortar ned ett svar till en lista med högst `limit` poster, eller ett textutdrag. */
export function summarizePayload(
  body: string,
  opts: { path?: string; limit?: number } = {}
): PayloadSummary {
  const limit = opts.limit ?? 10;

  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return {
      format: 'text',
      text: body.slice(0, TEXT_PREVIEW_CHARS),
      truncated: body.length > TEXT_PREVIEW_CHARS,
    };
  }

  const selected = opts.path ? pickPath(parsed, opts.path) : parsed;
  if (selected === undefined) {
    return {
      format: 'json',
      error: `Sökvägen "${opts.path}" finns inte i svaret.`,
      keys:
        parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          ? Object.keys(parsed).slice(0, 20)
          : undefined,
    };
  }

  if (Array.isArray(selected)) {
    return {
      format: 'json',
      total: selected.length,
      preview: selected.slice(0, limit),
      truncated: selected.length > limit,
    };
  }

  return { format: 'json', preview: selected };
}

/**
 * Hämtar extern data direkt från webbläsaren (GET). Anropet lyder under CORS, så
 * API:et måste tillåta requests från appens origin — det felet förklaras i svaret.
 */
export async function fetchExternalData(input: FetchUrlInput): Promise<ExternalDataResult> {
  const response = await requestText(input.url, input.headers, ACCEPT_JSON);
  if (!response.ok) return response;

  return {
    ok: true,
    status: response.status,
    url: response.url,
    contentType: response.contentType,
    ...summarizePayload(response.text, { path: input.path, limit: input.limit }),
  };
}

/** Rå texthämtning, t.ex. för ICS-kalendrar som inte är JSON. */
export async function fetchExternalText(input: {
  url: string;
  headers?: Record<string, string>;
}): Promise<TextFetchResult> {
  return requestText(input.url, input.headers, ACCEPT_TEXT);
}

export type TextFetchResult =
  | { ok: true; status: number; url: string; contentType: string; text: string }
  | { ok: false; status?: number; url: string; error: string; hint?: string };

const ACCEPT_JSON = 'application/json, text/plain;q=0.9, */*;q=0.5';
const ACCEPT_TEXT = 'text/calendar, text/plain;q=0.9, */*;q=0.5';

async function requestText(
  url: string,
  headers: Record<string, string> | undefined,
  accept: string
): Promise<TextFetchResult> {
  let target: URL;
  try {
    // Kalenderlänkar kopieras ofta som webcal:// — samma resurs över https.
    target = new URL(normalizeExternalUrl(url));
  } catch {
    return { ok: false, url, error: 'Ogiltig URL.' };
  }

  const isLocal = target.hostname === 'localhost' || target.hostname === '127.0.0.1';
  if (target.protocol !== 'https:' && !(target.protocol === 'http:' && isLocal)) {
    return { ok: false, url, error: 'Endast https-URL:er (eller http mot localhost) tillåts.' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const response = await fetch(target.toString(), {
      method: 'GET',
      headers: { Accept: accept, ...headers },
      signal: controller.signal,
    });

    const text = await response.text();
    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        url: response.url,
        error: describeFetchFailure(response.status, text, response.url || target.toString()),
      };
    }
    if (text.length > MAX_BODY_CHARS) {
      return {
        ok: false,
        status: response.status,
        url: response.url,
        error: `Svaret är ${Math.round(text.length / 1000)} kB. Begär en mindre mängd data, t.ex. med limit eller datumfilter i URL:en.`,
      };
    }

    return {
      ok: true,
      status: response.status,
      url: response.url,
      contentType: response.headers.get('content-type') ?? '',
      text,
    };
  } catch (err) {
    const host = hostOf(url);
    const aborted = err instanceof DOMException && err.name === 'AbortError';
    return {
      ok: false,
      url,
      error: aborted
        ? `Anropet till ${host} tog mer än ${TIMEOUT_MS / 1000} sekunder och avbröts. Servern kan vara långsam — försök igen om en stund.`
        : `Kunde inte nå ${host}: ${err instanceof Error ? err.message : String(err)}`,
      hint: aborted
        ? undefined
        : 'Kontrollera URL:en, att du är online och att servern tillåter CORS (Access-Control-Allow-Origin).',
    };
  } finally {
    clearTimeout(timer);
  }
}

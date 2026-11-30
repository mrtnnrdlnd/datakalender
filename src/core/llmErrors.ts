interface ApiErrorShape {
  statusCode?: number;
  responseBody?: string;
}

const STATUS_HINTS: Record<number, string> = {
  400: 'Begäran avvisades — oftast fel modellnamn eller en parameter som leverantören inte accepterar.',
  401: 'API-nyckeln godkändes inte. Kontrollera att nyckeln är rätt och hör till vald leverantör.',
  402: 'Kontot saknar kredit eller betalning hos leverantören.',
  403: 'Åtkomst nekad — nyckeln får inte använda modellen, eller så är kontot spärrat.',
  404: 'Adressen eller modellen hittades inte. Kontrollera modellnamnet (och att rätt leverantör är vald).',
  413: 'Begäran blev för stor för leverantören.',
  422: 'Leverantören kunde inte tolka begäran.',
  429: 'För många anrop eller slut på kvot. Vänta en stund och försök igen.',
};

function readApiError(error: unknown): ApiErrorShape {
  if (!error || typeof error !== 'object') return {};
  const candidate = error as Record<string, unknown>;
  return {
    statusCode: typeof candidate.statusCode === 'number' ? candidate.statusCode : undefined,
    responseBody: typeof candidate.responseBody === 'string' ? candidate.responseBody : undefined,
  };
}

function isNetworkError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  // Webbläsarnas egna formuleringar: Chrome "Failed to fetch", Firefox
  // "NetworkError when attempting to fetch resource", Safari "Load failed".
  return /failed to fetch|fetch failed|networkerror|load failed|network request failed|err_network|cannot connect to api/i.test(
    error.message
  );
}

/** Plockar ut leverantörens felmeddelande ur JSON-svaret, annars råtexten. */
export function extractProviderMessage(body: string | undefined): string | null {
  if (!body) return null;
  const trimmed = body.trim();
  if (!trimmed) return null;

  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (parsed && typeof parsed === 'object') {
      const record = parsed as Record<string, unknown>;
      const error = record.error;
      if (error && typeof error === 'object') {
        const message = (error as Record<string, unknown>).message;
        if (typeof message === 'string' && message.trim()) return message.trim();
      }
      if (typeof record.message === 'string' && record.message.trim()) return record.message.trim();
    }
  } catch {
    // Inte JSON — använd råtexten nedan.
  }

  return trimmed.slice(0, 300);
}

export function describeHttpError(
  status: number,
  body: string | undefined,
  providerLabel?: string
): string {
  const provider = providerLabel ? ` mot ${providerLabel}` : '';
  const hint =
    STATUS_HINTS[status] ??
    (status >= 500
      ? 'Leverantören har problem just nu. Försök igen om en stund.'
      : 'Begäran avvisades av leverantören.');

  const providerMessage = extractProviderMessage(body);
  return [
    `LLM-anropet misslyckades${provider} (HTTP ${status}).`,
    hint,
    providerMessage ? `Leverantörens svar: "${providerMessage}"` : null,
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Gör om ett fel från LLM-anropet till något som går att agera på. Nätverksfel
 * (browser-fetch som aldrig får svar) är den vanligaste orsaken till att
 * användaren bara ser "Failed to fetch".
 */
export function describeAgentError(error: unknown, providerLabel?: string): string {
  const { statusCode, responseBody } = readApiError(error);
  if (typeof statusCode === 'number') {
    return describeHttpError(statusCode, responseBody, providerLabel);
  }

  if (error instanceof DOMException && error.name === 'AbortError') {
    return 'Anropet avbröts innan leverantören svarade. Försök igen.';
  }

  const message = error instanceof Error ? error.message : String(error);
  const provider = providerLabel ? ` ${providerLabel}` : '';

  if (isNetworkError(error)) {
    return [
      `Kunde inte nå LLM-leverantören${provider}: ${message}.`,
      'Det betyder att anropet stoppades innan något svar kom fram. Vanliga orsaker:',
      '• Leverantören tillåter inte anrop direkt från webbläsaren (CORS) eller svarar inte på adressen.',
      '• En adblockerare, ett tillägg eller ett företagsnät stoppar anropet.',
      '• Du är offline eller tappade nätet mitt i anropet.',
      'Prova "Testa anslutning" i Inställningar — den skiljer på nätverksfel och avvisad nyckel.',
    ].join('\n');
  }

  if (/invalid arguments for tool/i.test(message)) {
    const tool = message.match(/for tool\s+([\w.-]+)/i)?.[1];
    return [
      `Agenten skickade ogiltiga parametrar${tool ? ` till ${tool}` : ''}${providerLabel ? ` (${providerLabel})` : ''}.`,
      'Det brukar betyda att ett fält hade fel typ — t.ex. null där ett värde väntades. Prova igen; agenten får då ett tydligare schema.',
      `Teknisk detalj: ${message.slice(0, 500)}`,
    ].join('\n');
  }

  if (/serialize a bigint/i.test(message)) {
    return [
      `Agenten kunde inte skicka ett verktygsresultat till LLM-leverantören${provider}.`,
      'Resultatet innehöll ett 64-bitars heltal (BigInt) som inte kan serialiseras som JSON — det brukar komma från en SQL-fråga med COUNT(*)-liknande kolumner.',
      'Prova att casta kolumnen i frågan, t.ex. CAST(n AS INTEGER).',
    ].join('\n');
  }

  return `Agenten kunde inte svara${providerLabel ? ` (${providerLabel})` : ''}: ${message}`;
}

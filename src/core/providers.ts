import { AppConfig } from './schema';
import { describeAgentError, describeHttpError } from './llmErrors';

export interface ProviderInfo {
  label: string;
  /** OpenAI-kompatibel bas-URL när leverantören inte är OpenAI själv. */
  baseUrl?: string;
  /** Endpoint som listar modeller; används för att testa nyckel och CORS. */
  modelsUrl: string;
  headers: (apiKey: string) => Record<string, string>;
}

export const PROVIDERS: Record<AppConfig['provider'], ProviderInfo> = {
  openai: {
    label: 'OpenAI',
    modelsUrl: 'https://api.openai.com/v1/models',
    headers: (apiKey) => ({ Authorization: `Bearer ${apiKey}` }),
  },
  anthropic: {
    label: 'Anthropic',
    modelsUrl: 'https://api.anthropic.com/v1/models',
    // Anthropic kräver den här headern för att tillåta anrop från webbläsaren.
    headers: (apiKey) => ({
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    }),
  },
  google: {
    label: 'Google',
    modelsUrl: 'https://generativelanguage.googleapis.com/v1beta/models',
    headers: (apiKey) => ({ 'x-goog-api-key': apiKey }),
  },
  deepseek: {
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    modelsUrl: 'https://api.deepseek.com/v1/models',
    headers: (apiKey) => ({ Authorization: `Bearer ${apiKey}` }),
  },
};

export function providerLabel(provider: AppConfig['provider']): string {
  return PROVIDERS[provider].label;
}

export interface ConnectionTestResult {
  ok: boolean;
  message: string;
}

/**
 * Testar leverantören utan att använda några tokens: hämtar modellistan med
 * nyckeln och skiljer på nätverksfel (CORS/offline), avvisad nyckel och fel
 * modellnamn.
 */
export async function testProviderConnection(
  cfg: Pick<AppConfig, 'provider' | 'apiKey' | 'model'>
): Promise<ConnectionTestResult> {
  const apiKey = cfg.apiKey?.trim();
  if (!apiKey) return { ok: false, message: 'Ange en API-nyckel först.' };

  const provider = PROVIDERS[cfg.provider];

  try {
    const response = await fetch(provider.modelsUrl, {
      headers: { Accept: 'application/json', ...provider.headers(apiKey) },
    });

    if (!response.ok) {
      const body = await response.text().catch(() => '');
      return { ok: false, message: describeHttpError(response.status, body, provider.label) };
    }

    const data = (await response.json().catch(() => null)) as unknown;
    const models = extractModelIds(data);
    const model = cfg.model?.trim();

    if (models.length > 0 && model) {
      const exists = models.some(
        (id) => id === model || id.endsWith(`/${model}`) || id.endsWith(`:${model}`)
      );
      if (!exists) {
        return {
          ok: false,
          message: `Anslutningen till ${provider.label} fungerar, men modellen "${model}" finns inte i listan. Tillgängliga: ${models
            .slice(0, 8)
            .join(', ')}${models.length > 8 ? ' …' : ''}.`,
        };
      }
    }

    return {
      ok: true,
      message: `Anslutningen till ${provider.label} fungerar${
        models.length > 0 ? ` (${models.length} modeller tillgängliga)` : ''
      }.`,
    };
  } catch (error) {
    return { ok: false, message: describeAgentError(error, provider.label) };
  }
}

/** OpenAI/Anthropic/DeepSeek: { data: [{ id }] }, Google: { models: [{ name }] }. */
function extractModelIds(data: unknown): string[] {
  if (!data || typeof data !== 'object') return [];
  const record = data as Record<string, unknown>;
  const list = Array.isArray(record.data)
    ? record.data
    : Array.isArray(record.models)
      ? record.models
      : [];

  return list.flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return [];
    const item = entry as Record<string, unknown>;
    const id =
      typeof item.id === 'string' ? item.id : typeof item.name === 'string' ? item.name : null;
    return id ? [id] : [];
  });
}

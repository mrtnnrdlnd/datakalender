import type { AppConfig, ProviderId } from '../../domain';
import { describeAgentError, describeHttpError } from '../../core/llmErrors';
import { createPluginRegistry, type PluginRegistry } from '../registry';
import {
  anthropicProviderPlugin,
  deepseekProviderPlugin,
  googleProviderPlugin,
  openaiProviderPlugin,
} from './builtins';
import type { LlmProviderPlugin } from './types';

export type { LlmProviderOptions, LlmProviderPlugin } from './types';
export type ProviderRegistry = PluginRegistry<ProviderId, LlmProviderPlugin>;

export function createDefaultProviderRegistry(): ProviderRegistry {
  return createPluginRegistry<ProviderId, LlmProviderPlugin>('llm-providers')
    .register(openaiProviderPlugin.id, openaiProviderPlugin)
    .register(anthropicProviderPlugin.id, anthropicProviderPlugin)
    .register(googleProviderPlugin.id, googleProviderPlugin)
    .register(deepseekProviderPlugin.id, deepseekProviderPlugin);
}

export const defaultProviderRegistry = createDefaultProviderRegistry();

export interface ConnectionTestResult {
  ok: boolean;
  message: string;
}

/**
 * Testar leverantören utan att använda några tokens: hämtar modellistan med
 * nyckeln och skiljer på nätverksfel (CORS/offline), avvisad nyckel och fel modellnamn.
 */
export async function testProviderConnection(
  cfg: Pick<AppConfig, 'provider' | 'apiKey' | 'model'>,
  registry: ProviderRegistry = defaultProviderRegistry
): Promise<ConnectionTestResult> {
  const apiKey = cfg.apiKey?.trim();
  if (!apiKey) return { ok: false, message: 'Ange en API-nyckel först.' };

  const provider = registry.require(cfg.provider);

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

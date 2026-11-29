import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import type { LanguageModel } from 'ai';
import { ProviderIdSchema, type ProviderId } from '../core/storage/keystore';

export interface ModelOption {
  id: string;
  label: string;
}

export const PROVIDER_LABELS: Record<ProviderId, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  google: 'Google Gemini',
};

export const MODEL_OPTIONS: Record<ProviderId, ModelOption[]> = {
  openai: [
    { id: 'gpt-4o-mini', label: 'GPT-4o mini' },
    { id: 'gpt-4o', label: 'GPT-4o' },
    { id: 'gpt-4.1-mini', label: 'GPT-4.1 mini' },
    { id: 'gpt-4.1', label: 'GPT-4.1' },
  ],
  anthropic: [
    { id: 'claude-3-5-haiku-latest', label: 'Claude 3.5 Haiku' },
    { id: 'claude-3-5-sonnet-latest', label: 'Claude 3.5 Sonnet' },
    { id: 'claude-sonnet-4-20250514', label: 'Claude Sonnet 4' },
  ],
  google: [
    { id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash' },
    { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
    { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
  ],
};

export function defaultModelFor(provider: ProviderId): string {
  return MODEL_OPTIONS[provider][0]?.id ?? 'gpt-4o-mini';
}

export function parseProviderId(value: string): ProviderId | null {
  const parsed = ProviderIdSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * BYOK model factory. The key never leaves the browser except in requests to
 * the chosen provider. Anthropic requires an explicit CORS opt-in header.
 */
export function createLanguageModel(
  provider: ProviderId,
  apiKey: string,
  modelId?: string,
): LanguageModel {
  const key = apiKey.trim();
  if (!key) throw new Error('API-nyckeln saknas.');
  const model = modelId?.trim() || defaultModelFor(provider);

  switch (provider) {
    case 'openai':
      return createOpenAI({ apiKey: key })(model);
    case 'anthropic':
      return createAnthropic({
        apiKey: key,
        headers: { 'anthropic-dangerous-direct-browser-access': 'true' },
      })(model);
    case 'google':
      return createGoogleGenerativeAI({ apiKey: key })(model);
  }
}

import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { DEFAULT_MODELS } from '../../domain';
import type { LlmProviderPlugin } from './types';

export const openaiProviderPlugin: LlmProviderPlugin = {
  id: 'openai',
  label: 'OpenAI',
  defaultModel: DEFAULT_MODELS.openai,
  modelsUrl: 'https://api.openai.com/v1/models',
  headers: (apiKey) => ({ Authorization: `Bearer ${apiKey}` }),
  createModel: (cfg, reasoning) =>
    createOpenAI({ apiKey: cfg.apiKey })(
      cfg.model || DEFAULT_MODELS.openai,
      reasoning.openaiEffort ? { reasoningEffort: reasoning.openaiEffort } : undefined
    ),
  buildProviderOptions: () => ({}),
};

export const anthropicProviderPlugin: LlmProviderPlugin = {
  id: 'anthropic',
  label: 'Anthropic',
  defaultModel: DEFAULT_MODELS.anthropic,
  modelsUrl: 'https://api.anthropic.com/v1/models',
  headers: (apiKey) => ({
    'x-api-key': apiKey,
    'anthropic-version': '2023-06-01',
    'anthropic-dangerous-direct-browser-access': 'true',
  }),
  createModel: (cfg) =>
    createAnthropic({
      apiKey: cfg.apiKey,
      headers: { 'anthropic-dangerous-direct-browser-access': 'true' },
    })(cfg.model || DEFAULT_MODELS.anthropic),
  buildProviderOptions: (reasoning): ReturnType<LlmProviderPlugin['buildProviderOptions']> => {
    if (reasoning.anthropicDisabled) {
      return { anthropic: { thinking: { type: 'disabled' } } };
    }
    if (reasoning.anthropicBudget) {
      return {
        anthropic: {
          thinking: { type: 'enabled', budgetTokens: reasoning.anthropicBudget },
        },
      };
    }
    return {};
  },
};

export const googleProviderPlugin: LlmProviderPlugin = {
  id: 'google',
  label: 'Google',
  defaultModel: DEFAULT_MODELS.google,
  modelsUrl: 'https://generativelanguage.googleapis.com/v1beta/models',
  headers: (apiKey) => ({ 'x-goog-api-key': apiKey }),
  createModel: (cfg) =>
    createGoogleGenerativeAI({ apiKey: cfg.apiKey })(cfg.model || DEFAULT_MODELS.google),
  buildProviderOptions: (reasoning) => {
    if (reasoning.googleBudget !== undefined) {
      return { google: { thinkingConfig: { thinkingBudget: reasoning.googleBudget } } };
    }
    return {} as Record<string, never>;
  },
};

export const deepseekProviderPlugin: LlmProviderPlugin = {
  id: 'deepseek',
  label: 'DeepSeek',
  defaultModel: DEFAULT_MODELS.deepseek,
  baseUrl: 'https://api.deepseek.com/v1',
  modelsUrl: 'https://api.deepseek.com/v1/models',
  headers: (apiKey) => ({ Authorization: `Bearer ${apiKey}` }),
  createModel: (cfg) =>
    createOpenAI({
      apiKey: cfg.apiKey,
      baseURL: 'https://api.deepseek.com/v1',
      name: 'deepseek',
    })(cfg.model || DEFAULT_MODELS.deepseek),
  buildProviderOptions: () => ({}),
};

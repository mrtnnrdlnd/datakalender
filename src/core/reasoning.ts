import { AppConfig, ReasoningLevel } from './schema';

export const REASONING_LABELS: Record<ReasoningLevel, string> = {
  auto: 'Automatisk (leverantörens standard)',
  low: 'Låg',
  medium: 'Medel',
  high: 'Hög',
};

/** Tokenbudget för leverantörer som styr resonemang med ett antal tokens. */
const BUDGETS: Record<Exclude<ReasoningLevel, 'auto'>, number> = {
  low: 1024,
  medium: 4096,
  high: 8192,
};

export interface ReasoningRequest {
  /** OpenAI:s reasoning_effort, sätts på modellen. */
  openaiEffort?: 'low' | 'medium' | 'high';
  /** Anthropic extended thinking, skickas som providerOptions.anthropic.thinking. */
  anthropicBudget?: number;
  /** Gemini thinkingConfig.thinkingBudget, skickas som providerOptions.google. */
  googleBudget?: number;
  /** Anthropic kräver maxTokens > thinking-budget. */
  maxTokens?: number;
}

/**
 * Översätter den valda nivån till respektive leverantörs resonemangsinställning.
 * Nivån skickas bara till modeller som faktiskt stöder resonemang; annars skulle
 * t.ex. gpt-4o eller en äldre Claude få ett okänt fält i API-anropet.
 * DeepSeek styr resonemang med modellvalet (deepseek-reasoner), inte med en nivå.
 */
export function getReasoningRequest(
  cfg: Pick<AppConfig, 'provider' | 'model' | 'reasoning'>
): ReasoningRequest {
  const level = cfg.reasoning ?? 'auto';
  if (level === 'auto') return {};

  const model = (cfg.model || '').toLowerCase();

  switch (cfg.provider) {
    case 'openai':
      if (!/(^|[/:])(o[1-9]|gpt-5)/.test(model)) return {};
      return { openaiEffort: level };

    case 'anthropic': {
      if (!/(claude-(3[.-]7|4)|sonnet-4|opus-4)/.test(model)) return {};
      const budget = BUDGETS[level];
      return { anthropicBudget: budget, maxTokens: budget + 4096 };
    }

    case 'google':
      if (!/gemini-(2\.5|3)/.test(model)) return {};
      return { googleBudget: BUDGETS[level] };

    case 'deepseek':
      return {};
  }
}

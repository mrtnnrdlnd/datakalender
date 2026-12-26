import type { LanguageModelV1, generateText } from 'ai';
import type { AppConfig, ProviderId } from '../../domain';
import type { ReasoningRequest } from '../../core/reasoning';

export type LlmProviderOptions = NonNullable<Parameters<typeof generateText>[0]['providerOptions']>;

/** Kontrakt för en LLM-leverantörsplugin (metadata, anslutningstest, modellskapande). */
export interface LlmProviderPlugin {
  readonly id: ProviderId;
  readonly label: string;
  readonly defaultModel: string;
  readonly baseUrl?: string;
  readonly modelsUrl: string;
  headers(apiKey: string): Record<string, string>;
  createModel(cfg: AppConfig, reasoning: ReasoningRequest): LanguageModelV1;
  buildProviderOptions(reasoning: ReasoningRequest): LlmProviderOptions;
}

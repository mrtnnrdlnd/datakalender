export type ReasoningLevel = 'auto' | 'none' | 'low' | 'medium' | 'high';

export type ProviderId = 'openai' | 'anthropic' | 'google' | 'deepseek';

export interface AppConfig {
  provider: ProviderId;
  apiKey: string;
  model: string;
  /** Hur mycket modellen får resonera innan den svarar. 'auto' = leverantörens standard. */
  reasoning?: ReasoningLevel;
  githubToken?: string;
  githubOwner?: string;
  githubRepo?: string;
  githubBranch?: string;
}

/** Standardmodell per leverantör, används när användaren inte angett någon. */
export const DEFAULT_MODELS: Record<ProviderId, string> = {
  openai: 'gpt-4o',
  anthropic: 'claude-sonnet-4-20250514',
  google: 'gemini-2.5-pro',
  deepseek: 'deepseek-chat',
};

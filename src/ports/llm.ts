import type { z } from 'zod';
import type { AppConfig } from '../domain';

/** Leverantörsoberoende chattmeddelande (strukturellt kompatibelt med Vercel AI SDK CoreMessage). */
export interface LlmMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: unknown;
}

/** Verktygskontrakt som applikationslagret binder med körkontext innan anrop till LLM-adaptern. */
export interface LlmToolSpec {
  readonly name: string;
  readonly description: string;
  readonly parameters: z.ZodTypeAny;
  execute(input: unknown): Promise<unknown>;
}

export interface LlmTurnRequest {
  config: AppConfig;
  systemPrompt: string;
  messages: LlmMessage[];
  tools: readonly LlmToolSpec[];
  maxSteps?: number;
}

export interface LlmTurnResult {
  text: string;
  response: {
    messages: LlmMessage[];
  };
}

/** Port för att köra en agent-tur mot en LLM (implementeras t.ex. via Vercel AI SDK). */
export interface LlmRunnerPort {
  runTurn(request: LlmTurnRequest): Promise<LlmTurnResult>;
}

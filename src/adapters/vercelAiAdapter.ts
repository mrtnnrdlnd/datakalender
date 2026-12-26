import { generateText, tool, type CoreMessage, type CoreTool } from 'ai';
import type { LlmMessage, LlmRunnerPort, LlmTurnRequest, LlmTurnResult } from '../ports';
import type { ProviderRegistry } from '../plugins/providers';
import { describeAgentError } from '../core/llmErrors';
import { getReasoningRequest } from '../core/reasoning';

export interface VercelAiLlmAdapterDeps {
  providerRegistry: ProviderRegistry;
}

/**
 * Vercel AI SDK-adapter för `LlmRunnerPort`: löser upp rätt leverantörsplugin, bygger
 * verktygskartan från bundna verktygsspecar och kör `generateText`.
 */
export function createVercelAiLlmAdapter(deps: VercelAiLlmAdapterDeps): LlmRunnerPort {
  return {
    async runTurn(request: LlmTurnRequest): Promise<LlmTurnResult> {
      const { config, systemPrompt, messages, tools: toolSpecs, maxSteps = 8 } = request;
      const provider = deps.providerRegistry.require(config.provider);
      const reasoning = getReasoningRequest(config);

      const tools: Record<string, CoreTool> = {};
      for (const spec of toolSpecs) {
        tools[spec.name] = tool({
          description: spec.description,
          parameters: spec.parameters,
          execute: (input) => spec.execute(input),
        });
      }

      try {
        const result = await generateText({
          model: provider.createModel(config, reasoning),
          system: systemPrompt,
          messages: messages as CoreMessage[],
          maxSteps,
          providerOptions: provider.buildProviderOptions(reasoning),
          ...(reasoning.maxTokens ? { maxTokens: reasoning.maxTokens } : {}),
          tools,
        });

        return {
          text: result.text,
          response: {
            messages: result.response.messages as LlmMessage[],
          },
        };
      } catch (error) {
        throw new Error(describeAgentError(error, provider.label));
      }
    },
  };
}

import { describe, expect, it } from 'vitest';
import { getReasoningRequest } from '../reasoning';

describe('getReasoningRequest', () => {
  it('skickar inget i automatiskt läge', () => {
    expect(
      getReasoningRequest({ provider: 'openai', model: 'o3-mini', reasoning: 'auto' })
    ).toEqual({});
    expect(
      getReasoningRequest({ provider: 'anthropic', model: 'claude-sonnet-4-20250514' })
    ).toEqual({});
  });

  it('sätter reasoning_effort för OpenAI:s resonemangsmodeller', () => {
    expect(
      getReasoningRequest({ provider: 'openai', model: 'o3-mini', reasoning: 'high' })
    ).toEqual({ openaiEffort: 'high' });
    expect(
      getReasoningRequest({ provider: 'openai', model: 'gpt-5', reasoning: 'low' })
    ).toEqual({ openaiEffort: 'low' });
  });

  it('låter bli modeller som inte stöder resonemang', () => {
    expect(
      getReasoningRequest({ provider: 'openai', model: 'gpt-4o', reasoning: 'high' })
    ).toEqual({});
    expect(
      getReasoningRequest({
        provider: 'anthropic',
        model: 'claude-3-5-sonnet-latest',
        reasoning: 'high',
      })
    ).toEqual({});
    expect(
      getReasoningRequest({ provider: 'google', model: 'gemini-1.5-pro', reasoning: 'high' })
    ).toEqual({});
    expect(
      getReasoningRequest({ provider: 'deepseek', model: 'deepseek-reasoner', reasoning: 'high' })
    ).toEqual({});
  });

  it('omvandlar nivån till tokenbudget för Claude och Gemini', () => {
    expect(
      getReasoningRequest({
        provider: 'anthropic',
        model: 'claude-sonnet-4-20250514',
        reasoning: 'high',
      })
    ).toEqual({ anthropicBudget: 8192, maxTokens: 12288 });

    expect(
      getReasoningRequest({ provider: 'google', model: 'gemini-2.5-pro', reasoning: 'low' })
    ).toEqual({ googleBudget: 1024 });
  });

  it('stänger av resonemang där leverantören tillåter det', () => {
    expect(
      getReasoningRequest({
        provider: 'anthropic',
        model: 'claude-sonnet-4-20250514',
        reasoning: 'none',
      })
    ).toEqual({ anthropicDisabled: true });

    expect(
      getReasoningRequest({ provider: 'google', model: 'gemini-2.5-flash', reasoning: 'none' })
    ).toEqual({ googleBudget: 0 });

    // Pro och OpenAI:s resonemangsmodeller kan inte stängas av med en nivå.
    expect(
      getReasoningRequest({ provider: 'google', model: 'gemini-2.5-pro', reasoning: 'none' })
    ).toEqual({});
    expect(
      getReasoningRequest({ provider: 'openai', model: 'o3-mini', reasoning: 'none' })
    ).toEqual({});
    expect(
      getReasoningRequest({ provider: 'deepseek', model: 'deepseek-reasoner', reasoning: 'none' })
    ).toEqual({});
  });
});

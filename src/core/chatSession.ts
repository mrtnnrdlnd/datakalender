import type { LlmMessage } from '../ports';

export interface UiChatMessage {
  role: 'user' | 'assistant';
  text: string;
}

/** En chat som hör till en vy: både det användaren ser och LLM-historiken. */
export interface ChatSession {
  history: LlmMessage[];
  messages: UiChatMessage[];
}

export const CHAT_GREETING =
  'Fråga mig om din kalenderdata, be mig logga nya händelser eller visa grafer och årshjulsvyer.';

export function createChatSession(): ChatSession {
  return {
    history: [],
    messages: [{ role: 'assistant', text: CHAT_GREETING }],
  };
}

export function appendUserMessage(session: ChatSession, text: string): ChatSession {
  return {
    history: [...session.history, { role: 'user', content: text }],
    messages: [...session.messages, { role: 'user', text }],
  };
}

export function appendAssistantMessage(
  session: ChatSession,
  responseMessages: LlmMessage[],
  text: string
): ChatSession {
  return {
    history: [...session.history, ...responseMessages],
    messages: [...session.messages, { role: 'assistant', text }],
  };
}

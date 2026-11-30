import { describe, expect, it } from 'vitest';
import type { CoreMessage } from 'ai';
import {
  appendAssistantMessage,
  appendUserMessage,
  CHAT_GREETING,
  createChatSession,
} from '../chatSession';

describe('chatSession', () => {
  it('skapar en egen session med hälsning per vy', () => {
    const first = createChatSession();
    const second = createChatSession();

    expect(first.history).toEqual([]);
    expect(first.messages).toHaveLength(1);
    expect(first.messages[0]).toEqual({ role: 'assistant', text: CHAT_GREETING });
    expect(second).not.toBe(first);
  });

  it('lägger till fråga och svar utan att mutera sessionen', () => {
    const base = createChatSession();
    const asked = appendUserMessage(base, 'Hur mår vädret?');

    expect(base.messages).toHaveLength(1);
    expect(base.history).toEqual([]);
    expect(asked.messages).toHaveLength(2);
    expect(asked.messages[1]).toEqual({ role: 'user', text: 'Hur mår vädret?' });
    expect(asked.history).toEqual([{ role: 'user', content: 'Hur mår vädret?' }]);

    const reply: CoreMessage = { role: 'assistant', content: 'Det är soligt.' };
    const answered = appendAssistantMessage(asked, [reply], 'Det är soligt.');

    expect(asked.history).toHaveLength(1);
    expect(answered.history).toEqual([
      { role: 'user', content: 'Hur mår vädret?' },
      reply,
    ]);
    expect(answered.messages).toHaveLength(3);
    expect(answered.messages[2]).toEqual({ role: 'assistant', text: 'Det är soligt.' });
  });
});

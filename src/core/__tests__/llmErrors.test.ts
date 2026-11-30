import { describe, expect, it } from 'vitest';
import {
  describeAgentError,
  describeHttpError,
  extractProviderMessage,
} from '../llmErrors';

describe('extractProviderMessage', () => {
  it('plockar ut meddelandet ur leverantörens JSON', () => {
    expect(extractProviderMessage('{"error":{"message":"Incorrect API key provided"}}')).toBe(
      'Incorrect API key provided'
    );
    expect(extractProviderMessage('{"message":"quota exceeded"}')).toBe('quota exceeded');
  });

  it('faller tillbaka på råtexten', () => {
    expect(extractProviderMessage('Bad Gateway')).toBe('Bad Gateway');
    expect(extractProviderMessage(undefined)).toBeNull();
    expect(extractProviderMessage('   ')).toBeNull();
  });
});

describe('describeAgentError', () => {
  it('förklarar nätverksfel i stället för att bara visa "Failed to fetch"', () => {
    const message = describeAgentError(new TypeError('Failed to fetch'), 'DeepSeek');

    expect(message).toContain('DeepSeek');
    expect(message).toContain('Failed to fetch');
    expect(message).toContain('CORS');
    expect(message).toContain('Testa anslutning');
  });

  it('förklarar HTTP-fel med status, tips och leverantörens svar', () => {
    const error = Object.assign(new Error('Unauthorized'), {
      statusCode: 401,
      responseBody: '{"error":{"message":"Invalid API key"}}',
    });

    const message = describeAgentError(error, 'OpenAI');
    expect(message).toContain('HTTP 401');
    expect(message).toContain('API-nyckeln');
    expect(message).toContain('Invalid API key');
  });

  it('ger kvotips vid 429', () => {
    const message = describeHttpError(429, 'slow down', 'Google');

    expect(message).toContain('HTTP 429');
    expect(message).toContain('kvot');
  });

  it('förklarar ogiltiga verktygsparametrar', () => {
    const message = describeAgentError(
      new Error(
        'Invalid arguments for tool set_view: Type validation failed: Value: {"focusStart":null}'
      ),
      'DeepSeek'
    );

    expect(message).toContain('ogiltiga parametrar');
    expect(message).toContain('set_view');
    expect(message).toContain('null');
  });

  it('behåller meddelandet för andra fel', () => {
    expect(describeAgentError(new Error('DuckDB saknar tabellen daily_slices'))).toContain(
      'DuckDB saknar tabellen daily_slices'
    );
  });

  it('förklarar avbrutna anrop', () => {
    const message = describeAgentError(new DOMException('aborted', 'AbortError'));

    expect(message).toContain('avbröts');
  });
});

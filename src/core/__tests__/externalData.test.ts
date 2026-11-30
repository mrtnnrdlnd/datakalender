import { describe, expect, it } from 'vitest';
import {
  describeFetchFailure,
  pickPath,
  readableBody,
  summarizePayload,
} from '../externalData';

describe('pickPath', () => {
  it('går genom objekt och arrayindex i punktnotation', () => {
    const value = { results: { items: [{ close: 101 }, { close: 102 }] } };

    expect(pickPath(value, 'results.items.1.close')).toBe(102);
  });

  it('returnerar undefined när sökvägen inte finns', () => {
    expect(pickPath({ a: 1 }, 'b.c')).toBeUndefined();
  });
});

describe('summarizePayload', () => {
  it('samplar en rotlista och rapporterar totalen', () => {
    const summary = summarizePayload(JSON.stringify([1, 2, 3, 4]), { limit: 2 });

    expect(summary.format).toBe('json');
    expect(summary.total).toBe(4);
    expect(summary.preview).toEqual([1, 2]);
    expect(summary.truncated).toBe(true);
  });

  it('följer en path till listan i svaret', () => {
    const body = JSON.stringify({ data: { rows: [{ v: 1 }, { v: 2 }] } });
    const summary = summarizePayload(body, { path: 'data.rows', limit: 5 });

    expect(summary.format).toBe('json');
    expect(summary.total).toBe(2);
    expect(summary.preview).toEqual([{ v: 1 }, { v: 2 }]);
    expect(summary.truncated).toBe(false);
  });

  it('föreslår rotnycklarna när path inte matchar', () => {
    const summary = summarizePayload(JSON.stringify({ temperature: 4 }), { path: 'data' });

    expect(summary.error).toContain('data');
    expect(summary.keys).toEqual(['temperature']);
  });

  it('returnerar ett textutdrag när svaret inte är JSON', () => {
    const summary = summarizePayload('hej');

    expect(summary.format).toBe('text');
    expect(summary.text).toBe('hej');
    expect(summary.truncated).toBe(false);
  });
});

describe('readableBody', () => {
  it('gör HTML-felsidor läsbara', () => {
    const body =
      '<!doctype html><html><head><style>body{}</style></head><body><h1>Oops.. Request timeout</h1></body></html>';

    expect(readableBody(body)).toBe('Oops.. Request timeout');
  });

  it('lämnar vanlig text i fred', () => {
    expect(readableBody('Bad Gateway')).toBe('Bad Gateway');
    expect(readableBody('   ')).toBe('');
  });
});

describe('describeFetchFailure', () => {
  it('förklarar en gateway-timeout med värd, status och serverns text', () => {
    const message = describeFetchFailure(
      504,
      '<html><body>Oops.. Request timeout</body></html>',
      'https://calendar.example.com/feed.ics'
    );

    expect(message).toContain('calendar.example.com');
    expect(message).toContain('504');
    expect(message).toContain('timeout');
    expect(message).toContain('HTML-sida');
    expect(message).toContain('Oops.. Request timeout');
  });

  it('förklarar 401 för en privat kalender', () => {
    const message = describeFetchFailure(401, '', 'https://example.com/x.ics');

    expect(message).toContain('401');
    expect(message).toContain('inloggning');
  });

  it('kortar av långa svar', () => {
    const message = describeFetchFailure(500, 'x'.repeat(1000), 'https://example.com');

    expect(message.length).toBeLessThan(400);
  });
});

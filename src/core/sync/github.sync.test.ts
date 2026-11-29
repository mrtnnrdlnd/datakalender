import { describe, expect, it } from 'vitest';
import {
  buildCommitMessage,
  countNewerEvents,
  dataRootPath,
  decodeBase64Utf8,
  encodeBase64Utf8,
  isGitHubConflict,
  normalizePrefix,
} from './github.sync';
import { CalendarEventSchema, type CalendarEvent } from '../schema/event.schema';

function makeEvent(id: string, updatedAt: string): CalendarEvent {
  return CalendarEventSchema.parse({
    id,
    title: 'Test',
    start: '2026-02-03T09:00:00Z',
    timezone: 'UTC',
    created_at: '2026-02-01T00:00:00Z',
    updated_at: updatedAt,
  });
}

describe('UTF-8 base64', () => {
  const samples = [
    'Hej å ä ö',
    'Emoji 🚀📅 och svenska tecken: ÅÄÖ',
    'Rad 1\nRad 2\tTabell',
    '',
  ];

  it.each(samples)('roundtrips %j', (text) => {
    const encoded = encodeBase64Utf8(text);
    expect(encoded).toBe(Buffer.from(text, 'utf8').toString('base64'));
    expect(decodeBase64Utf8(encoded)).toBe(text);
  });

  it('ignores whitespace in base64 input', () => {
    const encoded = encodeBase64Utf8('åäö');
    expect(decodeBase64Utf8(`${encoded.slice(0, 2)}\n${encoded.slice(2)}`)).toBe('åäö');
  });
});

describe('GitHub helpers', () => {
  it('normalises the repo path prefix', () => {
    expect(normalizePrefix('/foo/bar/')).toBe('foo/bar');
    expect(normalizePrefix('')).toBe('');
    expect(dataRootPath('foo')).toBe('foo/data');
    expect(dataRootPath('/')).toBe('data');
  });

  it('detects conflict responses', () => {
    expect(isGitHubConflict({ status: 409 })).toBe(true);
    expect(isGitHubConflict({ status: 422, message: "sha wasn't supplied" })).toBe(true);
    expect(isGitHubConflict({ status: 422, message: 'validation failed' })).toBe(false);
    expect(isGitHubConflict({ status: 500 })).toBe(false);
  });

  it('builds a readable commit message', () => {
    expect(buildCommitMessage('agent: flyttade 3 händelser', 'year=2026/month=12')).toBe(
      'agent: flyttade 3 händelser (2026-12)',
    );
    expect(buildCommitMessage(undefined, 'year=2026/month=01')).toBe(
      'sync: uppdatera datakalender (2026-01)',
    );
  });

  it('counts events that are new or newer than the other side', () => {
    const idA = '11111111-1111-4111-8111-111111111111';
    const idB = '22222222-2222-4222-8222-222222222222';
    const local = [makeEvent(idA, '2026-02-02T00:00:00Z')];
    const remote = [
      makeEvent(idA, '2026-02-01T00:00:00Z'),
      makeEvent(idB, '2026-02-02T00:00:00Z'),
    ];
    expect(countNewerEvents(remote, local)).toBe(1);
    expect(countNewerEvents(local, remote)).toBe(1);
  });
});

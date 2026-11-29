import { describe, expect, it } from 'vitest';
import {
  CalendarEventSchema,
  createEventRecord,
  eventFingerprint,
  mergeEvents,
  parseJsonl,
  serializeEvents,
  type CalendarEvent,
  type NewEventInput,
} from './event.schema';

const ID_A = '11111111-1111-4111-8111-111111111111';
const ID_B = '22222222-2222-4222-8222-222222222222';

const BASE_INPUT: NewEventInput = {
  title: 'Djuparbete',
  start: '2026-02-03T09:00:00Z',
  end: '2026-02-03T10:30:00Z',
  timezone: 'Europe/Stockholm',
  category: 'Fokus',
  metrics: { focus: 8, duration: 90 },
  tags: ['djuparbete', 'ÅÄÖ'],
};

function makeEvent(
  id: string,
  updatedAt: string,
  overrides: Partial<CalendarEvent> = {},
): CalendarEvent {
  return CalendarEventSchema.parse({
    id,
    title: 'Test',
    start: '2026-02-03T09:00:00Z',
    timezone: 'Europe/Stockholm',
    metrics: {},
    tags: [],
    created_at: '2026-02-01T00:00:00Z',
    updated_at: updatedAt,
    ...overrides,
  });
}

describe('CalendarEventSchema', () => {
  it('applies defaults and canonicalises timestamps', () => {
    const event = createEventRecord(BASE_INPUT, new Date('2026-02-01T12:34:56.789Z'), ID_A);
    expect(event.id).toBe(ID_A);
    expect(event.category).toBe('Fokus');
    expect(event.deleted).toBe(false);
    expect(event.created_at).toBe('2026-02-01T12:34:56.789Z');
    expect(event.updated_at).toBe('2026-02-01T12:34:56.789Z');
    expect(event.start).toBe('2026-02-03T09:00:00.000Z');
  });

  it('normalises second-precision UTC input to milliseconds', () => {
    const event = CalendarEventSchema.parse({
      id: ID_A,
      title: 'Kort',
      start: '2026-02-03T09:00:00Z',
      timezone: 'UTC',
      created_at: '2026-02-03T09:00:00Z',
      updated_at: '2026-02-03T09:00:00Z',
    });
    expect(event.start).toBe('2026-02-03T09:00:00.000Z');
    expect(event.metrics).toEqual({});
    expect(event.tags).toEqual([]);
    expect(event.category).toBe('Allmänt');
    expect(event.deleted).toBe(false);
  });

  it('rejects an end before start', () => {
    expect(() =>
      createEventRecord({
        ...BASE_INPUT,
        start: '2026-02-03T10:00:00Z',
        end: '2026-02-03T09:00:00Z',
      }),
    ).toThrow();
  });

  it('rejects non-UTC offsets', () => {
    expect(() =>
      createEventRecord({ ...BASE_INPUT, start: '2026-02-03T09:00:00+02:00' }),
    ).toThrow();
  });

  it('rejects unsafe metric keys and invalid IANA zones', () => {
    expect(() => createEventRecord({ ...BASE_INPUT, metrics: { 'fel nyckel': 1 } })).toThrow();
    expect(() => createEventRecord({ ...BASE_INPUT, timezone: 'Mars/Olympus' })).toThrow();
  });
});

describe('JSONL roundtrip', () => {
  it('preserves Swedish characters and emoji', () => {
    const event = createEventRecord(
      {
        ...BASE_INPUT,
        title: 'Fika på Åhléns ☕',
        description: 'Å, Ä, Ö och 🚀 ska bevaras.',
      },
      new Date('2026-02-01T00:00:00.000Z'),
      ID_A,
    );
    const text = serializeEvents([event]);
    expect(text).toContain('Å, Ä, Ö');
    expect(text.endsWith('\n')).toBe(true);
    const parsed = parseJsonl(text);
    expect(parsed.invalid).toHaveLength(0);
    expect(parsed.events[0]?.title).toBe('Fika på Åhléns ☕');
    expect(parsed.events[0]?.description).toContain('🚀');
  });

  it('reports invalid lines and keeps valid ones', () => {
    const event = createEventRecord(BASE_INPUT, new Date('2026-02-01T00:00:00Z'), ID_A);
    const text = [
      JSON.stringify(event),
      'inte-json',
      JSON.stringify({ id: 'fel' }),
      '',
      JSON.stringify({ ...event, id: ID_B, title: 'Andra' }),
    ].join('\n');
    const parsed = parseJsonl(text);
    expect(parsed.events).toHaveLength(2);
    expect(parsed.invalid).toHaveLength(2);
    expect(parsed.invalid[0]?.line).toBe(2);
    expect(parsed.invalid[1]?.line).toBe(3);
  });
});

describe('mergeEvents', () => {
  it('keeps the newest version by updated_at', () => {
    const older = makeEvent(ID_A, '2026-02-01T10:00:00.000Z', { title: 'Gammal' });
    const newer = makeEvent(ID_A, '2026-02-02T10:00:00.000Z', { title: 'Ny' });
    const merged = mergeEvents([older], [newer]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.title).toBe('Ny');
  });

  it('keeps tombstones when they are newest', () => {
    const live = makeEvent(ID_A, '2026-02-01T10:00:00.000Z');
    const tombstone = makeEvent(ID_A, '2026-02-02T10:00:00.000Z', { deleted: true });
    const merged = mergeEvents([live], [tombstone]);
    expect(merged[0]?.deleted).toBe(true);
  });

  it('is deterministic on ties and sorts by start', () => {
    const a = makeEvent(ID_A, '2026-02-01T10:00:00.000Z', {
      start: '2026-02-04T09:00:00.000Z',
    });
    const b = makeEvent(ID_B, '2026-02-01T10:00:00.000Z', {
      start: '2026-02-02T09:00:00.000Z',
    });
    const merged = mergeEvents([a], [b]);
    expect(merged.map((event) => event.id)).toEqual([ID_B, ID_A]);
  });

  it('produces order-independent fingerprints', () => {
    const a = makeEvent(ID_A, '2026-02-01T10:00:00.000Z');
    const b = makeEvent(ID_B, '2026-02-01T10:00:00.000Z');
    expect(eventFingerprint([a, b])).toBe(eventFingerprint([b, a]));
    expect(eventFingerprint([a])).not.toBe(eventFingerprint([a, b]));
  });
});

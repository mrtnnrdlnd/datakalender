import { z } from 'zod';

/**
 * All persisted calendar data flows through these schemas.
 * Timestamps are UTC ISO-8601 strings (always ending in Z) and are
 * canonicalised to millisecond precision when parsed.
 */

export const METRIC_KEY_PATTERN = /^[A-Za-z0-9_]+$/;

const utcIso = z
  .string()
  .datetime({ offset: false, message: 'Använd ISO-8601 i UTC, t.ex. 2026-01-31T12:00:00Z' })
  .transform((value) => new Date(value).toISOString());

export const MetricKeySchema = z
  .string()
  .min(1)
  .max(40)
  .regex(METRIC_KEY_PATTERN, 'Nycklar får bara innehålla A-Z, a-z, 0-9 och _');

export const MetricValueSchema = z.number().finite();

export const MetricsSchema = z.record(MetricKeySchema, MetricValueSchema);

export const TagSchema = z.string().trim().min(1).max(40);

export const TagsSchema = z.array(TagSchema).max(30).transform((tags) => [...new Set(tags)]);

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('sv-SE', { timeZone }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

export const TimeZoneSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine(isValidTimeZone, 'Ogiltig IANA-tidszon, t.ex. Europe/Stockholm');

export const CalendarEventSchema = z
  .object({
    id: z.string().uuid(),
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().max(4000).optional(),
    start: utcIso,
    end: utcIso.optional(),
    timezone: TimeZoneSchema,
    category: z.string().trim().min(1).max(60).default('Allmänt'),
    metrics: MetricsSchema.default({}),
    tags: TagsSchema.default([]),
    /**
     * Tombstones make deletions syncable through the JSONL/GitHub merge.
     * They stay in the file but are filtered out by every query.
     */
    deleted: z.boolean().default(false),
    created_at: utcIso,
    updated_at: utcIso,
  })
  .superRefine((event, ctx) => {
    if (event.end && Date.parse(event.end) < Date.parse(event.start)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['end'],
        message: 'Sluttid kan inte ligga före starttid',
      });
    }
  });

export type CalendarEvent = z.infer<typeof CalendarEventSchema>;
export type CalendarEventInput = z.input<typeof CalendarEventSchema>;

export interface NewEventInput {
  title: string;
  start: string;
  end?: string;
  timezone: string;
  category?: string;
  description?: string;
  metrics?: Record<string, number>;
  tags?: string[];
}

export interface InvalidJsonlLine {
  line: number;
  raw: string;
  message: string;
}

export interface ParsedJsonl {
  events: CalendarEvent[];
  invalid: InvalidJsonlLine[];
}

function formatIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.length > 0 ? `${issue.path.join('.')}: ` : ''}${issue.message}`)
    .join('; ');
}

export function parseJsonl(text: string): ParsedJsonl {
  const events: CalendarEvent[] = [];
  const invalid: InvalidJsonlLine[] = [];
  const lines = text.split(/\r?\n/);

  lines.forEach((raw, index) => {
    if (raw.trim() === '') return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      invalid.push({
        line: index + 1,
        raw,
        message: error instanceof Error ? error.message : 'Ogiltig JSON',
      });
      return;
    }
    const result = CalendarEventSchema.safeParse(parsed);
    if (result.success) {
      events.push(result.data);
    } else {
      invalid.push({ line: index + 1, raw, message: formatIssues(result.error) });
    }
  });

  return { events, invalid };
}

export function serializeEvents(events: readonly CalendarEvent[]): string {
  if (events.length === 0) return '';
  return `${events.map((event) => JSON.stringify(event)).join('\n')}\n`;
}

function updatedAtMs(event: CalendarEvent): number {
  const value = Date.parse(event.updated_at);
  return Number.isNaN(value) ? 0 : value;
}

/**
 * Merge event lists by id. The record with the highest `updated_at` wins,
 * including tombstones. Ties keep the first occurrence, which makes the
 * operation deterministic for local-first data and sync retries.
 */
export function mergeEvents(...lists: ReadonlyArray<ReadonlyArray<CalendarEvent>>): CalendarEvent[] {
  const byId = new Map<string, CalendarEvent>();
  for (const list of lists) {
    for (const event of list) {
      const existing = byId.get(event.id);
      if (!existing || updatedAtMs(event) > updatedAtMs(existing)) {
        byId.set(event.id, event);
      }
    }
  }
  return [...byId.values()].sort((a, b) => {
    const diff = Date.parse(a.start) - Date.parse(b.start);
    return diff !== 0 ? diff : a.id.localeCompare(b.id);
  });
}

/** Cheap content fingerprint for change detection (not cryptographic). */
export function eventFingerprint(events: readonly CalendarEvent[]): string {
  return events
    .map((event) => `${event.id}:${event.updated_at}:${event.deleted ? '1' : '0'}`)
    .sort()
    .join('|');
}

export function createEventRecord(
  input: NewEventInput,
  now: Date = new Date(),
  id: string = crypto.randomUUID(),
): CalendarEvent {
  const timestamp = now.toISOString();
  return CalendarEventSchema.parse({
    id,
    title: input.title,
    description: input.description,
    start: input.start,
    end: input.end,
    timezone: input.timezone,
    category: input.category ?? 'Allmänt',
    metrics: input.metrics ?? {},
    tags: input.tags ?? [],
    deleted: false,
    created_at: timestamp,
    updated_at: timestamp,
  });
}

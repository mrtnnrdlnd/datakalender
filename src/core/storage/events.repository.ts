import {
  CalendarEventSchema,
  createEventRecord,
  eventFingerprint,
  mergeEvents,
  parseJsonl,
  serializeEvents,
  type CalendarEvent,
  type NewEventInput,
} from '../schema/event.schema';
import { formatInTimeZone, partitionKey, toIsoUtc } from '../time';
import { listPartitionFiles, readFileText, writePartitionText } from './opfs';

export interface PartitionWarning {
  partition: string;
  line: number;
  message: string;
}

export interface ReadAllResult {
  partitions: Map<string, CalendarEvent[]>;
  warnings: PartitionWarning[];
}

export async function readAllPartitions(): Promise<ReadAllResult> {
  const files = await listPartitionFiles();
  const partitions = new Map<string, CalendarEvent[]>();
  const warnings: PartitionWarning[] = [];
  for (const file of files) {
    const text = await readFileText(file.handle);
    if (text.trim() === '') continue;
    const parsed = parseJsonl(text);
    for (const issue of parsed.invalid) {
      warnings.push({ partition: file.path, line: issue.line, message: issue.message });
    }
    const merged = mergeEvents(parsed.events);
    if (merged.length > 0) partitions.set(file.key, merged);
  }
  return { partitions, warnings };
}

export async function readAllEvents(): Promise<CalendarEvent[]> {
  const { partitions } = await readAllPartitions();
  return mergeEvents(...partitions.values());
}

export function eventFingerprintAll(events: readonly CalendarEvent[]): string {
  return eventFingerprint(events);
}

export interface MutationPreview {
  title: string;
  lines: string[];
  affected: number;
  notes: string[];
}

export type MutationKind = 'create' | 'update' | 'delete';

export interface CalendarMutationPlan {
  kind: MutationKind;
  events: CalendarEvent[];
  affectedIds: string[];
  preview: MutationPreview;
}

export interface CommitResult {
  affected: number;
  partitions: string[];
}

function zodMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return 'Ogiltig händelse';
}

function eventSummary(event: CalendarEvent): string {
  const time = formatInTimeZone(event.start, event.timezone, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
  return `${event.title} · ${time} · ${event.category}`;
}

const COMPARE_FIELDS: ReadonlyArray<keyof CalendarEvent> = [
  'title',
  'description',
  'start',
  'end',
  'timezone',
  'category',
  'metrics',
  'tags',
  'deleted',
];

function sameContent(a: CalendarEvent, b: CalendarEvent): boolean {
  return COMPARE_FIELDS.every((field) => JSON.stringify(a[field]) === JSON.stringify(b[field]));
}

function describeChange(label: string, before: unknown, after: unknown): string | null {
  const a = JSON.stringify(before ?? null);
  const b = JSON.stringify(after ?? null);
  if (a === b) return null;
  return `${label}: ${a} → ${b}`;
}

export function defaultTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function planCreateEvents(
  inputs: readonly NewEventInput[],
  now: Date = new Date(),
): CalendarMutationPlan {
  if (inputs.length === 0) throw new Error('Inga händelser att skapa.');
  const events = inputs.map((input) => {
    try {
      return createEventRecord(input, now);
    } catch (error) {
      throw new Error(`Kunde inte skapa "${input.title}": ${zodMessage(error)}`);
    }
  });
  return {
    kind: 'create',
    events,
    affectedIds: events.map((event) => event.id),
    preview: {
      title: `Skapa ${events.length} ${events.length === 1 ? 'händelse' : 'händelser'}`,
      lines: events.map(eventSummary),
      affected: events.length,
      notes: [],
    },
  };
}

export type EventPatch = { id: string } & Partial<
  Pick<
    CalendarEvent,
    'title' | 'description' | 'start' | 'end' | 'timezone' | 'category' | 'metrics' | 'tags'
  >
>;

export async function planUpdateEvents(
  patches: readonly EventPatch[],
  now: Date = new Date(),
): Promise<CalendarMutationPlan> {
  if (patches.length === 0) throw new Error('Inga ändringar angavs.');
  const { partitions } = await readAllPartitions();
  const known = new Map<string, CalendarEvent>();
  for (const events of partitions.values()) {
    for (const event of events) known.set(event.id, event);
  }

  const updated: CalendarEvent[] = [];
  const lines: string[] = [];
  const notes: string[] = [];

  for (const patch of patches) {
    const existing = known.get(patch.id);
    if (!existing) {
      notes.push(`Hittade ingen händelse med id ${patch.id}.`);
      continue;
    }
    if (existing.deleted) {
      notes.push(`"${existing.title}" är redan borttagen.`);
      continue;
    }
    const { id: _id, ...changes } = patch;
    let next: CalendarEvent;
    try {
      next = CalendarEventSchema.parse({
        ...existing,
        ...changes,
        id: existing.id,
        created_at: existing.created_at,
        updated_at: toIsoUtc(now),
        deleted: false,
      });
    } catch (error) {
      notes.push(`"${existing.title}": ${zodMessage(error)}`);
      continue;
    }
    if (sameContent(existing, next)) {
      notes.push(`"${existing.title}" var oförändrad.`);
      continue;
    }
    updated.push(next);
    const changesText: string[] = [];
    for (const field of COMPARE_FIELDS) {
      const change = describeChange(field, existing[field], next[field]);
      if (change) changesText.push(change);
    }
    lines.push(`${existing.title}: ${changesText.join('; ')}`);
  }

  if (updated.length === 0) {
    throw new Error(notes.length > 0 ? notes.join(' ') : 'Inga händelser uppdaterades.');
  }

  return {
    kind: 'update',
    events: updated,
    affectedIds: updated.map((event) => event.id),
    preview: {
      title: `Uppdatera ${updated.length} ${updated.length === 1 ? 'händelse' : 'händelser'}`,
      lines,
      affected: updated.length,
      notes,
    },
  };
}

export async function planDeleteEvents(
  ids: readonly string[],
  now: Date = new Date(),
): Promise<CalendarMutationPlan> {
  const uniqueIds = [...new Set(ids)];
  if (uniqueIds.length === 0) throw new Error('Inga händelser att ta bort.');
  const { partitions } = await readAllPartitions();
  const known = new Map<string, CalendarEvent>();
  for (const events of partitions.values()) {
    for (const event of events) known.set(event.id, event);
  }

  const deleted: CalendarEvent[] = [];
  const lines: string[] = [];
  const notes: string[] = [];

  for (const id of uniqueIds) {
    const existing = known.get(id);
    if (!existing) {
      notes.push(`Hittade ingen händelse med id ${id}.`);
      continue;
    }
    if (existing.deleted) {
      notes.push(`"${existing.title}" är redan borttagen.`);
      continue;
    }
    const tombstone: CalendarEvent = {
      ...existing,
      deleted: true,
      updated_at: toIsoUtc(now),
    };
    deleted.push(tombstone);
    lines.push(eventSummary(existing));
  }

  if (deleted.length === 0) {
    throw new Error(notes.length > 0 ? notes.join(' ') : 'Inga händelser togs bort.');
  }

  return {
    kind: 'delete',
    events: deleted,
    affectedIds: deleted.map((event) => event.id),
    preview: {
      title: `Ta bort ${deleted.length} ${deleted.length === 1 ? 'händelse' : 'händelser'}`,
      lines,
      affected: deleted.length,
      notes,
    },
  };
}

/** Used for demo data and imports, where records already have ids. */
export function planInsertRecords(
  records: readonly CalendarEvent[],
  title = 'Lägg till händelser',
): CalendarMutationPlan {
  const events = records.map((record) => CalendarEventSchema.parse(record));
  return {
    kind: 'create',
    events,
    affectedIds: events.map((event) => event.id),
    preview: {
      title,
      lines: events.map(eventSummary),
      affected: events.length,
      notes: [],
    },
  };
}

/**
 * Apply a prepared mutation. Any previous occurrence of an event id is removed
 * from every partition first, which keeps month moves and updates consistent.
 */
export async function commitMutation(plan: CalendarMutationPlan): Promise<CommitResult> {
  const { partitions } = await readAllPartitions();
  const changed = new Set<string>();
  const incoming = new Map(plan.events.map((event) => [event.id, event]));

  for (const [key, events] of partitions) {
    const filtered = events.filter((event) => !incoming.has(event.id));
    if (filtered.length !== events.length) {
      partitions.set(key, filtered);
      changed.add(key);
    }
  }

  for (const event of plan.events) {
    const key = partitionKey(event.start);
    const list = partitions.get(key) ?? [];
    list.push(event);
    partitions.set(key, list);
    changed.add(key);
  }

  for (const key of changed) {
    const events = mergeEvents(partitions.get(key) ?? []);
    await writePartitionText(key, serializeEvents(events));
  }

  return { affected: plan.events.length, partitions: [...changed].sort() };
}

export async function exportAllJsonl(): Promise<{ text: string; count: number }> {
  const events = (await readAllEvents()).filter((event) => !event.deleted);
  return { text: serializeEvents(events), count: events.length };
}

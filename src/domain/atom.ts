import { z } from 'zod';

export const AtomSchema = z.object({
  id: z.string().min(1),
  stream: z.string().min(1),
  start: z.string().datetime({ offset: true }),
  end: z.string().datetime({ offset: true }).nullable().default(null),
  tz: z.string().default('Europe/Stockholm'),
  values: z.record(z.string(), z.number()).default({}),
  tags: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
  note: z.string().optional(),
  updated_at: z.string().datetime({ offset: true }),
  deleted_at: z.string().datetime({ offset: true }).nullable().default(null),
});

export type Atom = z.infer<typeof AtomSchema>;

export const AtomMutationSchema = AtomSchema.partial({
  id: true,
  updated_at: true,
});

/**
 * Indata till agentens mutate_atoms. Datum får vara ISO 8601 eller YYYY-MM-DD;
 * verktyget normaliserar till full ISO innan AtomSchema validerar raden.
 */
export const AtomMutationInputSchema = z.object({
  id: z.string().optional().describe('Befintligt id vid uppdatering; utelämna för en ny post.'),
  stream: z.string().min(1).describe('Dataström, t.ex. "väder-ifjol".'),
  start: z
    .string()
    .min(1)
    .describe('ISO 8601 med offset, eller YYYY-MM-DD (tolkas som midnatt UTC).'),
  end: z
    .string()
    .nullable()
    .optional()
    .describe('Slut, samma format som start. Utelämna eller null när posten saknar slut.'),
  tz: z.string().optional().describe('IANA-tidszon, standard Europe/Stockholm.'),
  values: z
    .record(z.string(), z.number())
    .optional()
    .describe(
      'Numeriska mätvärden, t.ex. { temp_c: -4.2 }. En rad per observation, inte aggregerat.'
    ),
  tags: z
    .record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
    .optional()
    .describe('Kategorier, t.ex. { enhet: "celsius" }.'),
  note: z.string().optional().describe('Titel/anteckning.'),
  deleted_at: z
    .string()
    .nullable()
    .optional()
    .describe('Sätts för mjuk radering; samma datumformat som start.'),
});

export type AtomMutationInput = z.infer<typeof AtomMutationInputSchema>;

/** Hive-partitionssökväg (UTC-månad) för en atoms starttid. */
export function partitionPathFor(isoStart: string): string {
  const d = new Date(isoStart);
  const year = Number.isNaN(d.getTime()) ? '1970' : String(d.getUTCFullYear());
  const month = Number.isNaN(d.getTime()) ? '01' : String(d.getUTCMonth() + 1).padStart(2, '0');
  return `data/year=${year}/month=${month}/atoms.jsonl`;
}

/**
 * Tidsstämplar jämförs som tidpunkter. Textordning stämmer inte när formaten skiljer sig:
 * "10:00+01:00" är tidigare än "09:30Z" men större som text, och ".500Z" sorterar före "Z".
 */
function isNewerOrEqual(candidate: string, current: string): boolean {
  const a = Date.parse(candidate);
  const b = Date.parse(current);
  return Number.isNaN(a) || Number.isNaN(b) ? candidate >= current : a >= b;
}

/**
 * Slår ihop två JSONL-texter: den senast uppdaterade raden per id vinner, och vid lika tid vinner
 * den lokala. Ogiltiga rader hoppas över.
 */
export function mergeJsonl(localText: string, remoteText: string): string {
  const byId = new Map<string, Atom>();
  for (const raw of `${remoteText}\n${localText}`.split('\n')) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    try {
      const parsed = AtomSchema.safeParse(JSON.parse(trimmed));
      if (!parsed.success) continue;
      const prev = byId.get(parsed.data.id);
      if (!prev || isNewerOrEqual(parsed.data.updated_at, prev.updated_at)) {
        byId.set(parsed.data.id, parsed.data);
      }
    } catch {
      // Hoppa över ogiltig rad
    }
  }
  return (
    Array.from(byId.values())
      .sort((a, b) => a.start.localeCompare(b.start))
      .map((a) => JSON.stringify(a))
      .join('\n') + '\n'
  );
}

export interface ParsedAtomTime {
  startMs: number;
  endMs: number | null;
}

const parsedTimeCache = new WeakMap<Atom, ParsedAtomTime>();

/**
 * Förparsar och cachar atomens start- och sluttid i ms (WeakMap per instans) så heta loopar
 * i visualiseringen slipper anropa Date.parse tusentals gånger per frame.
 */
export function atomTimestamps(atom: Atom): ParsedAtomTime {
  const cached = parsedTimeCache.get(atom);
  if (cached) return cached;
  const startMs = Date.parse(atom.start);
  const parsedEnd = atom.end ? Date.parse(atom.end) : Number.NaN;
  const entry: ParsedAtomTime = {
    startMs,
    endMs: Number.isFinite(parsedEnd) ? parsedEnd : null,
  };
  parsedTimeCache.set(atom, entry);
  return entry;
}

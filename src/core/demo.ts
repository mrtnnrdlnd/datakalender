import { createEventRecord, type CalendarEvent } from './schema/event.schema';
import { DAY_MS, addDays, resolvedTimeZone, startOfLocalDay } from './time';

interface Template {
  title: string;
  category: string;
  minMinutes: number;
  maxMinutes: number;
  metricFocus: [number, number];
  tags: string[];
}

/** Every event created by the demo generator carries this tag, so it can be removed again. */
export const DEMO_TAG = 'exempeldata';

const DEMO_DESCRIPTION =
  'Exempeldata skapad av Datakalender för att visa veckokalendern, grafen och årshjulet.';

const TEMPLATES: Template[] = [
  {
    title: 'Djuparbete: datamodell',
    category: 'Fokus',
    minMinutes: 60,
    maxMinutes: 120,
    metricFocus: [7, 10],
    tags: ['djuparbete'],
  },
  {
    title: 'Fokusblock: rapport',
    category: 'Fokus',
    minMinutes: 45,
    maxMinutes: 90,
    metricFocus: [6, 9],
    tags: ['djuparbete', 'skrivande'],
  },
  {
    title: 'Djuparbete: API',
    category: 'Fokus',
    minMinutes: 60,
    maxMinutes: 150,
    metricFocus: [7, 10],
    tags: ['djuparbete', 'utveckling'],
  },
  {
    title: 'Kodgranskning',
    category: 'Fokus',
    minMinutes: 30,
    maxMinutes: 60,
    metricFocus: [4, 7],
    tags: ['utveckling'],
  },
  {
    title: 'Veckomöte',
    category: 'Möte',
    minMinutes: 30,
    maxMinutes: 60,
    metricFocus: [3, 6],
    tags: ['team'],
  },
  {
    title: 'Kundmöte',
    category: 'Möte',
    minMinutes: 30,
    maxMinutes: 75,
    metricFocus: [4, 7],
    tags: ['kund'],
  },
  {
    title: 'Planeringsmöte',
    category: 'Möte',
    minMinutes: 30,
    maxMinutes: 60,
    metricFocus: [3, 6],
    tags: ['planering'],
  },
  {
    title: 'Arkitekturgenomgång',
    category: 'Möte',
    minMinutes: 45,
    maxMinutes: 90,
    metricFocus: [4, 8],
    tags: ['arkitektur'],
  },
  {
    title: 'Retrospektiv',
    category: 'Möte',
    minMinutes: 30,
    maxMinutes: 60,
    metricFocus: [3, 6],
    tags: ['team'],
  },
  {
    title: 'Löprunda',
    category: 'Träning',
    minMinutes: 30,
    maxMinutes: 55,
    metricFocus: [4, 8],
    tags: ['kondition'],
  },
  {
    title: 'Styrketräning',
    category: 'Träning',
    minMinutes: 40,
    maxMinutes: 70,
    metricFocus: [5, 9],
    tags: ['styrka'],
  },
  {
    title: 'Yoga',
    category: 'Träning',
    minMinutes: 25,
    maxMinutes: 45,
    metricFocus: [3, 6],
    tags: ['återhämtning'],
  },
  {
    title: 'Intervallpass',
    category: 'Träning',
    minMinutes: 30,
    maxMinutes: 50,
    metricFocus: [6, 10],
    tags: ['kondition'],
  },
  {
    title: 'Långpromenad',
    category: 'Träning',
    minMinutes: 45,
    maxMinutes: 90,
    metricFocus: [2, 5],
    tags: ['återhämtning'],
  },
  {
    title: 'Läsning: teknik',
    category: 'Läsning',
    minMinutes: 20,
    maxMinutes: 50,
    metricFocus: [4, 8],
    tags: ['läsning'],
  },
  {
    title: 'Läsning: forskning',
    category: 'Läsning',
    minMinutes: 30,
    maxMinutes: 70,
    metricFocus: [5, 9],
    tags: ['läsning', 'forskning'],
  },
  {
    title: 'Kurs: databaser',
    category: 'Läsning',
    minMinutes: 30,
    maxMinutes: 75,
    metricFocus: [5, 9],
    tags: ['kurs', 'läsning'],
  },
  {
    title: 'Läsning: AI',
    category: 'Läsning',
    minMinutes: 25,
    maxMinutes: 60,
    metricFocus: [4, 8],
    tags: ['läsning', 'ai'],
  },
  {
    title: 'Administration',
    category: 'Admin',
    minMinutes: 20,
    maxMinutes: 45,
    metricFocus: [1, 4],
    tags: ['admin'],
  },
  {
    title: 'Inbox zero',
    category: 'Admin',
    minMinutes: 15,
    maxMinutes: 35,
    metricFocus: [1, 3],
    tags: ['admin'],
  },
  {
    title: 'Budgetuppföljning',
    category: 'Admin',
    minMinutes: 30,
    maxMinutes: 60,
    metricFocus: [2, 5],
    tags: ['ekonomi'],
  },
  {
    title: 'Veckoplanering',
    category: 'Admin',
    minMinutes: 20,
    maxMinutes: 45,
    metricFocus: [2, 5],
    tags: ['planering'],
  },
  {
    title: 'Lunch med teamet',
    category: 'Socialt',
    minMinutes: 45,
    maxMinutes: 60,
    metricFocus: [3, 7],
    tags: ['lunch'],
  },
  {
    title: 'Afterwork',
    category: 'Socialt',
    minMinutes: 60,
    maxMinutes: 120,
    metricFocus: [3, 7],
    tags: ['socialt'],
  },
  {
    title: 'Fredagsfika',
    category: 'Socialt',
    minMinutes: 30,
    maxMinutes: 45,
    metricFocus: [2, 5],
    tags: ['socialt'],
  },
  {
    title: 'Middag med vänner',
    category: 'Socialt',
    minMinutes: 90,
    maxMinutes: 180,
    metricFocus: [3, 8],
    tags: ['socialt'],
  },
];

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministic sample calendar around `now`: a dense year and a bit on both
 * sides, so the week calendar, graph and year wheel are all populated.
 */
export function createDemoEvents(now: Date = new Date(), seed = 42): CalendarEvent[] {
  const random = mulberry32(seed);
  const timezone = resolvedTimeZone();
  const events: CalendarEvent[] = [];
  const today = startOfLocalDay(now);

  for (let dayOffset = -400; dayOffset <= 400; dayOffset += 1) {
    const day = addDays(today, dayOffset);
    const weekday = day.getDay();
    const weekend = weekday === 0 || weekday === 6;
    const chance = weekend ? 0.7 : 0.97;
    if (random() > chance) continue;

    const busy = !weekend && random() < 0.3;
    const count = weekend
      ? 1 + (random() < 0.55 ? 1 : 0) + (random() < 0.25 ? 1 : 0)
      : busy
        ? 4 + Math.floor(random() * 4)
        : 2 + Math.floor(random() * 3);

    const firstSlot = weekend ? 18 : 14;
    const slotCount = weekend ? 20 : 26;
    const usedSlots = new Set<number>();

    for (let index = 0; index < count; index += 1) {
      let slot = firstSlot + Math.floor(random() * slotCount);
      for (let guard = 0; guard < slotCount && usedSlots.has(slot); guard += 1) {
        slot = firstSlot + ((slot - firstSlot + 1) % slotCount);
      }
      usedSlots.add(slot);
      const totalMinutes = slot * 30;

      const template = TEMPLATES[Math.floor(random() * TEMPLATES.length)] ?? TEMPLATES[0];
      if (!template) continue;
      const duration =
        template.minMinutes +
        Math.floor(random() * (template.maxMinutes - template.minMinutes + 1));
      const start = new Date(day);
      start.setHours(Math.floor(totalMinutes / 60), totalMinutes % 60, 0, 0);
      const end = new Date(start.getTime() + duration * 60 * 1000);
      const focus =
        template.metricFocus[0] +
        Math.round(random() * (template.metricFocus[1] - template.metricFocus[0]));
      const energy = 1 + Math.floor(random() * 5);
      const quality = 1 + Math.floor(random() * 10);
      const createdAt = new Date(
        Math.min(now.getTime(), start.getTime()) -
          (1 + Math.floor(random() * 30)) * DAY_MS,
      );

      try {
        events.push(
          createEventRecord(
            {
              title: template.title,
              description: random() < 0.25 ? DEMO_DESCRIPTION : undefined,
              start: start.toISOString(),
              end: end.toISOString(),
              timezone,
              category: template.category,
              metrics: {
                focus,
                duration,
                energy,
                quality,
              },
              tags: [...template.tags, DEMO_TAG],
            },
            createdAt,
          ),
        );
      } catch {
        // Skip invalid demo rows rather than failing the whole seed.
      }
    }
  }

  return events.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
}

const DEMO_METRIC_SIGNATURE = 'duration,energy,focus,quality';

const TEMPLATE_SIGNATURES = new Set(
  TEMPLATES.map(
    (template) => `${template.title}\u0000${template.category}\u0000${template.tags.join('\u0001')}`,
  ),
);

/**
 * True for events created by `createDemoEvents`. The tag is the canonical
 * marker; the template signature also recognizes sample rows that were loaded
 * before the tag existed, so they can still be removed cleanly.
 */
export function isDemoEvent(event: CalendarEvent): boolean {
  if (event.tags.includes(DEMO_TAG)) return true;
  if (event.description !== undefined && event.description !== DEMO_DESCRIPTION) return false;
  const metricKeys = Object.keys(event.metrics).sort().join(',');
  if (metricKeys !== DEMO_METRIC_SIGNATURE) return false;
  return TEMPLATE_SIGNATURES.has(
    `${event.title}\u0000${event.category}\u0000${event.tags.join('\u0001')}`,
  );
}

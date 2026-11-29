import { createEventRecord, type CalendarEvent } from './schema/event.schema';
import { addDays, resolvedTimeZone, startOfLocalDay } from './time';

interface Template {
  title: string;
  category: string;
  minMinutes: number;
  maxMinutes: number;
  metricFocus: [number, number];
  tags: string[];
}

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
 * Deterministic-ish sample calendar relative to `now`, spread over the last
 * five weeks and the coming week so the visualization has something to show.
 */
export function createDemoEvents(now: Date = new Date(), seed = 42): CalendarEvent[] {
  const random = mulberry32(seed);
  const timezone = resolvedTimeZone();
  const events: CalendarEvent[] = [];
  const today = startOfLocalDay(now);

  for (let dayOffset = -35; dayOffset <= 7; dayOffset += 1) {
    const day = addDays(today, dayOffset);
    const weekday = day.getDay();
    const weekend = weekday === 0 || weekday === 6;
    const chance = weekend ? 0.35 : 0.85;
    if (random() > chance) continue;

    const count = weekend ? (random() < 0.6 ? 1 : 2) : 1 + (random() < 0.55 ? 1 : 0);
    const usedHours = new Set<number>();

    for (let index = 0; index < count; index += 1) {
      let hour = weekend ? 10 + Math.floor(random() * 6) : 8 + Math.floor(random() * 10);
      while (usedHours.has(hour) && usedHours.size < 10) hour = (hour + 1) % 19;
      usedHours.add(hour);

      const template = TEMPLATES[Math.floor(random() * TEMPLATES.length)] ?? TEMPLATES[0];
      if (!template) continue;
      const duration =
        template.minMinutes +
        Math.floor(random() * (template.maxMinutes - template.minMinutes + 1));
      const start = new Date(day);
      start.setHours(hour, random() < 0.5 ? 0 : 30, 0, 0);
      const end = new Date(start.getTime() + duration * 60 * 1000);
      const focus =
        template.metricFocus[0] +
        Math.round(random() * (template.metricFocus[1] - template.metricFocus[0]));
      const energy = 1 + Math.floor(random() * 5);
      const createdAt = new Date(now.getTime() - (35 - dayOffset) * 24 * 60 * 60 * 1000);

      try {
        events.push(
          createEventRecord(
            {
              title: template.title,
              description:
                random() < 0.25
                  ? 'Exempeldata skapad av Datakalender för att visa tidslinjen och årshjulet.'
                  : undefined,
              start: start.toISOString(),
              end: end.toISOString(),
              timezone,
              category: template.category,
              metrics: {
                focus,
                duration,
                energy,
              },
              tags: template.tags,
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

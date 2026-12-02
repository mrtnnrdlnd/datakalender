import { Atom, GogLayer } from './schema';
import { MS_PER_DAY as DAY_MS, MS_PER_HOUR as HOUR_MS } from './datetime';

/** Spåren som visas när demodatan läggs in: ett per datatyp i `buildDemoAtoms`. */
export const DEMO_LAYERS: GogLayer[] = [
  {
    id: 'demo-temperatur',
    mark: 'area',
    stream: 'temperatur',
    metric: 'temp',
    color: '#38bdf8',
    yTrack: 0,
  },
  {
    id: 'demo-fokus',
    mark: 'interval',
    stream: 'fokus',
    metric: 'minuter',
    color: '#a3e635',
    yTrack: 1,
  },
  {
    id: 'demo-traning',
    mark: 'line',
    stream: 'träning',
    metric: 'kalorier',
    color: '#fb923c',
    yTrack: 2,
  },
  {
    id: 'demo-humor',
    mark: 'point',
    stream: 'humör',
    metric: 'score',
    color: '#c084fc',
    yTrack: 3,
  },
  {
    id: 'demo-mote',
    mark: 'rule',
    stream: 'möte',
    color: '#f472b6',
    yTrack: 4,
  },
];

/** Deterministisk pseudo-slump i [0, 1) så att demodatan blir stabil mellan körningar. */
function random01(seed: number): number {
  const value = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return value - Math.floor(value);
}

function round(value: number, digits = 1): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/**
 * Bygger en årslång demodatauppsättning med olika datatyper:
 * - temperatur (heat-skala), vind (extra mätvärde)
 * - sömn och projekt som intervall över midnatt/flera dygn
 * - fokus/träning med mängder, möten utan mätvärden (antal)
 * - humör som betyg (punktdata)
 * Flera aktiviteter förekommer samma dag så att cellfärgerna blandas.
 */
export function buildDemoAtoms(year: number, updatedAt: string): Atom[] {
  const atoms: Atom[] = [];
  const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const dayCount = isLeap ? 366 : 365;
  const iso = (ms: number) => new Date(ms).toISOString();
  const projects = ['Alpha', 'Beta', 'Gamma'];
  const trainingTypes = ['löpning', 'styrka', 'cykel'];

  const add = (
    id: string,
    stream: string,
    startMs: number,
    endMs: number | null,
    values: Record<string, number>,
    tags: Record<string, string | number | boolean>,
    note: string
  ) => {
    atoms.push({
      id,
      stream,
      start: iso(startMs),
      end: endMs === null ? null : iso(endMs),
      tz: 'Europe/Stockholm',
      values,
      tags,
      note,
      updated_at: updatedAt,
      deleted_at: null,
    });
  };

  for (let day = 0; day < dayCount; day++) {
    const dayStart = Date.UTC(year, 0, 1 + day);
    const date = new Date(dayStart);
    const weekday = (date.getUTCDay() + 6) % 7; // 0 = måndag
    const quarter = `Q${Math.floor(date.getUTCMonth() / 3) + 1}`;
    const season = 0.5 - 0.5 * Math.cos((day / dayCount) * Math.PI * 2);
    const baseTags = { demo: true, quarter };

    // Temperatur + vind: kontinuerlig serie som passar linje-/area-/heat-grafer.
    const temperature = round(-4 + 24 * season + (random01(day * 1.37) - 0.5) * 5);
    const wind = round(1 + random01(day * 2.11) * 8);
    add(
      `demo-${year}-${day}-temperatur`,
      'temperatur',
      dayStart + 12 * HOUR_MS,
      null,
      { temp: temperature, vind: wind },
      { ...baseTags, kategori: 'väder' },
      `Utetemperatur ${temperature}°C, ${wind} m/s`
    );

    // Sömn: intervall över midnatt, bra för intervall-/area-spår.
    const sleepHours = round(6.5 + random01(day * 3.7) * 2.5);
    const sleepStart = dayStart + 23 * HOUR_MS;
    add(
      `demo-${year}-${day}-sömn`,
      'sömn',
      sleepStart,
      sleepStart + sleepHours * HOUR_MS,
      { timmar: sleepHours },
      { ...baseTags, kategori: 'återhämtning', kvalitet: sleepHours >= 7.5 ? 'bra' : 'ok' },
      `Sömn ${sleepHours} h`
    );

    // Fokus: vardagar, ibland två pass samma dag.
    if (weekday < 5) {
      const sessions = random01(day * 4.3) > 0.65 ? 2 : 1;
      for (let session = 0; session < sessions; session++) {
        const minutes = Math.round(30 + random01(day * 5.1 + session * 9.7) * 120);
        const start = dayStart + (8 + session * 3) * HOUR_MS;
        add(
          session === 0 ? `demo-${year}-${day}-fokus` : `demo-${year}-${day}-fokus-${session + 1}`,
          'fokus',
          start,
          start + minutes * 60_000,
          { minuter: minutes },
          {
            ...baseTags,
            kategori: 'arbete',
            projekt: projects[(day + session) % projects.length],
          },
          `Fokuspass ${minutes} min`
        );
      }
    }

    // Träning: flera mätvärden i samma atom (kalorier + minuter).
    if ([0, 2, 4, 5].includes(weekday) && random01(day * 6.7) > 0.35) {
      const minutes = Math.round(25 + random01(day * 7.3) * 65);
      const calories = Math.round(minutes * (5 + random01(day * 8.1) * 5));
      const start = dayStart + (weekday >= 5 ? 10 : 17) * HOUR_MS;
      add(
        `demo-${year}-${day}-träning`,
        'träning',
        start,
        start + minutes * 60_000,
        { kalorier: calories, minuter: minutes },
        { ...baseTags, kategori: 'träning', typ: trainingTypes[day % trainingTypes.length] },
        `${trainingTypes[day % trainingTypes.length]} ${minutes} min`
      );
    }

    // Möte: saknar mätvärden, så färgen bygger på antal.
    if (weekday === 1 || weekday === 3) {
      const minutes = Math.round(30 + random01(day * 9.1) * 45);
      const start = dayStart + 10 * HOUR_MS;
      add(
        `demo-${year}-${day}-möte`,
        'möte',
        start,
        start + minutes * 60_000,
        {},
        { ...baseTags, kategori: 'möte' },
        'Teammöte'
      );
    }

    // Humör: betyg 1–5 som punktdata.
    if (day % 2 === 0) {
      const score = 1 + Math.round(random01(day * 10.3) * 4);
      add(
        `demo-${year}-${day}-humör`,
        'humör',
        dayStart + 20 * HOUR_MS,
        null,
        { score },
        { ...baseTags, kategori: 'humör' },
        `Humör ${score}/5`
      );
    }

    // Projekt: längre intervall över flera dygn.
    if (day % 45 === 0) {
      const durationDays = 4 + Math.round(random01(day * 11.7) * 8);
      const start = dayStart + 9 * HOUR_MS;
      const project = projects[Math.floor(day / 45) % projects.length];
      add(
        `demo-${year}-${day}-projekt`,
        'projekt',
        start,
        start + durationDays * DAY_MS,
        { timmar: durationDays * 6 },
        { ...baseTags, kategori: 'projekt', projekt: project },
        `Projekt ${project} i ${durationDays} dagar`
      );
    }
  }

  return atoms;
}

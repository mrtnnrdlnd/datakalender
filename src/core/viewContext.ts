import { AppView, Atom, GogLayer } from './schema';

/**
 * Poster som hör till vyn. Vyns streams är dess data — ett tomt filter visar
 * ingen data alls.
 */
export function filterAtomsForStreams(atoms: Atom[], streams: string[]): Atom[] {
  if (streams.length === 0) return [];
  const scope = new Set(streams);
  return atoms.filter((atom) => scope.has(atom.stream));
}

/** Alla streams som finns i datan, i stabil ordning. */
export function allStreams(atoms: Atom[]): string[] {
  return [...new Set(atoms.map((atom) => atom.stream))].sort((a, b) => a.localeCompare(b, 'sv'));
}

/** Lägger till eller tar bort en stream i vyns filter. */
export function toggleViewStream(streams: string[], stream: string): string[] {
  return streams.includes(stream) ? streams.filter((s) => s !== stream) : [...streams, stream];
}

/** Mitten av vyns fokus, eller null när vyn inte har något sparat fokus. */
export function focusCenterTime(view: Pick<AppView, 'focusStart' | 'focusEnd'>): number | null {
  if (!view.focusStart) return null;
  const start = Date.parse(view.focusStart);
  if (Number.isNaN(start)) return null;

  const end = view.focusEnd ? Date.parse(view.focusEnd) : start;
  return Number.isNaN(end) ? start : (start + end) / 2;
}

/**
 * Vyns datakontext: streams som redan hör till vyn, streams som ritas i lagren
 * och eventuellt nya streams — utan dubbletter och i stabil ordning.
 */
export function collectViewStreams(
  existing: string[],
  layers: Pick<GogLayer, 'stream'>[],
  extra: string[] = []
): string[] {
  const streams = new Set(existing);
  for (const layer of layers) {
    if (layer.stream) streams.add(layer.stream);
  }
  for (const stream of extra) {
    if (stream) streams.add(stream);
  }
  return [...streams];
}

/** Kort beskrivning av en vy för agentens systemprompt. */
export function describeViewForPrompt(
  view: Pick<AppView, 'name' | 'streams' | 'layers' | 'calendar' | 'focusStart' | 'focusEnd'>,
  zoom: number
): string[] {
  const layerLines = view.layers.map((layer, index) => `  ${index + 1}. ${JSON.stringify(layer)}`);

  return [
    `Aktiv vy: "${view.name}".`,
    view.streams.length > 0
      ? `Vyns datakontext (hjulet visar bara dessa streams, även de som inte ritas): ${view.streams.join(', ')}.`
      : `Vyns datakontext: inga streams valda — hjulet visar ingen data. Lägg till streams (t.ex. alla som finns i datan) om användaren vill se något.`,
    `Lager som ritas (skicka med dem som ska finnas kvar i wheel.tracks):`,
    ...(layerLines.length > 0 ? layerLines : ['  (inga)']),
    `Kalenderkolumn: ${view.calendar.columnSpan ?? view.calendar.columnUnit}. Period: ${view.calendar.span ?? '1y'}. Upprullning: ${view.calendar.unrollStart ?? 1.05}–${view.calendar.unrollEnd ?? 2.4}. Brytning: ${view.calendar.breakAngle ?? 180}°. Brytgap: ${view.calendar.breakGap ?? 0}°. Zoom: ${zoom.toFixed(2)}.`,
    ...(view.calendar.columnSpanByZoom?.length
      ? [
          `Kalenderkolumn per zoom: ${JSON.stringify(view.calendar.columnSpanByZoom)} (kontinuerlig övergång genom stegen 10–1 dagar, 24–1 timmar, 60–1 minuter och 60–1 sekunder; över sista nivån gäller sista kolumnen).`,
        ]
      : view.calendar.columnUnitByZoom?.length
        ? [`Kalenderkolumn per zoom (äldre): ${JSON.stringify(view.calendar.columnUnitByZoom)}.`]
        : []),
    ...(view.calendar.breakAngleByZoom?.length
      ? [`Brytning per zoom: ${JSON.stringify(view.calendar.breakAngleByZoom)}.`]
      : []),
    ...(view.calendar.cameraAngleByZoom?.length
      ? [
          `Kameravinkel per zoom: ${JSON.stringify(view.calendar.cameraAngleByZoom)} (0° = ovanifrån, 90° = till höger med veckorna nedåt, 180° = nederst, 270° = vänster; zoom 1 står alltid centrerad och rörelsen ökar när hjulet rätas ut).`,
        ]
      : []),
    view.calendar.color
      ? `Datumcellernas färg: ${JSON.stringify(view.calendar.color)}.`
      : `Datumcellernas färg: automatisk (streamfärger och temperatur).`,
    view.focusStart
      ? `Vyns fokus: ${view.focusStart} – ${view.focusEnd ?? view.focusStart}.`
      : `Vyn har inget sparat fokus; hjulet står på den tid användaren navigerat till.`,
  ];
}

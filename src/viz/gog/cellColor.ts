import { Atom, CalendarColor, CalendarColorValue, GogLayer } from '../../core/schema';
import { channelValue, isColorLiteral, literalColorOf, metricField } from './channels';

const PALETTE = [
  '#38bdf8',
  '#f472b6',
  '#a3e635',
  '#fb923c',
  '#c084fc',
  '#facc15',
  '#2dd4bf',
  '#fb7185',
  '#60a5fa',
  '#f97316',
];

export interface DayColor {
  color: string;
  textColor: string;
}

interface Hsl {
  h: number;
  s: number;
  l: number;
}

interface StreamAggregate {
  amount: number;
  isTemperature: boolean;
  metric?: string;
  temperatureSum: number;
  temperatureCount: number;
}

function hashString(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash);
}

function hexToRgb(hex: string): [number, number, number] | null {
  let value = hex.trim().replace(/^#/, '');
  if (value.length === 3) {
    value = value
      .split('')
      .map((c) => c + c)
      .join('');
  }
  if (!/^[0-9a-f]{6}$/i.test(value)) return null;
  return [
    parseInt(value.slice(0, 2), 16) / 255,
    parseInt(value.slice(2, 4), 16) / 255,
    parseInt(value.slice(4, 6), 16) / 255,
  ];
}

function rgbToHsl(r: number, g: number, b: number): Hsl {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };

  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  else if (max === g) h = ((b - r) / d + 2) / 6;
  else h = ((r - g) / d + 4) / 6;

  return { h: h * 360, s, l };
}

function hslToRgb({ h, s, l }: Hsl): [number, number, number] {
  const hue = (((h % 360) + 360) % 360) / 360;
  if (s === 0) return [l, l, l];

  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t: number): number => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };

  return [channel(hue + 1 / 3), channel(hue), channel(hue - 1 / 3)];
}

function rgbToHex([r, g, b]: [number, number, number]): string {
  const toByte = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v * 255)))
      .toString(16)
      .padStart(2, '0');
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`;
}

function colorToHsl(color: string): Hsl {
  const rgb = hexToRgb(color);
  if (!rgb) return { h: 210, s: 0.7, l: 0.55 };
  return rgbToHsl(rgb[0], rgb[1], rgb[2]);
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const linear = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/** Viktad cirkulär medelvärdesbildning i HSL så att blandade färger inte blir grumliga. */
function mixHsl(parts: { hsl: Hsl; w: number }[]): Hsl {
  let x = 0;
  let y = 0;
  let s = 0;
  let l = 0;
  let total = 0;

  for (const { hsl, w } of parts) {
    if (w <= 0) continue;
    const rad = (hsl.h * Math.PI) / 180;
    x += Math.cos(rad) * w;
    y += Math.sin(rad) * w;
    s += hsl.s * w;
    l += hsl.l * w;
    total += w;
  }

  if (total <= 0) return { h: 210, s: 0.6, l: 0.5 };

  let h = (Math.atan2(y, x) * 180) / Math.PI;
  if (h < 0) h += 360;
  return { h, s: s / total, l: l / total };
}

/** Köld→värme-skala för temperaturmätvärden (blå → cyan → grön → gul → röd). */
function heatHsl(t: number): Hsl {
  const clamped = Math.max(0, Math.min(1, t));
  return { h: 215 - 215 * clamped, s: 0.85, l: 0.55 };
}

/** Mer data ger högre mättnad och ljushet, mindre data en dovare ton. */
function modulateHsl(hsl: Hsl, strength: number): Hsl {
  const t = Math.max(0, Math.min(1, strength));
  return {
    h: hsl.h,
    s: Math.max(0, Math.min(1, 0.45 + 0.45 * t)),
    l: Math.max(0, Math.min(1, 0.34 + 0.36 * t)),
  };
}

function magnitudeOf(atom: Atom, metric: string | undefined): number {
  const value = metric ? atom.values[metric] : undefined;
  if (typeof value === 'number') return Math.abs(value);
  const values = Object.values(atom.values);
  if (values.length === 0) return 1;
  return values.reduce((sum, v) => sum + Math.abs(v), 0) || 1;
}

/**
 * Beräknar en datadriven färg per cell (dygn eller timme).
 * Utan `colorSpec` gäller automatiken:
 * - varje stream/aktivitet har en egen färg (lagrets färg eller deterministisk palett)
 * - flera aktiviteter i samma cell blandas viktat efter mängd
 * - mängden styr intensiteten (mättnad/ljushet)
 * - mätvärden som innehåller "temp" färgas på en köld→värme-skala
 * Med `colorSpec` styr vyn färgen via en kanal (stream, tags.<namn> eller metric).
 */
export function computeCellColors(
  atomsByCell: Map<string, Atom[]>,
  layers: GogLayer[],
  activeLayer?: GogLayer,
  colorSpec?: CalendarColorValue
): Map<string, DayColor> {
  const spec = normalizeColorSpec(colorSpec);
  switch (colorMode(spec)) {
    case 'categorical':
      return computeCategoricalColors(atomsByCell, layers, spec!, activeLayer);
    case 'sequential':
      return computeSequentialColors(atomsByCell, spec!);
    default:
      return computeAutoColors(atomsByCell, layers, activeLayer);
  }
}

/** Sträng-kortform: en fast färg blir en wildcard-färg, annars en kanal. */
function normalizeColorSpec(spec: CalendarColorValue | undefined): CalendarColor | undefined {
  if (!spec) return undefined;
  if (typeof spec !== 'string') return spec;
  if (isColorLiteral(spec)) return { by: 'stream', colors: { '*': spec } };
  return { by: spec };
}

/** Kategoriell kanal (stream/tags) eller sekventiell metric; annars automatiken. */
function colorMode(spec: CalendarColor | undefined): 'auto' | 'categorical' | 'sequential' {
  if (!spec) return 'auto';
  const by = spec.by ?? spec.metric;
  if (by) {
    return by === 'stream' || by.startsWith('tags.') ? 'categorical' : 'sequential';
  }
  return spec.colors || spec.palette ? 'categorical' : 'auto';
}

function dayColorForHex(color: string): DayColor {
  const rgb = hexToRgb(color);
  return {
    color,
    textColor: rgb && relativeLuminance(rgb) > 0.12 ? '#09090b' : '#f8fafc',
  };
}

function dayColorForRgb(rgb: [number, number, number]): DayColor {
  return {
    color: rgbToHex(rgb),
    textColor: relativeLuminance(rgb) > 0.12 ? '#09090b' : '#f8fafc',
  };
}

function defaultSequentialRange(): [string, string] {
  return [rgbToHex(hslToRgb(heatHsl(0))), rgbToHex(hslToRgb(heatHsl(1)))];
}

/** Färg per kategori (stream/tagg): colors vinner, sedan palette, sedan lagrets färg. */
function computeCategoricalColors(
  atomsByCell: Map<string, Atom[]>,
  layers: GogLayer[],
  spec: CalendarColor,
  activeLayer?: GogLayer
): Map<string, DayColor> {
  const by = spec.by ?? spec.metric ?? 'stream';
  const colorOverrides = new Map<string, string>();
  for (const layer of activeLayer ? [...layers, activeLayer] : layers) {
    if (!layer.stream) continue;
    const literal = literalColorOf(layer.color);
    if (literal) colorOverrides.set(layer.stream, literal);
  }

  const palette = spec.palette && spec.palette.length > 0 ? spec.palette : PALETTE;
  const colorFor = (value: string): string => {
    const explicit = spec.colors?.[value] ?? spec.colors?.['*'];
    if (explicit) return explicit;
    if (spec.palette && spec.palette.length > 0) {
      return spec.palette[hashString(value) % spec.palette.length];
    }
    if (by === 'stream') {
      return colorOverrides.get(value) ?? palette[hashString(value) % palette.length];
    }
    return palette[hashString(value) % palette.length];
  };

  const result = new Map<string, DayColor>();
  for (const [dateKey, atoms] of atomsByCell) {
    const counts = new Map<string, number>();
    for (const atom of atoms) {
      const raw = channelValue(atom, by);
      if (raw === undefined || raw === null || raw === '') continue;
      const key = String(raw);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    if (counts.size === 0) continue;

    if (counts.size === 1) {
      const [value] = counts.keys();
      result.set(dateKey, dayColorForHex(colorFor(value)));
      continue;
    }

    const parts = [...counts].map(([value, count]) => ({
      hsl: colorToHsl(colorFor(value)),
      w: Math.sqrt(count),
    }));
    result.set(dateKey, dayColorForRgb(hslToRgb(mixHsl(parts))));
  }
  return result;
}

/** Sekventiell skala över cellens medelvärde för en metric. */
function computeSequentialColors(
  atomsByCell: Map<string, Atom[]>,
  spec: CalendarColor
): Map<string, DayColor> {
  const by = spec.by ?? spec.metric;
  if (!by) return new Map();
  const metric = by.startsWith('values.') ? by.slice(7) : by;

  const averages = new Map<string, number>();
  let dataMin = Infinity;
  let dataMax = -Infinity;

  for (const [dateKey, atoms] of atomsByCell) {
    let sum = 0;
    let count = 0;
    for (const atom of atoms) {
      const value = atom.values[metric];
      if (typeof value !== 'number' || !Number.isFinite(value)) continue;
      sum += value;
      count += 1;
    }
    if (count === 0) continue;
    const average = sum / count;
    averages.set(dateKey, average);
    if (average < dataMin) dataMin = average;
    if (average > dataMax) dataMax = average;
  }
  if (averages.size === 0) return new Map();

  const rawMin = spec.min ?? dataMin;
  const rawMax = spec.max ?? dataMax;
  const low = Math.min(rawMin, rawMax);
  const high = Math.max(rawMin, rawMax);
  const span = high - low;
  const [fromHex, toHex] = spec.range ?? defaultSequentialRange();
  const from = hexToRgb(fromHex) ?? [0.1, 0.1, 0.12];
  const to = hexToRgb(toHex) ?? [0.98, 0.8, 0.08];

  const result = new Map<string, DayColor>();
  for (const [dateKey, average] of averages) {
    const t = span > 0 ? Math.max(0, Math.min(1, (average - low) / span)) : 0.5;
    result.set(
      dateKey,
      dayColorForRgb([
        from[0] + (to[0] - from[0]) * t,
        from[1] + (to[1] - from[1]) * t,
        from[2] + (to[2] - from[2]) * t,
      ])
    );
  }
  return result;
}

function computeAutoColors(
  atomsByCell: Map<string, Atom[]>,
  layers: GogLayer[],
  activeLayer?: GogLayer
): Map<string, DayColor> {
  const colorOverrides = new Map<string, string>();
  const metricByStream = new Map<string, string>();

  for (const layer of layers) {
    if (!layer.stream) continue;
    const literal = literalColorOf(layer.color);
    if (literal) colorOverrides.set(layer.stream, literal);
    const metric = metricField(layer);
    if (metric) metricByStream.set(layer.stream, metric);
  }
  if (activeLayer?.stream) {
    const literal = literalColorOf(activeLayer.color);
    if (literal) colorOverrides.set(activeLayer.stream, literal);
    const metric = metricField(activeLayer);
    if (metric) metricByStream.set(activeLayer.stream, metric);
  }

  const colorForStream = (stream: string): string =>
    colorOverrides.get(stream) ?? PALETTE[hashString(stream) % PALETTE.length];

  const perDay = new Map<string, Map<string, StreamAggregate>>();
  const temperatureRange = new Map<string, { min: number; max: number }>();
  const maxAmountByStream = new Map<string, number>();

  for (const [dateKey, atoms] of atomsByCell) {
    const streams = new Map<string, StreamAggregate>();

    for (const atom of atoms) {
      const valueKeys = Object.keys(atom.values);
      const metric = metricByStream.get(atom.stream) ?? (valueKeys.length > 0 ? valueKeys[0] : undefined);
      const metricValue = metric ? atom.values[metric] : undefined;

      let aggregate = streams.get(atom.stream);
      if (!aggregate) {
        aggregate = {
          amount: 0,
          isTemperature: false,
          metric,
          temperatureSum: 0,
          temperatureCount: 0,
        };
        streams.set(atom.stream, aggregate);
      }

      if (
        typeof metricValue === 'number' &&
        ((metric !== undefined && /temp/i.test(metric)) || /temp/i.test(atom.stream))
      ) {
        aggregate.isTemperature = true;
        aggregate.metric = metric ?? atom.stream;
        aggregate.temperatureSum += metricValue;
        aggregate.temperatureCount += 1;

        const rangeKey = `${atom.stream}:${aggregate.metric}`;
        const range = temperatureRange.get(rangeKey);
        if (range) {
          range.min = Math.min(range.min, metricValue);
          range.max = Math.max(range.max, metricValue);
        } else {
          temperatureRange.set(rangeKey, { min: metricValue, max: metricValue });
        }
      } else {
        aggregate.amount += magnitudeOf(atom, metric);
      }
    }

    perDay.set(dateKey, streams);
    for (const [stream, aggregate] of streams) {
      if (aggregate.isTemperature) continue;
      maxAmountByStream.set(stream, Math.max(maxAmountByStream.get(stream) ?? 0, aggregate.amount));
    }
  }

  const drafts = new Map<string, { parts: { hsl: Hsl; w: number }[]; strength: number }>();
  let maxStrength = 0;

  for (const [dateKey, streams] of perDay) {
    const parts: { hsl: Hsl; w: number }[] = [];
    let strength = 0;

    for (const [stream, aggregate] of streams) {
      if (aggregate.isTemperature && aggregate.temperatureCount > 0 && aggregate.metric) {
        const range = temperatureRange.get(`${stream}:${aggregate.metric}`);
        const average = aggregate.temperatureSum / aggregate.temperatureCount;
        const t = range && range.max > range.min ? (average - range.min) / (range.max - range.min) : 0.5;
        parts.push({ hsl: heatHsl(t), w: 1 });
        strength += 1;
      } else {
        const maxAmount = maxAmountByStream.get(stream) ?? 1;
        const weight = Math.max(0.12, Math.min(1, aggregate.amount / maxAmount));
        parts.push({ hsl: colorToHsl(colorForStream(stream)), w: weight });
        strength += weight;
      }
    }

    if (parts.length === 0) continue;
    drafts.set(dateKey, { parts, strength });
    if (strength > maxStrength) maxStrength = strength;
  }

  const result = new Map<string, DayColor>();
  for (const [dateKey, draft] of drafts) {
    const t = maxStrength > 0 ? draft.strength / maxStrength : 0;
    const rgb = hslToRgb(modulateHsl(mixHsl(draft.parts), t));
    result.set(dateKey, {
      color: rgbToHex(rgb),
      textColor: relativeLuminance(rgb) > 0.12 ? '#09090b' : '#f8fafc',
    });
  }

  return result;
}

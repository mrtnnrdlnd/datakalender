import type { GogColorScale } from '../../core/schema';
import { BendingGeometry, projectPoint, viewCenterX } from '../projection';
import { formatValue } from './text';

/** Ett intervall på värdeaxeln med en fast färg (threshold-skalan). */
export interface ColorInterval {
  /** Undre datavärde; -Infinity för första intervallet. */
  low: number;
  /** Övre datavärde; Infinity för sista intervallet. */
  high: number;
  color: string;
}

export const GOG_PALETTE = [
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

function hashKey(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash);
}

/** Deterministisk färg ur paletten (eller egen palett) för en kategorinyckel. */
export function paletteColor(key: string, palette: string[] = GOG_PALETTE): string {
  const active = palette.length > 0 ? palette : GOG_PALETTE;
  return active[hashKey(key) % active.length];
}

const DEFAULT_THRESHOLDS = [0];
const DEFAULT_RANGE = ['#3b82f6', '#ef4444'];
const CLIP_STEPS = 64;

/** Delar upp värdeaxeln i intervall, ett per färg. */
export function colorIntervals(scale: GogColorScale): ColorInterval[] {
  const thresholds = [...(scale.domain ?? DEFAULT_THRESHOLDS)].sort((a, b) => a - b);
  const range = scale.range.length > 0 ? scale.range : DEFAULT_RANGE;
  const colorAt = (index: number): string => range[Math.min(index, range.length - 1)];

  if (thresholds.length === 0) {
    return [{ low: -Infinity, high: Infinity, color: colorAt(0) }];
  }

  return [
    ...thresholds.map((threshold, index) => ({
      low: index === 0 ? -Infinity : thresholds[index - 1],
      high: threshold,
      color: colorAt(index),
    })),
    {
      low: thresholds[thresholds.length - 1],
      high: Infinity,
      color: colorAt(thresholds.length),
    },
  ];
}

/** Färgen för ett enskilt värde enligt skalan (används av heatmap). */
export function colorForValue(
  value: number,
  scale: GogColorScale,
  dataDomain: [number, number]
): string {
  if (scale.type === 'linear') {
    const [low, high] = linearDomain(scale, dataDomain);
    const t = high > low ? clamp01((value - low) / (high - low)) : 0.5;
    return mixHex(lastColor(scale.range, 0), lastColor(scale.range, 1), t);
  }

  const intervals = colorIntervals(scale);
  for (const interval of intervals) {
    if (value <= interval.high) return interval.color;
  }
  return intervals[intervals.length - 1].color;
}

/** Etikett till legenden, t.ex. "< 0 °C" och "≥ 0 °C". */
export function colorIntervalLabel(
  interval: ColorInterval,
  unit: string | undefined,
  decimals: number
): string {
  const suffix = unit ? ` ${unit}` : '';
  if (!Number.isFinite(interval.low)) {
    return `< ${formatValue(interval.high, decimals)}${suffix}`;
  }
  if (!Number.isFinite(interval.high)) {
    return `≥ ${formatValue(interval.low, decimals)}${suffix}`;
  }
  return `${formatValue(interval.low, decimals)} – ${formatValue(interval.high, decimals)}${suffix}`;
}

/**
 * Klipper ritytan till ett intervall mellan två värden på den lokala y-axeln.
 * Gränserna följer hjulets böjning, så samma metod fungerar både polar och
 * uträtat läge. -Infinity/+Infinity täcks av ritytans ytterkanter.
 */
export function clipToColorInterval(
  ctx: CanvasRenderingContext2D,
  geom: BendingGeometry,
  yScale: (value: number) => number,
  interval: ColorInterval,
  span: number
): void {
  const farOut = geom.calThickness + geom.plotThickness + geom.height + 256;
  const farIn = geom.isPolar ? -geom.R + 0.5 : -geom.height - 256;
  const lowY = Number.isFinite(interval.low) ? yScale(interval.low) : farIn;
  const highY = Number.isFinite(interval.high) ? yScale(interval.high) : farOut;

  const center = viewCenterX(geom);
  ctx.beginPath();
  const lowStart = projectPoint(center - span, lowY, geom);
  ctx.moveTo(lowStart.sx, lowStart.sy);
  for (let i = 1; i <= CLIP_STEPS; i++) {
    const p = projectPoint(center - span + (2 * span * i) / CLIP_STEPS, lowY, geom);
    ctx.lineTo(p.sx, p.sy);
  }

  const highEnd = projectPoint(center + span, highY, geom);
  ctx.lineTo(highEnd.sx, highEnd.sy);
  for (let i = CLIP_STEPS - 1; i >= 0; i--) {
    const p = projectPoint(center - span + (2 * span * i) / CLIP_STEPS, highY, geom);
    ctx.lineTo(p.sx, p.sy);
  }

  ctx.closePath();
  ctx.clip();
}

/** Mjuk gradient över spårets skala, radiell i hjulet och vertikal när det är uträtat. */
export function colorGradient(
  ctx: CanvasRenderingContext2D,
  geom: BendingGeometry,
  yScale: (value: number) => number,
  scale: GogColorScale,
  dataDomain: [number, number]
): CanvasGradient {
  const [low, high] = linearDomain(scale, dataDomain);
  const yLow = yScale(low);
  const yHigh = yScale(high);
  const from = lastColor(scale.range, 0);
  const to = lastColor(scale.range, 1);

  let gradient: CanvasGradient;
  if (geom.isPolar) {
    const inner = Math.max(0.01, geom.R + yLow);
    const outer = Math.max(inner + 0.01, geom.R + yHigh);
    gradient = ctx.createRadialGradient(geom.cx, geom.cy, inner, geom.cx, geom.cy, outer);
  } else {
    gradient = ctx.createLinearGradient(0, geom.Yc - yLow, 0, geom.Yc - yHigh);
  }
  gradient.addColorStop(0, from);
  gradient.addColorStop(1, to);
  return gradient;
}

/** Färger mellan skalans ändpunkter, för en legend. */
export function colorScaleStops(scale: GogColorScale, count = 5): string[] {
  const from = lastColor(scale.range, 0);
  const to = lastColor(scale.range, 1);
  return Array.from({ length: count }, (_, index) =>
    mixHex(from, to, count > 1 ? index / (count - 1) : 0.5)
  );
}

export function linearColorDomain(
  scale: GogColorScale,
  dataDomain: [number, number]
): [number, number] {
  return linearDomain(scale, dataDomain);
}

function linearDomain(
  scale: GogColorScale,
  dataDomain: [number, number]
): [number, number] {
  if (scale.domain && scale.domain.length >= 2) {
    const low = Math.min(...scale.domain);
    const high = Math.max(...scale.domain);
    if (high > low) return [low, high];
  }
  return dataDomain;
}

function lastColor(range: string[], index: number): string {
  return range[Math.min(index, range.length - 1)] ?? DEFAULT_RANGE[index];
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/** Blandar två hexfärger; andra färgformat lämnas som de är vid ändpunkterna. */
export function mixHex(from: string, to: string, t: number): string {
  const a = hexToRgb(from);
  const b = hexToRgb(to);
  if (!a || !b) return t < 0.5 ? from : to;

  const channel = (index: number) =>
    Math.round((a[index] + (b[index] - a[index]) * clamp01(t)) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${channel(0)}${channel(1)}${channel(2)}`;
}

export function hexToRgb(value: string): [number, number, number] | null {
  let hex = value.trim().replace(/^#/, '');
  if (hex.length === 3) {
    hex = hex
      .split('')
      .map((c) => c + c)
      .join('');
  }
  if (!/^[0-9a-f]{6}$/i.test(hex)) return null;
  return [
    parseInt(hex.slice(0, 2), 16) / 255,
    parseInt(hex.slice(2, 4), 16) / 255,
    parseInt(hex.slice(4, 6), 16) / 255,
  ];
}

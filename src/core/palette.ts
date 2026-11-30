/** Stable, theme-friendly category colors used by the visualization and the UI. */

export const PALETTE_IDS = ['default', 'cool', 'warm', 'mono'] as const;
export type PaletteId = (typeof PALETTE_IDS)[number];

const DEFAULT_PALETTE = [
  '#38bdf8',
  '#a78bfa',
  '#f472b6',
  '#fbbf24',
  '#34d399',
  '#fb7185',
  '#60a5fa',
  '#facc15',
  '#2dd4bf',
  '#c084fc',
] as const;

const COOL_PALETTE = [
  '#22d3ee',
  '#38bdf8',
  '#60a5fa',
  '#818cf8',
  '#a78bfa',
  '#2dd4bf',
  '#34d399',
  '#5eead4',
  '#93c5fd',
  '#c4b5fd',
] as const;

const WARM_PALETTE = [
  '#fb7185',
  '#f472b6',
  '#f97316',
  '#fbbf24',
  '#facc15',
  '#f87171',
  '#fb923c',
  '#fda4af',
  '#fde047',
  '#fca5a5',
] as const;

const MONO_PALETTE = [
  '#e2e8f0',
  '#cbd5e1',
  '#94a3b8',
  '#64748b',
  '#d1d5db',
  '#a1a1aa',
  '#71717a',
  '#52525b',
  '#9ca3af',
  '#6b7280',
] as const;

export const CATEGORY_PALETTES: Record<PaletteId, readonly string[]> = {
  default: DEFAULT_PALETTE,
  cool: COOL_PALETTE,
  warm: WARM_PALETTE,
  mono: MONO_PALETTE,
};

export const METRIC_FALLBACK_COLOR = '#64748b';

function hashString(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function colorForCategory(category: string, palette: PaletteId = 'default'): string {
  const colors = CATEGORY_PALETTES[palette] ?? CATEGORY_PALETTES.default;
  return colors[hashString(category) % colors.length] ?? METRIC_FALLBACK_COLOR;
}

/**
 * Deterministic color for a configured series. The metric (not the editable
 * label) is the key, so renaming a series does not change its color. Boxplots
 * get their own color because the mark type is part of the key.
 */
export function colorForSeries(
  series: {
    id: string;
    metric?: string;
    expression?: string;
    category?: string | null;
    color?: string;
    mark?: string;
  },
  palette: PaletteId = 'default',
): string {
  if (series.color) return series.color;
  const source = series.metric
    ? `metric:${series.metric}`
    : series.expression
      ? `expr:${series.expression}`
      : `series:${series.id}`;
  const key = `${source}:${series.category ?? '*'}:${series.mark ?? 'line'}`;
  return colorForCategory(key, palette);
}

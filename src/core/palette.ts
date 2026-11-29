/** Stable, theme-friendly category colors used by the visualization and the UI. */
export const CATEGORY_PALETTE = [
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

export const METRIC_FALLBACK_COLOR = '#64748b';

function hashString(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function colorForCategory(category: string): string {
  return CATEGORY_PALETTE[hashString(category) % CATEGORY_PALETTE.length] ?? CATEGORY_PALETTE[0];
}

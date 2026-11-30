import type { Atom, GogLayer } from '../../core/schema';

/** Fasta färger skrivs som CSS-färg (helst #rrggbb); allt annat tolkas som en kanal. */
export function isColorLiteral(value: string | undefined): boolean {
  if (!value) return false;
  return /^(#|rgb\(|rgba\(|hsl\(|hsla\(|oklch\(|lab\(|lch\(|color\()/i.test(value.trim());
}

/** Läser en Plot-kanal ur en atom: stream, tags.<namn> eller ett metricnamn. */
export function channelValue(
  atom: Atom,
  field: string | undefined
): string | number | boolean | undefined {
  if (!field) return undefined;
  if (field === 'stream') return atom.stream;
  if (field.startsWith('tags.')) return atom.tags[field.slice(5)];
  if (field.startsWith('values.')) return atom.values[field.slice(7)];
  return atom.values[field];
}

export function metricField(layer: GogLayer): string | undefined {
  return layer.y ?? layer.metric;
}

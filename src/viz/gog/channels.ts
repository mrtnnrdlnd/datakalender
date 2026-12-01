import type { Atom, GogColorScale, GogLayer } from '../../core/schema';

/** Fasta färger skrivs som CSS-färg (helst #rrggbb); allt annat tolkas som en kanal. */
export function isColorLiteral(value: string | undefined): boolean {
  if (!value) return false;
  return /^(#|rgb\(|rgba\(|hsl\(|hsla\(|oklch\(|lab\(|lch\(|color\()/i.test(value.trim());
}

/** En färgskala (objekt) i color-kanalen, om det inte är en fast färg/kanal. */
export function colorScaleOf(color: GogLayer['color']): GogColorScale | undefined {
  return typeof color === 'object' && color !== null ? color : undefined;
}

/** Kanalnamnet när color är en sträng; undefined för fasta färger och färgskalor. */
export function colorChannelOf(color: GogLayer['color']): string | undefined {
  return typeof color === 'string' ? color : undefined;
}

/** Fast färg (literal) när color är en sträng, annars undefined. */
export function literalColorOf(color: GogLayer['color']): string | undefined {
  const channel = colorChannelOf(color);
  return isColorLiteral(channel) ? channel : undefined;
}

/** Kategoriell kanal (stream eller tags.<namn>), till skillnad från numeriska metrics. */
export function isCategoricalChannel(field: string | undefined): boolean {
  return !!field && (field === 'stream' || field.startsWith('tags.'));
}

/** Sant när color-kanalen styr serieindelning via en kategoriell kanal (stream/tags). */
export function hasCategoricalColorChannel(color: GogLayer['color']): boolean {
  const channel = colorChannelOf(color);
  return !!channel && !isColorLiteral(channel) && isCategoricalChannel(channel);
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

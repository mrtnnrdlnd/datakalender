import { atomTimestamps, type Atom, type GogLayer, type GogTransform } from '../../domain';
import {
  channelValue,
  colorChannelOf,
  isCategoricalChannel,
  isColorLiteral,
  metricField,
} from './channels';
import { paletteColor } from './colorScale';
import {
  defaultTransformRegistry,
  type PlotDatum,
  type PlotSeriesContext,
} from './transforms';
import type { WheelData } from './wheelData';
import { indexAtomsByCell, valueForAtom } from './wheelData';

export type { PlotDatum, PlotSeriesContext } from './transforms';

export interface PlotGroup {
  key: string;
  color: string;
  points: PlotDatum[];
}

export interface PlotFacet {
  key: string;
  groups: PlotGroup[];
}

const isMetricField = (field: string | undefined, atoms: Atom[]): boolean =>
  !!field &&
  !isColorLiteral(field) &&
  !isCategoricalChannel(field) &&
  atoms.some((atom) => typeof atom.values[field] === 'number');

const EMPTY_ATOMS: Atom[] = [];

/**
 * Cacha grupperade databuckets (facet / kategoriell color) per `WheelData`-instans så att
 * 60fps-panorering aldrig behöver indexera om facetterade atomer varje frame.
 */
const groupBucketCache = new WeakMap<WheelData, Map<string, Map<string, Atom[]>>>();

function cachedGroupBuckets(
  data: WheelData,
  cacheKey: string,
  atoms: Atom[],
  dataCellMs: number
): Map<string, Atom[]> {
  let byKey = groupBucketCache.get(data);
  if (!byKey) {
    byKey = new Map();
    groupBucketCache.set(data, byKey);
  }
  const hit = byKey.get(cacheKey);
  if (hit) return hit;
  const indexed = indexAtomsByCell(atoms, dataCellMs);
  byKey.set(cacheKey, indexed);
  return indexed;
}

function aggregateValue(mode: NonNullable<GogLayer['aggregate']>, values: number[]): number {
  if (values.length === 0) return 0;
  switch (mode) {
    case 'mean':
      return values.reduce((sum, value) => sum + value, 0) / values.length;
    case 'min':
      return Math.min(...values);
    case 'max':
      return Math.max(...values);
    case 'count':
      return values.length;
    case 'sum':
    default:
      return values.reduce((sum, value) => sum + value, 0);
  }
}

function groupColor(key: string, fixed: string | undefined): string {
  if (isColorLiteral(fixed)) return fixed!;
  if (!key) return '#facc15';
  return paletteColor(key);
}

function uniqueValues(atoms: Atom[], field: string): string[] {
  const values = new Set<string>();
  for (const atom of atoms) {
    const value = channelValue(atom, field);
    if (value !== undefined && value !== null) values.add(String(value));
  }
  return [...values].sort((a, b) => a.localeCompare(b));
}

function atomTime(atom: Atom, xField: string | undefined): number {
  const { startMs, endMs } = atomTimestamps(atom);
  return xField === 'end' && endMs !== null ? endMs : startMs;
}

function numericChannel(atom: Atom, field: string | undefined): number | undefined {
  if (!field) return undefined;
  const value = channelValue(atom, field);
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function textChannel(atom: Atom, field: string | undefined): string | undefined {
  if (!field || field.includes('{')) return undefined;
  const value = channelValue(atom, field);
  return value === undefined || value === null ? undefined : String(value);
}

/**
 * Bygger Plot-lika grupper för ett spår:
 * - `facet` delar upp i rader (en per grupp),
 * - `color` som är `stream`/`tags.<namn>` delar upp i flera serier i samma rad,
 * - `aggregate` styr kolumnvärdet; `none` behåller varje post,
 * - `transform` delegeras till registrerade GoG-transformplugins (`defaultTransformRegistry`).
 */
export function buildPlotSeries(layer: GogLayer, ctx: PlotSeriesContext): PlotFacet[] {
  const atoms = layer.stream
    ? (ctx.data.streamAtoms.get(layer.stream) ?? EMPTY_ATOMS)
    : ctx.data.atoms;
  if (atoms.length === 0) return [];

  const facetField = isCategoricalChannel(layer.facet) ? layer.facet : undefined;
  const colorChannel = colorChannelOf(layer.color);
  const colorField = isCategoricalChannel(colorChannel) ? colorChannel : undefined;
  const colorMetric = isMetricField(colorChannel, atoms) ? colorChannel : undefined;
  const transform = layer.transform;
  const facetKeys = facetField ? uniqueValues(atoms, facetField) : [''];

  const facets: PlotFacet[] = [];

  for (const facetKey of facetKeys) {
    const facetAtoms = facetField
      ? atoms.filter((atom) => String(channelValue(atom, facetField)) === facetKey)
      : atoms;
    if (facetAtoms.length === 0) continue;

    const colorKeys = colorField ? uniqueValues(facetAtoms, colorField) : [''];
    const groups: PlotGroup[] = [];

    for (const colorKey of colorKeys) {
      const groupAtoms = colorField
        ? facetAtoms.filter((atom) => String(channelValue(atom, colorField)) === colorKey)
        : facetAtoms;
      if (groupAtoms.length === 0) continue;

      const key = colorField ? colorKey : facetField ? facetKey : '';
      const groupCacheKey = `${layer.stream ?? '*'}|${facetField ?? ''}:${facetKey}|${colorField ?? ''}:${colorKey}`;
      groups.push({
        key,
        color: groupColor(key, colorChannel),
        points: transform
          ? buildTransformPoints(layer, groupAtoms, ctx, transform)
          : buildPoints(layer, groupAtoms, ctx, colorMetric, groupCacheKey),
      });
    }

    if (groups.length > 0) facets.push({ key: facetKey, groups });
  }

  return facets;
}

function buildTransformPoints(
  layer: GogLayer,
  atoms: Atom[],
  ctx: PlotSeriesContext,
  transform: GogTransform
): PlotDatum[] {
  const plugin = defaultTransformRegistry.require(transform.type);
  return plugin.buildPoints(layer, atoms, ctx, transform);
}

function buildPoints(
  layer: GogLayer,
  atoms: Atom[],
  ctx: PlotSeriesContext,
  colorMetric: string | undefined,
  groupCacheKey: string
): PlotDatum[] {
  const aggregate = layer.aggregate ?? 'sum';
  const metric = metricField(layer);
  const xField = layer.x === 'end' ? 'end' : 'start';

  if (aggregate === 'none') {
    const viewCenter = ctx.viewCenterTime ?? ctx.centerTime;
    const minTime = viewCenter - ctx.halfColumns * ctx.columnMs;
    const maxTime = viewCenter + ctx.halfColumns * ctx.columnMs;
    return atoms
      .filter((atom) => {
        const time = atomTime(atom, xField);
        return Number.isFinite(time) && time >= minTime && time <= maxTime;
      })
      .map((atom) => {
        const time = atomTime(atom, xField);
        const value = valueForAtom(atom, metric);
        return {
          x: ((time - ctx.centerTime) / ctx.columnMs) * ctx.columnWidth,
          value,
          samples: [value],
          lower: numericChannel(atom, layer.y1),
          upper: numericChannel(atom, layer.y2),
          primaryAtom: atom,
          textValue: textChannel(atom, layer.text),
          colorValue: numericChannel(atom, colorMetric),
        };
      })
      .sort((a, b) => a.x - b.x);
  }

  const dataCellMs = ctx.dataCellMs ?? ctx.cellMs;
  const baseAtoms = layer.stream ? ctx.data.streamAtoms.get(layer.stream) : ctx.data.atoms;
  const cachedBuckets =
    ctx.data.cellMs === dataCellMs && atoms === baseAtoms
      ? layer.stream
        ? ctx.data.streamCellAtoms.get(layer.stream)
        : ctx.data.cellAtoms
      : undefined;
  const buckets =
    cachedBuckets ??
    cachedGroupBuckets(ctx.data, `${groupCacheKey}|${dataCellMs}`, atoms, dataCellMs);
  const points: PlotDatum[] = [];

  for (let c = -ctx.halfColumns; c < ctx.halfColumns; c += ctx.stride) {
    const columnStartMs = ctx.centerColumnMs + c * ctx.columnMs;
    const x =
      ((columnStartMs - ctx.centerTime) / ctx.columnMs) * ctx.columnWidth + ctx.columnWidth * 0.5;

    const samples: number[] = [];
    const lowerValues: number[] = [];
    const upperValues: number[] = [];
    const colorValues: number[] = [];
    let primaryAtom: Atom | undefined;
    let textValue: string | undefined;
    const dataCellCount = Math.max(1, Math.ceil(ctx.columnMs / dataCellMs));

    for (let cellIndex = 0; cellIndex < dataCellCount; cellIndex++) {
      const cellStartMs = columnStartMs + cellIndex * dataCellMs;
      const cellKey = String(Math.floor(cellStartMs / dataCellMs));
      const atomsInCell = buckets.get(cellKey);
      if (!atomsInCell) continue;

      for (const atom of atomsInCell) {
        if (!primaryAtom) primaryAtom = atom;
        if (!textValue) textValue = textChannel(atom, layer.text);
        samples.push(valueForAtom(atom, metric));
        const lower = numericChannel(atom, layer.y1);
        if (lower !== undefined) lowerValues.push(lower);
        const upper = numericChannel(atom, layer.y2);
        if (upper !== undefined) upperValues.push(upper);
        const color = numericChannel(atom, colorMetric);
        if (color !== undefined) colorValues.push(color);
      }
    }

    const value =
      samples.length > 0
        ? aggregateValue(aggregate, samples)
        : lowerValues.length > 0 && upperValues.length > 0
          ? (aggregateValue(aggregate, lowerValues) + aggregateValue(aggregate, upperValues)) / 2
          : 0;

    const lower =
      lowerValues.length > 0
        ? Math.min(...lowerValues)
        : samples.length > 0
          ? Math.min(...samples)
          : undefined;
    const upper =
      upperValues.length > 0
        ? Math.max(...upperValues)
        : samples.length > 0
          ? Math.max(...samples)
          : undefined;

    points.push({
      x,
      value,
      samples,
      lower,
      upper,
      primaryAtom,
      textValue,
      colorValue: colorValues.length > 0 ? aggregateValue(aggregate, colorValues) : undefined,
    });
  }

  return points;
}

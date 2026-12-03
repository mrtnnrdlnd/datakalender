import type {
  Atom,
  GogLayer,
  GogResponseTransform,
  GogTransform,
  GogTrendTransform,
} from '../../core/schema';
import { MS_PER_DAY } from '../../core/datetime';
import {
  channelValue,
  colorChannelOf,
  isCategoricalChannel,
  isColorLiteral,
  metricField,
} from './channels';
import { paletteColor } from './colorScale';
import {
  createResponseModel,
  parseDurationMs,
  responseAt,
  responseDoses,
  responsePeakTimeMs,
} from './response';
import { createTrendFit, trendPoints } from './trend';
import type { WheelData } from './wheelData';
import { indexAtomsByCell, valueForAtom } from './wheelData';

/** Ett värde i ett Plot-likt spår, i hjulets lokala x-koordinat. */
export interface PlotDatum {
  x: number;
  value: number;
  /** Råvärden i kolumnen; används av boxplot och som fallback för errorbar/band. */
  samples: number[];
  lower?: number;
  upper?: number;
  primaryAtom?: Atom;
  textValue?: string;
  /** Numeriskt color-värde (t.ex. heatmap). */
  colorValue?: number;
}

export interface PlotGroup {
  key: string;
  color: string;
  points: PlotDatum[];
}

export interface PlotFacet {
  key: string;
  groups: PlotGroup[];
}

export interface PlotSeriesContext {
  data: WheelData;
  centerTime: number;
  centerColumnMs: number;
  /** Tiden i vyens mitt; skild från centerTime när kameran panorerar. */
  viewCenterTime?: number;
  columnMs: number;
  cellMs: number;
  /** Cellstorlek för databuckets; standard samma som cellMs. */
  dataCellMs?: number;
  rings: number;
  columnWidth: number;
  halfColumns: number;
  stride: number;
}

const isMetricField = (field: string | undefined, atoms: Atom[]): boolean =>
  !!field &&
  !isColorLiteral(field) &&
  !isCategoricalChannel(field) &&
  atoms.some((atom) => typeof atom.values[field] === 'number');

const EMPTY_ATOMS: Atom[] = [];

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
  const useEnd = xField === 'end' && atom.end;
  return Date.parse(useEnd ? atom.end! : atom.start);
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
 * - `transform: response` byter ut kolumnvärdena mot en beräknad impulskurva.
 *
 * Nya marks behöver bara konsumera `PlotDatum`; de behöver inte känna till
 * atomer, celler eller fältnamn.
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
      groups.push({
        key,
        color: groupColor(key, colorChannel),
        points: transform
          ? buildTransformPoints(layer, groupAtoms, ctx, transform)
          : buildPoints(layer, groupAtoms, ctx, colorMetric),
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
  return transform.type === 'response'
    ? buildResponsePoints(layer, atoms, ctx, transform)
    : buildTrendPoints(layer, atoms, ctx, transform);
}

/**
 * Trendlinje över råvärdena i det synliga intervallet. Anpassningen görs på
 * punkterna i vyn och ritas över datans utsträckning, så en zoomad vy inte
 * extrapolerar långt utanför mätpunkterna.
 */
function buildTrendPoints(
  layer: GogLayer,
  atoms: Atom[],
  ctx: PlotSeriesContext,
  transform: GogTrendTransform
): PlotDatum[] {
  const viewCenter = ctx.viewCenterTime ?? ctx.centerTime;
  const start = viewCenter - ctx.halfColumns * ctx.columnMs;
  const end = viewCenter + ctx.halfColumns * ctx.columnMs;

  // Ett rullande medelvärde behöver halva fönstret utanför kanten för att bli
  // definierat ända ut i vyn.
  const marginMs =
    transform.method === 'movingAverage'
      ? (parseDurationMs(transform.window ?? '7d') ?? 7 * MS_PER_DAY)
      : 0;
  const points = trendPoints(atoms, metricField(layer), start - marginMs, end + marginMs);
  if (points.length === 0) return [];

  const fit = createTrendFit(points, transform);
  if (!fit) return [];

  const fitStart = Math.max(start, points[0].x);
  const fitEnd = Math.min(end, points[points.length - 1].x);
  if (fitEnd <= fitStart) return [];

  const visibleWidth = ctx.halfColumns * ctx.columnWidth * 2;
  const steps = Math.max(2, Math.min(400, Math.round(visibleWidth / 3)));

  const result: PlotDatum[] = [];
  for (let i = 0; i <= steps; i++) {
    const time = fitStart + ((fitEnd - fitStart) * i) / steps;
    const value = fit(time);
    if (!Number.isFinite(value)) continue;
    result.push({
      x: ((time - ctx.centerTime) / ctx.columnMs) * ctx.columnWidth,
      value,
      samples: [],
    });
  }
  return result;
}

/**
 * Beräknad kurva över hela det synliga intervallet: varje atom är en dos och
 * värdet vid varje sampling är summan av dosernas exponentialsvansar.
 * Samplingen följer både skärmens pixlar och modellens halveringstid, så kurvan
 * blir mjuk utan att datan byggs om.
 */
function buildResponsePoints(
  layer: GogLayer,
  atoms: Atom[],
  ctx: PlotSeriesContext,
  transform: GogResponseTransform
): PlotDatum[] {
  const doses = responseDoses(atoms, metricField(layer));
  const model = createResponseModel(transform);
  const viewCenter = ctx.viewCenterTime ?? ctx.centerTime;
  const start = viewCenter - ctx.halfColumns * ctx.columnMs;
  const end = viewCenter + ctx.halfColumns * ctx.columnMs;
  const visibleWidth = ctx.halfColumns * ctx.columnWidth * 2;

  // Rutnätet måste lösa upp modellens snabbaste svans, inte bara skärmens pixlar.
  const fastestHalfLife = Math.min(
    model.halfLifeMs,
    model.absorptionHalfLifeMs ?? model.halfLifeMs
  );
  const pixelSteps = Math.round(visibleWidth / 3);
  const modelSteps = Math.ceil((end - start) / (fastestHalfLife / 8));
  const steps = Math.max(48, Math.min(1200, Math.max(pixelSteps, modelSteps)));

  const times = new Set<number>();
  for (let i = 0; i <= steps; i++) {
    times.add(start + ((end - start) * i) / steps);
  }

  // Ta alltid med doserna och absorptions-topparna, så att varje puckel syns
  // även när det fasta rutnätet är grovt (t.ex. ett helt år i vyn).
  const peak = responsePeakTimeMs(model);
  for (const dose of doses) {
    if (dose.time < start || dose.time > end) continue;
    times.add(dose.time);
    if (peak !== undefined && dose.time + peak <= end) {
      times.add(dose.time + peak);
    }
  }

  return [...times]
    .sort((a, b) => a - b)
    .map((time) => ({
      x: ((time - ctx.centerTime) / ctx.columnMs) * ctx.columnWidth,
      value: responseAt(time, doses, model),
      samples: [],
    }));
}

function buildPoints(
  layer: GogLayer,
  atoms: Atom[],
  ctx: PlotSeriesContext,
  colorMetric: string | undefined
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
  // Vanliga spår (utan facet/färggrupper) återanvänder databucketen som redan
  // byggdes när datan förbereddes, i stället för att indexera om alla atomer.
  const cachedBuckets =
    ctx.data.cellMs === dataCellMs && atoms === baseAtoms
      ? layer.stream
        ? ctx.data.streamCellAtoms.get(layer.stream)
        : ctx.data.cellAtoms
      : undefined;
  const buckets = cachedBuckets ?? indexAtomsByCell(atoms, dataCellMs);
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
    // Aggregera per databucket i stället för per visningsring: när databucketen
    // är grövre än rutorna (t.ex. sekunder över ett år) blir loopen mycket kortare.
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

import { atomTimestamps, type Atom, type CalendarColorValue, type GogLayer } from '../../domain';
import { computeCellColors, DayColor } from './cellColor';

export interface CellValue {
  value: number;
  /** Antal atomer som räknats in i cellen (för mean/count). */
  count: number;
  primaryAtom?: Atom;
}

/** En enskild post i ett spår med aggregate: 'none'. */
export interface LayerPoint {
  timeMs: number;
  value: number;
  primaryAtom?: Atom;
}

export interface WheelData {
  /** Databuckets storlek som indexeringen byggdes med. */
  cellMs: number;
  /** Alla synliga atomer, för marks som behöver råvärden (boxplot, heatmap, facet). */
  atoms: Atom[];
  cellAtoms: Map<string, Atom[]>;
  /** Atomerna per stream, så att spår slipper filtrera om varje frame. */
  streamAtoms: Map<string, Atom[]>;
  /** Samma databuckets per stream, för spår som filtrerar på stream. */
  streamCellAtoms: Map<string, Map<string, Atom[]>>;
  cellColors: Map<string, DayColor>;
  layerValues: Map<string, Map<string, CellValue>>;
  layerPoints: Map<string, LayerPoint[]>;
}

export function indexAtomsByCell(atoms: Atom[], cellMs: number): Map<string, Atom[]> {
  const byCell = new Map<string, Atom[]>();
  for (const atom of atoms) {
    const { startMs: t0, endMs } = atomTimestamps(atom);
    const t1 = endMs !== null ? Math.max(t0, endMs - 1) : t0;
    const first = Math.floor(t0 / cellMs);
    const last = Math.floor(t1 / cellMs);

    for (let k = first; k <= last; k++) {
      const key = String(k);
      const list = byCell.get(key) ?? [];
      list.push(atom);
      byCell.set(key, list);
    }
  }
  return byCell;
}

export function valueForAtom(atom: Atom, metric: string | undefined): number {
  if (metric && typeof atom.values[metric] === 'number') {
    return atom.values[metric];
  }
  const values = Object.values(atom.values);
  return values.length > 0 ? values[0] : 1;
}

function aggregateValue(
  mode: NonNullable<GogLayer['aggregate']>,
  sum: number,
  count: number,
  min: number,
  max: number
): number {
  switch (mode) {
    case 'mean':
      return count > 0 ? sum / count : 0;
    case 'min':
      return count > 0 ? min : 0;
    case 'max':
      return count > 0 ? max : 0;
    case 'count':
      return count;
    case 'sum':
    default:
      return sum;
  }
}

/**
 * Förberäknar allt som inte beror på panorering/zoom:
 * - atomindex per cell (för färger och träffytor)
 * - cellfärger (vyns färgkanal, annars mix/mängd/temperatur)
 * - aggregerat värde per cell och lager (sum/mean/min/max/count)
 * - enskilda punkter per lager när spåret är satt till aggregate: 'none'
 *
 * Resultatet återanvänds mellan frames så att panering bara behöver räkna
 * om skärmpositioner.
 */
export function prepareWheelData(
  atoms: Atom[],
  layers: GogLayer[],
  cellMs: number,
  calendarColor?: CalendarColorValue
): WheelData {
  const cellAtoms = indexAtomsByCell(atoms, cellMs);
  const cellColors = computeCellColors(cellAtoms, layers, undefined, calendarColor);
  const layerValues = new Map<string, Map<string, CellValue>>();
  const layerPoints = new Map<string, LayerPoint[]>();
  const streamAtoms = new Map<string, Atom[]>();
  const streamCellAtoms = new Map<string, Map<string, Atom[]>>();
  for (const layer of layers) {
    const stream = layer.stream;
    if (!stream || streamAtoms.has(stream)) continue;
    const atomsForStream = atoms.filter((atom) => atom.stream === stream);
    streamAtoms.set(stream, atomsForStream);
    streamCellAtoms.set(stream, indexAtomsByCell(atomsForStream, cellMs));
  }

  for (const layer of layers) {
    const aggregate = layer.aggregate ?? 'sum';
    const metric = layer.y ?? layer.metric;
    const atomsForLayer = layer.stream ? streamAtoms.get(layer.stream)! : atoms;

    if (aggregate === 'none') {
      const points = atomsForLayer
        .map((atom) => ({
          timeMs: atomTimestamps(atom).startMs,
          value: valueForAtom(atom, metric),
          primaryAtom: atom,
        }))
        .filter((point) => Number.isFinite(point.timeMs) && Number.isFinite(point.value))
        .sort((a, b) => a.timeMs - b.timeMs);

      layerPoints.set(layer.id, points);
      layerValues.set(layer.id, new Map());
      continue;
    }

    const cellMap = layer.stream ? streamCellAtoms.get(layer.stream)! : cellAtoms;
    const values = new Map<string, CellValue>();

    for (const [key, atomsInCell] of cellMap) {
      let sum = 0;
      let count = 0;
      let min = Infinity;
      let max = -Infinity;
      let primaryAtom: Atom | undefined;

      for (const atom of atomsInCell) {
        if (!primaryAtom) primaryAtom = atom;
        const value = valueForAtom(atom, metric);
        sum += value;
        count += 1;
        if (value < min) min = value;
        if (value > max) max = value;
      }

      values.set(key, {
        value: aggregateValue(aggregate, sum, count, min, max),
        count,
        primaryAtom,
      });
    }

    layerValues.set(layer.id, values);
    layerPoints.set(layer.id, []);
  }

  return {
    cellMs,
    atoms,
    cellAtoms,
    streamAtoms,
    streamCellAtoms,
    cellColors,
    layerValues,
    layerPoints,
  };
}

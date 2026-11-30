import { Atom, GogLayer } from '../../core/schema';
import { computeCellColors, DayColor } from './cellColor';

export interface CellValue {
  value: number;
  primaryAtom?: Atom;
}

export interface WheelData {
  cellAtoms: Map<string, Atom[]>;
  cellColors: Map<string, DayColor>;
  layerValues: Map<string, Map<string, CellValue>>;
}

export function indexAtomsByCell(atoms: Atom[], cellMs: number): Map<string, Atom[]> {
  const byCell = new Map<string, Atom[]>();
  for (const atom of atoms) {
    const t0 = Date.parse(atom.start);
    const t1 = atom.end ? Math.max(t0, Date.parse(atom.end) - 1) : t0;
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

function valueForAtom(atom: Atom, metric: string | undefined): number {
  if (metric && typeof atom.values[metric] === 'number') {
    return atom.values[metric];
  }
  const values = Object.values(atom.values);
  return values.length > 0 ? values[0] : 1;
}

/**
 * Förberäknar allt som inte beror på panorering/zoom:
 * - atomindex per cell (för färger och träffytor)
 * - cellfärger (mix, mängd, temperatur)
 * - summerat värde per cell och lager (för de yttre grafspåren)
 *
 * Resultatet återanvänds mellan frames så att panering bara behöver räkna
 * om skärmpositioner.
 */
export function prepareWheelData(
  atoms: Atom[],
  layers: GogLayer[],
  cellMs: number
): WheelData {
  const cellAtoms = indexAtomsByCell(atoms, cellMs);
  const cellColors = computeCellColors(cellAtoms, layers);
  const layerValues = new Map<string, Map<string, CellValue>>();

  for (const layer of layers) {
    const cellMap = layer.stream
      ? indexAtomsByCell(
          atoms.filter((atom) => atom.stream === layer.stream),
          cellMs
        )
      : cellAtoms;
    const values = new Map<string, CellValue>();

    for (const [key, atomsInCell] of cellMap) {
      let value = 0;
      let primaryAtom: Atom | undefined;

      for (const atom of atomsInCell) {
        if (!primaryAtom) primaryAtom = atom;
        value += valueForAtom(atom, layer.metric);
      }

      values.set(key, { value, primaryAtom });
    }

    layerValues.set(layer.id, values);
  }

  return { cellAtoms, cellColors, layerValues };
}

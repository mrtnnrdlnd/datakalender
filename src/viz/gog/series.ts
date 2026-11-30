import type { Atom, GogLayer } from '../../core/schema';
import type { WheelData } from './wheelData';

export interface GogSeriesPoint {
  x: number;
  value: number;
  primaryAtom?: Atom;
}

export interface SeriesContext {
  data: WheelData;
  centerTime: number;
  centerColumnMs: number;
  columnMs: number;
  cellMs: number;
  rings: number;
  columnWidth: number;
  halfColumns: number;
  /** Sampla serien när det finns fler kolumner än så (t.ex. timläge i årsöversikt). */
  stride: number;
}

/**
 * Bygger en serie i hjulets lokala x-koordinat för ett spår.
 * Aggregerade spår får ett värde per kolumn; aggregate 'none' behåller varje
 * enskild post på sin egen tid.
 */
export function buildLayerSeries(layer: GogLayer, ctx: SeriesContext): GogSeriesPoint[] {
  const aggregate = layer.aggregate ?? 'sum';

  if (aggregate === 'none') {
    // Varje post ritas för sig, på sin egen tid — även i vecko-/dygnsvy.
    const minX = -ctx.halfColumns * ctx.columnWidth;
    const maxX = ctx.halfColumns * ctx.columnWidth;
    return (ctx.data.layerPoints.get(layer.id) ?? [])
      .map((point) => ({
        x: ((point.timeMs - ctx.centerTime) / ctx.columnMs) * ctx.columnWidth,
        value: point.value,
        primaryAtom: point.primaryAtom,
      }))
      .filter((point) => point.x >= minX && point.x <= maxX);
  }

  const cellValues = ctx.data.layerValues.get(layer.id);
  const series: GogSeriesPoint[] = [];

  for (let c = -ctx.halfColumns; c < ctx.halfColumns; c += ctx.stride) {
    const columnStartMs = ctx.centerColumnMs + c * ctx.columnMs;
    const x =
      ((columnStartMs - ctx.centerTime) / ctx.columnMs) * ctx.columnWidth +
      ctx.columnWidth * 0.5;
    // Kolumnen summerar sina celler enligt spårets aggregering: mean viktas
    // med antalet poster, min/max tar ytterligheterna och sum/count summerar.
    let total = 0;
    let count = 0;
    let min = Infinity;
    let max = -Infinity;
    let primaryAtom: Atom | undefined;

    for (let ringIndex = 0; ringIndex < ctx.rings; ringIndex++) {
      const cellStartMs = columnStartMs + ringIndex * ctx.cellMs;
      const cellKey = String(Math.floor(cellStartMs / ctx.cellMs));
      const cell = cellValues?.get(cellKey);
      if (!cell) continue;

      if (!primaryAtom) primaryAtom = cell.primaryAtom;
      if (aggregate === 'mean') {
        total += cell.value * cell.count;
        count += cell.count;
      } else if (aggregate === 'min') {
        min = Math.min(min, cell.value);
      } else if (aggregate === 'max') {
        max = Math.max(max, cell.value);
      } else {
        total += cell.value;
      }
    }

    const value =
      aggregate === 'mean'
        ? count > 0
          ? total / count
          : 0
        : aggregate === 'min'
          ? Number.isFinite(min)
            ? min
            : 0
          : aggregate === 'max'
            ? Number.isFinite(max)
              ? max
              : 0
            : total;

    series.push({ x, value, primaryAtom });
  }

  return series;
}

import type { Atom, GogLayer, GogTransform } from '../../../domain';
import type { WheelData } from '../wheelData';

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

/** Kontrakt för en GoG-spårtransform (t.ex. response, trend eller framtida egna beräkningar). */
export interface GogTransformPlugin<T extends GogTransform = GogTransform> {
  readonly type: T['type'];
  buildPoints(layer: GogLayer, atoms: Atom[], ctx: PlotSeriesContext, transform: T): PlotDatum[];
}

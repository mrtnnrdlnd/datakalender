/**
 * Culling: hur mycket hjulets renderare får klippa bort utanför vyn och
 * förenkla täta layouter. 0 = rita allt (mer arbete, mjukare kanter),
 * 1 = rita bara det synliga (snabbare, mer aggressivt).
 */
export const DEFAULT_CULLING = 0.5;

export interface CullingProfile {
  /** Extra kolumner utanför vyn som ändå ritas, så att paneringen inte visar tomma kanter. */
  marginColumns: number;
  /** Extra marginal i px där etiketter och celltexter fortfarande ritas. */
  marginPx: number;
  /** Rutor mindre än så här ritas som en sammanhängande ring. */
  minCellSize: number;
  /** Rutor mindre än så här får inga sifferetiketter. */
  minLabelCellSize: number;
  /** Antal rutor innan en gest förenklas till en ring. */
  motionMaxCells: number;
  /** Cellbudget för ett stillastående polärt hjul. */
  polarCellBudget: number;
  /** Cellbudget för små rutor som annars skulle ritas cell för cell. */
  cellCountBudget: number;
}

/** Gränserna vid ett culling-värde i [0, 1]. Standardvärdet 0,5 ger de tidigare gränserna. */
export function resolveCulling(value: number): CullingProfile {
  const c = Math.min(1, Math.max(0, Number.isFinite(value) ? value : DEFAULT_CULLING));
  return {
    marginColumns: Math.round(6 * (1 - c)),
    marginPx: Math.round(120 * (1 - c)),
    minCellSize: 1 + 3 * c,
    minLabelCellSize: 4 + 4 * c,
    motionMaxCells: Math.round(5000 * (1 - c)),
    polarCellBudget: Math.round(2000 + 20000 * (1 - c)),
    cellCountBudget: Math.round(1000 + 6000 * (1 - c)),
  };
}

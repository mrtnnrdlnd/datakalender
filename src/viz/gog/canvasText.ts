import { BendingGeometry, projectPoint } from '../projection';
import { font } from './font';

export function drawCurvedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  geom: BendingGeometry,
  /** Marginal utanför vyn där texten fortfarande ritas. */
  margin = 60
) {
  const pos = projectPoint(x, y, geom);
  if (
    pos.sx < -margin ||
    pos.sx > geom.width + margin ||
    pos.sy < -margin ||
    pos.sy > geom.height + margin
  ) {
    return;
  }

  if (!geom.isPolar) {
    ctx.fillText(text, pos.sx, pos.sy);
    return;
  }

  ctx.save();
  ctx.translate(pos.sx, pos.sy);
  ctx.rotate(geom.kappa * (x + geom.panOffset) + geom.rotation);
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

export interface CellLabel {
  text: string;
  y: number;
  color: string;
  bold: boolean;
}

/**
 * Ritar alla sifferetiketter i en kolumn med en enda transformering.
 * I polärt läge motsvarar det en translation+rotation per kolumn istället för
 * en per ruta, vilket är betydligt billigare vid panering.
 */
export function drawCellLabels(
  ctx: CanvasRenderingContext2D,
  labels: CellLabel[],
  x: number,
  geom: BendingGeometry,
  fontSize: number,
  /** Marginal utanför vyn där celltexterna fortfarande ritas. */
  margin = 60
) {
  if (labels.length === 0) return;

  const inner = projectPoint(x, 0, geom);
  const outer = projectPoint(x, geom.calThickness, geom);
  if (
    Math.max(inner.sx, outer.sx) < -margin ||
    Math.min(inner.sx, outer.sx) > geom.width + margin ||
    Math.max(inner.sy, outer.sy) < -margin ||
    Math.min(inner.sy, outer.sy) > geom.height + margin
  ) {
    return;
  }

  let lastFont = '';
  let lastColor = '';

  if (geom.isPolar) {
    ctx.save();
    ctx.translate(inner.sx, inner.sy);
    ctx.rotate(geom.kappa * (x + geom.panOffset) + geom.rotation);
  }

  const baseX = geom.isPolar ? 0 : inner.sx;
  const baseY = geom.isPolar ? 0 : inner.sy;

  for (const label of labels) {
    const labelFont = font(label.bold ? 700 : 500, fontSize);
    if (labelFont !== lastFont) {
      ctx.font = labelFont;
      lastFont = labelFont;
    }
    if (label.color !== lastColor) {
      ctx.fillStyle = label.color;
      lastColor = label.color;
    }
    ctx.fillText(label.text, baseX, baseY - label.y);
  }

  if (geom.isPolar) {
    ctx.restore();
  }
}

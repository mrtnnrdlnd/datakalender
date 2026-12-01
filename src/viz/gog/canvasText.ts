import { BendingGeometry, projectPoint } from '../projection';

export function drawCurvedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  geom: BendingGeometry
) {
  const pos = projectPoint(x, y, geom);
  if (
    pos.sx < -60 ||
    pos.sx > geom.width + 60 ||
    pos.sy < -60 ||
    pos.sy > geom.height + 60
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
  fontSize: number
) {
  if (labels.length === 0) return;

  const inner = projectPoint(x, 0, geom);
  const outer = projectPoint(x, geom.calThickness, geom);
  const margin = 60;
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

  if (!geom.isPolar) {
    for (const label of labels) {
      const font = `${label.bold ? '700' : '500'} ${fontSize}px ui-sans-serif, system-ui, sans-serif`;
      if (font !== lastFont) {
        ctx.font = font;
        lastFont = font;
      }
      if (label.color !== lastColor) {
        ctx.fillStyle = label.color;
        lastColor = label.color;
      }
      ctx.fillText(label.text, inner.sx, inner.sy - label.y);
    }
    return;
  }

  ctx.save();
  ctx.translate(inner.sx, inner.sy);
  ctx.rotate(geom.kappa * (x + geom.panOffset) + geom.rotation);

  for (const label of labels) {
    const font = `${label.bold ? '700' : '500'} ${fontSize}px ui-sans-serif, system-ui, sans-serif`;
    if (font !== lastFont) {
      ctx.font = font;
      lastFont = font;
    }
    if (label.color !== lastColor) {
      ctx.fillStyle = label.color;
      lastColor = label.color;
    }
    ctx.fillText(label.text, 0, -label.y);
  }

  ctx.restore();
}

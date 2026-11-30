import { BendingGeometry, projectPoint, toCanvasAngle } from '../projection';

/**
 * Ritar en rundad cell längs antingen rektangulärt rutnät (k=0) eller polär cirkelsektor (k>0).
 */
export function traceRoundedCell(
  ctx: CanvasRenderingContext2D,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  cornerRadius: number,
  geom: BendingGeometry
) {
  const w = Math.max(0.5, x1 - x0);
  const h = Math.max(0.5, y1 - y0);
  const r = Math.max(0, Math.min(cornerRadius, w * 0.42, h * 0.42));

  if (!geom.isPolar) {
    const tl = projectPoint(x0, y1, geom);
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(tl.sx, tl.sy, w, h, r);
    } else {
      ctx.rect(tl.sx, tl.sy, w, h);
    }
    return;
  }

  const rIn = Math.max(1, geom.R + y0);
  const rOut = Math.max(rIn + 0.5, geom.R + y1);
  const a0 = toCanvasAngle(x0, geom);
  const a1 = toCanvasAngle(x1, geom);
  const dA = Math.max(1e-5, a1 - a0);

  // Vinkelradie för de rundade hörnen anpassad efter cellens båglängd
  const daIn = Math.min(dA * 0.42, r / rIn);
  const daOut = Math.min(dA * 0.42, r / rOut);

  const p0 = { x: geom.cx + (rIn + r) * Math.cos(a0), y: geom.cy + (rIn + r) * Math.sin(a0) };
  const p1 = { x: geom.cx + (rOut - r) * Math.cos(a0), y: geom.cy + (rOut - r) * Math.sin(a0) };
  const p2 = { x: geom.cx + rOut * Math.cos(a0 + daOut), y: geom.cy + rOut * Math.sin(a0 + daOut) };
  const p4 = { x: geom.cx + (rOut - r) * Math.cos(a1), y: geom.cy + (rOut - r) * Math.sin(a1) };
  const p5 = { x: geom.cx + (rIn + r) * Math.cos(a1), y: geom.cy + (rIn + r) * Math.sin(a1) };
  const p6 = { x: geom.cx + rIn * Math.cos(a1 - daIn), y: geom.cy + rIn * Math.sin(a1 - daIn) };

  const cTL = { x: geom.cx + rOut * Math.cos(a0), y: geom.cy + rOut * Math.sin(a0) };
  const cTR = { x: geom.cx + rOut * Math.cos(a1), y: geom.cy + rOut * Math.sin(a1) };
  const cBR = { x: geom.cx + rIn * Math.cos(a1), y: geom.cy + rIn * Math.sin(a1) };
  const cBL = { x: geom.cx + rIn * Math.cos(a0), y: geom.cy + rIn * Math.sin(a0) };

  ctx.beginPath();
  ctx.moveTo(p0.x, p0.y);
  ctx.lineTo(p1.x, p1.y);
  ctx.quadraticCurveTo(cTL.x, cTL.y, p2.x, p2.y);
  ctx.arc(geom.cx, geom.cy, rOut, a0 + daOut, a1 - daOut, false);
  ctx.quadraticCurveTo(cTR.x, cTR.y, p4.x, p4.y);
  ctx.lineTo(p5.x, p5.y);
  ctx.quadraticCurveTo(cBR.x, cBR.y, p6.x, p6.y);
  ctx.arc(geom.cx, geom.cy, rIn, a1 - daIn, a0 + daIn, true);
  ctx.quadraticCurveTo(cBL.x, cBL.y, p0.x, p0.y);
  ctx.closePath();
}

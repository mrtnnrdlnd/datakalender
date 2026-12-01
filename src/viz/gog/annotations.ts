import type { GogLayer } from '../../core/schema';
import { BendingGeometry, projectPoint, viewCenterX } from '../projection';
import type { RenderPoint } from './markRenderers';
import { formatValue } from './text';

/** Värdetext vid varje punkt; hoppas över när serien är för tät. */
export function drawDataLabels(
  ctx: CanvasRenderingContext2D,
  geom: BendingGeometry,
  points: RenderPoint[],
  layer: GogLayer
): void {
  if (!layer.showLabels || points.length > 200) return;

  const decimals = layer.labelDecimals ?? 1;
  ctx.font = '600 9px ui-sans-serif, system-ui, sans-serif';
  ctx.fillStyle = 'rgba(228, 228, 231, 0.92)';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const pt of points) {
    const labelPos = projectPoint(pt.x, pt.yVal + 10, geom);
    ctx.fillText(formatValue(pt.value, decimals), labelPos.sx, labelPos.sy);
  }
}

/** Min/mitt/max på en radiell värdeaxel vid mitten av tiden. */
export function drawValueAxis(
  ctx: CanvasRenderingContext2D,
  geom: BendingGeometry,
  yScale: (value: number) => number,
  domainMin: number,
  domainMax: number,
  layer: GogLayer,
  axisX = 0
): void {
  // Axeln sitter vid mitten av den tid vyn visar, även när kameran panorerar.
  const baseX = viewCenterX(geom) + axisX;
  if (layer.unit) {
    const top = projectPoint(baseX, yScale(domainMax), geom);
    ctx.font = '700 9px ui-sans-serif, system-ui, sans-serif';
    ctx.fillStyle = 'rgba(228, 228, 231, 0.95)';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText(layer.unit, top.sx + 5, top.sy - 4);
  }

  if (!layer.showAxis) return;

  const decimals = layer.labelDecimals ?? 1;
  const ticks = [domainMin, (domainMin + domainMax) / 2, domainMax];
  ctx.font = '600 9px ui-sans-serif, system-ui, sans-serif';
  ctx.fillStyle = 'rgba(161, 161, 170, 0.95)';
  ctx.strokeStyle = 'rgba(161, 161, 170, 0.5)';
  ctx.lineWidth = 1;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  for (const tick of ticks) {
    const y = yScale(tick);
    const pos = projectPoint(baseX, y, geom);
    const tickEnd = projectPoint(baseX, y + 4, geom);
    ctx.beginPath();
    ctx.moveTo(pos.sx, pos.sy);
    ctx.lineTo(tickEnd.sx, tickEnd.sy);
    ctx.stroke();
    ctx.fillText(formatValue(tick, decimals), pos.sx + 5, pos.sy);
  }
}

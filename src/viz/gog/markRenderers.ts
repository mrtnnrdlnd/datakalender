import type { GogLayer } from '../../core/schema';
import {
  BendingGeometry,
  projectPoint,
  ScreenPoint,
  toCanvasAngle,
} from '../projection';
import type { GogSeriesPoint } from './series';

export interface RenderPoint extends GogSeriesPoint {
  yVal: number;
  screen: ScreenPoint;
}

export interface MarkRenderContext {
  ctx: CanvasRenderingContext2D;
  geom: BendingGeometry;
  layer: GogLayer;
  points: RenderPoint[];
  values: number[];
  /** y-värdet för nollinjen (eller skalans nedre gräns om noll ligger utanför). */
  zeroY: number;
  yScale: (value: number) => number;
  columnWidth: number;
  plotThickness: number;
  halfColumns: number;
}

export type MarkRenderer = (context: MarkRenderContext) => void;

/** Ett streck per kolumn från nollinjen till värdet. */
const drawInterval: MarkRenderer = (c) => {
  const { ctx, geom, points, zeroY } = c;
  ctx.lineWidth = Math.max(2, Math.min(c.columnWidth * 0.55, c.plotThickness * 0.35));
  for (const pt of points) {
    const base = projectPoint(pt.x, zeroY, geom);
    ctx.beginPath();
    ctx.moveTo(base.sx, base.sy);
    ctx.lineTo(pt.screen.sx, pt.screen.sy);
    ctx.stroke();
  }
};

/** En punkt per värde. */
const drawPoint: MarkRenderer = (c) => {
  const { ctx, points } = c;
  const radius = Math.max(2, Math.min(3.5, c.plotThickness * 0.03));
  for (const pt of points) {
    ctx.beginPath();
    ctx.arc(pt.screen.sx, pt.screen.sy, radius, 0, Math.PI * 2);
    ctx.fill();
  }
};

/** Streckad linje för medelvärdet över hela det synliga intervallet. */
const drawRule: MarkRenderer = (c) => {
  const { ctx, geom, values, halfColumns, columnWidth } = c;
  const mean = values.length > 0 ? values.reduce((sum, v) => sum + v, 0) / values.length : 0;
  const y = c.yScale(mean);
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  if (geom.isPolar) {
    ctx.arc(
      geom.cx,
      geom.cy,
      geom.R + y,
      toCanvasAngle(-halfColumns * columnWidth, geom),
      toCanvasAngle(halfColumns * columnWidth, geom)
    );
  } else {
    const p0 = projectPoint(-halfColumns * columnWidth, y, geom);
    const p1 = projectPoint(halfColumns * columnWidth, y, geom);
    ctx.moveTo(p0.sx, p0.sy);
    ctx.lineTo(p1.sx, p1.sy);
  }
  ctx.stroke();
  ctx.setLineDash([]);
};

/** Linje genom alla punkter. */
const drawLine: MarkRenderer = (c) => {
  const { ctx, points } = c;
  ctx.beginPath();
  points.forEach((pt, idx) => {
    if (idx === 0) ctx.moveTo(pt.screen.sx, pt.screen.sy);
    else ctx.lineTo(pt.screen.sx, pt.screen.sy);
  });
  ctx.stroke();
};

/** Linje plus en fylld yta ner mot nollinjen. */
const drawArea: MarkRenderer = (c) => {
  const { ctx, geom, points, zeroY } = c;
  ctx.beginPath();
  points.forEach((pt, idx) => {
    if (idx === 0) ctx.moveTo(pt.screen.sx, pt.screen.sy);
    else ctx.lineTo(pt.screen.sx, pt.screen.sy);
  });
  ctx.stroke();

  ctx.globalAlpha = 0.14;
  for (let i = points.length - 1; i >= 0; i--) {
    const base = projectPoint(points[i].x, zeroY, geom);
    ctx.lineTo(base.sx, base.sy);
  }
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1;
};

/** Ett ställe att lägga nya GoG-marks: lägg till i schemat och i den här tabellen. */
export const MARK_RENDERERS: Record<GogLayer['mark'], MarkRenderer> = {
  line: drawLine,
  area: drawArea,
  point: drawPoint,
  interval: drawInterval,
  rule: drawRule,
};

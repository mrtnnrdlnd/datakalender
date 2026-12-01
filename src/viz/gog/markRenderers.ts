import type { Atom, GogLayer } from '../../core/schema';
import { literalColorOf } from './channels';
import {
  BendingGeometry,
  projectPoint,
  ScreenPoint,
  toCanvasAngle,
  viewCenterX,
} from '../projection';
import { traceRoundedCell } from './cells';
import { formatValue } from './text';

export interface RenderPoint {
  x: number;
  value: number;
  yVal: number;
  screen: ScreenPoint;
  samples: number[];
  lowerY?: number;
  upperY?: number;
  minY?: number;
  q1Y?: number;
  medianY?: number;
  q3Y?: number;
  maxY?: number;
  textValue?: string;
  fillColor?: string;
  primaryAtom?: Atom;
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
  /** Spårets rad i bandet, i lokala y-koordinater. */
  bandInner: number;
  bandOuter: number;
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
  const center = viewCenterX(geom);
  const from = center - halfColumns * columnWidth;
  const to = center + halfColumns * columnWidth;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  if (geom.isPolar) {
    ctx.arc(
      geom.cx,
      geom.cy,
      geom.R + y,
      toCanvasAngle(from, geom),
      toCanvasAngle(to, geom)
    );
  } else {
    const p0 = projectPoint(from, y, geom);
    const p1 = projectPoint(to, y, geom);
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

/** Trappstegslinje, som Plot:s curve: 'step'. */
const drawStep: MarkRenderer = (c) => {
  const { ctx, geom, points } = c;
  if (points.length === 0) return;
  const first = projectPoint(points[0].x, points[0].yVal, geom);
  ctx.beginPath();
  ctx.moveTo(first.sx, first.sy);
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const next = projectPoint(points[i].x, prev.yVal, geom);
    ctx.lineTo(next.sx, next.sy);
    ctx.lineTo(points[i].screen.sx, points[i].screen.sy);
  }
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

/** Stapel från nollinjen till värdet, som en rundad sektor i hjulet. */
const drawBar: MarkRenderer = (c) => {
  const { ctx, geom, points, zeroY, columnWidth } = c;
  const width = columnWidth * 0.72;
  const radius = Math.min(3, width * 0.16);
  for (const pt of points) {
    const y0 = Math.min(zeroY, pt.yVal);
    const y1 = Math.max(zeroY, pt.yVal);
    if (y1 - y0 < 0.25) continue;
    traceRoundedCell(ctx, pt.x - width * 0.5, pt.x + width * 0.5, y0, y1, radius, geom);
    ctx.fill();
  }
};

/** Felstreck från undre till övre kanal, med korta tvärstreck. */
const drawErrorbar: MarkRenderer = (c) => {
  const { ctx, geom, points, columnWidth } = c;
  const cap = columnWidth * 0.18;
  ctx.lineWidth = Math.max(1.5, Math.min(3, c.columnWidth * 0.08));
  for (const pt of points) {
    if (pt.lowerY === undefined || pt.upperY === undefined) continue;
    const lo = projectPoint(pt.x, pt.lowerY, geom);
    const hi = projectPoint(pt.x, pt.upperY, geom);
    ctx.beginPath();
    ctx.moveTo(lo.sx, lo.sy);
    ctx.lineTo(hi.sx, hi.sy);
    const loLeft = projectPoint(pt.x - cap, pt.lowerY, geom);
    const loRight = projectPoint(pt.x + cap, pt.lowerY, geom);
    const hiLeft = projectPoint(pt.x - cap, pt.upperY, geom);
    const hiRight = projectPoint(pt.x + cap, pt.upperY, geom);
    ctx.moveTo(loLeft.sx, loLeft.sy);
    ctx.lineTo(loRight.sx, loRight.sy);
    ctx.moveTo(hiLeft.sx, hiLeft.sy);
    ctx.lineTo(hiRight.sx, hiRight.sy);
    ctx.stroke();
  }
};

/** Fyllt band mellan undre och övre kanal. */
const drawBand: MarkRenderer = (c) => {
  const { ctx, geom, points } = c;
  const valid = points.filter(
    (pt) => pt.lowerY !== undefined && pt.upperY !== undefined
  );
  if (valid.length < 2) return;

  ctx.beginPath();
  valid.forEach((pt, idx) => {
    const p = projectPoint(pt.x, pt.upperY!, geom);
    if (idx === 0) ctx.moveTo(p.sx, p.sy);
    else ctx.lineTo(p.sx, p.sy);
  });
  for (let i = valid.length - 1; i >= 0; i--) {
    const p = projectPoint(valid[i].x, valid[i].lowerY!, geom);
    ctx.lineTo(p.sx, p.sy);
  }
  ctx.closePath();
  ctx.globalAlpha = 0.2;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.stroke();
};

/** Lådagram: låda q1–q3, median, whiskers till min/max. */
const drawBoxplot: MarkRenderer = (c) => {
  const { ctx, geom, points, columnWidth } = c;
  const boxWidth = columnWidth * 0.55;
  const cap = columnWidth * 0.24;
  const radius = Math.min(2, boxWidth * 0.12);
  ctx.lineWidth = Math.max(1.2, Math.min(2.5, columnWidth * 0.06));

  for (const pt of points) {
    if (
      pt.q1Y === undefined ||
      pt.q3Y === undefined ||
      pt.medianY === undefined ||
      pt.minY === undefined ||
      pt.maxY === undefined
    ) {
      continue;
    }

    const boxLow = Math.min(pt.q1Y, pt.q3Y);
    const boxHigh = Math.max(pt.q1Y, pt.q3Y);
    traceRoundedCell(
      ctx,
      pt.x - boxWidth * 0.5,
      pt.x + boxWidth * 0.5,
      boxLow,
      boxHigh,
      radius,
      geom
    );
    ctx.globalAlpha = 0.24;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.stroke();

    const medianLow = projectPoint(pt.x - boxWidth * 0.5, pt.medianY, geom);
    const medianHigh = projectPoint(pt.x + boxWidth * 0.5, pt.medianY, geom);
    const whiskerLow = projectPoint(pt.x, pt.minY, geom);
    const whiskerHigh = projectPoint(pt.x, pt.maxY, geom);
    const q1 = projectPoint(pt.x, pt.q1Y, geom);
    const q3 = projectPoint(pt.x, pt.q3Y, geom);
    const minLeft = projectPoint(pt.x - cap, pt.minY, geom);
    const minRight = projectPoint(pt.x + cap, pt.minY, geom);
    const maxLeft = projectPoint(pt.x - cap, pt.maxY, geom);
    const maxRight = projectPoint(pt.x + cap, pt.maxY, geom);

    ctx.beginPath();
    ctx.moveTo(medianLow.sx, medianLow.sy);
    ctx.lineTo(medianHigh.sx, medianHigh.sy);
    ctx.moveTo(whiskerLow.sx, whiskerLow.sy);
    ctx.lineTo(q1.sx, q1.sy);
    ctx.moveTo(whiskerHigh.sx, whiskerHigh.sy);
    ctx.lineTo(q3.sx, q3.sy);
    ctx.moveTo(minLeft.sx, minLeft.sy);
    ctx.lineTo(minRight.sx, minRight.sy);
    ctx.moveTo(maxLeft.sx, maxLeft.sy);
    ctx.lineTo(maxRight.sx, maxRight.sy);
    ctx.stroke();
  }
};

/** Textetikett vid punkten; textkanalen kan vara ett fält eller en mall. */
const drawText: MarkRenderer = (c) => {
  const { ctx, geom, points, layer } = c;
  ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';

  for (const pt of points) {
    const label = textForPoint(pt, layer);
    const pos = projectPoint(pt.x, pt.yVal, geom);
    ctx.fillText(label, pos.sx, pos.sy - 3);
  }
};

function textForPoint(pt: RenderPoint, layer: GogLayer): string {
  const decimals = layer.labelDecimals ?? 1;
  if (pt.textValue) return pt.textValue;
  if (layer.text?.includes('{')) {
    return layer.text.replace(/\{(\w+)\}/g, (_, key: string) => {
      if (key === 'value') return formatValue(pt.value, decimals);
      if (key === 'stream') return pt.primaryAtom?.stream ?? '';
      if (key === 'x') return formatValue(pt.x, 0);
      return '';
    });
  }
  return formatValue(pt.value, decimals);
}

/** Rutnät av färgade celler, en per kolumn och spårrad. */
const drawHeatmap: MarkRenderer = (c) => {
  const { ctx, geom, points, columnWidth, bandInner, bandOuter, layer } = c;
  const width = columnWidth * 0.92;
  const radius = Math.min(2, width * 0.1);
  for (const pt of points) {
    ctx.fillStyle = pt.fillColor ?? literalColorOf(layer.color) ?? '#facc15';
    traceRoundedCell(
      ctx,
      pt.x - width * 0.5,
      pt.x + width * 0.5,
      bandInner,
      bandOuter,
      radius,
      geom
    );
    ctx.fill();
  }
};

/** Ett ställe att lägga nya GoG-marks: lägg till i schemat och i den här tabellen. */
export const MARK_RENDERERS: Record<GogLayer['mark'], MarkRenderer> = {
  line: drawLine,
  area: drawArea,
  point: drawPoint,
  interval: drawInterval,
  rule: drawRule,
  bar: drawBar,
  boxplot: drawBoxplot,
  errorbar: drawErrorbar,
  band: drawBand,
  heatmap: drawHeatmap,
  step: drawStep,
  text: drawText,
};

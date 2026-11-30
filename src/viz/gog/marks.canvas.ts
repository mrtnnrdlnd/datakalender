import { curveLinear, curveMonotoneX, line as d3Line } from 'd3-shape';
import {
  angleToCanvas,
  projectPoint,
  TAU,
  tangentAngle,
  type ProjectionFrame,
} from './projection';
import type {
  AreaMark,
  BandMark,
  BoxMark,
  CalendarDayMark,
  GogMark,
  GogScene,
  IntervalMark,
  LineMark,
  PointMark,
  RuleMark,
} from './schema';

/**
 * Canvas marks renderer. Every mark is first described in data space by the
 * scene builder, then projected here. The same code therefore draws the flat
 * timeline (`fillRect`/vertical rules) and the year wheel (annular sectors and
 * radial spokes).
 */

function drawFlatBox(
  ctx: CanvasRenderingContext2D,
  frame: ProjectionFrame,
  mark: AreaMark | IntervalMark,
  stroke: boolean,
): void {
  const left = frame.Xc + Math.min(mark.x0, mark.x1);
  const top = frame.Yc - Math.max(mark.y0, mark.y1);
  const width = Math.max(Math.abs(mark.x1 - mark.x0), 1);
  const height = Math.max(Math.abs(mark.y1 - mark.y0), 0.75);
  ctx.globalAlpha = mark.opacity;
  ctx.fillStyle = mark.fill;
  if (mark.kind === 'interval' && mark.y0 < 0 && mark.y1 <= 0) {
    const radius = Math.min(8, width * 0.22, height * 0.22);
    ctx.beginPath();
    ctx.roundRect(left, top, width, height, radius);
    ctx.fill();
  } else {
    ctx.fillRect(left, top, width, height);
  }
  if (stroke) {
    ctx.globalAlpha = 1;
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 1.4;
    ctx.strokeRect(left + 0.5, top + 0.5, Math.max(width - 1, 0), Math.max(height - 1, 0));
  }
  ctx.globalAlpha = 1;
}

function drawSector(
  ctx: CanvasRenderingContext2D,
  frame: ProjectionFrame,
  mark: AreaMark | IntervalMark,
  stroke: boolean,
): void {
  const theta0 = frame.kappa * Math.min(mark.x0, mark.x1);
  const theta1 = frame.kappa * Math.max(mark.x0, mark.x1);
  const span = Math.min(theta1 - theta0, TAU);
  const inner = Math.max(frame.R + Math.min(mark.y0, mark.y1), 0.001);
  const outer = Math.max(frame.R + Math.max(mark.y0, mark.y1), inner + 0.2);
  const start = angleToCanvas(theta0);
  const end = angleToCanvas(theta0 + span);

  ctx.beginPath();
  if (span >= TAU - 1e-6) {
    ctx.arc(frame.Xc, frame.cy, outer, 0, TAU, false);
    ctx.arc(frame.Xc, frame.cy, inner, 0, TAU, true);
  } else {
    ctx.arc(frame.Xc, frame.cy, outer, start, end, false);
    ctx.arc(frame.Xc, frame.cy, inner, end, start, true);
  }
  ctx.closePath();
  ctx.globalAlpha = mark.opacity;
  ctx.fillStyle = mark.fill;
  ctx.fill();
  if (stroke) {
    ctx.globalAlpha = 1;
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

function drawCurvedCalendarCell(
  ctx: CanvasRenderingContext2D,
  frame: ProjectionFrame,
  mark: IntervalMark,
): void {
  const xMid = (mark.x0 + mark.x1) / 2;
  const yMid = (mark.y0 + mark.y1) / 2;
  const center = projectPoint(frame, xMid, yMid);
  const left = projectPoint(frame, Math.min(mark.x0, mark.x1), yMid);
  const right = projectPoint(frame, Math.max(mark.x0, mark.x1), yMid);
  const width = Math.hypot(right.sx - left.sx, right.sy - left.sy);
  // Never draw a taller-than-wide day cell: the radial row is capped by the
  // local arc width so short periods do not become vertical bars.
  const height = Math.min(Math.abs(mark.y1 - mark.y0), width);
  if (width < 0.6 || height < 0.6) return;
  const radius = Math.min(8, width * 0.22, height * 0.22);

  // Keep the rounded square geometry from the flat view; only the tangent
  // rotation follows the bend, so days stay rounded cubes in every zoom.
  ctx.save();
  ctx.translate(center.sx, center.sy);
  ctx.rotate(tangentAngle(frame, xMid));
  ctx.globalAlpha = mark.opacity;
  ctx.fillStyle = mark.fill;
  ctx.beginPath();
  ctx.roundRect(-width / 2, -height / 2, width, height, radius);
  ctx.fill();
  if (mark.selected) {
    ctx.globalAlpha = 1;
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }
  ctx.restore();
}

function drawInterval(
  ctx: CanvasRenderingContext2D,
  frame: ProjectionFrame,
  mark: IntervalMark,
): void {
  if (mark.y0 < 0 && mark.y1 <= 0 && frame.k >= 1e-4) {
    drawCurvedCalendarCell(ctx, frame, mark);
  } else if (frame.k < 1e-4) {
    drawFlatBox(ctx, frame, mark, mark.selected);
  } else {
    drawSector(ctx, frame, mark, mark.selected);
  }
}

function drawArea(
  ctx: CanvasRenderingContext2D,
  frame: ProjectionFrame,
  mark: AreaMark,
): void {
  if (frame.k < 1e-4) drawFlatBox(ctx, frame, mark, false);
  else drawSector(ctx, frame, mark, false);
}

function drawRule(
  ctx: CanvasRenderingContext2D,
  frame: ProjectionFrame,
  mark: RuleMark,
): void {
  const from = projectPoint(frame, mark.x, mark.y0);
  const to = projectPoint(frame, mark.x, mark.y1);
  ctx.save();
  ctx.globalAlpha = mark.opacity;
  ctx.strokeStyle = mark.stroke;
  ctx.lineWidth = mark.width;
  ctx.setLineDash(mark.dash);
  ctx.beginPath();
  ctx.moveTo(from.sx, from.sy);
  ctx.lineTo(to.sx, to.sy);
  ctx.stroke();
  ctx.restore();
}

function drawPoint(
  ctx: CanvasRenderingContext2D,
  frame: ProjectionFrame,
  mark: PointMark,
): void {
  const point = projectPoint(frame, mark.x, mark.y);
  ctx.beginPath();
  ctx.arc(point.sx, point.sy, mark.r, 0, TAU);
  ctx.fillStyle = mark.selected ? '#f8fafc' : mark.fill;
  ctx.fill();
  if (mark.stroke) {
    ctx.strokeStyle = mark.stroke;
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }
}

function drawLine(
  ctx: CanvasRenderingContext2D,
  frame: ProjectionFrame,
  mark: LineMark,
): void {
  if (mark.points.length < 2) return;
  const projected = mark.points.map((point) => projectPoint(frame, point.x, point.y));
  const first = projected[0];
  if (!first) return;

  // In the flat timeline weekly series read as smooth trend lines. Inside the
  // closed wheel the x order wraps, so keep straight radial segments there.
  const smooth = frame.k < 1e-4 && mark.curve !== 'linear';
  const seriesLine = d3Line<{ sx: number; sy: number }>()
    .x((point) => point.sx)
    .y((point) => point.sy)
    .curve(smooth ? curveMonotoneX : curveLinear);

  ctx.save();
  if (mark.fill) {
    const bases = mark.points.map((point) => projectPoint(frame, point.x, mark.base));
    ctx.beginPath();
    seriesLine.context(ctx)(projected);
    for (let index = bases.length - 1; index >= 0; index -= 1) {
      const base = bases[index];
      if (base) ctx.lineTo(base.sx, base.sy);
    }
    ctx.closePath();
    ctx.globalAlpha = mark.fillOpacity;
    ctx.fillStyle = mark.fill;
    ctx.fill();
  }

  ctx.beginPath();
  seriesLine.context(ctx)(projected);
  ctx.globalAlpha = mark.opacity * mark.strokeOpacity;
  ctx.strokeStyle = mark.stroke;
  ctx.lineWidth = mark.width;
  ctx.setLineDash(mark.dash);
  ctx.stroke();
  ctx.restore();
}

function drawBand(
  ctx: CanvasRenderingContext2D,
  frame: ProjectionFrame,
  mark: BandMark,
): void {
  if (mark.upper.length < 2 || mark.lower.length < 2) return;
  const upper = mark.upper.map((point) => projectPoint(frame, point.x, point.y));
  const lower = mark.lower.map((point) => projectPoint(frame, point.x, point.y));
  const first = upper[0];
  if (!first) return;

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(first.sx, first.sy);
  for (let index = 1; index < upper.length; index += 1) {
    const point = upper[index];
    if (point) ctx.lineTo(point.sx, point.sy);
  }
  for (let index = lower.length - 1; index >= 0; index -= 1) {
    const point = lower[index];
    if (point) ctx.lineTo(point.sx, point.sy);
  }
  ctx.closePath();
  ctx.globalAlpha = mark.opacity;
  ctx.fillStyle = mark.fill;
  ctx.fill();
  if (mark.stroke && mark.strokeOpacity > 0) {
    ctx.globalAlpha = mark.strokeOpacity;
    ctx.strokeStyle = mark.stroke;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let index = 0; index < upper.length; index += 1) {
      const point = upper[index];
      if (!point) continue;
      if (index === 0) ctx.moveTo(point.sx, point.sy);
      else ctx.lineTo(point.sx, point.sy);
    }
    ctx.stroke();
    ctx.beginPath();
    for (let index = 0; index < lower.length; index += 1) {
      const point = lower[index];
      if (!point) continue;
      if (index === 0) ctx.moveTo(point.sx, point.sy);
      else ctx.lineTo(point.sx, point.sy);
    }
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Boxplot in data space. The body follows the local tangent so it stays a
 * rounded rectangle in the flat timeline and a radial box in the wheel.
 */
function drawBox(ctx: CanvasRenderingContext2D, frame: ProjectionFrame, mark: BoxMark): void {
  const xMid = (mark.x0 + mark.x1) / 2;
  const center = projectPoint(frame, xMid, mark.median);
  const left = projectPoint(frame, Math.min(mark.x0, mark.x1), mark.median);
  const right = projectPoint(frame, Math.max(mark.x0, mark.x1), mark.median);
  const width = Math.max(Math.hypot(right.sx - left.sx, right.sy - left.sy), 1.5);
  const localY = (value: number) => mark.median - value;
  const top = localY(mark.q3);
  const bottom = localY(mark.q1);
  const whisTop = localY(mark.max);
  const whisBottom = localY(mark.min);
  const bodyHeight = Math.max(Math.abs(bottom - top), 1);
  const cap = Math.max(2, width * 0.28);

  ctx.save();
  ctx.translate(center.sx, center.sy);
  ctx.rotate(tangentAngle(frame, xMid));
  ctx.globalAlpha = mark.opacity;
  ctx.fillStyle = mark.fill;
  ctx.beginPath();
  ctx.roundRect(-width / 2, Math.min(top, bottom), width, bodyHeight, Math.min(3, width * 0.14));
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = mark.stroke;
  ctx.lineWidth = Math.max(0.8, mark.width);
  ctx.beginPath();
  ctx.moveTo(0, whisTop);
  ctx.lineTo(0, whisBottom);
  ctx.moveTo(-cap / 2, whisTop);
  ctx.lineTo(cap / 2, whisTop);
  ctx.moveTo(-cap / 2, whisBottom);
  ctx.lineTo(cap / 2, whisBottom);
  ctx.moveTo(-width / 2, bodyHeight > 1 ? Math.min(top, bottom) : 0);
  ctx.lineTo(width / 2, bodyHeight > 1 ? Math.min(top, bottom) : 0);
  ctx.moveTo(-width / 2, Math.min(top, bottom) + bodyHeight);
  ctx.lineTo(width / 2, Math.min(top, bottom) + bodyHeight);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-width / 2, 0);
  ctx.lineTo(width / 2, 0);
  ctx.stroke();
  ctx.restore();
}

export function drawMarks(
  ctx: CanvasRenderingContext2D,
  scene: GogScene,
  frame: ProjectionFrame,
): void {
  // The scene builder emits marks in draw order (areas → rules → intervals →
  // points), so the hot path avoids sorting thousands of marks every frame.
  for (const mark of scene.marks) {
    switch (mark.kind) {
      case 'area':
        drawArea(ctx, frame, mark);
        break;
      case 'rule':
        drawRule(ctx, frame, mark);
        break;
      case 'interval':
        drawInterval(ctx, frame, mark);
        break;
      case 'point':
        drawPoint(ctx, frame, mark);
        break;
      case 'line':
        drawLine(ctx, frame, mark);
        break;
      case 'band':
        drawBand(ctx, frame, mark);
        break;
      case 'box':
        drawBox(ctx, frame, mark);
        break;
    }
  }
}

/**
 * Maps an inverse-projected data point to the event interval under it. The
 * tolerance is in data pixels, which keeps the hit area equally large in the
 * flat and bent projections.
 */
export function hitTestIntervals(
  intervals: readonly IntervalMark[],
  x: number,
  y: number,
  tolerance = 3,
): IntervalMark | null {
  for (let index = intervals.length - 1; index >= 0; index -= 1) {
    const mark = intervals[index];
    if (!mark?.id) continue;
    const left = Math.min(mark.x0, mark.x1) - tolerance;
    const right = Math.max(mark.x0, mark.x1) + tolerance;
    const bottom = Math.min(mark.y0, mark.y1) - tolerance;
    const top = Math.max(mark.y0, mark.y1) + tolerance;
    if (x >= left && x <= right && y >= bottom && y <= top) return mark;
  }
  return null;
}

/** Looks up an event point in data coordinates. */
export function hitTestPoints(
  marks: readonly GogMark[],
  x: number,
  y: number,
  tolerance = 5,
): PointMark | null {
  for (let index = marks.length - 1; index >= 0; index -= 1) {
    const mark = marks[index];
    if (mark?.kind !== 'point' || !mark.id) continue;
    if (Math.hypot(x - mark.x, y - mark.y) <= mark.r + tolerance) return mark;
  }
  return null;
}

/** Looks up a calendar day cell in data coordinates. */
export function hitTestDays(
  days: readonly CalendarDayMark[],
  x: number,
  y: number,
  tolerance = 1.5,
): CalendarDayMark | null {
  for (let index = days.length - 1; index >= 0; index -= 1) {
    const day = days[index];
    if (!day) continue;
    const left = Math.min(day.x0, day.x1) - tolerance;
    const right = Math.max(day.x0, day.x1) + tolerance;
    const bottom = Math.min(day.y0, day.y1) - tolerance;
    const top = Math.max(day.y0, day.y1) + tolerance;
    if (x >= left && x <= right && y >= bottom && y <= top) return day;
  }
  return null;
}

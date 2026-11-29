import {
  angleToCanvas,
  projectPoint,
  TAU,
  type ProjectionFrame,
} from './projection';
import type {
  AreaMark,
  CalendarDayMark,
  GogMark,
  GogScene,
  IntervalMark,
  PointMark,
  RuleMark,
} from './schema';

/**
 * Canvas marks renderer. Every mark is first described in data space by the
 * scene builder, then projected here. The same code therefore draws the flat
 * timeline (`fillRect`/vertical rules) and the year wheel (annular sectors and
 * radial spokes).
 */

const ORDER: Record<GogMark['kind'], number> = {
  area: 0,
  rule: 1,
  interval: 2,
  point: 3,
};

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
  ctx.fillRect(left, top, width, height);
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

function drawInterval(
  ctx: CanvasRenderingContext2D,
  frame: ProjectionFrame,
  mark: IntervalMark,
): void {
  if (frame.k < 1e-4) drawFlatBox(ctx, frame, mark, mark.selected);
  else drawSector(ctx, frame, mark, mark.selected);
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

export function drawMarks(
  ctx: CanvasRenderingContext2D,
  scene: GogScene,
  frame: ProjectionFrame,
): void {
  const marks = scene.marks
    .map((mark, index) => ({ mark, index }))
    .sort((a, b) => {
      const byKind = ORDER[a.mark.kind] - ORDER[b.mark.kind];
      if (byKind !== 0) return byKind;
      if (a.mark.kind === 'interval' && b.mark.kind === 'interval') {
        return Number(a.mark.selected) - Number(b.mark.selected);
      }
      return a.index - b.index;
    });

  for (const { mark } of marks) {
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

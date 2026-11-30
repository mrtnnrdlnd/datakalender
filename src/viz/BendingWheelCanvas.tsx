import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useGesture } from '@use-gesture/react';
import { WEEKDAY_SHORT } from '../core/calendar';
import { DAY_MS } from '../core/time';
import { useStore } from '../state/store';
import { drawMarks, hitTestDays, hitTestIntervals, hitTestPoints } from './gog/marks.canvas';
import {
  clampPixelsPerDay,
  computeProjection,
  invertPoint,
  maxFlatPixelsPerDay,
  panScaleAtPoint,
  projectPoint,
  shortestAngleDelta,
  smoothstep,
  TAU,
  tangentAngle,
  tangentAngleAtPoint,
  type ProjectionFrame,
} from './gog/projection';
import type { GraphConfig } from '../core/schema/graph.schema';
import { colorForSeries } from '../core/palette';
import type { GogScene } from './gog/schema';
import { createMetricScale, createMetricTicks } from './gog/scales';
import { buildWheelScene } from './gog/scene';

const FONT = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';

/** Inertia after a flick: px/ms cap, decay time constant and cut-off. */
const MOMENTUM_MAX_VELOCITY = 3;
const MOMENTUM_TAU_MS = 260;
const MOMENTUM_MIN_VELOCITY = 0.03;

/** Day-of-month, cached so a spinning wheel allocates no strings per frame. */
const DAY_NUMBER_CACHE = new Map<string, number>();

function dayNumberFor(dayKey: string): number {
  const cached = DAY_NUMBER_CACHE.get(dayKey);
  if (cached !== undefined) return cached;
  const number = Number(dayKey.slice(8));
  const value =
    Number.isFinite(number) && number >= 1 && number <= 31 ? number : 0;
  if (DAY_NUMBER_CACHE.size >= 4096) DAY_NUMBER_CACHE.clear();
  DAY_NUMBER_CACHE.set(dayKey, value);
  return value;
}

interface DayAtlas {
  canvas: HTMLCanvasElement;
  cellWidth: number;
  cellHeight: number;
  dpr: number;
}

interface DayAtlasGroup {
  empty: DayAtlas;
  count: DayAtlas;
  light: DayAtlas;
  sunday: DayAtlas;
}

const DAY_ATLAS_CACHE = new Map<string, DayAtlasGroup>();

function makeDayAtlas(
  fill: string,
  stroke: boolean,
  fontSize: number,
  dpr: number,
): DayAtlas {
  const cellWidth = Math.ceil(fontSize * 2.2 * dpr) + 4;
  const cellHeight = Math.ceil(fontSize * 1.7 * dpr) + 4;
  const canvas = document.createElement('canvas');
  canvas.width = cellWidth * 31;
  canvas.height = cellHeight;
  const atlas = canvas.getContext('2d');
  if (!atlas) throw new Error('Kunde inte skapa atlas för dagsiffrorna.');
  atlas.font = `500 ${fontSize * dpr}px ${FONT}`;
  atlas.textAlign = 'center';
  atlas.textBaseline = 'middle';
  atlas.fillStyle = fill;
  if (stroke) {
    atlas.strokeStyle = 'rgba(2, 6, 23, 0.85)';
    atlas.lineWidth = Math.max(1, fontSize * 0.16) * dpr;
  }
  for (let number = 1; number <= 31; number += 1) {
    const x = (number - 0.5) * cellWidth;
    const y = cellHeight / 2;
    if (stroke) atlas.strokeText(String(number), x, y);
    atlas.fillText(String(number), x, y);
  }
  return { canvas, cellWidth, cellHeight, dpr };
}

function dayAtlases(fontSize: number, dpr: number): DayAtlasGroup {
  const key = `${fontSize}|${dpr}`;
  const cached = DAY_ATLAS_CACHE.get(key);
  if (cached) return cached;
  const group: DayAtlasGroup = {
    empty: makeDayAtlas('#526078', false, fontSize, dpr),
    count: makeDayAtlas('#dbe5f1', false, fontSize, dpr),
    light: makeDayAtlas('#0f172a', false, fontSize, dpr),
    sunday: makeDayAtlas('#fb7185', true, fontSize, dpr),
  };
  DAY_ATLAS_CACHE.set(key, group);
  return group;
}

function drawDayNumber(
  ctx: CanvasRenderingContext2D,
  atlas: DayAtlas,
  number: number,
  x: number,
  y: number,
): void {
  const width = atlas.cellWidth / atlas.dpr;
  const height = atlas.cellHeight / atlas.dpr;
  ctx.drawImage(
    atlas.canvas,
    (number - 1) * atlas.cellWidth,
    0,
    atlas.cellWidth,
    atlas.cellHeight,
    x - width / 2,
    y - height / 2,
    width,
    height,
  );
}

interface Size {
  width: number;
  height: number;
}

interface Coordinate {
  x: number;
  y: number;
}

interface DragStart {
  frame: ProjectionFrame;
  start: Coordinate;
  /** Screen rotation of the time axis where the drag began (linear mode). */
  angle: number;
  /** Converts one screen pixel along the arc to baseline pixels there. */
  panScale: number;
  /** Follow the angle around the wheel centre, so circular drags spin it. */
  angular: boolean;
  /** Radius from the wheel centre where the drag began. */
  radius: number;
  /** Below this radius the angle is unstable (the wheel's empty hub). */
  minRadius: number;
  lastAngle: number;
  last: Coordinate;
  lastTime: number;
  /** Smoothed tangential velocity in px/ms at `radius`. */
  velocity: number;
  moved: boolean;
}

interface PinchStart {
  frame: ProjectionFrame;
  /** Pinch offset carried over from the previous gesture; divides it out. */
  baseScale: number;
  /** Zoom at the start of the gesture, the cumulative scale applies to it. */
  basePixelsPerDay: number;
  lastOrigin: Coordinate;
  /** Last raw scales; a median removes one-event touch spikes. */
  samples: number[];
}

function drawBackground(
  ctx: CanvasRenderingContext2D,
  frame: ProjectionFrame,
): void {
  ctx.clearRect(0, 0, frame.width, frame.height);
  const glow = ctx.createRadialGradient(
    frame.Xc,
    frame.k > 0.2 ? frame.cy : frame.Yc - frame.plotHeight / 2,
    0,
    frame.Xc,
    frame.k > 0.2 ? frame.cy : frame.Yc - frame.plotHeight / 2,
    Math.max(frame.width, frame.height) * 0.6,
  );
  glow.addColorStop(0, 'rgba(34, 211, 238, 0.055)');
  glow.addColorStop(0.5, 'rgba(129, 140, 248, 0.025)');
  glow.addColorStop(1, 'rgba(7, 11, 22, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, frame.width, frame.height);
}

function drawGuides(
  ctx: CanvasRenderingContext2D,
  frame: ProjectionFrame,
  scene: GogScene,
  config: GraphConfig,
): void {
  const metricScale = createMetricScale(
    { min: scene.valueMin, max: scene.valueMax },
    frame.plotHeight,
  );
  const zeroY = metricScale(0);
  const ticks = config.showGrid
    ? createMetricTicks({ min: scene.valueMin, max: scene.valueMax }, config.yTicks)
    : [];
  ctx.save();
  if (frame.k < 1e-4) {
    // The calendar's top edge and the graph's top edge frame the whole area.
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.9)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, frame.Yc - frame.plotHeight + 0.5);
    ctx.lineTo(frame.width, frame.Yc - frame.plotHeight + 0.5);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, frame.Yc + frame.calendarHeight + 0.5);
    ctx.lineTo(frame.width, frame.Yc + frame.calendarHeight + 0.5);
    ctx.stroke();

    // Calendar top. When the metric has negatives the zero line sits higher,
    // but the calendar band still starts at the baseline.
    ctx.strokeStyle = 'rgba(51, 65, 85, 0.9)';
    ctx.beginPath();
    ctx.moveTo(0, frame.Yc + 0.5);
    ctx.lineTo(frame.width, frame.Yc + 0.5);
    ctx.stroke();

    if (config.showZeroLine) {
      // The zero line moves up inside the plot when the metric has negatives.
      ctx.strokeStyle = 'rgba(100, 116, 139, 0.8)';
      ctx.beginPath();
      ctx.moveTo(0, frame.Yc - zeroY + 0.5);
      ctx.lineTo(frame.width, frame.Yc - zeroY + 0.5);
      ctx.stroke();
    }

    ctx.strokeStyle = 'rgba(30, 41, 59, 0.5)';
    for (const value of ticks) {
      if (value === 0) continue;
      const y = metricScale(value);
      ctx.beginPath();
      ctx.moveTo(0, frame.Yc - y + 0.5);
      ctx.lineTo(frame.width, frame.Yc - y + 0.5);
      ctx.stroke();
    }
  } else {
    ctx.strokeStyle = 'rgba(51, 65, 85, 0.85)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(frame.Xc, frame.cy, frame.R, 0, TAU);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.85)';
    ctx.beginPath();
    ctx.arc(frame.Xc, frame.cy, frame.R + frame.plotHeight, 0, TAU);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(frame.Xc, frame.cy, Math.max(frame.R - frame.calendarHeight, 0), 0, TAU);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(39, 52, 73, 0.45)';
    for (let row = 1; row < 7; row += 1) {
      const radius = frame.R - row * frame.calendarCell;
      if (radius <= 0) continue;
      ctx.beginPath();
      ctx.arc(frame.Xc, frame.cy, radius, 0, TAU);
      ctx.stroke();
    }

    if (config.showZeroLine) {
      // The zero-ring follows the same shared metric scale as the flat view.
      ctx.strokeStyle = 'rgba(100, 116, 139, 0.75)';
      ctx.beginPath();
      ctx.arc(frame.Xc, frame.cy, Math.max(frame.R + zeroY, 0), 0, TAU);
      ctx.stroke();
    }

    ctx.strokeStyle = 'rgba(30, 41, 59, 0.5)';
    for (const value of ticks) {
      if (value === 0) continue;
      ctx.beginPath();
      ctx.arc(
        frame.Xc,
        frame.cy,
        Math.max(frame.R + metricScale(value), 0),
        0,
        TAU,
      );
      ctx.stroke();
    }
  }
  ctx.restore();
}

const VALUE_FORMATTER = new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 1 });

function drawValueLabels(
  ctx: CanvasRenderingContext2D,
  frame: ProjectionFrame,
  scene: GogScene,
  config: GraphConfig,
): void {
  if (frame.k > 0.08 || !config.showValueLabels) return;
  const metricScale = createMetricScale(
    { min: scene.valueMin, max: scene.valueMax },
    frame.plotHeight,
  );
  ctx.save();
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.font = `500 10px ${FONT}`;
  ctx.fillStyle = '#64748b';
  for (const value of createMetricTicks(
    { min: scene.valueMin, max: scene.valueMax },
    config.yTicks,
  )) {
    const y = frame.Yc - metricScale(value);
    if (y < 0 || y > frame.height) continue;
    ctx.fillText(VALUE_FORMATTER.format(value), frame.contentLeft - 6, y);
  }
  ctx.restore();
}

function drawRotatedLabel(
  ctx: CanvasRenderingContext2D,
  frame: ProjectionFrame,
  text: string,
  x: number,
  y: number,
): void {
  const point = projectPoint(frame, x, y);
  if (
    point.sx < frame.contentLeft ||
    point.sx > frame.width + 60 ||
    point.sy < -40 ||
    point.sy > frame.height + 40
  ) {
    return;
  }
  ctx.save();
  // Near the closed wheel's seam, keep a label on its own side: the old
  // month/year is cut off at the seam (and covered by it) instead of bleeding
  // onto the newer side, and the new label cannot cross back over.
  if (frame.k > 0.985) {
    const angle = tangentAngleAtPoint(frame, point.sx, point.sy);
    const seamDistance = Math.PI - Math.abs(angle);
    if (seamDistance < 0.35) {
      const seamX = frame.Xc + 4;
      ctx.beginPath();
      if (angle < 0) ctx.rect(0, 0, seamX, frame.height);
      else ctx.rect(seamX, 0, frame.width - seamX, frame.height);
      ctx.clip();
    }
  }
  ctx.translate(point.sx, point.sy);
  // Always follow the tangent. No upside-down flipping while the wheel turns.
  ctx.rotate(tangentAngle(frame, x));
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

function drawLabels(
  ctx: CanvasRenderingContext2D,
  frame: ProjectionFrame,
  scene: GogScene,
): void {
  const months = scene.labels.filter((label) => label.kind === 'month');
  const weeks = scene.labels.filter((label) => label.kind === 'week');

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // Week numbers live in the strip between the baseline and the first day row,
  // so they bend with the same arc as the calendar below them. They stay a
  // little longer into the zoom-out and fade out as the strip gets too thin.
  if (frame.calendarHeader >= 3) {
    const alpha = Math.min(1, Math.max(0, (frame.calendarHeader - 2) / 4));
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = `500 ${frame.calendarHeader >= 8 ? 11 : 9}px ${FONT}`;
    ctx.fillStyle = '#64748b';
    const weekY = -Math.max(2, frame.calendarHeader * 0.5);
    for (const label of weeks) {
      drawRotatedLabel(ctx, frame, label.text, label.x, weekY);
    }
    ctx.restore();
  }

  // Months sit just inside the calendar band (below it in flat mode) and are
  // rotated along the ring so they follow the curvature in every bend.
  ctx.font = `600 9px ${FONT}`;
  ctx.fillStyle = '#94a3b8';
  const monthY = -(frame.calendarHeight + 14);
  for (const label of months) {
    drawRotatedLabel(ctx, frame, label.text, label.x, monthY);
  }
  ctx.restore();
}

function drawYearLabels(
  ctx: CanvasRenderingContext2D,
  frame: ProjectionFrame,
  scene: GogScene,
): void {
  if (frame.k < 0.12) return;
  const alpha = smoothstep((frame.k - 0.12) / 0.5);
  if (alpha <= 0.01) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 ${Math.min(16, Math.max(11, frame.wheelRadius * 0.045))}px ${FONT}`;
  ctx.fillStyle = '#e2e8f0';
  const yearY = -(frame.calendarHeight + 32);
  for (const label of scene.labels) {
    if (label.kind !== 'year') continue;
    drawRotatedLabel(ctx, frame, label.text, label.x, yearY);
  }
  ctx.restore();
}

function drawCalendarDetails(
  ctx: CanvasRenderingContext2D,
  frame: ProjectionFrame,
  scene: GogScene,
  dpr: number,
): void {
  const header = Math.max(frame.calendarHeader, 0);
  const cell = Math.max(frame.calendarCell, 1);

  ctx.save();
  if (frame.contentLeft >= 18) {
    // Keep the gutter anchored to the left edge of the calendar band, so the
    // weekday letters move down with the rows as the curvature grows.
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `600 11px ${FONT}`;
    ctx.fillStyle = '#94a3b8';
    const leftX = -frame.viewWidth / 2;
    if (frame.periodDays === 7) {
      for (let row = 0; row < 7; row += 1) {
        const point = projectPoint(frame, leftX, -(header + (row + 0.5) * cell));
        if (point.sy < 0 || point.sy > frame.height) continue;
        ctx.fillText(WEEKDAY_SHORT[row] ?? '', frame.contentLeft / 2, point.sy);
      }
    }
    ctx.strokeStyle = 'rgba(51, 65, 85, 0.55)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(frame.contentLeft + 0.5, frame.Yc - frame.plotHeight);
    ctx.lineTo(frame.contentLeft + 0.5, frame.Yc + frame.calendarHeight);
    ctx.stroke();
  }

  // Keep day numbers readable as long as the cells have room, also while the
  // calendar is bending, down into the closed wheel where the cells still fit.
  if (cell >= 11) {
    const fontSize =
      cell >= 34 ? 12 : cell >= 26 ? 11 : cell >= 19 ? 10 : cell >= 14 ? 9 : 8;
    // Pre-rendered glyphs: filling 365 texts per frame makes the browser shape
    // the same digits over and over and produces garbage. Blitting a sprite is
    // cheap and keeps every number visible.
    const atlases = dayAtlases(fontSize, dpr);
    const useGutter = frame.contentLeft > 1;

    if (frame.k < 1e-4) {
      // Flat: no rotation, so draw straight into screen coordinates.
      for (const day of scene.days) {
        const number = dayNumberFor(day.dayKey);
        if (number === 0) continue;
        const sx = frame.Xc + (day.x0 + day.x1) / 2;
        const sy = frame.Yc - (day.y0 + day.y1) / 2;
        if (
          (useGutter && frame.Xc + day.x0 < frame.contentLeft - 0.5) ||
          sx < 0 ||
          sx > frame.width ||
          sy < 0 ||
          sy > frame.height
        ) {
          continue;
        }
        const atlas = day.isSunday
          ? atlases.sunday
          : day.isToday || day.selected
            ? atlases.light
            : day.count > 0
              ? atlases.count
              : atlases.empty;
        drawDayNumber(ctx, atlas, number, sx, sy);
      }
    } else {
      // Bent: all rows in a period column share one tangent, so one
      // translate/rotate serves the whole column instead of one per cell.
      let columnX0 = Number.NaN;
      let columnX1 = Number.NaN;
      let sin = 0;
      let cos = 1;
      let started = false;
      for (const day of scene.days) {
        const number = dayNumberFor(day.dayKey);
        if (number === 0) continue;
        if (day.x0 !== columnX0 || day.x1 !== columnX1) {
          if (started) ctx.restore();
          columnX0 = day.x0;
          columnX1 = day.x1;
          const angle = frame.kappa * ((day.x0 + day.x1) / 2);
          sin = Math.sin(angle);
          cos = Math.cos(angle);
          ctx.save();
          ctx.translate(frame.Xc, frame.cy);
          ctx.rotate(angle);
          started = true;
        }
        const r = frame.R + (day.y0 + day.y1) / 2;
        const sx = frame.Xc + r * sin;
        const sy = frame.cy - r * cos;
        if (sx < 0 || sx > frame.width || sy < 0 || sy > frame.height) continue;
        if (useGutter) {
          const leftSx = frame.Xc + r * Math.sin(frame.kappa * day.x0);
          if (leftSx < frame.contentLeft - 0.5) continue;
        }
        const atlas = day.isSunday
          ? atlases.sunday
          : day.isToday || day.selected
            ? atlases.light
            : day.count > 0
              ? atlases.count
              : atlases.empty;
        drawDayNumber(ctx, atlas, number, 0, -r);
      }
      if (started) ctx.restore();
    }
  }
  ctx.restore();
}

function drawYearSeam(
  ctx: CanvasRenderingContext2D,
  frame: ProjectionFrame,
): void {
  // Only the closed wheel has a seam: fades in over the last bit of the bend.
  if (frame.k < 0.985) return;
  const alpha = smoothstep((frame.k - 0.985) / 0.015);
  if (alpha <= 0.01) return;
  const inner = Math.max(
    frame.R - frame.calendarHeight - 48,
    0,
  );
  const outer = frame.R + frame.plotHeight;
  const x = frame.Xc;
  const top = frame.cy + inner;
  const height = outer - inner;
  const shadowWidth = Math.min(96, Math.max(36, frame.R * 0.3));
  // The newer sheet slightly overhangs the older one.
  const edge = x + 4;

  ctx.save();
  ctx.beginPath();
  ctx.arc(frame.Xc, frame.cy, outer, 0, TAU);
  ctx.arc(frame.Xc, frame.cy, inner, 0, TAU, true);
  ctx.clip();
  ctx.globalAlpha = alpha;

  // The newer year (right of the seam) lies on top and casts a shadow back
  // over the older year, so the two ends read as one sheet sliding under.
  const shadow = ctx.createLinearGradient(edge, 0, edge - shadowWidth, 0);
  shadow.addColorStop(0, 'rgba(2, 6, 23, 0.86)');
  shadow.addColorStop(0.3, 'rgba(2, 6, 23, 0.48)');
  shadow.addColorStop(1, 'rgba(2, 6, 23, 0)');
  ctx.fillStyle = shadow;
  ctx.fillRect(edge - shadowWidth, top, shadowWidth, height);

  // The thickness of the newer sheet and its lit edge.
  ctx.fillStyle = 'rgba(2, 6, 23, 0.62)';
  ctx.fillRect(edge - 3, top, 3, height);
  ctx.fillStyle = 'rgba(226, 232, 240, 0.38)';
  ctx.fillRect(edge, top, 1.5, height);
  ctx.restore();
}

function drawWheel(
  ctx: CanvasRenderingContext2D,
  frame: ProjectionFrame,
  scene: GogScene,
  config: GraphConfig,
  dpr: number,
): void {
  drawBackground(ctx, frame);
  ctx.save();
  if (frame.contentLeft > 1) {
    // The weekday/y-axis gutter stays clean: partial weeks and grid lines fade
    // out behind it instead of colliding with the labels.
    ctx.beginPath();
    ctx.rect(frame.contentLeft, 0, frame.width - frame.contentLeft, frame.height);
    ctx.clip();
  }
  drawGuides(ctx, frame, scene, config);
  drawMarks(ctx, scene, frame);
  ctx.restore();
  drawValueLabels(ctx, frame, scene, config);
  drawCalendarDetails(ctx, frame, scene, dpr);
  drawLabels(ctx, frame, scene);
  drawYearLabels(ctx, frame, scene);
  // The seam sits on top of every label: the old month/year slides in behind
  // its edge and a different label appears on the newer side.
  drawYearSeam(ctx, frame);
}

export function BendingWheelCanvas() {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<DragStart | null>(null);
  const pinchRef = useRef<PinchStart | null>(null);
  const movedRef = useRef(false);
  const pendingViewRef = useRef<{
    centerMs?: number;
    pixelsPerDay?: number;
  } | null>(null);
  const viewFrameRef = useRef<number | null>(null);
  const wheelRef = useRef<{
    point: Coordinate;
    deltaX: number;
    deltaY: number;
    shiftKey: boolean;
    zoomIntensity: number;
  } | null>(null);
  const wheelFrameRef = useRef<number | null>(null);
  const momentumRef = useRef<number | null>(null);
  const momentumVelocityRef = useRef(0);
  const momentumLastRef = useRef(0);
  const periodDragRef = useRef<{ startY: number; startPeriod: number } | null>(null);

  const windowEventCount = useStore((state) => state.windowEvents.length);
  const timelineEventCount = useStore((state) => state.timelineEvents.length);
  const sceneEvents = useStore((state) => state.sceneEvents);
  const categories = useStore((state) => state.categories);
  const windowRange = useStore((state) => state.window);
  const maxMetricValue = useStore((state) => state.maxMetricValue);
  const minMetricValue = useStore((state) => state.minMetricValue);
  const graphConfig = useStore((state) => state.graphConfig);
  const selectedEventIds = useStore((state) => state.selectedEventIds);
  const categoryFilters = useStore((state) => state.categoryFilters);
  const centerMs = useStore((state) => state.centerMs);
  const pixelsPerDay = useStore((state) => state.pixelsPerDay);
  const periodDays = useStore((state) => state.periodDays);
  const bend = useStore((state) => state.bend);
  const visibleDays = useStore((state) => state.visibleDays);
  const setViewport = useStore((state) => state.setViewport);
  const setView = useStore((state) => state.setView);
  const setPeriodDays = useStore((state) => state.setPeriodDays);
  const selectEvent = useStore((state) => state.selectEvent);
  const toggleEvents = useStore((state) => state.toggleEvents);

  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  const [nowMs, setNowMs] = useState(() => Date.now());

  useLayoutEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const measure = () => {
      const rect = element.getBoundingClientRect();
      const next = {
        width: Math.max(1, Math.round(rect.width)),
        height: Math.max(1, Math.round(rect.height)),
      };
      setSize((previous) =>
        previous.width === next.width && previous.height === next.height ? previous : next,
      );
      setViewport(next.width, next.height);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [setViewport]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const frame = useMemo(
    () =>
      computeProjection({
        width: size.width,
        height: size.height,
        centerMs,
        pixelsPerDay,
        periodDays,
      }),
    [size.width, size.height, centerMs, pixelsPerDay, periodDays],
  );

  const scene = useMemo(
    () =>
      buildWheelScene({
        frame,
        events: sceneEvents,
        window: windowRange,
        maxMetricValue,
        minMetricValue,
        config: graphConfig,
        selectedEventIds,
        nowMs,
      }),
    [
      frame,
      sceneEvents,
      windowRange,
      maxMetricValue,
      minMetricValue,
      graphConfig,
      selectedEventIds,
      nowMs,
    ],
  );

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || size.width < 2 || size.height < 2) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pixelWidth = Math.max(1, Math.round(size.width * dpr));
    const pixelHeight = Math.max(1, Math.round(size.height * dpr));
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    canvas.style.width = `${size.width}px`;
    canvas.style.height = `${size.height}px`;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawWheel(ctx, frame, scene, graphConfig, dpr);
  }, [size, frame, scene, graphConfig]);

  const localPoint = useCallback((clientX: number, clientY: number): Coordinate => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return { x: clientX - rect.left, y: clientY - rect.top };
  }, []);

  const selectAt = useCallback(
    (point: Coordinate, additive: boolean) => {
      const data = invertPoint(frame, point.x, point.y);
      if (data.y < 0) {
        const day = hitTestDays(scene.days, data.x, data.y);
        if (!day) {
          selectEvent(null, additive);
          return;
        }
        if (additive && day.eventIds.length > 0) {
          toggleEvents(day.eventIds);
          return;
        }
        selectEvent(day.firstEventId ?? null, additive);
        return;
      }
      const eventPoint = hitTestPoints(scene.marks, data.x, data.y);
      if (eventPoint?.id) {
        selectEvent(eventPoint.id, additive);
        return;
      }
      const hit = hitTestIntervals(scene.intervals, data.x, data.y);
      selectEvent(hit?.id ?? null, additive);
    },
    [frame, scene.days, scene.intervals, scene.marks, selectEvent, toggleEvents],
  );

  const zoomAbout = useCallback(
    (point: Coordinate, factor: number) => {
      const state = useStore.getState();
      const nextPixelsPerDay = clampPixelsPerDay(
        state.pixelsPerDay * factor,
        frame.wheelPixelsPerDay,
        maxFlatPixelsPerDay(frame.height, frame.periodDays),
      );
      if (Math.abs(nextPixelsPerDay - state.pixelsPerDay) < 1e-9) return;
      // Zoom about the pointer's horizontal position. Using the linear time
      // offset (instead of the inverse angle) keeps the centre stable when the
      // pointer sits near the middle of the wheel.
      const offset = point.x - frame.Xc;
      const anchorTimeMs = frame.centerMs + (offset / frame.pixelsPerDay) * DAY_MS;
      const nextCenterMs = anchorTimeMs - (offset / nextPixelsPerDay) * DAY_MS;
      setView({ centerMs: nextCenterMs, pixelsPerDay: nextPixelsPerDay });
    },
    [frame, setView],
  );

  /** Coalesce drag/pinch updates to at most one view change per frame. */
  const scheduleView = useCallback(
    (next: { centerMs?: number; pixelsPerDay?: number }) => {
      pendingViewRef.current = { ...pendingViewRef.current, ...next };
      if (viewFrameRef.current !== null) return;
      viewFrameRef.current = window.requestAnimationFrame(() => {
        viewFrameRef.current = null;
        const pending = pendingViewRef.current;
        pendingViewRef.current = null;
        if (pending) setView(pending);
      });
    },
    [setView],
  );

  const stopMomentum = useCallback(() => {
    momentumVelocityRef.current = 0;
    if (momentumRef.current !== null) {
      window.cancelAnimationFrame(momentumRef.current);
      momentumRef.current = null;
    }
  }, []);

  /**
   * Let a flick coast along the same arc: the tangential velocity decays with an
   * exponential time constant, so the glide is identical at 60 and 120 Hz.
   */
  const startMomentum = useCallback(
    (velocity: number, panScale: number) => {
      stopMomentum();
      const initial = Math.max(
        -MOMENTUM_MAX_VELOCITY,
        Math.min(MOMENTUM_MAX_VELOCITY, velocity),
      );
      if (Math.abs(initial) < MOMENTUM_MIN_VELOCITY) return;
      momentumVelocityRef.current = initial;
      momentumLastRef.current = performance.now();
      const step = (now: number) => {
        momentumRef.current = null;
        const dt = Math.min(Math.max(now - momentumLastRef.current, 1), 64);
        momentumLastRef.current = now;
        const state = useStore.getState();
        const speed = momentumVelocityRef.current;
        const nextCenterMs =
          state.centerMs -
          ((speed * dt) / Math.max(state.pixelsPerDay, 1e-6)) *
            panScale *
            DAY_MS;
        setView({ centerMs: nextCenterMs });
        const decayed = speed * Math.exp(-dt / MOMENTUM_TAU_MS);
        momentumVelocityRef.current = decayed;
        if (Math.abs(decayed) < MOMENTUM_MIN_VELOCITY) return;
        momentumRef.current = window.requestAnimationFrame(step);
      };
      momentumRef.current = window.requestAnimationFrame(step);
    },
    [setView, stopMomentum],
  );

  useEffect(
    () => () => {
      if (viewFrameRef.current !== null) window.cancelAnimationFrame(viewFrameRef.current);
      if (wheelFrameRef.current !== null) window.cancelAnimationFrame(wheelFrameRef.current);
      if (momentumRef.current !== null) window.cancelAnimationFrame(momentumRef.current);
    },
    [],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onPointerDown = () => {
      if (pinchRef.current) return;
      stopMomentum();
      movedRef.current = false;
    };
    const onClick = (event: MouseEvent) => {
      if (movedRef.current) {
        movedRef.current = false;
        return;
      }
      const point = localPoint(event.clientX, event.clientY);
      const data = invertPoint(frame, point.x, point.y);
      const strip = Math.max(frame.calendarHeader, 10);
      if (data.y <= 0 && data.y >= -strip) return;
      const additive =
        useStore.getState().multiSelect ||
        event.shiftKey ||
        event.metaKey ||
        event.ctrlKey;
      selectAt(point, additive);
    };
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('click', onClick);
    return () => {
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('click', onClick);
    };
  }, [frame, localPoint, selectAt, stopMomentum]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaY) < 0.5 && Math.abs(event.deltaX) < 0.5) return;
      event.preventDefault();
      stopMomentum();
      const point = localPoint(event.clientX, event.clientY);
      const pending = wheelRef.current ?? {
        point,
        deltaX: 0,
        deltaY: 0,
        shiftKey: false,
        zoomIntensity: 0.0015,
      };
      pending.point = point;
      pending.deltaX += event.deltaX;
      pending.deltaY += event.deltaY;
      pending.shiftKey = event.shiftKey;
      // Trackpad pinch arrives as ctrl+wheel with much smaller deltas; use a
      // stronger curve so it responds like a touch pinch instead of crawling.
      pending.zoomIntensity = event.ctrlKey ? 0.01 : 0.0015;
      wheelRef.current = pending;
      if (wheelFrameRef.current !== null) return;
      wheelFrameRef.current = window.requestAnimationFrame(() => {
        wheelFrameRef.current = null;
        const next = wheelRef.current;
        wheelRef.current = null;
        if (!next) return;
        const state = useStore.getState();
        const horizontal =
          next.shiftKey || Math.abs(next.deltaX) > Math.abs(next.deltaY);
        if (horizontal) {
          const dx = Math.abs(next.deltaX) > 0.5 ? next.deltaX : next.deltaY;
          setView({
            centerMs:
              state.centerMs +
              (dx / Math.max(state.pixelsPerDay, 1e-6)) * DAY_MS,
          });
          return;
        }
        zoomAbout(next.point, Math.exp(-next.deltaY * next.zoomIntensity));
      });
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [localPoint, setView, stopMomentum, zoomAbout]);

  const bind = useGesture(
    {
      onDrag: (state) => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        if (pinchRef.current) {
          // Two fingers own the gesture; never pan with the first one.
          movedRef.current = true;
          return;
        }
        const point = localPoint(state.xy[0], state.xy[1]);
        if (state.first) {
          stopMomentum();
          const data = invertPoint(frame, point.x, point.y);
          const strip = Math.max(frame.calendarHeader, 10);
          if (data.y <= 0 && data.y >= -strip) {
            periodDragRef.current = {
              startY: point.y,
              startPeriod: periodDays,
            };
            dragRef.current = null;
            movedRef.current = true;
            canvas.style.cursor = 'ns-resize';
            return;
          }
          periodDragRef.current = null;
          const radius = Math.hypot(point.x - frame.Xc, point.y - frame.cy);
          const bent = frame.k > 1e-4;
          // In the bent view the finger should spin the ring by following its
          // angle around the wheel centre; a fixed start tangent would turn the
          // motion backwards once the finger has travelled a quarter turn.
          // The empty hub has no stable angle, so keep linear panning there.
          const minRadius = bent
            ? Math.max(16, frame.R - frame.calendarHeight - 2)
            : 0;
          dragRef.current = {
            frame,
            start: point,
            angle: tangentAngleAtPoint(frame, point.x, point.y),
            panScale: panScaleAtPoint(frame, point.x, point.y),
            angular: bent && radius >= minRadius,
            radius: Math.max(radius, 1),
            minRadius,
            lastAngle: tangentAngleAtPoint(frame, point.x, point.y),
            last: point,
            lastTime: state.timeStamp || performance.now(),
            velocity: 0,
            moved: false,
          };
          canvas.style.cursor = 'grabbing';
          return;
        }
        if (periodDragRef.current) {
          const drag = periodDragRef.current;
          const next = drag.startPeriod + Math.round((drag.startY - point.y) / 20);
          if (next !== useStore.getState().periodDays) setPeriodDays(next);
          movedRef.current = true;
          if (state.last) {
            periodDragRef.current = null;
            canvas.style.cursor = 'grab';
          }
          return;
        }
        const start = dragRef.current;
        if (!start) return;
        const dx = point.x - start.start.x;
        const dy = point.y - start.start.y;
        if (Math.hypot(dx, dy) > 4) {
          movedRef.current = true;
          start.moved = true;
        }
        const stepMs = (state.timeStamp || performance.now()) - start.lastTime;
        let stepDays = 0;
        let stepAlong = 0;
        if (start.angular) {
          const radiusNow = Math.hypot(
            point.x - start.frame.Xc,
            point.y - start.frame.cy,
          );
          const nextAngle = Math.atan2(
            point.x - start.frame.Xc,
            start.frame.cy - point.y,
          );
          if (radiusNow >= start.minRadius) {
            const deltaAngle = shortestAngleDelta(start.lastAngle, nextAngle);
            // dθ/dx = kappa, so Δθ maps to Δx = Δθ / kappa = Δθ · R pixels.
            stepDays =
              (deltaAngle * start.frame.R) /
              Math.max(start.frame.pixelsPerDay, 1e-6);
            stepAlong = deltaAngle * start.radius;
          }
          // Track the angle even while crossing the hub, so leaving it does
          // not produce a jump.
          start.lastAngle = nextAngle;
        } else {
          // Flat timeline or empty hub: project onto the tangent at the grab.
          stepAlong =
            (point.x - start.last.x) * Math.cos(start.angle) +
            (point.y - start.last.y) * Math.sin(start.angle);
          stepDays =
            (stepAlong / Math.max(start.frame.pixelsPerDay, 1e-6)) *
            start.panScale;
        }
        if (
          stepMs > 0 &&
          Math.hypot(point.x - start.last.x, point.y - start.last.y) > 0.5
        ) {
          // Low-pass so one jittery event cannot fling the view.
          start.velocity = start.velocity * 0.7 + (stepAlong / stepMs) * 0.3;
        }
        start.last = point;
        start.lastTime = state.timeStamp || performance.now();
        if (stepDays !== 0) {
          // Incremental from the pending frame, so fast events never lose motion
          // and a full turn accumulates instead of turning back.
          const pending = pendingViewRef.current;
          const stateNow = useStore.getState();
          const baseCenterMs = pending?.centerMs ?? stateNow.centerMs;
          scheduleView({ centerMs: baseCenterMs - stepDays * DAY_MS });
        }
        if (state.last) {
          if (start.moved) startMomentum(start.velocity, start.panScale);
          dragRef.current = null;
          canvas.style.cursor = 'grab';
        }
      },
      onPinch: (state) => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        movedRef.current = true;
        const point = localPoint(state.origin[0], state.origin[1]);
        if (state.first) {
          stopMomentum();
          dragRef.current = null;
          periodDragRef.current = null;
          const current = useStore.getState();
          const pending = pendingViewRef.current;
          // use-gesture keeps `offset` between pinches, so normalize against the
          // offset this gesture started from (otherwise the first move zooms).
          pinchRef.current = {
            frame,
            baseScale: state.lastOffset[0] > 1e-6 ? state.lastOffset[0] : 1,
            basePixelsPerDay: pending?.pixelsPerDay ?? current.pixelsPerDay,
            lastOrigin: point,
            samples: [],
          };
          canvas.style.cursor = 'grabbing';
          return;
        }
        const start = pinchRef.current;
        if (!start) return;
        const rawScale =
          state.offset[0] / Math.max(start.baseScale, 1e-6);
        const samples = [...start.samples, rawScale].slice(-3);
        start.samples = samples;
        const sorted = [...samples].sort((a, b) => a - b);
        // Median of the last three: browsers may report the two fingers one at
        // a time, giving a one-event distance spike. The median is the true
        // scale, and because the target is cumulative it never accumulates.
        const pinchScale =
          samples.length >= 3 ? sorted[Math.floor(samples.length / 2)] : rawScale;
        const pending = pendingViewRef.current;
        const current = useStore.getState();
        const baseCenterMs = pending?.centerMs ?? current.centerMs;
        const basePixelsPerDay = pending?.pixelsPerDay ?? current.pixelsPerDay;
        const nextPixelsPerDay = clampPixelsPerDay(
          start.basePixelsPerDay * pinchScale,
          start.frame.wheelPixelsPerDay,
          maxFlatPixelsPerDay(start.frame.height, start.frame.periodDays),
        );
        // Zoom about the previous midpoint's horizontal position (stable near
        // the wheel's centre), then carry the midpoint along the arc.
        const offset = start.lastOrigin.x - start.frame.Xc;
        const anchorTimeMs =
          baseCenterMs +
          (offset / Math.max(basePixelsPerDay, 1e-6)) * DAY_MS;
        let nextCenterMs =
          anchorTimeMs - (offset / nextPixelsPerDay) * DAY_MS;
        const angle = tangentAngleAtPoint(
          start.frame,
          start.lastOrigin.x,
          start.lastOrigin.y,
        );
        const dx = point.x - start.lastOrigin.x;
        const dy = point.y - start.lastOrigin.y;
        const along = dx * Math.cos(angle) + dy * Math.sin(angle);
        nextCenterMs -=
          (along / nextPixelsPerDay) *
          panScaleAtPoint(start.frame, start.lastOrigin.x, start.lastOrigin.y) *
          DAY_MS;
        start.lastOrigin = point;
        scheduleView({
          centerMs: nextCenterMs,
          pixelsPerDay: nextPixelsPerDay,
        });
        if (state.last) {
          pinchRef.current = null;
          canvas.style.cursor = 'grab';
        }
      },
      onMove: (state) => {
        const canvas = canvasRef.current;
        if (!canvas || dragRef.current || periodDragRef.current) return;
        const point = localPoint(state.xy[0], state.xy[1]);
        const data = invertPoint(frame, point.x, point.y);
        const strip = Math.max(frame.calendarHeader, 10);
        if (data.y <= 0 && data.y >= -strip) {
          canvas.style.cursor = 'ns-resize';
          return;
        }
        const day = data.y < 0 ? hitTestDays(scene.days, data.x, data.y) : null;
        const eventPoint =
          data.y >= 0 ? hitTestPoints(scene.marks, data.x, data.y) : null;
        const eventId =
          day?.firstEventId ??
          eventPoint?.id ??
          (data.y >= 0
            ? hitTestIntervals(scene.intervals, data.x, data.y)?.id
            : undefined);
        canvas.style.cursor = eventId ? 'pointer' : 'grab';
      },
    },
    {
      drag: { filterTaps: true, threshold: 4, pointer: { touch: true } },
      pinch: { scaleBounds: { min: 0.05, max: 20 }, rubberband: true },
    },
  );

  const handleKeyDown = (event: React.KeyboardEvent<HTMLCanvasElement>) => {
    const state = useStore.getState();
    const step = Math.max(1, state.visibleDays / 12);
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      state.panDays(-step);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      state.panDays(step);
    } else if (event.key === '+' || event.key === '=') {
      event.preventDefault();
      state.zoomBy(1.25);
    } else if (event.key === '-' || event.key === '_') {
      event.preventDefault();
      state.zoomBy(0.8);
    } else if (event.key === 'Home') {
      event.preventDefault();
      state.goToToday();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      state.selectEvent(null);
    }
  };

  const legendItems =
    graphConfig.series.length > 0
      ? graphConfig.series.map((series) => ({
          key: series.id,
          name: series.label ?? series.metric ?? series.expression ?? series.id,
          color: colorForSeries(series, graphConfig.palette),
          filteredOut:
            series.category !== null &&
            categoryFilters.length > 0 &&
            !categoryFilters.includes(series.category),
          graphHidden:
            series.category !== null &&
            graphConfig.hiddenCategories.includes(series.category),
        }))
      : categories.map((category) => ({
          key: category.name,
          name: category.name,
          color: category.color,
          filteredOut:
            categoryFilters.length > 0 && !categoryFilters.includes(category.name),
          graphHidden: graphConfig.hiddenCategories.includes(category.name),
        }));

  return (
    <div ref={containerRef} className="absolute inset-0 overflow-hidden">
      <canvas
        ref={canvasRef}
        className="absolute inset-0 h-full w-full outline-none"
        style={{ touchAction: 'none' }}
        tabIndex={0}
        role="application"
        data-bend={bend.toFixed(3)}
        data-days={Math.round(visibleDays)}
        data-center={new Date(centerMs).toISOString()}
        data-event-count={timelineEventCount}
        data-selected-count={selectedEventIds.length}
        data-category-filter-count={categoryFilters.length}
        data-value-min={scene.valueMin}
        data-value-max={scene.valueMax}
        data-graph-aggregate={graphConfig.aggregate}
        data-graph-fill={graphConfig.fillMode}
        data-graph-points={graphConfig.pointMode}
        data-graph-hidden-count={graphConfig.hiddenCategories.length}
        data-graph-series-count={graphConfig.series.length}
        data-graph-band-count={graphConfig.bands.length}
        data-graph-legend-count={legendItems.length}
        data-calendar-days={scene.days.length}
        data-content-left={frame.contentLeft.toFixed(1)}
        data-baseline={frame.Yc.toFixed(1)}
        data-cell={frame.calendarCell.toFixed(2)}
        data-week-width={frame.weekWidth.toFixed(2)}
        data-plot-height={frame.plotHeight.toFixed(1)}
        data-period={periodDays}
        aria-label="Böjbart årshjul med periodkalender. Dra för att panorera, skrolla eller nyp för att zooma, dra i veckoraden upp/ner för att ändra perioden (1–10 dagar), klicka för att välja en dag eller händelse."
        onKeyDown={handleKeyDown}
        {...bind()}
      />
      <div className="pointer-events-none absolute left-4 top-2 z-10 hidden max-w-[calc(100%-2rem)] select-none sm:block">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
          <span className="text-[10px] font-medium uppercase tracking-[0.2em] text-slate-500">
            {graphConfig.series.length > 0 ? 'Serier' : 'Periodserier'}
          </span>
          {legendItems.length === 0 && <span className="text-slate-500">Inga serier än</span>}
          {legendItems.map((item) => {
            const dimmed = item.graphHidden || item.filteredOut;
            return (
              <span
                key={item.key}
                className={`inline-flex items-center gap-1.5 ${
                  dimmed ? 'text-slate-600 line-through' : 'text-slate-400'
                }`}
                title={
                  item.filteredOut
                    ? 'Filtrerad bort'
                    : item.graphHidden
                      ? 'Dold i grafen'
                      : item.name
                }
              >
                <span
                  className="h-2 w-2 rounded-sm"
                  style={{ backgroundColor: item.color }}
                />
                <span className="max-w-[8rem] truncate">{item.name}</span>
              </span>
            );
          })}
        </div>
      </div>
      <span className="sr-only" aria-live="polite">
        {windowEventCount} händelser i vyn. Veckokalender med {scene.days.length} dagar. Böjning{' '}
        {Math.round(bend * 100)} procent.
      </span>
    </div>
  );
}

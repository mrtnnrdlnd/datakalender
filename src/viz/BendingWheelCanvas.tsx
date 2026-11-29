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
  projectPoint,
  smoothstep,
  TAU,
  tangentAngle,
  type ProjectionFrame,
} from './gog/projection';
import type { GogScene } from './gog/schema';
import { METRIC_HEIGHT_SHARE } from './gog/scales';
import { buildWheelScene } from './gog/scene';

const FONT = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';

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
}

interface PinchStart {
  frame: ProjectionFrame;
  pixelsPerDay: number;
  origin: Coordinate;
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
  valueMax: number,
): void {
  ctx.save();
  if (frame.k < 1e-4) {
    ctx.strokeStyle = 'rgba(51, 65, 85, 0.9)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, frame.Yc + 0.5);
    ctx.lineTo(frame.width, frame.Yc + 0.5);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.9)';
    ctx.beginPath();
    ctx.moveTo(0, frame.Yc - frame.plotHeight + 0.5);
    ctx.lineTo(frame.width, frame.Yc - frame.plotHeight + 0.5);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, frame.Yc + frame.calendarHeight + 0.5);
    ctx.lineTo(frame.width, frame.Yc + frame.calendarHeight + 0.5);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.5)';
    for (const value of valueTicks(valueMax)) {
      if (value <= 0) continue;
      const y = frame.plotHeight * METRIC_HEIGHT_SHARE * (value / valueMax);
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
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.5)';
    for (const value of valueTicks(valueMax)) {
      if (value <= 0) continue;
      ctx.beginPath();
      ctx.arc(
        frame.Xc,
        frame.cy,
        frame.R + frame.plotHeight * METRIC_HEIGHT_SHARE * (value / valueMax),
        0,
        TAU,
      );
      ctx.stroke();
    }
  }
  ctx.restore();
}

function valueTicks(valueMax: number): number[] {
  const max = Math.max(1, valueMax);
  const rough = max / 5;
  const power = 10 ** Math.floor(Math.log10(Math.max(rough, 1e-6)));
  const normalized = rough / power;
  const step = Math.max(
    1,
    Math.round((normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10) * power),
  );
  const ticks: number[] = [];
  for (let value = 0; value <= max; value += step) ticks.push(value);
  if (ticks[ticks.length - 1] !== max) ticks.push(max);
  return ticks;
}

function drawValueLabels(
  ctx: CanvasRenderingContext2D,
  frame: ProjectionFrame,
  valueMax: number,
): void {
  if (frame.k > 0.08) return;
  ctx.save();
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.font = `500 10px ${FONT}`;
  ctx.fillStyle = '#64748b';
  for (const value of valueTicks(valueMax)) {
    const y = frame.Yc - frame.plotHeight * METRIC_HEIGHT_SHARE * (value / valueMax);
    if (y < 0 || y > frame.height) continue;
    ctx.fillText(String(Math.round(value)), frame.contentLeft - 6, y);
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
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const fontSize =
      cell >= 34 ? 12 : cell >= 26 ? 11 : cell >= 19 ? 10 : cell >= 14 ? 9 : 8;
    ctx.font = `500 ${fontSize}px ${FONT}`;
    for (const day of scene.days) {
      const number = Number(day.dayKey.slice(8));
      if (!Number.isFinite(number)) continue;
      const middleY = (day.y0 + day.y1) / 2;
      const xMid = (day.x0 + day.x1) / 2;
      const left = projectPoint(frame, day.x0, middleY);
      const point = projectPoint(frame, xMid, middleY);
      if (
        left.sx < frame.contentLeft - 0.5 ||
        point.sx < 0 ||
        point.sx > frame.width ||
        point.sy < 0 ||
        point.sy > frame.height
      ) {
        continue;
      }
      ctx.save();
      ctx.translate(point.sx, point.sy);
      ctx.rotate(tangentAngle(frame, xMid));
      const light = day.isToday || day.selected;
      ctx.fillStyle = day.isSunday
        ? '#fb7185'
        : light
          ? '#0f172a'
          : day.count > 0
            ? '#dbe5f1'
            : '#526078';
      if (day.isSunday) {
        ctx.strokeStyle = 'rgba(2, 6, 23, 0.85)';
        ctx.lineWidth = Math.max(1, fontSize * 0.16);
        ctx.strokeText(String(number), 0, 0);
      }
      ctx.fillText(String(number), 0, 0);
      ctx.restore();
    }
  }
  ctx.restore();
}

function drawWheel(
  ctx: CanvasRenderingContext2D,
  frame: ProjectionFrame,
  scene: GogScene,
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
  drawGuides(ctx, frame, scene.valueMax);
  drawMarks(ctx, scene, frame);
  ctx.restore();
  drawValueLabels(ctx, frame, scene.valueMax);
  drawCalendarDetails(ctx, frame, scene);
  drawLabels(ctx, frame, scene);
  drawYearLabels(ctx, frame, scene);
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
  } | null>(null);
  const wheelFrameRef = useRef<number | null>(null);
  const periodDragRef = useRef<{ startY: number; startPeriod: number } | null>(null);

  const windowEventCount = useStore((state) => state.windowEvents.length);
  const timelineEventCount = useStore((state) => state.timelineEvents.length);
  const sceneEvents = useStore((state) => state.sceneEvents);
  const categories = useStore((state) => state.categories);
  const windowRange = useStore((state) => state.window);
  const maxMetricValue = useStore((state) => state.maxMetricValue);
  const selectedEventId = useStore((state) => state.selectedEventId);
  const centerMs = useStore((state) => state.centerMs);
  const pixelsPerDay = useStore((state) => state.pixelsPerDay);
  const periodDays = useStore((state) => state.periodDays);
  const bend = useStore((state) => state.bend);
  const visibleDays = useStore((state) => state.visibleDays);
  const setViewport = useStore((state) => state.setViewport);
  const setView = useStore((state) => state.setView);
  const setPeriodDays = useStore((state) => state.setPeriodDays);
  const selectEvent = useStore((state) => state.selectEvent);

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
        selectedEventId,
        nowMs,
      }),
    [frame, sceneEvents, windowRange, maxMetricValue, selectedEventId, nowMs],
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
    drawWheel(ctx, frame, scene);
  }, [size, frame, scene]);

  const localPoint = useCallback((clientX: number, clientY: number): Coordinate => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return { x: clientX - rect.left, y: clientY - rect.top };
  }, []);

  const selectAt = useCallback(
    (point: Coordinate) => {
      const data = invertPoint(frame, point.x, point.y);
      if (data.y < 0) {
        const day = hitTestDays(scene.days, data.x, data.y);
        selectEvent(day?.firstEventId ?? null);
        return;
      }
      const eventPoint = hitTestPoints(scene.marks, data.x, data.y);
      if (eventPoint?.id) {
        selectEvent(eventPoint.id);
        return;
      }
      const hit = hitTestIntervals(scene.intervals, data.x, data.y);
      selectEvent(hit?.id ?? null);
    },
    [frame, scene.days, scene.intervals, scene.marks, selectEvent],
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

  useEffect(
    () => () => {
      if (viewFrameRef.current !== null) window.cancelAnimationFrame(viewFrameRef.current);
      if (wheelFrameRef.current !== null) window.cancelAnimationFrame(wheelFrameRef.current);
    },
    [],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onPointerDown = () => {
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
      selectAt(point);
    };
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('click', onClick);
    return () => {
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('click', onClick);
    };
  }, [frame, localPoint, selectAt]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaY) < 0.5 && Math.abs(event.deltaX) < 0.5) return;
      event.preventDefault();
      const point = localPoint(event.clientX, event.clientY);
      const pending = wheelRef.current ?? {
        point,
        deltaX: 0,
        deltaY: 0,
        shiftKey: false,
      };
      pending.point = point;
      pending.deltaX += event.deltaX;
      pending.deltaY += event.deltaY;
      pending.shiftKey = event.shiftKey;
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
        zoomAbout(next.point, Math.exp(-next.deltaY * 0.0015));
      });
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [localPoint, setView, zoomAbout]);

  const bind = useGesture(
    {
      onDrag: (state) => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const point = localPoint(state.xy[0], state.xy[1]);
        if (state.first) {
          const data = invertPoint(frame, point.x, point.y);
          const strip = Math.max(frame.calendarHeader, 10);
          if (data.y <= 0 && data.y >= -strip) {
            periodDragRef.current = {
              startY: point.y,
              startPeriod: periodDays,
            };
            movedRef.current = true;
            canvas.style.cursor = 'ns-resize';
            return;
          }
          periodDragRef.current = null;
          dragRef.current = { frame, start: point };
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
        if (state.last) {
          const start = dragRef.current;
          if (start) {
            const dx = point.x - start.start.x;
            scheduleView({
              centerMs:
                start.frame.centerMs - (dx / start.frame.pixelsPerDay) * DAY_MS,
            });
          }
          dragRef.current = null;
          canvas.style.cursor = 'grab';
          return;
        }
        const start = dragRef.current;
        if (!start) return;
        const dx = point.x - start.start.x;
        if (Math.abs(dx) > 4) movedRef.current = true;
        const nextCenterMs =
          start.frame.centerMs - (dx / start.frame.pixelsPerDay) * DAY_MS;
        scheduleView({ centerMs: nextCenterMs });
      },
      onPinch: (state) => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        movedRef.current = true;
        const point = localPoint(state.origin[0], state.origin[1]);
        if (state.first) {
          pinchRef.current = { frame, pixelsPerDay, origin: point };
          return;
        }
        const start = pinchRef.current;
        if (!start) return;
        const scale = state.offset[0];
        const nextPixelsPerDay = clampPixelsPerDay(
          start.pixelsPerDay * scale,
          start.frame.wheelPixelsPerDay,
          maxFlatPixelsPerDay(start.frame.height, start.frame.periodDays),
        );
        if (Math.abs(nextPixelsPerDay - start.pixelsPerDay) < 1e-9) return;
        const offset = start.origin.x - start.frame.Xc;
        const anchorTimeMs =
          start.frame.centerMs + (offset / start.frame.pixelsPerDay) * DAY_MS;
        const nextCenterMs =
          anchorTimeMs - (offset / nextPixelsPerDay) * DAY_MS;
        scheduleView({ centerMs: nextCenterMs, pixelsPerDay: nextPixelsPerDay });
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
            Periodserier
          </span>
          {categories.length === 0 && <span className="text-slate-500">Inga kategorier än</span>}
          {categories.map((category) => (
            <span
              key={category.name}
              className="inline-flex items-center gap-1.5 text-slate-400"
            >
              <span
                className="h-2 w-2 rounded-sm"
                style={{ backgroundColor: category.color }}
              />
              <span className="max-w-[8rem] truncate">{category.name}</span>
            </span>
          ))}
        </div>
      </div>
      <span className="sr-only" aria-live="polite">
        {windowEventCount} händelser i vyn. Veckokalender med {scene.days.length} dagar. Böjning{' '}
        {Math.round(bend * 100)} procent.
      </span>
    </div>
  );
}

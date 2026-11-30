import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { useGesture } from '@use-gesture/react';
import { defaultEventRange } from '../core/eventDraft';
import { useAppStore, useVisibleAtoms } from '../state/store';
import {
  computeDragDeltaDays,
  computeTimeScrollDeltaMs,
  computeWheelZoomTarget,
  computeZoomCenterTime,
  getBendingGeometry,
  getCalendarLayout,
  MAX_ZOOM,
  MIN_ZOOM,
  unprojectPoint,
} from './projection';
import { renderBendingWheel } from './gog/marks.canvas';
import type { RenderedHitBox } from './gog/types';
import { prepareWheelData } from './gog/wheelData';

const MS_PER_DAY = 86_400_000;
const FRICTION_PER_MS = 0.0042;
const MIN_INERTIA_VELOCITY = 0.0005;

interface VelocitySample {
  time: number;
  deltaDays: number;
}

export const BendingWheelCanvas: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hitBoxesRef = useRef<RenderedHitBox[]>([]);
  const samplesRef = useRef<VelocitySample[]>([]);
  const velocityRef = useRef<number>(0);
  const inertiaRafRef = useRef<number | null>(null);
  const lastPinchAtRef = useRef<number>(0);

  const atoms = useVisibleAtoms();
  const layers = useAppStore((s) => s.layers);
  const calendar = useAppStore((s) => s.calendar);
  const centerTime = useAppStore((s) => s.centerTime);
  const camera = useAppStore((s) => s.camera);
  const selectedAtom = useAppStore((s) => s.selectedAtom);
  const setCamera = useAppStore((s) => s.setCamera);
  const setCenterTime = useAppStore((s) => s.setCenterTime);
  const selectAtom = useAppStore((s) => s.selectAtom);
  const openEventDraft = useAppStore((s) => s.openEventDraft);
  const openCellSelection = useAppStore((s) => s.openCellSelection);

  // Tung databearbetning (cellindex, färger, spårvärden) cachas mellan frames.
  // Den beror inte på centerTime/zoom och behöver därför inte räknas om vid panering.
  const wheelData = useMemo(
    () =>
      prepareWheelData(atoms, layers, getCalendarLayout(calendar).cellMs, calendar.color),
    [atoms, layers, calendar]
  );

  const stopInertia = useCallback(() => {
    if (inertiaRafRef.current !== null) {
      cancelAnimationFrame(inertiaRafRef.current);
      inertiaRafRef.current = null;
    }
    velocityRef.current = 0;
  }, []);

  const startInertia = useCallback(() => {
    if (inertiaRafRef.current !== null) {
      cancelAnimationFrame(inertiaRafRef.current);
    }

    let lastTs = performance.now();
    const step = (now: number) => {
      const dt = Math.min(32, Math.max(1, now - lastTs));
      lastTs = now;

      const v = velocityRef.current;
      if (Math.abs(v) < MIN_INERTIA_VELOCITY) {
        velocityRef.current = 0;
        inertiaRafRef.current = null;
        return;
      }

      const state = useAppStore.getState();
      setCenterTime(state.centerTime + v * dt * MS_PER_DAY);
      velocityRef.current = v * Math.exp(-FRICTION_PER_MS * dt);
      inertiaRafRef.current = requestAnimationFrame(step);
    };

    inertiaRafRef.current = requestAnimationFrame(step);
  }, [setCenterTime]);

  useEffect(() => stopInertia, [stopInertia]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const parent = canvas.parentElement;
    if (!parent) return;

    const draw = () => {
      const rect = parent.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      if (
        canvas.width !== Math.floor(rect.width * dpr) ||
        canvas.height !== Math.floor(rect.height * dpr)
      ) {
        canvas.width = Math.floor(rect.width * dpr);
        canvas.height = Math.floor(rect.height * dpr);
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.save();
      ctx.scale(dpr, dpr);

      hitBoxesRef.current = renderBendingWheel({
        ctx,
        data: wheelData,
        layers,
        calendar,
        centerTime,
        width: rect.width,
        height: rect.height,
        camera,
        selectedAtomId: selectedAtom?.id ?? null,
      });

      ctx.restore();
    };

    const raf = requestAnimationFrame(draw);
    const observer = new ResizeObserver(draw);
    observer.observe(parent);

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, [wheelData, layers, calendar, centerTime, camera, selectedAtom]);

  const applyZoomAtPivot = (nextZoomRaw: number, clientX: number, clientY: number) => {
    stopInertia();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;

    const state = useAppStore.getState();
    const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, nextZoomRaw));
    if (Math.abs(nextZoom - state.camera.zoom) < 1e-4) return;

    const nextCenter = computeZoomCenterTime(
      state.centerTime,
      state.camera.zoom,
      nextZoom,
      sx,
      sy,
      rect.width,
      rect.height,
      MS_PER_DAY,
      calendar
    );

    if (nextCenter !== state.centerTime) {
      setCenterTime(nextCenter);
    }
    setCamera({ zoom: nextZoom });
  };

  useGesture(
    {
      onPointerDown: () => {
        stopInertia();
        samplesRef.current = [];
      },
      onDrag: ({ first, last, xy: [x, y], delta: [dx, dy], pinching, tap, touches }) => {
        if (pinching || tap || touches > 1) return;
        const now = performance.now();
        if (now - lastPinchAtRef.current < 140) return;

        const canvas = canvasRef.current;
        if (!canvas) return;
        const rect = canvas.getBoundingClientRect();

        if (first) {
          stopInertia();
          samplesRef.current = [];
          return;
        }

        const state = useAppStore.getState();
        const geom = getBendingGeometry(rect.width, rect.height, state.camera, calendar);
        const sx1 = x - rect.left;
        const sy1 = y - rect.top;
        const sx0 = sx1 - dx;
        const sy0 = sy1 - dy;

        const deltaDays = computeDragDeltaDays(sx0, sy0, sx1, sy1, geom);
        setCenterTime(state.centerTime + deltaDays * MS_PER_DAY);

        samplesRef.current.push({ time: now, deltaDays });
        const cutoff = now - 90;
        while (samplesRef.current.length > 0 && samplesRef.current[0].time < cutoff) {
          samplesRef.current.shift();
        }

        if (last) {
          const samples = samplesRef.current;
          if (samples.length >= 2) {
            const spanMs = Math.max(16, now - samples[0].time);
            const totalDays = samples.reduce((acc, s) => acc + s.deltaDays, 0);
            const v = totalDays / spanMs;
            if (Math.abs(v) >= MIN_INERTIA_VELOCITY) {
              velocityRef.current = Math.max(-2.5, Math.min(2.5, v));
              startInertia();
            }
          }
          samplesRef.current = [];
        }
      },
      onPinch: ({ offset: [nextZoom], origin: [ox, oy] }) => {
        lastPinchAtRef.current = performance.now();
        samplesRef.current = [];
        applyZoomAtPivot(nextZoom, ox, oy);
      },
      onWheel: ({ delta: [dx, dy], event }) => {
        event.preventDefault();

        const state = useAppStore.getState();
        const canvas = canvasRef.current;
        if (!canvas) return;

        // Horisontell scroll (styrplatta eller shift+hjul) panorerar tiden.
        const horizontal = Math.abs(dx) > Math.abs(dy) || (event.shiftKey && dy !== 0);
        if (horizontal) {
          const deltaPixels = event.shiftKey && dy !== 0 ? dy : dx;
          const rect = canvas.getBoundingClientRect();
          const geom = getBendingGeometry(rect.width, rect.height, state.camera, calendar);
          stopInertia();
          setCenterTime(state.centerTime + computeTimeScrollDeltaMs(deltaPixels, geom));
          return;
        }

        const nextZoom = computeWheelZoomTarget(state.camera.zoom, dy);
        applyZoomAtPivot(nextZoom, event.clientX, event.clientY);
      },
      onClick: ({ event }) => {
        if (performance.now() - lastPinchAtRef.current < 250) return;
        const canvas = canvasRef.current;
        if (!canvas) return;
        const rect = canvas.getBoundingClientRect();
        const state = useAppStore.getState();
        const geom = getBendingGeometry(rect.width, rect.height, state.camera, calendar);
        const local = unprojectPoint(event.clientX - rect.left, event.clientY - rect.top, geom);

        if (!local) {
          selectAtom(null);
          return;
        }

        const hit = [...hitBoxesRef.current]
          .reverse()
          .find(
            (b) =>
              local.x >= b.x0 - 4 &&
              local.x <= b.x1 + 4 &&
              local.y >= b.y0 - 4 &&
              local.y <= b.y1 + 4
          );

        if (!hit) {
          selectAtom(null);
          return;
        }
        if (hit.atoms && hit.atoms.length > 0) {
          const first = hit.atoms[0];
          const startMs = hit.cellStartMs ?? Date.parse(first.start);
          const endMs =
            hit.cellEndMs ??
            (first.end ? Date.parse(first.end) : startMs + 3_600_000);
          openCellSelection(hit.atoms, startMs, endMs);
          return;
        }
        if (hit.atom) {
          // Grafpunkt utan kalendercell: visa samma listvy med en post.
          const startMs = Date.parse(hit.atom.start);
          const endMs = hit.atom.end ? Date.parse(hit.atom.end) : startMs + 3_600_000;
          openCellSelection([hit.atom], startMs, endMs);
          return;
        }
        if (hit.cellStartMs !== undefined && hit.cellEndMs !== undefined) {
          const range = defaultEventRange(hit.cellStartMs, calendar.columnUnit);
          openEventDraft(range.startMs, range.endMs);
          return;
        }
        selectAtom(null);
      },
    },
    {
      target: canvasRef,
      eventOptions: { passive: false },
      drag: {
        filterTaps: true,
      },
      pinch: {
        from: () => [useAppStore.getState().camera.zoom, 0],
        scaleBounds: { min: MIN_ZOOM, max: MAX_ZOOM },
      },
    }
  );

  return (
    <div
      className="absolute inset-x-0 touch-none"
      style={{
        top: 'calc(env(safe-area-inset-top, 0px) + 3.5rem)',
        bottom: 'calc(env(safe-area-inset-bottom, 0px) + 4.5rem)',
      }}
      onContextMenu={(event) => event.preventDefault()}
    >
      <canvas ref={canvasRef} className="block w-full h-full cursor-grab active:cursor-grabbing" />
    </div>
  );
};

import React, { useCallback, useEffect, useRef } from 'react';
import { useGesture } from '@use-gesture/react';
import { atomTimestamps, type Atom, type CalendarColorValue, type GogLayer } from '../domain';
import { defaultEventRange } from '../core/eventDraft';
import { clamp } from '../core/math';
import { useAppStore, useVisibleAtoms } from '../state/store';
import { viewportStore } from '../state/viewportStore';
import {
  computeDragDeltaDays,
  computeTimeScrollDeltaMs,
  computeWheelZoomTarget,
  getBendingGeometry,
  MAX_ZOOM,
  MIN_ZOOM,
  MS_PER_DAY,
  MS_PER_HOUR,
  resolveDataCellMs,
  rotateScreenPoint,
  unprojectPoint,
} from './projection';
import { dominantColumnStep, resolveColumnScale } from './columnScale';
import { inertiaVelocityBounds, stepInertia } from './inertia';
import { renderBendingWheel } from './gog/marks.canvas';
import type { RenderedHitBox } from './gog/types';
import { prepareWheelData, type WheelData } from './gog/wheelData';

/** Tid utan rörelse innan full detalj ritas igen och kameratillståndet sparas till AppStore. */
const MOTION_IDLE_MS = 180;

function cachedWheelData(
  cache: Map<number, WheelData>,
  atoms: Atom[],
  layers: GogLayer[],
  cellMs: number,
  color: CalendarColorValue | undefined
): WheelData {
  const cached = cache.get(cellMs);
  if (cached) return cached;
  const data = prepareWheelData(atoms, layers, cellMs, color);
  cache.set(cellMs, data);
  return data;
}

interface VelocitySample {
  time: number;
  deltaDays: number;
}

/** Omvänd allokeringsfri träffsökning på ritade träffytor (översta elementet först). */
function findHitBox(hitBoxes: RenderedHitBox[], x: number, y: number): RenderedHitBox | undefined {
  for (let i = hitBoxes.length - 1; i >= 0; i--) {
    const b = hitBoxes[i];
    if (x >= b.x0 - 4 && x <= b.x1 + 4 && y >= b.y0 - 4 && y <= b.y1 + 4) {
      return b;
    }
  }
  return undefined;
}

export const BendingWheelCanvas: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawRef = useRef<() => void>(() => {});
  const drawRafRef = useRef<number | null>(null);
  const hitBoxesRef = useRef<RenderedHitBox[]>([]);
  const samplesRef = useRef<VelocitySample[]>([]);
  const velocityRef = useRef<number>(0);
  const inertiaPixelsPerDayRef = useRef<number>(1);
  const inertiaRafRef = useRef<number | null>(null);
  const lastPinchAtRef = useRef<number>(0);
  const wheelRef = useRef<{
    dx: number;
    dy: number;
    shift: boolean;
    mode: 'pan' | 'zoom' | null;
    lastAt: number;
  }>({ dx: 0, dy: 0, shift: false, mode: null, lastAt: 0 });
  const wheelRafRef = useRef<number | null>(null);

  // Lågfrekvent applikationstillstånd — ändras inte under 60fps panorering/zoomning.
  const atoms = useVisibleAtoms();
  const layers = useAppStore((s) => s.layers);
  const calendar = useAppStore((s) => s.calendar);
  const editMode = useAppStore((s) => s.editMode);
  const culling = useAppStore((s) => s.culling);
  const selectedAtom = useAppStore((s) => s.selectedAtom);
  const selectAtom = useAppStore((s) => s.selectAtom);
  const openEventDraft = useAppStore((s) => s.openEventDraft);
  const openCellSelection = useAppStore((s) => s.openCellSelection);

  const idleTimerRef = useRef<number | null>(null);
  const gestureActiveRef = useRef(false);
  const gestureLastEventRef = useRef(0);
  const panBlockedRef = useRef(false);
  const activeTouchPointersRef = useRef<Set<number>>(new Set());

  const dataCacheRef = useRef<{
    atoms: Atom[] | null;
    layers: GogLayer[] | null;
    color: CalendarColorValue | undefined;
    cells: Map<number, WheelData>;
  }>({ atoms: null, layers: null, color: undefined, cells: new Map() });

  const renderInputsRef = useRef({ atoms, layers, calendar, selectedAtom, culling });
  renderInputsRef.current = { atoms, layers, calendar, selectedAtom, culling };

  const scheduleDraw = useCallback(() => {
    if (drawRafRef.current !== null) return;
    drawRafRef.current = requestAnimationFrame(() => {
      drawRafRef.current = null;
      drawRef.current();
    });
  }, []);

  const commitViewportToStore = useCallback(() => {
    const vp = viewportStore.getSnapshot();
    const state = useAppStore.getState();
    if (state.centerTime !== vp.centerTime) state.setCenterTime(vp.centerTime);
    if (state.camera.zoom !== vp.camera.zoom) state.setCamera(vp.camera);
  }, []);

  const markMoving = useCallback(() => {
    if (!viewportStore.getSnapshot().isMoving) {
      viewportStore.setMoving(true);
    }
    if (idleTimerRef.current !== null) window.clearTimeout(idleTimerRef.current);
    const check = () => {
      idleTimerRef.current = null;
      if (gestureActiveRef.current) {
        if (performance.now() - gestureLastEventRef.current < MOTION_IDLE_MS * 4) {
          idleTimerRef.current = window.setTimeout(check, MOTION_IDLE_MS);
          return;
        }
        gestureActiveRef.current = false;
      }
      viewportStore.setMoving(false);
      commitViewportToStore();
    };
    idleTimerRef.current = window.setTimeout(check, MOTION_IDLE_MS);
  }, [commitViewportToStore]);

  useEffect(() => {
    const down = (event: PointerEvent) => {
      if (event.pointerType !== 'touch') return;
      activeTouchPointersRef.current.add(event.pointerId);
      if (activeTouchPointersRef.current.size > 1) panBlockedRef.current = true;
    };
    const up = (event: PointerEvent) => {
      if (event.pointerType !== 'touch') return;
      activeTouchPointersRef.current.delete(event.pointerId);
      if (activeTouchPointersRef.current.size === 0) panBlockedRef.current = false;
    };
    const reset = () => {
      activeTouchPointersRef.current.clear();
      panBlockedRef.current = false;
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    window.addEventListener('blur', reset);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
      window.removeEventListener('blur', reset);
    };
  }, []);

  useEffect(
    () => () => {
      if (idleTimerRef.current !== null) window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
      if (wheelRafRef.current !== null) {
        cancelAnimationFrame(wheelRafRef.current);
        wheelRafRef.current = null;
      }
      if (drawRafRef.current !== null) {
        cancelAnimationFrame(drawRafRef.current);
        drawRafRef.current = null;
      }
    },
    []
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
      const pixelsPerDay = Math.max(1e-9, inertiaPixelsPerDayRef.current);
      const next = stepInertia(v, dt, pixelsPerDay);
      if (next.stop) {
        velocityRef.current = 0;
        inertiaRafRef.current = null;
        markMoving();
        return;
      }

      const vp = viewportStore.getSnapshot();
      viewportStore.setCenterTime(vp.centerTime + next.deltaDays * MS_PER_DAY);
      markMoving();
      velocityRef.current = next.nextVelocity;
      inertiaRafRef.current = requestAnimationFrame(step);
    };

    inertiaRafRef.current = requestAnimationFrame(step);
  }, [markMoving]);

  useEffect(() => stopInertia, [stopInertia]);

  // Imperativ ritfunktion: läser alltid senaste viewport + data utan React-re-render under gest.
  useEffect(() => {
    drawRef.current = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const parent = canvas.parentElement;
      if (!parent) return;

      const rect = parent.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      const targetW = Math.floor(rect.width * dpr);
      const targetH = Math.floor(rect.height * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const {
        atoms: curAtoms,
        layers: curLayers,
        calendar: curCalendar,
        selectedAtom: curSelected,
        culling: curCulling,
      } = renderInputsRef.current;
      const { centerTime, camera, isMoving } = viewportStore.getSnapshot();

      if (
        dataCacheRef.current.atoms !== curAtoms ||
        dataCacheRef.current.layers !== curLayers ||
        dataCacheRef.current.color !== curCalendar.color
      ) {
        dataCacheRef.current = {
          atoms: curAtoms,
          layers: curLayers,
          color: curCalendar.color,
          cells: new Map(),
        };
      }

      const transition = resolveColumnScale(curCalendar, camera.zoom);
      const dominantDataCellMs = resolveDataCellMs(
        transition.t >= 0.5 ? transition.to.cellMs : transition.from.cellMs,
        curCalendar
      );
      const dominantData = cachedWheelData(
        dataCacheRef.current.cells,
        curAtoms,
        curLayers,
        dominantDataCellMs,
        curCalendar.color
      );

      ctx.save();
      ctx.scale(dpr, dpr);
      hitBoxesRef.current = renderBendingWheel({
        ctx,
        data: dominantData,
        layers: curLayers,
        calendar: curCalendar,
        centerTime,
        width: rect.width,
        height: rect.height,
        camera,
        selectedAtomId: curSelected?.id ?? null,
        moving: isMoving,
        culling: curCulling,
      });
      ctx.restore();
    };
  }, []);

  // Prenumerera direkt på 60fps-viewportkanalen: inga React-omrenderingar under panorering/zoom.
  useEffect(() => {
    const unsubscribe = viewportStore.subscribe(scheduleDraw);
    scheduleDraw();
    return unsubscribe;
  }, [scheduleDraw]);

  // Rita om när lågfrekvent data (atomer, lager, kalender, vald post, culling) ändras.
  useEffect(() => {
    scheduleDraw();
  }, [atoms, layers, calendar, selectedAtom, culling, scheduleDraw]);

  // ResizeObserver sätts upp en gång; den anropar alltid den senaste ritningen.
  useEffect(() => {
    const parent = canvasRef.current?.parentElement;
    if (!parent) return;
    const observer = new ResizeObserver(() => scheduleDraw());
    observer.observe(parent);
    return () => observer.disconnect();
  }, [scheduleDraw]);

  const applyZoom = (nextZoomRaw: number) => {
    stopInertia();
    const vp = viewportStore.getSnapshot();
    const nextZoom = clamp(nextZoomRaw, MIN_ZOOM, MAX_ZOOM);
    if (Math.abs(nextZoom - vp.camera.zoom) < 1e-4) return;
    viewportStore.setCamera({ zoom: nextZoom });
    markMoving();
  };

  /** Verkställer de hjuldelta som samlats sedan förra frame. */
  const flushWheel = () => {
    wheelRafRef.current = null;
    const wheel = wheelRef.current;
    const { dx, dy, mode, shift } = wheel;
    if (mode === null) return;
    wheel.dx = 0;
    wheel.dy = 0;

    const vp = viewportStore.getSnapshot();
    const curCalendar = useAppStore.getState().calendar;
    const canvas = canvasRef.current;
    if (!canvas) return;

    if (mode === 'pan') {
      const rect = canvas.getBoundingClientRect();
      const geom = getBendingGeometry(rect.width, rect.height, vp.camera, curCalendar);
      stopInertia();
      const deltaPixels = shift && dy !== 0 ? dy : dx;
      if (deltaPixels !== 0) {
        viewportStore.setCenterTime(vp.centerTime + computeTimeScrollDeltaMs(deltaPixels, geom));
        markMoving();
      }
      return;
    }

    applyZoom(computeWheelZoomTarget(vp.camera.zoom, dy));
  };

  useGesture(
    {
      onPointerDown: () => {
        stopInertia();
        samplesRef.current = [];
      },
      onDrag: ({ first, last, xy: [x, y], delta: [dx, dy], pinching, tap, touches }) => {
        gestureLastEventRef.current = performance.now();
        if (panBlockedRef.current) return;
        if (pinching || tap || touches > 1) return;
        const now = performance.now();
        if (now - lastPinchAtRef.current < 140) return;

        const canvas = canvasRef.current;
        if (!canvas) return;
        const rect = canvas.getBoundingClientRect();

        if (first) {
          gestureActiveRef.current = true;
          stopInertia();
          samplesRef.current = [];
          if (!last) return;
          gestureActiveRef.current = false;
          markMoving();
          return;
        }

        const vp = viewportStore.getSnapshot();
        const curCalendar = useAppStore.getState().calendar;
        const geom = getBendingGeometry(rect.width, rect.height, vp.camera, curCalendar);
        const p1 = rotateScreenPoint({ sx: x - rect.left, sy: y - rect.top }, geom, true);
        const p0 = rotateScreenPoint({ sx: x - rect.left - dx, sy: y - rect.top - dy }, geom, true);

        const deltaDays = computeDragDeltaDays(p0.sx, p0.sy, p1.sx, p1.sy, geom);
        viewportStore.setCenterTime(vp.centerTime + deltaDays * MS_PER_DAY);
        markMoving();

        samplesRef.current.push({ time: now, deltaDays });
        const cutoff = now - 120;
        while (samplesRef.current.length > 0 && samplesRef.current[0].time < cutoff) {
          samplesRef.current.shift();
        }

        if (last) {
          gestureActiveRef.current = false;
          const samples = samplesRef.current;
          if (samples.length >= 2) {
            const spanMs = Math.max(16, now - samples[0].time);
            const totalDays = samples.reduce((acc, s) => acc + s.deltaDays, 0);
            const v = totalDays / spanMs;
            const pixelsPerDay = Math.max(1e-9, geom.pixelsPerDay);
            const { min: minVelocity, max: maxVelocity } = inertiaVelocityBounds(pixelsPerDay);
            if (Math.abs(v) >= minVelocity) {
              inertiaPixelsPerDayRef.current = pixelsPerDay;
              velocityRef.current = clamp(v, -maxVelocity, maxVelocity);
              startInertia();
            }
          }
          samplesRef.current = [];
          markMoving();
        }
      },
      onPinch: ({ offset: [nextZoom], first, last }) => {
        gestureLastEventRef.current = performance.now();
        panBlockedRef.current = true;
        samplesRef.current = [];
        if (first) gestureActiveRef.current = true;
        lastPinchAtRef.current = performance.now();
        applyZoom(nextZoom);
        if (last) {
          gestureActiveRef.current = false;
          markMoving();
        }
      },
      onWheel: ({ delta: [dx, dy], event }) => {
        event.preventDefault();
        if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) return;

        const now = performance.now();
        const wheel = wheelRef.current;
        if (now - wheel.lastAt > 180) {
          wheel.dx = 0;
          wheel.dy = 0;
          wheel.mode = null;
        }
        wheel.lastAt = now;
        wheel.dx += dx;
        wheel.dy += dy;
        wheel.shift = event.shiftKey;

        const ax = Math.abs(wheel.dx);
        const ay = Math.abs(wheel.dy);
        if (wheel.shift) {
          wheel.mode = 'pan';
        } else if (wheel.mode === null) {
          if (ay > ax * 1.25) wheel.mode = 'zoom';
          else if (ax > ay * 1.25) wheel.mode = 'pan';
          else if (ax + ay >= 12) wheel.mode = ax >= ay ? 'pan' : 'zoom';
        } else if (wheel.mode === 'zoom' && ax > ay * 2 && ax > 6) {
          wheel.mode = 'pan';
          wheel.dy = 0;
        } else if (wheel.mode === 'pan' && ay > ax * 2 && ay > 6) {
          wheel.mode = 'zoom';
          wheel.dx = 0;
        }

        if (wheelRafRef.current === null) {
          wheelRafRef.current = requestAnimationFrame(flushWheel);
        }
      },
      onClick: ({ event }) => {
        if (performance.now() - lastPinchAtRef.current < 250) return;
        const canvas = canvasRef.current;
        if (!canvas) return;
        const rect = canvas.getBoundingClientRect();
        const vp = viewportStore.getSnapshot();
        const curCalendar = useAppStore.getState().calendar;
        const geom = getBendingGeometry(rect.width, rect.height, vp.camera, curCalendar);
        const pointer = rotateScreenPoint(
          { sx: event.clientX - rect.left, sy: event.clientY - rect.top },
          geom,
          true
        );
        const local = unprojectPoint(pointer.sx, pointer.sy, geom);

        if (!local) {
          selectAtom(null);
          return;
        }

        const hit = findHitBox(hitBoxesRef.current, local.x, local.y);
        if (!hit) {
          selectAtom(null);
          return;
        }
        if (hit.atoms && hit.atoms.length > 0) {
          const first = hit.atoms[0];
          const ts = atomTimestamps(first);
          const startMs = hit.cellStartMs ?? ts.startMs;
          const endMs = hit.cellEndMs ?? (ts.endMs ?? startMs + MS_PER_HOUR);
          openCellSelection(hit.atoms, startMs, endMs);
          return;
        }
        if (hit.atom) {
          const ts = atomTimestamps(hit.atom);
          const startMs = ts.startMs;
          const endMs = ts.endMs ?? startMs + MS_PER_HOUR;
          openCellSelection([hit.atom], startMs, endMs);
          return;
        }
        if (hit.cellStartMs !== undefined && hit.cellEndMs !== undefined) {
          const range = defaultEventRange(
            hit.cellStartMs,
            dominantColumnStep(curCalendar, vp.camera.zoom).unit
          );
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
        from: () => [viewportStore.getSnapshot().camera.zoom, 0],
        scaleBounds: { min: MIN_ZOOM, max: MAX_ZOOM },
      },
    }
  );

  return (
    <div
      className={`absolute inset-x-0 touch-none${editMode ? ' viz-edit-inset' : ''}`}
      style={{
        top: 'calc(env(safe-area-inset-top, 0px) + 3.5rem)',
        bottom: editMode ? undefined : 'calc(env(safe-area-inset-bottom, 0px) + 4.5rem)',
      }}
      onContextMenu={(event) => event.preventDefault()}
    >
      <canvas
        ref={canvasRef}
        className="block h-full w-full touch-none cursor-grab active:cursor-grabbing"
      />
    </div>
  );
};

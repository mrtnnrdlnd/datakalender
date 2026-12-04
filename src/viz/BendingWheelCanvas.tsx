import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useGesture } from '@use-gesture/react';
import { defaultEventRange } from '../core/eventDraft';
import { clamp } from '../core/math';
import type { Atom, CalendarColorValue, GogLayer } from '../core/schema';
import { useAppStore, useVisibleAtoms } from '../state/store';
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

/* Tröghetens dämpning och gränser bor i inertia.ts. */
/** Tid utan rörelse innan full detalj ritas igen. */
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
  // Hjulets deltan samlas per frame, och riktningen (pan eller zoom) låses för
  // hela svepet. Annars kan ett diagonalt trackpad-svep växla mitt i momentumet.
  const wheelRef = useRef<{
    dx: number;
    dy: number;
    shift: boolean;
    mode: 'pan' | 'zoom' | null;
    lastAt: number;
  }>({ dx: 0, dy: 0, shift: false, mode: null, lastAt: 0 });
  const wheelRafRef = useRef<number | null>(null);

  const atoms = useVisibleAtoms();
  const layers = useAppStore((s) => s.layers);
  const calendar = useAppStore((s) => s.calendar);
  const centerTime = useAppStore((s) => s.centerTime);
  const camera = useAppStore((s) => s.camera);
  const editMode = useAppStore((s) => s.editMode);
  const culling = useAppStore((s) => s.culling);
  const selectedAtom = useAppStore((s) => s.selectedAtom);
  const setCamera = useAppStore((s) => s.setCamera);
  const setCenterTime = useAppStore((s) => s.setCenterTime);
  const selectAtom = useAppStore((s) => s.selectAtom);
  const openEventDraft = useAppStore((s) => s.openEventDraft);
  const openCellSelection = useAppStore((s) => s.openCellSelection);

  // Under aktiv panorering/zoomning ritas bara den dominanta kolumnen. Den
  // fulla korsövergången ritas igen när rörelsen stannat, så att dragningar
  // inte tvingas rita två kalenderband varje frame.
  const [isMoving, setIsMoving] = useState(false);
  const movingRef = useRef(false);
  const lastMotionRef = useRef({ centerTime, zoom: camera.zoom, calendar });
  const idleTimerRef = useRef<number | null>(null);
  // Sant från det att en dragning/pinch börjar tills den släpps. Rörelseläget
  // får inte avslutas mitt i gesten: då skulle den dyra korsövergången kunna
  // ritas om en frame tar längre tid än väntetiden, vilket gör panoreringen hackig.
  const gestureActiveRef = useRef(false);
  const gestureLastEventRef = useRef(0);
  // Panning blockeras så snart en pinch har börjat och ända tills alla fingrar
  // släpps. Annars kan den kvarvarande fingern efter en pinch panoera iväg vyn.
  const panBlockedRef = useRef(false);
  const activeTouchPointersRef = useRef<Set<number>>(new Set());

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

  const endMotionSoon = useCallback(() => {
    if (idleTimerRef.current !== null) window.clearTimeout(idleTimerRef.current);
    const check = () => {
      idleTimerRef.current = null;
      if (gestureActiveRef.current) {
        // En gest som tappat sitt slut-event får inte låsa rörelseläget för alltid.
        if (performance.now() - gestureLastEventRef.current < MOTION_IDLE_MS * 4) {
          idleTimerRef.current = window.setTimeout(check, MOTION_IDLE_MS);
          return;
        }
        gestureActiveRef.current = false;
      }
      movingRef.current = false;
      setIsMoving(false);
    };
    idleTimerRef.current = window.setTimeout(check, MOTION_IDLE_MS);
  }, []);

  useEffect(() => {
    const last = lastMotionRef.current;
    if (last.centerTime === centerTime && last.zoom === camera.zoom && last.calendar === calendar) {
      return;
    }
    lastMotionRef.current = { centerTime, zoom: camera.zoom, calendar };
    if (!movingRef.current) {
      movingRef.current = true;
      setIsMoving(true);
    }
    endMotionSoon();
  }, [centerTime, camera.zoom, calendar, endMotionSoon]);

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

  // Kalenderkolumnen går kontinuerligt genom stegen 10–1 dagar, 24–1 timmar,
  // 60–1 minuter och 60–1 sekunder. Runt en nivå ritas de två intilliggande
  // stegen och tonas samman. Databearbetningen cachas per databucket, så att
  // dag/timme/minut/sekund bara räknas om när de verkligen behövs.
  const transition = useMemo(
    () => resolveColumnScale(calendar, camera.zoom),
    [calendar, camera.zoom]
  );
  const dataCacheRef = useRef<{
    atoms: Atom[] | null;
    layers: GogLayer[] | null;
    color: CalendarColorValue | undefined;
    cells: Map<number, WheelData>;
  }>({ atoms: null, layers: null, color: undefined, cells: new Map() });
  if (
    dataCacheRef.current.atoms !== atoms ||
    dataCacheRef.current.layers !== layers ||
    dataCacheRef.current.color !== calendar.color
  ) {
    dataCacheRef.current = { atoms, layers, color: calendar.color, cells: new Map() };
  }
  const dataCache = dataCacheRef.current.cells;
  // Bara den dominanta kolumnlängden ritas. Att tona samman två layouter gav
  // en dubbelbild så snart zoomningen stannade mitt emellan två steg.
  const dominantDataCellMs = resolveDataCellMs(
    transition.t >= 0.5 ? transition.to.cellMs : transition.from.cellMs,
    calendar
  );
  const dominantData = cachedWheelData(
    dataCache,
    atoms,
    layers,
    dominantDataCellMs,
    calendar.color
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
        return;
      }

      const state = useAppStore.getState();
      setCenterTime(state.centerTime + next.deltaDays * MS_PER_DAY);
      velocityRef.current = next.nextVelocity;
      inertiaRafRef.current = requestAnimationFrame(step);
    };

    inertiaRafRef.current = requestAnimationFrame(step);
  }, [setCenterTime]);

  useEffect(() => stopInertia, [stopInertia]);

  // ResizeObserver sätts upp en gång; den anropar alltid den senaste ritningen.
  // Att skapa om den vid varje zoom-/reglagesteg var märkbart dyrt.
  useEffect(() => {
    const parent = canvasRef.current?.parentElement;
    if (!parent) return;
    const observer = new ResizeObserver(() => drawRef.current());
    observer.observe(parent);
    return () => observer.disconnect();
  }, []);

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
        data: dominantData,
        layers,
        calendar,
        centerTime,
        width: rect.width,
        height: rect.height,
        camera,
        selectedAtomId: selectedAtom?.id ?? null,
        moving: isMoving,
        culling,
      });
      ctx.restore();
    };

    drawRef.current = draw;
    // Ritningen får inte avbrytas av nästa stateuppdatering: under trögheten
    // uppdateras centerTime varje frame, och om varje ny rendering avbröt den
    // schemalagda ritningen skulle canvasen stå stilla tills rullningen tog slut.
    if (drawRafRef.current === null) {
      drawRafRef.current = requestAnimationFrame(() => {
        drawRafRef.current = null;
        drawRef.current();
      });
    }
  }, [isMoving, dominantData, layers, calendar, centerTime, camera, selectedAtom, culling]);

  // Zoom ändrar bara zoomnivån. Var vyn landar bestäms av kameravinkeln per
  // zoom (cameraAngleByZoom), aldrig av pekarens position.
  const applyZoom = (nextZoomRaw: number) => {
    stopInertia();
    const state = useAppStore.getState();
    const nextZoom = clamp(nextZoomRaw, MIN_ZOOM, MAX_ZOOM);
    if (Math.abs(nextZoom - state.camera.zoom) < 1e-4) return;
    setCamera({ zoom: nextZoom });
  };

  /** Verkställer de hjuldelta som samlats sedan förra frame. */
  const flushWheel = () => {
    wheelRafRef.current = null;
    const wheel = wheelRef.current;
    const { dx, dy, mode, shift } = wheel;
    if (mode === null) return;
    wheel.dx = 0;
    wheel.dy = 0;

    const state = useAppStore.getState();
    const canvas = canvasRef.current;
    if (!canvas) return;

    if (mode === 'pan') {
      const rect = canvas.getBoundingClientRect();
      const geom = getBendingGeometry(rect.width, rect.height, state.camera, state.calendar);
      stopInertia();
      const deltaPixels = shift && dy !== 0 ? dy : dx;
      if (deltaPixels !== 0) {
        setCenterTime(state.centerTime + computeTimeScrollDeltaMs(deltaPixels, geom));
      }
      return;
    }

    applyZoom(computeWheelZoomTarget(state.camera.zoom, dy));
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
          // En mycket snabb gest kan komma som ett enda event; då får
          // rörelseläget inte ligga kvar och blockera korsövergången.
          gestureActiveRef.current = false;
          endMotionSoon();
          return;
        }

        const state = useAppStore.getState();
        const geom = getBendingGeometry(rect.width, rect.height, state.camera, state.calendar);
        // Pekaren ligger i den roterade vyn; ta tillbaka den till geometrin.
        const p1 = rotateScreenPoint({ sx: x - rect.left, sy: y - rect.top }, geom, true);
        const p0 = rotateScreenPoint({ sx: x - rect.left - dx, sy: y - rect.top - dy }, geom, true);

        const deltaDays = computeDragDeltaDays(p0.sx, p0.sy, p1.sx, p1.sy, geom);
        setCenterTime(state.centerTime + deltaDays * MS_PER_DAY);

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
            // Trögheten skalas efter hjulets pixlar per dag, så att samma
            // svep ger samma känsla oavsett kolumnlängd.
            const pixelsPerDay = Math.max(1e-9, geom.pixelsPerDay);
            const { min: minVelocity, max: maxVelocity } = inertiaVelocityBounds(pixelsPerDay);
            if (Math.abs(v) >= minVelocity) {
              inertiaPixelsPerDayRef.current = pixelsPerDay;
              velocityRef.current = clamp(v, -maxVelocity, maxVelocity);
              startInertia();
            }
          }
          samplesRef.current = [];
          // Tröghetsmomentet håller rörelseläget vid liv via centerTime; utan
          // det avslutas det här, även om gesten släpptes utan rörelse.
          endMotionSoon();
        }
      },
      onPinch: ({ offset: [nextZoom], first, last }) => {
        gestureLastEventRef.current = performance.now();
        panBlockedRef.current = true;
        samplesRef.current = [];
        if (first) gestureActiveRef.current = true;
        lastPinchAtRef.current = performance.now();
        samplesRef.current = [];
        applyZoom(nextZoom);
        if (last) {
          gestureActiveRef.current = false;
          endMotionSoon();
        }
      },
      onWheel: ({ delta: [dx, dy], event }) => {
        event.preventDefault();

        // Nolldeltan (t.ex. sista händelsen i en mjuk hjulanimation) får inte
        // hålla kvar en gammal svepriktning.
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
          // Först när svepet är några pixlar breddat är riktningen tydlig. Vid en
          // diagonal tvekar vi hellre en frame än att låsa fel riktning.
          if (ay > ax * 1.25) wheel.mode = 'zoom';
          else if (ax > ay * 1.25) wheel.mode = 'pan';
          else if (ax + ay >= 12) wheel.mode = ax >= ay ? 'pan' : 'zoom';
        } else if (wheel.mode === 'zoom' && ax > ay * 2 && ax > 6) {
          // En tydlig horisontell rörelse tar över en tidigare zoomsekvens.
          wheel.mode = 'pan';
          wheel.dy = 0;
        } else if (wheel.mode === 'pan' && ay > ax * 2 && ay > 6) {
          wheel.mode = 'zoom';
          wheel.dx = 0;
        }

        // Först när svepet är några pixlar breddat är riktningen tydlig.
        if (wheelRafRef.current === null) {
          wheelRafRef.current = requestAnimationFrame(flushWheel);
        }
      },
      onClick: ({ event }) => {
        if (performance.now() - lastPinchAtRef.current < 250) return;
        const canvas = canvasRef.current;
        if (!canvas) return;
        const rect = canvas.getBoundingClientRect();
        const state = useAppStore.getState();
        const geom = getBendingGeometry(rect.width, rect.height, state.camera, state.calendar);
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
            hit.cellEndMs ?? (first.end ? Date.parse(first.end) : startMs + MS_PER_HOUR);
          openCellSelection(hit.atoms, startMs, endMs);
          return;
        }
        if (hit.atom) {
          // Grafpunkt utan kalendercell: visa samma listvy med en post.
          const startMs = Date.parse(hit.atom.start);
          const endMs = hit.atom.end ? Date.parse(hit.atom.end) : startMs + MS_PER_HOUR;
          openCellSelection([hit.atom], startMs, endMs);
          return;
        }
        if (hit.cellStartMs !== undefined && hit.cellEndMs !== undefined) {
          const range = defaultEventRange(
            hit.cellStartMs,
            dominantColumnStep(state.calendar, state.camera.zoom).unit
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
        from: () => [useAppStore.getState().camera.zoom, 0],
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

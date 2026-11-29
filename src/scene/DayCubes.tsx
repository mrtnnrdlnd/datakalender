import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useThree, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { useStore } from '../state/store';
import {
  MAX_CALENDAR_WEEKS,
  WEEKDAY_SHORT,
  addWeeks,
  localDayKey,
  monthShort,
  sameLocalDay,
  startOfWeek,
} from '../core/calendar';
import { DAY_MS, addDays } from '../core/time';
import { colorForCategory } from '../core/palette';
import type { CalendarEvent } from '../core/schema/event.schema';
import {
  DAY_GRID_DAYS,
  WORLD_SPAN_X,
  calendarZFor,
  dayGridMetrics,
} from './layout';

const DAY_COUNT = DAY_GRID_DAYS;
const MAX_COLUMNS = MAX_CALENDAR_WEEKS + 4;
const MAX_CUBES = MAX_COLUMNS * DAY_COUNT;
const EMPTY_COLOR = '#172033';
const TODAY_COLOR = '#d8d8d8';

/** Clip the sliding cube grid to the graph's plot area. */
const DAY_CLIP_PLANES = [
  new THREE.Plane(new THREE.Vector3(1, 0, 0), WORLD_SPAN_X / 2),
  new THREE.Plane(new THREE.Vector3(-1, 0, 0), WORLD_SPAN_X / 2),
];

interface DayAggregate {
  count: number;
  color: string;
  events: CalendarEvent[];
  categoryCounts: Map<string, number>;
}

interface VisibleColumn {
  start: Date;
  x: number;
  days: Date[];
}

interface LabelTexture {
  texture: THREE.CanvasTexture;
  aspect: number;
}

const labelCache = new Map<string, LabelTexture>();

function textTexture(text: string, color: string, weight: number): LabelTexture {
  const key = `${text}|${color}|${weight}`;
  const cached = labelCache.get(key);
  if (cached) return cached;

  const fontSize = 40;
  const padding = 6;
  const dpr = 2;
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas 2D saknas för dagsetiketter.');

  const font = `${weight} ${fontSize}px ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif`;
  context.font = font;
  const textWidth = context.measureText(text).width;
  const width = Math.ceil(textWidth + padding * 2);
  const height = fontSize + padding * 2;

  canvas.width = width * dpr;
  canvas.height = height * dpr;
  context.scale(dpr, dpr);
  context.font = font;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillStyle = color;
  context.fillText(text, width / 2, height / 2 + 1);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;

  const label = { texture, aspect: width / height };
  labelCache.set(key, label);
  return label;
}

function TextSprite({
  text,
  color,
  position,
  height = 0.5,
  weight = 600,
  renderOrder = 30,
  clipped = true,
}: {
  text: string;
  color: string;
  position: [number, number, number];
  height?: number;
  weight?: number;
  renderOrder?: number;
  clipped?: boolean;
}) {
  const label = textTexture(text, color, weight);
  return (
    <sprite
      position={position}
      scale={[height * label.aspect, height, 1]}
      renderOrder={renderOrder}
    >
      <spriteMaterial
        map={label.texture}
        transparent
        depthTest={false}
        depthWrite={false}
        toneMapped={false}
        clippingPlanes={clipped ? DAY_CLIP_PLANES : undefined}
      />
    </sprite>
  );
}


function buildDayIndex(events: readonly CalendarEvent[]): Map<string, DayAggregate> {
  const index = new Map<string, DayAggregate>();
  for (const event of events) {
    if (event.deleted) continue;
    const date = new Date(event.start);
    if (Number.isNaN(date.getTime())) continue;
    const key = localDayKey(date);
    let entry = index.get(key);
    if (!entry) {
      entry = {
        count: 0,
        color: colorForCategory(event.category),
        events: [],
        categoryCounts: new Map(),
      };
      index.set(key, entry);
    }
    entry.count += 1;
    entry.events.push(event);
    entry.categoryCounts.set(
      event.category,
      (entry.categoryCounts.get(event.category) ?? 0) + 1,
    );
  }

  for (const entry of index.values()) {
    let dominant = '';
    let dominantCount = 0;
    for (const [category, count] of entry.categoryCounts) {
      if (count > dominantCount) {
        dominant = category;
        dominantCount = count;
      }
    }
    entry.color = colorForCategory(dominant || 'Allmänt');
    entry.events.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  }

  return index;
}

function monthRuns(columns: readonly VisibleColumn[]): { label: string; from: number; to: number }[] {
  const runs: { label: string; from: number; to: number }[] = [];
  columns.forEach((column, index) => {
    const label = monthShort(column.days[3] ?? column.start);
    const last = runs.at(-1);
    if (last && last.label === label) {
      last.to = index;
    } else {
      runs.push({ label, from: index, to: index });
    }
  });
  return runs;
}

/**
 * The week calendar as a wall of square day cubes under the graph's X axis.
 * Week columns sit at their time positions on the graph's axis and slide
 * continuously with it; columns outside the plot are clipped at the plot edge.
 * Dragging or wheeling over the lower half of the canvas moves the window;
 * clicking a cube selects that day's first event.
 */
export function DayCubes() {
  const windowEvents = useStore((state) => state.windowEvents);
  const windowRange = useStore((state) => state.window);
  const catalogCategories = useStore((state) => state.dbState.categories);
  const selectedEventId = useStore((state) => state.selectedEventId);
  const selectEvent = useStore((state) => state.selectEvent);
  const camera = useThree((state) => state.camera);
  const gl = useThree((state) => state.gl);

  const meshRef = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const color = useMemo(() => new THREE.Color(), []);
  const frameRef = useRef<number | null>(null);
  const dragRef = useRef({
    active: false,
    moved: false,
    startX: 0,
    lastX: 0,
    pendingDx: 0,
    weeksPerPixel: 0.02,
  });

  const laneCount = Math.max(catalogCategories.length, 1);
  const visibleWeeks = useStore((state) => state.visibleWeeks);
  const metrics = useMemo(() => dayGridMetrics(visibleWeeks), [visibleWeeks]);
  const calendarZ = calendarZFor(laneCount);
  const labelZ = calendarZ + metrics.cube / 2 + 0.03;
  const rowY = (day: number): number => metrics.topRowCenter - day * metrics.pitch;

  const dayIndex = useMemo(() => buildDayIndex(windowEvents), [windowEvents]);

  const today = new Date();
  const currentWeekStart = startOfWeek(today);

  const columns = useMemo<VisibleColumn[]>(() => {
    const from = Date.parse(windowRange.from);
    const to = Date.parse(windowRange.to);
    const span = Math.max(to - from, 1);
    const built: VisibleColumn[] = [];
    let cursor = addWeeks(startOfWeek(new Date(from)), -1);
    const last = addWeeks(startOfWeek(new Date(to)), 1);

    for (let guard = 0; guard < 64 && cursor.getTime() <= last.getTime(); guard += 1) {
      const startMs = cursor.getTime();
      const endMs = addWeeks(cursor, 1).getTime();
      if (startMs < to && endMs > from) {
        const centerMs = startMs + 3.5 * DAY_MS;
        built.push({
          start: new Date(cursor),
          x: ((centerMs - from) / span - 0.5) * WORLD_SPAN_X,
          days: Array.from({ length: DAY_COUNT }, (_, day) => addDays(cursor, day)),
        });
      }
      cursor = addWeeks(cursor, 1);
    }

    return built;
  }, [windowRange.from, windowRange.to]);

  const currentColumn = columns.find((column) => sameLocalDay(column.start, currentWeekStart));
  const currentX = currentColumn?.x ?? null;
  const months = monthRuns(columns);
  const monthY = metrics.monthY;
  const weekdayX = -WORLD_SPAN_X / 2 - 1.0;

  useLayoutEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;

    const columnCount = Math.min(columns.length, MAX_COLUMNS);
    for (let columnIndex = 0; columnIndex < columnCount; columnIndex += 1) {
      const column = columns[columnIndex];
      if (!column) continue;
      for (let day = 0; day < DAY_COUNT; day += 1) {
        const index = columnIndex * DAY_COUNT + day;
        const date = column.days[day];
        if (!date) continue;
        const key = localDayKey(date);
        const aggregate = dayIndex.get(key);
        const isToday = sameLocalDay(date, today);
        const isSelected = Boolean(
          aggregate?.events.some((event) => event.id === selectedEventId),
        );
        const hasEvents = Boolean(aggregate && aggregate.count > 0);

        const base = isToday
          ? TODAY_COLOR
          : isSelected
            ? '#f8fafc'
            : hasEvents && aggregate
              ? aggregate.color
              : EMPTY_COLOR;

        color.set(base);
        if (!isToday && !isSelected && hasEvents) {
          color.multiplyScalar(0.92 + Math.min(aggregate?.count ?? 1, 4) * 0.04);
        }

        dummy.position.set(
          column.x,
          rowY(day),
          calendarZ + (isSelected ? metrics.cube * 0.06 : 0),
        );
        dummy.scale.set(
          metrics.cube * (isSelected ? 1.06 : 1),
          metrics.cube * (isSelected ? 1.06 : 1),
          metrics.cube + (isSelected ? metrics.cube * 0.13 : 0),
        );
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        mesh.setMatrixAt(index, dummy.matrix);
        mesh.setColorAt(index, color);
      }
    }

    mesh.count = columnCount * DAY_COUNT;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [columns, dayIndex, selectedEventId, calendarZ, metrics, dummy, color]);

  useEffect(() => {
    return () => {
      const mesh = meshRef.current;
      document.body.style.cursor = '';
      if (!mesh) return;
      mesh.geometry.dispose();
      const material = mesh.material;
      if (Array.isArray(material)) {
        for (const item of material) item.dispose();
      } else {
        material.dispose();
      }
    };
  }, []);

  const frameGeometry = useMemo(() => {
    if (currentX === null) return null;
    const halfWidth = metrics.cube / 2 + metrics.labelHeight * 0.2;
    const top = metrics.topRowCenter + metrics.cube / 2 + metrics.labelHeight * 0.2;
    const bottom =
      metrics.topRowCenter -
      (DAY_COUNT - 1) * metrics.pitch -
      metrics.cube / 2 -
      metrics.labelHeight * 0.2;
    const z = calendarZ + metrics.cube / 2 + metrics.labelHeight * 0.1;
    const left = currentX - halfWidth;
    const right = currentX + halfWidth;
    const points = [
      new THREE.Vector3(left, top, z),
      new THREE.Vector3(right, top, z),
      new THREE.Vector3(right, bottom, z),
      new THREE.Vector3(left, bottom, z),
      new THREE.Vector3(left, top, z),
    ];
    const geometry = new THREE.BufferGeometry().setFromPoints(points);
    const width = right - left;
    const height = top - bottom;
    const lineDistances = [
      0,
      width,
      width,
      width + height,
      width + height,
      width * 2 + height,
      width * 2 + height,
      width * 2 + height * 2,
    ];
    geometry.setAttribute(
      'lineDistance',
      new THREE.Float32BufferAttribute(lineDistances, 1),
    );
    return geometry;
  }, [currentX, calendarZ, metrics]);

  useEffect(() => {
    return () => {
      frameGeometry?.dispose();
    };
  }, [frameGeometry]);

  // Continuous drag scrolling; wheel and pinch zoom the day cubes by changing
  // how many weeks fit across the fixed plot width. Window changes are
  // throttled to one per animation frame.
  useEffect(() => {
    const canvas = gl.domElement;
    const pointers = new Map<number, { x: number; y: number }>();
    const pinch = { active: false, startDistance: 0, startZoom: 1 };

    const nearCalendar = (clientY: number): boolean => {
      const rect = canvas.getBoundingClientRect();
      return clientY - rect.top > rect.height * 0.48;
    };

    const twoPointerDistance = (): number => {
      const values = Array.from(pointers.values());
      const first = values[0];
      const second = values[1];
      if (!first || !second) return 0;
      return Math.hypot(first.x - second.x, first.y - second.y);
    };

    const weeksPerPixelNow = (): number => {
      camera.updateMatrixWorld();
      const left = new THREE.Vector3(-WORLD_SPAN_X / 2, 0, calendarZ).project(camera);
      const right = new THREE.Vector3(WORLD_SPAN_X / 2, 0, calendarZ).project(camera);
      const plotPixels = Math.abs((right.x - left.x) * 0.5 * canvas.clientWidth);
      const visibleWeeks = useStore.getState().visibleWeeks;
      return plotPixels > 1 ? visibleWeeks / plotPixels : 0.02;
    };

    const scrollByPixels = (pixels: number, weeksPerPixel: number) => {
      const state = useStore.getState();
      const from = new Date(
        Date.parse(state.window.from) - pixels * weeksPerPixel * 7 * DAY_MS,
      );
      state.setWindowFrom(from.toISOString());
    };

    const applyPending = () => {
      frameRef.current = null;
      const drag = dragRef.current;
      const dx = drag.pendingDx;
      drag.pendingDx = 0;
      if (dx === 0) return;
      scrollByPixels(dx, drag.weeksPerPixel);
    };

    const handlePointerDown = (event: PointerEvent) => {
      if (event.button !== 0 || !nearCalendar(event.clientY)) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

      if (pointers.size === 1) {
        dragRef.current = {
          active: true,
          moved: false,
          startX: event.clientX,
          lastX: event.clientX,
          pendingDx: 0,
          weeksPerPixel: weeksPerPixelNow(),
        };
      } else if (pointers.size === 2) {
        if (frameRef.current !== null) {
          cancelAnimationFrame(frameRef.current);
          frameRef.current = null;
        }
        dragRef.current.active = false;
        dragRef.current.pendingDx = 0;
        dragRef.current.moved = true;
        pinch.active = true;
        pinch.startDistance = twoPointerDistance();
        pinch.startZoom = useStore.getState().calendarZoom;
      }
    };

    const handlePointerMove = (event: PointerEvent) => {
      const pointer = pointers.get(event.pointerId);
      if (pointer) {
        pointer.x = event.clientX;
        pointer.y = event.clientY;
      }

      if (pinch.active && pointers.size >= 2) {
        const distance = twoPointerDistance();
        if (pinch.startDistance > 0 && distance > 0) {
          useStore
            .getState()
            .setCalendarZoom(pinch.startZoom * (distance / pinch.startDistance));
        }
        return;
      }

      const drag = dragRef.current;
      if (!drag.active) return;
      drag.pendingDx += event.clientX - drag.lastX;
      drag.lastX = event.clientX;
      if (Math.abs(event.clientX - drag.startX) > 4) drag.moved = true;
      if (frameRef.current === null) {
        frameRef.current = requestAnimationFrame(applyPending);
      }
    };

    const handlePointerUp = (event: PointerEvent) => {
      pointers.delete(event.pointerId);
      if (pointers.size < 2) pinch.active = false;

      if (pointers.size === 0) {
        const drag = dragRef.current;
        if (drag.active) {
          if (frameRef.current !== null) {
            cancelAnimationFrame(frameRef.current);
            frameRef.current = null;
            applyPending();
          }
          drag.active = false;
        }
        if (drag.moved) {
          setTimeout(() => {
            dragRef.current.moved = false;
          }, 220);
        }
      } else if (pointers.size === 1) {
        dragRef.current.active = false;
        dragRef.current.pendingDx = 0;
        dragRef.current.moved = true;
        if (frameRef.current !== null) {
          cancelAnimationFrame(frameRef.current);
          frameRef.current = null;
        }
      }
    };

    const handleWheel = (event: WheelEvent) => {
      if (!nearCalendar(event.clientY)) return;
      if (Math.abs(event.deltaY) < 1) return;
      event.preventDefault();
      const state = useStore.getState();
      const factor = Math.exp(-event.deltaY * 0.0015);
      state.setCalendarZoom(state.calendarZoom * factor);
    };

    canvas.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    canvas.addEventListener('wheel', handleWheel, { passive: false });

    return () => {
      canvas.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
      canvas.removeEventListener('wheel', handleWheel);
      pointers.clear();
      if (frameRef.current !== null) {
        cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }
    };
  }, [gl, camera, calendarZ]);

  const handleClick = (event: ThreeEvent<MouseEvent>) => {
    event.stopPropagation();
    if (dragRef.current.moved) return;
    const index = event.instanceId;
    if (index === undefined) return;
    const column = columns[Math.floor(index / DAY_COUNT)];
    const date = column?.days[index % DAY_COUNT];
    if (!date) return;
    const aggregate = dayIndex.get(localDayKey(date));
    const first = aggregate?.events[0];
    if (first) selectEvent(first.id);
  };

  const handlePointerOver = (event: ThreeEvent<PointerEvent>) => {
    event.stopPropagation();
    const index = event.instanceId;
    if (index === undefined) return;
    const column = columns[Math.floor(index / DAY_COUNT)];
    const date = column?.days[index % DAY_COUNT];
    if (!date) return;
    const aggregate = dayIndex.get(localDayKey(date));
    document.body.style.cursor = aggregate && aggregate.count > 0 ? 'pointer' : '';
  };

  const handlePointerOut = () => {
    document.body.style.cursor = '';
  };

  const panelTop = metrics.panelTop;
  const panelBottom = metrics.panelBottom;
  const panelWidth = metrics.panelWidth;
  const panelHeight = panelTop - panelBottom;
  const panelCenterY = (panelTop + panelBottom) / 2;

  return (
    <group>
      {/* Static backing panel under the x-axis */}
      <mesh position={[0, panelCenterY, calendarZ - 0.35]}>
        <planeGeometry args={[panelWidth, panelHeight]} />
        <meshBasicMaterial
          color="#0a1120"
          transparent
          opacity={0.78}
          depthWrite={false}
          clippingPlanes={DAY_CLIP_PLANES}
        />
      </mesh>
      <mesh position={[0, panelTop + 0.1, calendarZ + 0.02]}>
        <boxGeometry args={[panelWidth, 0.035, 0.05]} />
        <meshBasicMaterial
          color="#64748b"
          transparent
          opacity={0.55}
          clippingPlanes={DAY_CLIP_PLANES}
        />
      </mesh>

      {/* Sliding day cubes */}
      <instancedMesh
        ref={meshRef}
        args={[undefined, undefined, MAX_CUBES]}
        frustumCulled={false}
        onClick={handleClick}
        onPointerOver={handlePointerOver}
        onPointerOut={handlePointerOut}
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial
          color="#ffffff"
          roughness={0.42}
          metalness={0.08}
          emissive="#0b1324"
          emissiveIntensity={0.25}
          clippingPlanes={DAY_CLIP_PLANES}
        />
      </instancedMesh>

      {/* Static weekday letters */}
      {WEEKDAY_SHORT.map((letter, day) => (
        <TextSprite
          key={`weekday-${letter}-${day}`}
          text={letter}
          color="#64748b"
          position={[weekdayX, rowY(day), labelZ]}
          height={metrics.labelHeight * 0.85}
          clipped={false}
        />
      ))}

      {/* Day numbers on the sliding cubes */}
      {columns.map((column) =>
        column.days.map((date, day) => {
          const key = localDayKey(date);
          const aggregate = dayIndex.get(key);
          const isToday = sameLocalDay(date, today);
          const isSelected = Boolean(
            aggregate?.events.some((event) => event.id === selectedEventId),
          );
          const hasEvents = Boolean(aggregate && aggregate.count > 0);
          const textColor = isToday || isSelected
            ? '#0b1324'
            : hasEvents
              ? '#f8fafc'
              : '#7c8ba1';
          return (
            <TextSprite
              key={`day-${key}`}
              text={String(date.getDate())}
              color={textColor}
              weight={isToday || isSelected ? 800 : 600}
              position={[
                column.x,
                rowY(day),
                labelZ + (isSelected ? metrics.cube * 0.13 : 0),
              ]}
              height={metrics.labelHeight}
            />
          );
        }),
      )}

      {/* Month labels under the visible week runs */}
      {months.map((run) => {
        const from = columns[run.from];
        const to = columns[run.to];
        if (!from || !to) return null;
        return (
          <TextSprite
            key={`month-${from.start.getTime()}-${run.label}`}
            text={run.label}
            color="#94a3b8"
            position={[(from.x + to.x) / 2, monthY, labelZ]}
            height={metrics.labelHeight}
          />
        );
      })}

      {/* Dashed frame around the current week */}
      {frameGeometry && (
        <lineSegments geometry={frameGeometry} renderOrder={25}>
          <lineDashedMaterial
            color="#e2e8f0"
            dashSize={0.11}
            gapSize={0.08}
            transparent
            opacity={0.6}
            clippingPlanes={DAY_CLIP_PLANES}
          />
        </lineSegments>
      )}
    </group>
  );
}

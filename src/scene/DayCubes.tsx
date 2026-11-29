import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useThree, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { useStore } from '../state/store';
import {
  WEEKDAY_SHORT,
  isoWeekNumber,
  localDayKey,
  monthShort,
  sameLocalDay,
  startOfWeek,
} from '../core/calendar';
import { addDays } from '../core/time';
import { colorForCategory } from '../core/palette';
import type { CalendarEvent } from '../core/schema/event.schema';
import {
  DAY_CUBE_PITCH,
  DAY_CUBE_SIZE,
  DAY_GRID_DAYS,
  DAY_GRID_TOP_Y,
  DAY_GRID_WEEKS,
  WORLD_SPAN_X,
  calendarZFor,
} from './layout';

const WEEK_COUNT = DAY_GRID_WEEKS;
const DAY_COUNT = DAY_GRID_DAYS;
const CUBE_SIZE = DAY_CUBE_SIZE;
const PITCH = DAY_CUBE_PITCH;
const EMPTY_COLOR = '#172033';
const TODAY_COLOR = '#d8d8d8';

interface DayAggregate {
  count: number;
  color: string;
  events: CalendarEvent[];
  categoryCounts: Map<string, number>;
}

interface VisibleWeek {
  start: Date;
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
}: {
  text: string;
  color: string;
  position: [number, number, number];
  height?: number;
  weight?: number;
  renderOrder?: number;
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
      />
    </sprite>
  );
}

function weekX(week: number): number {
  return ((week + 0.5) / WEEK_COUNT - 0.5) * WORLD_SPAN_X;
}

function rowY(day: number): number {
  return DAY_GRID_TOP_Y - day * PITCH;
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

function monthRuns(weeks: readonly VisibleWeek[]): { label: string; from: number; to: number }[] {
  const runs: { label: string; from: number; to: number }[] = [];
  weeks.forEach((week, index) => {
    const label = monthShort(week.days[3] ?? week.start);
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
 * Columns sit at the graph's week positions and share the x-axis label plane,
 * so both views use the same time axis. Dragging or wheeling over the lower
 * half of the canvas moves the six-week window; clicking a cube selects that
 * day's first event.
 */
export function DayCubes() {
  const windowEvents = useStore((state) => state.windowEvents);
  const windowRange = useStore((state) => state.window);
  const catalogCategories = useStore((state) => state.dbState.categories);
  const selectedEventId = useStore((state) => state.selectedEventId);
  const selectEvent = useStore((state) => state.selectEvent);

  const meshRef = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const color = useMemo(() => new THREE.Color(), []);
  const dragRef = useRef({ active: false, moved: false, lastX: 0 });

  const laneCount = Math.max(catalogCategories.length, 1);
  const calendarZ = calendarZFor(laneCount);
  const labelZ = calendarZ + CUBE_SIZE / 2 + 0.03;

  const dayIndex = useMemo(() => buildDayIndex(windowEvents), [windowEvents]);

  const today = new Date();
  const currentWeekStart = startOfWeek(today);

  const weeks = useMemo<VisibleWeek[]>(() => {
    const first = startOfWeek(new Date(windowRange.from));
    const built: VisibleWeek[] = [];
    for (let index = 0; index < WEEK_COUNT; index += 1) {
      const start = addDays(first, index * 7);
      const days = Array.from({ length: DAY_COUNT }, (_, day) => addDays(start, day));
      built.push({ start, days });
    }
    return built;
  }, [windowRange.from]);

  const currentWeekIndex = weeks.findIndex((week) =>
    sameLocalDay(week.start, currentWeekStart),
  );

  const months = monthRuns(weeks);
  const monthY = rowY(DAY_COUNT - 1) - CUBE_SIZE / 2 - 0.55;
  const weekdayX = weekX(0) - CUBE_SIZE / 2 - 0.7;

  useLayoutEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;

    for (let week = 0; week < WEEK_COUNT; week += 1) {
      const weekDays = weeks[week]?.days ?? [];
      for (let day = 0; day < DAY_COUNT; day += 1) {
        const index = week * DAY_COUNT + day;
        const date = weekDays[day];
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

        dummy.position.set(weekX(week), rowY(day), calendarZ + (isSelected ? 0.09 : 0));
        dummy.scale.set(
          CUBE_SIZE * (isSelected ? 1.06 : 1),
          CUBE_SIZE * (isSelected ? 1.06 : 1),
          CUBE_SIZE + (isSelected ? 0.18 : 0),
        );
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        mesh.setMatrixAt(index, dummy.matrix);
        mesh.setColorAt(index, color);
      }
    }

    mesh.count = WEEK_COUNT * DAY_COUNT;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [weeks, dayIndex, selectedEventId, calendarZ, dummy, color]);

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
    if (currentWeekIndex < 0) return null;
    const centerX = weekX(currentWeekIndex);
    const halfWidth = CUBE_SIZE / 2 + 0.08;
    const top = rowY(0) + CUBE_SIZE / 2 + 0.08;
    const bottom = rowY(DAY_COUNT - 1) - CUBE_SIZE / 2 - 0.08;
    const z = calendarZ + CUBE_SIZE / 2 + 0.05;
    const left = centerX - halfWidth;
    const right = centerX + halfWidth;
    const topLeft = new THREE.Vector3(left, top, z);
    const topRight = new THREE.Vector3(right, top, z);
    const bottomRight = new THREE.Vector3(right, bottom, z);
    const bottomLeft = new THREE.Vector3(left, bottom, z);
    const points = [
      topLeft,
      topRight,
      topRight,
      bottomRight,
      bottomRight,
      bottomLeft,
      bottomLeft,
      topLeft,
    ];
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
    const geometry = new THREE.BufferGeometry().setFromPoints(points);
    geometry.setAttribute(
      'lineDistance',
      new THREE.Float32BufferAttribute(lineDistances, 1),
    );
    return geometry;
  }, [currentWeekIndex, calendarZ]);

  useEffect(() => {
    return () => {
      frameGeometry?.dispose();
    };
  }, [frameGeometry]);

  // Native canvas listeners keep drag/wheel smooth and independent of R3F's
  // pointer events on individual cubes.
  const gl = useThree((state) => state.gl);
  useEffect(() => {
    const canvas = gl.domElement;
    let wheelAccumulator = 0;
    let wheelTimer: ReturnType<typeof setTimeout> | null = null;

    const nearCalendar = (clientY: number): boolean => {
      const rect = canvas.getBoundingClientRect();
      return clientY - rect.top > rect.height * 0.48;
    };

    const shiftWindow = (delta: number) => {
      const state = useStore.getState();
      const start = addDays(startOfWeek(new Date(state.window.from)), delta * 7);
      state.setWeekWindow(start.toISOString());
    };

    const handlePointerDown = (event: PointerEvent) => {
      if (event.button !== 0 || !nearCalendar(event.clientY)) return;
      dragRef.current = { active: true, moved: false, lastX: event.clientX };
    };

    const handlePointerMove = (event: PointerEvent) => {
      if (!dragRef.current.active) return;
      const delta = event.clientX - dragRef.current.lastX;
      if (Math.abs(delta) < 70) return;
      dragRef.current.moved = true;
      dragRef.current.lastX = event.clientX;
      shiftWindow(delta < 0 ? 1 : -1);
    };

    const handlePointerUp = () => {
      if (!dragRef.current.active) return;
      dragRef.current.active = false;
      if (dragRef.current.moved) {
        setTimeout(() => {
          dragRef.current.moved = false;
        }, 220);
      }
    };

    const handleWheel = (event: WheelEvent) => {
      if (!nearCalendar(event.clientY)) return;
      const delta =
        Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      if (Math.abs(delta) < 1) return;
      event.preventDefault();
      wheelAccumulator += delta;
      if (Math.abs(wheelAccumulator) >= 80) {
        shiftWindow(wheelAccumulator > 0 ? 1 : -1);
        wheelAccumulator = 0;
      }
      if (wheelTimer) clearTimeout(wheelTimer);
      wheelTimer = setTimeout(() => {
        wheelAccumulator = 0;
      }, 200);
    };

    canvas.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    canvas.addEventListener('wheel', handleWheel, { passive: false });

    return () => {
      canvas.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      canvas.removeEventListener('wheel', handleWheel);
      if (wheelTimer) clearTimeout(wheelTimer);
    };
  }, [gl]);

  const handleClick = (event: ThreeEvent<MouseEvent>) => {
    event.stopPropagation();
    if (dragRef.current.moved) return;
    const index = event.instanceId;
    if (index === undefined) return;
    const week = Math.floor(index / DAY_COUNT);
    const day = index % DAY_COUNT;
    const date = weeks[week]?.days[day];
    if (!date) return;
    const aggregate = dayIndex.get(localDayKey(date));
    const first = aggregate?.events[0];
    if (first) selectEvent(first.id);
  };

  const handlePointerOver = (event: ThreeEvent<PointerEvent>) => {
    event.stopPropagation();
    const index = event.instanceId;
    if (index === undefined) return;
    const week = Math.floor(index / DAY_COUNT);
    const day = index % DAY_COUNT;
    const date = weeks[week]?.days[day];
    if (!date) return;
    const aggregate = dayIndex.get(localDayKey(date));
    document.body.style.cursor = aggregate && aggregate.count > 0 ? 'pointer' : '';
  };

  const handlePointerOut = () => {
    document.body.style.cursor = '';
  };

  const panelTop = -0.5;
  const panelBottom = monthY - 0.35;
  const panelWidth = WORLD_SPAN_X + 1.6;
  const panelHeight = panelTop - panelBottom;
  const panelCenterY = (panelTop + panelBottom) / 2;
  const monthCenterX = (from: number, to: number): number =>
    (weekX(from) + weekX(to)) / 2;

  return (
    <group>
      {/* Backing panel under the x-axis */}
      <mesh position={[0, panelCenterY, calendarZ - 0.35]}>
        <planeGeometry args={[panelWidth, panelHeight]} />
        <meshBasicMaterial color="#0a1120" transparent opacity={0.78} depthWrite={false} />
      </mesh>
      <mesh position={[0, panelTop + 0.1, calendarZ + 0.02]}>
        <boxGeometry args={[panelWidth, 0.035, 0.05]} />
        <meshBasicMaterial color="#64748b" transparent opacity={0.55} />
      </mesh>

      {/* Day cubes */}
      <instancedMesh
        ref={meshRef}
        args={[undefined, undefined, WEEK_COUNT * DAY_COUNT]}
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
        />
      </instancedMesh>

      {/* Week numbers above the columns */}
      {weeks.map((week, weekIndex) => (
        <TextSprite
          key={`week-${week.start.getTime()}`}
          text={`v.${isoWeekNumber(week.start)}`}
          color={weekIndex === currentWeekIndex ? '#67e8f9' : '#64748b'}
          position={[weekX(weekIndex), -0.26, labelZ]}
          height={0.34}
        />
      ))}

      {/* Weekday letters */}
      {WEEKDAY_SHORT.map((letter, day) => (
        <TextSprite
          key={`weekday-${letter}-${day}`}
          text={letter}
          color="#64748b"
          position={[weekdayX, rowY(day), labelZ]}
          height={0.34}
        />
      ))}

      {/* Day numbers */}
      {weeks.map((week, weekIndex) =>
        week.days.map((date, day) => {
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
                weekX(weekIndex),
                rowY(day),
                labelZ + (isSelected ? 0.18 : 0),
              ]}
              height={0.42}
            />
          );
        }),
      )}

      {/* Month labels under the calendar */}
      {months.map((run) => (
        <TextSprite
          key={`month-${run.label}-${run.from}`}
          text={run.label}
          color="#94a3b8"
          position={[monthCenterX(run.from, run.to), monthY, labelZ]}
          height={0.4}
        />
      ))}

      {/* Dashed frame around the current week */}
      {frameGeometry && (
        <lineSegments geometry={frameGeometry} renderOrder={25}>
          <lineDashedMaterial
            color="#e2e8f0"
            dashSize={0.11}
            gapSize={0.08}
            transparent
            opacity={0.6}
          />
        </lineSegments>
      )}
    </group>
  );
}

import { useEffect, useLayoutEffect } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { useStore, type ViewPreset } from '../state/store';
import { DayCubes } from './DayCubes';
import { EventInstances } from './EventInstances';
import { TimeGrid } from './TimeGrid';
import {
  MAX_BAR_HEIGHT,
  WORLD_SPAN_X,
  calendarZFor,
  dayGridMetrics,
  laneBounds,
  visibleWeeksForViewport,
} from './layout';

const CAMERA_FOV = 46;
/** Fixed viewing directions offered by the view controls. */
const VIEW_DIRECTIONS: Record<ViewPreset, THREE.Vector3> = {
  iso: new THREE.Vector3(6, 11, 30).normalize(),
  front: new THREE.Vector3(0, 2.5, 30).normalize(),
  left: new THREE.Vector3(-18, 8, 28).normalize(),
  right: new THREE.Vector3(18, 8, 28).normalize(),
  high: new THREE.Vector3(8, 22, 28).normalize(),
};

/** Share of the viewport the projected scene should cover. */
const FIT_MARGIN = 0.97;

/**
 * The camera is fixed: the user never orbits or zooms the 3D view. It fits the
 * combined content – bars, axes and labels above, the day-cube calendar below
 * the X axis – by projecting the content's visible extremes, centring that
 * projection and backing off until it covers the frame. Only real content is
 * used (no empty bounding-box corners), so the scene fills both width and
 * height for the viewport's aspect ratio.
 */
function FixedCamera({
  laneCount,
  viewPreset,
  visibleWeeks,
}: {
  laneCount: number;
  viewPreset: ViewPreset;
  visibleWeeks: number;
}) {
  const camera = useThree((state) => state.camera);
  const size = useThree((state) => state.size);

  useLayoutEffect(() => {
    if (!(camera instanceof THREE.PerspectiveCamera)) return;
    const width = Math.max(size.width, 1);
    const height = Math.max(size.height, 1);
    const aspect = width / height;
    const direction = VIEW_DIRECTIONS[viewPreset];
    const bounds = laneBounds(laneCount);
    const grid = dayGridMetrics(visibleWeeks);
    const calendarZ = calendarZFor(laneCount);
    const xAxisZ = bounds.max + 1.15;
    const yAxisX = -WORLD_SPAN_X / 2 - 1.1;
    const zAxisX = WORLD_SPAN_X / 2 + 1.0;

    const points: THREE.Vector3[] = [];
    const add = (x: number, y: number, z: number) => {
      points.push(new THREE.Vector3(x, y, z));
    };

    // Floor: the widest and deepest decorative element.
    const floorX = WORLD_SPAN_X / 2 + 3.5;
    const floorZBack = -(bounds.span + 3.7) / 2 - 0.65;
    const floorZFront = (bounds.span + 3.7) / 2 - 0.65;
    for (const x of [-floorX, floorX]) {
      for (const z of [floorZBack, floorZFront]) add(x, -0.03, z);
    }

    // Bars: the envelope they can occupy at the maximum height.
    const barX = WORLD_SPAN_X / 2 + 0.2;
    for (const x of [-barX, barX]) {
      for (const z of [bounds.min - 0.6, bounds.max + 0.6]) {
        add(x, 0, z);
        add(x, MAX_BAR_HEIGHT + 0.2, z);
      }
    }

    // Axes, week labels and category labels (including sprite extents).
    add(yAxisX - 1.0, 0, bounds.max + 0.9);
    add(yAxisX - 1.0, MAX_BAR_HEIGHT, bounds.max + 0.9);
    add(yAxisX - 0.7, MAX_BAR_HEIGHT + 0.95, bounds.max + 0.9);
    add(-WORLD_SPAN_X / 2 - 0.8, 0.6, xAxisZ + 0.38);
    add(WORLD_SPAN_X / 2 + 0.8, 0.6, xAxisZ + 0.38);
    const labelRight = zAxisX + 0.9 + 2.0;
    if (viewPreset !== 'front') {
      add(labelRight, 0.6, bounds.min);
      add(labelRight, 0.6, bounds.max);
      add(labelRight, 0.6, xAxisZ);
    }

    // Calendar wall, its weekday letters and month labels.
    const calendarX = WORLD_SPAN_X / 2 + 1.4;
    for (const x of [-calendarX, calendarX]) {
      add(x, grid.panelTop, calendarZ);
      add(x, grid.bottomWithLabels, calendarZ + grid.labelHeight);
    }
    add(-calendarX, grid.monthY, calendarZ + grid.cube / 2 + 0.4);
    add(calendarX, grid.monthY, calendarZ + grid.cube / 2 + 0.4);

    camera.fov = CAMERA_FOV;
    camera.aspect = aspect;
    camera.clearViewOffset();
    camera.updateProjectionMatrix();

    const box = new THREE.Box3().setFromPoints(points);
    const target = box.getCenter(new THREE.Vector3());
    let distance = Math.max(box.getSize(new THREE.Vector3()).length(), 10) * 1.5;
    const right = new THREE.Vector3();
    const up = new THREE.Vector3();

    const projectBounds = () => {
      camera.position.copy(target).addScaledVector(direction, distance);
      camera.lookAt(target);
      camera.updateMatrixWorld(true);
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const point of points) {
        const projected = point.clone().project(camera);
        minX = Math.min(minX, projected.x);
        maxX = Math.max(maxX, projected.x);
        minY = Math.min(minY, projected.y);
        maxY = Math.max(maxY, projected.y);
      }
      return { minX, maxX, minY, maxY };
    };

    let projected = projectBounds();
    for (let iteration = 0; iteration < 24; iteration += 1) {
      const centerX = (projected.minX + projected.maxX) / 2;
      const centerY = (projected.minY + projected.maxY) / 2;
      const halfWidth = Math.max((projected.maxX - projected.minX) / 2, 1e-4);
      const halfHeight = Math.max((projected.maxY - projected.minY) / 2, 1e-4);
      const ratio = Math.max(halfWidth / FIT_MARGIN, halfHeight / FIT_MARGIN);
      if (
        Math.abs(ratio - 1) < 0.0005 &&
        Math.abs(centerX) < 0.0015 &&
        Math.abs(centerY) < 0.0015
      ) {
        break;
      }

      distance = Math.max(distance * ratio, 4);
      const visibleHeight = 2 * distance * Math.tan((CAMERA_FOV * Math.PI) / 360);
      const visibleWidth = visibleHeight * aspect;
      right.setFromMatrixColumn(camera.matrixWorld, 0);
      up.setFromMatrixColumn(camera.matrixWorld, 1);
      target.addScaledVector(right, (centerX * visibleWidth) / 2);
      target.addScaledVector(up, (centerY * visibleHeight) / 2);
      projected = projectBounds();
    }
  }, [camera, size.width, size.height, laneCount, viewPreset, visibleWeeks]);

  return null;
}

/**
 * Keeps the number of visible weeks in sync with the canvas proportions, so the
 * graph and calendar fill the viewport on the current device.
 */
function ResponsiveWeeks() {
  const size = useThree((state) => state.size);
  const setAutoWeeks = useStore((state) => state.setAutoWeeks);

  useEffect(() => {
    setAutoWeeks(visibleWeeksForViewport(size.width, size.height));
  }, [size.width, size.height, setAutoWeeks]);

  return null;
}

export function CalendarCanvas() {
  const selectEvent = useStore((state) => state.selectEvent);
  const laneCount = useStore((state) => Math.max(state.dbState.categories.length, 1));
  const viewPreset = useStore((state) => state.viewPreset);
  const visibleWeeks = useStore((state) => state.visibleWeeks);

  return (
    <Canvas
      shadows
      dpr={[1, 2]}
      camera={{ position: [0, 1, 44], fov: CAMERA_FOV, near: 0.1, far: 400 }}
      gl={{ antialias: true, powerPreference: 'high-performance' }}
      onCreated={({ gl }) => {
        gl.localClippingEnabled = true;
      }}
      onPointerMissed={() => selectEvent(null)}
      className="!absolute inset-0"
    >
      <color attach="background" args={['#070b16']} />
      <fog attach="fog" args={['#070b16', 90, 210]} />

      <hemisphereLight args={['#93c5fd', '#0b1120', 0.6]} />
      <ambientLight intensity={0.34} />
      <directionalLight
        position={[14, 24, 10]}
        intensity={2.1}
        color="#f8fafc"
        castShadow
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
        shadow-camera-near={1}
        shadow-camera-far={100}
        shadow-camera-left={-28}
        shadow-camera-right={28}
        shadow-camera-top={28}
        shadow-camera-bottom={-28}
      />
      <directionalLight position={[-18, 12, -14]} intensity={0.85} color="#818cf8" />
      <pointLight position={[0, 8, 18]} intensity={22} distance={55} color="#22d3ee" />

      <FixedCamera
        laneCount={laneCount}
        viewPreset={viewPreset}
        visibleWeeks={visibleWeeks}
      />
      <ResponsiveWeeks />

      <TimeGrid />
      <EventInstances />
      <DayCubes />
    </Canvas>
  );
}

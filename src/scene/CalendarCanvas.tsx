import { useEffect, useLayoutEffect } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { useStore, type ViewPreset } from '../state/store';
import { DayCubes } from './DayCubes';
import { EventInstances } from './EventInstances';
import { TimeGrid } from './TimeGrid';
import {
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

/**
 * The camera is fixed: the user never orbits or zooms the 3D view. It fits the
 * combined content – bars and category grid above, the day-cube calendar below
 * the X axis – by projecting the content's extreme points and backing off until
 * all of them sit inside the frame with a small margin.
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
    const direction = VIEW_DIRECTIONS[viewPreset];
    const bounds = laneBounds(laneCount);
    const graphBackZ = -(bounds.max + 1.2);
    const graphFrontZ = bounds.max + 1.2;
    const grid = dayGridMetrics(visibleWeeks);
    const calendarFrontZ = calendarZFor(laneCount) + grid.cube / 2 + 0.5;

    const target = new THREE.Vector3(
      0,
      (10.2 + grid.bottomWithLabels - 0.3) / 2,
      (graphBackZ + calendarFrontZ) / 2,
    );

    const points: THREE.Vector3[] = [];
    for (const x of [-16, 16]) {
      points.push(
        new THREE.Vector3(x, 0.2, graphBackZ),
        new THREE.Vector3(x, 10.2, graphBackZ),
        new THREE.Vector3(x, 10.2, graphFrontZ),
        new THREE.Vector3(x, 0.2, graphFrontZ),
      );
    }
    for (const x of [-(WORLD_SPAN_X / 2 + 1.5), WORLD_SPAN_X / 2 + 1.5]) {
      points.push(
        new THREE.Vector3(x, grid.top, calendarFrontZ),
        new THREE.Vector3(x, grid.bottomWithLabels, calendarFrontZ),
      );
    }

    camera.fov = CAMERA_FOV;
    camera.aspect = width / height;
    camera.clearViewOffset();
    camera.updateProjectionMatrix();

    let distance = 44;
    for (let iteration = 0; iteration < 16; iteration += 1) {
      camera.position.copy(target).addScaledVector(direction, distance);
      camera.lookAt(target);
      camera.updateMatrixWorld(true);
      camera.updateProjectionMatrix();

      let ratio = 0;
      for (const point of points) {
        const projected = point.clone().project(camera);
        ratio = Math.max(
          ratio,
          Math.abs(projected.x) / 0.92,
          Math.abs(projected.y) / 0.92,
        );
      }
      if (Math.abs(ratio - 1) < 0.004) break;
      distance *= ratio;
    }

    camera.position.copy(target).addScaledVector(direction, distance);
    camera.lookAt(target);
    camera.updateMatrixWorld(true);
    camera.updateProjectionMatrix();
  }, [camera, size.width, size.height, laneCount, viewPreset, visibleWeeks]);

  return null;
}

/**
 * Keeps the number of visible weeks in sync with the canvas size, so the graph
 * and calendar always fill the available height on the current device.
 */
function ResponsiveWeeks() {
  const size = useThree((state) => state.size);
  const setVisibleWeeks = useStore((state) => state.setVisibleWeeks);

  useEffect(() => {
    setVisibleWeeks(visibleWeeksForViewport(size.width, size.height));
  }, [size.width, size.height, setVisibleWeeks]);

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

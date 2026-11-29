import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { useStore } from '../state/store';
import {
  BAR_DEPTH,
  MAX_INSTANCES,
  heightForValue,
  widthForRatio,
  xForRatio,
  zForLane,
} from './layout';

const DIM_COLOR = new THREE.Color('#475569');
const HIGHLIGHT = new THREE.Color('#f8fafc');

/**
 * One InstancedMesh for every calendar event. Matrices and colors are written
 * only when aggregated data or selection changes – never from useFrame.
 */
export function EventInstances() {
  const events = useStore((state) => state.sceneEvents);
  const categories = useStore((state) => state.categories);
  const maxMetricValue = useStore((state) => state.maxMetricValue);
  const metricKey = useStore((state) => state.metricKey);
  const selectedEventId = useStore((state) => state.selectedEventId);
  const selectEvent = useStore((state) => state.selectEvent);

  const meshRef = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const color = useMemo(() => new THREE.Color(), []);

  useLayoutEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const count = Math.min(events.length, MAX_INSTANCES);
    const laneNames = categories.map((category) => category.name);
    const laneCount = Math.max(laneNames.length, 1);

    for (let index = 0; index < count; index += 1) {
      const event = events[index];
      if (!event) continue;
      const lane = laneNames.indexOf(event.category);
      const height = heightForValue(event.value, maxMetricValue);
      const width = widthForRatio(event.startRatio, event.endRatio);
      const selected = event.id === selectedEventId;
      dummy.position.set(
        xForRatio((event.startRatio + event.endRatio) / 2),
        (height * (selected ? 1.08 : 1)) / 2,
        zForLane(lane >= 0 ? lane : 0, laneCount),
      );
      dummy.scale.set(
        width * (selected ? 1.18 : 1),
        height * (selected ? 1.08 : 1),
        BAR_DEPTH * (selected ? 1.22 : 1),
      );
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      mesh.setMatrixAt(index, dummy.matrix);

      color.set(event.color);
      if (metricKey !== 'count' && !event.hasMetric) color.lerp(DIM_COLOR, 0.65);
      if (selected) color.lerp(HIGHLIGHT, 0.4);
      mesh.setColorAt(index, color);
    }

    mesh.count = count;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    // The bounding sphere is cached by three's raycaster; rebuild it after
    // changing instance matrices so picking works for the new data.
    mesh.computeBoundingSphere();
  }, [events, categories, maxMetricValue, metricKey, selectedEventId, dummy, color]);

  useEffect(() => {
    return () => {
      document.body.style.cursor = '';
      const mesh = meshRef.current;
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

  const handleClick = (event: ThreeEvent<MouseEvent>) => {
    event.stopPropagation();
    const index = event.instanceId;
    if (index === undefined) return;
    const entry = events[index];
    if (entry) selectEvent(entry.id);
  };

  const handlePointerOver = (event: ThreeEvent<PointerEvent>) => {
    event.stopPropagation();
    if (event.instanceId !== undefined) document.body.style.cursor = 'pointer';
  };

  const handlePointerOut = () => {
    document.body.style.cursor = '';
  };

  return (
    <instancedMesh
      ref={meshRef}
      args={[undefined, undefined, MAX_INSTANCES]}
      frustumCulled={false}
      castShadow
      receiveShadow
      onClick={handleClick}
      onPointerOver={handlePointerOver}
      onPointerOut={handlePointerOut}
    >
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial
        color="#ffffff"
        roughness={0.32}
        metalness={0.18}
        emissive="#0f172a"
        emissiveIntensity={0.35}
      />
    </instancedMesh>
  );
}

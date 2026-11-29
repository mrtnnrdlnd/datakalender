import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { addWeeks, isoWeekNumber, startOfWeek } from '../core/calendar';
import { DAY_MS } from '../core/time';
import { useStore } from '../state/store';
import {
  MAX_BAR_HEIGHT,
  WORLD_SPAN_X,
  laneBounds,
  zForLane,
} from './layout';

function formatValue(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 1 }).format(rounded);
}

interface LabelTexture {
  texture: THREE.CanvasTexture;
  aspect: number;
}

function createLabelTexture(text: string, color: string, dotColor?: string): LabelTexture {
  const fontSize = 26;
  const paddingX = 14;
  const paddingY = 9;
  const dotSpace = dotColor ? 22 : 0;
  const dpr = 2;
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas 2D saknas för 3D-etiketter.');

  const font = `600 ${fontSize}px ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif`;
  context.font = font;
  const textWidth = context.measureText(text).width;
  const width = Math.ceil(textWidth + paddingX * 2 + dotSpace);
  const height = fontSize + paddingY * 2;

  canvas.width = width * dpr;
  canvas.height = height * dpr;
  context.scale(dpr, dpr);
  context.font = font;
  context.textBaseline = 'middle';

  const radius = 8;
  context.beginPath();
  context.moveTo(radius, 0.5);
  context.lineTo(width - radius, 0.5);
  context.quadraticCurveTo(width - 0.5, 0.5, width - 0.5, radius);
  context.lineTo(width - 0.5, height - radius);
  context.quadraticCurveTo(width - 0.5, height - 0.5, width - radius, height - 0.5);
  context.lineTo(radius, height - 0.5);
  context.quadraticCurveTo(0.5, height - 0.5, 0.5, height - radius);
  context.lineTo(0.5, radius);
  context.quadraticCurveTo(0.5, 0.5, radius, 0.5);
  context.closePath();
  context.fillStyle = 'rgba(7, 13, 26, 0.82)';
  context.fill();
  context.strokeStyle = 'rgba(148, 163, 184, 0.16)';
  context.lineWidth = 1;
  context.stroke();

  if (dotColor) {
    context.beginPath();
    context.arc(paddingX + 4, height / 2, 5, 0, Math.PI * 2);
    context.fillStyle = dotColor;
    context.fill();
  }

  context.fillStyle = color;
  context.fillText(text, paddingX + dotSpace, height / 2 + 1);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = 4;
  texture.needsUpdate = true;

  return { texture, aspect: width / height };
}

function SceneLabel({
  position,
  text,
  color = '#94a3b8',
  dotColor,
  height = 0.5,
}: {
  position: [number, number, number];
  text: string;
  color?: string;
  dotColor?: string;
  height?: number;
}) {
  const label = useMemo(
    () => createLabelTexture(text, color, dotColor),
    [text, color, dotColor],
  );

  useEffect(() => {
    return () => label.texture.dispose();
  }, [label]);

  return (
    <sprite position={position} scale={[height * label.aspect, height, 1]} renderOrder={20}>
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

/** X = week, Z = category, Y = active metric. Rendered as lightweight meshes + sprite labels. */
export function TimeGrid() {
  const window = useStore((state) => state.window);
  const visibleWeeks = useStore((state) => state.visibleWeeks);
  const categories = useStore((state) => state.categories);
  const maxMetricValue = useStore((state) => state.maxMetricValue);
  const metricKey = useStore((state) => state.metricKey);
  const viewPreset = useStore((state) => state.viewPreset);
  const showCategoryLabels = viewPreset !== 'front';

  const laneCount = Math.max(categories.length, 1);
  const bounds = laneBounds(laneCount);

  const fromMs = Date.parse(window.from);
  const toMs = Date.parse(window.to);
  const span = Math.max(toMs - fromMs, 1);
  const xForTime = (ms: number): number => ((ms - fromMs) / span - 0.5) * WORLD_SPAN_X;

  const weekTicks: { key: number; x: number; label: string }[] = [];
  const weekBoundaries: { key: number; x: number }[] = [];
  const labelStride = visibleWeeks > 24 ? 3 : visibleWeeks > 18 ? 2 : 1;
  let cursor = startOfWeek(new Date(fromMs));
  for (let guard = 0; guard < 64 && cursor.getTime() <= toMs; guard += 1) {
    const centerMs = cursor.getTime() + 3.5 * DAY_MS;
    const boundaryX = xForTime(cursor.getTime());
    if (boundaryX > -WORLD_SPAN_X / 2 + 0.02 && boundaryX < WORLD_SPAN_X / 2 - 0.02) {
      weekBoundaries.push({ key: cursor.getTime(), x: boundaryX });
    }
    if (centerMs >= fromMs && centerMs <= toMs) {
      weekTicks.push({
        key: cursor.getTime(),
        x: xForTime(centerMs),
        label: `v.${isoWeekNumber(cursor)}`,
      });
    }
    cursor = addWeeks(cursor, 1);
  }

  const yValues =
    metricKey === 'count'
      ? [...new Set([0, Math.ceil(maxMetricValue / 2), maxMetricValue])]
      : Array.from({ length: 5 }, (_, index) => (maxMetricValue * index) / 4);
  const yTicks = yValues.map((value) => ({
    value,
    y: (value / Math.max(maxMetricValue, 1e-6)) * MAX_BAR_HEIGHT,
    label: metricKey === 'count' ? String(Math.round(value)) : formatValue(value),
  }));

  const metricLabel = metricKey === 'count' ? 'Antal' : metricKey;
  const truncate = (value: string, max = 18): string =>
    value.length > max ? `${value.slice(0, max - 1)}…` : value;
  const xAxisZ = bounds.max + 1.15;
  const yAxisX = -WORLD_SPAN_X / 2 - 1.1;
  const zAxisX = WORLD_SPAN_X / 2 + 1.0;

  return (
    <group>
      {/* Floor – ends just behind the x-axis so the cube calendar below it stays visible */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.03, -0.65]} receiveShadow>
        <planeGeometry args={[WORLD_SPAN_X + 7, bounds.span + 3.7]} />
        <meshStandardMaterial color="#0a1122" roughness={0.95} metalness={0.05} />
      </mesh>

      {/* Category lanes */}
      {categories.map((category, index) => (
        <group key={category.name}>
          <mesh
            rotation={[-Math.PI / 2, 0, 0]}
            position={[0, -0.015, zForLane(index, laneCount)]}
          >
            <planeGeometry args={[WORLD_SPAN_X, bounds.span / laneCount - 0.18]} />
            <meshBasicMaterial color={category.color} transparent opacity={0.055} depthWrite={false} />
          </mesh>
          <mesh position={[0, -0.01, zForLane(index, laneCount) + bounds.span / laneCount / 2]}>
            <boxGeometry args={[WORLD_SPAN_X, 0.012, 0.018]} />
            <meshBasicMaterial color="#334155" transparent opacity={0.5} />
          </mesh>
        </group>
      ))}

      {/* Faint week boundaries across the floor */}
      {weekBoundaries.map((boundary) => (
        <mesh key={`boundary-${boundary.key}`} position={[boundary.x, -0.005, 0]}>
          <boxGeometry args={[0.018, 0.01, bounds.span]} />
          <meshBasicMaterial color="#26324a" transparent opacity={0.7} />
        </mesh>
      ))}

      {/* X-axis rail and week ticks */}
      <mesh position={[0, 0, xAxisZ]}>
        <boxGeometry args={[WORLD_SPAN_X + 0.6, 0.035, 0.035]} />
        <meshBasicMaterial color="#64748b" />
      </mesh>
      {weekTicks.map((tick, index) => (
        <group key={`x-${tick.key}`}>
          <mesh position={[tick.x, 0.01, xAxisZ]}>
            <boxGeometry args={[0.025, 0.02, 0.46]} />
            <meshBasicMaterial color="#475569" />
          </mesh>
          {(index % labelStride === 0 || index === weekTicks.length - 1) && (
            <SceneLabel
              position={[tick.x, 0.35, xAxisZ + 0.38]}
              text={tick.label}
              height={0.48}
            />
          )}
        </group>
      ))}

      {/* Z-axis rail and category labels */}
      <mesh position={[zAxisX, 0, 0]}>
        <boxGeometry args={[0.035, 0.035, bounds.span + 0.6]} />
        <meshBasicMaterial color="#64748b" />
      </mesh>
      {categories.map((category, index) =>
        showCategoryLabels ? (
          <SceneLabel
            key={`label-${category.name}`}
            position={[zAxisX + 0.9, 0.38, zForLane(index, laneCount)]}
            text={`${truncate(category.name)}  ${category.count}`}
            dotColor={category.color}
            height={0.55}
          />
        ) : null,
      )}
      {showCategoryLabels && (
        <SceneLabel
          position={[zAxisX + 0.9, 0.32, bounds.max + 1.15]}
          text="KATEGORI"
          color="#64748b"
          height={0.38}
        />
      )}

      {/* Y-axis rail and value labels */}
      <mesh position={[yAxisX, MAX_BAR_HEIGHT / 2, bounds.max + 0.9]}>
        <boxGeometry args={[0.035, MAX_BAR_HEIGHT, 0.035]} />
        <meshBasicMaterial color="#64748b" />
      </mesh>
      {yTicks.map((tick) => (
        <group key={`y-${tick.value}`}>
          <mesh position={[yAxisX, tick.y, bounds.max + 0.72]}>
            <boxGeometry args={[0.4, 0.02, 0.025]} />
            <meshBasicMaterial color="#475569" />
          </mesh>
          <SceneLabel
            position={[yAxisX - 0.55, tick.y, bounds.max + 0.9]}
            text={tick.label}
            height={0.42}
          />
        </group>
      ))}
      <SceneLabel
        position={[yAxisX - 0.45, MAX_BAR_HEIGHT + 0.45, bounds.max + 0.9]}
        text={metricLabel.toUpperCase()}
        color="#cbd5e1"
        height={0.42}
      />
    </group>
  );
}

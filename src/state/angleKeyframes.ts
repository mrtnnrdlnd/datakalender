import type { AngleKeyframe } from '../core/schema';

/** Zoomavstånd där en ny vinkel anses höra till en redan sparad nivå. */
const ZOOM_MATCH_TOLERANCE = 0.05;

/** Vinkel i intervallet [0, 360). */
export function normalizeAngle(angle: number): number {
  return ((angle % 360) + 360) % 360;
}

/** Sparad vinkel vid zoomnivån, om nivån redan finns. */
export function keyframeAtZoom(
  keyframes: AngleKeyframe[] | undefined,
  zoom: number
): AngleKeyframe | undefined {
  return keyframes?.find((keyframe) => Math.abs(keyframe.zoom - zoom) <= ZOOM_MATCH_TOLERANCE);
}

/**
 * Skriver vinkeln vid den aktuella zoomnivån: en sparad nivå uppdateras i
 * stället för att en dubblett läggs till, och listan hålls sorterad.
 */
export function upsertAngleKeyframe(
  keyframes: AngleKeyframe[] | undefined,
  zoom: number,
  angle: number
): AngleKeyframe[] {
  const level = Math.round(zoom * 100) / 100;
  const value = normalizeAngle(Math.round(angle));
  const list = [...(keyframes ?? [])];
  const index = list.findIndex(
    (keyframe) => Math.abs(keyframe.zoom - level) <= ZOOM_MATCH_TOLERANCE
  );

  if (index >= 0) list[index] = { ...list[index], angle: value };
  else list.push({ zoom: level, angle: value });

  return list.sort((a, b) => a.zoom - b.zoom);
}

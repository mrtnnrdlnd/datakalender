import type { ColumnSpanKeyframe } from '../core/schema';

/** Zoomavstånd där en ny kolumnlängd anses höra till en redan sparad nivå. */
const ZOOM_MATCH_TOLERANCE = 0.05;

/** Sparad kolumnlängd vid zoomnivån, om nivån redan finns. */
export function columnSpanKeyframeAtZoom(
  keyframes: ColumnSpanKeyframe[] | undefined,
  zoom: number
): ColumnSpanKeyframe | undefined {
  return keyframes?.find((keyframe) => Math.abs(keyframe.zoom - zoom) <= ZOOM_MATCH_TOLERANCE);
}

/**
 * Skriver kolumnlängden vid den aktuella zoomnivån: en sparad nivå uppdateras
 * i stället för att en dubblett läggs till, och listan hålls sorterad.
 */
export function upsertColumnSpanKeyframe(
  keyframes: ColumnSpanKeyframe[] | undefined,
  zoom: number,
  span: string
): ColumnSpanKeyframe[] {
  const level = Math.round(zoom * 100) / 100;
  const list = [...(keyframes ?? [])];
  const index = list.findIndex(
    (keyframe) => Math.abs(keyframe.zoom - level) <= ZOOM_MATCH_TOLERANCE
  );

  if (index >= 0) list[index] = { ...list[index], span };
  else list.push({ zoom: level, span });

  return list.sort((a, b) => a.zoom - b.zoom);
}

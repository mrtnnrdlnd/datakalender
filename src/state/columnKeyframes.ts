import type { CalendarColumnUnit, ColumnUnitKeyframe } from '../core/schema';

/** Zoomavstånd där en ny kolumn anses höra till en redan sparad nivå. */
const ZOOM_MATCH_TOLERANCE = 0.05;

/** Sparad kalenderkolumn vid zoomnivån, om nivån redan finns. */
export function columnKeyframeAtZoom(
  keyframes: ColumnUnitKeyframe[] | undefined,
  zoom: number
): ColumnUnitKeyframe | undefined {
  return keyframes?.find((keyframe) => Math.abs(keyframe.zoom - zoom) <= ZOOM_MATCH_TOLERANCE);
}

/**
 * Skriver kalenderkolumnen vid den aktuella zoomnivån: en sparad nivå
 * uppdateras i stället för att en dubblett läggs till, och listan hålls sorterad.
 */
export function upsertColumnKeyframe(
  keyframes: ColumnUnitKeyframe[] | undefined,
  zoom: number,
  unit: CalendarColumnUnit
): ColumnUnitKeyframe[] {
  const level = Math.round(zoom * 100) / 100;
  const list = [...(keyframes ?? [])];
  const index = list.findIndex(
    (keyframe) => Math.abs(keyframe.zoom - level) <= ZOOM_MATCH_TOLERANCE
  );

  if (index >= 0) list[index] = { ...list[index], unit };
  else list.push({ zoom: level, unit });

  return list.sort((a, b) => a.zoom - b.zoom);
}

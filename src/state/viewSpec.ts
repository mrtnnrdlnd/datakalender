import type { AppView, CalendarSpec, GogLayer, ViewSpec } from '../core/schema';
import { omitUndefined } from '../core/object';
import { collectViewStreams } from '../core/viewContext';
import type { WheelCamera } from '../viz/projection';

/** Det av appens tillstånd som en vyändring läser. */
export interface ViewSpecState {
  centerTime: number;
  camera: WheelCamera;
  layers: GogLayer[];
  calendar: CalendarSpec;
  views: AppView[];
  activeViewId: string;
}

/** Det en vyändring skriver: hjulets tillstånd och den aktiva vyn, som följer med. */
export type ViewSpecUpdate = Pick<
  ViewSpecState,
  'centerTime' | 'camera' | 'layers' | 'calendar' | 'views'
>;

/** Zoomnivån när agenten bara anger ett fokus utan zoom. */
const DEFAULT_FOCUS_ZOOM = 3.4;

type WheelSpec = NonNullable<ViewSpec['wheel']>;

/**
 * Tid och zoom efter vyändringen. Ett fokus centrerar hjulet mitt i intervallet och zoomar in; bara
 * en zoom ändrar bara zoomnivån. Ett fokus som inte går att tolka ändrar ingenting, inte ens zoomen.
 */
function resolveFocus(
  state: Pick<ViewSpecState, 'centerTime' | 'camera'>,
  wheel: WheelSpec | undefined
): Pick<ViewSpecState, 'centerTime' | 'camera'> {
  if (wheel?.focusStart) {
    const start = new Date(wheel.focusStart).getTime();
    const end = wheel.focusEnd ? new Date(wheel.focusEnd).getTime() : start;
    if (Number.isNaN(start)) return state;
    return {
      centerTime: !Number.isNaN(end) && end > start ? (start + end) * 0.5 : start,
      camera: { zoom: wheel.zoom ?? DEFAULT_FOCUS_ZOOM },
    };
  }
  if (wheel?.zoom) return { centerTime: state.centerTime, camera: { zoom: wheel.zoom } };
  return state;
}

/**
 * Kalendern efter en ändring. Den ändrar bara det patchen anger, och `color: null` rensar
 * färgkanalen så att cellerna färgas automatiskt igen.
 */
function patchCalendar(
  current: CalendarSpec,
  patch: NonNullable<WheelSpec['calendar']> | null | undefined
): CalendarSpec {
  if (!patch) return current;
  return {
    ...current,
    ...omitUndefined({
      columnUnit: patch.columnUnit || undefined,
      columnSpan: patch.columnSpan,
      columnSpanByZoom: patch.columnSpanByZoom,
      columnUnitByZoom: patch.columnUnitByZoom,
      span: patch.span,
      unrollStart: patch.unrollStart,
      unrollEnd: patch.unrollEnd,
      breakAngle: patch.breakAngle,
      breakGap: patch.breakGap,
      breakAngleByZoom: patch.breakAngleByZoom,
      cameraAngleByZoom: patch.cameraAngleByZoom,
    }),
    color: patch.color === null ? undefined : (patch.color ?? current.color),
  };
}

/**
 * Räknar ut vad `set_view` ändrar. Rena funktionen bakom storens `applyViewSpec`: ändringen skrivs
 * även igenom till den aktiva vyn, så att den behåller sina lager, sin datakontext och sin graf när
 * man växlar bort och tillbaka.
 */
export function computeViewSpecUpdate(state: ViewSpecState, spec: ViewSpec): ViewSpecUpdate {
  const wheel = spec.wheel;
  const { centerTime, camera } = resolveFocus(state, wheel);
  const layers = wheel?.tracks ?? state.layers;
  const calendar = patchCalendar(state.calendar, wheel?.calendar);

  const views = state.views.map((view) => {
    if (view.id !== state.activeViewId) return view;
    // Anges streams explicit ersätter de vyns datakontext; annars ärvs den och lagrens streams
    // läggs till. null betyder "behåll vyns streams", inte "töm filtret".
    const providedStreams = spec.streams ?? undefined;
    return {
      ...view,
      layers,
      calendar,
      zoom: camera.zoom,
      focusStart: wheel?.focusStart ?? view.focusStart,
      focusEnd: wheel?.focusEnd ?? view.focusEnd,
      streams: collectViewStreams(
        providedStreams !== undefined ? [] : view.streams,
        layers,
        providedStreams ?? []
      ),
    };
  });

  return { centerTime, camera, layers, calendar, views };
}

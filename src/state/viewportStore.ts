import { useSyncExternalStore } from 'react';
import type { WheelCamera } from '../viz/projection';

export interface ViewportState {
  centerTime: number;
  camera: WheelCamera;
  isMoving: boolean;
}

type ViewportListener = () => void;

/**
 * Frikopplad 60fps-viewport-kanal utanför React-trädet.
 * Panorering, pinch, skroll och tröghetsrullning uppdaterar den här kanalen direkt,
 * så canvasen ritas i 60fps utan React-omrenderingar av toppanel eller modaler.
 */
export interface ViewportStore {
  getSnapshot(): ViewportState;
  setCenterTime(centerTime: number): void;
  setCamera(camera: WheelCamera): void;
  setMoving(isMoving: boolean): void;
  patch(partial: Partial<ViewportState>): void;
  subscribe(listener: ViewportListener): () => void;
}

export function createViewportStore(initial?: Partial<ViewportState>): ViewportStore {
  let state: ViewportState = {
    centerTime: initial?.centerTime ?? Date.now(),
    camera: initial?.camera ?? { zoom: 1 },
    isMoving: initial?.isMoving ?? false,
  };
  const listeners = new Set<ViewportListener>();

  const emit = () => {
    for (const listener of listeners) listener();
  };

  return {
    getSnapshot: () => state,

    setCenterTime(centerTime: number) {
      if (state.centerTime === centerTime) return;
      state = { ...state, centerTime };
      emit();
    },

    setCamera(camera: WheelCamera) {
      if (state.camera.zoom === camera.zoom) return;
      state = { ...state, camera };
      emit();
    },

    setMoving(isMoving: boolean) {
      if (state.isMoving === isMoving) return;
      state = { ...state, isMoving };
      emit();
    },

    patch(partial: Partial<ViewportState>) {
      const nextCenter = partial.centerTime ?? state.centerTime;
      const nextCamera = partial.camera ?? state.camera;
      const nextMoving = partial.isMoving ?? state.isMoving;
      if (
        nextCenter === state.centerTime &&
        nextCamera.zoom === state.camera.zoom &&
        nextMoving === state.isMoving
      ) {
        return;
      }
      state = {
        centerTime: nextCenter,
        camera: nextCamera,
        isMoving: nextMoving,
      };
      emit();
    },

    subscribe(listener: ViewportListener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export const viewportStore = createViewportStore();

/** Prenumererar på zoomnivån avrundad till visningsprecision (triggar inte re-render vid ren panorering). */
export function useViewportZoom(decimals = 1): number {
  const factor = 10 ** decimals;
  return useSyncExternalStore(
    viewportStore.subscribe,
    () => Math.round(viewportStore.getSnapshot().camera.zoom * factor) / factor,
    () => 1
  );
}

/** Exakt zoom för reglage (t.ex. VizEditBar / ViewsMenu). Triggar inte re-render vid ren panorering. */
export function useExactViewportZoom(): number {
  return useSyncExternalStore(
    viewportStore.subscribe,
    () => viewportStore.getSnapshot().camera.zoom,
    () => 1
  );
}

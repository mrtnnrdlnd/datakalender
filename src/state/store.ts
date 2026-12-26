import { create } from 'zustand';
import { useMemo } from 'react';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { Atom, AppView, CalendarSpec, GogLayer, ViewSpec } from '../domain';
import { DEMO_LAYERS } from '../core/demoData';
import { MS_PER_HOUR } from '../core/datetime';
import type { CellSelection, EventDraft } from '../core/eventDraft';
import { errorMessage } from '../core/log';
import type { WheelCamera } from '../viz/projection';
import {
  collectViewStreams,
  allStreams,
  filterAtomsForStreams,
  focusCenterTime,
} from '../core/viewContext';
import { createViewStorage } from './viewStorage';
import { computeViewSpecUpdate } from './viewSpec';
import { DEFAULT_CULLING } from '../viz/culling';
import { viewportStore } from './viewportStore';
import { getAppKernel } from './kernel';

const viewStorage = createViewStorage();

let statusTimer: ReturnType<typeof setTimeout> | undefined;

interface ReloadAtomsOptions {
  /** Synka alla partitioner mot lagringen innan läsning (t.ex. vid uppstart eller extern ändring). */
  sync?: boolean;
  /** Inkrementell partitionslista som ska synkas innan läsning. */
  changedPaths?: string[];
}

interface AppState {
  atoms: Atom[];
  layers: GogLayer[];
  calendar: CalendarSpec;
  centerTime: number;
  camera: WheelCamera;
  selectedAtom: Atom | null;
  /** Öppen snabbregistrering från ett klick på en kalendercell. */
  eventDraft: EventDraft | null;
  /** Öppen väljare när en cell innehåller flera poster. */
  cellSelection: CellSelection | null;
  views: AppView[];
  activeViewId: string;
  /** Reglageläge: kameravinkel, brytning, kalenderkolumn och culling styrs med sliders längs skärmens nederkant. */
  editMode: boolean;
  /** Hur aggressivt hjulets renderare klipper bort innehåll utanför vyn (0–1). */
  culling: number;
  /** Sant när den första vyn fått sina streams från datan. */
  streamsSeeded: boolean;
  isSyncing: boolean;
  statusMessage: string | null;

  initialize: () => Promise<void>;
  reloadAtoms: (options?: ReloadAtomsOptions) => Promise<void>;
  loadDemoData: () => Promise<boolean>;
  setCamera: (camera: WheelCamera) => void;
  setCalendar: (calendar: CalendarSpec) => void;
  setEditMode: (editMode: boolean) => void;
  setCulling: (culling: number) => void;
  setCenterTime: (ms: number) => void;
  resetCamera: () => void;
  applyViewSpec: (spec: ViewSpec) => void;
  selectAtom: (atom: Atom | null) => void;
  openEventDraft: (startMs: number, endMs: number) => void;
  openEventEdit: (atom: Atom) => void;
  closeEventDraft: () => void;
  openCellSelection: (atoms: Atom[], startMs: number, endMs: number) => void;
  closeCellSelection: () => void;
  triggerSync: () => Promise<void>;

  /** Skapar en första vy åt befintlig state när ingen sparad vy finns. */
  ensureViews: () => void;
  activateView: (id: string) => void;
  activateViewByName: (name: string) => boolean;
  createView: (name?: string) => void;
  renameView: (id: string, name: string) => void;
  deleteView: (id: string) => void;
  /** Sätter vyns streamfilter; tom lista betyder ingen data. */
  setViewStreams: (id: string, streams: string[]) => void;
}

export const useAppStore = create<AppState>()(
  persist(
    (set, get) => {
      const flashStatus = (message: string | null, clearAfterMs?: number) => {
        if (statusTimer !== undefined) {
          clearTimeout(statusTimer);
          statusTimer = undefined;
        }
        set({ statusMessage: message });
        if (message !== null && clearAfterMs !== undefined) {
          statusTimer = setTimeout(() => {
            statusTimer = undefined;
            set({ statusMessage: null });
          }, clearAfterMs);
        }
      };

      return {
        atoms: [],
        layers: [],
        calendar: { columnUnit: 'week' },
        centerTime: viewportStore.getSnapshot().centerTime,
        camera: viewportStore.getSnapshot().camera,
        selectedAtom: null,
        eventDraft: null,
        cellSelection: null,
        views: [],
        activeViewId: '',
        editMode: false,
        culling: DEFAULT_CULLING,
        streamsSeeded: false,
        isSyncing: false,
        statusMessage: null,

        initialize: async () => {
          try {
            get().ensureViews();
            const state = get();
            const activeView = state.views.find((v) => v.id === state.activeViewId);
            if (activeView) {
              const nextCamera = { zoom: activeView.zoom || 1 };
              const focus = focusCenterTime(activeView);
              viewportStore.patch({
                camera: nextCamera,
                ...(focus !== null ? { centerTime: focus } : {}),
              });
              set({
                camera: nextCamera,
                ...(focus !== null ? { centerTime: focus } : {}),
              });
            }

            const kernel = getAppKernel();
            await kernel.atoms.init();
            await kernel.atoms.syncPartitions();
            await get().reloadAtoms();
          } catch (err) {
            flashStatus(errorMessage(err, 'Kunde inte initiera databasen'));
          }
        },

        reloadAtoms: async (options) => {
          const kernel = getAppKernel();
          if (options?.changedPaths && options.changedPaths.length > 0) {
            await kernel.atoms.syncPartitions(options.changedPaths);
          } else if (options?.sync) {
            await kernel.atoms.syncPartitions();
          }
          const atoms = await kernel.atoms.loadActiveAtoms();
          set((s) => {
            // Första gången data finns: tomma vyer får alla streams, så att appen inte
            // startar med ett tomt hjul. Efter det är tomt filter = ingen data.
            let views = s.views;
            let streamsSeeded = s.streamsSeeded;
            if (!streamsSeeded && s.views.length > 0 && atoms.length > 0) {
              const streams = allStreams(atoms);
              views = s.views.map((view) =>
                view.streams.length === 0 ? { ...view, streams } : view
              );
              streamsSeeded = true;
            }

            return {
              atoms,
              views,
              streamsSeeded,
              layers:
                s.layers.length === 0 && atoms.some((atom) => atom.id.startsWith('demo-'))
                  ? DEMO_LAYERS
                  : s.layers,
            };
          });
        },

        loadDemoData: async () => {
          try {
            await getAppKernel().atoms.seedDemoAtoms();
            await get().reloadAtoms();
            set((s) => ({
              layers:
                s.layers.length === 0 || s.layers.every((layer) => layer.id.startsWith('demo-'))
                  ? DEMO_LAYERS
                  : s.layers,
            }));
            flashStatus('Demodata inlagd (temperatur, intervall, mängder och betyg)', 2500);
            return true;
          } catch (err) {
            flashStatus(errorMessage(err, 'Kunde inte ladda demodata'));
            return false;
          }
        },

        setCamera: (camera) => {
          viewportStore.setCamera(camera);
          set({ camera });
        },

        setEditMode: (editMode) => set({ editMode }),

        setCulling: (culling) => set({ culling: Math.min(1, Math.max(0, culling)) }),

        setCalendar: (calendar) =>
          set((s) => {
            // Behåll färgkanalen när bara kalenderläget byts i menyn.
            const next: CalendarSpec = {
              ...s.calendar,
              ...calendar,
              color: calendar.color ?? s.calendar.color,
            };
            return {
              calendar: next,
              views: s.views.map((v) => (v.id === s.activeViewId ? { ...v, calendar: next } : v)),
            };
          }),

        setCenterTime: (centerTime) => {
          viewportStore.setCenterTime(centerTime);
          set({ centerTime });
        },

        resetCamera: () => {
          const centerTime = Date.now();
          const camera = { zoom: 1 };
          viewportStore.patch({ centerTime, camera, isMoving: false });
          set({ centerTime, camera });
        },

        applyViewSpec: (spec) =>
          set((s) => {
            const live = viewportStore.getSnapshot();
            const patch = computeViewSpecUpdate(
              { ...s, camera: live.camera, centerTime: live.centerTime },
              spec
            );
            if (patch.camera !== undefined || patch.centerTime !== undefined) {
              viewportStore.patch({
                ...(patch.camera !== undefined ? { camera: patch.camera } : {}),
                ...(patch.centerTime !== undefined ? { centerTime: patch.centerTime } : {}),
                isMoving: false,
              });
            }
            return patch;
          }),

        selectAtom: (atom) => set({ selectedAtom: atom, cellSelection: null }),

        openEventDraft: (startMs, endMs) =>
          set({
            eventDraft: { startMs, endMs },
            selectedAtom: null,
            cellSelection: null,
          }),

        openEventEdit: (atom) => {
          const startMs = Date.parse(atom.start);
          if (!Number.isFinite(startMs)) return;
          const parsedEnd = atom.end ? Date.parse(atom.end) : Number.NaN;
          set({
            eventDraft: {
              startMs,
              endMs:
                Number.isFinite(parsedEnd) && parsedEnd > startMs
                  ? parsedEnd
                  : startMs + MS_PER_HOUR,
              atom,
            },
            selectedAtom: atom,
            cellSelection: null,
          });
        },

        closeEventDraft: () => set({ eventDraft: null }),

        openCellSelection: (atoms, startMs, endMs) =>
          set({
            cellSelection: { atoms, startMs, endMs },
            selectedAtom: null,
            eventDraft: null,
          }),

        closeCellSelection: () => set({ cellSelection: null }),

        triggerSync: async () => {
          if (statusTimer !== undefined) {
            clearTimeout(statusTimer);
            statusTimer = undefined;
          }
          set({ isSyncing: true, statusMessage: 'Synkar med GitHub...' });
          try {
            const { syncedPaths, pulledPaths, pushedPaths } = await getAppKernel().sync.sync();
            await get().reloadAtoms();
            set({ isSyncing: false });
            if (syncedPaths.length > 0) {
              const details: string[] = [];
              if (pulledPaths.length > 0) details.push(`${pulledPaths.length} hämtade`);
              if (pushedPaths.length > 0) details.push(`${pushedPaths.length} uppladdade`);
              flashStatus(
                details.length > 0
                  ? `Synkade ${syncedPaths.length} fil(er) (${details.join(', ')})`
                  : `Synkade ${syncedPaths.length} fil(er)`,
                3500
              );
            } else {
              flashStatus('Allt är uppdaterat', 2500);
            }
          } catch (err) {
            set({ isSyncing: false });
            flashStatus(errorMessage(err, 'Synk misslyckades'));
          }
        },

        ensureViews: () =>
          set((s) => {
            if (s.views.length > 0) return {};
            const liveZoom = viewportStore.getSnapshot().camera.zoom;
            const view: AppView = {
              id: createViewId(),
              name: 'Översikt',
              streams: s.atoms.length > 0 ? allStreams(s.atoms) : [],
              layers: s.layers,
              calendar: s.calendar,
              zoom: liveZoom,
            };
            return {
              views: [view],
              activeViewId: view.id,
              streamsSeeded: s.atoms.length > 0 || s.streamsSeeded,
            };
          }),

        activateView: (id) =>
          set((s) => {
            if (id === s.activeViewId) return {};
            const target = s.views.find((v) => v.id === id);
            if (!target) return {};

            const live = viewportStore.getSnapshot();
            // Spara zoom och graf för vyn vi lämnar, så att de följer med tillbaka.
            const views = s.views.map((v) =>
              v.id === s.activeViewId
                ? {
                    ...v,
                    layers: s.layers,
                    calendar: s.calendar,
                    zoom: live.camera.zoom,
                  }
                : v
            );
            const center = focusCenterTime(target) ?? live.centerTime;
            const nextCamera = { zoom: target.zoom };
            viewportStore.patch({ camera: nextCamera, centerTime: center, isMoving: false });

            return {
              views,
              activeViewId: target.id,
              layers: target.layers,
              calendar: target.calendar,
              camera: nextCamera,
              centerTime: center,
            };
          }),

        activateViewByName: (name) => {
          const view = get().views.find(
            (v) => v.name.trim().toLowerCase() === name.trim().toLowerCase()
          );
          if (!view) return false;
          get().activateView(view.id);
          return true;
        },

        createView: (name) =>
          set((s) => {
            const liveZoom = viewportStore.getSnapshot().camera.zoom;
            const active = s.views.find((v) => v.id === s.activeViewId);
            const view: AppView = {
              id: createViewId(),
              name: name?.trim() || `Vy ${s.views.length + 1}`,
              streams: active?.streams ?? collectViewStreams([], s.layers),
              layers: s.layers,
              calendar: s.calendar,
              zoom: liveZoom,
            };
            const views = s.views.map((v) =>
              v.id === s.activeViewId
                ? {
                    ...v,
                    layers: s.layers,
                    calendar: s.calendar,
                    zoom: liveZoom,
                  }
                : v
            );
            return { views: [...views, view], activeViewId: view.id };
          }),

        renameView: (id, name) =>
          set((s) => ({
            views: s.views.map((v) => (v.id === id ? { ...v, name: name.trim() || v.name } : v)),
          })),

        setViewStreams: (id, streams) =>
          set((s) => ({
            views: s.views.map((v) =>
              v.id === id ? { ...v, streams: [...new Set(streams.filter(Boolean))] } : v
            ),
          })),

        deleteView: (id) =>
          set((s) => {
            if (s.views.length <= 1) return {};
            const views = s.views.filter((v) => v.id !== id);
            if (views.length === s.views.length) return {};
            if (id !== s.activeViewId) return { views };

            const next = views[0];
            const live = viewportStore.getSnapshot();
            const center = focusCenterTime(next) ?? live.centerTime;
            const nextCamera = { zoom: next.zoom };
            viewportStore.patch({ camera: nextCamera, centerTime: center, isMoving: false });

            return {
              views,
              activeViewId: next.id,
              layers: next.layers,
              calendar: next.calendar,
              camera: nextCamera,
              centerTime: center,
            };
          }),
      };
    },
    {
      name: 'datakalender-view-v1',
      version: 1,
      storage: createJSONStorage(() => viewStorage),
      partialize: (state) => ({
        layers: state.layers,
        calendar: state.calendar,
        views: state.views,
        activeViewId: state.activeViewId,
        streamsSeeded: state.streamsSeeded,
        culling: state.culling,
      }),
    }
  )
);

function createViewId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `view-${Date.now().toString(36)}`;
}

const NO_STREAMS: string[] = [];

/** Poster som den aktiva vyn visar: vyns streams. Ett tomt filter visar ingen data. */
export function useVisibleAtoms(): Atom[] {
  const atoms = useAppStore((s) => s.atoms);
  const streams = useAppStore(
    (s) => s.views.find((view) => view.id === s.activeViewId)?.streams ?? NO_STREAMS
  );
  return useMemo(() => filterAtomsForStreams(atoms, streams), [atoms, streams]);
}

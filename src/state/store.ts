import { create } from 'zustand';
import { useMemo } from 'react';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { StateStorage } from 'zustand/middleware';
import { Atom, AppView, CalendarSpec, GogLayer, ViewSpec } from '../core/schema';
import { MS_PER_HOUR } from '../core/datetime';
import { initDb, loadActiveAtoms, refreshDb } from '../core/db';
import type { CellSelection, EventDraft } from '../core/eventDraft';
import { seedDemoAtoms, syncWithGithub } from '../core/storage';
import { WheelCamera } from '../viz/projection';
import {
  collectViewStreams,
  allStreams,
  filterAtomsForStreams,
  focusCenterTime,
} from '../core/viewContext';

const DEMO_LAYERS: GogLayer[] = [
  {
    id: 'demo-temperatur',
    mark: 'area',
    stream: 'temperatur',
    metric: 'temp',
    color: '#38bdf8',
    yTrack: 0,
  },
  {
    id: 'demo-fokus',
    mark: 'interval',
    stream: 'fokus',
    metric: 'minuter',
    color: '#a3e635',
    yTrack: 1,
  },
  {
    id: 'demo-traning',
    mark: 'line',
    stream: 'träning',
    metric: 'kalorier',
    color: '#fb923c',
    yTrack: 2,
  },
  {
    id: 'demo-humor',
    mark: 'point',
    stream: 'humör',
    metric: 'score',
    color: '#c084fc',
    yTrack: 3,
  },
  {
    id: 'demo-mote',
    mark: 'rule',
    stream: 'möte',
    color: '#f472b6',
    yTrack: 4,
  },
];

let lastPersistedView = '';

const viewStorage: StateStorage = {
  getItem: (name) => {
    if (typeof localStorage === 'undefined') return null;
    try {
      const value = localStorage.getItem(name);
      lastPersistedView = value ?? '';
      return value;
    } catch {
      return null;
    }
  },
  setItem: (name, value) => {
    if (typeof localStorage === 'undefined' || value === lastPersistedView) return;
    lastPersistedView = value;
    try {
      localStorage.setItem(name, value);
    } catch {
      // Ignorera otillgänglig lagring
    }
  },
  removeItem: (name) => {
    if (typeof localStorage === 'undefined') return;
    lastPersistedView = '';
    try {
      localStorage.removeItem(name);
    } catch {
      // Ignorera otillgänglig lagring
    }
  },
};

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
  /** Sant när den första vyn fått sina streams från datan. */
  streamsSeeded: boolean;
  isSyncing: boolean;
  statusMessage: string | null;

  initialize: () => Promise<void>;
  reloadAtoms: () => Promise<void>;
  loadDemoData: () => Promise<boolean>;
  setCamera: (camera: WheelCamera) => void;
  setCalendar: (calendar: CalendarSpec) => void;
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
  /** Sätter vyns streamfilter; tom lista betyder all data. */
  setViewStreams: (id: string, streams: string[]) => void;
}

export const useAppStore = create<AppState>()(
  persist(
    (set, get) => ({
      atoms: [],
      layers: [],
      calendar: { columnUnit: 'week' },
      centerTime: Date.now(),
      camera: { zoom: 1 },
      selectedAtom: null,
      eventDraft: null,
      cellSelection: null,
      views: [],
      activeViewId: '',
      streamsSeeded: false,
      isSyncing: false,
      statusMessage: null,

      initialize: async () => {
        try {
          get().ensureViews();
          await initDb();
          await get().reloadAtoms();
        } catch (err) {
          set({
            statusMessage: err instanceof Error ? err.message : 'Kunde inte initiera databasen',
          });
        }
      },

      reloadAtoms: async () => {
        await refreshDb();
        const atoms = await loadActiveAtoms();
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
          await seedDemoAtoms();
          await get().reloadAtoms();
          set((s) => ({
            statusMessage: 'Demodata inlagd (temperatur, intervall, mängder och betyg)',
            layers:
              s.layers.length === 0 || s.layers.every((layer) => layer.id.startsWith('demo-'))
                ? DEMO_LAYERS
                : s.layers,
          }));
          setTimeout(() => set({ statusMessage: null }), 2500);
          return true;
        } catch (err) {
          set({
            statusMessage: err instanceof Error ? err.message : 'Kunde inte ladda demodata',
          });
          return false;
        }
      },

      setCamera: (camera) => set({ camera }),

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

      setCenterTime: (centerTime) => set({ centerTime }),

      resetCamera: () =>
        set({
          centerTime: Date.now(),
          camera: { zoom: 1 },
        }),

      applyViewSpec: (spec) =>
        set((s) => {
          const wheel = spec.wheel;
          let nextCenter = s.centerTime;
          let nextCamera = s.camera;

          if (wheel?.focusStart) {
            const t0 = new Date(wheel.focusStart).getTime();
            const t1 = wheel.focusEnd ? new Date(wheel.focusEnd).getTime() : t0;
            if (!Number.isNaN(t0)) {
              nextCenter = !Number.isNaN(t1) && t1 > t0 ? (t0 + t1) * 0.5 : t0;
              nextCamera = {
                zoom: wheel.zoom ?? 3.4,
              };
            }
          } else if (wheel?.zoom) {
            nextCamera = { zoom: wheel.zoom };
          }

          const layers = wheel?.tracks ?? s.layers;
          // Kalenderpatchen ändrar bara det den anger; color: null rensar färgkanalen.
          const calendarPatch = wheel?.calendar;
          const calendar: CalendarSpec = calendarPatch
            ? {
                ...s.calendar,
                ...(calendarPatch.columnUnit ? { columnUnit: calendarPatch.columnUnit } : {}),
                ...(calendarPatch.span !== undefined ? { span: calendarPatch.span } : {}),
                ...(calendarPatch.unrollStart !== undefined
                  ? { unrollStart: calendarPatch.unrollStart }
                  : {}),
                ...(calendarPatch.unrollEnd !== undefined
                  ? { unrollEnd: calendarPatch.unrollEnd }
                  : {}),
                ...(calendarPatch.breakAngle !== undefined
                  ? { breakAngle: calendarPatch.breakAngle }
                  : {}),
                ...(calendarPatch.breakAngleByZoom !== undefined
                  ? { breakAngleByZoom: calendarPatch.breakAngleByZoom }
                  : {}),
                ...(calendarPatch.cameraAngleByZoom !== undefined
                  ? { cameraAngleByZoom: calendarPatch.cameraAngleByZoom }
                  : {}),
                color:
                  calendarPatch.color === null
                    ? undefined
                    : (calendarPatch.color ?? s.calendar.color),
              }
            : s.calendar;

          // Skriv igenom till den aktiva vyn, så att den behåller sina lager,
          // sin datakontext och sin graf när man växlar bort och tillbaka.
          const views = s.views.map((view) => {
            if (view.id !== s.activeViewId) return view;
            // Anges streams explicit ersätter de vyns datakontext; annars ärvs den
            // och lagrens streams läggs till.
            // null betyder "behåll vyns streams", inte "töm filtret".
            const providedStreams = spec.streams ?? undefined;
            const streams = collectViewStreams(
              providedStreams !== undefined ? [] : view.streams,
              layers,
              providedStreams ?? []
            );
            return {
              ...view,
              layers,
              calendar,
              zoom: nextCamera.zoom,
              focusStart: wheel?.focusStart ?? view.focusStart,
              focusEnd: wheel?.focusEnd ?? view.focusEnd,
              streams,
            };
          });

          return {
            centerTime: nextCenter,
            camera: nextCamera,
            layers,
            calendar,
            views,
          };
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
              Number.isFinite(parsedEnd) && parsedEnd > startMs ? parsedEnd : startMs + MS_PER_HOUR,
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
        set({ isSyncing: true, statusMessage: 'Synkar med GitHub...' });
        try {
          const { syncedPaths } = await syncWithGithub();
          await get().reloadAtoms();
          set({
            isSyncing: false,
            statusMessage:
              syncedPaths.length > 0
                ? `Synkade ${syncedPaths.length} fil(er)`
                : 'Allt är uppdaterat',
          });
        } catch (err) {
          set({
            isSyncing: false,
            statusMessage: err instanceof Error ? err.message : 'Synk misslyckades',
          });
        }
      },

      ensureViews: () =>
        set((s) => {
          if (s.views.length > 0) return {};
          const view: AppView = {
            id: createViewId(),
            name: 'Översikt',
            streams: s.atoms.length > 0 ? allStreams(s.atoms) : [],
            layers: s.layers,
            calendar: s.calendar,
            zoom: s.camera.zoom,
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

          // Spara zoom och graf för vyn vi lämnar, så att de följer med tillbaka.
          const views = s.views.map((v) =>
            v.id === s.activeViewId
              ? {
                  ...v,
                  layers: s.layers,
                  calendar: s.calendar,
                  zoom: s.camera.zoom,
                }
              : v
          );
          const center = focusCenterTime(target);

          return {
            views,
            activeViewId: target.id,
            layers: target.layers,
            calendar: target.calendar,
            camera: { zoom: target.zoom },
            centerTime: center ?? s.centerTime,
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
          const active = s.views.find((v) => v.id === s.activeViewId);
          const view: AppView = {
            id: createViewId(),
            name: name?.trim() || `Vy ${s.views.length + 1}`,
            streams: active?.streams ?? collectViewStreams([], s.layers),
            layers: s.layers,
            calendar: s.calendar,
            zoom: s.camera.zoom,
          };
          const views = s.views.map((v) =>
            v.id === s.activeViewId
              ? {
                  ...v,
                  layers: s.layers,
                  calendar: s.calendar,
                  zoom: s.camera.zoom,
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
          const center = focusCenterTime(next);
          return {
            views,
            activeViewId: next.id,
            layers: next.layers,
            calendar: next.calendar,
            camera: { zoom: next.zoom },
            centerTime: center ?? s.centerTime,
          };
        }),
    }),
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

/** Poster som den aktiva vyn visar — vyns streams, eller all data när vyn är oskopad. */
export function useVisibleAtoms(): Atom[] {
  const atoms = useAppStore((s) => s.atoms);
  const streams = useAppStore(
    (s) => s.views.find((view) => view.id === s.activeViewId)?.streams ?? NO_STREAMS
  );
  return useMemo(() => filterAtomsForStreams(atoms, streams), [atoms, streams]);
}

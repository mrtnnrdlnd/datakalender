import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { StateStorage } from 'zustand/middleware';
import { Atom, CalendarSpec, GogLayer, PlotSpec, ViewSpec } from '../core/schema';
import { initDb, loadActiveAtoms, refreshDb } from '../core/db';
import { seedDemoAtoms, syncWithGithub } from '../core/storage';
import { WheelCamera } from '../viz/projection';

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
  activePlotSpec: PlotSpec | null;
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
  triggerSync: () => Promise<void>;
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
  activePlotSpec: null,
  isSyncing: false,
  statusMessage: null,

  initialize: async () => {
    try {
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
    set((s) => ({
      atoms,
      layers:
        s.layers.length === 0 && atoms.some((atom) => atom.id.startsWith('demo-'))
          ? DEMO_LAYERS
          : s.layers,
    }));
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

  setCalendar: (calendar) => set({ calendar }),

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

      return {
        centerTime: nextCenter,
        camera: nextCamera,
        layers: wheel?.tracks ?? s.layers,
        calendar: wheel?.calendar ?? s.calendar,
        activePlotSpec: spec.plot ?? s.activePlotSpec,
      };
    }),

  selectAtom: (atom) => set({ selectedAtom: atom }),

  triggerSync: async () => {
    set({ isSyncing: true, statusMessage: 'Synkar med GitHub...' });
    try {
      const { syncedPaths } = await syncWithGithub();
      await get().reloadAtoms();
      set({
        isSyncing: false,
        statusMessage:
          syncedPaths.length > 0 ? `Synkade ${syncedPaths.length} fil(er)` : 'Allt är uppdaterat',
      });
    } catch (err) {
      set({
        isSyncing: false,
        statusMessage: err instanceof Error ? err.message : 'Synk misslyckades',
      });
    }
  },
    }),
    {
      name: 'datakalender-view-v1',
      version: 1,
      storage: createJSONStorage(() => viewStorage),
      partialize: (state) => ({ layers: state.layers, calendar: state.calendar }),
    }
  )
);

import { create } from 'zustand';
import type { CoreMessage } from 'ai';
import {
  EMPTY_DB_STATE,
  type DuckDbCatalogState,
} from '../core/db/duckdb.protocol';
import { getDuckDbClient } from '../core/db/duckdb.client';
import {
  buildEventWindowQuery,
  MAX_EVENT_LIMIT,
  metricValue,
  parseEventWindowRow,
  rowToCalendarEvent,
} from '../core/db/queries';
import { colorForCategory, type PaletteId } from '../core/palette';
import {
  commitMutation,
  exportAllJsonl,
  defaultTimeZone,
  planCreateEvents,
  planDeleteEvents,
  planInsertRecords,
  planUpdateEvents,
  readAllEvents,
  type CalendarMutationPlan,
  type MutationKind,
} from '../core/storage/events.repository';
import {
  parseJsonl,
  type CalendarEvent,
  type NewEventInput,
} from '../core/schema/event.schema';
import { createDemoEvents, isDemoEvent } from '../core/demo';
import {
  DEFAULT_GRAPH_CONFIG,
  graphConfigWithPatch,
  type GraphConfig,
  type GraphConfigPatch,
} from '../core/schema/graph.schema';
import { loadGraphConfig, saveGraphConfig } from './graphConfig.storage';
import {
  buildWeatherEvents,
  fetchDailyWeather,
  WEATHER_SOURCE_TAG,
  type WeatherLocation,
} from '../core/import/weather';
import { DAY_MS, dateInputValue, formatRangeLabel, resolvedTimeZone } from '../core/time';
import {
  SCENE_OVERSCAN_DAYS,
  YEAR_DAYS,
  clampPeriodDays,
  clampPixelsPerDay,
  computeProjection,
  defaultPixelsPerDay,
  maxFlatPixelsPerDay,
  pixelsPerDayForDays,
  wheelGeometry,
  windowDaysFor,
} from '../viz/gog/projection';
import {
  DEFAULT_SETTINGS,
  getSecret,
  loadSettings,
  secretPresence,
  type AppSettings,
  type GitHubSettings,
  type SecretId,
} from '../core/storage/keystore';
import { syncGitHub } from '../core/sync/github.sync';
import { createLanguageModel } from '../agent/providers';
import { createAgentTools } from '../agent/tools';
import { friendlyAgentError, runAgent } from '../agent/agent';

const DATA_LIMIT = MAX_EVENT_LIMIT;
const CHAT_HISTORY_LIMIT = 12;
const DEFAULT_VIEWPORT: Viewport = { width: 1280, height: 800 };
/** Cache three years on each side; the visible window is at most one year. */
const DATA_RANGE_DAYS = 1095;

export const EVENT_CACHE_LIMIT = DATA_LIMIT;

export type ZoomPreset = 'year' | 'quarter' | 'month' | 'week';

export interface Viewport {
  width: number;
  height: number;
}

export interface TimeWindow {
  from: string;
  to: string;
}

export interface TimelineEvent {
  id: string;
  title: string;
  category: string;
  color: string;
  startMs: number;
  endMs: number | null;
  value: number;
  hasMetric: boolean;
  metrics: Record<string, number>;
  tags: string[];
  timezone: string;
  durationMinutes: number | null;
}

export interface TimelineCategory {
  name: string;
  color: string;
  count: number;
}

export type ChatRole = 'user' | 'assistant';

export interface ChatToolCallView {
  toolCallId: string;
  name: string;
  input: unknown;
  output?: unknown;
  status: 'running' | 'done' | 'error';
}

export interface ChatMessage {
  id: string;
  role: ChatRole;
  content: string;
  createdAt: string;
  toolCalls: ChatToolCallView[];
  streaming?: boolean;
  error?: boolean;
}

export type PendingMutationStatus = 'pending' | 'applying' | 'applied' | 'cancelled' | 'failed';

export interface PendingMutation {
  id: string;
  kind: MutationKind;
  title: string;
  lines: string[];
  notes: string[];
  affected: number;
  plan: CalendarMutationPlan;
  status: PendingMutationStatus;
  error?: string;
  createdAt: string;
}

export interface SyncState {
  status: 'idle' | 'syncing' | 'ok' | 'error';
  message: string | null;
  lastSyncAt: string | null;
}

export interface ToastMessage {
  id: string;
  kind: 'success' | 'error' | 'info';
  message: string;
}

interface CalendarStore {
  initialized: boolean;
  initializing: boolean;
  initError: string | null;

  dbState: DuckDbCatalogState;
  window: TimeWindow;
  calendarRange: TimeWindow;
  calendarEvents: CalendarEvent[];
  calendarLoading: boolean;
  calendarTruncated: boolean;
  metricKey: string;
  categoryFilters: string[];
  centerMs: number;
  pixelsPerDay: number;
  /** Calendar period length in days (1–10). */
  periodDays: number;
  bend: number;
  visibleDays: number;
  viewport: Viewport;

  windowEvents: CalendarEvent[];
  timelineEvents: TimelineEvent[];
  sceneEvents: TimelineEvent[];
  categories: TimelineCategory[];
  metricKeys: string[];
  maxMetricValue: number;
  minMetricValue: number;
  windowMetricTotal: number;
  refreshing: boolean;

  graphConfig: GraphConfig;

  selectedEventIds: string[];
  multiSelect: boolean;

  settings: AppSettings;
  secretPresence: Record<SecretId, boolean>;
  settingsOpen: boolean;
  graphOpen: boolean;

  sync: SyncState;
  demoLoading: boolean;
  exportLoading: boolean;
  dataBusy: boolean;
  weatherLoading: boolean;

  eventFormOpen: boolean;
  eventFormEventId: string | null;
  eventSaving: boolean;

  pendingMutations: PendingMutation[];

  chatOpen: boolean;
  chatBusy: boolean;
  chatDraft: string;
  chatMessages: ChatMessage[];

  toasts: ToastMessage[];

  initialize: () => Promise<void>;
  retryInitialize: () => Promise<void>;
  loadCalendarData: (range?: TimeWindow) => Promise<void>;
  deriveTimeline: () => void;
  setViewport: (width: number, height: number) => void;
  setView: (next: { centerMs?: number; pixelsPerDay?: number }) => void;
  setPeriodDays: (days: number) => void;
  panDays: (days: number) => void;
  zoomBy: (factor: number) => void;
  zoomToDays: (days: number) => void;
  zoomToWheel: () => void;
  resetZoom: () => void;
  goToToday: () => void;
  jumpToDate: (value: string) => void;
  refreshCatalogAndTimeline: () => Promise<void>;
  setMetricKey: (metric: string) => void;
  setCategoryFilters: (categories: string[]) => void;
  toggleCategoryFilter: (category: string) => void;
  updateGraphConfig: (patch: GraphConfigPatch) => GraphConfig;
  resetGraphConfig: () => void;
  setSelectedEventIds: (ids: string[]) => void;
  selectEvent: (id: string | null, additive?: boolean) => void;
  toggleEvents: (ids: readonly string[]) => void;
  selectAllVisibleEvents: () => void;
  clearEventSelection: () => void;
  setMultiSelect: (enabled: boolean) => void;
  getSelectedEvent: () => CalendarEvent | null;
  getSelectedEvents: () => CalendarEvent[];
  focusView: (target: {
    from?: string;
    to?: string;
    category?: string;
    categories?: string[];
    metric?: string;
    zoom?: ZoomPreset;
  }) => { ok: true; message: string } | { error: string };

  stageMutation: (plan: CalendarMutationPlan) => { token: string };
  confirmMutation: (id: string) => Promise<void>;
  cancelMutation: (id: string) => void;
  deleteEvent: (id: string) => Promise<void>;
  deleteEvents: (ids: string[]) => Promise<void>;
  openEventForm: (eventId?: string | null) => void;
  closeEventForm: () => void;
  saveEvent: (input: NewEventInput, eventId?: string | null) => Promise<boolean>;
  removeDemoData: () => Promise<void>;
  deleteAllEvents: () => Promise<void>;
  importWeather: (location: WeatherLocation, from: string, to: string) => Promise<boolean>;
  removeWeatherData: () => Promise<void>;
  importJsonl: (text: string) => Promise<void>;
  loadDemoData: () => Promise<void>;
  exportData: () => Promise<void>;

  openSettings: (open: boolean) => void;
  setSettings: (settings: AppSettings) => void;
  openGraphSettings: (open: boolean) => void;
  refreshSecretPresence: () => Promise<void>;
  runSync: (message?: string) => Promise<void>;

  toggleChat: (open?: boolean) => void;
  setChatDraft: (text: string) => void;
  sendChatMessage: (text: string) => Promise<void>;

  addToast: (kind: ToastMessage['kind'], message: string) => void;
  dismissToast: (id: string) => void;
}

let calendarLoadChain: Promise<void> | null = null;
let queuedCalendarRange: TimeWindow | null = null;
let chatGeneration = 0;

/** Keep each DuckDB result small; large Arrow results are fragile in Wasm. */
const EVENT_PAGE_SIZE = 750;

async function fetchEventsForRange(range: TimeWindow, limit = DATA_LIMIT): Promise<CalendarEvent[]> {
  const db = getDuckDbClient();
  const events: CalendarEvent[] = [];

  for (let offset = 0; offset < limit; offset += EVENT_PAGE_SIZE) {
    const pageSize = Math.min(EVENT_PAGE_SIZE, limit - offset);
    const rows = await db.queryRows(
      buildEventWindowQuery({ ...range, limit: pageSize, offset }),
    );
    if (rows.length === 0) break;
    for (const row of rows) {
      const parsedRow = parseEventWindowRow(row);
      if (!parsedRow) continue;
      try {
        events.push(rowToCalendarEvent(parsedRow));
      } catch {
        // Skip malformed rows; the worker already validated the snapshot.
      }
    }
    if (rows.length < pageSize) break;
  }

  return events;
}

function eventsInWindow(
  events: readonly CalendarEvent[],
  window: TimeWindow,
): CalendarEvent[] {
  const from = Date.parse(window.from);
  const to = Date.parse(window.to);
  return events.filter((event) => {
    const start = Date.parse(event.start);
    return !event.deleted && start >= from && start < to;
  });
}

function dataRangeAround(centerMs: number): TimeWindow {
  return {
    from: new Date(centerMs - DATA_RANGE_DAYS * DAY_MS).toISOString(),
    to: new Date(centerMs + DATA_RANGE_DAYS * DAY_MS).toISOString(),
  };
}

interface ViewState {
  centerMs: number;
  pixelsPerDay: number;
  periodDays: number;
  bend: number;
  visibleDays: number;
  window: TimeWindow;
}

function computeViewState(
  centerMs: number,
  pixelsPerDay: number,
  viewport: Viewport,
  periodDays: number,
): ViewState {
  const width = Math.max(viewport.width, 1);
  const height = Math.max(viewport.height, 1);
  const period = clampPeriodDays(periodDays);
  const geometry = wheelGeometry(width, height);
  const scale = clampPixelsPerDay(
    pixelsPerDay,
    geometry.wheelPixelsPerDay,
    maxFlatPixelsPerDay(height, period),
  );
  const frame = computeProjection({
    width,
    height,
    centerMs,
    pixelsPerDay: scale,
    periodDays: period,
  });
  const days = Math.max(1, windowDaysFor(frame));
  return {
    centerMs,
    pixelsPerDay: scale,
    periodDays: period,
    bend: frame.k,
    visibleDays: days,
    window: {
      from: new Date(centerMs - (days * DAY_MS) / 2).toISOString(),
      to: new Date(centerMs + (days * DAY_MS) / 2).toISOString(),
    },
  };
}

let cachedTimelineSource: readonly CalendarEvent[] | null = null;
let cachedTimelineMetric = '';
let cachedTimelinePalette: PaletteId = 'default';
let cachedTimeline: TimelineEvent[] = [];

/** Maps calendar events once per data/metric/palette change, not on every pan frame. */
function mapTimelineEvents(
  events: readonly CalendarEvent[],
  metricKey: string,
  palette: PaletteId,
): TimelineEvent[] {
  if (
    cachedTimelineSource === events &&
    cachedTimelineMetric === metricKey &&
    cachedTimelinePalette === palette
  ) {
    return cachedTimeline;
  }
  const mapped = events
    .filter((event) => !event.deleted)
    .map((event): TimelineEvent => {
      const startMs = Date.parse(event.start);
      const endMs = event.end ? Date.parse(event.end) : null;
      const rawMetric = metricKey === 'count' ? 1 : metricValue(event.metrics, metricKey);
      return {
        id: event.id,
        title: event.title,
        category: event.category,
        color: colorForCategory(event.category, palette),
        startMs,
        endMs,
        value: rawMetric ?? 0,
        hasMetric: metricKey === 'count' || rawMetric !== null,
        metrics: event.metrics,
        tags: event.tags,
        timezone: event.timezone,
        durationMinutes:
          endMs !== null && endMs > startMs ? Math.round((endMs - startMs) / 60000) : null,
      };
    });
  cachedTimelineSource = events;
  cachedTimelineMetric = metricKey;
  cachedTimelinePalette = palette;
  cachedTimeline = mapped;
  return mapped;
}

function mergeCategories(
  timelineEvents: readonly TimelineEvent[],
  allCategories: readonly string[],
  previous: TimelineCategory[],
  palette: PaletteId,
): TimelineCategory[] {
  const counts = new Map<string, number>();
  for (const event of timelineEvents) {
    counts.set(event.category, (counts.get(event.category) ?? 0) + 1);
  }
  const names =
    allCategories.length > 0
      ? [...allCategories]
      : [...counts.keys()].sort((a, b) => a.localeCompare(b, 'sv'));
  const next = names.map((name) => ({
    name,
    color: colorForCategory(name, palette),
    count: counts.get(name) ?? 0,
  }));
  const unchanged =
    previous.length === next.length &&
    next.every((category, index) => {
      const old = previous[index];
      return (
        old !== undefined &&
        old.name === category.name &&
        old.count === category.count &&
        old.color === category.color
      );
    });
  return unchanged ? previous : next;
}

function buildCoreHistory(messages: readonly ChatMessage[]): CoreMessage[] {
  return messages
    .filter((message) => !message.error && message.content.trim() !== '')
    .slice(-CHAT_HISTORY_LIMIT)
    .map((message) => ({ role: message.role, content: message.content.trim() }));
}

function autoSyncTarget(settings: AppSettings, presence: Record<SecretId, boolean>): boolean {
  const github = settings.github;
  return Boolean(
    github.autoSync &&
      presence.github &&
      github.owner.trim() &&
      github.repo.trim(),
  );
}

function friendlyInitError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/OPFS|Origin Private File System/i.test(message)) {
    return 'Webbläsaren kan inte använda OPFS. Använd en aktuell Chrome, Edge, Firefox eller Safari över HTTPS/localhost.';
  }
  if (/worker|wasm|duckdb/i.test(message)) {
    return `DuckDB-Wasm kunde inte starta: ${message}. Kör via Vite-servern så att COOP/COEP-huvuden finns.`;
  }
  return `Kunde inte starta datalagret: ${message}`;
}

function friendlySyncError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/401|bad credentials|unauthorized/i.test(message)) {
    return 'GitHub avvisade token. Kontrollera PAT och att den har rätt repo-behörighet.';
  }
  if (/404|not found/i.test(message)) {
    return 'Hittade inte repot eller grenen. Kontrollera ägare, repo, branch och path-prefix.';
  }
  if (/403|rate limit|secondary rate/i.test(message)) {
    return 'GitHub svarade 403/rate limit. Vänta en stund eller kontrollera token-scope.';
  }
  if (/cors|failed to fetch|network/i.test(message)) {
    return 'Kunde inte nå GitHub. Kontrollera nätverket och CORS-inställningar.';
  }
  return `GitHub-synken misslyckades: ${message}`;
}

export const useStore = create<CalendarStore>((set, get) => {
  const initialCenter = Date.now();
  const initialView = computeViewState(
    initialCenter,
    defaultPixelsPerDay(DEFAULT_VIEWPORT.width, DEFAULT_VIEWPORT.height, 7),
    DEFAULT_VIEWPORT,
    7,
  );
  const initialRange = dataRangeAround(initialCenter);
  let viewportInitialized = false;

  const applyView = (centerMs: number, pixelsPerDay: number): void => {
    const state = get();
    const view = computeViewState(
      centerMs,
      pixelsPerDay,
      state.viewport,
      state.periodDays,
    );
    set(view);
    const fromMs = Date.parse(view.window.from);
    const toMs = Date.parse(view.window.to);
    const covered =
      fromMs >= Date.parse(state.calendarRange.from) &&
      toMs <= Date.parse(state.calendarRange.to);
    if (covered) {
      get().deriveTimeline();
    } else if (!state.refreshing && !state.calendarLoading) {
      void get().loadCalendarData(dataRangeAround(view.centerMs));
    }
  };

  return {
    initialized: false,
    initializing: false,
    initError: null,

    dbState: { ...EMPTY_DB_STATE },
    window: initialView.window,
    calendarRange: initialRange,
    calendarEvents: [],
    calendarLoading: false,
    calendarTruncated: false,
    metricKey: 'count',
    categoryFilters: [],
    centerMs: initialView.centerMs,
    pixelsPerDay: initialView.pixelsPerDay,
    periodDays: initialView.periodDays,
    bend: initialView.bend,
    visibleDays: initialView.visibleDays,
    viewport: { ...DEFAULT_VIEWPORT },

    windowEvents: [],
    timelineEvents: [],
    sceneEvents: [],
    categories: [],
    metricKeys: [],
    maxMetricValue: 0,
    minMetricValue: 0,
    windowMetricTotal: 0,
    refreshing: false,

    graphConfig: DEFAULT_GRAPH_CONFIG,

    selectedEventIds: [],
    multiSelect: false,

    settings: DEFAULT_SETTINGS,
    secretPresence: { openai: false, anthropic: false, google: false, github: false },
    settingsOpen: false,
    graphOpen: false,

    sync: { status: 'idle', message: null, lastSyncAt: null },
    demoLoading: false,
    exportLoading: false,
    dataBusy: false,
    weatherLoading: false,

    eventFormOpen: false,
    eventFormEventId: null,
    eventSaving: false,

    pendingMutations: [],
    chatOpen: false,
    chatBusy: false,
    chatDraft: '',
    chatMessages: [],
    toasts: [],

    async initialize() {
      if (get().initializing || get().initialized) return;
      set({ initializing: true, initError: null });
      try {
        const [settings, presence, graphConfig] = await Promise.all([
          loadSettings(),
          secretPresence(),
          loadGraphConfig(),
        ]);
        const center = get().centerMs;
        const view = computeViewState(
          center,
          get().pixelsPerDay,
          get().viewport,
          get().periodDays,
        );
        const range = dataRangeAround(center);
        set({
          settings,
          secretPresence: presence,
          graphConfig,
          ...view,
          calendarRange: range,
          sync: { status: 'idle', message: null, lastSyncAt: null },
        });
        const db = getDuckDbClient();
        const dbState = await db.init();
        set({ dbState });
        set(
          computeViewState(
            get().centerMs,
            get().pixelsPerDay,
            get().viewport,
            get().periodDays,
          ),
        );
        await get().loadCalendarData(range);
        set({ initialized: true, initializing: false });
      } catch (error) {
        set({ initializing: false, initError: friendlyInitError(error) });
      }
    },

    async retryInitialize() {
      set({ initialized: false, initializing: false, initError: null });
      await get().initialize();
    },

    async loadCalendarData(range = get().calendarRange) {
      if (calendarLoadChain) {
        queuedCalendarRange = range;
        return calendarLoadChain;
      }

      const run = async (): Promise<void> => {
        set({ refreshing: true, calendarLoading: true });
        let next: TimeWindow | null = range;
        try {
          while (true) {
            if (!next) {
              // Give queued callers one microtask to register before finishing.
              await Promise.resolve();
              next = queuedCalendarRange;
              queuedCalendarRange = null;
              if (!next) break;
            }
            const requested = next;
            next = null;
            const events = await fetchEventsForRange(requested, DATA_LIMIT);
            set({
              calendarEvents: events,
              calendarRange: requested,
              calendarTruncated: events.length >= DATA_LIMIT,
            });
            get().deriveTimeline();

            const current = get();
            const from = Date.parse(current.window.from);
            const to = Date.parse(current.window.to);
            const covered =
              from >= Date.parse(current.calendarRange.from) &&
              to <= Date.parse(current.calendarRange.to);
            next = covered ? queuedCalendarRange : dataRangeAround(current.centerMs);
            queuedCalendarRange = null;
          }
        } catch (error) {
          queuedCalendarRange = null;
          get().addToast(
            'error',
            `Kunde inte läsa kalendern: ${error instanceof Error ? error.message : String(error)}`,
          );
        } finally {
          set({ refreshing: false, calendarLoading: false });
        }
      };

      calendarLoadChain = run();
      try {
        await calendarLoadChain;
      } finally {
        calendarLoadChain = null;
        if (queuedCalendarRange) {
          const nextRange = queuedCalendarRange;
          queuedCalendarRange = null;
          void get().loadCalendarData(nextRange);
        }
      }
    },

    deriveTimeline() {
      const state = get();
      const from = Date.parse(state.window.from);
      const to = Date.parse(state.window.to);
      const catalog = state.dbState;
      const nextMetric =
        state.metricKey !== 'count' && !catalog.metricKeys.includes(state.metricKey)
          ? 'count'
          : state.metricKey;
      const mapped = mapTimelineEvents(
        state.calendarEvents,
        nextMetric,
        state.graphConfig.palette,
      );
      const matchesCategory = (category: string): boolean =>
        state.categoryFilters.length === 0 || state.categoryFilters.includes(category);
      const timelineEvents = mapped.filter(
        (event) =>
          event.startMs >= from &&
          event.startMs < to &&
          matchesCategory(event.category),
      );
      const overscanDays = Math.max(
        0,
        Math.min(SCENE_OVERSCAN_DAYS, (YEAR_DAYS - state.visibleDays) / 2),
      );
      const sceneFrom = from - overscanDays * DAY_MS;
      const sceneTo = to + overscanDays * DAY_MS;
      const sceneEvents = mapped.filter(
        (event) =>
          event.startMs >= sceneFrom &&
          event.startMs < sceneTo &&
          matchesCategory(event.category),
      );
      const categories = mergeCategories(
        timelineEvents,
        catalog.categories,
        state.categories,
        state.graphConfig.palette,
      );
      let maxMetricValue = 0;
      let minMetricValue = 0;
      let windowMetricTotal = 0;
      for (const event of sceneEvents) {
        if (event.value > maxMetricValue) maxMetricValue = event.value;
        if (event.value < minMetricValue) minMetricValue = event.value;
      }
      for (const event of timelineEvents) {
        windowMetricTotal += event.value;
      }
      const selectedEventIds = state.selectedEventIds.filter((id) =>
        timelineEvents.some((event) => event.id === id),
      );
      set({
        windowEvents: eventsInWindow(state.calendarEvents, state.window).filter((event) =>
          matchesCategory(event.category),
        ),
        timelineEvents,
        sceneEvents,
        categories,
        maxMetricValue,
        minMetricValue,
        windowMetricTotal,
        metricKeys: catalog.metricKeys,
        dbState: catalog,
        metricKey: nextMetric,
        selectedEventIds,
      });
    },

    setViewport(width, height) {
      const next = {
        width: Math.max(1, Math.round(width)),
        height: Math.max(1, Math.round(height)),
      };
      const state = get();
      if (state.viewport.width === next.width && state.viewport.height === next.height) return;
      set({ viewport: next });
      if (!viewportInitialized) {
        viewportInitialized = true;
        get().setView({
          pixelsPerDay: defaultPixelsPerDay(next.width, next.height, get().periodDays),
        });
        return;
      }
      get().setView({});
    },

    setView(next) {
      const state = get();
      applyView(
        next.centerMs ?? state.centerMs,
        next.pixelsPerDay ?? state.pixelsPerDay,
      );
    },

    setPeriodDays(days) {
      const state = get();
      const next = clampPeriodDays(days);
      if (next === state.periodDays) return;
      set({ periodDays: next });
      get().setView({
        pixelsPerDay: defaultPixelsPerDay(
          state.viewport.width,
          state.viewport.height,
          next,
        ),
      });
    },

    panDays(days) {
      const state = get();
      get().setView({ centerMs: state.centerMs + days * DAY_MS });
    },

    zoomBy(factor) {
      const state = get();
      get().setView({ pixelsPerDay: state.pixelsPerDay * factor });
    },

    zoomToDays(days) {
      const state = get();
      const geometry = wheelGeometry(state.viewport.width, state.viewport.height);
      if (days >= 300) {
        get().setView({ pixelsPerDay: geometry.wheelPixelsPerDay });
        return;
      }
      get().setView({ pixelsPerDay: pixelsPerDayForDays(state.viewport.width, days) });
    },

    zoomToWheel() {
      const state = get();
      const geometry = wheelGeometry(state.viewport.width, state.viewport.height);
      get().setView({ pixelsPerDay: geometry.wheelPixelsPerDay });
    },

    resetZoom() {
      const state = get();
      get().setView({
        pixelsPerDay: defaultPixelsPerDay(
          state.viewport.width,
          state.viewport.height,
          state.periodDays,
        ),
      });
    },

    goToToday() {
      get().setView({ centerMs: Date.now() });
    },

    jumpToDate(value) {
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
      if (!match) return;
      const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12);
      if (Number.isNaN(date.getTime())) return;
      get().setView({ centerMs: date.getTime() });
    },

    async refreshCatalogAndTimeline() {
      const db = getDuckDbClient();
      const dbState = await db.refreshCatalog();
      set({ dbState });
      set(
        computeViewState(
          get().centerMs,
          get().pixelsPerDay,
          get().viewport,
          get().periodDays,
        ),
      );
      await get().loadCalendarData(get().calendarRange);
    },

    setMetricKey(metric) {
      if (metric !== 'count' && !get().metricKeys.includes(metric)) return;
      set({ metricKey: metric });
      get().deriveTimeline();
    },

    setCategoryFilters(categories) {
      const filters = [...new Set(categories.map((category) => category.trim()).filter(Boolean))];
      const selectedEventIds = get().selectedEventIds.filter((id) => {
        const event = get().calendarEvents.find((item) => item.id === id);
        return event ? filters.length === 0 || filters.includes(event.category) : false;
      });
      set({ categoryFilters: filters, selectedEventIds });
      get().deriveTimeline();
    },

    toggleCategoryFilter(category) {
      const current = get().categoryFilters;
      get().setCategoryFilters(
        current.includes(category)
          ? current.filter((item) => item !== category)
          : [...current, category],
      );
    },

    updateGraphConfig(patch) {
      const current = get().graphConfig;
      const next = graphConfigWithPatch(current, patch);
      set({ graphConfig: next });
      if (next.palette !== current.palette) get().deriveTimeline();
      void saveGraphConfig(next);
      return next;
    },

    resetGraphConfig() {
      const current = get().graphConfig;
      set({ graphConfig: DEFAULT_GRAPH_CONFIG });
      if (current.palette !== DEFAULT_GRAPH_CONFIG.palette) get().deriveTimeline();
      void saveGraphConfig(DEFAULT_GRAPH_CONFIG);
    },

    setSelectedEventIds(ids) {
      const selectable = new Set(get().sceneEvents.map((event) => event.id));
      set({
        selectedEventIds: [...new Set(ids)].filter((id) => selectable.has(id)),
      });
    },

    selectEvent(id, additive = false) {
      if (id === null) {
        if (!additive) set({ selectedEventIds: [] });
        return;
      }
      if (!get().sceneEvents.some((event) => event.id === id)) return;
      if (additive) {
        const current = get().selectedEventIds;
        set({
          selectedEventIds: current.includes(id)
            ? current.filter((item) => item !== id)
            : [...current, id],
        });
        return;
      }
      set({ selectedEventIds: [id] });
    },

    toggleEvents(ids) {
      const selectable = new Set(get().sceneEvents.map((event) => event.id));
      const selected = new Set(get().selectedEventIds);
      for (const id of ids) {
        if (!selectable.has(id)) continue;
        if (selected.has(id)) selected.delete(id);
        else selected.add(id);
      }
      set({ selectedEventIds: [...selected] });
    },

    clearEventSelection() {
      set({ selectedEventIds: [] });
    },

    selectAllVisibleEvents() {
      const ids = get().timelineEvents.map((event) => event.id);
      set({ selectedEventIds: ids });
      if (ids.length === 0) {
        get().addToast('info', 'Inga händelser att välja i vyn.');
      } else {
        get().addToast(
          'info',
          `${ids.length} ${ids.length === 1 ? 'händelse' : 'händelser'} valda i vyn.`,
        );
      }
    },

    setMultiSelect(enabled) {
      set({ multiSelect: enabled });
    },

    getSelectedEvent() {
      const id = get().selectedEventIds[0];
      if (!id) return null;
      return get().windowEvents.find((event) => event.id === id) ?? null;
    },

    getSelectedEvents() {
      const ids = new Set(get().selectedEventIds);
      return get().windowEvents.filter((event) => ids.has(event.id));
    },

    focusView(target) {
      const state = get();
      const catalog = state.dbState;
      if (
        target.metric &&
        target.metric !== 'count' &&
        !catalog.metricKeys.includes(target.metric)
      ) {
        return {
          error: `Mätvärdet "${target.metric}" finns inte. Tillgängliga: ${
            catalog.metricKeys.length > 0 ? catalog.metricKeys.join(', ') : '(inga)'
          }.`,
        };
      }
      const requestedCategories =
        target.categories !== undefined
          ? [...new Set(target.categories)]
          : target.category !== undefined
            ? target.category
              ? [target.category]
              : []
            : null;
      const missingCategory = requestedCategories?.find(
        (category) => !catalog.categories.includes(category),
      );
      if (missingCategory) {
        return {
          error: `Kategorin "${missingCategory}" finns inte. Tillgängliga: ${
            catalog.categories.length > 0 ? catalog.categories.join(', ') : '(inga)'
          }.`,
        };
      }

      let centerMs = state.centerMs;
      let pixelsPerDay = state.pixelsPerDay;
      const hasRange = Boolean(target.from && target.to);

      if (target.from || target.to) {
        const fromMs = target.from ? Date.parse(target.from) : Number.NaN;
        const toMs = target.to ? Date.parse(target.to) : Number.NaN;
        if (target.from && Number.isNaN(fromMs)) {
          return { error: 'Ogiltigt startdatum för vyn.' };
        }
        if (target.to && Number.isNaN(toMs)) {
          return { error: 'Ogiltigt slutdatum för vyn.' };
        }
        if (hasRange && fromMs >= toMs) {
          return { error: 'Start måste ligga före slut i tidsintervallet.' };
        }
        if (hasRange) {
          centerMs = (fromMs + toMs) / 2;
          pixelsPerDay = pixelsPerDayForDays(
            state.viewport.width,
            Math.max((toMs - fromMs) / DAY_MS, 1),
          );
        } else {
          centerMs = Number.isNaN(fromMs) ? toMs : fromMs;
        }
      }

      if (target.metric) get().setMetricKey(target.metric);
      if (requestedCategories !== null) get().setCategoryFilters(requestedCategories);

      if (target.zoom) {
        const geometry = wheelGeometry(state.viewport.width, state.viewport.height);
        const daysByPreset: Record<Exclude<ZoomPreset, 'year'>, number> = {
          quarter: 90,
          month: 31,
          week: 7,
        };
        pixelsPerDay =
          target.zoom === 'year'
            ? geometry.wheelPixelsPerDay
            : pixelsPerDayForDays(state.viewport.width, daysByPreset[target.zoom]);
      }

      get().setView({ centerMs, pixelsPerDay });
      const view = get();
      const bendText =
        view.bend > 0.98
          ? 'Årshjulet är slutet.'
          : `Böjning ${Math.round(view.bend * 100)} %.`;
      return {
        ok: true,
        message: `Vyn visar ${formatRangeLabel(view.window.from, view.window.to)}. ${bendText}${
          view.categoryFilters.length > 0
            ? `, kategorier ${view.categoryFilters.join(', ')}`
            : ''
        }${target.metric ? `, mätvärde ${target.metric}` : ''}.`,
      };
    },

    stageMutation(plan) {
      const duplicate = get().pendingMutations.find(
        (pending) =>
          pending.status === 'pending' &&
          pending.kind === plan.kind &&
          pending.title === plan.preview.title &&
          pending.plan.affectedIds.length === plan.affectedIds.length &&
          pending.plan.affectedIds.every((id) => plan.affectedIds.includes(id)),
      );
      if (duplicate) return { token: duplicate.id };

      const pending: PendingMutation = {
        id: crypto.randomUUID(),
        kind: plan.kind,
        title: plan.preview.title,
        lines: plan.preview.lines,
        notes: plan.preview.notes,
        affected: plan.preview.affected,
        plan,
        status: 'pending',
        createdAt: new Date().toISOString(),
      };
      set((state) => ({ pendingMutations: [...state.pendingMutations, pending] }));
      return { token: pending.id };
    },

    async confirmMutation(id) {
      const pending = get().pendingMutations.find((item) => item.id === id);
      if (!pending || pending.status !== 'pending') return;
      set((state) => ({
        pendingMutations: state.pendingMutations.map((item) =>
          item.id === id ? { ...item, status: 'applying' } : item,
        ),
      }));
      try {
        const result = await commitMutation(pending.plan);
        await get().refreshCatalogAndTimeline();
        const doneText = `${pending.title} genomförd (${result.affected} ${
          result.affected === 1 ? 'händelse' : 'händelser'
        }).`;
        set((state) => ({
          pendingMutations: state.pendingMutations.map((item) =>
            item.id === id ? { ...item, status: 'applied' } : item,
          ),
          chatMessages: [
            ...state.chatMessages,
            {
              id: crypto.randomUUID(),
              role: 'assistant',
              content: doneText,
              createdAt: new Date().toISOString(),
              toolCalls: [],
            },
          ],
          selectedEventIds: [],
        }));
        get().addToast('success', doneText);
        const state = get();
        if (autoSyncTarget(state.settings, state.secretPresence)) {
          await get().runSync(`agent: ${pending.title.toLocaleLowerCase('sv-SE')}`);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        set((state) => ({
          pendingMutations: state.pendingMutations.map((item) =>
            item.id === id ? { ...item, status: 'failed', error: message } : item,
          ),
        }));
        get().addToast('error', `Ändringen misslyckades: ${message}`);
      }
    },

    cancelMutation(id) {
      set((state) => ({
        pendingMutations: state.pendingMutations.map((item) =>
          item.id === id && item.status === 'pending' ? { ...item, status: 'cancelled' } : item,
        ),
      }));
    },

    async deleteEvent(id) {
      await get().deleteEvents([id]);
    },

    async deleteEvents(ids) {
      const uniqueIds = [...new Set(ids)];
      if (uniqueIds.length === 0) return;
      try {
        const plan = await planDeleteEvents(uniqueIds);
        await commitMutation(plan);
        await get().refreshCatalogAndTimeline();
        set({ selectedEventIds: [] });
        const count = plan.events.length;
        get().addToast(
          'success',
          `${count} ${count === 1 ? 'händelse' : 'händelser'} togs bort.`,
        );
        const state = get();
        if (autoSyncTarget(state.settings, state.secretPresence)) {
          await get().runSync(
            count === 1 ? 'ui: ta bort händelse' : 'ui: ta bort händelser',
          );
        }
      } catch (error) {
        get().addToast(
          'error',
          `Kunde inte ta bort händelserna: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    },

    openEventForm(eventId = null) {
      set({ eventFormOpen: true, eventFormEventId: eventId });
    },

    closeEventForm() {
      set({ eventFormOpen: false, eventFormEventId: null });
    },

    async saveEvent(input, eventId = null) {
      if (get().eventSaving) return false;
      set({ eventSaving: true });
      try {
        const plan = eventId
          ? await planUpdateEvents([{ id: eventId, ...input }])
          : planCreateEvents([input]);
        await commitMutation(plan);
        await get().refreshCatalogAndTimeline();
        const saved = plan.events[0] ?? null;
        set({
          eventFormOpen: false,
          eventFormEventId: null,
          selectedEventIds: saved ? [saved.id] : [],
        });
        if (!eventId && saved) get().jumpToDate(dateInputValue(saved.start));
        get().addToast('success', eventId ? 'Händelsen uppdaterades.' : 'Händelsen skapades.');
        const state = get();
        if (autoSyncTarget(state.settings, state.secretPresence)) {
          await get().runSync(eventId ? 'ui: ändrade händelse' : 'ui: ny händelse');
        }
        return true;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (eventId && message.includes('var oförändrad')) {
          set({ eventFormOpen: false, eventFormEventId: null });
          get().addToast('info', 'Inga ändringar att spara.');
          return true;
        }
        get().addToast('error', `Kunde inte spara händelsen: ${message}`);
        return false;
      } finally {
        set({ eventSaving: false });
      }
    },

    async removeDemoData() {
      if (get().dataBusy) return;
      set({ dataBusy: true });
      try {
        const events = await readAllEvents();
        const ids = events
          .filter((event) => !event.deleted && isDemoEvent(event))
          .map((event) => event.id);
        if (ids.length === 0) {
          get().addToast('info', 'Hittade ingen exempeldata att ta bort.');
          return;
        }
        const plan = await planDeleteEvents(ids);
        await commitMutation(plan);
        await get().refreshCatalogAndTimeline();
        set({ selectedEventIds: [] });
        get().addToast(
          'success',
          `${ids.length} ${ids.length === 1 ? 'exempelhändelse' : 'exempelhändelser'} togs bort.`,
        );
        const state = get();
        if (autoSyncTarget(state.settings, state.secretPresence)) {
          await get().runSync('ui: tog bort exempeldata');
        }
      } catch (error) {
        get().addToast(
          'error',
          `Kunde inte ta bort exempeldata: ${error instanceof Error ? error.message : String(error)}`,
        );
      } finally {
        set({ dataBusy: false });
      }
    },

    async deleteAllEvents() {
      if (get().dataBusy) return;
      set({ dataBusy: true });
      try {
        const events = await readAllEvents();
        const ids = events.filter((event) => !event.deleted).map((event) => event.id);
        if (ids.length === 0) {
          get().addToast('info', 'Kalendern är redan tom.');
          return;
        }
        const plan = await planDeleteEvents(ids);
        await commitMutation(plan);
        await get().refreshCatalogAndTimeline();
        set({ selectedEventIds: [], eventFormOpen: false, eventFormEventId: null });
        get().addToast(
          'success',
          `Alla ${ids.length} ${ids.length === 1 ? 'händelse' : 'händelser'} togs bort.`,
        );
        const state = get();
        if (autoSyncTarget(state.settings, state.secretPresence)) {
          await get().runSync('ui: rensade all kalenderdata');
        }
      } catch (error) {
        get().addToast(
          'error',
          `Kunde inte rensa kalendern: ${error instanceof Error ? error.message : String(error)}`,
        );
      } finally {
        set({ dataBusy: false });
      }
    },

    async importWeather(location, from, to) {
      if (get().weatherLoading) return false;
      set({ weatherLoading: true });
      try {
        const timezone = resolvedTimeZone();
        const { days, sources, missing } = await fetchDailyWeather(location, from, to);
        const events = buildWeatherEvents(location, days, timezone);
        if (events.length === 0) {
          throw new Error('Ingen väderdata att importera för intervallet.');
        }
        const plan = planInsertRecords(
          events,
          `Importera väder ${from} – ${to} (${location.name})`,
        );
        await commitMutation(plan);
        await get().refreshCatalogAndTimeline();

        const fromMs = Date.parse(`${from}T12:00:00`);
        const toMs = Date.parse(`${to}T12:00:00`);
        const state = get();
        const windowFrom = Date.parse(state.window.from);
        const windowTo = Date.parse(state.window.to);
        if (fromMs > windowTo || toMs < windowFrom) {
          get().jumpToDate(from);
        }

        const sourceText =
          sources.includes('archive') && sources.includes('forecast')
            ? 'arkiv och prognos'
            : sources.includes('archive')
              ? 'arkiv'
              : 'prognos';
        get().addToast(
          'success',
          `${events.length} ${events.length === 1 ? 'dag' : 'dagar'} väder för ${location.name} importerades från ${sourceText}.${
            missing > 0 ? ` ${missing} dagar saknades i API:et.` : ''
          }`,
        );
        const next = get();
        if (autoSyncTarget(next.settings, next.secretPresence)) {
          await get().runSync(`api: väder ${location.name} ${from} – ${to}`);
        }
        return true;
      } catch (error) {
        get().addToast(
          'error',
          `Kunde inte importera väder: ${error instanceof Error ? error.message : String(error)}`,
        );
        return false;
      } finally {
        set({ weatherLoading: false });
      }
    },

    async removeWeatherData() {
      if (get().dataBusy) return;
      set({ dataBusy: true });
      try {
        const events = await readAllEvents();
        const ids = events
          .filter((event) => !event.deleted && event.tags.includes(WEATHER_SOURCE_TAG))
          .map((event) => event.id);
        if (ids.length === 0) {
          get().addToast('info', 'Det finns ingen importerad väderdata.');
          return;
        }
        const plan = await planDeleteEvents(ids);
        await commitMutation(plan);
        await get().refreshCatalogAndTimeline();
        set({ selectedEventIds: [] });
        get().addToast(
          'success',
          `${ids.length} ${ids.length === 1 ? 'väderhändelse' : 'väderhändelser'} togs bort.`,
        );
        const state = get();
        if (autoSyncTarget(state.settings, state.secretPresence)) {
          await get().runSync('ui: tog bort väderdata');
        }
      } catch (error) {
        get().addToast(
          'error',
          `Kunde inte ta bort väderdata: ${error instanceof Error ? error.message : String(error)}`,
        );
      } finally {
        set({ dataBusy: false });
      }
    },

    async importJsonl(text) {
      if (get().dataBusy) return;
      set({ dataBusy: true });
      try {
        const parsed = parseJsonl(text);
        if (parsed.events.length === 0) {
          const reason = parsed.invalid[0]?.message;
          throw new Error(
            reason ? `Inga giltiga rader hittades. ${reason}` : 'Filen innehöll inga händelser.',
          );
        }
        const plan = planInsertRecords(
          parsed.events,
          `Importera ${parsed.events.length} händelser`,
        );
        await commitMutation(plan);
        await get().refreshCatalogAndTimeline();
        get().addToast(
          'success',
          `${parsed.events.length} ${
            parsed.events.length === 1 ? 'händelse' : 'händelser'
          } importerades.${
            parsed.invalid.length > 0
              ? ` ${parsed.invalid.length} ogiltiga rader hoppades över.`
              : ''
          }`,
        );
        const state = get();
        if (autoSyncTarget(state.settings, state.secretPresence)) {
          await get().runSync('ui: importerade JSONL');
        }
      } catch (error) {
        get().addToast(
          'error',
          `Importen misslyckades: ${error instanceof Error ? error.message : String(error)}`,
        );
      } finally {
        set({ dataBusy: false });
      }
    },

    async loadDemoData() {
      if (get().demoLoading) return;
      set({ demoLoading: true });
      try {
        const events = createDemoEvents();
        const plan = planInsertRecords(events, `Ladda ${events.length} exempelhändelser`);
        await commitMutation(plan);
        await get().refreshCatalogAndTimeline();
        get().addToast('success', `${events.length} exempelhändelser laddades in.`);
      } catch (error) {
        get().addToast(
          'error',
          `Kunde inte ladda exempeldata: ${error instanceof Error ? error.message : String(error)}`,
        );
      } finally {
        set({ demoLoading: false });
      }
    },

    async exportData() {
      if (get().exportLoading) return;
      set({ exportLoading: true });
      try {
        const { text, count } = await exportAllJsonl();
        const blob = new Blob([text], { type: 'application/x-ndjson' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `datakalender-${new Date().toISOString().slice(0, 10)}.jsonl`;
        link.click();
        URL.revokeObjectURL(url);
        get().addToast('success', `${count} händelser exporterades som JSONL.`);
      } catch (error) {
        get().addToast(
          'error',
          `Exporten misslyckades: ${error instanceof Error ? error.message : String(error)}`,
        );
      } finally {
        set({ exportLoading: false });
      }
    },

    openSettings(open) {
      set({ settingsOpen: open });
    },

    setSettings(settings) {
      set({ settings });
    },

    openGraphSettings(open) {
      set({ graphOpen: open });
    },

    async refreshSecretPresence() {
      const presence = await secretPresence();
      set({ secretPresence: presence });
    },

    async runSync(message) {
      const state = get();
      if (state.sync.status === 'syncing') return;
      const github: GitHubSettings = state.settings.github;
      const token = await getSecret('github');
      if (!token) {
        get().addToast('error', 'Lägg till en GitHub-token i Inställningar först.');
        return;
      }
      if (!github.owner.trim() || !github.repo.trim()) {
        get().addToast('error', 'Ange GitHub-ägare och repo i Inställningar först.');
        return;
      }
      set({ sync: { status: 'syncing', message: 'Synkar med GitHub…', lastSyncAt: state.sync.lastSyncAt } });
      try {
        const result = await syncGitHub(
          {
            owner: github.owner,
            repo: github.repo,
            token,
            branch: github.branch,
            pathPrefix: github.pathPrefix,
          },
          { message: message ?? 'sync: uppdatera datakalender' },
        );
        await get().refreshCatalogAndTimeline();
        const summary = `Synk klar: ${result.pushedEvents} pushade och ${result.pulledEvents} hämtade ändringar, ${result.partitions} partitioner.${
          result.warnings.length > 0 ? ` ${result.warnings.length} varningar.` : ''
        }`;
        set({
          sync: {
            status: 'ok',
            message: summary,
            lastSyncAt: new Date().toISOString(),
          },
        });
        get().addToast('success', summary);
        if (result.warnings.length > 0) {
          get().addToast('info', result.warnings[0] ?? 'Synken hade varningar.');
        }
      } catch (error) {
        const message = friendlySyncError(error);
        set({ sync: { status: 'error', message, lastSyncAt: state.sync.lastSyncAt } });
        get().addToast('error', message);
      }
    },

    toggleChat(open) {
      set((state) => ({ chatOpen: open ?? !state.chatOpen }));
    },

    setChatDraft(text) {
      set({ chatDraft: text });
    },

    async sendChatMessage(text) {
      const trimmed = text.trim();
      if (!trimmed || get().chatBusy) return;

      const generation = ++chatGeneration;
      const previousMessages = get().chatMessages;
      const assistantId = crypto.randomUUID();
      const nowIso = new Date().toISOString();
      const userMessage: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'user',
        content: trimmed,
        createdAt: nowIso,
        toolCalls: [],
      };
      const assistant: ChatMessage = {
        id: assistantId,
        role: 'assistant',
        content: '',
        createdAt: nowIso,
        toolCalls: [],
        streaming: true,
      };
      set((state) => ({
        chatMessages: [...state.chatMessages, userMessage, assistant],
        chatBusy: true,
        chatDraft: '',
        chatOpen: true,
      }));

      const patchAssistant = (updater: (message: ChatMessage) => ChatMessage): void => {
        if (generation !== chatGeneration) return;
        set((state) => ({
          chatMessages: state.chatMessages.map((message) =>
            message.id === assistantId ? updater(message) : message,
          ),
        }));
      };

      const settings = get().settings;
      const provider = settings.activeProvider;
      let apiKey: string | null = null;
      try {
        apiKey = await getSecret(provider);
      } catch {
        apiKey = null;
      }
      if (!apiKey) {
        patchAssistant((message) => ({
          ...message,
          content:
            'Jag behöver en API-nyckel för att kunna svara. Öppna Inställningar och lägg till din nyckel – den sparas bara lokalt i webbläsaren.',
          streaming: false,
          error: true,
        }));
        set({ chatBusy: false });
        return;
      }

      try {
        const model = createLanguageModel(provider, apiKey, settings.models[provider]);
        const tools = createAgentTools({
          db: getDuckDbClient(),
          getCatalog: () => get().dbState,
          getWindow: () => get().window,
          stageMutation: (plan) => get().stageMutation(plan),
          focusView: (target) => get().focusView(target),
          getGraphConfig: () => get().graphConfig,
          configureGraph: (patch) => get().updateGraphConfig(patch),
          resetGraphConfig: () => get().resetGraphConfig(),
          defaultTimezone: defaultTimeZone,
        });
        const dbState = get().dbState;
        const result = await runAgent({
          model,
          history: buildCoreHistory(previousMessages),
          userMessage: trimmed,
          tools,
          context: {
            now: new Date(),
            timezone: resolvedTimeZone(),
            metricKeys: dbState.metricKeys,
            categories: dbState.categories,
            eventCount: dbState.eventCount,
            partitionCount: dbState.partitionCount,
            window: get().window,
            graphConfig: get().graphConfig,
            categoryFilters: get().categoryFilters,
            selectedEventIds: get().selectedEventIds,
            zoom: {
              pixelsPerDay: get().pixelsPerDay,
              bend: get().bend,
              visibleDays: get().visibleDays,
            },
          },
          callbacks: {
            onTextDelta: (delta) => {
              patchAssistant((message) => ({ ...message, content: message.content + delta }));
            },
            onToolCall: (call) => {
              patchAssistant((message) => ({
                ...message,
                toolCalls: [
                  ...message.toolCalls,
                  {
                    toolCallId: call.toolCallId,
                    name: call.name,
                    input: call.input,
                    status: 'running',
                  },
                ],
              }));
            },
            onToolResult: (call) => {
              patchAssistant((message) => ({
                ...message,
                toolCalls: message.toolCalls.map((toolCall) =>
                  toolCall.toolCallId === call.toolCallId
                    ? {
                        ...toolCall,
                        output: call.output,
                        status: call.isError ? 'error' : 'done',
                      }
                    : toolCall,
                ),
              }));
            },
          },
        });
        patchAssistant((message) => {
          const knownIds = new Set(message.toolCalls.map((toolCall) => toolCall.toolCallId));
          const missingCalls: ChatToolCallView[] = result.toolCalls
            .filter((call) => !knownIds.has(call.toolCallId))
            .map((call) => ({
              toolCallId: call.toolCallId,
              name: call.name,
              input: call.input,
              output: call.output,
              status: call.isError ? 'error' : 'done',
            }));
          return {
            ...message,
            content: (message.content.trim() || result.text || 'Klart.').trim(),
            toolCalls: [...message.toolCalls, ...missingCalls],
            streaming: false,
          };
        });
      } catch (error) {
        patchAssistant((message) => ({
          ...message,
          content: friendlyAgentError(error),
          streaming: false,
          error: true,
          toolCalls: message.toolCalls.map((toolCall) =>
            toolCall.status === 'running' ? { ...toolCall, status: 'error' } : toolCall,
          ),
        }));
      } finally {
        if (generation === chatGeneration) {
          set({ chatBusy: false });
          patchAssistant((message) =>
            message.streaming ? { ...message, streaming: false } : message,
          );
        }
      }
    },

    addToast(kind, message) {
      const toast: ToastMessage = { id: crypto.randomUUID(), kind, message };
      set((state) => ({ toasts: [...state.toasts.slice(-3), toast] }));
      window.setTimeout(() => get().dismissToast(toast.id), kind === 'error' ? 9000 : 5500);
    },

    dismissToast(id) {
      set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) }));
    },
  };
});

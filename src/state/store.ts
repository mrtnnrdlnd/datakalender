import { create } from 'zustand';
import type { CoreMessage } from 'ai';
import {
  EMPTY_DB_STATE,
  type DuckDbCatalogState,
} from '../core/db/duckdb.protocol';
import { getDuckDbClient } from '../core/db/duckdb.client';
import {
  buildEventWindowQuery,
  metricValue,
  parseEventWindowRow,
  rowToCalendarEvent,
} from '../core/db/queries';
import { colorForCategory } from '../core/palette';
import {
  commitMutation,
  exportAllJsonl,
  defaultTimeZone,
  planDeleteEvents,
  planInsertRecords,
  type CalendarMutationPlan,
  type MutationKind,
} from '../core/storage/events.repository';
import type { CalendarEvent } from '../core/schema/event.schema';
import { createDemoEvents } from '../core/demo';
import {
  MAX_CALENDAR_ZOOM,
  MAX_VISIBLE_WEEKS,
  MIN_CALENDAR_ZOOM,
  MIN_VISIBLE_WEEKS,
  VISIBLE_WEEKS,
  addWeeks,
  calendarRangeAroundWeek,
  defaultWeekWindow,
  effectiveWeeks,
  initialCalendarRange,
  startOfWeek,
} from '../core/calendar';
import { formatRangeLabel, resolvedTimeZone } from '../core/time';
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

const SCENE_LIMIT = 5000;
const CHAT_HISTORY_LIMIT = 12;

export type ViewPreset = 'iso' | 'front' | 'left' | 'right' | 'high';

export interface TimeWindow {
  from: string;
  to: string;
}

export interface SceneEvent {
  id: string;
  title: string;
  category: string;
  color: string;
  startMs: number;
  endMs: number | null;
  startRatio: number;
  endRatio: number;
  value: number;
  hasMetric: boolean;
  metrics: Record<string, number>;
  tags: string[];
  timezone: string;
  durationMinutes: number | null;
}

export interface SceneCategory {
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
  categoryFilter: string | null;
  viewPreset: ViewPreset;
  visibleWeeks: number;
  autoWeeks: number;
  calendarZoom: number;

  windowEvents: CalendarEvent[];
  sceneEvents: SceneEvent[];
  categories: SceneCategory[];
  metricKeys: string[];
  maxMetricValue: number;
  refreshing: boolean;

  selectedEventId: string | null;

  settings: AppSettings;
  secretPresence: Record<SecretId, boolean>;
  settingsOpen: boolean;

  sync: SyncState;
  demoLoading: boolean;
  exportLoading: boolean;

  pendingMutations: PendingMutation[];

  chatOpen: boolean;
  chatBusy: boolean;
  chatDraft: string;
  chatMessages: ChatMessage[];

  toasts: ToastMessage[];

  initialize: () => Promise<void>;
  retryInitialize: () => Promise<void>;
  loadCalendarData: (range?: TimeWindow) => Promise<void>;
  deriveScene: () => void;
  setWindowFrom: (fromIso: string, force?: boolean) => void;
  setWeekWindow: (weekStartIso: string) => void;
  setAutoWeeks: (weeks: number) => void;
  setCalendarZoom: (zoom: number) => void;
  goToToday: () => void;
  jumpToDate: (value: string) => void;
  refreshCatalogAndScene: () => Promise<void>;
  setMetricKey: (metric: string) => void;
  setCategoryFilter: (category: string | null) => void;
  setViewPreset: (preset: ViewPreset) => void;
  selectEvent: (id: string | null) => void;
  getSelectedEvent: () => CalendarEvent | null;
  focusView: (target: {
    from?: string;
    to?: string;
    category?: string;
    metric?: string;
  }) => { ok: true; message: string } | { error: string };

  stageMutation: (plan: CalendarMutationPlan) => { token: string };
  confirmMutation: (id: string) => Promise<void>;
  cancelMutation: (id: string) => void;
  deleteEvent: (id: string) => Promise<void>;
  loadDemoData: () => Promise<void>;
  exportData: () => Promise<void>;

  openSettings: (open: boolean) => void;
  setSettings: (settings: AppSettings) => void;
  refreshSecretPresence: () => Promise<void>;
  runSync: (message?: string) => Promise<void>;

  toggleChat: (open?: boolean) => void;
  setChatDraft: (text: string) => void;
  sendChatMessage: (text: string) => Promise<void>;

  addToast: (kind: ToastMessage['kind'], message: string) => void;
  dismissToast: (id: string) => void;
}

let calendarGeneration = 0;
let chatGeneration = 0;

async function fetchEventsForRange(range: TimeWindow, limit = SCENE_LIMIT): Promise<CalendarEvent[]> {
  const db = getDuckDbClient();
  const rows = await db.queryRows(buildEventWindowQuery({ ...range, limit }));
  const events: CalendarEvent[] = [];
  for (const row of rows) {
    const parsedRow = parseEventWindowRow(row);
    if (!parsedRow) continue;
    try {
      events.push(rowToCalendarEvent(parsedRow));
    } catch {
      // Skip malformed rows; the worker already validated the snapshot.
    }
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

function sceneFromEvents(
  events: readonly CalendarEvent[],
  window: TimeWindow,
  categoryFilter: string | null,
  metricKey: string,
): { sceneEvents: SceneEvent[]; categories: SceneCategory[]; maxMetricValue: number } {
  const fromMs = Date.parse(window.from);
  const toMs = Date.parse(window.to);
  const span = Math.max(toMs - fromMs, 1);
  const filtered = events.filter(
    (event) =>
      !event.deleted &&
      (!categoryFilter || event.category === categoryFilter) &&
      Date.parse(event.start) >= fromMs &&
      Date.parse(event.start) < toMs,
  );

  const counts = new Map<string, number>();
  for (const event of filtered) {
    counts.set(event.category, (counts.get(event.category) ?? 0) + 1);
  }
  const names = [...counts.keys()].sort((a, b) => a.localeCompare(b, 'sv'));
  const categories = names.map((name) => ({
    name,
    color: colorForCategory(name),
    count: counts.get(name) ?? 0,
  }));

  const sceneEvents = filtered.map((event): SceneEvent => {
    const startMs = Date.parse(event.start);
    const endMs = event.end ? Date.parse(event.end) : null;
    const rawMetric = metricKey === 'count' ? 1 : metricValue(event.metrics, metricKey);
    const startRatio = Math.min(1, Math.max(0, (startMs - fromMs) / span));
    const endRatioRaw =
      endMs !== null && endMs > startMs ? Math.min(1, Math.max(0, (endMs - fromMs) / span)) : startRatio;
    const endRatio = Math.min(1, Math.max(startRatio + 0.0015, endRatioRaw));
    return {
      id: event.id,
      title: event.title,
      category: event.category,
      color: colorForCategory(event.category),
      startMs,
      endMs,
      startRatio,
      endRatio,
      value: Math.max(0, rawMetric ?? 0),
      hasMetric: metricKey === 'count' || rawMetric !== null,
      metrics: event.metrics,
      tags: event.tags,
      timezone: event.timezone,
      durationMinutes: endMs !== null && endMs > startMs ? Math.round((endMs - startMs) / 60000) : null,
    };
  });

  const maxMetricValue = Math.max(1, ...sceneEvents.map((event) => event.value));
  return { sceneEvents, categories, maxMetricValue };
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
  const initialWindow = defaultWeekWindow();
  const initialRange = initialCalendarRange();

  const applyVisibleWeeks = (nextWeeks: number) => {
    const state = get();
    if (nextWeeks === state.visibleWeeks) return;
    set({ visibleWeeks: nextWeeks });
    const center = new Date(
      (Date.parse(state.window.from) + Date.parse(state.window.to)) / 2,
    );
    const nextFrom = addWeeks(startOfWeek(center), -Math.floor(nextWeeks / 2));
    get().setWindowFrom(nextFrom.toISOString(), true);
  };

  return {
    initialized: false,
    initializing: false,
    initError: null,

    dbState: { ...EMPTY_DB_STATE },
    window: { from: initialWindow.from, to: initialWindow.to },
    calendarRange: initialRange,
    calendarEvents: [],
    calendarLoading: false,
    calendarTruncated: false,
    metricKey: 'count',
    categoryFilter: null,
    viewPreset: 'iso',
    visibleWeeks: VISIBLE_WEEKS,
    autoWeeks: VISIBLE_WEEKS,
    calendarZoom: 1,

    windowEvents: [],
    sceneEvents: [],
    categories: [],
    metricKeys: [],
    maxMetricValue: 1,
    refreshing: false,

    selectedEventId: null,

    settings: DEFAULT_SETTINGS,
    secretPresence: { openai: false, anthropic: false, google: false, github: false },
    settingsOpen: false,

    sync: { status: 'idle', message: null, lastSyncAt: null },
    demoLoading: false,
    exportLoading: false,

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
        const [settings, presence] = await Promise.all([loadSettings(), secretPresence()]);
        const window = defaultWeekWindow();
        const range = initialCalendarRange();
        set({
          settings,
          secretPresence: presence,
          window: { from: window.from, to: window.to },
          calendarRange: range,
          sync: { status: 'idle', message: null, lastSyncAt: null },
        });
        const db = getDuckDbClient();
        const dbState = await db.init();
        set({ dbState });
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
      const generation = ++calendarGeneration;
      const db = getDuckDbClient();
      if (!db.getState().ready) return;
      set({ refreshing: true, calendarLoading: true });
      try {
        const events = await fetchEventsForRange(range, SCENE_LIMIT);
        if (generation !== calendarGeneration) return;
        set({
          calendarEvents: events,
          calendarRange: range,
          calendarTruncated: events.length >= SCENE_LIMIT,
        });
        get().deriveScene();
      } catch (error) {
        if (generation === calendarGeneration) {
          get().addToast(
            'error',
            `Kunde inte läsa kalendern: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      } finally {
        if (generation === calendarGeneration) {
          set({ refreshing: false, calendarLoading: false });
        }
      }
    },

    deriveScene() {
      const state = get();
      const events = eventsInWindow(state.calendarEvents, state.window);
      const catalog = state.dbState;
      const nextMetric =
        state.metricKey !== 'count' && !catalog.metricKeys.includes(state.metricKey)
          ? 'count'
          : state.metricKey;
      const scene = sceneFromEvents(events, state.window, state.categoryFilter, nextMetric);
      const selectedStillExists =
        state.selectedEventId !== null && events.some((event) => event.id === state.selectedEventId);
      set({
        windowEvents: events,
        sceneEvents: scene.sceneEvents,
        categories: scene.categories,
        maxMetricValue: scene.maxMetricValue,
        metricKeys: catalog.metricKeys,
        dbState: catalog,
        metricKey: nextMetric,
        selectedEventId: selectedStillExists ? state.selectedEventId : null,
      });
    },

    setWindowFrom(fromIso, force = false) {
      const from = new Date(fromIso);
      if (Number.isNaN(from.getTime())) return;
      const state = get();
      if (!force && from.toISOString() === state.window.from) return;
      const to = addWeeks(from, get().visibleWeeks);
      set({
        window: { from: from.toISOString(), to: to.toISOString() },
        selectedEventId: null,
      });
      const covered =
        from.getTime() >= Date.parse(state.calendarRange.from) &&
        to.getTime() <= Date.parse(state.calendarRange.to);
      if (covered) {
        get().deriveScene();
      } else {
        void get().loadCalendarData(
          calendarRangeAroundWeek(startOfWeek(from), get().visibleWeeks),
        );
      }
    },

    setWeekWindow(weekStartIso) {
      const start = startOfWeek(new Date(weekStartIso));
      if (Number.isNaN(start.getTime())) return;
      get().setWindowFrom(start.toISOString());
    },

    setAutoWeeks(weeks) {
      const auto = Math.min(
        MAX_VISIBLE_WEEKS,
        Math.max(MIN_VISIBLE_WEEKS, Math.round(weeks)),
      );
      const state = get();
      if (auto === state.autoWeeks) return;
      set({ autoWeeks: auto });
      applyVisibleWeeks(effectiveWeeks(auto, state.calendarZoom));
    },

    setCalendarZoom(zoom) {
      const nextZoom = Math.min(
        MAX_CALENDAR_ZOOM,
        Math.max(MIN_CALENDAR_ZOOM, zoom),
      );
      const state = get();
      const nextWeeks = effectiveWeeks(state.autoWeeks, nextZoom);
      if (nextZoom === state.calendarZoom && nextWeeks === state.visibleWeeks) return;
      set({ calendarZoom: nextZoom });
      applyVisibleWeeks(nextWeeks);
    },

    goToToday() {
      const start = addWeeks(
        startOfWeek(new Date()),
        -Math.floor((get().visibleWeeks - 1) / 2),
      );
      get().setWeekWindow(start.toISOString());
    },

    jumpToDate(value) {
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
      if (!match) return;
      const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
      if (Number.isNaN(date.getTime())) return;
      get().setWindowFrom(date.toISOString());
    },

    async refreshCatalogAndScene() {
      const db = getDuckDbClient();
      const dbState = await db.refreshCatalog();
      set({ dbState });
      await get().loadCalendarData(get().calendarRange);
    },

    setMetricKey(metric) {
      if (metric !== 'count' && !get().metricKeys.includes(metric)) return;
      set({ metricKey: metric });
      get().deriveScene();
    },

    setCategoryFilter(category) {
      set({ categoryFilter: category });
      get().deriveScene();
    },

    setViewPreset(preset) {
      set({ viewPreset: preset });
    },

    selectEvent(id) {
      set({ selectedEventId: id });
    },

    getSelectedEvent() {
      const id = get().selectedEventId;
      if (!id) return null;
      return get().windowEvents.find((event) => event.id === id) ?? null;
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
      if (target.category && !catalog.categories.includes(target.category)) {
        return {
          error: `Kategorin "${target.category}" finns inte. Tillgängliga: ${
            catalog.categories.length > 0 ? catalog.categories.join(', ') : '(inga)'
          }.`,
        };
      }

      if (target.from && target.to && Date.parse(target.from) > Date.parse(target.to)) {
        return { error: 'Ogiltigt tidsintervall för kalenderfönstret.' };
      }

      const anchor = target.from ?? target.to;
      if (anchor) {
        const date = new Date(anchor);
        if (Number.isNaN(date.getTime())) {
          return { error: 'Ogiltigt datum för kalenderfönstret.' };
        }
        get().setWeekWindow(
          addWeeks(startOfWeek(date), -Math.floor((get().visibleWeeks - 1) / 2)).toISOString(),
        );
      }

      if (target.metric) get().setMetricKey(target.metric);
      if (target.category !== undefined) get().setCategoryFilter(target.category);

      const window = get().window;
      return {
        ok: true,
        message: `Kalenderfönstret visar ${formatRangeLabel(window.from, window.to)}${
          target.category ? `, kategori ${target.category}` : ''
        }${target.metric ? `, mätvärde ${target.metric}` : ''}. Kameran är fast.`,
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
        await get().refreshCatalogAndScene();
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
          selectedEventId: null,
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
      try {
        const plan = await planDeleteEvents([id]);
        await commitMutation(plan);
        await get().refreshCatalogAndScene();
        set({ selectedEventId: null });
        get().addToast('success', 'Händelsen togs bort.');
        const state = get();
        if (autoSyncTarget(state.settings, state.secretPresence)) {
          await get().runSync('ui: ta bort händelse');
        }
      } catch (error) {
        get().addToast(
          'error',
          `Kunde inte ta bort händelsen: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    },

    async loadDemoData() {
      if (get().demoLoading) return;
      set({ demoLoading: true });
      try {
        const events = createDemoEvents();
        const plan = planInsertRecords(events, `Ladda ${events.length} exempelhändelser`);
        await commitMutation(plan);
        await get().refreshCatalogAndScene();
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
        await get().refreshCatalogAndScene();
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

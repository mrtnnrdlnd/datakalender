import { useEffect } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  Box,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CloudUpload,
  Database,
  Info,
  Loader2,
  MessageSquare,
  Minus,
  MousePointerClick,
  PanelLeft,
  PanelRight,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { CalendarCanvas } from './scene/CalendarCanvas';
import { ChatDrawer } from './ui/ChatDrawer';
import { EventInspector } from './ui/EventInspector';
import { SettingsModal } from './ui/SettingsModal';
import { useStore } from './state/store';
import { dateInputValue, formatRangeLabel } from './core/time';
import { addWeeks, MAX_CALENDAR_ZOOM, MIN_CALENDAR_ZOOM } from './core/calendar';

function formatMetricValue(value: number): string {
  return new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 1 }).format(
    Math.round(value * 10) / 10,
  );
}

function BootScreen() {
  const initError = useStore((state) => state.initError);
  const retryInitialize = useStore((state) => state.retryInitialize);

  return (
    <div className="flex h-dvh items-center justify-center bg-[#070b16] p-6">
      <div className="w-full max-w-md rounded-2xl border border-white/[0.08] bg-white/[0.03] p-8 text-center shadow-2xl backdrop-blur-xl">
        <div className="mx-auto mb-5 grid h-14 w-14 place-items-center rounded-2xl bg-gradient-to-br from-cyan-400 to-violet-500 shadow-lg shadow-cyan-500/25">
          <CalendarDays className="h-7 w-7 text-slate-950" />
        </div>
        {initError ? (
          <>
            <h1 className="text-lg font-semibold text-slate-100">Datalagret startade inte</h1>
            <p className="mt-2 text-sm leading-relaxed text-slate-400">{initError}</p>
            <button
              type="button"
              onClick={() => void retryInitialize()}
              className="mt-6 inline-flex items-center gap-2 rounded-xl bg-cyan-400 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-cyan-300"
            >
              <RefreshCw className="h-4 w-4" />
              Försök igen
            </button>
          </>
        ) : (
          <>
            <h1 className="text-lg font-semibold text-slate-100">Startar Datakalender</h1>
            <p className="mt-2 text-sm text-slate-400">
              Initierar OPFS, DuckDB-Wasm och det lokala kalenderindexet…
            </p>
            <Loader2 className="mx-auto mt-6 h-6 w-6 animate-spin text-cyan-300" />
          </>
        )}
      </div>
    </div>
  );
}

function TimeControls() {
  const windowRange = useStore((state) => state.window);
  const jumpToDate = useStore((state) => state.jumpToDate);
  const goToToday = useStore((state) => state.goToToday);
  const setWindowFrom = useStore((state) => state.setWindowFrom);
  const fromValue = dateInputValue(windowRange.from);

  const shiftWeek = (delta: number) => {
    const start = addWeeks(new Date(windowRange.from), delta);
    setWindowFrom(start.toISOString());
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <div className="flex items-center rounded-xl border border-white/[0.07] bg-white/[0.03] p-0.5">
        <button
          type="button"
          onClick={() => shiftWeek(-1)}
          className="grid h-7 w-6 place-items-center rounded-lg text-slate-400 transition hover:bg-white/[0.06] hover:text-slate-100"
          title="Föregående vecka"
          aria-label="Föregående vecka"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={goToToday}
          className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] font-medium text-slate-300 transition hover:bg-white/[0.06] hover:text-slate-100"
          title="Visa de senaste veckorna"
        >
          <CalendarDays className="h-3.5 w-3.5 text-cyan-300" />
          Idag
        </button>
        <button
          type="button"
          onClick={() => shiftWeek(1)}
          className="grid h-7 w-6 place-items-center rounded-lg text-slate-400 transition hover:bg-white/[0.06] hover:text-slate-100"
          title="Nästa vecka"
          aria-label="Nästa vecka"
        >
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
        <span className="mx-0.5 h-4 w-px bg-white/[0.07]" />
        <input
          type="date"
          value={fromValue}
          onChange={(event) => jumpToDate(event.target.value)}
          className="h-7 w-[7.6rem] rounded-lg border-0 bg-transparent px-1.5 text-[11px] text-slate-300 outline-none focus:bg-white/[0.04]"
          aria-label="Gå till datum"
          title="Sätt veckofönstrets startdatum"
        />
      </div>

      <MetricSelect />
      <CategorySelect />
      <ViewPresetControl />
      <CalendarZoomControl />
    </div>
  );
}

function CalendarZoomControl() {
  const calendarZoom = useStore((state) => state.calendarZoom);
  const visibleWeeks = useStore((state) => state.visibleWeeks);
  const setCalendarZoom = useStore((state) => state.setCalendarZoom);
  const percent = Math.round(calendarZoom * 100);

  return (
    <div
      className="flex items-center rounded-xl border border-white/[0.07] bg-white/[0.03] p-0.5"
      role="group"
      aria-label="Zoom för dagskuberna"
    >
      <button
        type="button"
        onClick={() => setCalendarZoom(calendarZoom / 1.25)}
        disabled={calendarZoom <= MIN_CALENDAR_ZOOM}
        className="grid h-7 w-6 place-items-center rounded-lg text-slate-400 transition hover:bg-white/[0.06] hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent"
        title="Zooma ut dagskuberna"
        aria-label="Zooma ut dagskuberna"
      >
        <Minus className="h-3.5 w-3.5" />
      </button>
      <span className="min-w-[4.6rem] px-1.5 text-center text-[10px] font-medium tabular-nums text-slate-400">
        {visibleWeeks} v · {percent} %
      </span>
      <button
        type="button"
        onClick={() => setCalendarZoom(calendarZoom * 1.25)}
        disabled={calendarZoom >= MAX_CALENDAR_ZOOM}
        className="grid h-7 w-6 place-items-center rounded-lg text-slate-400 transition hover:bg-white/[0.06] hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent"
        title="Zooma in dagskuberna"
        aria-label="Zooma in dagskuberna"
      >
        <Plus className="h-3.5 w-3.5" />
      </button>
      <span className="mx-0.5 h-4 w-px bg-white/[0.07]" />
      <button
        type="button"
        onClick={() => setCalendarZoom(1)}
        className="inline-flex h-7 items-center gap-1 rounded-lg px-1.5 text-[10px] font-medium text-slate-400 transition hover:bg-white/[0.06] hover:text-slate-100"
        title="Återställ zoom till 1:1"
        aria-label="Återställ zoom till 1:1"
      >
        <RotateCcw className="h-3 w-3" />
        1:1
      </button>
    </div>
  );
}

function ViewPresetControl() {
  const viewPreset = useStore((state) => state.viewPreset);
  const setViewPreset = useStore((state) => state.setViewPreset);
  const options = [
    { id: 'iso', label: 'Iso', icon: Box },
    { id: 'front', label: 'Fram', icon: Square },
    { id: 'left', label: 'Vänster', icon: PanelLeft },
    { id: 'right', label: 'Höger', icon: PanelRight },
    { id: 'high', label: 'Fågel', icon: ArrowUp },
  ] as const;

  return (
    <div
      className="flex items-center rounded-xl border border-white/[0.07] bg-white/[0.03] p-0.5"
      role="group"
      aria-label="Kameravy"
    >
      {options.map((option) => {
        const Icon = option.icon;
        const active = viewPreset === option.id;
        return (
          <button
            key={option.id}
            type="button"
            onClick={() => setViewPreset(option.id)}
            className={`inline-flex h-7 items-center gap-1 rounded-lg px-1.5 text-[10px] font-medium transition ${
              active
                ? 'bg-cyan-400/15 text-cyan-100'
                : 'text-slate-400 hover:bg-white/[0.06] hover:text-slate-200'
            }`}
            title={`Kameravy: ${option.label}`}
            aria-pressed={active}
          >
            <Icon className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}

function MetricSelect() {
  const metricKey = useStore((state) => state.metricKey);
  const metricKeys = useStore((state) => state.metricKeys);
  const setMetricKey = useStore((state) => state.setMetricKey);

  return (
    <label className="relative">
      <span className="sr-only">Mätvärde på Y-axeln</span>
      <select
        value={metricKey}
        onChange={(event) => setMetricKey(event.target.value)}
        className="h-8 appearance-none rounded-xl border border-white/[0.07] bg-white/[0.03] pl-2.5 pr-7 text-[11px] font-medium text-slate-300 outline-none transition hover:bg-white/[0.05] focus:border-cyan-400/40"
        title="Mätvärde på Y-axeln"
      >
        <option value="count">Antal händelser</option>
        {metricKeys.map((key) => (
          <option key={key} value={key}>
            {key}
          </option>
        ))}
      </select>
      <ChevronRight className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 rotate-90 text-slate-500" />
    </label>
  );
}

function CategorySelect() {
  const categories = useStore((state) => state.dbState.categories);
  const categoryFilter = useStore((state) => state.categoryFilter);
  const setCategoryFilter = useStore((state) => state.setCategoryFilter);
  const options = categoryFilter && !categories.includes(categoryFilter)
    ? [...categories, categoryFilter]
    : categories;

  return (
    <label className="relative">
      <span className="sr-only">Kategorifilter</span>
      <select
        value={categoryFilter ?? ''}
        onChange={(event) => setCategoryFilter(event.target.value || null)}
        className="h-8 max-w-[11rem] appearance-none rounded-xl border border-white/[0.07] bg-white/[0.03] pl-2.5 pr-7 text-[11px] font-medium text-slate-300 outline-none transition hover:bg-white/[0.05] focus:border-cyan-400/40"
        title="Filtrera på kategori"
      >
        <option value="">Alla kategorier</option>
        {options.map((category) => (
          <option key={category} value={category}>
            {category}
          </option>
        ))}
      </select>
      <ChevronRight className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 rotate-90 text-slate-500" />
    </label>
  );
}

function TopBar() {
  const sync = useStore((state) => state.sync);
  const runSync = useStore((state) => state.runSync);
  const secretPresence = useStore((state) => state.secretPresence);
  const github = useStore((state) => state.settings.github);
  const openSettings = useStore((state) => state.openSettings);
  const addToast = useStore((state) => state.addToast);
  const chatOpen = useStore((state) => state.chatOpen);
  const toggleChat = useStore((state) => state.toggleChat);
  const pendingCount = useStore(
    (state) => state.pendingMutations.filter((item) => item.status === 'pending').length,
  );

  const syncConfigured =
    secretPresence.github && Boolean(github.owner.trim()) && Boolean(github.repo.trim());

  const handleSync = () => {
    if (!syncConfigured) {
      openSettings(true);
      addToast('info', 'Lägg till GitHub-ägare, repo och token i Inställningar först.');
      return;
    }
    void runSync();
  };

  return (
    <header className="relative z-30 flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-white/[0.06] bg-[#080d1a]/90 px-3 py-2.5 backdrop-blur-xl sm:px-5">
      <div className="flex items-center gap-2.5">
        <div className="relative grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-cyan-400 via-sky-400 to-violet-500 shadow-lg shadow-cyan-500/25">
          <CalendarDays className="h-5 w-5 text-slate-950" />
          <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-emerald-400 ring-2 ring-[#080d1a]" />
        </div>
        <div className="leading-tight">
          <div className="text-[13px] font-semibold tracking-tight text-slate-100">
            Datakalender
          </div>
          <div className="text-[10px] uppercase tracking-[0.22em] text-slate-500">
            3D · lokal-först
          </div>
        </div>
      </div>

      <div className="order-3 w-full min-w-0 sm:order-2 sm:ml-auto sm:w-auto">
        <TimeControls />
      </div>

      <div className="order-2 ml-auto flex items-center gap-1.5 sm:order-3 sm:ml-0">
        <button
          type="button"
          onClick={handleSync}
          disabled={sync.status === 'syncing'}
          className={`inline-flex h-8 items-center gap-1.5 rounded-xl border px-2.5 text-[11px] font-medium transition ${
            sync.status === 'error'
              ? 'border-rose-400/30 bg-rose-500/10 text-rose-200 hover:bg-rose-500/20'
              : 'border-white/[0.07] bg-white/[0.03] text-slate-300 hover:bg-white/[0.06] hover:text-slate-100'
          } disabled:cursor-wait`}
          title={sync.message ?? 'Synka med GitHub'}
        >
          {sync.status === 'syncing' ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : sync.status === 'ok' ? (
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-300" />
          ) : sync.status === 'error' ? (
            <AlertTriangle className="h-3.5 w-3.5" />
          ) : (
            <CloudUpload className="h-3.5 w-3.5" />
          )}
          <span className="hidden md:inline">GitHub</span>
        </button>

        <button
          type="button"
          onClick={() => openSettings(true)}
          className="grid h-8 w-8 place-items-center rounded-xl border border-white/[0.07] bg-white/[0.03] text-slate-400 transition hover:bg-white/[0.06] hover:text-slate-100"
          title="Inställningar"
        >
          <Settings className="h-4 w-4" />
        </button>

        <button
          type="button"
          onClick={() => toggleChat()}
          className={`relative inline-flex h-8 items-center gap-1.5 rounded-xl border px-2.5 text-[11px] font-semibold transition ${
            chatOpen
              ? 'border-cyan-400/30 bg-cyan-400/15 text-cyan-100'
              : 'border-white/[0.07] bg-white/[0.03] text-slate-300 hover:bg-white/[0.06] hover:text-slate-100'
          }`}
          title="Öppna kalenderagenten"
        >
          <MessageSquare className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Agent</span>
          {pendingCount > 0 && (
            <span className="grid h-4 min-w-4 place-items-center rounded-full bg-amber-400 px-1 text-[9px] font-bold text-slate-950">
              {pendingCount}
            </span>
          )}
        </button>
      </div>
    </header>
  );
}

function SceneStats() {
  const windowRange = useStore((state) => state.window);
  const windowEvents = useStore((state) => state.windowEvents);
  const categories = useStore((state) => state.categories);
  const sceneEvents = useStore((state) => state.sceneEvents);
  const metricKey = useStore((state) => state.metricKey);
  const visibleWeeks = useStore((state) => state.visibleWeeks);
  const truncated = useStore((state) => state.calendarTruncated);
  const refreshing = useStore((state) => state.refreshing);

  const total = sceneEvents.reduce((sum, event) => sum + event.value, 0);

  return (
    <div className="pointer-events-none absolute left-4 top-4 z-10 hidden max-w-[calc(100%-2rem)] select-none sm:block">
      <div className="rounded-2xl border border-white/[0.06] bg-[#0a1120]/70 px-4 py-3 shadow-xl backdrop-blur-md">
        <div className="text-[10px] font-medium uppercase tracking-[0.24em] text-slate-500">
          Veckofönster
        </div>
        <div className="mt-0.5 text-base font-semibold tracking-tight text-slate-100">
          {formatRangeLabel(windowRange.from, windowRange.to)}
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400">
          <span className="inline-flex items-center gap-1">
            {refreshing ? (
              <Loader2 className="h-3 w-3 animate-spin text-cyan-300" />
            ) : (
              <Database className="h-3 w-3 text-slate-500" />
            )}
            {windowEvents.length} händelser
          </span>
          <span>{visibleWeeks} veckor</span>
          <span>{categories.length} kategorier</span>
          <span className="text-slate-300">
            {metricKey === 'count' ? 'Antal' : metricKey}:{' '}
            <span className="font-semibold text-cyan-200">{formatMetricValue(total)}</span>
          </span>
        </div>
        {truncated && (
          <div className="mt-1.5 text-[10px] text-amber-300/90">
            Visar de första 5 000 händelserna i fönstret.
          </div>
        )}
      </div>
    </div>
  );
}

function EmptyState() {
  const initialized = useStore((state) => state.initialized);
  const refreshing = useStore((state) => state.refreshing);
  const windowEvents = useStore((state) => state.windowEvents);
  const dbEventCount = useStore((state) => state.dbState.eventCount);
  const categoryFilter = useStore((state) => state.categoryFilter);
  const setCategoryFilter = useStore((state) => state.setCategoryFilter);
  const goToToday = useStore((state) => state.goToToday);
  const loadDemoData = useStore((state) => state.loadDemoData);
  const demoLoading = useStore((state) => state.demoLoading);
  const openSettings = useStore((state) => state.openSettings);
  const chatOpen = useStore((state) => state.chatOpen);

  if (!initialized || refreshing || windowEvents.length > 0 || chatOpen) return null;

  const emptyDatabase = dbEventCount === 0;

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-[21rem] top-2 z-10 flex items-center justify-center p-4 sm:p-6">
      <div className="pointer-events-auto max-h-full w-full max-w-md overflow-y-auto rounded-2xl border border-white/[0.08] bg-[#0b1324]/85 p-7 text-center shadow-2xl backdrop-blur-xl">
        <div className="mx-auto mb-4 grid h-12 w-12 place-items-center rounded-2xl bg-gradient-to-br from-cyan-400/20 to-violet-500/20 text-cyan-200 ring-1 ring-cyan-400/20">
          <Sparkles className="h-6 w-6" />
        </div>
        <h2 className="text-lg font-semibold text-slate-100">
          {emptyDatabase ? 'Kalendern är tom' : 'Inget i de här veckorna'}
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-slate-400">
          {emptyDatabase
            ? 'Ladda exempeldata för att se 3D-vyn, eller skapa egna händelser via agenten.'
            : categoryFilter
              ? `Inga händelser i kategorin "${categoryFilter}" i de här veckorna.`
              : 'Dra i dagskuberna eller hoppa till aktuella veckor.'}
        </p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
          {categoryFilter && (
            <button
              type="button"
              onClick={() => setCategoryFilter(null)}
              className="rounded-xl border border-white/[0.08] bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:bg-white/[0.08]"
            >
              Rensa filter
            </button>
          )}
          {emptyDatabase && (
            <button
              type="button"
              onClick={() => void loadDemoData()}
              disabled={demoLoading}
              className="inline-flex items-center gap-2 rounded-xl bg-cyan-400 px-3.5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyan-300 disabled:opacity-60"
            >
              {demoLoading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Plus className="h-3.5 w-3.5" />
              )}
              Ladda exempeldata
            </button>
          )}
          {!emptyDatabase && (
            <button
              type="button"
              onClick={goToToday}
              className="rounded-xl border border-white/[0.08] bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:bg-white/[0.08]"
            >
              Visa aktuella veckor
            </button>
          )}
          <button
            type="button"
            onClick={() => openSettings(true)}
            className="rounded-xl border border-white/[0.08] bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:bg-white/[0.08]"
          >
            Inställningar
          </button>
        </div>
      </div>
    </div>
  );
}

function SceneHint() {
  const chatOpen = useStore((state) => state.chatOpen);
  if (chatOpen) return null;
  return (
    <div className="pointer-events-none absolute bottom-5 right-5 z-10 hidden items-center gap-4 rounded-xl border border-white/[0.05] bg-[#0a1120]/55 px-3 py-2 text-[10px] text-slate-500 backdrop-blur-md lg:flex">
      <span className="inline-flex items-center gap-1.5">
        <MousePointerClick className="h-3 w-3" /> Klicka på en stapel
      </span>
      <span>Dra för att scrolla tiden · Skrolla eller nyp för att zooma dagarna</span>
    </div>
  );
}

function Toasts() {
  const toasts = useStore((state) => state.toasts);
  const dismissToast = useStore((state) => state.dismissToast);

  if (toasts.length === 0) return null;

  return (
    <div className="pointer-events-none fixed left-1/2 top-28 z-[70] flex w-[min(92vw,34rem)] -translate-x-1/2 flex-col gap-2 sm:top-16">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={`pointer-events-auto flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs shadow-2xl backdrop-blur-xl animate-fade-up ${
            toast.kind === 'error'
              ? 'border-rose-400/25 bg-rose-950/85 text-rose-100'
              : toast.kind === 'success'
                ? 'border-emerald-400/25 bg-emerald-950/85 text-emerald-100'
                : 'border-white/[0.08] bg-slate-900/90 text-slate-200'
          }`}
        >
          {toast.kind === 'error' ? (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
          ) : toast.kind === 'success' ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
          ) : (
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-cyan-300" />
          )}
          <span className="min-w-0 flex-1 leading-relaxed">{toast.message}</span>
          <button
            type="button"
            onClick={() => dismissToast(toast.id)}
            className="rounded p-0.5 text-current/60 transition hover:bg-white/10 hover:text-current"
            aria-label="Stäng"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}

export default function App() {
  const initialized = useStore((state) => state.initialized);
  const initializing = useStore((state) => state.initializing);
  const initError = useStore((state) => state.initError);
  const initialize = useStore((state) => state.initialize);
  const visibleWeeks = useStore((state) => state.visibleWeeks);

  useEffect(() => {
    if (!initialized && !initializing && !initError) {
      void initialize();
    }
  }, [initialized, initializing, initError, initialize]);

  if (!initialized) return <BootScreen />;

  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-[#070b16] text-slate-100">
      <TopBar />
      <main
        className="relative min-h-0 flex-1 overflow-hidden"
        data-visible-weeks={visibleWeeks}
      >
        <CalendarCanvas />
        <div className="scene-vignette pointer-events-none absolute inset-0" />
        <SceneStats />
        <EmptyState />
        <EventInspector />
        <SceneHint />
      </main>
      <ChatDrawer />
      <SettingsModal />
      <Toasts />
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  CloudUpload,
  Info,
  ListChecks,
  Loader2,
  MessageSquare,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import { BendingWheelCanvas } from './viz/BendingWheelCanvas';
import { ChatDrawer } from './ui/ChatDrawer';
import { EventInspector } from './ui/EventInspector';
import { EventFormModal } from './ui/EventFormModal';
import { GraphSettingsModal } from './ui/GraphSettingsModal';
import { SettingsModal } from './ui/SettingsModal';
import { EVENT_CACHE_LIMIT, useStore } from './state/store';
import { colorForCategory } from './core/palette';
import { dateInputValue, formatRangeLabel } from './core/time';
import { MAX_PIXELS_PER_DAY, maxFlatPixelsPerDay, wheelGeometry } from './viz/gog/projection';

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
  const centerValue = useStore((state) =>
    dateInputValue(new Date(state.centerMs).toISOString()),
  );
  const jumpToDate = useStore((state) => state.jumpToDate);
  const goToToday = useStore((state) => state.goToToday);
  const panDays = useStore((state) => state.panDays);

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <div className="flex items-center rounded-xl border border-white/[0.07] bg-white/[0.03] p-0.5">
        <button
          type="button"
          onClick={() => panDays(-7)}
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
          title="Centrera vyn på idag"
        >
          <CalendarDays className="h-3.5 w-3.5 text-cyan-300" />
          Idag
        </button>
        <button
          type="button"
          onClick={() => panDays(7)}
          className="grid h-7 w-6 place-items-center rounded-lg text-slate-400 transition hover:bg-white/[0.06] hover:text-slate-100"
          title="Nästa vecka"
          aria-label="Nästa vecka"
        >
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
        <span className="mx-0.5 h-4 w-px bg-white/[0.07]" />
        <input
          type="date"
          value={centerValue}
          onChange={(event) => jumpToDate(event.target.value)}
          className="h-7 w-[7.6rem] rounded-lg border-0 bg-transparent px-1.5 text-[11px] text-slate-300 outline-none focus:bg-white/[0.04]"
          aria-label="Gå till datum"
          title="Centrera vyn på datumet"
        />
      </div>

      <MetricSelect />
      <CategoryMultiSelect />
      <MultiSelectToggle />
      <WheelZoomControl />
    </div>
  );
}

function WheelZoomControl() {
  const pixelsPerDay = useStore((state) => state.pixelsPerDay);
  const visibleDays = useStore((state) => state.visibleDays);
  const bend = useStore((state) => state.bend);
  const viewport = useStore((state) => state.viewport);
  const periodDays = useStore((state) => state.periodDays);
  const zoomBy = useStore((state) => state.zoomBy);
  const zoomToWheel = useStore((state) => state.zoomToWheel);
  const resetZoom = useStore((state) => state.resetZoom);
  const geometry = wheelGeometry(viewport.width, viewport.height);
  const wheel = bend > 0.98;
  const maxZoom = Math.min(
    MAX_PIXELS_PER_DAY,
    maxFlatPixelsPerDay(viewport.height, periodDays),
  );

  return (
    <div
      className="flex items-center rounded-xl border border-white/[0.07] bg-white/[0.03] p-0.5"
      role="group"
      aria-label="Zoom för tidslinjen och årshjulet"
    >
      <button
        type="button"
        onClick={() => zoomBy(0.8)}
        disabled={pixelsPerDay <= geometry.wheelPixelsPerDay + 1e-6}
        className="grid h-7 w-6 place-items-center rounded-lg text-slate-400 transition hover:bg-white/[0.06] hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent"
        title="Zooma ut mot årshjulet"
        aria-label="Zooma ut mot årshjulet"
      >
        <Minus className="h-3.5 w-3.5" />
      </button>
      <span className="min-w-[5.6rem] px-1.5 text-center text-[10px] font-medium tabular-nums text-slate-400">
        {Math.round(visibleDays)} d · {wheel ? 'hjul' : `${Math.round(bend * 100)} %`}
      </span>
      <button
        type="button"
        onClick={() => zoomBy(1.25)}
        disabled={pixelsPerDay >= maxZoom - 1e-6}
        className="grid h-7 w-6 place-items-center rounded-lg text-slate-400 transition hover:bg-white/[0.06] hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent"
        title="Zooma in tidslinjen"
        aria-label="Zooma in tidslinjen"
      >
        <Plus className="h-3.5 w-3.5" />
      </button>
      <span className="mx-0.5 h-4 w-px bg-white/[0.07]" />
      <button
        type="button"
        onClick={zoomToWheel}
        className={`inline-flex h-7 items-center gap-1 rounded-lg px-1.5 text-[10px] font-medium transition ${
          wheel
            ? 'bg-cyan-400/15 text-cyan-100'
            : 'text-slate-400 hover:bg-white/[0.06] hover:text-slate-100'
        }`}
        title="Visa det slutna årshjulet"
        aria-label="Visa det slutna årshjulet"
        aria-pressed={wheel}
      >
        <CircleDot className="h-3 w-3" />
        <span className="hidden md:inline">Årshjul</span>
      </button>
      <button
        type="button"
        onClick={resetZoom}
        className="inline-flex h-7 items-center gap-1 rounded-lg px-1.5 text-[10px] font-medium text-slate-400 transition hover:bg-white/[0.06] hover:text-slate-100"
        title="Återställ zoom"
        aria-label="Återställ zoom"
      >
        <RotateCcw className="h-3 w-3" />
        1:1
      </button>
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

function CategoryMultiSelect() {
  const categories = useStore((state) => state.dbState.categories);
  const categoryFilters = useStore((state) => state.categoryFilters);
  const setCategoryFilters = useStore((state) => state.setCategoryFilters);
  const toggleCategoryFilter = useStore((state) => state.toggleCategoryFilter);
  const selectAllVisibleEvents = useStore((state) => state.selectAllVisibleEvents);
  const palette = useStore((state) => state.graphConfig.palette);
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const label =
    categoryFilters.length === 0
      ? 'Alla kategorier'
      : categoryFilters.length === 1
        ? (categoryFilters[0] ?? '1 kategori')
        : `${categoryFilters.length} kategorier`;

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-haspopup="true"
        aria-expanded={open}
        className={`inline-flex h-8 max-w-[11rem] items-center gap-1 rounded-xl border px-2.5 text-[11px] font-medium transition ${
          categoryFilters.length > 0
            ? 'border-cyan-400/30 bg-cyan-400/10 text-cyan-100'
            : 'border-white/[0.07] bg-white/[0.03] text-slate-300 hover:bg-white/[0.05]'
        }`}
        title="Filtrera på en eller flera kategorier"
        aria-label={`Kategorifilter: ${label}`}
      >
        <span className="truncate">{label}</span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-slate-500 transition ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <div className="absolute left-0 top-full z-50 mt-1 w-64 overflow-hidden rounded-xl border border-white/[0.09] bg-[#0b1424]/98 shadow-2xl shadow-black/50 backdrop-blur-xl animate-fade-up">
          <button
            type="button"
            onClick={() => setCategoryFilters([])}
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-[11px] text-slate-200 transition hover:bg-white/[0.05]"
          >
            <span className="flex-1">Alla kategorier</span>
            {categoryFilters.length === 0 && <Check className="h-3.5 w-3.5 text-cyan-300" />}
          </button>
          <div className="max-h-64 overflow-y-auto border-t border-white/[0.05] p-1">
            {categories.length === 0 ? (
              <p className="px-2 py-2 text-[10px] text-slate-500">Inga kategorier i databasen.</p>
            ) : (
              categories.map((category) => {
                const active = categoryFilters.includes(category);
                return (
                  <button
                    key={category}
                    type="button"
                    onClick={() => toggleCategoryFilter(category)}
                    aria-pressed={active}
                    className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[11px] transition ${
                      active
                        ? 'bg-cyan-400/10 text-cyan-100'
                        : 'text-slate-300 hover:bg-white/[0.04] hover:text-slate-100'
                    }`}
                  >
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: colorForCategory(category, palette) }}
                    />
                    <span className="min-w-0 flex-1 truncate">{category}</span>
                    {active && <Check className="h-3.5 w-3.5 shrink-0 text-cyan-300" />}
                  </button>
                );
              })
            )}
          </div>
          {categoryFilters.length > 0 && (
            <button
              type="button"
              onClick={() => setCategoryFilters([])}
              className="w-full border-t border-white/[0.06] px-3 py-2 text-left text-[10px] font-medium text-cyan-300 transition hover:bg-cyan-400/10"
            >
              Rensa kategorifilter
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              selectAllVisibleEvents();
              setOpen(false);
            }}
            className="flex w-full items-center gap-1.5 border-t border-white/[0.06] px-3 py-2 text-left text-[10px] font-medium text-slate-300 transition hover:bg-white/[0.06] hover:text-slate-100"
          >
            <ListChecks className="h-3.5 w-3.5 text-cyan-300" />
            Välj alla händelser i vyn
          </button>
        </div>
      )}
    </div>
  );
}

function MultiSelectToggle() {
  const multiSelect = useStore((state) => state.multiSelect);
  const setMultiSelect = useStore((state) => state.setMultiSelect);

  return (
    <button
      type="button"
      onClick={() => setMultiSelect(!multiSelect)}
      aria-pressed={multiSelect}
      aria-label="Flerval av händelser"
      title="Flerval: klicka på flera händelser i grafen eller kalendern"
      className={`inline-flex h-8 items-center gap-1 rounded-xl border px-2 text-[10px] font-medium transition ${
        multiSelect
          ? 'border-cyan-400/30 bg-cyan-400/15 text-cyan-100'
          : 'border-white/[0.07] bg-white/[0.03] text-slate-400 hover:bg-white/[0.05] hover:text-slate-200'
      }`}
    >
      <ListChecks className="h-3.5 w-3.5" />
      <span className="hidden sm:inline">Multi</span>
    </button>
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
  const openEventForm = useStore((state) => state.openEventForm);
  const openGraphSettings = useStore((state) => state.openGraphSettings);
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
            Årshjul · lokal-först
          </div>
        </div>
      </div>

      <div className="order-3 w-full min-w-0 sm:order-2 sm:ml-auto sm:w-auto">
        <TimeControls />
      </div>

      <div className="order-2 ml-auto flex items-center gap-1.5 sm:order-3 sm:ml-0">
        <button
          type="button"
          onClick={() => openEventForm()}
          className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-cyan-400 px-2.5 text-[11px] font-semibold text-slate-950 transition hover:bg-cyan-300"
          title="Skapa en ny kalenderhändelse"
          aria-label="Ny händelse"
        >
          <Plus className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Ny händelse</span>
        </button>

        <button
          type="button"
          onClick={() => openGraphSettings(true)}
          className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-white/[0.07] bg-white/[0.03] px-2.5 text-[11px] font-medium text-slate-300 transition hover:bg-white/[0.06] hover:text-slate-100"
          title="Grafinställningar"
          aria-label="Grafinställningar"
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          <span className="hidden md:inline">Graf</span>
        </button>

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

function WheelStats() {
  const rangeLabel = useStore((state) => formatRangeLabel(state.window.from, state.window.to));
  const windowEventCount = useStore((state) => state.windowEvents.length);
  const categoryCount = useStore(
    (state) => state.categories.filter((category) => category.count > 0).length,
  );
  const windowMetricTotal = useStore((state) => state.windowMetricTotal);
  const visibleDays = useStore((state) => state.visibleDays);
  const truncated = useStore((state) => state.calendarTruncated);
  const refreshing = useStore((state) => state.refreshing);

  return (
    <div className="pointer-events-none absolute right-4 top-2 z-10 hidden max-w-[calc(100%-2rem)] select-none text-right sm:block">
      <div className="text-[11px] font-medium text-slate-300">{rangeLabel}</div>
      <div className="mt-0.5 flex flex-wrap items-center justify-end gap-x-2 gap-y-0.5 text-[10px] text-slate-500">
        {refreshing && <Loader2 className="h-3 w-3 animate-spin text-cyan-300" />}
        <span>{windowEventCount} händelser</span>
        <span>{Math.round(visibleDays)} dagar</span>
        <span>{categoryCount} kategorier</span>
        <span className="font-semibold text-cyan-300">
          {formatMetricValue(windowMetricTotal)}
        </span>
      </div>
      {truncated && (
        <div className="mt-0.5 text-[10px] text-amber-300/90">
          Visar de första {EVENT_CACHE_LIMIT.toLocaleString('sv-SE')} händelserna i det laddade
          intervallet.
        </div>
      )}
    </div>
  );
}

function EmptyState() {
  const initialized = useStore((state) => state.initialized);
  const refreshing = useStore((state) => state.refreshing);
  const windowEventCount = useStore((state) => state.windowEvents.length);
  const dbEventCount = useStore((state) => state.dbState.eventCount);
  const categoryFilters = useStore((state) => state.categoryFilters);
  const setCategoryFilters = useStore((state) => state.setCategoryFilters);
  const goToToday = useStore((state) => state.goToToday);
  const loadDemoData = useStore((state) => state.loadDemoData);
  const demoLoading = useStore((state) => state.demoLoading);
  const openSettings = useStore((state) => state.openSettings);
  const openEventForm = useStore((state) => state.openEventForm);
  const chatOpen = useStore((state) => state.chatOpen);

  if (!initialized || refreshing || windowEventCount > 0 || chatOpen) return null;

  const emptyDatabase = dbEventCount === 0;

  return (
    <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-4 sm:p-6">
      <div className="pointer-events-auto max-h-full w-full max-w-md overflow-y-auto rounded-2xl border border-white/[0.08] bg-[#0b1324]/85 p-7 text-center shadow-2xl backdrop-blur-xl">
        <div className="mx-auto mb-4 grid h-12 w-12 place-items-center rounded-2xl bg-gradient-to-br from-cyan-400/20 to-violet-500/20 text-cyan-200 ring-1 ring-cyan-400/20">
          <Sparkles className="h-6 w-6" />
        </div>
        <h2 className="text-lg font-semibold text-slate-100">
          {emptyDatabase ? 'Kalendern är tom' : 'Inget i de här veckorna'}
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-slate-400">
          {emptyDatabase
            ? 'Skapa din första händelse, ladda exempeldata för att se tidslinjen och det böjbara årshjulet, eller importera väder under Inställningar → API-data.'
            : categoryFilters.length > 0
              ? `Inga händelser i de valda kategorierna (${categoryFilters.join(', ')}) i det här tidsfönstret.`
              : 'Dra i tidslinjen, klicka på en dag i veckokalendern eller zooma ut mot årshjulet.'}
        </p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
          {categoryFilters.length > 0 && (
            <button
              type="button"
              onClick={() => setCategoryFilters([])}
              className="rounded-xl border border-white/[0.08] bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:bg-white/[0.08]"
            >
              Rensa filter
            </button>
          )}
          <button
            type="button"
            onClick={() => openEventForm()}
            className="inline-flex items-center gap-2 rounded-xl bg-cyan-400 px-3.5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyan-300"
          >
            <Plus className="h-3.5 w-3.5" />
            Skapa händelse
          </button>
          {emptyDatabase && (
            <button
              type="button"
              onClick={() => void loadDemoData()}
              disabled={demoLoading}
              className="inline-flex items-center gap-2 rounded-xl border border-white/[0.08] bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:bg-white/[0.08] disabled:opacity-60"
            >
              {demoLoading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5 text-cyan-300" />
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
              Visa idag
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

function Toasts() {
  const toasts = useStore((state) => state.toasts);
  const dismissToast = useStore((state) => state.dismissToast);

  if (toasts.length === 0) return null;

  return (
    <div className="pointer-events-none fixed left-1/2 top-40 z-[70] flex w-[min(92vw,34rem)] -translate-x-1/2 flex-col gap-2 sm:top-16">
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

  useEffect(() => {
    if (!initialized && !initializing && !initError) {
      void initialize();
    }
  }, [initialized, initializing, initError, initialize]);

  if (!initialized) return <BootScreen />;

  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-[#070b16] text-slate-100">
      <TopBar />
      <main className="relative min-h-0 flex-1 overflow-hidden">
        <BendingWheelCanvas />
        <div className="wheel-vignette pointer-events-none absolute inset-0" />
        <WheelStats />
        <EmptyState />
        <EventInspector />
      </main>
      <ChatDrawer />
      <EventFormModal />
      <GraphSettingsModal />
      <SettingsModal />
      <Toasts />
    </div>
  );
}

import React, { useEffect, useState } from 'react';
import { RefreshCw, Settings, RotateCcw, Layers, ChevronDown, CalendarPlus } from 'lucide-react';
import { useAppStore } from './state/store';
import { getAppKernel } from './state/kernel';
import { useViewportZoom, viewportStore } from './state/viewportStore';
import { defaultEventRange } from './core/eventDraft';
import { BendingWheelCanvas } from './viz/BendingWheelCanvas';
import { dominantColumnStep } from './viz/columnScale';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { EventComposer } from './ui/EventComposer';
import { CellPostList } from './ui/CellPostList';
import { ChatDrawer } from './ui/ChatDrawer';
import { SettingsModal } from './ui/SettingsModal';
import { ViewsMenu } from './ui/ViewsMenu';
import { VizEditBar } from './ui/VizEditBar';
import { useDisableHistorySwipe } from './ui/useDisableHistorySwipe';

export const App: React.FC = () => {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [viewsOpen, setViewsOpen] = useState(false);
  useDisableHistorySwipe();

  const initialize = useAppStore((s) => s.initialize);
  const zoomLabel = useViewportZoom(1);
  const resetCamera = useAppStore((s) => s.resetCamera);
  const triggerSync = useAppStore((s) => s.triggerSync);
  const isSyncing = useAppStore((s) => s.isSyncing);
  const statusMessage = useAppStore((s) => s.statusMessage);
  const reloadAtoms = useAppStore((s) => s.reloadAtoms);
  const activeViewName = useAppStore(
    (s) => s.views.find((view) => view.id === s.activeViewId)?.name ?? 'Vy'
  );

  useEffect(() => {
    void initialize();
  }, [initialize]);

  // Hämtar data för kopplingar vars intervall passerat — appen sköter det själv,
  // utan att agenten behöver köras, och serialiserar via fliklås mellan öppna flikar.
  useEffect(() => {
    let cancelled = false;

    const tick = async () => {
      try {
        const { written } = await getAppKernel().connections.refreshDue();
        if (!cancelled && written > 0) await reloadAtoms();
      } catch {
        // Databasen kanske inte är initierad än; nästa kontroll försöker igen.
      }
    };

    void tick();
    const timer = window.setInterval(() => void tick(), 60_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void tick();
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [reloadAtoms]);

  return (
    <div className="relative w-full h-full bg-black overflow-hidden">
      <header
        className="fixed inset-x-0 top-0 z-20 flex items-center justify-between px-4 py-3 pointer-events-none"
        style={{
          paddingTop: 'calc(env(safe-area-inset-top, 0px) + 0.75rem)',
          paddingLeft: 'calc(env(safe-area-inset-left, 0px) + 1rem)',
          paddingRight: 'calc(env(safe-area-inset-right, 0px) + 1rem)',
        }}
      >
        <button
          onClick={() => setViewsOpen(true)}
          title={`Vyer – ${activeViewName}`}
          className="pointer-events-auto flex min-w-0 shrink items-center gap-2 rounded-full border border-zinc-800 bg-zinc-900/85 px-3 py-1.5 backdrop-blur hover:bg-zinc-800"
        >
          <Layers className="h-4 w-4 shrink-0 text-sky-400" />
          <span className="min-w-0 max-w-[7rem] truncate text-xs font-semibold text-zinc-100 sm:max-w-[10rem]">
            {activeViewName}
          </span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
        </button>

        <div className="pointer-events-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
          <button
            onClick={() => {
              const state = useAppStore.getState();
              const viewport = viewportStore.getSnapshot();
              const range = defaultEventRange(
                viewport.centerTime,
                dominantColumnStep(state.calendar, viewport.camera.zoom).unit
              );
              state.openEventDraft(range.startMs, range.endMs);
            }}
            className="rounded-full border border-zinc-800 bg-zinc-900/85 p-2 text-zinc-300 backdrop-blur hover:bg-zinc-800"
            title="Ny händelse"
          >
            <CalendarPlus className="h-4 w-4" />
          </button>

          <button
            onClick={resetCamera}
            className="flex items-center gap-1.5 rounded-full border border-zinc-800 bg-zinc-900/85 px-3 py-1.5 text-xs font-medium text-zinc-200 backdrop-blur hover:bg-zinc-800"
            title="Återställ översiktsvy (1.0x)"
          >
            <RotateCcw className="h-3.5 w-3.5 text-sky-400" />
            <span>{zoomLabel.toFixed(1)}x</span>
          </button>

          <button
            onClick={triggerSync}
            disabled={isSyncing}
            className="rounded-full border border-zinc-800 bg-zinc-900/85 p-2 text-zinc-300 backdrop-blur hover:bg-zinc-800 disabled:opacity-50"
            title="Synka med GitHub"
          >
            <RefreshCw className={`h-4 w-4 ${isSyncing ? 'animate-spin text-sky-400' : ''}`} />
          </button>

          <button
            onClick={() => setSettingsOpen(true)}
            className="rounded-full border border-zinc-800 bg-zinc-900/85 p-2 text-zinc-300 backdrop-blur hover:bg-zinc-800"
            title="Inställningar"
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>
      </header>

      {statusMessage && (
        <div className="fixed top-14 left-1/2 -translate-x-1/2 z-20 rounded-full border border-zinc-800 bg-zinc-900/90 px-3 py-1 text-xs text-zinc-300">
          {statusMessage}
        </div>
      )}

      <main className="w-full h-full">
        <ErrorBoundary title="Kunde inte rita årshjulet" onReset={resetCamera}>
          <BendingWheelCanvas />
        </ErrorBoundary>
      </main>

      <ErrorBoundary title="Ett panel-fel inträffade">
        <EventComposer />
        <CellPostList />
        <VizEditBar />
        <ChatDrawer />
        <ViewsMenu open={viewsOpen} onClose={() => setViewsOpen(false)} />
        <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      </ErrorBoundary>
    </div>
  );
};

export default App;

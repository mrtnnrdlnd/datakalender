import React, { useEffect, useState } from 'react';
import { RefreshCw, Settings, RotateCcw, Database, Plus } from 'lucide-react';
import { useAppStore, useVisibleAtoms } from './state/store';
import { refreshDueConnections } from './core/connections';
import { BendingWheelCanvas } from './viz/BendingWheelCanvas';
import { EventInspector } from './ui/EventInspector';
import { ChatDrawer } from './ui/ChatDrawer';
import { SettingsModal } from './ui/SettingsModal';

export const App: React.FC = () => {
  const [settingsOpen, setSettingsOpen] = useState(false);

  const initialize = useAppStore((s) => s.initialize);
  const atoms = useVisibleAtoms();
  const totalAtoms = useAppStore((s) => s.atoms.length);
  const loadDemoData = useAppStore((s) => s.loadDemoData);
  const centerTime = useAppStore((s) => s.centerTime);
  const camera = useAppStore((s) => s.camera);
  const resetCamera = useAppStore((s) => s.resetCamera);
  const triggerSync = useAppStore((s) => s.triggerSync);
  const isSyncing = useAppStore((s) => s.isSyncing);
  const statusMessage = useAppStore((s) => s.statusMessage);
  const reloadAtoms = useAppStore((s) => s.reloadAtoms);
  const views = useAppStore((s) => s.views);
  const activeViewId = useAppStore((s) => s.activeViewId);
  const activateView = useAppStore((s) => s.activateView);
  const createView = useAppStore((s) => s.createView);

  useEffect(() => {
    initialize();
  }, [initialize]);

  // Hämtar data för kopplingar vars intervall passerat — appen sköter det själv,
  // utan att agenten behöver köras. Bara medan fliken är öppen.
  useEffect(() => {
    let cancelled = false;

    const tick = async () => {
      try {
        const { written } = await refreshDueConnections();
        if (!cancelled && written > 0) await reloadAtoms();
      } catch {
        // Databasen kanske inte är initierad än; nästa kontroll försöker igen.
      }
    };

    void tick();
    const timer = window.setInterval(tick, 60_000);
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
    <div className="relative w-full h-full bg-[#060b14] overflow-hidden">
      <header
        className="fixed inset-x-0 top-0 z-20 flex items-center justify-between px-4 py-3 pointer-events-none"
        style={{
          paddingTop: 'calc(env(safe-area-inset-top, 0px) + 0.75rem)',
          paddingLeft: 'calc(env(safe-area-inset-left, 0px) + 1rem)',
          paddingRight: 'calc(env(safe-area-inset-right, 0px) + 1rem)',
        }}
      >
        <div className="pointer-events-auto flex items-center gap-2 rounded-full border border-zinc-800 bg-zinc-900/85 px-3.5 py-1.5 backdrop-blur">
          <span className="text-xs font-semibold text-zinc-100">
            {new Date(centerTime).toLocaleDateString('sv-SE', {
              year: 'numeric',
              month: 'short',
            })}
          </span>
          <span className="text-xs text-zinc-400">
            {atoms.length === totalAtoms
              ? `${atoms.length} poster`
              : `${atoms.length} av ${totalAtoms} poster`}
          </span>
          {atoms.length === 0 && (
            <button
              onClick={loadDemoData}
              className="ml-1 flex items-center gap-1 rounded-full bg-sky-500/20 px-2 py-0.5 text-[11px] font-medium text-sky-300 hover:bg-sky-500/30"
            >
              <Database className="h-3 w-3" />
              <span>Ladda demodata</span>
            </button>
          )}
        </div>

        <div className="pointer-events-auto flex items-center gap-1 rounded-full border border-zinc-800 bg-zinc-900/85 px-2 py-1 backdrop-blur">
          <select
            value={activeViewId}
            onChange={(e) => activateView(e.target.value)}
            title="Aktiv vy"
            className="max-w-[9rem] bg-transparent text-xs font-medium text-zinc-100 outline-none"
          >
            {views.map((view) => (
              <option key={view.id} value={view.id} className="bg-zinc-900 text-zinc-100">
                {view.name}
              </option>
            ))}
          </select>
          <button
            onClick={() => createView()}
            title="Ny vy"
            className="rounded-full p-0.5 text-sky-300 hover:bg-zinc-800"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="pointer-events-auto flex items-center gap-2">
          <button
            onClick={resetCamera}
            className="flex items-center gap-1.5 rounded-full border border-zinc-800 bg-zinc-900/85 px-3 py-1.5 text-xs font-medium text-zinc-200 backdrop-blur hover:bg-zinc-800"
            title="Återställ översiktsvy (1.0x)"
          >
            <RotateCcw className="h-3.5 w-3.5 text-sky-400" />
            <span>{camera.zoom.toFixed(1)}x</span>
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
        <BendingWheelCanvas />
      </main>

      <EventInspector />
      <ChatDrawer />
      <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </div>
  );
};

export default App;

import React from 'react';
import { CalendarPlus, Pencil, X, Trash2 } from 'lucide-react';
import { useAppStore } from '../state/store';
import { appendAtoms } from '../core/storage';

export const EventInspector: React.FC = () => {
  const atom = useAppStore((s) => s.selectedAtom);
  const selectAtom = useAppStore((s) => s.selectAtom);
  const reloadAtoms = useAppStore((s) => s.reloadAtoms);
  const openEventDraft = useAppStore((s) => s.openEventDraft);
  const openEventEdit = useAppStore((s) => s.openEventEdit);

  if (!atom) return null;

  const handleAddSameDay = () => {
    const startMs = Date.parse(atom.start);
    if (!Number.isFinite(startMs)) return;
    const endMs = atom.end ? Date.parse(atom.end) : Number.NaN;
    openEventDraft(
      startMs,
      Number.isFinite(endMs) && endMs > startMs ? endMs : startMs + 3_600_000
    );
  };

  const handleDelete = async () => {
    const now = new Date().toISOString();
    await appendAtoms([
      {
        ...atom,
        updated_at: now,
        deleted_at: now,
      },
    ]);
    selectAtom(null);
    await reloadAtoms();
  };

  return (
    <div className="fixed inset-x-3 bottom-20 z-30 rounded-2xl border border-zinc-800 bg-zinc-900/95 p-4 shadow-2xl backdrop-blur">
      <div className="flex items-start justify-between gap-2">
        <div>
          <span className="inline-block rounded-full bg-sky-500/15 px-2.5 py-0.5 text-xs font-medium text-sky-400">
            {atom.stream}
          </span>
          <h3 className="mt-1 text-sm font-semibold text-zinc-100">
            {atom.note || 'Namnlös post'}
          </h3>
          <p className="text-xs text-zinc-400">
            {new Date(atom.start).toLocaleString('sv-SE', { dateStyle: 'medium', timeStyle: 'short' })}
            {atom.end
              ? ` – ${new Date(atom.end).toLocaleTimeString('sv-SE', { timeStyle: 'short' })}`
              : ''}
          </p>
        </div>

        <div className="flex items-center gap-1">
          <button
            onClick={() => openEventEdit(atom)}
            className="rounded-lg p-2 text-zinc-400 hover:bg-sky-500/10 hover:text-sky-400"
            title="Redigera post"
          >
            <Pencil className="h-4 w-4" />
          </button>
          <button
            onClick={handleAddSameDay}
            className="rounded-lg p-2 text-zinc-400 hover:bg-sky-500/10 hover:text-sky-400"
            title="Ny händelse samma dag"
          >
            <CalendarPlus className="h-4 w-4" />
          </button>
          <button
            onClick={handleDelete}
            className="rounded-lg p-2 text-zinc-400 hover:bg-red-500/10 hover:text-red-400"
            title="Radera post"
          >
            <Trash2 className="h-4 w-4" />
          </button>
          <button
            onClick={() => selectAtom(null)}
            className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {Object.keys(atom.values).length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {Object.entries(atom.values).map(([k, v]) => (
            <div key={k} className="rounded-lg bg-zinc-800/80 px-2.5 py-1 text-xs">
              <span className="text-zinc-400">{k}: </span>
              <span className="font-semibold text-zinc-100">{v}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

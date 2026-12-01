import React, { useEffect } from 'react';
import { CalendarPlus, Pencil, X } from 'lucide-react';
import type { Atom } from '../core/schema';
import { MS_PER_HOUR } from '../core/datetime';
import { useAppStore } from '../state/store';

function cellLabel(startMs: number, endMs: number): string {
  const start = new Date(startMs);
  const date = start.toLocaleDateString('sv-SE', { dateStyle: 'medium', timeZone: 'UTC' });
  if (endMs - startMs > MS_PER_HOUR) return date;

  const hour = String(start.getUTCHours()).padStart(2, '0');
  return `${date} kl. ${hour}:00`;
}

function timeLabel(atom: Atom): string {
  const start = new Date(atom.start).toLocaleTimeString('sv-SE', { timeStyle: 'short' });
  if (!atom.end) return start;

  const end = new Date(atom.end).toLocaleTimeString('sv-SE', { timeStyle: 'short' });
  return `${start}–${end}`;
}

function valuesLabel(atom: Atom): string {
  const entries = Object.entries(atom.values);
  if (entries.length === 0) return '';
  return entries
    .slice(0, 3)
    .map(([key, value]) => `${key}: ${value}`)
    .join(' · ');
}

/** Väljare när flera poster ligger i samma kalendercell. */
export const CellPostList: React.FC = () => {
  const selection = useAppStore((s) => s.cellSelection);
  const openEventEdit = useAppStore((s) => s.openEventEdit);
  const closeCellSelection = useAppStore((s) => s.closeCellSelection);
  const openEventDraft = useAppStore((s) => s.openEventDraft);

  useEffect(() => {
    if (!selection) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeCellSelection();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selection, closeCellSelection]);

  if (!selection) return null;

  const atoms = [...selection.atoms].sort(
    (a, b) => Date.parse(a.start) - Date.parse(b.start)
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-3 backdrop-blur-sm sm:items-center sm:p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeCellSelection();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Poster i cellen"
        className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-2xl border border-zinc-800 bg-zinc-950 p-5 shadow-2xl"
      >
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-zinc-100">
              {cellLabel(selection.startMs, selection.endMs)}
            </h2>
            <p className="text-xs text-zinc-500">
              {atoms.length === 1 ? '1 post' : `${atoms.length} poster`}
            </p>
          </div>
          <button
            type="button"
            onClick={closeCellSelection}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800"
            aria-label="Stäng"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-2">
          {atoms.map((atom) => {
            const values = valuesLabel(atom);
            return (
              <button
                key={atom.id}
                type="button"
                onClick={() => openEventEdit(atom)}
                title="Redigera posten"
                className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-left hover:border-sky-500/50 hover:bg-zinc-800"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-medium text-zinc-100">
                    {atom.note || 'Namnlös post'}
                  </span>
                  <span className="flex shrink-0 items-center gap-1 text-xs text-zinc-400">
                    {timeLabel(atom)}
                    <Pencil className="h-3 w-3 text-zinc-500" />
                  </span>
                </div>
                <div className="mt-1 flex items-center gap-2">
                  <span className="shrink-0 rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-medium text-sky-400">
                    {atom.stream}
                  </span>
                  {values && (
                    <span className="truncate text-[11px] text-zinc-500">{values}</span>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        <div className="mt-4 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => openEventDraft(selection.startMs, selection.endMs)}
            className="flex items-center gap-1.5 rounded-xl border border-zinc-700 px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
          >
            <CalendarPlus className="h-3.5 w-3.5" />
            Ny händelse
          </button>
          <button
            type="button"
            onClick={closeCellSelection}
            className="rounded-xl border border-zinc-700 px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
          >
            Stäng
          </button>
        </div>
      </div>
    </div>
  );
};

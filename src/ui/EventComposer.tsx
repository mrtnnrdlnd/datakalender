import React, { useEffect, useMemo, useState } from 'react';
import { CalendarPlus, Pencil, Plus, Trash2, X } from 'lucide-react';
import type { EventDraft } from '../core/eventDraft';
import { composeEventAtom, deleteEventAtom, parseMetricRows, MetricRow } from '../core/eventForm';
import { getAppKernel } from '../state/kernel';
import { useAppStore } from '../state/store';

function toInputValue(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(
    d.getMinutes()
  )}`;
}

function fromInputValue(value: string): number {
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : Number.NaN;
}

function newAtomId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `event-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function newRowId(): string {
  return `row-${Math.random().toString(36).slice(2, 10)}`;
}

/** Snabbregistrering som öppnas när man klickar på en kalendercell. */
export const EventComposer: React.FC = () => {
  const draft = useAppStore((s) => s.eventDraft);
  if (!draft) return null;
  return (
    <EventComposerForm
      key={`${draft.atom?.id ?? 'new'}:${draft.startMs}:${draft.endMs}`}
      draft={draft}
    />
  );
};

const EventComposerForm: React.FC<{ draft: EventDraft }> = ({ draft }) => {
  const atoms = useAppStore((s) => s.atoms);
  const views = useAppStore((s) => s.views);
  const activeViewId = useAppStore((s) => s.activeViewId);
  const closeEventDraft = useAppStore((s) => s.closeEventDraft);

  const editing = draft.atom;
  const activeView = views.find((view) => view.id === activeViewId);
  const streamOptions = useMemo(() => {
    const streams = new Set<string>();
    for (const atom of atoms) streams.add(atom.stream);
    for (const stream of activeView?.streams ?? []) streams.add(stream);
    return [...streams].sort((a, b) => a.localeCompare(b, 'sv'));
  }, [atoms, activeView?.streams]);
  const metricOptions = useMemo(() => {
    const metrics = new Set<string>();
    for (const atom of atoms) {
      for (const key of Object.keys(atom.values)) metrics.add(key);
    }
    return [...metrics].sort((a, b) => a.localeCompare(b, 'sv'));
  }, [atoms]);

  const defaultStream =
    activeView?.streams.find((stream) => /^kalender/i.test(stream)) ?? 'kalender';

  const [title, setTitle] = useState(editing?.note ?? '');
  const [stream, setStream] = useState(editing?.stream ?? defaultStream);
  const [start, setStart] = useState(() => {
    const ms = editing ? Date.parse(editing.start) : draft.startMs;
    return toInputValue(Number.isFinite(ms) ? ms : draft.startMs);
  });
  const [end, setEnd] = useState(() => {
    if (!editing) return toInputValue(draft.endMs);
    if (!editing.end) return '';
    const ms = Date.parse(editing.end);
    return Number.isFinite(ms) ? toInputValue(ms) : '';
  });
  const [rows, setRows] = useState<MetricRow[]>(() => {
    const existing = editing
      ? Object.entries(editing.values).map(([key, value]) => ({
          id: newRowId(),
          key,
          value: String(value),
        }))
      : [];
    return existing.length > 0 ? existing : [{ id: newRowId(), key: '', value: '' }];
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeEventDraft();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [closeEventDraft]);

  const updateRow = (id: string, patch: Partial<MetricRow>) => {
    setRows((current) => current.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  };

  const addRow = () => {
    setRows((current) => [...current, { id: newRowId(), key: '', value: '' }]);
  };

  const removeRow = (id: string) => {
    setRows((current) => current.filter((row) => row.id !== id));
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;

    const trimmedTitle = title.trim();
    const trimmedStream = stream.trim();
    const startMs = fromInputValue(start);
    const endMs = end.trim() ? fromInputValue(end) : null;
    const parsedValues = parseMetricRows(rows);

    if (!trimmedStream) {
      setError('Ange en stream, t.ex. "kalender".');
      return;
    }
    if (!Number.isFinite(startMs)) {
      setError('Ange en giltig starttid.');
      return;
    }
    if (endMs !== null && (!Number.isFinite(endMs) || endMs < startMs)) {
      setError('Sluttiden måste vara efter starttiden.');
      return;
    }
    if (!parsedValues.ok) {
      setError(parsedValues.error);
      return;
    }
    if (!trimmedTitle && Object.keys(parsedValues.values).length === 0) {
      setError('Skriv en titel eller lägg till ett mätvärde.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const atom = composeEventAtom({
        existing: editing,
        id: newAtomId(),
        stream: trimmedStream,
        title: trimmedTitle,
        startMs,
        endMs,
        tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Stockholm',
        values: parsedValues.values,
      });

      await getAppKernel().atoms.appendAtoms([atom]);

      // Gör streamen synlig i vyn, så att posten inte filtreras bort.
      const state = useAppStore.getState();
      const view = state.views.find((entry) => entry.id === state.activeViewId);
      if (view && !view.streams.includes(trimmedStream)) {
        state.setViewStreams(view.id, [...view.streams, trimmedStream]);
      }
      await state.reloadAtoms();
      state.selectAtom(atom);
      state.closeEventDraft();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Kunde inte spara händelsen.');
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!editing || saving) return;
    if (!confirmingDelete) {
      setConfirmingDelete(true);
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const now = new Date().toISOString();
      await getAppKernel().atoms.appendAtoms([deleteEventAtom(editing, now)]);

      const state = useAppStore.getState();
      await state.reloadAtoms();
      state.selectAtom(null);
      state.closeEventDraft();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Kunde inte ta bort händelsen.');
      setConfirmingDelete(false);
      setSaving(false);
    }
  };

  return (
    <div
      role="presentation"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-3 backdrop-blur-sm sm:items-center sm:p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeEventDraft();
      }}
    >
      <form
        onSubmit={handleSubmit}
        role="dialog"
        aria-modal="true"
        aria-label={editing ? 'Redigera händelse' : 'Ny händelse'}
        style={{ colorScheme: 'dark' }}
        className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-2xl border border-zinc-800 bg-zinc-950 p-5 shadow-2xl"
      >
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            {editing ? (
              <Pencil className="h-5 w-5 text-sky-400" />
            ) : (
              <CalendarPlus className="h-5 w-5 text-sky-400" />
            )}
            <h2 className="text-base font-semibold text-zinc-100">
              {editing ? 'Redigera händelse' : 'Ny händelse'}
            </h2>
          </div>
          <button
            type="button"
            onClick={closeEventDraft}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800"
            aria-label="Stäng"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <label className="block text-xs font-medium text-zinc-400">
          Titel
          <input
            // Dialogen flyttar fokus hit när den öppnas, som WAI-ARIA-mönstret för modaler kräver.
            // eslint-disable-next-line jsx-a11y/no-autofocus
            autoFocus
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="t.ex. Kaffe, möte, träning"
            className="mt-1 w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-sky-500"
          />
        </label>

        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block text-xs font-medium text-zinc-400">
            Start
            <input
              type="datetime-local"
              value={start}
              onChange={(event) => setStart(event.target.value)}
              className="mt-1 w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-sky-500"
            />
          </label>
          <label className="block text-xs font-medium text-zinc-400">
            Slut
            <input
              type="datetime-local"
              value={end}
              onChange={(event) => setEnd(event.target.value)}
              className="mt-1 w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-sky-500"
            />
          </label>
        </div>

        <label className="mt-3 block text-xs font-medium text-zinc-400">
          Stream
          <input
            list="event-composer-streams"
            value={stream}
            onChange={(event) => setStream(event.target.value)}
            placeholder="kalender"
            className="mt-1 w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-sky-500"
          />
        </label>
        <datalist id="event-composer-streams">
          {streamOptions.map((option) => (
            <option key={option} value={option} />
          ))}
        </datalist>

        <div className="mt-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-zinc-400">Mätvärden</span>
            <button
              type="button"
              onClick={addRow}
              className="flex items-center gap-1 text-xs font-medium text-sky-400 hover:text-sky-300"
            >
              <Plus className="h-3.5 w-3.5" />
              Lägg till
            </button>
          </div>

          {rows.length === 0 ? (
            <p className="mt-1 text-xs text-zinc-500">Inga mätvärden.</p>
          ) : (
            <div className="mt-1 space-y-2">
              {rows.map((row) => (
                <div key={row.id} className="grid grid-cols-[1fr_5.5rem_auto] gap-2">
                  <input
                    list="event-composer-metrics"
                    value={row.key}
                    onChange={(event) => updateRow(row.id, { key: event.target.value })}
                    placeholder="t.ex. caffeine_mg"
                    className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-sky-500"
                  />
                  <input
                    type="text"
                    inputMode="decimal"
                    value={row.value}
                    onChange={(event) => updateRow(row.id, { value: event.target.value })}
                    placeholder="100"
                    className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-sky-500"
                  />
                  <button
                    type="button"
                    onClick={() => removeRow(row.id)}
                    className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-800 hover:text-red-400"
                    title="Ta bort mätvärdet"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
          <datalist id="event-composer-metrics">
            {metricOptions.map((option) => (
              <option key={option} value={option} />
            ))}
          </datalist>
        </div>

        {error && (
          <p role="alert" className="mt-3 rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-300">
            {error}
          </p>
        )}

        <div className="mt-4 flex items-center justify-between gap-2">
          {editing ? (
            confirmingDelete ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleDelete}
                  disabled={saving}
                  className="flex items-center gap-1 rounded-xl bg-red-500/20 border border-red-500/50 px-3 py-2 text-xs font-semibold text-red-300 hover:bg-red-500/30 disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Bekräfta
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingDelete(false)}
                  disabled={saving}
                  className="rounded-xl border border-zinc-700 px-2.5 py-2 text-xs text-zinc-400 hover:bg-zinc-800"
                >
                  Nej
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={handleDelete}
                disabled={saving}
                className="flex items-center gap-1.5 rounded-xl border border-red-500/30 px-3 py-2 text-xs font-medium text-red-400 hover:bg-red-500/10 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Ta bort
              </button>
            )
          ) : (
            <span />
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={closeEventDraft}
              className="rounded-xl border border-zinc-700 px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
            >
              Avbryt
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-sky-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-sky-400 disabled:opacity-50"
            >
              {saving ? 'Sparar…' : editing ? 'Spara ändringar' : 'Spara händelse'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};

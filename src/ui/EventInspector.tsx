import { useState } from 'react';
import {
  Check,
  Clock,
  Loader2,
  MessageSquare,
  Pencil,
  Tag as TagIcon,
  Trash2,
  X,
} from 'lucide-react';
import { useStore } from '../state/store';
import { colorForCategory } from '../core/palette';
import { formatInTimeZone, humanDuration } from '../core/time';
import { PlotChart } from '../viz/PlotChart';
import type { PlotChartSpec, PlotRow } from '../viz/gog/schema';

const METRIC_SPEC: PlotChartSpec = {
  kind: 'bar',
  x: 'mätvärde',
  y: 'värde',
  color: '#38bdf8',
  title: 'Mätvärden',
  height: 124,
};

function formatNumber(value: number): string {
  return new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 2 }).format(value);
}

export function EventInspector() {
  const selectedId = useStore((state) => state.selectedEventId);
  const event = useStore((state) => {
    if (!state.selectedEventId) return null;
    return state.windowEvents.find((item) => item.id === state.selectedEventId) ?? null;
  });
  const metricKey = useStore((state) => state.metricKey);
  const palette = useStore((state) => state.graphConfig.palette);
  const selectEvent = useStore((state) => state.selectEvent);
  const deleteEvent = useStore((state) => state.deleteEvent);
  const openEventForm = useStore((state) => state.openEventForm);
  const setChatDraft = useStore((state) => state.setChatDraft);
  const toggleChat = useStore((state) => state.toggleChat);

  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);

  if (!selectedId || !event) return null;

  const color = colorForCategory(event.category, palette);
  const durationMinutes = event.end
    ? Math.round((Date.parse(event.end) - Date.parse(event.start)) / 60000)
    : null;
  const metricEntries = Object.entries(event.metrics).sort(([a], [b]) => a.localeCompare(b));
  const metricData: PlotRow[] = metricEntries.map(([key, value]) => ({
    mätvärde: key,
    värde: value,
  }));

  const askAgent = () => {
    setChatDraft(
      `Berätta mer om händelsen "${event.title}" (id ${event.id}) och föreslå vad jag kan förbättra.`,
    );
    toggleChat(true);
  };

  const handleDelete = async () => {
    if (!confirming) {
      setConfirming(true);
      return;
    }
    setDeleting(true);
    await deleteEvent(event.id);
    setDeleting(false);
  };

  return (
    <div className="absolute right-4 top-4 z-20 max-h-[calc(100%-2rem)] w-[21.5rem] max-w-[calc(100%-2rem)] animate-fade-up overflow-y-auto sm:top-32 sm:max-h-[calc(100%-9rem)]">
      <div className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#0b1324]/92 shadow-2xl shadow-black/40 backdrop-blur-xl">
        <div className="h-1 w-full" style={{ backgroundColor: color }} />
        <div className="p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-500">
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} />
                {event.category}
              </div>
              <h2 className="mt-1 text-[15px] font-semibold leading-snug text-slate-100">
                {event.title}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => selectEvent(null)}
              className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-slate-500 transition hover:bg-white/[0.06] hover:text-slate-200"
              aria-label="Stäng detaljvyn"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-3 space-y-2 rounded-xl border border-white/[0.05] bg-white/[0.02] p-2.5">
            <div className="flex items-start gap-2 text-[11px] text-slate-300">
              <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cyan-300/80" />
              <div>
                <div>
                  {formatInTimeZone(event.start, event.timezone, {
                    weekday: 'long',
                    day: 'numeric',
                    month: 'long',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                  {event.end &&
                    ` – ${formatInTimeZone(event.end, event.timezone, {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}`}
                </div>
                <div className="mt-0.5 text-[10px] text-slate-500">
                  {durationMinutes !== null ? humanDuration(durationMinutes) : 'Ingen sluttid'} ·{' '}
                  {event.timezone}
                </div>
              </div>
            </div>
            <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500">
              <span>UTC</span>
              <span className="font-mono text-slate-400">
                {new Intl.DateTimeFormat('sv-SE', {
                  dateStyle: 'short',
                  timeStyle: 'short',
                  timeZone: 'UTC',
                }).format(new Date(event.start))}
              </span>
            </div>
          </div>

          {metricEntries.length > 0 && (
            <div className="mt-3">
              <div className="mb-1.5 text-[9px] font-semibold uppercase tracking-[0.2em] text-slate-500">
                Mätvärden
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {metricEntries.map(([key, value]) => (
                  <div
                    key={key}
                    className={`rounded-lg border px-2 py-1.5 ${
                      key === metricKey
                        ? 'border-cyan-400/25 bg-cyan-400/[0.07]'
                        : 'border-white/[0.05] bg-white/[0.02]'
                    }`}
                  >
                    <div className="truncate text-[9px] uppercase tracking-wider text-slate-500">
                      {key}
                    </div>
                    <div
                      className={`text-[13px] font-semibold ${
                        key === metricKey ? 'text-cyan-200' : 'text-slate-200'
                      }`}
                    >
                      {formatNumber(value)}
                    </div>
                  </div>
                ))}
              </div>
              <div className="mt-2 rounded-lg border border-white/[0.05] bg-white/[0.02] px-1 pb-1 pt-1.5">
                <PlotChart spec={METRIC_SPEC} data={metricData} />
              </div>
            </div>
          )}

          {event.tags.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-1">
              <TagIcon className="h-3 w-3 text-slate-600" />
              {event.tags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-md border border-white/[0.06] bg-white/[0.03] px-1.5 py-0.5 text-[10px] text-slate-400"
                >
                  #{tag}
                </span>
              ))}
            </div>
          )}

          {event.description && (
            <p className="mt-3 max-h-32 overflow-y-auto whitespace-pre-wrap text-[11px] leading-relaxed text-slate-400">
              {event.description}
            </p>
          )}

          <div className="mt-3 flex items-center gap-1.5">
            <button
              type="button"
              onClick={askAgent}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1.5 text-[11px] font-medium text-slate-200 transition hover:bg-white/[0.07]"
            >
              <MessageSquare className="h-3.5 w-3.5 text-cyan-300" />
              Fråga agenten
            </button>
            <button
              type="button"
              onClick={() => openEventForm(event.id)}
              className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-white/[0.08] bg-white/[0.03] text-slate-300 transition hover:bg-white/[0.07] hover:text-slate-100"
              title="Redigera händelsen"
              aria-label="Redigera händelsen"
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void handleDelete()}
              disabled={deleting}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition ${
                confirming
                  ? 'border-rose-400/40 bg-rose-500/20 text-rose-100 hover:bg-rose-500/30'
                  : 'border-white/[0.08] bg-white/[0.03] text-slate-300 hover:border-rose-400/25 hover:bg-rose-500/10 hover:text-rose-200'
              } disabled:opacity-60`}
              title={confirming ? 'Klicka igen för att bekräfta' : 'Ta bort händelsen'}
            >
              {deleting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : confirming ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <Trash2 className="h-3.5 w-3.5" />
              )}
              {confirming ? 'Säker?' : 'Ta bort'}
            </button>
            {confirming && (
              <button
                type="button"
                onClick={() => setConfirming(false)}
                className="rounded-lg p-1.5 text-slate-500 transition hover:bg-white/[0.05] hover:text-slate-300"
                aria-label="Avbryt borttagning"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="mt-2.5 truncate font-mono text-[9px] text-slate-600" title={event.id}>
            {event.id}
          </div>
        </div>
      </div>
    </div>
  );
}

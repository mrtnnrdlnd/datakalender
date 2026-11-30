import { useMemo, useState, type ReactNode } from 'react';
import {
  Check,
  Clock,
  ListChecks,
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
import type { CalendarEvent } from '../core/schema/event.schema';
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

/** Keep the multi-selection panel responsive for a year of weather days. */
const MAX_LISTED_EVENTS = 200;

function formatNumber(value: number): string {
  return new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 2 }).format(value);
}

function InspectorFrame({ accent, children }: { accent: string; children: ReactNode }) {
  return (
    <div className="absolute right-4 top-4 z-20 max-h-[calc(100%-2rem)] w-[21.5rem] max-w-[calc(100%-2rem)] animate-fade-up overflow-y-auto sm:top-32 sm:max-h-[calc(100%-9rem)]">
      <div className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#0b1324]/92 shadow-2xl shadow-black/40 backdrop-blur-xl">
        <div className="h-1 w-full" style={{ backgroundColor: accent }} />
        {children}
      </div>
    </div>
  );
}

function SingleEventInspector({ event }: { event: CalendarEvent }) {
  const metricKey = useStore((state) => state.metricKey);
  const palette = useStore((state) => state.graphConfig.palette);
  const deleteEvent = useStore((state) => state.deleteEvent);
  const openEventForm = useStore((state) => state.openEventForm);
  const clearEventSelection = useStore((state) => state.clearEventSelection);
  const multiSelect = useStore((state) => state.multiSelect);
  const setMultiSelect = useStore((state) => state.setMultiSelect);
  const setChatDraft = useStore((state) => state.setChatDraft);
  const toggleChat = useStore((state) => state.toggleChat);

  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);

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
    <InspectorFrame accent={color}>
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
            onClick={clearEventSelection}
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

        {multiSelect ? (
          <p className="mt-2 rounded-lg border border-cyan-400/15 bg-cyan-400/[0.04] px-2.5 py-1.5 text-[10px] leading-relaxed text-cyan-100/70">
            Flerval är på – klicka på fler dagar eller händelser för att lägga till dem. Du kan
            också hålla <kbd>Ctrl</kbd>/<kbd>Cmd</kbd>/<kbd>Shift</kbd>.
          </p>
        ) : (
          <button
            type="button"
            onClick={() => setMultiSelect(true)}
            className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-cyan-400/20 bg-cyan-400/[0.06] px-2.5 py-1.5 text-[11px] font-medium text-cyan-100 transition hover:bg-cyan-400/15"
          >
            <ListChecks className="h-3.5 w-3.5" />
            Lägg till fler i urvalet
          </button>
        )}
      </div>
    </InspectorFrame>
  );
}

function MultiEventInspector({ events }: { events: CalendarEvent[] }) {
  const metricKey = useStore((state) => state.metricKey);
  const palette = useStore((state) => state.graphConfig.palette);
  const selectedEventIds = useStore((state) => state.selectedEventIds);
  const setSelectedEventIds = useStore((state) => state.setSelectedEventIds);
  const clearEventSelection = useStore((state) => state.clearEventSelection);
  const deleteEvents = useStore((state) => state.deleteEvents);
  const setChatDraft = useStore((state) => state.setChatDraft);
  const toggleChat = useStore((state) => state.toggleChat);

  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const categoryCount = new Set(events.map((event) => event.category)).size;
  const listedEvents = events.slice(0, MAX_LISTED_EVENTS);
  const hiddenCount = events.length - listedEvents.length;

  const askAgent = () => {
    setChatDraft(
      `Jämför de valda händelserna (id: ${events.map((event) => event.id).join(', ')}) och sammanfatta likheter, skillnader och trender.`,
    );
    toggleChat(true);
  };

  const handleDelete = async () => {
    if (!confirming) {
      setConfirming(true);
      return;
    }
    setDeleting(true);
    await deleteEvents(events.map((event) => event.id));
    setDeleting(false);
    setConfirming(false);
  };

  return (
    <InspectorFrame accent="#22d3ee">
      <div className="p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-500">
              <ListChecks className="h-3.5 w-3.5 text-cyan-300" />
              Urval
            </div>
            <h2 className="mt-1 text-[15px] font-semibold leading-snug text-slate-100">
              {events.length} händelser valda
            </h2>
            <div className="mt-0.5 text-[10px] text-slate-500">{categoryCount} kategorier</div>
          </div>
          <button
            type="button"
            onClick={clearEventSelection}
            className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-slate-500 transition hover:bg-white/[0.06] hover:text-slate-200"
            aria-label="Rensa urvalet"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-3 max-h-64 space-y-1 overflow-y-auto pr-1">
          {listedEvents.map((event) => {
            const color = colorForCategory(event.category, palette);
            const metric = event.metrics[metricKey];
            return (
              <div
                key={event.id}
                className="flex items-center gap-1.5 rounded-lg border border-white/[0.05] bg-white/[0.02] px-1.5 py-1.5"
              >
                <button
                  type="button"
                  onClick={() => setSelectedEventIds([event.id])}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  title="Visa endast den här händelsen"
                >
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: color }}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[11px] font-medium text-slate-200">
                      {event.title}
                    </span>
                    <span className="block truncate text-[9px] text-slate-500">
                      {event.category} ·{' '}
                      {formatInTimeZone(event.start, event.timezone, {
                        day: 'numeric',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </span>
                  {typeof metric === 'number' && (
                    <span className="shrink-0 font-mono text-[10px] text-cyan-200">
                      {formatNumber(metric)}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedEventIds(selectedEventIds.filter((id) => id !== event.id))
                  }
                  className="grid h-6 w-6 shrink-0 place-items-center rounded text-slate-500 transition hover:bg-white/[0.06] hover:text-slate-200"
                  aria-label={`Ta bort ${event.title} ur urvalet`}
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            );
          })}
          {hiddenCount > 0 && (
            <p className="px-1 py-1 text-[9px] text-slate-500">
              … och {hiddenCount} fler valda händelser. Alla ingår när du frågar agenten eller tar
              bort urvalet.
            </p>
          )}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-1.5">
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
            onClick={() => void handleDelete()}
            disabled={deleting}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition ${
              confirming
                ? 'border-rose-400/40 bg-rose-500/20 text-rose-100 hover:bg-rose-500/30'
                : 'border-white/[0.08] bg-white/[0.03] text-slate-300 hover:border-rose-400/25 hover:bg-rose-500/10 hover:text-rose-200'
            } disabled:opacity-60`}
            title={confirming ? 'Klicka igen för att bekräfta' : 'Ta bort valda händelser'}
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
      </div>
    </InspectorFrame>
  );
}

export function EventInspector() {
  const selectedEventIds = useStore((state) => state.selectedEventIds);
  const windowEvents = useStore((state) => state.windowEvents);
  const events = useMemo(() => {
    const ids = new Set(selectedEventIds);
    return windowEvents.filter((event) => ids.has(event.id));
  }, [selectedEventIds, windowEvents]);

  if (events.length === 0) return null;
  if (events.length === 1 && events[0]) return <SingleEventInspector event={events[0]} />;
  return <MultiEventInspector events={events} />;
}

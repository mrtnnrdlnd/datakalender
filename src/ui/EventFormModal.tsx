import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import {
  CalendarPlus,
  Loader2,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { useStore } from '../state/store';
import {
  METRIC_KEY_PATTERN,
  type CalendarEvent,
  type NewEventInput,
} from '../core/schema/event.schema';
import {
  dateInputValue,
  resolvedTimeZone,
  zonedDateTimeParts,
  zonedDateTimeToIso,
} from '../core/time';

interface MetricRow {
  key: string;
  value: string;
}

function FieldLabel({ children }: { children: ReactNode }) {
  return (
    <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500">
      {children}
    </div>
  );
}

const inputClass =
  'w-full rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1.5 text-[12px] text-slate-200 outline-none transition placeholder:text-slate-600 focus:border-cyan-400/40 focus:bg-white/[0.04]';

function metricRowsFor(event: CalendarEvent | null): MetricRow[] {
  if (!event) return [];
  return Object.entries(event.metrics)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => ({ key, value: String(value) }));
}

export function EventFormModal() {
  const open = useStore((state) => state.eventFormOpen);
  const eventId = useStore((state) => state.eventFormEventId);
  const event = useStore((state) =>
    state.eventFormEventId
      ? (state.calendarEvents.find((item) => item.id === state.eventFormEventId) ?? null)
      : null,
  );
  const categories = useStore((state) => state.dbState.categories);
  const metricKeys = useStore((state) => state.dbState.metricKeys);
  const categoryFilters = useStore((state) => state.categoryFilters);
  const saving = useStore((state) => state.eventSaving);
  const closeEventForm = useStore((state) => state.closeEventForm);
  const saveEvent = useStore((state) => state.saveEvent);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [date, setDate] = useState('');
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('10:00');
  const [category, setCategory] = useState('Allmänt');
  const [tags, setTags] = useState('');
  const [metrics, setMetrics] = useState<MetricRow[]>([]);
  const [error, setError] = useState<string | null>(null);

  const fallbackTimeZone = useMemo(() => resolvedTimeZone(), []);
  const timezone = event?.timezone ?? fallbackTimeZone;

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (event) {
      const startParts = zonedDateTimeParts(event.start, event.timezone);
      const endParts = event.end ? zonedDateTimeParts(event.end, event.timezone) : null;
      setTitle(event.title);
      setDescription(event.description ?? '');
      setDate(startParts?.date ?? dateInputValue(event.start));
      setStartTime(startParts?.time ?? '09:00');
      setEndTime(endParts?.time ?? '');
      setCategory(event.category);
      setTags(event.tags.join(', '));
      setMetrics(metricRowsFor(event));
    } else {
      setTitle('');
      setDescription('');
      setDate(dateInputValue(new Date().toISOString()));
      setStartTime('09:00');
      setEndTime('10:00');
      setCategory(categoryFilters.length === 1 ? (categoryFilters[0] ?? 'Allmänt') : 'Allmänt');
      setTags('');
      setMetrics([]);
    }
  }, [open, event, categoryFilters]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key === 'Escape') closeEventForm();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, closeEventForm]);

  if (!open) return null;

  const editing = Boolean(eventId && event);

  const updateMetric = (index: number, update: Partial<MetricRow>) => {
    setMetrics((current) =>
      current.map((row, rowIndex) => (rowIndex === index ? { ...row, ...update } : row)),
    );
  };

  const handleSubmit = async (formEvent: FormEvent) => {
    formEvent.preventDefault();
    setError(null);

    const cleanTitle = title.trim();
    if (cleanTitle === '') {
      setError('Ge händelsen en titel.');
      return;
    }
    const start = zonedDateTimeToIso(date, startTime, timezone);
    if (!start) {
      setError('Ange ett giltigt datum och en giltig starttid.');
      return;
    }
    let end: string | undefined;
    if (endTime.trim() !== '') {
      const parsedEnd = zonedDateTimeToIso(date, endTime, timezone);
      if (!parsedEnd) {
        setError('Ange en giltig sluttid eller lämna fältet tomt.');
        return;
      }
      if (Date.parse(parsedEnd) < Date.parse(start)) {
        setError('Sluttiden kan inte ligga före starttiden.');
        return;
      }
      end = parsedEnd;
    }

    const cleanedMetrics: Record<string, number> = {};
    for (const row of metrics) {
      const key = row.key.trim();
      const rawValue = row.value.trim().replace(',', '.');
      if (key === '' && rawValue === '') continue;
      if (!METRIC_KEY_PATTERN.test(key)) {
        setError(`Mätvärdesnyckeln "${key || '(tom)'}" får bara innehålla A-Z, a-z, 0-9 och _.`);
        return;
      }
      if (key.length > 40) {
        setError('Mätvärdesnycklar får vara högst 40 tecken.');
        return;
      }
      const value = Number(rawValue);
      if (rawValue === '' || !Number.isFinite(value)) {
        setError(`Mätvärdet för "${key}" måste vara ett tal.`);
        return;
      }
      if (key in cleanedMetrics) {
        setError(`Mätvärdet "${key}" finns flera gånger.`);
        return;
      }
      cleanedMetrics[key] = value;
    }

    const cleanedTags = [...new Set(tags.split(',').map((tag) => tag.trim()).filter(Boolean))];
    if (cleanedTags.length > 30) {
      setError('Max 30 taggar per händelse.');
      return;
    }
    if (cleanedTags.some((tag) => tag.length > 40)) {
      setError('Varje tagg får vara högst 40 tecken.');
      return;
    }

    const input: NewEventInput = {
      title: cleanTitle,
      start,
      end,
      timezone,
      category: category.trim() || 'Allmänt',
      description: description.trim() || undefined,
      metrics: cleanedMetrics,
      tags: cleanedTags,
    };

    const ok = await saveEvent(input, editing ? eventId : null);
    if (!ok) setError('Kunde inte spara händelsen. Se meddelandet ovan.');
  };

  return (
    <div
      className="fixed inset-0 z-[65] flex items-center justify-center bg-black/60 p-3 backdrop-blur-sm sm:p-6"
      onMouseDown={(mouseEvent) => {
        if (mouseEvent.target === mouseEvent.currentTarget) closeEventForm();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="event-form-title"
        className="flex max-h-[min(92dvh,44rem)] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-white/[0.09] bg-[#0a1120] shadow-2xl shadow-black/60 animate-fade-up"
      >
        <header className="flex items-center justify-between gap-3 border-b border-white/[0.06] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="grid h-8 w-8 place-items-center rounded-xl bg-cyan-400/15 text-cyan-200 ring-1 ring-cyan-400/20">
              {editing ? <Pencil className="h-4 w-4" /> : <CalendarPlus className="h-4 w-4" />}
            </div>
            <div>
              <h2 id="event-form-title" className="text-sm font-semibold text-slate-100">
                {editing ? 'Redigera händelse' : 'Ny händelse'}
              </h2>
              <p className="text-[10px] text-slate-500">
                Tidszon {timezone} · sparas lokalt i OPFS
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeEventForm}
            className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-white/[0.06] hover:text-slate-100"
            aria-label="Stäng formuläret"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <form
          onSubmit={(formEvent) => void handleSubmit(formEvent)}
          className="min-h-0 flex-1 overflow-y-auto px-5 py-4"
        >
          <div className="space-y-3.5">
            <label className="block">
              <FieldLabel>Titel</FieldLabel>
              <input
                value={title}
                onChange={(changeEvent) => setTitle(changeEvent.target.value)}
                placeholder="t.ex. Djuparbete eller Väderpromenad"
                className={inputClass}
                autoFocus
                maxLength={200}
              />
            </label>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="block">
                <FieldLabel>Datum</FieldLabel>
                <input
                  type="date"
                  value={date}
                  onChange={(changeEvent) => setDate(changeEvent.target.value)}
                  className={inputClass}
                  required
                />
              </label>
              <label className="block">
                <FieldLabel>Start</FieldLabel>
                <input
                  type="time"
                  value={startTime}
                  onChange={(changeEvent) => setStartTime(changeEvent.target.value)}
                  className={inputClass}
                  required
                />
              </label>
              <label className="block">
                <FieldLabel>Slut (valfritt)</FieldLabel>
                <input
                  type="time"
                  value={endTime}
                  onChange={(changeEvent) => setEndTime(changeEvent.target.value)}
                  className={inputClass}
                />
              </label>
            </div>

            <label className="block">
              <FieldLabel>Kategori</FieldLabel>
              <input
                value={category}
                onChange={(changeEvent) => setCategory(changeEvent.target.value)}
                placeholder="t.ex. Fokus, Möte eller Väder"
                className={inputClass}
                list="event-category-options"
                maxLength={60}
              />
              <datalist id="event-category-options">
                {categories.map((option) => (
                  <option key={option} value={option} />
                ))}
              </datalist>
            </label>

            <label className="block">
              <FieldLabel>Taggar (kommaseparerade)</FieldLabel>
              <input
                value={tags}
                onChange={(changeEvent) => setTags(changeEvent.target.value)}
                placeholder="t.ex. djuparbete, utveckling"
                className={inputClass}
                spellCheck={false}
              />
            </label>

            <label className="block">
              <FieldLabel>Beskrivning</FieldLabel>
              <textarea
                value={description}
                onChange={(changeEvent) => setDescription(changeEvent.target.value)}
                placeholder="Valfri anteckning"
                className={`${inputClass} min-h-[4.5rem] resize-y`}
                maxLength={4000}
              />
            </label>

            <section>
              <div className="mb-1.5 flex items-center justify-between">
                <FieldLabel>Mätvärden</FieldLabel>
                <button
                  type="button"
                  onClick={() => setMetrics((current) => [...current, { key: '', value: '' }])}
                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium text-cyan-300 transition hover:bg-cyan-400/10"
                >
                  <Plus className="h-3 w-3" />
                  Lägg till
                </button>
              </div>
              {metrics.length === 0 ? (
                <p className="text-[10px] leading-relaxed text-slate-500">
                  Numeriska värden som blir höjder i grafen, t.ex. <code>focus</code> eller{' '}
                  <code>weather_temp_max</code>.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {metrics.map((row, index) => (
                    <div key={index} className="flex items-center gap-1.5">
                      <input
                        value={row.key}
                        onChange={(changeEvent) =>
                          updateMetric(index, { key: changeEvent.target.value })
                        }
                        placeholder="nyckel"
                        className={`${inputClass} font-mono`}
                        list="event-metric-options"
                        spellCheck={false}
                      />
                      <input
                        value={row.value}
                        onChange={(changeEvent) =>
                          updateMetric(index, { value: changeEvent.target.value })
                        }
                        placeholder="0"
                        inputMode="decimal"
                        className={`${inputClass} w-24 font-mono tabular-nums`}
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setMetrics((current) => current.filter((_, i) => i !== index))
                        }
                        className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-slate-500 transition hover:bg-rose-500/10 hover:text-rose-300"
                        aria-label={`Ta bort mätvärdet ${row.key || index + 1}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <datalist id="event-metric-options">
                {metricKeys.map((option) => (
                  <option key={option} value={option} />
                ))}
              </datalist>
            </section>

            {error && (
              <p
                role="alert"
                className="rounded-lg border border-rose-400/25 bg-rose-500/10 px-3 py-2 text-[11px] leading-relaxed text-rose-200"
              >
                {error}
              </p>
            )}
          </div>

          <div className="mt-5 flex items-center justify-end gap-2 border-t border-white/[0.06] pt-3">
            <button
              type="button"
              onClick={closeEventForm}
              className="rounded-lg border border-white/[0.08] bg-white/[0.02] px-3 py-2 text-[11px] font-medium text-slate-300 transition hover:bg-white/[0.06]"
            >
              Avbryt
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-400 px-3.5 py-2 text-[11px] font-semibold text-slate-950 transition hover:bg-cyan-300 disabled:cursor-wait disabled:opacity-60"
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CalendarPlus className="h-3.5 w-3.5" />
              )}
              {editing ? 'Spara ändringar' : 'Skapa händelse'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

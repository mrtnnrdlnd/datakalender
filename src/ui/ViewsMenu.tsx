import React, { useEffect, useMemo, useState } from 'react';
import { X, Plus, Trash2, Layers, Database, SlidersHorizontal } from 'lucide-react';
import {
  AngleKeyframe,
  CalendarColumnUnit,
  CalendarSpec,
  ColumnUnitKeyframe,
} from '../core/schema';
import { allStreams, filterAtomsForStreams, toggleViewStream } from '../core/viewContext';
import {
  parseWheelSpanDays,
  resolveBreakAngle,
  resolveCameraAngle,
  resolveColumnUnit,
} from '../viz/projection';
import { upsertColumnKeyframe } from '../state/columnKeyframes';
import { useAppStore, useVisibleAtoms } from '../state/store';

const SPAN_PATTERN = /^\d+(?:\.\d+)?\s*(min|mo|m|h|d|w|y)$/i;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

type AngleField = 'breakAngleByZoom' | 'cameraAngleByZoom';

interface AngleKeyframeEditorProps {
  label: string;
  hint: string;
  emptyHint: string;
  addTitle: string;
  keyframes: AngleKeyframe[];
  cameraZoom: number;
  onAdd: () => void;
  onCommit: (index: number, field: 'zoom' | 'angle', raw: string) => number | undefined;
  onRemove: (index: number) => void;
}

/** Redigerbar lista med vinklar per zoomnivå (brytning eller kameravinkel). */
const AngleKeyframeEditor: React.FC<AngleKeyframeEditorProps> = ({
  label,
  hint,
  emptyHint,
  addTitle,
  keyframes,
  cameraZoom,
  onAdd,
  onCommit,
  onRemove,
}) => (
  <div className="mt-3 rounded-xl border border-zinc-800 bg-zinc-950/40 p-2">
    <div className="flex items-center justify-between gap-2">
      <span className="text-[11px] text-zinc-400">{label}</span>
      <button
        type="button"
        onClick={onAdd}
        className="rounded-lg border border-zinc-700 px-2 py-0.5 text-[10px] text-zinc-300 hover:bg-zinc-800"
        title={addTitle}
      >
        + {cameraZoom.toFixed(1)}x
      </button>
    </div>

    {keyframes.length > 0 ? (
      <>
        <div className="mt-2 grid grid-cols-[1fr_1fr_auto] gap-2 text-[10px] text-zinc-500">
          <span>Zoom</span>
          <span>Vinkel</span>
          <span />
        </div>
        <div className="space-y-2">
          {keyframes.map((keyframe, index) => (
            <div key={index} className="grid grid-cols-[1fr_1fr_auto] gap-2">
              <input
                key={`zoom-${index}-${keyframe.zoom}`}
                type="number"
                min={1}
                max={6}
                step={0.1}
                defaultValue={keyframe.zoom}
                onBlur={(e) => {
                  const value = onCommit(index, 'zoom', e.target.value);
                  if (value !== undefined) e.target.value = String(value);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                }}
                className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-100"
              />
              <input
                key={`angle-${index}-${keyframe.angle}`}
                type="number"
                min={0}
                max={360}
                step={5}
                defaultValue={keyframe.angle}
                onBlur={(e) => {
                  const value = onCommit(index, 'angle', e.target.value);
                  if (value !== undefined) e.target.value = String(value);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                }}
                className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-100"
              />
              <button
                type="button"
                onClick={() => onRemove(index)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-red-400"
                title="Ta bort zoomnivån"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
        <p className="mt-1 text-[11px] text-zinc-500">{hint}</p>
      </>
    ) : (
      <p className="mt-1 text-[11px] text-zinc-500">{emptyHint}</p>
    )}
  </div>
);

/** Redigerbara kalenderkolumner per zoomnivå. */
const COLUMN_UNIT_OPTIONS: { unit: CalendarColumnUnit; label: string }[] = [
  { unit: 'week', label: 'Vecka' },
  { unit: 'day', label: 'Dag' },
  { unit: 'hour', label: 'Timme' },
];

interface ColumnKeyframeEditorProps {
  keyframes: ColumnUnitKeyframe[];
  cameraZoom: number;
  onAdd: () => void;
  onCommitZoom: (index: number, raw: string) => number | undefined;
  onCommitUnit: (index: number, unit: CalendarColumnUnit) => void;
  onRemove: (index: number) => void;
}

const ColumnKeyframeEditor: React.FC<ColumnKeyframeEditorProps> = ({
  keyframes,
  cameraZoom,
  onAdd,
  onCommitZoom,
  onCommitUnit,
  onRemove,
}) => (
  <div className="mt-3 rounded-xl border border-zinc-800 bg-zinc-950/40 p-2">
    <div className="flex items-center justify-between gap-2">
      <span className="text-[11px] text-zinc-400">Kalenderkolumn per zoom</span>
      <button
        type="button"
        onClick={onAdd}
        className="rounded-lg border border-zinc-700 px-2 py-0.5 text-[10px] text-zinc-300 hover:bg-zinc-800"
        title="Lägg till en kalenderkolumn vid aktuell zoom"
      >
        + {cameraZoom.toFixed(1)}x
      </button>
    </div>

    {keyframes.length > 0 ? (
      <>
        <div className="mt-2 grid grid-cols-[1fr_1.4fr_auto] gap-2 text-[10px] text-zinc-500">
          <span>Zoom</span>
          <span>Kolumn</span>
          <span />
        </div>
        <div className="space-y-2">
          {keyframes.map((keyframe, index) => (
            <div key={index} className="grid grid-cols-[1fr_1.4fr_auto] gap-2">
              <input
                key={`column-zoom-${index}-${keyframe.zoom}`}
                type="number"
                min={1}
                max={6}
                step={0.1}
                defaultValue={keyframe.zoom}
                onBlur={(e) => {
                  const value = onCommitZoom(index, e.target.value);
                  if (value !== undefined) e.target.value = String(value);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                }}
                className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-100"
              />
              <select
                value={keyframe.unit}
                onChange={(e) => onCommitUnit(index, e.target.value as CalendarColumnUnit)}
                className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-100"
              >
                {COLUMN_UNIT_OPTIONS.map(({ unit, label }) => (
                  <option key={unit} value={unit}>
                    {label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => onRemove(index)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-red-400"
                title="Ta bort zoomnivån"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
        <p className="mt-1 text-[11px] text-zinc-500">
          Trappsteg: nivån gäller från sin zoom och uppåt; under första nivån gäller baskolumnen.
        </p>
      </>
    ) : (
      <p className="mt-1 text-[11px] text-zinc-500">Utan zoomnivåer gäller baskolumnen ovan.</p>
    )}
  </div>
);

/**
 * Vymeny från vänster: allt som rör vyer — byta, skapa, byta namn, ta bort,
 * välja vilka streams vyn ser och kalenderkolumn. Ersätter de tidigare
 * kontrollerna i headern och inställningarna.
 */
export const ViewsMenu: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const views = useAppStore((s) => s.views);
  const activeViewId = useAppStore((s) => s.activeViewId);
  const activateView = useAppStore((s) => s.activateView);
  const createView = useAppStore((s) => s.createView);
  const renameView = useAppStore((s) => s.renameView);
  const deleteView = useAppStore((s) => s.deleteView);
  const setViewStreams = useAppStore((s) => s.setViewStreams);
  const allAtoms = useAppStore((s) => s.atoms);
  const calendar = useAppStore((s) => s.calendar);
  const cameraZoom = useAppStore((s) => s.camera.zoom);
  const setCalendar = useAppStore((s) => s.setCalendar);
  const editMode = useAppStore((s) => s.editMode);
  const setEditMode = useAppStore((s) => s.setEditMode);
  const loadDemoData = useAppStore((s) => s.loadDemoData);

  const visibleAtoms = useVisibleAtoms();
  const [streamDraft, setStreamDraft] = useState('');
  const [spanDraft, setSpanDraft] = useState(calendar.span ?? '1y');
  const [unrollStartDraft, setUnrollStartDraft] = useState(String(calendar.unrollStart ?? 1.05));
  const [unrollEndDraft, setUnrollEndDraft] = useState(String(calendar.unrollEnd ?? 2.4));

  useEffect(() => {
    setSpanDraft(calendar.span ?? '1y');
    setUnrollStartDraft(String(calendar.unrollStart ?? 1.05));
    setUnrollEndDraft(String(calendar.unrollEnd ?? 2.4));
  }, [calendar.span, calendar.unrollStart, calendar.unrollEnd]);

  const activeView = views.find((view) => view.id === activeViewId);

  const availableStreams = useMemo(() => {
    const counts = new Map<string, number>();
    for (const atom of allAtoms) counts.set(atom.stream, (counts.get(atom.stream) ?? 0) + 1);
    // Ta med vyns egna streams även om de saknar poster än.
    for (const stream of activeView?.streams ?? []) {
      if (!counts.has(stream)) counts.set(stream, 0);
    }
    return [...counts.entries()]
      .map(([stream, count]) => ({ stream, count }))
      .sort((a, b) => a.stream.localeCompare(b.stream, 'sv'));
  }, [allAtoms, activeView?.streams]);

  if (!open) return null;

  const toggleStream = (stream: string) => {
    if (!activeView) return;
    // Första valet i en vy utan streams sätter filtret till just den streamen.
    if (activeView.streams.length === 0) {
      setViewStreams(activeView.id, [stream]);
      return;
    }
    setViewStreams(activeView.id, toggleViewStream(activeView.streams, stream));
  };

  const addStream = () => {
    const stream = streamDraft.trim();
    if (!activeView || !stream) return;
    setViewStreams(activeView.id, [...activeView.streams, stream]);
    setStreamDraft('');
  };

  // Läs kalendern ur storen vid varje ändring, så att snabba ändringar i flera
  // fält inte skriver över varandra med en gammal render.
  const updateCalendar = (patch: Partial<CalendarSpec>) => {
    const current = useAppStore.getState().calendar;
    setCalendar({ ...current, ...patch });
  };

  const commitSpan = () => {
    const value = spanDraft.trim();
    if (!SPAN_PATTERN.test(value)) {
      setSpanDraft(calendar.span ?? '1y');
      return;
    }
    updateCalendar({ span: value });
  };

  const commitUnroll = (field: 'unrollStart' | 'unrollEnd', raw: string) => {
    const parsed = Number(raw);
    const fallback = field === 'unrollStart' ? 1.05 : 2.4;
    const value = Number.isFinite(parsed) ? Math.max(1, Math.min(6, parsed)) : fallback;

    if (field === 'unrollStart') {
      setUnrollStartDraft(String(value));
      updateCalendar({ unrollStart: value });
    } else {
      setUnrollEndDraft(String(value));
      updateCalendar({ unrollEnd: value });
    }
  };

  const addAngleKeyframe = (field: AngleField) => {
    const current = useAppStore.getState().calendar;
    const list = [...(current[field] ?? [])];
    const zoom = clamp(Number(cameraZoom.toFixed(2)), 1, 6);
    const angle =
      field === 'cameraAngleByZoom'
        ? resolveCameraAngle(current, zoom)
        : resolveBreakAngle(current, zoom);
    const existing = list.findIndex((keyframe) => Math.abs(keyframe.zoom - zoom) < 1e-3);

    if (existing >= 0) list[existing] = { zoom, angle };
    else list.push({ zoom, angle });
    list.sort((a, b) => a.zoom - b.zoom);
    setCalendar({ ...current, [field]: list });
  };

  const commitAngleKeyframe = (
    field: AngleField,
    index: number,
    key: 'zoom' | 'angle',
    raw: string
  ) => {
    const current = useAppStore.getState().calendar;
    const list = [...(current[field] ?? [])];
    const existing = list[index];
    if (!existing) return undefined;

    const parsed = Number(raw);
    const value = Number.isFinite(parsed)
      ? key === 'zoom'
        ? clamp(parsed, 1, 6)
        : clamp(parsed, 0, 360)
      : existing[key];
    list[index] = { ...existing, [key]: value };
    setCalendar({ ...current, [field]: list });
    return value;
  };

  const removeAngleKeyframe = (field: AngleField, index: number) => {
    const current = useAppStore.getState().calendar;
    const list = [...(current[field] ?? [])];
    list.splice(index, 1);
    setCalendar({
      ...current,
      [field]: list.length > 0 ? list : undefined,
    });
  };

  const addBreakKeyframe = () => addAngleKeyframe('breakAngleByZoom');
  const commitBreakKeyframe = (index: number, field: 'zoom' | 'angle', raw: string) =>
    commitAngleKeyframe('breakAngleByZoom', index, field, raw);
  const removeBreakKeyframe = (index: number) => removeAngleKeyframe('breakAngleByZoom', index);

  const addCameraKeyframe = () => addAngleKeyframe('cameraAngleByZoom');
  const commitCameraKeyframe = (index: number, field: 'zoom' | 'angle', raw: string) =>
    commitAngleKeyframe('cameraAngleByZoom', index, field, raw);
  const removeCameraKeyframe = (index: number) => removeAngleKeyframe('cameraAngleByZoom', index);

  const addColumnKeyframe = () => {
    const current = useAppStore.getState().calendar;
    const zoom = clamp(Number(cameraZoom.toFixed(2)), 1, 6);
    setCalendar({
      ...current,
      columnUnitByZoom: upsertColumnKeyframe(
        current.columnUnitByZoom,
        zoom,
        resolveColumnUnit(current, zoom)
      ),
    });
  };

  const commitColumnZoom = (index: number, raw: string) => {
    const current = useAppStore.getState().calendar;
    const list = [...(current.columnUnitByZoom ?? [])];
    const existing = list[index];
    if (!existing) return undefined;

    const parsed = Number(raw);
    const value = Number.isFinite(parsed) ? clamp(parsed, 1, 6) : existing.zoom;
    list[index] = { ...existing, zoom: value };
    setCalendar({ ...current, columnUnitByZoom: list });
    return value;
  };

  const commitColumnUnit = (index: number, unit: CalendarColumnUnit) => {
    const current = useAppStore.getState().calendar;
    const list = [...(current.columnUnitByZoom ?? [])];
    const existing = list[index];
    if (!existing) return;
    list[index] = { ...existing, unit };
    setCalendar({ ...current, columnUnitByZoom: list });
  };

  const removeColumnKeyframe = (index: number) => {
    const current = useAppStore.getState().calendar;
    const list = [...(current.columnUnitByZoom ?? [])];
    list.splice(index, 1);
    setCalendar({
      ...current,
      columnUnitByZoom: list.length > 0 ? list : undefined,
    });
  };

  const spanDays = parseWheelSpanDays(calendar.span);
  const resolvedColumnUnit = resolveColumnUnit(calendar, cameraZoom);
  const columnDays = resolvedColumnUnit === 'week' ? 7 : 1;
  const tooFewColumns = spanDays / columnDays < 2;
  const breakKeyframes = calendar.breakAngleByZoom ?? [];
  const cameraKeyframes = calendar.cameraAngleByZoom ?? [];
  const columnKeyframes = calendar.columnUnitByZoom ?? [];
  const cameraAngle = resolveCameraAngle(calendar, cameraZoom);
  const cameraHint = `Kameran flyttar runt hjulet när det rätas ut: 0° = ovanifrån, 90° = till höger (veckorna går nedåt), 180° = nederst, 270° = vänster. Vid zoom 1 står hjulet alltid centrerat. Vid ${cameraZoom.toFixed(1)}x: ${Math.round(cameraAngle)}°. Interpoleras (kortaste vägen); utanför ändarna gäller närmaste värde.`;

  return (
    <div className="fixed inset-0 z-50">
      <div
        role="presentation"
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        onClick={onClose}
      />

      <aside
        className="absolute inset-y-0 left-0 flex w-[min(23rem,92vw)] flex-col border-r border-zinc-800 bg-zinc-950 shadow-2xl"
        style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}
      >
        <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-sky-400" />
            <span className="text-sm font-semibold text-zinc-100">Vyer</span>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
            title="Stäng"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div
          className="flex-1 space-y-5 overflow-y-auto px-4 py-3"
          style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 1rem)' }}
        >
          <button
            type="button"
            onClick={() => createView()}
            className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-sky-500 px-3 py-2 text-xs font-semibold text-zinc-950 hover:bg-sky-400"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Ny vy</span>
          </button>

          <section>
            <h3 className="mb-2 text-[11px] font-medium uppercase tracking-wide text-zinc-500">
              Sparade vyer
            </h3>
            <ul className="space-y-1.5">
              {views.map((view) => {
                const isActive = view.id === activeViewId;
                const count = filterAtomsForStreams(allAtoms, view.streams).length;

                return (
                  <li
                    key={view.id}
                    className={`rounded-xl border px-2.5 py-2 ${
                      isActive ? 'border-sky-500/50 bg-sky-500/10' : 'border-zinc-800 bg-zinc-900'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <input
                        defaultValue={view.name}
                        onBlur={(e) => renameView(view.id, e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                        }}
                        className="min-w-0 flex-1 bg-transparent text-sm font-medium text-zinc-100 outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          activateView(view.id);
                          onClose();
                        }}
                        disabled={isActive}
                        className="shrink-0 rounded-lg border border-zinc-700 px-2 py-0.5 text-[10px] text-zinc-300 hover:bg-zinc-800 disabled:border-sky-500/40 disabled:text-sky-300"
                      >
                        {isActive ? 'Aktiv' : 'Öppna'}
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteView(view.id)}
                        disabled={views.length <= 1}
                        title="Ta bort vyn"
                        className="shrink-0 rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 disabled:opacity-40"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <p className="mt-0.5 text-[11px] text-zinc-500">
                      {count} poster ·{' '}
                      {view.streams.length > 0 ? `${view.streams.length} streams` : 'inga streams'}{' '}
                      · {view.layers.length} lager
                    </p>
                  </li>
                );
              })}
            </ul>
          </section>

          {activeView && (
            <section className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <h3 className="text-[11px] font-medium uppercase tracking-wide text-zinc-500">
                  Data i vyn
                </h3>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setViewStreams(activeView.id, allStreams(allAtoms))}
                    disabled={availableStreams.length === 0}
                    className="rounded-lg border border-zinc-700 px-2 py-0.5 text-[10px] text-zinc-300 hover:bg-zinc-800 disabled:opacity-40"
                    title="Visa alla streams som finns i datan"
                  >
                    Alla
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewStreams(activeView.id, [])}
                    disabled={activeView.streams.length === 0}
                    className="rounded-lg border border-zinc-700 px-2 py-0.5 text-[10px] text-zinc-300 hover:bg-zinc-800 disabled:opacity-40"
                    title="Töm filtret (vyn visar då ingen data)"
                  >
                    Rensa
                  </button>
                </div>
              </div>

              {availableStreams.length > 0 ? (
                <div className="flex max-h-40 flex-wrap gap-1 overflow-y-auto">
                  {availableStreams.map(({ stream, count }) => {
                    const checked = activeView.streams.includes(stream);
                    return (
                      <button
                        key={stream}
                        type="button"
                        onClick={() => toggleStream(stream)}
                        title={`${count} poster`}
                        className={`rounded-full border px-2 py-0.5 text-[11px] ${
                          checked
                            ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                            : 'border-zinc-700 text-zinc-400 hover:bg-zinc-800'
                        }`}
                      >
                        {stream}
                        <span className="ml-1 opacity-60">{count}</span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="text-[11px] text-zinc-500">Inga streams i datan än.</p>
              )}

              <input
                value={streamDraft}
                onChange={(e) => setStreamDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  e.preventDefault();
                  addStream();
                }}
                placeholder="Lägg till stream…"
                className="mt-2 w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-200"
              />
              <p className="mt-1 text-[10px] text-zinc-500">
                {activeView.streams.length === 0
                  ? 'Inga streams valda — vyn visar ingen data. Klicka på en stream för att visa den.'
                  : `Visar ${activeView.streams.length} stream(s), ${visibleAtoms.length} av ${allAtoms.length} poster.`}
              </p>
            </section>
          )}

          <section className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-zinc-500">
                  <SlidersHorizontal className="h-3.5 w-3.5 text-sky-400" />
                  Reglageläge
                </h3>
                <p className="mt-1 text-[11px] text-zinc-500">
                  Kameravinkel, brytning och kalenderkolumn längs skärmens nederkant, för den
                  aktuella zoomnivån. Inställningarna sparas i vyn.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditMode(!editMode);
                  onClose();
                }}
                className={`shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-medium ${
                  editMode
                    ? 'border border-sky-500/60 bg-sky-500/15 text-sky-200 hover:bg-sky-500/25'
                    : 'bg-sky-500 text-zinc-950 hover:bg-sky-400'
                }`}
              >
                {editMode ? 'Stäng av' : 'Aktivera'}
              </button>
            </div>
          </section>

          <section>
            <h3 className="mb-2 text-[11px] font-medium uppercase tracking-wide text-zinc-500">
              Presentation
            </h3>
            <label htmlFor="view-column-unit" className="mb-1 block text-[11px] text-zinc-400">
              Kalenderkolumn (bas)
            </label>
            <select
              id="view-column-unit"
              value={calendar.columnUnit}
              onChange={(e) => updateCalendar({ columnUnit: e.target.value as CalendarColumnUnit })}
              className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100"
            >
              <option value="week">Vecka – 7 dygnsringar</option>
              <option value="day">Dag – 1 ring per dygn</option>
              <option value="hour">Timme – 1 ring per timme</option>
            </select>
            <p className="mt-1 text-[11px] text-zinc-500">
              Kolumnenheten styr detaljnivån; perioden nedan bestämmer hur mycket hjulet omfattar.
              Basen gäller under den första zoomnivån i listan nedan.
            </p>

            <ColumnKeyframeEditor
              keyframes={columnKeyframes}
              cameraZoom={cameraZoom}
              onAdd={addColumnKeyframe}
              onCommitZoom={commitColumnZoom}
              onCommitUnit={commitColumnUnit}
              onRemove={removeColumnKeyframe}
            />

            <label className="mt-3 block text-[11px] text-zinc-400" htmlFor="view-span">
              Period
            </label>
            <input
              id="view-span"
              value={spanDraft}
              list="view-span-presets"
              onChange={(e) => setSpanDraft(e.target.value)}
              onBlur={commitSpan}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              }}
              placeholder="1y"
              className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100"
            />
            <datalist id="view-span-presets">
              <option value="1y" />
              <option value="6mo" />
              <option value="3mo" />
              <option value="1mo" />
              <option value="2w" />
              <option value="1w" />
              <option value="1d" />
              <option value="12h" />
              <option value="6h" />
            </datalist>
            <p className="mt-1 text-[11px] text-zinc-500">Format: 1y, 6mo, 1w, 1d, 12h.</p>
            {tooFewColumns && (
              <p className="mt-1 text-[11px] text-amber-400">
                Perioden ger mindre än två kolumner vid aktuell zoom. Välj en mindre kolumnenhet
                (t.ex. Dygn för en vecka eller Timme för ett dygn).
              </p>
            )}

            <div className="mt-3 grid grid-cols-2 gap-2">
              <label className="block text-[11px] text-zinc-400">
                Upprullning start
                <input
                  type="number"
                  min={1}
                  max={6}
                  step={0.1}
                  value={unrollStartDraft}
                  onChange={(e) => setUnrollStartDraft(e.target.value)}
                  onBlur={() => commitUnroll('unrollStart', unrollStartDraft)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                  }}
                  className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100"
                />
              </label>
              <label className="block text-[11px] text-zinc-400">
                Upprullning slut
                <input
                  type="number"
                  min={1}
                  max={6}
                  step={0.1}
                  value={unrollEndDraft}
                  onChange={(e) => setUnrollEndDraft(e.target.value)}
                  onBlur={() => commitUnroll('unrollEnd', unrollEndDraft)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                  }}
                  className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100"
                />
              </label>
            </div>
            <p className="mt-1 text-[11px] text-zinc-500">
              Zoom där hjulet börjar rätas ut respektive är helt uträtat. Högre värden håller ihop
              hjulet längre.
            </p>

            <AngleKeyframeEditor
              label="Brytning per zoom"
              hint="Interpoleras linjärt (kortaste vägen); utanför ändarna gäller närmaste värde."
              emptyHint="Utan zoomnivåer gäller den sparade brytningen (standard 180° = nederst)."
              addTitle="Lägg till en brytningsvinkel vid aktuell zoom"
              keyframes={breakKeyframes}
              cameraZoom={cameraZoom}
              onAdd={addBreakKeyframe}
              onCommit={commitBreakKeyframe}
              onRemove={removeBreakKeyframe}
            />

            <AngleKeyframeEditor
              label="Kameravinkel per zoom"
              hint={cameraHint}
              emptyHint="Utan zoomnivåer ligger tiden kvar kring vyens mitt (0°)."
              addTitle="Lägg till en kameravinkel vid aktuell zoom"
              keyframes={cameraKeyframes}
              cameraZoom={cameraZoom}
              onAdd={addCameraKeyframe}
              onCommit={commitCameraKeyframe}
              onRemove={removeCameraKeyframe}
            />
          </section>

          <section className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-3 text-[11px] text-zinc-500">
            <p>
              {visibleAtoms.length} av {allAtoms.length} poster i vyn.
            </p>
            {allAtoms.length === 0 && (
              <button
                onClick={loadDemoData}
                className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg bg-sky-500/20 px-2 py-1.5 text-[11px] font-medium text-sky-300 hover:bg-sky-500/30"
              >
                <Database className="h-3 w-3" />
                Ladda demodata
              </button>
            )}
          </section>
        </div>
      </aside>
    </div>
  );
};

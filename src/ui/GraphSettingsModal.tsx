import { useEffect, type ReactNode } from 'react';
import { RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import { useStore } from '../state/store';
import {
  AGGREGATE_LABELS,
  CurveSchema,
  FillModeSchema,
  PointModeSchema,
  SeriesOrderSchema,
  YDomainModeSchema,
  type GraphConfigPatch,
  type PeriodAggregate,
} from '../core/schema/graph.schema';
import type { z } from 'zod';
import { colorForCategory, type PaletteId } from '../core/palette';

function FieldLabel({ children }: { children: ReactNode }) {
  return (
    <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500">
      {children}
    </div>
  );
}

const inputClass =
  'h-8 w-full rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 text-[11px] text-slate-200 outline-none transition focus:border-cyan-400/40';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-3">
      <div className="mb-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-400">
        {title}
      </div>
      {children}
    </section>
  );
}

function ToggleRow({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 py-1">
      <span>
        <span className="block text-[11px] font-medium text-slate-200">{label}</span>
        {hint && <span className="block text-[9px] leading-relaxed text-slate-500">{hint}</span>}
      </span>
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="h-4 w-4 shrink-0 accent-cyan-400"
      />
    </label>
  );
}

function RangeRow({
  label,
  value,
  min,
  max,
  step,
  onChange,
  format,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  format?: (value: number) => string;
}) {
  return (
    <label className="block py-1">
      <div className="flex items-center justify-between text-[11px] font-medium text-slate-200">
        <span>{label}</span>
        <span className="font-mono text-[10px] text-cyan-300">
          {format ? format(value) : value}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="mt-1.5 h-1.5 w-full cursor-pointer accent-cyan-400"
      />
    </label>
  );
}

function SelectRow<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (value: T) => void;
}) {
  return (
    <label className="block py-1">
      <FieldLabel>{label}</FieldLabel>
      <select
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value as T)}
        className={inputClass}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

type Curve = z.infer<typeof CurveSchema>;
type FillMode = z.infer<typeof FillModeSchema>;
type PointMode = z.infer<typeof PointModeSchema>;
type SeriesOrder = z.infer<typeof SeriesOrderSchema>;
type YDomainMode = z.infer<typeof YDomainModeSchema>;

const AGGREGATE_OPTIONS = (Object.keys(AGGREGATE_LABELS) as PeriodAggregate[]).map((value) => ({
  value,
  label: AGGREGATE_LABELS[value],
}));

const SERIES_ORDER_OPTIONS: Array<{ value: SeriesOrder; label: string }> = [
  { value: 'total', label: 'Störst först' },
  { value: 'name', label: 'Namn' },
];

const FILL_OPTIONS: Array<{ value: FillMode; label: string }> = [
  { value: 'top', label: 'Endast största serien' },
  { value: 'all', label: 'Alla serier' },
  { value: 'none', label: 'Ingen fyllning' },
];

const CURVE_OPTIONS: Array<{ value: Curve; label: string }> = [
  { value: 'monotone', label: 'Mjuk' },
  { value: 'linear', label: 'Rak' },
];

const POINT_OPTIONS: Array<{ value: PointMode; label: string }> = [
  { value: 'selected', label: 'Endast vald händelse' },
  { value: 'all', label: 'Alla händelser' },
  { value: 'none', label: 'Inga punkter' },
];

const DOMAIN_OPTIONS: Array<{ value: YDomainMode; label: string }> = [
  { value: 'auto', label: 'Automatisk från data' },
  { value: 'manual', label: 'Manuell' },
];

const PALETTE_OPTIONS: Array<{ value: PaletteId; label: string }> = [
  { value: 'default', label: 'Standard' },
  { value: 'cool', label: 'Kall' },
  { value: 'warm', label: 'Varm' },
  { value: 'mono', label: 'Monokrom' },
];

const Y_TICK_OPTIONS = Array.from({ length: 9 }, (_, index) => {
  const value = index + 2;
  return { value: String(value), label: String(value) };
});

function formatPercent(value: number): string {
  return `${Math.round(value * 100)} %`;
}

function formatPx(value: number): string {
  return `${value.toFixed(1)} px`;
}

export function GraphSettingsModal() {
  const open = useStore((state) => state.graphOpen);
  const openGraphSettings = useStore((state) => state.openGraphSettings);
  const config = useStore((state) => state.graphConfig);
  const updateGraphConfig = useStore((state) => state.updateGraphConfig);
  const resetGraphConfig = useStore((state) => state.resetGraphConfig);
  const addToast = useStore((state) => state.addToast);
  const categories = useStore((state) => state.dbState.categories);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') openGraphSettings(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, openGraphSettings]);

  if (!open) return null;

  const update = (patch: GraphConfigPatch) => {
    try {
      updateGraphConfig(patch);
    } catch (error) {
      addToast('error', error instanceof Error ? error.message : String(error));
    }
  };

  const toggleCategory = (category: string) => {
    const hidden = new Set(config.hiddenCategories);
    if (hidden.has(category)) hidden.delete(category);
    else hidden.add(category);
    update({ hiddenCategories: [...hidden] });
  };

  const hidden = new Set(config.hiddenCategories);
  const visibleCategoryCount = categories.filter(
    (category) => !hidden.has(category),
  ).length;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-3 backdrop-blur-sm sm:p-6"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) openGraphSettings(false);
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Grafinställningar"
        className="flex max-h-[min(92dvh,46rem)] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-white/[0.09] bg-[#0a1120] shadow-2xl shadow-black/60 animate-fade-up"
      >
        <header className="flex items-center justify-between gap-3 border-b border-white/[0.06] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="grid h-8 w-8 place-items-center rounded-xl bg-violet-400/15 text-violet-200 ring-1 ring-violet-400/20">
              <SlidersHorizontal className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-100">Grafinställningar</h2>
              <p className="text-[10px] text-slate-500">
                Alla ändringar slår igenom direkt och sparas lokalt
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => openGraphSettings(false)}
            className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-white/[0.06] hover:text-slate-100"
            aria-label="Stäng grafinställningarna"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <div className="space-y-3">
            <Section title="Aggregering & ordning">
              <div className="grid gap-2 sm:grid-cols-2">
                <SelectRow<PeriodAggregate>
                  label="Per period"
                  value={config.aggregate}
                  options={AGGREGATE_OPTIONS}
                  onChange={(value) => update({ aggregate: value })}
                />
                <SelectRow<SeriesOrder>
                  label="Serieordning"
                  value={config.seriesOrder}
                  options={SERIES_ORDER_OPTIONS}
                  onChange={(value) => update({ seriesOrder: value })}
                />
              </div>
              <p className="text-[9px] leading-relaxed text-slate-500">
                Aggregeringen gäller alla kategorier och styr både grafen och händelsestaplarnas
                höjd. Antal räknar händelser i perioden.
              </p>
            </Section>

            <Section title="Serier">
              <ToggleRow
                label="Linjer"
                hint="Rita en linje per kategori."
                checked={config.showSeriesLine}
                onChange={(value) => update({ showSeriesLine: value })}
              />
              <div className="grid gap-2 sm:grid-cols-2">
                <SelectRow<FillMode>
                  label="Fyllning"
                  value={config.fillMode}
                  options={FILL_OPTIONS}
                  onChange={(value) => update({ fillMode: value })}
                />
                <SelectRow<Curve>
                  label="Linjebrytning"
                  value={config.curve}
                  options={CURVE_OPTIONS}
                  onChange={(value) => update({ curve: value })}
                />
              </div>
              <div className="grid gap-x-4 sm:grid-cols-2">
                <RangeRow
                  label="Fyllnadsopacitet"
                  value={config.fillOpacity}
                  min={0}
                  max={1}
                  step={0.02}
                  onChange={(value) => update({ fillOpacity: value })}
                  format={formatPercent}
                />
                <RangeRow
                  label="Linjebredd"
                  value={config.lineWidth}
                  min={1}
                  max={6}
                  step={0.25}
                  onChange={(value) => update({ lineWidth: value })}
                  format={formatPx}
                />
                <RangeRow
                  label="Punktradie"
                  value={config.pointRadius}
                  min={1}
                  max={7}
                  step={0.2}
                  onChange={(value) => update({ pointRadius: value })}
                  format={formatPx}
                />
                <SelectRow<PaletteId>
                  label="Färgpalett"
                  value={config.palette}
                  options={PALETTE_OPTIONS}
                  onChange={(value) => update({ palette: value })}
                />
              </div>
              <ToggleRow
                label="Punkt per period"
                hint="Visa en punkt för varje kategori och period."
                checked={config.showPeriodPoints}
                onChange={(value) => update({ showPeriodPoints: value })}
              />
            </Section>

            <Section title="Händelser">
              <ToggleRow
                label="Händelsestaplar"
                hint="Staplar från nolllinjen till periodens aggregerade värde."
                checked={config.showEventBars}
                onChange={(value) => update({ showEventBars: value })}
              />
              <SelectRow<PointMode>
                label="Händelsepunkter"
                value={config.pointMode}
                options={POINT_OPTIONS}
                onChange={(value) => update({ pointMode: value })}
              />
            </Section>

            <Section title="Y-axel">
              <div className="grid gap-2 sm:grid-cols-2">
                <SelectRow<YDomainMode>
                  label="Y-domän"
                  value={config.yDomainMode}
                  options={DOMAIN_OPTIONS}
                  onChange={(value) => update({ yDomainMode: value })}
                />
                <SelectRow<string>
                  label="Antal ticks"
                  value={String(config.yTicks)}
                  options={Y_TICK_OPTIONS}
                  onChange={(value) => update({ yTicks: Number(value) })}
                />
              </div>
              {config.yDomainMode === 'manual' && (
                <div className="mt-1 grid grid-cols-2 gap-2 rounded-lg border border-cyan-400/15 bg-cyan-400/[0.04] p-2">
                  <label>
                    <FieldLabel>Min</FieldLabel>
                    <input
                      type="number"
                      step="any"
                      value={config.yMin ?? ''}
                      onChange={(event) => {
                        const raw = event.target.value;
                        const value = raw === '' ? null : Number(raw);
                        update({ yMin: value !== null && Number.isFinite(value) ? value : null });
                      }}
                      placeholder="auto"
                      className={inputClass}
                    />
                  </label>
                  <label>
                    <FieldLabel>Max</FieldLabel>
                    <input
                      type="number"
                      step="any"
                      value={config.yMax ?? ''}
                      onChange={(event) => {
                        const raw = event.target.value;
                        const value = raw === '' ? null : Number(raw);
                        update({ yMax: value !== null && Number.isFinite(value) ? value : null });
                      }}
                      placeholder="auto"
                      className={inputClass}
                    />
                  </label>
                  <p className="col-span-2 text-[9px] leading-relaxed text-slate-500">
                    0 ingår alltid i domänen. Lämna ett fält tomt för att låta data styra den
                    gränsen.
                  </p>
                </div>
              )}
              <ToggleRow
                label="Nolllinje"
                checked={config.showZeroLine}
                onChange={(value) => update({ showZeroLine: value })}
              />
              <ToggleRow
                label="Rutnät"
                checked={config.showGrid}
                onChange={(value) => update({ showGrid: value })}
              />
              <ToggleRow
                label="Värdeetiketter"
                checked={config.showValueLabels}
                onChange={(value) => update({ showValueLabels: value })}
              />
            </Section>

            <Section title="Guider">
              <div className="grid sm:grid-cols-2">
                <ToggleRow
                  label="Dagslinjer"
                  checked={config.showDayRules}
                  onChange={(value) => update({ showDayRules: value })}
                />
                <ToggleRow
                  label="Period-/veckolinjer"
                  checked={config.showWeekRules}
                  onChange={(value) => update({ showWeekRules: value })}
                />
                <ToggleRow
                  label="Månads-/årslinjer"
                  checked={config.showMonthRules}
                  onChange={(value) => update({ showMonthRules: value })}
                />
                <ToggleRow
                  label="Nu-linjen"
                  checked={config.showNowLine}
                  onChange={(value) => update({ showNowLine: value })}
                />
              </div>
            </Section>

            <Section
              title={`Kategorier (${visibleCategoryCount}/${categories.length} synliga)`}
            >
              {categories.length === 0 ? (
                <p className="text-[10px] text-slate-500">Inga kategorier i databasen än.</p>
              ) : (
                <>
                  <div className="max-h-40 space-y-0.5 overflow-y-auto pr-1">
                    {categories.map((category) => {
                      const visible = !hidden.has(category);
                      return (
                        <label
                          key={category}
                          className="flex cursor-pointer items-center justify-between gap-3 rounded-md px-1 py-1 hover:bg-white/[0.03]"
                        >
                          <span className="flex min-w-0 items-center gap-2 text-[11px] text-slate-200">
                            <span
                              className="h-2.5 w-2.5 shrink-0 rounded-full"
                              style={{ backgroundColor: colorForCategory(category, config.palette) }}
                            />
                            <span className="truncate">{category}</span>
                          </span>
                          <input
                            type="checkbox"
                            checked={visible}
                            onChange={() => toggleCategory(category)}
                            className="h-4 w-4 shrink-0 accent-cyan-400"
                          />
                        </label>
                      );
                    })}
                  </div>
                  {hidden.size > 0 && (
                    <button
                      type="button"
                      onClick={() => update({ hiddenCategories: [] })}
                      className="mt-1.5 rounded-md px-1.5 py-1 text-[10px] font-medium text-cyan-300 transition hover:bg-cyan-400/10"
                    >
                      Visa alla kategorier
                    </button>
                  )}
                </>
              )}
            </Section>
          </div>
        </div>

        <footer className="flex items-center justify-between gap-3 border-t border-white/[0.06] px-5 py-3">
          <button
            type="button"
            onClick={() => resetGraphConfig()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.02] px-2.5 py-2 text-[11px] font-medium text-slate-300 transition hover:bg-white/[0.06]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Återställ standard
          </button>
          <button
            type="button"
            onClick={() => openGraphSettings(false)}
            className="rounded-lg bg-cyan-400 px-3.5 py-2 text-[11px] font-semibold text-slate-950 transition hover:bg-cyan-300"
          >
            Klar
          </button>
        </footer>
      </div>
    </div>
  );
}

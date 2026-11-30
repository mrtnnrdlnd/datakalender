import { useState } from 'react';
import {
  Check,
  CloudSun,
  Loader2,
  MapPin,
  Search,
  Trash2,
} from 'lucide-react';
import { useStore } from '../state/store';
import { addDays, dateInputValue } from '../core/time';
import {
  DEFAULT_WEATHER_LOCATION,
  searchWeatherLocations,
  type WeatherLocation,
} from '../core/import/weather';

const inputClass =
  'w-full rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1.5 text-[12px] text-slate-200 outline-none transition placeholder:text-slate-600 focus:border-cyan-400/40 focus:bg-white/[0.04]';

function locationLabel(location: WeatherLocation): string {
  const parts = [location.name, location.admin1, location.country].filter(
    (part): part is string => Boolean(part && part.trim() !== ''),
  );
  return [...new Set(parts)].join(', ');
}

function lastMonthDefault(): string {
  return dateInputValue(addDays(new Date(), -30).toISOString());
}

function nextWeekDefault(): string {
  return dateInputValue(addDays(new Date(), 7).toISOString());
}

export function WeatherImportPanel() {
  const weatherLoading = useStore((state) => state.weatherLoading);
  const dataBusy = useStore((state) => state.dataBusy);
  const importWeather = useStore((state) => state.importWeather);
  const removeWeatherData = useStore((state) => state.removeWeatherData);

  const [query, setQuery] = useState(DEFAULT_WEATHER_LOCATION.name);
  const [location, setLocation] = useState<WeatherLocation>(DEFAULT_WEATHER_LOCATION);
  const [results, setResults] = useState<WeatherLocation[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [from, setFrom] = useState(lastMonthDefault);
  const [to, setTo] = useState(nextWeekDefault);
  const [imported, setImported] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const invalidRange = from > to;

  const search = async () => {
    if (searching) return;
    setSearching(true);
    setSearchError(null);
    try {
      const found = await searchWeatherLocations(query);
      setResults(found);
      if (found.length === 0) setSearchError('Inga platser hittades. Prova ett annat namn.');
    } catch (error) {
      setSearchError(error instanceof Error ? error.message : String(error));
    } finally {
      setSearching(false);
    }
  };

  const choose = (result: WeatherLocation) => {
    setLocation(result);
    setQuery(result.name);
    setResults([]);
    setSearchError(null);
  };

  const runImport = async () => {
    setImported(false);
    const ok = await importWeather(location, from, to);
    if (ok) setImported(true);
  };

  const handleRemove = async () => {
    if (!confirmRemove) {
      setConfirmRemove(true);
      return;
    }
    await removeWeatherData();
    setConfirmRemove(false);
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-cyan-400/15 bg-cyan-400/[0.04] p-3.5">
        <div className="flex items-center gap-2 text-[12px] font-semibold text-cyan-100">
          <CloudSun className="h-4 w-4" />
          Väder från Open-Meteo
        </div>
        <p className="mt-1 text-[10px] leading-relaxed text-cyan-100/60">
          Ingen API-nyckel behövs. Appen hämtar daglig temperatur, nederbörd, vind och väderkod
          direkt i webbläsaren och sparar varje dag som en händelse i kategorin <strong>Väder</strong>.
          Efter importen fungerar allt offline som vanligt.
        </p>
      </div>

      <section>
        <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500">
          Plats
        </div>
        <form
          className="flex items-center gap-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            void search();
          }}
        >
          <div className="relative min-w-0 flex-1">
            <MapPin className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Sök ort, t.ex. Göteborg"
              className={`${inputClass} pl-8`}
              spellCheck={false}
            />
          </div>
          <button
            type="submit"
            disabled={searching || query.trim().length < 2}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1.5 text-[11px] font-medium text-slate-200 transition hover:bg-white/[0.06] disabled:opacity-50"
          >
            {searching ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Search className="h-3.5 w-3.5" />
            )}
            Sök
          </button>
        </form>

        {results.length > 0 && (
          <div className="mt-1.5 overflow-hidden rounded-lg border border-white/[0.08] bg-[#0b1424]">
            {results.map((result) => (
              <button
                key={`${result.latitude},${result.longitude},${result.name}`}
                type="button"
                onClick={() => choose(result)}
                className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[11px] text-slate-300 transition hover:bg-white/[0.05] hover:text-slate-100"
              >
                <span className="truncate">{locationLabel(result)}</span>
                <span className="shrink-0 font-mono text-[9px] text-slate-600">
                  {result.latitude.toFixed(2)}, {result.longitude.toFixed(2)}
                </span>
              </button>
            ))}
          </div>
        )}
        {searchError && <p className="mt-1.5 text-[10px] text-rose-300">{searchError}</p>}

        <div className="mt-2 flex items-center gap-2 rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-1.5 text-[11px] text-slate-300">
          <Check className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
          <span className="min-w-0 flex-1 truncate">
            {locationLabel(location)}
            <span className="ml-1.5 font-mono text-[9px] text-slate-600">
              {location.latitude.toFixed(4)}, {location.longitude.toFixed(4)}
            </span>
          </span>
        </div>
      </section>

      <section>
        <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500">
          Period
        </div>
        <div className="grid grid-cols-2 gap-2">
          <label>
            <div className="mb-1 text-[9px] text-slate-500">Från</div>
            <input
              type="date"
              value={from}
              onChange={(event) => setFrom(event.target.value)}
              className={inputClass}
            />
          </label>
          <label>
            <div className="mb-1 text-[9px] text-slate-500">Till</div>
            <input
              type="date"
              value={to}
              onChange={(event) => setTo(event.target.value)}
              className={inputClass}
            />
          </label>
        </div>
        <p className="mt-1.5 text-[9px] leading-relaxed text-slate-500">
          Historik finns från 1940 (arkivet uppdateras med några dagars fördröjning) och prognoser
          cirka 16 dagar framåt.
        </p>
        {invalidRange && (
          <p className="mt-1 text-[10px] text-rose-300">Startdatum måste ligga före slutdatum.</p>
        )}
      </section>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void runImport()}
          disabled={weatherLoading || invalidRange}
          className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-400 px-3 py-2 text-[11px] font-semibold text-slate-950 transition hover:bg-cyan-300 disabled:cursor-wait disabled:opacity-60"
        >
          {weatherLoading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <CloudSun className="h-3.5 w-3.5" />
          )}
          {weatherLoading ? 'Hämtar väder…' : 'Importera väder'}
        </button>
        <button
          type="button"
          onClick={() => void handleRemove()}
          disabled={dataBusy}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-2 text-[11px] font-medium transition disabled:opacity-60 ${
            confirmRemove
              ? 'border-rose-400/40 bg-rose-500/20 text-rose-100 hover:bg-rose-500/30'
              : 'border-white/[0.08] bg-white/[0.03] text-slate-300 hover:border-rose-400/25 hover:bg-rose-500/10 hover:text-rose-200'
          }`}
          title={confirmRemove ? 'Klicka igen för att ta bort all väderdata' : 'Ta bort importerad väderdata'}
        >
          {dataBusy && confirmRemove ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : confirmRemove ? (
            <Check className="h-3.5 w-3.5" />
          ) : (
            <Trash2 className="h-3.5 w-3.5" />
          )}
          {confirmRemove ? 'Säker? Klicka igen' : 'Ta bort väderdata'}
        </button>
        {imported && (
          <span className="text-[10px] text-emerald-300">
            Klart – händelserna ligger i kalendern.
          </span>
        )}
      </div>

      <p className="text-[9px] leading-relaxed text-slate-500">
        Väderhändelserna taggas med <code className="rounded bg-black/25 px-1">väder</code> och{' '}
        <code className="rounded bg-black/25 px-1">open-meteo</code> och får stabila id:n per
        plats och datum. Att importera samma period igen uppdaterar i stället för att dubblera.
        Mätvärdena heter <code className="rounded bg-black/25 px-1">weather_temp_max</code>,{' '}
        <code className="rounded bg-black/25 px-1">weather_temp_min</code>,{' '}
        <code className="rounded bg-black/25 px-1">weather_precipitation</code> och{' '}
        <code className="rounded bg-black/25 px-1">weather_wind_max</code>, så de kan väljas i
        grafen.
      </p>
    </div>
  );
}

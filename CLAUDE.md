# CLAUDE.md — Arkitektur och kodregler

## 1. Systemöversikt
Backend-fri Progressive Web App (PWA) för en generell datakalender med lokal lagring, GitHub-backup, BYOK LLM-agent och ett böjbart polärt årshjul med Grammar of Graphics-spår.
- **UI & Visualisering:** React 19, TypeScript (strict), Tailwind CSS v4, HTML5 2D Canvas (`d3-scale`, `@use-gesture/react`).
- **Lokal lagring:** Hive-partitionerade JSONL-filer i webbläsarens Origin Private File System (OPFS) med automatisk IndexedDB-fallback.
- **Frågemotor:** DuckDB-Wasm i en WebWorker som läser JSONL-partitionerna via explicit kolumnschema och exponerar SQL-vyer.
- **Backup & Synk:** GitHub REST API (`@octokit/rest`).
- **LLM-agent:** Vercel AI SDK (`ai`) direkt i klienten med Bring Your Own Key (BYOK).

## 2. Strikta arkitekturgränser
1. **Ingen SQL i UI eller Visualisering:** All SQL körs via `src/core/db.ts`.
2. **Isolerat visualiseringslager (`src/viz/`):** Komponenter under `src/viz/` får INTE importera DuckDB, OPFS, Octokit eller Vercel AI SDK. De konsumerar enbart `Atom[]`, `camera`, `centerTime` och `layers` från `src/state/store.ts`.
3. **Zod som enda sanningskälla:** Alla datastrukturer för JSONL-rader och LLM-verktyg definieras i `src/core/schema.ts` med Zod.

## 3. Datalager: Atom + OPFS + DuckDB-Wasm
- **Universell primitiv (`Atom`):** Händelser, mätvärden, scheman (`stream: "_schema"`) och sparade vyer (`stream: "_views"`) lagras som append-only rader i `data/year=YYYY/month=MM/atoms.jsonl`.
- **DuckDB-vyer:**
  - `active_atoms`: Läser JSONL med explicit `columns`-specifikation, deduplicerar på `id` med `QUALIFY row_number() OVER (PARTITION BY id ORDER BY updated_at DESC) = 1` och filtrerar `deleted_at IS NULL`.
  - `metrics_long`: Plattar ut `values` via `LATERAL json_each(a.values)`.
  - `daily_slices`: Konverterar till lokal IANA-tidszon och klipper värden proportionellt över midnatt.

## 4. Visualisering: Böjbart Årshjul & Grammar of Graphics (`src/viz/`)
- Årshjulet består av 52 veckosektorer × 7 koncentriska veckodagsringar (måndag ytterst/överst, söndag innerst/nederst) med rundade hörn och luftmellanrum samt ett yttre/övre Grammar of Graphics-spår för veckoaggregerade mätvärden.
- Draggester roterar hjulet runt krökningscentrum $(cx, cy)$ med tröghetsmoment (`requestAnimationFrame`-dämpning). Zoom böjer ut krökningen $k(\text{zoom}) \in [0, 1]$ utan att orsaka kraftig rotation.

## 5. GoG-spec: följ Observable Plot, hitta inte på ett eget graf-JSON
- Agentens `set_view` och `GogLayerSchema` ska använda Observable Plot:s kanalspråk: **`mark`, `x`, `y`, `color`, `facet`** (plus årshjulets egna fält `yTrack`, `stream`, `aggregate`, `yMin`/`yMax`).
- `x` är tiden (`start`/`end`), `y` är mätvärdet, `color` är en fast färg eller en kanal (`stream`, `tags.<namn>` eller ett metricnamn) och `facet` delar in spåret i rader (`stream`/`tags.<namn>`).
- Mark-specifika kanaler får heta samma sak som i Plot, t.ex. `y1`/`y2` för `errorbar`/`band` och `text` för `text`.
- Datumcellernas färg är kalenderns fill-kanal: `wheel.calendar.color` (`by`, `colors`, `palette`, `range`, `min`/`max`) styr cellernas färg i stället för den automatiska blandningen. `by` är `stream`, `tags.<namn>` (kategoriellt) eller ett metricnamn (sekventiell skala). Utan `color` gäller automatiken.
- `color` i ett spår får även vara en färgskala i Plot-anda: `{ type: 'threshold' | 'linear', domain, range }`. Tröskelfärger klipps i renderaren (band/area/linje delas vid tröskeln) i stället för att datan dupliceras i flera serier eller fält.
- Beräknade kurvor är en spår-transform, inte nya data: `transform: { type: 'response', halfLife/timeConstant, absorption, baseline }` räknar en impuls-responskurva (koffein, CTL/ATL) från atomerna i renderaren i stället för att kurvan lagras som egna rader.
- Trendlinjer/regression är också spår-transforms: `transform: { type: 'trend', method: 'linear' | 'polynomial' | 'loess' | 'movingAverage', degree/window/bandwidth }` räknar fit-kurvan i renderaren över råvärdena i vyn.
- Nya marktyper läggs i `GogMarkSchema` och får en renderer i `src/viz/gog/markRenderers.ts`; inför inte ett parallellt JSON-format för grafer.

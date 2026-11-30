# CLAUDE.md — Arkitektur och kodregler

## 1. Systemöversikt
Backend-fri Progressive Web App (PWA) för en generell datakalender med lokal lagring, GitHub-backup, BYOK LLM-agent och ett böjbart polärt årshjul med Grammar of Graphics-spår.
- **UI & Visualisering:** React 19, TypeScript (strict), Tailwind CSS v4, HTML5 2D Canvas (`d3-scale`, `@use-gesture/react`) samt `@observablehq/plot`.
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

# CLAUDE.md — Hexagonal arkitektur, plugins och kodregler

## 1. Systemöversikt
Backend-fri Progressive Web App (PWA) för en generell datakalender med lokal lagring, tvåvägs GitHub-synk, BYOK LLM-agent och ett böjbart polärt årshjul (60 fps) med Grammar of Graphics-spår.
- **UI & Visualisering:** React 19, TypeScript (strict), Tailwind CSS v4, HTML5 2D Canvas (`d3-scale`, `@use-gesture/react`).
- **Lokal lagring:** Hive-partitionerade JSONL-filer i webbläsarens OPFS med automatisk IndexedDB-fallback.
- **Frågemotor:** Inkrementell DuckDB-Wasm i WebWorker som bara byter ut ändrade månadsfiler.
- **Backup & Synk:** Tvåvägs GitHub REST API (`@octokit/rest`) med upptäckt av fjärrpartitioner och 409-omförsök.
- **LLM-agent:** Vercel AI SDK (`ai`) direkt i klienten med Bring Your Own Key (BYOK) via plugin-register.

## 2. Hexagonal arkitektur och strikta gränser (kontrolleras i ESLint)

Beroenden pekar alltid inåt mot `src/domain/`. `eslint.config.js` blockerar regelbrott vid `npm run lint`.

| Ring | Katalog | Får importera | Förbjudet |
| --- | --- | --- | --- |
| **Domän** | `src/domain/` | `zod`, stdlib | Portar, applikation, adaptrar, plugins, UI, viz, React, SDK:er |
| **Portar** | `src/ports/` | `src/domain/`, `zod` | Applikation, adaptrar, plugins, UI, viz, React, SDK:er |
| **Plugins** | `src/plugins/` | `src/domain/`, `src/ports/`, rena `src/core/`-hjälpare (`@ai-sdk/*` endast i `plugins/providers/`) | Adaptrar, bootstrap, state, UI, viz, React, DuckDB, Octokit, idb-keyval |
| **Applikation** | `src/application/` | `src/domain/`, `src/ports/`, `src/plugins/` | Adaptrar, bootstrap, state, UI, viz, React, SDK:er |
| **Adaptrar** | `src/adapters/` | `src/domain/`, `src/ports/`, `src/plugins/`, externa SDK:er | UI, viz, state |
| **Sammansättning** | `src/bootstrap/` | Kopplar ihop adaptrar + standardplugins till `AppKernel` | — |
| **Tillstånd** | `src/state/` | `src/domain/`, `src/bootstrap/` (via `state/kernel.ts`), `zustand` | Direkt DuckDB/Octokit/AI SDK |
| **Visualisering** | `src/viz/` | `src/domain/`, `src/viz/`, `src/state/viewportStore` | Applikation, portar, adaptrar, SDK:er, `core/db|storage|agent|connections` |
| **UI** | `src/ui/` | `src/domain/`, `src/state/store`, `src/state/kernel`, `src/viz/` | Adaptrar, portar, SDK:er, `core/db|storage|agent|connections|providers|demoActions` |

`src/core/` innehåller rena domän- och hjälpmoduler (SQL-byggare, datum, form-parsers, ICS/JSON-mappning) samt tunna bakåtkompatibla delegater till `getAppKernel()`. Ny kod ska importera `src/domain/`, `src/ports/`, `src/plugins/` eller `src/state/kernel.ts`.

## 3. Datalager, skalbarhet och 60fps-prestanda
- **Universell primitiv (`Atom`):** Händelser, mätvärden, scheman (`stream: "_schema"`) och sparade vyer (`stream: "_views"`) lagras som append-only rader i `data/year=YYYY/month=MM/atoms.jsonl`.
- **Inkrementell DuckDB (`src/adapters/duckdbQueryAdapter.ts`):**
  - Varje månadsfil fingeravtrycksberäknas (FNV-1a). `syncPartitions(changedPaths)` läser, släpper och omregistrerar enbart ändrade månader och hoppar över vy-ombyggnad (`active_atoms`, `metrics_long`, `daily_slices`) när inget ändrats.
- **Tvåvägs GitHub-synk (`src/adapters/githubSyncAdapter.ts`):**
  - Upptäcker fjärrskapade månadsfiler via `git.getTree`, synkar parallellt (max 4 samtidigt) och slår ihop igen vid `409 Conflict`.
- **Fliklås (`LockPort` / Web Locks API):**
  - Skrivningar till partitioner och bakgrundsuppdatering av datakopplingar serialiseras över webbläsarflikar.
- **60fps Canvas utan React-omrendering (`src/state/viewportStore.ts`):**
  - Panorering, zoom och tröghetsrullning uppdaterar `viewportStore` direkt utanför React-trädet. `BendingWheelCanvas` ritar på RAF utan React re-renders och committar tillbaka till Zustand först när gesten stannat.
  - UI-komponenter som visar zoom prenumererar på `useViewportZoom()` eller `useExactViewportZoom()` (triggers aldrig vid ren panorering).
- **Caching:** Parsade atom-tidsstämplar (`atomTimestamps`), bucket-gruppering i `plotSeries.ts` och responskurvors doslistor använder `WeakMap`-cacher nycklade på `Atom[]`-referensen.

## 4. Så lägger du till ett nytt plugin (recept för LLM)

Alla utbyggnadspunkter använder `createPluginRegistry` (`src/plugins/registry.ts`) och testas i `src/plugins/__tests__/pluginContracts.test.ts`.

1. **Ny datakoppling (Connector):**
   - Lägg till typ i `DataConnectionKindSchema` (`src/domain/connection.ts`).
   - Skapa `src/plugins/connectors/<namn>Connector.ts` som implementerar `ConnectorPlugin` (`kind`, `label`, `promptGuide`, `load`).
   - Registrera i `createDefaultConnectorRegistry()` (`src/plugins/connectors/index.ts`). Agentens systemprompt och `SettingsModal` plockar upp kopplingen automatiskt.
2. **Nytt agentverktyg (Agent Tool):**
   - Skapa `src/plugins/tools/<namn>Tool.ts` som implementerar `AgentToolPlugin` (`name`, `description`, `parameters` med Zod, optional `promptRules`, `execute(input, ctx)` — ingen `ai`-import!).
   - Registrera i `createDefaultToolRegistry()` (`src/plugins/tools/index.ts`). `VercelAiLlmAdapter` och `composeSystemPrompt` inkluderar verktyget automatiskt.
3. **Ny LLM-leverantör (Provider):**
   - Lägg till leverantörs-id och standardmodell i `src/domain/config.ts`.
   - Lägg till en `LlmProviderPlugin` i `src/plugins/providers/builtins.ts`. `SettingsModal` listar registrerade leverantörer dynamiskt.
4. **Ny GoG-mark (`src/viz/gog/`):**
   - Lägg till namnet i `GogMarkSchema` (`src/domain/gog.ts`).
   - Lägg till renderare i `src/viz/gog/markRenderers.ts` och registrera `GogMarkPlugin` (inkl. metadata som `isRange`, `isSampled`, `keepZero`) i `src/viz/gog/markRegistry.ts`.
5. **Ny GoG-transform (`src/viz/gog/transforms/`):**
   - Lägg till schema i `GogTransformSchema` (`src/domain/gog.ts`).
   - Skapa `src/viz/gog/transforms/<namn>Transform.ts` (`GogTransformPlugin`) och registrera i `src/viz/gog/transforms/index.ts`.

## 5. GoG-spec: följ Observable Plot
- `GogLayerSchema` och `set_view` använder Observable Plot:s kanalspråk: **`mark`, `x`, `y`, `color`, `facet`** (plus årshjulets egna fält `yTrack`, `stream`, `aggregate`, `yMin`/`yMax`).
- `color` får vara en fast färg, en kanal (`stream`, `tags.<namn>`, metric) eller en skala (`{ type: 'threshold' | 'linear', domain, range }`).
- Beräknade kurvor och trendlinjer är spår-transforms (`response`, `trend`), inte nya data-atomer.
- Använd aldrig `window.alert`, `window.confirm` eller `window.open` i UI — använd inline-bekräftelser och `useFlashMessage`.

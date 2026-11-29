# CLAUDE.md — Arkitektur och kodregler

## 1. Systemöversikt
Detta är en helt backend-fri Progressive Web App (PWA) för en 3D-datakalender med lokal lagring, GitHub-backup och en BYOK LLM-agent.
- **UI & 3D:** React 19, TypeScript (strict), Tailwind CSS, React Three Fiber (`@react-three/fiber`), Three.js.
- **Lokal lagring:** Partitionerade JSONL-filer i webbläsarens Origin Private File System (OPFS).
- **Frågemotor:** DuckDB-Wasm i en dedikerad WebWorker som läser OPFS och bygger ett typat relationssnapshot.
- **Backup & Synk:** GitHub REST API (`@octokit/rest`) — INTE `isomorphic-git` över rå Git HTTP (på grund av CORS i webbläsare).
- **LLM-agent:** Vercel AI SDK (`ai`) direkt i klienten med Bring Your Own Key (BYOK).

## 2. Strikta arkitekturgränser
1. **Ingen SQL i UI eller 3D:** All SQL ska ligga i `src/core/db/queries.ts` och exekveras i `duckdb.worker.ts`.
2. **Isolerad 3D-scen:** Komponenter under `src/scene/` får INTE importera DuckDB, OPFS, Octokit eller Vercel AI SDK. De tar enbart emot färdigaggregerad data och veckofönster via `src/state/store.ts`.
3. **Zod som enda sanningskälla:** Alla datastrukturer för JSONL-rader och LLM-verktyg definieras i `src/core/schema/` med Zod. Härled TypeScript-typer via `z.infer<typeof ...>`.

## 3. Datalager: OPFS + JSONL + DuckDB-Wasm
- **Mappstruktur i OPFS:** Lagra händelser Hive-partitionerat per år och månad:
  `data/year=YYYY/month=MM/events.jsonl`
- **Format:** Varje rad i `.jsonl` är ett kompakt JSON-objekt validerat mot `CalendarEventSchema` (UTC-tidsstämplar i ISO-8601, `timezone` som IANA-sträng, `metrics` som platt nyckel-värde med `number`, `tags` som `string[]`).
- **DuckDB-koppling:**
  - Kör alltid DuckDB-Wasm i `src/core/db/duckdb.worker.ts` så att huvudtråden (60–120 fps 3D) aldrig blockeras.
  - Läs OPFS-partitionerna i workern, validera raderna med Zod och bygg ett typat snapshot: `event_rows`, `event_metrics`, `event_tags`. Exponera sedan en samlad SQL-vy `events` där `metrics` är `MAP(VARCHAR, DOUBLE)` och `tags` är `VARCHAR[]`.
  - **Inga DuckDB-extensions i runtime.** `read_json_auto`/ICU laddas ned från nätet och kraschar i en trådad COI-worker, vilket bryter offline-läget. Använd enbart core-funktioner (`map_from_entries`, `map_extract_value`, `list_contains`, `strftime`, `date_trunc`) och `TIMESTAMP` i UTC utan `TIMESTAMPTZ`/`AT TIME ZONE`.
  - Registrera inte OPFS-filhandtag med `BROWSER_FSACCESS`: ett persistent sync access-handtag låser filerna mot skrivningar. OPFS är fortfarande enda sanningskällan; workern läser om och bygger om snapshotet vid varje refresh.

## 4. GitHub REST API-synk (`src/core/sync/github.sync.ts`)
- Använd `@octokit/rest` mot `/repos/{owner}/{repo}/contents/{path}`.
- **UTF-8 och Base64:** Använd ALDRIG naiv `btoa()`/`atob()` direkt på strängar (det kraschar på å, ä, ö och emojis). Använd `TextEncoder` och `TextDecoder` vid konvertering till/från Base64.
- **Konflikthantering & Historik:**
  - Spara senast kända GitHub blob-`sha` per fil i lokal metadata.
  - Skapa en tydlig commit-message vid varje synkad mutation (t.ex. `agent: flyttade 3 händelser till 2026-12`) så att Git-historiken fungerar som ångra-logg.
  - Vid `409 Conflict` på SHA: hämta fjärrfilen, slå ihop JSONL-rader baserat på `event.id` där högst `updated_at` vinner, och pusha på nytt.

## 5. LLM-agent & BYOK (`src/agent/`)
- **Nyckelsäkerhet:** Lagra API-nycklar och GitHub Personal Access Token (PAT) enbart i IndexedDB via `src/core/storage/keystore.ts` (`idb-keyval`). Skriv ALDRIG nycklar till OPFS `data/`-mappen eller till GitHub.
- **Anthropic CORS:** Vid instansiering av `@ai-sdk/anthropic` i webbläsaren måste headern `'anthropic-dangerous-direct-browser-access': 'true'` skickas med.
- **Systemprompt:** Injicera alltid aktuell lokal tid, veckodag och användarens IANA-tidszon i systemprompten vid varje anrop.
- **Skyddsräcken (Guardrails):**
  - Verktyg som skapar, ändrar eller tar bort händelser MÅSTE ha parametern `dry_run: z.boolean().default(true)`.
  - Agenten kör först med `dry_run: true`, visar konsekvensen i chatten och anropar med `dry_run: false` först efter användarens bekräftelse.
  - `dry_run: false` är dessutom blockerat i verktyget: en mutation blir en `CalendarMutationPlan` i Zustand som först verkställs när användaren klickar **Bekräfta**.
  - Ge agenten navigeringsverktyget (`focus_3d_view`) som flyttar kalenderfönstret till veckan som innehåller ett datum samt byter kategori/mätvärde. 3D-kameran är fast och styrs aldrig av agenten.

## 6. 3D-visualisering (`src/scene/`)
- **Fast kamera:** `CalendarCanvas.tsx` använder fasta kamerariktningar (ingen `OrbitControls`, ingen zoom). Användaren väljer mellan vyerna `iso`, `front`, `left`, `right` och `high` via `store.viewPreset`. Kameran fit:ar mot scenens synliga innehåll – stapelkuvert, axlar, etiketter och kubvägg, inte tomma bounding-box-hörn – centrerar den projicerade ytan och backar tills den täcker ca 97 % av ramen. Därför fyller grafen och kalendern både bredd och höjd, även på smala eller ultrabreda viewports.
- **Instanced Rendering:** Använd alltid `<instancedMesh>` i `EventInstances.tsx` för händelsestaplar. Skapa ALDRIG enskilda `<mesh>`-komponenter per kalenderhändelse.
- **Tidsaxeln är veckor:** X-axeln visar 4–32 ISO-veckor som auto-anpassas efter skärmens proportioner, och 2–32 veckor när användaren zoomar dagskuberna. Intervallet får alltid sitt intervall från `store.window`, som sätts kontinuerligt av drag i `src/scene/DayCubes.tsx`, av veckopilarna i topbaren eller av zoom (skroll/nyp/knappar) som ändrar antalet veckor.
- **Prestanda i animationsloopen:**
  - Använd aldrig React `useState` eller Zustand-prenumerationer som triggar omrendering inuti `useFrame`. Läs tillstånd via `useStore.getState()` i `useFrame`.
  - Uppdatera `InstancedMesh`-matriser och färger via återanvända `THREE.Object3D` och `THREE.Color`-instanser endast när aggregerad data ändras.
  - Anropa `.dispose()` på geometrier och material vid unmount.

## 7. 3D-veckokalender (`src/scene/DayCubes.tsx` + `src/core/calendar.ts`)
- Dagarna renderas som en `instancedMesh` med kvadratiska kuber i veckokolumner × 7 dagrader. `visibleWeeksForViewport()` räknar fram ett auto-fit på 4–32 veckor från canvasens proportioner så att hela kompositionen får samma bredd/höjd-förhållande som skärmen, och zoomfaktorn `store.calendarZoom` (0,5–2,5) ger via `effectiveWeeks()` ett fönster på 2–32 veckor. `dayGridMetrics()` skalar kubstorleken med veckobredden så att kalendern fyller bredden och hjälper till att fylla höjden. Kolumnerna ligger på grafens veckopositioner i samma z-plan som x-axelns veckoetiketter; kantkolumner klipps med `clippingPlanes`.
- Antalet synliga veckor ligger i `store.visibleWeeks` (2–32). `store.autoWeeks` håller viewportens auto-fit (4–32), `store.calendarZoom` användarens zoom (1 = auto-fit). `setAutoWeeks()` räknar bara om fönstret när auto-fiten ändras, och `setCalendarZoom()`/`effectiveWeeks()` recentrerar fönstret kring dess mitt så att zoomningen sker ”på plats”. Dagens vecka ligger nära mitten som standard.
- Dagaggregat på lokal dag: dominant kategori, dagens datum ljusgrått, aktuell vecka streckad ram, vald händelse vit/utskjutande kub.
- Dra kontinuerligt i den nedre halvan av canvasen: `setWindowFrom()` flyttar starttiden i millisekunder, så veckokolumnerna glider med grafen i stället för att hoppa hela veckor. **Skroll eller nyp** i samma område zoomar dagskuberna genom att ändra antalet veckor (`setCalendarZoom`), aldrig kameran. Veckopilarna i topbaren, **Idag**, datumväljaren och zoomkontrollen (− / + / 1:1) gör samma typ av fönsterändring. Klick på en kub markerar dagens första händelse.
- Kubkalendern använder `store.windowEvents` så kategorifiltret slår igenom; `store.calendarEvents` cachar hela intervallet så veckobyten inte kräver ny DuckDB-fråga. Endast hopp utanför intervallet laddar om via `calendarRangeAroundWeek()`.
- Alla dagaggregat görs på **lokal** dag (`localDayKey`), medan lagring och SQL är UTC.
- Ingen 2D-kalenderpanel: kalendern är en del av 3D-scenen och kameran är fast.

## 8. Kodstandard och verifiering
- Undvik `any` och otypad `as`-casting.
- Kör `npm run typecheck` och `npm run test` efter varje ändring i `src/core/` eller `src/agent/`. Kör även `npm run build` innan en ändring anses klar.
- `npm run verify:sql` kör SQL-motorverifieringen mot DuckDB-Wasm i Node (utan extensions). `npm run smoke` bygger och kör en Chrome-baserad rök test av OPFS, worker och 3D.

## 9. Lokala implementationstillägg (viktigt för fortsatt arbete)
- **Tombstones:** Borttagningar sparas som `deleted: true` i JSONL i stället för att raden tas bort. Det gör att GitHub-merge inte återupplivar borttagna händelser. Alla SQL-frågor filtrerar `deleted = false`.
- **Zod-validering i workern:** JSONL tolkas och normaliseras i workern innan snapshotet byggs. Ogiltiga rader hoppas över och räknas som varningar; filerna lämnas orörda.
- **Relationssnapshot:** Inserts byggs i batcher (`buildInsertEventRowsSql` m.fl.) eftersom DuckDB-Wasm inte har ett smidigt appender-API i webbläsaren. Håll batchstorleken runt 400 händelser.
- **Mänsklig bekräftelse:** Mutationsverktygen skapar alltid en pending mutation. `src/state/store.ts` kör `commitMutation()` + eventuell auto-synk när användaren bekräftar. Agenten kan alltså aldrig skriva data själv.
- **Synk av metadata:** Senast kända GitHub-`sha` och lokala fingeravtryck sparas i IndexedDB. Oförändrade partitioner hoppas över för att spara API-anrop.
- **Tester:** Core-modulerna (`schema`, `time`, `queries`, `github.sync`-hjälpare) är rena och testas i Vitest utan webbläsare. OPFS-, worker- och 3D-kod verifieras med `npm run typecheck`, `npm run build`, `npm run verify:sql` och `npm run smoke`.

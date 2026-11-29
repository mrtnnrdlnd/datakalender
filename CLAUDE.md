# CLAUDE.md — Arkitektur och kodregler

## 1. Systemöversikt
Detta är en helt backend-fri Progressive Web App (PWA) för en datakalender med ett **böjbart årshjul** och lokal lagring, GitHub-backup och en BYOK LLM-agent.
- **UI & visualisering:** React 19, TypeScript (strict), Tailwind CSS, HTML5 Canvas 2D, Grammar of Graphics (d3-scale/d3-array/d3-shape) och `@observablehq/plot` för analysgrafer.
- **Lokal lagring:** Partitionerade JSONL-filer i webbläsarens Origin Private File System (OPFS).
- **Frågemotor:** DuckDB-Wasm i en dedikerad WebWorker som läser OPFS och bygger ett typat relationssnapshot.
- **Backup & Synk:** GitHub REST API (`@octokit/rest`) — INTE `isomorphic-git` över rå Git HTTP (på grund av CORS i webbläsare).
- **LLM-agent:** Vercel AI SDK (`ai`) direkt i klienten med Bring Your Own Key (BYOK).
- **Gest- och skalningslager:** `@use-gesture/react` för drag/nyp, d3 för tid-, mätvärdes- och färgskalor.

## 2. Strikta arkitekturgränser
1. **Ingen SQL i UI eller visualisering:** All SQL ska ligga i `src/core/db/queries.ts` och exekveras i `duckdb.worker.ts`.
2. **Isolerad visualisering:** Komponenter under `src/viz/` får INTE importera DuckDB, OPFS, Octokit eller Vercel AI SDK. De tar enbart emot färdigaggregerad data (händelser, kategorier, mätvärden) och vyns tillstånd via `src/state/store.ts`. De får inte heller läsa OPFS eller starta workers.
3. **Zod som enda sanningskälla:** Alla datastrukturer för JSONL-rader och LLM-verktyg definieras i `src/core/schema/` med Zod. GoG-scener, marks och Plot-specs definieras i `src/viz/gog/schema.ts` med Zod. Härled TypeScript-typer via `z.infer<typeof ...>`.

## 3. Datalager: OPFS + JSONL + DuckDB-Wasm
- **Mappstruktur i OPFS:** Lagra händelser Hive-partitionerat per år och månad:
  `data/year=YYYY/month=MM/events.jsonl`
- **Format:** Varje rad i `.jsonl` är ett kompakt JSON-objekt validerat mot `CalendarEventSchema` (UTC-tidsstämplar i ISO-8601, `timezone` som IANA-sträng, `metrics` som platt nyckel-värde med `number`, `tags` som `string[]`).
- **DuckDB-koppling:**
  - Kör alltid DuckDB-Wasm i `src/core/db/duckdb.worker.ts` så att huvudtråden aldrig blockeras.
  - Använd den **enkeltrådade EH-bundlen**, inte den trådade COI-bundlen. COI gav intermittenta korrupta Arrow-resultat efter omladdning (`Reader is not file`, `offset is out of bounds`) och gjorde ibland kalendern tom. Snapshotet är litet nog att en tråd räcker; behåll COOP/COEP i servern men registrera ingen `coi`-bundle.
  - Läs OPFS-partitionerna i workern, validera raderna med Zod och bygg ett typat snapshot: `event_rows`, `event_metrics`, `event_tags`. Exponera sedan en samlad SQL-vy `events` där `metrics` är `MAP(VARCHAR, DOUBLE)` och `tags` är `VARCHAR[]`.
  - **Inga DuckDB-extensions i runtime.** `read_json_auto`/ICU laddas ned från nätet och bryter offline-läget. Använd enbart core-funktioner (`map_from_entries`, `map_extract_value`, `list_contains`, `strftime`, `date_trunc`) och `TIMESTAMP` i UTC utan `TIMESTAMPTZ`/`AT TIME ZONE`.
  - **Hämta frågeresultat som en ström:** använd `conn.send(sql)` och konsumera Arrow-batchen. `conn.query()` gör `console.assert(reader.isFile())` och returnerar tyst en **tom tabell** när DuckDB svarar med en ström.
  - Registrera inte OPFS-filhandtag med `BROWSER_FSACCESS`: ett persistent sync access-handtag låser filerna mot skrivningar. OPFS är fortfarande enda sanningskällan; workern läser om och bygger om snapshotet vid varje refresh.
- **Datacache:** Store laddar ett intervall på ungefär **±1095 dagar (tre år)** kring vyns centrum (max 12 000 händelser). Bufferten är alltså flera år större än det som visas (högst ett år), så normal panorering laddar inte om data. Laddningarna serialiseras i en kö på modulnivå (`calendarLoadChain` + `queuedCalendarRange`): bara en range läses i taget, den senast begärda vinner, och vyns slutliga position laddas innan kön töms. Visa inte mer än ett år i taget i årshjulet.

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
- **Systemprompt:** Injicera alltid aktuell lokal tid, veckodag, användarens IANA-tidszon, aktivt tidsfönster och aktuell böjning/zoom i systemprompten vid varje anrop.
- **Skyddsräck (Guardrails):**
  - Verktyg som skapar, ändrar eller tar bort händelser MÅSTE ha parametern `dry_run: z.boolean().default(true)`.
  - Agenten kör först med `dry_run: true`, visar konsekvensen i chatten och anropar med `dry_run: false` först efter användarens bekräftelse.
  - `dry_run: false` är dessutom blockerat i verktyget: en mutation blir en `CalendarMutationPlan` i Zustand som först verkställs när användaren klickar **Bekräfta**.
  - Ge agenten navigeringsverktyget **`focus_view`** (inte `focus_3d_view`). Det flyttar tidsfönstret, zoomar tidslinjen/årshjulet (`zoom: year | quarter | month | week`) och byter kategori/mätvärde. Agenten styr aldrig någon kamera – det finns ingen kamera.

## 6. Grammar of Graphics och projektion (`src/viz/gog/`)
- **Renderingen är uppdelad i rena steg:** `scene.ts` mappar data till marks via `scales.ts`; `marks.canvas.ts` projicerar och ritar; `projection.ts` äger all böjningsmatematik. Ingen SQL eller dataläsning i dessa filer.
- **Zod:** Scenbyggaren är typad och dess output verifieras mot `GogSceneSchema` i Vitest – inte per frame i canvasens heta väg. Marktyperna är `interval`, `area`, `point` och `rule`. Kalenderdagarna ligger i `scene.days` (`CalendarDayMarkSchema`) och ritas som `interval`-marks. Lägg inte till nya marktyper utan att uppdatera schemat och ritaren.
- **Kalendern delar grafyta med grafen:** Grafen ligger ovanför baslinjen (`y ≥ 0`) och periodkalendern under (`y < 0`). Båda använder samma `x`, perioder och projektion. En period är `periodDays × pixelsPerDay` bred, har en kolumn i kalendern och `periodDays` dagceller staplade i rader. Period- och månadsregler spänner från `-calendarHeight` till `plotHeight` så att perioderna i grafen och kalendern alltid är i linje. Dagens cell är ljusgrå, vald händelses dag vit och tomma dagar mörka.
- **En gemensam grafarea:** Alla kategorier är dataset i samma area. Period för period summeras valt mätvärde (antal eller metric) per kategori och ritas som en fylld stegserie med en tydlig topplinje; serierna överlagras och delar en enda y-skala från `0` till högsta periodvärdet. Färgen identifierar kategorin. Händelserna finns som punkter på respektive periodserie och används för urval/hit-test. Rita aldrig en bana eller ett eget diagram per kategori.
- **Etiketter följer böjningen:** Veckonummer/perioddatum i `calendarHeader`-remsan, månadsnamnen strax innanför kalenderbandet och årtalen innanför månaderna projiceras med `projectPoint` och roteras med `tangentAngle(frame, x)`. Månaderna innehåller inget årtal; i stället får varje kalenderår i tidsfönstret en egen årtalsetikett vid årets mitt, som hamnar innanför den inre ringen i hjulläget. Även **delmånader** vid fönsterkanterna får en etikett, centrerad i den synliga delen, så det finns text på båda sidor om skarven. Etiketter nära skarven klipps mot sin egen sida (gammal text blöder inte över på den nya). Etiketterna roterar alltid med tangenten och vänds **inte** när hjulet roterar. Dagnumren syns så länge cellen har plats (cell ≥ 11 px), även i det slutna hjulet på stora skärmar, och roteras med samma tangent. De blittas från en förrenderad sifferatlas (`dayAtlases`/`drawDayNumber`, en per storlek och färg) i stället för `fillText` per cell; i böjt läge räcker en `translate/rotate` per periodkolumn och siffran cachelagras per `dayKey`. Söndagens dagnummer ritas i rött med en mörk kontur så att veckosluten syns på alla kategorifärger.
- **Års- och månadsstreck:** Månadsreglerna går `monthTick` px in mot mitten (8 px platt, 20 px böjt) och januarilinjen `yearTick` px (12 px platt, 54 px böjt) med ljusare stroke, så årets start/slut syns in mot hjulets mitt.
- **Kalendergeometri:** Kalendern har `periodDays` rader (1–10, standard 7) och en kolumn per period. I platt läge är dagcellernas sida periodens bredd `periodDays × pixelsPerDay`, så cellerna är kvadratiska och grafens periodkolumner och kalenderkolumnerna delar tidsaxel. `frame.calendarCell` är alltså `frame.weekWidth`; kalendern tar `CALENDAR_SHARE` av den tillgängliga höjden vid standardzoom och antalet perioder fyller bredden. `maxFlatPixelsPerDay(height, periodDays)` begränsar maxzoom så att grafen behåller en minsta plotthöjd när kuberna växer. Veckodagsguttern (`contentLeft`) ritas bara när perioden är 7 dagar, och etiketterna projiceras vid kalenderbandets vänstra kant så att de flyttar nedåt när böjningen ökar. I hjulläget blir kalenderhöjden `wheelCalendarHeight`, cellhöjden `wheelCalendarHeight / periodDays` och kalendern en inre ring (`R - y`). **Cellhöjden kläms alltid mot periodens bredd** (`Math.min(interpolerad cell, periodDays × pixelsPerDay)`), så en kort period aldrig blir höga smala staplar; vid period 1–4 blir den inre ringen därför tunnare än `wheelCalendarHeight` och dagsiffrorna försvinner när cellen understiger 11 px.
- **Kontinuerlig böjning:** Låt `k ∈ [0, 1]` styras av `pixelsPerDay` relativt hjulets passform. Vid `k = 0` är tidslinjen platt; vid `k = 1` gäller `365,25 × pixelsPerDay = 2πR` och cirkeln sluts. Interpolera mjukt (logaritmiskt + smoothstep), aldrig i diskreta hopp.
- **Projektionsformler:** Följ den matematiska specifikationen i `projection.ts`:
  - Platt: `sx = Xc + x`, `sy = Yc - y`.
  - Böjt: `kappa = 2πk / W_year`, `R = 1/kappa`, `theta = kappa * x`, `sx = Xc + (R + y) sin(theta)`, `sy = Yc + R - (R + y) cos(theta)`.
  - Canvas-vinklar: `canvasAngle = theta - π/2`.
  - Invers: `dx`, `dy`, `r`, `theta = atan2(dx, dy)`, `x = theta / kappa`, `y = r - R`.
- **Centrering:** Vid `k = 1` placeras hjulets centrum på skärmens mitt, vilket innebär att baslinjens tangent `Yc = hjulmitt − R`. Hela hjulet (inte bara tangentpunkten) ska vara centrerat och rymmas med marginal för månadsetiketter.
- **Hjulets geometri:** Ringens yttre radie är cirka 48 % av skärmens kortaste sida, så hjulet fyller nästan hela höjden och en stor del av bredden. Ringens tjocklek och plotthöjden får inte bero på antalet kategorier, så att böjningen inte hoppar när data laddas.
- **Hjulets skarv:** När `k` går mot 1 ritar `drawYearSeam` en skarv vid hjulets nederkant. Den äldre sidan (vänster) får en mjuk skugga och den nyare sidan en mörk fas plus en ljus kant 4 px in, så de två ändarna läses som två blad där det tidigare året glider in under det nya. Skarven tonas in från `k = 0,985`, ritas **ovanpå** vecko-, månads- och års etiketterna och sträcker sig in över deras ring. Etiketter i skarvzonen klipps mot sin egen sida, så gammal text aldrig blöder över på den nya sidan och åren inte överlappar varandra. Skarven påverkar bara ritningen – träffytan och tidsaxeln är oförändrade.
- **Marks i canvas:**
  - `interval`: `fillRect` i platt läge, annulär sektor med `ctx.arc` (inre/yttre radie) för händelsestaplar i hjulläget. **Kalenderdagceller är alltid rundade rutor** (`ctx.roundRect`), även i böjda lägen: bredden är lokal båglängd, höjden är radiell och rutan roteras med `tangentAngle(frame, x)` så att den följer kurvaturen. Dagceller känns igen på `y0 < 0 && y1 <= 0` (händelsestaplar har `y0 = 0`). Korta händelser ska ha en minsta bredd så att de syns.
  - `area`: de fyllda periodserierna (en per kategori, alla i samma area) samt kalenderpanelen under baslinjen.
  - `rule`: vertikala linjer i platt läge, radiella ekrar i hjulet. Period-/månadsregler och "nu"-linjen går genom både grafen och kalendern; dagregler bara genom grafen. Dagens datum markeras separat.
  - `point`: händelsernas topp, vald händelse i vitt.
- **Hit-testing:** Använd alltid `invertPoint()` och jämför mot marksens datakoordinater. För `y < 0` slås dagen upp med `hitTestDays()` och dess `firstEventId` väljs. Använd aldrig DOM-element per händelse eller webbläsarens `elementFromPoint`. Toleransen ska vara i datapixlar så att den fungerar lika bra platt som böjt.

## 7. Böjbar vy, state och interaktion
- **Store-modellen:** `store.centerMs` (vycentrum), `store.pixelsPerDay` (skala) och `store.viewport` (canvasens CSS-storlek) är sanningskällan. Härled `store.bend`, `store.visibleDays` och `store.window` i `computeViewState()`; sätt dem aldrig manuellt på olika håll.
- **Fönstret:** `window` får vara högst ett år och centreras kring `centerMs`. Vid `k = 1` är det exakt 365,25 dagar; årsgränsen möts vid hjulets nederkant. Ladda om data utanför cachen, inte vid varje drag.
- **Interaktion:**
  - Drag panorerar längs tidsaxeln: projicera fingerrörelsen på tangenten, `along = dx·cos θ + dy·sin θ` med `θ = tangentAngleAtPoint(frame, x, y)`, och sätt `centerMs -= (along / pixelsPerDay) · panScaleAtPoint(frame, x, y) · DAY_MS`. I platt läge är `θ = 0` och skalan `1`. När vyn är böjd följer draget i stället **vinkeln runt hjulets centrum**: `Δdagar = shortestAngleDelta(θ_prev, θ_now) · R / pixelsPerDay`, så en cirkelrörelse runt ringen snurrar hjulet varv efter varv i stället för att vända när fingret passerat ett kvarts varv. Den tomma navet (`r < R − calendarHeight`) saknar stabil vinkel och använder den linjära tangentprojektionen. `panScaleAtPoint` kompenserar för att en dag är kortare på kalenderringen och längre på graferingen (klämd till 0,5–2).
  - **Tröghet:** En snabb flick fortsätter efter släpp. Tangentiell hastighet (px/ms) low-passas, projiceras mot samma tangent och avtar exponentiellt (`MOMENTUM_TAU_MS = 260`, max 3 px/ms, stopp under 0,03 px/ms). Nytt drag, nyp eller skroll avbryter glidningen.
  - Skroll zoomar kring pekarens horisontella position (`offset = px - Xc`); ctrl+wheel (trackpad-nyp) använder starkare kurva. Nypets mittpunkt panorerar längs tangenten med samma projektion som draget. Nypanvändning: `@use-gesture`s pinch-`offset` är kumulativ mellan gester, så normalisera mot `state.lastOffset` vid geststart och använd medianen av de tre senaste skalsamplen. Målet är absolut (`basePixelsPerDay × scale`), så en enstaka touch-spik lämnar inte kvar zoom och zoomningen vänder direkt vid max. Pinchen äger gesten: draget ignoreras medan `pinchRef` är satt. Zoomningen skalar dagkuberna: `pixelsPerDay` styr både periodbredden och cellhöjden, och kläms mot `maxFlatPixelsPerDay(height, periodDays)` så att grafen behåller minst `MIN_PLOT_PIXELS`. Använd inte den inversa vinkeln för zoomankaret: nära hjulets centrum är vinkeln instabil och kan hoppa ett halvår. Vågrät skroll (eller `Shift` + skroll) panorerar i stället för att zooma.
  - **Perioddrag:** Ett vertikalt drag som börjar i veckoraden (`y` mellan `-max(calendarHeader, 10)` och 0) ändrar `periodDays` 1–10. Upp ökar, ned minskar (20 px per dag). Draget panorerar eller väljer inte; `setPeriodDays` räknar om standardzoomen så att kalendern behåller sin andel av höjden.
  - Klick väljer händelse via invers träffyta, eller dagen under baslinjen via `hitTestDays()` → `firstEventId`. Ignorera klick som följer på drag/nyp. Använd en native `click`-lyssnare om `@use-gesture` filtrerar bort taps.
  - Tangentbord: pilar panorerar, `+`/`−` zoomar, `Home` går till idag och `Escape` rensar valet.
- **Topbar:** Datumfältet visar centrumdatumet. Veckopilarna flyttar centrum ±7 dagar. **Idag** centrerar på nuet. Zoomkontrollen visar dagar och böjning samt knapparna **−**, **+**, **Årshjul** och **1:1**.
- **PlotChart:** `src/viz/PlotChart.tsx` äger Observable Plot-integrationen (Zod-spec, `ResizeObserver`, cleanup). Använd den i chattpanelen och detaljvyn i stället för att skapa plottar ad hoc.
- **Prestanda:** Canvasen ritas i en `useLayoutEffect` när vy eller data ändras. Skapa inga React-tillstånd i en animationsloop och inga marks per händelse som DOM-noder. Anropa alltid `clearRect` och hantera DPR med en `setTransform`. Gestuppdateringar koalesceras till en vyändring per frame med `requestAnimationFrame`. Scenen byggs i ritordning (areas → rules → intervals → points) så att `drawMarks` slipper sortera. `TimelineEvent`-mappningen cachas per `calendarEvents` + `metricKey`, kategorilistan återanvänds när den är oförändrad och tunga overlays prenumererar på primitiva värden i stället för arrayer. Kör inte Zod eller andra valideringar per frame. **Dagsiffrorna ritas som sprites från en atlas**, aldrig med `fillText` per cell: 365 textrasteriseringar per frame gav GC-hack (frame-p95 30 ms → 10 ms) när hela året syntes, trots att själva ritanropet bara tog ~1 ms.

## 8. Kodstandard och verifiering
- Undvik `any` och otypad `as`-casting.
- Kör `npm run typecheck` och `npm run test` efter varje ändring i `src/core/`, `src/agent/` eller `src/viz/gog/`. Kör även `npm run build` innan en ändring anses klar.
- `npm run verify:sql` kör SQL-motorverifieringen mot DuckDB-Wasm i Node (utan extensions). `npm run smoke` bygger och kör en Chrome-baserad rök test av OPFS, worker, canvasen, periodkalendern, böjning/zoom, nyp, urval, Plot-grafer, offline och mobil.
- Nya rena GoG-moduler ska ha Vitest-tester. Rendering med `ctx` testas via rök testet i Chrome, inte i Node.

## 9. Lokala implementationstillägg (viktigt för fortsatt arbete)
- **Tombstones:** Borttagningar sparas som `deleted: true` i JSONL i stället för att raden tas bort. Det gör att GitHub-merge inte återupplivar borttagna händelser. Alla SQL-frågor filtrerar `deleted = false`.
- **Zod-validering i workern:** JSONL tolkas och normaliseras i workern innan snapshotet byggs. Ogiltiga rader hoppas över och räknas som varningar; filerna lämnas orörda.
- **Relationssnapshot:** Inserts byggs i batcher (`buildInsertEventRowsSql` m.fl.) eftersom DuckDB-Wasm inte har ett smidigt appender-API i webbläsaren. Håll batchstorleken runt 400 händelser. Läs också tillbaka händelser i sidor om 750 rader (`fetchEventsForRange`); stora Arrow-resultat i Wasm kan annars misslyckas. Själva läsningen går via `conn.send()` och konsumerar Arrow-batchen, aldrig via `conn.query()`.
- **Mänsklig bekräftelse:** Mutationsverktygen skapar alltid en pending mutation. `src/state/store.ts` kör `commitMutation()` + eventuell auto-synk när användaren bekräftar. Agenten kan alltså aldrig skriva data själv.
- **Synk av metadata:** Senast kända GitHub-`sha` och lokala fingeravtryck sparas i IndexedDB. Oförändrade partitioner hoppas över för att spara API-anrop.
- **Tester:** Core-modulerna (`schema`, `time`, `queries`, `github.sync`-hjälpare) och GoG-modulerna (`projection`, `scales`, `schema`, `scene`) är rena och testas i Vitest utan webbläsare. OPFS-, worker-, canvas- och gestkod verifieras med `npm run typecheck`, `npm run build`, `npm run verify:sql` och `npm run smoke`.

## 10. Publicering (GitHub Pages)
- **Statisk deploy:** `.github/workflows/deploy-pages.yml` bygger med `npm ci && npm run build` och publicerar `dist` via `actions/upload-pages-artifact` + `actions/deploy-pages`. Ingen backend behövs.
- **Bas-path:** `vite.config.ts` läser `APP_BASE` via `loadEnv` och normaliserar till `/…/`. Workflowen sätter `APP_BASE` från `actions/configure-pages.outputs.base_path` (blir `/<repo>/` för project sites och `/` för custom domain). Använd inte namnet `BASE_PATH`: Git Bash på Windows skriver om `*PATH`-variabler till Windows-sökvägar.
- **Relativa PWA-sökvägar:** Manifestets `start_url` och `scope` är `./`, så installation och service worker fungerar under ett underbibliotek. Service workern registreras på `${base}sw.js` och får scope `/<repo>/`.
- **Ingen COOP/COEP på Pages:** GitHub Pages kan inte sätta custom headers och `public/_headers` ignoreras. Appen får därför aldrig kräva `crossOriginIsolated`/`SharedArrayBuffer`; behåll den enkeltrådade EH-bundlen. Verifierat: worker, OPFS, DuckDB-Wasm (wasm serverad som `application/wasm`) och årshjulet fungerar utan COI.
- **`.nojekyll`:** `public/.nojekyll` följer med i bygget så att GitHub Pages inte kör Jekyll.
- **OPFS är per origin:** Data som skapats på `localhost` syns inte på `https://<user>.github.io/<repo>/`. Ladda exempeldata eller skapa händelser på den publicerade adressen.

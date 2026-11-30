# Datakalender – Böjbart årshjul

En helt backend-fri **Progressive Web App** för en datakalender med en **periodkalender (1–10 dagar per kolumn) och ett böjbart årshjul i samma grafyta**. All data ligger i webbläsarens Origin Private File System som Hive-partitionerade JSONL-filer, frågas via DuckDB-Wasm i en Web Worker, kan speglas till GitHub och kan styras av en BYOK-LLM-agent.

![Datakalender](public/icons/icon-512.png)

## Starta

```bash
npm install
npm run icons     # genererar PWA-ikoner (redan incheckade)
npm run dev
```

Öppna adressen Vite skriver ut (localhost räknas som säker kontext, så OPFS och PWA fungerar).

```bash
npm run typecheck
npm run test
npm run build
npm run preview
npm run verify:sql   # DuckDB-SQL i Node, utan extensions
npm run smoke        # bygger + röktestar OPFS, workern, canvasen och årshjulet i Chrome
npm run smoke:features  # röktestar händelseformuläret, väderimporten och datarensningen i Chrome
```

`verify:sql` kräver `web-worker` (devDependency). `smoke` använder Chrome via `playwright-core`; sätt `CHROME_PATH` om Chrome ligger någon annanstans.

## Publicera på GitHub Pages

Appen är helt statisk och kan köras direkt från GitHub Pages.

1. Pusha repot till GitHub och se till att standardgrenen är `main`.
2. Öppna **Settings → Pages** och välj **Source: GitHub Actions**. (Workflowen försöker även aktivera Pages åt dig.)
3. Pusha till `main`, eller kör **Actions → Deploy to GitHub Pages → Run workflow**.

Adressen blir `https://<användare>.github.io/<repo>/`.

`.github/workflows/deploy-pages.yml` bygger med `npm ci && npm run build` och publicerar `dist`. `actions/configure-pages` ger rätt bas-path automatiskt – `/<repo>/` för en project site och `/` för en custom domain – och workflowen skickar den till Vite via `APP_BASE`. Därmed hamnar worker-, wasm-, manifest- och service worker-sökvägarna rätt även under ett underbibliotek, och manifestets `start_url`/`scope` är relativa (`./`).

Bra att veta:

- **Ingen COOP/COEP krävs.** GitHub Pages kan inte sätta custom headers, men appen använder den enkeltrådade EH-bundlen, så OPFS, worker och DuckDB-Wasm fungerar utan `crossOriginIsolated`. `public/_headers` ignoreras av GitHub Pages.
- **OPFS är per origin.** Data som skapats på `localhost` följer inte med. På den publicerade adressen börjar du med **Ladda exempeldata** eller skapar egna händelser.
- **Uppdateringar:** Service workern (`autoUpdate`) tar nya versioner vid nästa besök; ladda om fliken om en gammal version ligger kvar.
- **Första inläsningen:** Den valda DuckDB-Wasm-bundlen är cirka 34 MB och laddas första gången, därefter cachar service workern den. Både EH- och MVP-varianten ligger i bygget men bara en hämtas.

Spara gärna den här sidan som app: öppna adressen i Chrome/Edge och välj **Installera** (eller Safari → *Lägg till på hemskärmen*).

## Funktioner

- **Böjbart årshjul:** En hårdvaruaccelererad HTML5 2D-canvas renderar kalendern enligt Grammar of Graphics. När du zoomar in är tidslinjen helt platt; när du zoomar ut böjs den kontinuerligt ihop till ett slutet årshjul (`k` 0 → 1). Ett år är exakt ett varv: `365,25 × pixelsPerDay = 2πR`.
- **Periodkalender i samma yta:** Under baslinjen ligger en kalender med en kolumn per period (1–10 dagar, standard 7) och en rad per dag i perioden. Den använder exakt samma tidsaxel, perioder och projektion som grafen: periodetiketterna i grafen sitter ovanför samma kolumner, och periodlinjerna fortsätter ner genom kalendern. Antalet perioder som visas anpassas efter skärmens bredd så att både grafen och kalendern fyller ytan. När hjulet sluts blir kalendern en inre ring och grafen en yttre ring.
- **Grammar of Graphics:** Data → d3-skalor → marks (`interval`, `area`, `point`, `rule`, `line`, `band`, `box`) → projektion → canvas. Alla serier delar en gemensam y-skala och ritas i **samma grafarea** – inga separata banor. Mätvärden blir höjder och dag-/period-/månadslinjer blir regler. Y-domänen innehåller alltid `0`, så negativa mätvärden (t.ex. `weather_temp_min`) ritas under nolllinjen medan positiva värden ritas över; `createMetricTicks` ger negativa och decimala tickvärden. Scenerna byggs typat och verifieras mot Zod i testerna.
- **Egna dataserier:** I **Graf**-panelen kan du lägga till flera oberoende serier: varje serie väljer mätvärde (eller ett beräknat uttryck), kategori, aggregering och marktyp (**linje**, **yta**, **punkter** eller **boxplot**). Ett **band** fyller mellan två serier, t.ex. min- och maxtemperatur. Beräknade värden skrivs som ett litet säkert uttryck per händelse, t.ex. `weather_temp_max - weather_temp_min`, med `+ - * /`, parenteser och `abs/min/max/round/floor/ceil/sqrt`. Saknade perioder ger luckor i stället för nollor. Utan egna serier behålls det klassiska läget med en serie per kategori för det aktiva mätvärdet.
- **Grafkonfiguration:** Topbar-knappen **Graf** öppnar en panel där du styr egna serier och band, periodaggregering (**summa/medel/min/max/antal**), serieordning, dolda kategorier, linjer och fyllning, brytning, linjebredd, punkter, händelsestaplar, Y-domän (auto/manuell), antal ticks, nollinje, rutnät, värdeetiketter, dag-/period-/månadsregler, nu-linjen och färgpalett. Alla ändringar slår igenom direkt och sparas lokalt i IndexedDB. Agenten använder samma `GraphConfig` via verktyget `configure_graph`.
- **Flerval:** Kategorifiltret i topbaren är en checklista där flera kategorier kan vara aktiva samtidigt. Händelser kan markeras flera åt gången med **Multi**-läget eller `Ctrl`/`Cmd`/`Shift`; urvalet är alltid begränsat till de valda kategorierna. Urvalspanelen listar de valda händelserna, kan ta bort enstaka ur urvalet, skicka dem till agenten eller ta bort dem i grupp. Ett `Shift`-klick i kalendern markerar alla dagens händelser. I detaljvyn startar **Lägg till fler i urvalet** flervalsläget direkt, och kategorimenyn har **Välj alla händelser i vyn** för att markera allt i det aktuella tidsfönstret (t.ex. en importerad väderperiod).
- **Interaktion:** Dra för att panorera – i det böjda läget följer draget den böjda tidsaxeln. När hjulet är slutet kan du dra fingret runt ringen för att snurra det varv efter varv; ett lodrätt drag vid hjulets sida panorerar också. En snabb flick fortsätter en bit efter släpp (exponentiellt avtagande tröghet som avbryts av nästa gest). Skrolla eller nyp för att zooma/böja; nypets mittpunkt panorerar samtidigt längs bågen. Klicka på en dag eller händelse för att välja. Med **Multi** på, eller med `Ctrl`/`Cmd`/`Shift`, läggs händelsen till i eller tas bort från urvalet; i kalendern markerar ett sådant klick alla dagens händelser. Dra i veckoraden upp/ner för att ändra perioden mellan 1 och 10 dagar (upp ökar). Vågrät skroll (eller `Shift` + skroll) panorerar i sidled. Topbaren har **−**, **+**, **Årshjul** och **1:1**. Piltangenter, `+`/`−`, `Home` och `Escape` fungerar när canvasen är fokuserad.
- **Analysgrafer:** `@observablehq/plot` ritar deklarativa grafer i chattpanelen (händelser per dag) och i detaljvyn (händelsens mätvärden).
- **Egna händelser:** Topbaren och tomt-läget öppnar ett formulär för att skapa händelser med titel, datum/tid, kategori, taggar och egna mätvärden. Detaljvyn har **Redigera** och **Ta bort**. Allt sparas direkt i OPFS och kan auto-synkas till GitHub.
- **API-data:** Inställningar → **API-data** hämtar daglig väderdata från Open-Meteo (temperatur, nederbörd, vind och väderkod) utan API-nyckel. Varje dag blir en händelse i kategorin **Väder** med mätvärden som `weather_temp_max` och `weather_precipitation`, så de kan väljas i grafen. Importerade väderhändelser kan tas bort igen utan att röra annan data.
- **JSONL-import:** Inställningar → **Data** importerar JSONL-filer via samma Zod-validering som övriga datalagret. Ogiltiga rader hoppas över och rapporteras.
- **Datarensning:** Exempeldata kan tas bort för sig (taggen `exempeldata` eller exempelmallarnas signatur), och hela kalendern kan rensas. Borttagningar sparas som tombstones så att de inte återuppstår vid GitHub-synk.
- **Lokal-först:** All data skrivs först till OPFS (`data/year=YYYY/month=MM/events.jsonl`). Inget backend-konto krävs.
- **Frågemotor:** DuckDB-Wasm i en dedikerad worker (nästlad DuckDB-worker) med den **enkeltrådade EH-bundlen**. SQL ligger samlad i `src/core/db/queries.ts`. Workern bygger ett typat relationssnapshot (`event_rows`, `event_metrics`, `event_tags`) av OPFS-JSONL och exponerar vyn `events` – helt utan runtime-extensioner så att appen fungerar offline. Frågeresultat läses som Arrow-strömmar via `conn.send()`; `conn.query()` antog ibland att resultatet var en komplett Arrow-fil och gav då tyst en tom tabell.
- **GitHub-backup:** Octokit Contents API med UTF-8-säker Base64, konflikthantering (merge per `event.id`, senaste `updated_at` vinner), tombstones och tydliga commit-meddelanden.
- **Agent:** Vercel AI SDK med OpenAI, Anthropic eller Google Gemini. Nyckeln sparas bara i IndexedDB. Verktyg för att läsa, aggregera, hitta luckor, flytta/zooma vyn (`focus_view` med en eller flera kategorier), konfigurera grafen (`configure_graph` med egna serier, band, boxplots och uttryck) och förbereda ändringar. Systemprompten innehåller hela den aktiva `graphConfig`, aktiva kategorifilter och valda händelse-id:n.
- **PWA:** Installerbar med offline-cache för appskal, workers och Wasm.
- **Exempeldata:** Knappen i tomt-läget/Inställningar skapar cirka 2 300 händelser över ±400 dagar – flera per dag, 26 mallar och fyra mätvärden – så att periodkalendern, grafen och hela årshjulet blir tätt fyllda. Alla exempelhändelser taggas med `exempeldata` så att de kan tas bort utan att röra egna händelser.

## Böjbart årshjul och GoG

Vyn styrs av ett centrumdatum (`centerMs`), en skala (`pixelsPerDay`) och en period (`periodDays`). Projicerade datakoordinater `(x, y)` är pixlar relativt mitten respektive höjd över baslinjen. Grafen ligger ovanför baslinjen (`y ≥ 0`) och periodkalendern under den (`y < 0`), så båda delar samma koordinatsystem, skalor och projektion. När mätvärdet har negativa värden flyttas nolllinjen upp inuti grafytan och negativa värden sträcker sig ned mot kalendern, men lämnar en liten luftspalt ovanför baslinjen.

Ovanpå detta styr `GraphConfig` hur data blir marks: periodaggregering (`sum | mean | min | max | count`), serieordning, dolda kategorier, linje/fyllning, brytning, punkter, händelsestaplar, Y-domän, ticks och guider. Scenen räknar om serierna från de synliga kategorierna och härleder en gemensam domän som alltid innehåller `0`; manuella `yMin`/`yMax` utökas till att omfatta nollan. Kalenderbandet påverkas inte av dolda kategorier.

**Periodkalendern** har en kolumn per period (1–10 dagar, standard 7) och en rad per dag i perioden. Periodens bredd är `periodDays × pixelsPerDay`, så periodgränserna i grafen och kalenderkolumnerna sammanfaller. I platt läge är dagcellerna kvadratiska: cellens sida är exakt periodens bredd. När tidslinjen böjs kläms cellhöjden alltid mot periodens bredd, så en kort period aldrig blir höga smala staplar; i hjulläget delas ringen över periodens rader (`wheelCalendarHeight / periodDays`) och dagsiffrorna ritas bara så länge cellen är minst 11 px. Vid standardzoom fyller kalendern ungefär 44 % av den tillgängliga höjden; antalet synliga perioder blir `bredd / cellbredd` och anpassas automatiskt till enheten. Dra i periodetiketterna upp/ner för att ändra perioden: upp ökar (7 → 10), ned minskar (7 → 1). Att skrolla eller nypa zoomar kuberna – kalenderbandet växer och grafen krymper tills en minsta plotthöjd nås (`maxFlatPixelsPerDay`). Utanför vyn ritas 35 dagars overscan så att dagar glider in i stället för att poppa in, och grafens vänsterkant klipps mot veckodagsguttern. Dagens cell är ljusgrå, vald händelses dag vit, tomma dagar mörka och söndagens dagnummer rött med mörk kontur. Varje dag har `firstEventId`, så ett klick i kalendern väljer dagens första händelse.

**Böjningen** beräknas från zoomnivån. Vid `pixelsPerDay` nära hjulets passform blir `k = 1`; vid fyra gånger den skalan är `k = 0`. Däremellan interpoleras `k` mjukt och logaritmiskt.

```
W_year = 365.25 * pixelsPerDay
kappa  = 2πk / W_year
R      = 1 / kappa
theta  = kappa * x
sx     = Xc + (R + y) * sin(theta)
sy     = Yc + R - (R + y) * cos(theta)
```

- `k = 0`: `sx = Xc + x`, `sy = Yc - y` (platt tidslinje med periodkalender under baslinjen).
- `k = 1`: ett års bredd blir omkretsen, cirkeln sluts och `Yc` flyttas så att hjulets centrum hamnar mitt på skärmen. Kalendern blir en inre ring (`R - kalenderhöjd`) och grafen en yttre ring (`R + plotthöjd`).
- Canvas utgår från klockan 3, medan projektionen utgår från klockan 12: `canvasAngle = theta - π/2`.
- Invers projektion används för träffsäker klickning i både platt och böjt läge:

```
dx = px - Xc
dy = (Yc + R) - py
r  = hypot(dx, dy)
theta = atan2(dx, dy)
x = theta / kappa
y = r - R
```

**Rendering:**

- `interval`-marks blir `fillRect` i platt läge och annulära sektorer (`ctx.arc` med inre/yttre radie) för händelsestaplar i hjulläget. Händelser får alltid en minsta bredd så att korta pass syns. Dagcellerna är också `interval`-marks men ritas **alltid som rundade rutor** (`roundRect`), även när vyn är böjd: rutan roteras då med `tangentAngle` så att den följer kurvaturen.
- `area`-marks ritar de fyllda periodserierna (en per kategori i klassiskt läge, eller en `area`-serie) och kalenderpanelen under baslinjen. Alla serier överlagras i samma area och delar y-skala.
- `line`-marks ritar egna linje- och ytserier, med `base` som fyllningsbas mot nolllinjen. `band`-marks fyller mellan två seriers punkter (t.ex. min–max) och `box`-marks ritar boxplot med min/q1/median/q3/max per period. Boxens kropp följer tangenten och blir en rundad ruta i platt läge och en radiell box i hjulet.
- `rule`-marks ritar dag-, period- och månadslinjer: vertikala i platt läge, radiella ekrar i hjulet. Period- och månadslinjer spänner över både grafen och kalendern så att tidsaxeln delas; dagens datum markeras med en cyan linje.
- `point`-marks markerar händelserna på respektive periodserie; vald händelse blir vit och får en kontur.
- Hjulets mitt visar åren som kurvföljande etiketter: ett per kalenderår i tidsfönstret, placerat vid årets mitt och roterat med tangenten innanför månaderna. Månadsnamnen innehåller inget årtal. Period- och månadsnamn projiceras och roteras med kurvaturen; månaderna hamnar strax innanför kalenderbandet. Etiketterna vänds inte när hjulet roterar. Periodetiketterna ritas så länge remsan har plats, veckodagsbokstäverna bara när perioden är 7 dagar och de projiceras vid bandets vänstra kant så att de följer böjningen. Dagsiffrorna i rutorna syns så länge cellen är minst 11 px – även i det slutna hjulet på stora skärmar – och roterar med bågen. De blittas från en förrenderad sifferatlas med en transform per periodkolumn, så renderingen håller jämn takt även när hela året syns. Månads- och års etiketterna ritas före skarven och klipps mot sin egen sida, så gamla etiketter glider in bakom skarven och nya dyker upp på andra sidan – även delmånader vid fönsterkanterna får en etikett. Hjulet använder 48 % av skärmens kortaste sida, så det fyller nästan hela höjden och en stor del av bredden. Månadslinjerna går en bit in mot mitten och januarilinjen längre, så årets start/slut markeras i hjulets mitt.

**Tidsfönstret** (`store.window`) härleds från centrum, skala och böjning och är alltid högst ett år. När du panorera utanför det cachade intervallet laddas en ny range via DuckDB. Kategorifiltret slår igenom på serierna; periodserierna grupperas per kategori och period så att de alltid ligger i linje med kalenderns kolumner.

## Analysgrafer

`src/viz/PlotChart.tsx` är en tunn React-wrapper runt `@observablehq/plot`:

- `spec` valideras med Zod (`kind`, `x`, `y`, `color`, `title`, `height`).
- En `ResizeObserver` ritar om SVG:n när panelen ändrar bredd.
- Chatten visar händelser per dag för de senaste 21 dagarna; detaljvyn visar händelsens mätvärden som stapar.

### Flera mätvärden, band och boxplot

Grafen kan visa flera oberoende serier samtidigt. En serie definieras i `graphConfig.series` och läser antingen ett mätvärde eller ett beräknat uttryck:

```json
{
  "series": [
    { "id": "min", "label": "Min", "metric": "weather_temp_min", "category": "Väder", "aggregate": "mean", "mark": "line" },
    { "id": "max", "label": "Max", "metric": "weather_temp_max", "category": "Väder", "aggregate": "mean", "mark": "line" },
    { "id": "spread", "label": "Spridning", "expression": "weather_temp_max - weather_temp_min", "category": "Väder", "aggregate": "mean", "mark": "box" }
  ],
  "bands": [
    { "id": "temp", "lowerSeriesId": "min", "upperSeriesId": "max", "opacity": 0.18 }
  ]
}
```

`mark` är `line`, `area`, `points` eller `box` (boxplot över händelserna i perioden). `bands` fyller mellan två seriers aggregerade värden. Uttryck använder tal, mätvärdesnycklar, `+ - * /`, parenteser och `abs/min/max/round/floor/ceil/sqrt`; `count` är 1 per händelse. Tom `series` ger klassiska läget med en serie per kategori för det aktiva mätvärdet. Alla serier delar en Y-skala där noll alltid ingår, så negativa värden fungerar i både linjer, ytor, band och boxplot. Samma konfiguration kan sättas av agenten via `configure_graph`.

## Varför COOP/COEP?

DuckDB-Wasm kan använda `SharedArrayBuffer` och flera trådar först när sidan är cross-origin isolerad. `vite.config.ts` sätter därför dessa headers i dev och preview:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: credentialless
```

`public/_headers` innehåller motsvarande för Netlify/Cloudflare Pages. **Safari** stödjer inte `credentialless`; byt till `require-corp` på båda ställena om Safari måste fungera.

GitHub Pages – och andra statiska värdar som inte kan sätta custom headers – kan inte skicka COOP/COEP, och `public/_headers` ignoreras där. Det är inget problem: appen använder den enkeltrådade EH-bundlen och kräver därför varken `crossOriginIsolated` eller `SharedArrayBuffer` (verifierat med worker, OPFS och DuckDB-Wasm via en statisk server utan headers).

Appen använder ändå medvetet den **enkeltrådade EH-bundlen**, inte den trådade COI-bundlen. COI-bygget gav intermittenta korrupta Arrow-resultat efter omladdning (`Reader is not file` / `offset is out of bounds`), vilket gjorde att kalendern ibland visades tom. Snapshotet är litet nog att en tråd räcker. COOP/COEP ligger kvar eftersom de krävs för `SharedArrayBuffer` i utvecklingsservern och gör det enkelt att återinföra trådar om DuckDB-Wasm fixar buggen.

## Datamodell

Varje JSONL-rad valideras mot `CalendarEventSchema` i `src/core/schema/event.schema.ts`:

```json
{
  "id": "uuid",
  "title": "Djuparbete",
  "start": "2026-02-03T09:00:00.000Z",
  "end": "2026-02-03T10:30:00.000Z",
  "timezone": "Europe/Stockholm",
  "category": "Fokus",
  "metrics": { "focus": 8, "duration": 90 },
  "tags": ["djuparbete"],
  "deleted": false,
  "created_at": "2026-02-01T12:34:56.789Z",
  "updated_at": "2026-02-01T12:34:56.789Z"
}
```

- Tider är alltid UTC ISO-8601 med `Z`; tidszonen är en separat IANA-sträng.
- `metrics` är platta `number`-värden. Nycklar begränsas till `A-Z a-z 0-9 _` så att de kan användas säkert i SQL.
- Borttagningar är **tombstones** (`deleted: true`) så att GitHub-merge inte återupplivar dem.
- DuckDB läser OPFS-filerna i workern, validerar med Zod och bygger om relationssnapshotet vid varje refresh. Vyn `events` har `metrics` som `MAP(VARCHAR, DOUBLE)` och `tags` som `VARCHAR[]`. Inga `read_json_auto`/ICU-extensioner används: de laddas från nätet och bryter offline-läget. Resultatrader hämtas som en Arrow-ström med `conn.send()` (inte `conn.query()`, vars `isFile`-antagande kan ge tomma tabeller). Se `CLAUDE.md` för detaljer.

## GitHub-synk

Inställningar → GitHub-synk:

1. Skapa en fine-grained PAT med **Contents: Read and write** för repo:t.
2. Fyll i ägare, repo, branch och path-prefix (t.ex. `datakalender`).
3. Klicka **Spara & synka nu**.

Filer hamnar under `<prefix>/data/year=YYYY/month=MM/events.jsonl`. En konflikt (409/422) löses genom att hämta fjärrfilen, merga lokalt och fjärran per id och pusha igen, max tre försök. SHA:n och lokala fingeravtryck cachas i IndexedDB så att oförändrade partitioner hoppas över.

## Säkerhet och nycklar

- OpenAI/Anthropic/Google-nycklar och GitHub-PAT sparas **endast** i IndexedDB (`src/core/storage/keystore.ts`) och skickas bara till respektive leverantör när du använder dem.
- Anthropic-anrop skickar `anthropic-dangerous-direct-browser-access: true` eftersom appen är helt klientbaserad.
- Agenten kan **inte** skriva data själv. `create_events`, `update_events` och `delete_events` kräver `dry_run: true` och lägger bara en `CalendarMutationPlan` i Zustand. Först när du klickar **Bekräfta** i chatten körs `commitMutation()` (och eventuell auto-synk). `dry_run: false` avvisas av verktygen.
- Rensa webbplatsdata i webbläsaren tar bort kalendern lokalt. Synka/exportera först.

## Projektstruktur

```
src/
├── core/                 # Ren TypeScript, inga React-beroenden
│   ├── schema/           # Zod: JSONL-rader, grafkonfiguration och LLM-verktyg
│   ├── storage/          # OPFS, mutationsplaner, IndexedDB-keystore
│   ├── db/               # DuckDB-worker, klient, relationssnapshot och frågor
│   ├── import/           # Open-Meteo-väder och API-import
│   ├── sync/             # GitHub Contents API
│   ├── demo.ts           # Exempeldata
│   ├── palette.ts        # Kategorifärger
│   ├── metric-expression.ts # Säker aritmetik för beräknade serier
│   ├── calendar.ts       # ISO-veckor, datumhjälpare, dagaggregat
│   └── time.ts           # Tid, partitioner, tidszoner
├── agent/                # BYOK-modeller, verktyg, streamande agentloop
├── viz/
│   ├── gog/
│   │   ├── schema.ts     # Zod: marks, scener och Plot-specs
│   │   ├── scales.ts     # d3-scale: tid, gemensam mätvärdesskala, färg
│   │   ├── projection.ts # Platt ↔ cirkel, böjning, kalendergeometri och invers träffyta
│   │   ├── marks.canvas.ts # Canvas-ritare för alla marks och dag-hit-test
│   │   └── scene.ts      # Data → skalor → marks (graf + periodkalender)
│   ├── BendingWheelCanvas.tsx # Helskärmscanvas, DPR, gester, hit-test
│   └── PlotChart.tsx     # Observable Plot-wrapper med ResizeObserver
├── state/store.ts        # Zustand: vy, data, chatt, grafkonfiguration, mutationer, synk
├── state/graphConfig.storage.ts # Persistens för grafinställningarna
├── ui/                   # Chatt, inspektör, händelseformulär, väderimport, grafpanel, inställningar
├── App.tsx
└── main.tsx
```

## Kända begränsningar

- OPFS kräver säker kontext (HTTPS eller localhost) och en modern webbläsare.
- GitHub Contents API är avsett för filer under ~1 MB per request; månadsfiler håller sig normalt väl under det. Större filer läses via Git Blob API.
- Vyn renderar max 12 000 händelser per laddat tidsintervall. Intervallet cachar ungefär **±3 år** kring vyns centrum, medan det som visas är högst ett år – panorering inom bufferten laddar alltså inte om data. Laddningar serialiseras i en kö så att en pågående range aldrig kastar den senaste datan; vid kanten laddas en ny range för den slutliga vyn. Händelserna läses i sidor om 750 rader så att stora resultat inte knäcker DuckDB-Wasm.
- Årshjulet visar ett rullande år kring vyens centrumdatum. Årsgränsen ligger vid hjulets nederkant.
- DuckDB-Wasm laddar ~34 MB Wasm första gången; därefter cacheas det av service workern.
- Inga DuckDB-extensioner laddas alls – JSONL tolkas av Zod och infogas i typade tabeller, vilket håller appen offline-säker.
- Väderimporten kräver nätverk när den hämtar data. Open-Meteo ger prognoser cirka 16 dagar framåt och historik från 1940; arkivet ligger några dagar efter. Efter importen är datan lokal och fungerar offline. Prognoser längre fram än så hoppas över och rapporteras.
- `npm test` täcker de rena GoG-modulerna (projektion, skalor, scheman, scenbygge) i Vitest. OPFS, worker, canvas, gester och offline verifieras med `npm run smoke` i Chrome. Det nya händelseformuläret, väderimporten och datarensningen verifieras med `npm run smoke:features`.

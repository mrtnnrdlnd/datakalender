# Datakalender – Böjbart årshjul

En helt backend-fri **Progressive Web App** för en datakalender med ett **böjbart årshjul**. All data ligger i webbläsarens Origin Private File System som Hive-partitionerade JSONL-filer, frågas via DuckDB-Wasm i en Web Worker, kan speglas till GitHub och kan styras av en BYOK-LLM-agent.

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
```

`verify:sql` kräver `web-worker` (devDependency). `smoke` använder Chrome via `playwright-core`; sätt `CHROME_PATH` om Chrome ligger någon annanstans.

## Funktioner

- **Böjbart årshjul:** En hårdvaruaccelererad HTML5 2D-canvas renderar kalendern enligt Grammar of Graphics. När du zoomar in är tidslinjen helt platt; när du zoomar ut böjs den kontinuerligt ihop till ett slutet årshjul (`k` 0 → 1). Ett år är exakt ett varv: `365,25 × pixelsPerDay = 2πR`.
- **Grammar of Graphics:** Data → d3-skalor → marks (`interval`, `area`, `point`, `rule`) → projektion → canvas. Kategorier blir banor/ringar, mätvärden blir höjder och dag-/vecko-/månadslinjer blir regler. Zod validerar varje scen innan den ritas.
- **Interaktion:** Dra för att panorera, skrolla eller nyp för att zooma/böja, klicka för att välja en händelse. Topbaren har **−**, **+**, **Årshjul** och **1:1**. Piltangenter, `+`/`−`, `Home` och `Escape` fungerar när canvasen är fokuserad.
- **Analysgrafer:** `@observablehq/plot` ritar deklarativa grafer i chattpanelen (händelser per dag) och i detaljvyn (händelsens mätvärden).
- **Lokal-först:** All data skrivs först till OPFS (`data/year=YYYY/month=MM/events.jsonl`). Inget backend-konto krävs.
- **Frågemotor:** DuckDB-Wasm i en dedikerad worker (nästlad DuckDB-worker) med COI-bundle när webbläsaren är cross-origin isolerad. SQL ligger samlad i `src/core/db/queries.ts`. Workern bygger ett typat relationssnapshot (`event_rows`, `event_metrics`, `event_tags`) av OPFS-JSONL och exponerar vyn `events` – helt utan runtime-extensioner så att appen fungerar offline.
- **GitHub-backup:** Octokit Contents API med UTF-8-säker Base64, konflikthantering (merge per `event.id`, senaste `updated_at` vinner), tombstones och tydliga commit-meddelanden.
- **Agent:** Vercel AI SDK med OpenAI, Anthropic eller Google Gemini. Nyckeln sparas bara i IndexedDB. Verktyg för att läsa, aggregera, hitta luckor, flytta/zooma vyn (`focus_view`) och förbereda ändringar.
- **PWA:** Installerbar med offline-cache för appskal, workers och Wasm.
- **Exempeldata:** Knappen i tomt-läget/Inställningar skapar ca 40 händelser med mätvärden.

## Böjbart årshjul och GoG

Vyn styrs av ett centrumdatum (`centerMs`) och en skala (`pixelsPerDay`). Projicerade datakoordinater `(x, y)` är pixlar relativt mitten respektive höjd över baslinjen.

**Böjningen** beräknas från zoomnivån. Vid `pixelsPerDay` nära hjulets passform blir `k = 1`; vid fyra gånger den skalan är `k = 0`. Däremellan interpoleras `k` mjukt och logaritmiskt.

```
W_year = 365.25 * pixelsPerDay
kappa  = 2πk / W_year
R      = 1 / kappa
theta  = kappa * x
sx     = Xc + (R + y) * sin(theta)
sy     = Yc + R - (R + y) * cos(theta)
```

- `k = 0`: `sx = Xc + x`, `sy = Yc - y` (platt tidslinje).
- `k = 1`: ett års bredd blir omkretsen, cirkeln sluts och `Yc` flyttas så att hjulets centrum hamnar mitt på skärmen.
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

- `interval`-marks blir `fillRect` i platt läge och annulära sektorer (`ctx.arc` med inre/yttre radie) i hjulläget. Händelser får alltid en minsta bredd så att korta pass syns.
- `area`-marks ritar kategoribanorna/ringarna.
- `rule`-marks ritar dag-, vecko- och månadslinjer: vertikala i platt läge, radiella ekrar i hjulet. Dagens datum markeras med en cyan linje.
- `point`-marks markerar händelsernas topp; vald händelse blir vit och får en kontur.
- Hjulets mitt visar årtalet och centrumdatumet. Månadsnamnen placeras runt ringen och vänds så att de går att läsa.

**Tidsfönstret** (`store.window`) härleds från centrum, skala och böjning och är alltid högst ett år. När du panorera utanför det cachade intervallet laddas en ny range via DuckDB. Kategorifiltret slår igenom på marksen, medan alla kategoribanor finns kvar så att hjulets geometri är stabil.

## Analysgrafer

`src/viz/PlotChart.tsx` är en tunn React-wrapper runt `@observablehq/plot`:

- `spec` valideras med Zod (`kind`, `x`, `y`, `color`, `title`, `height`).
- En `ResizeObserver` ritar om SVG:n när panelen ändrar bredd.
- Chatten visar händelser per dag för de senaste 21 dagarna; detaljvyn visar händelsens mätvärden som stapar.

## Varför COOP/COEP?

DuckDB-Wasm kan använda `SharedArrayBuffer` och flera trådar först när sidan är cross-origin isolerad. `vite.config.ts` sätter därför dessa headers i dev och preview:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: credentialless
```

`public/_headers` innehåller motsvarande för Netlify/Cloudflare Pages. **Safari** stödjer inte `credentialless`; byt till `require-corp` på båda ställena om Safari måste fungera. Utan isolation faller DuckDB tillbaka på EH/MVP-bundlen och appen fungerar fortfarande, men enkeltrådat.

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
- DuckDB läser OPFS-filerna i workern, validerar med Zod och bygger om relationssnapshotet vid varje refresh. Vyn `events` har `metrics` som `MAP(VARCHAR, DOUBLE)` och `tags` som `VARCHAR[]`. Inga `read_json_auto`/ICU-extensioner används: de laddas från nätet och är inkompatibla med den trådade COI-workern. Se `CLAUDE.md` för detaljer.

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
│   ├── schema/           # Zod: JSONL-rader och LLM-verktyg
│   ├── storage/          # OPFS, mutationsplaner, IndexedDB-keystore
│   ├── db/               # DuckDB-worker, klient, relationssnapshot och frågor
│   ├── sync/             # GitHub Contents API
│   ├── demo.ts           # Exempeldata
│   ├── palette.ts        # Kategorifärger
│   ├── calendar.ts       # ISO-veckor, datumhjälpare, dagaggregat
│   └── time.ts           # Tid, partitioner, tidszoner
├── agent/                # BYOK-modeller, verktyg, streamande agentloop
├── viz/
│   ├── gog/
│   │   ├── schema.ts     # Zod: marks, scener och Plot-specs
│   │   ├── scales.ts     # d3-scale: tid, banor, mätvärden, färg
│   │   ├── projection.ts # Platt ↔ cirkel, böjning och invers träffyta
│   │   ├── marks.canvas.ts # Canvas-ritare för alla marks
│   │   └── scene.ts      # Data → skalor → marks
│   ├── BendingWheelCanvas.tsx # Helskärmscanvas, DPR, gester, hit-test
│   └── PlotChart.tsx     # Observable Plot-wrapper med ResizeObserver
├── state/store.ts        # Zustand: vy, data, chatt, mutationer, synk
├── ui/                   # Chatt, inspektör, inställningar
├── App.tsx
└── main.tsx
```

## Kända begränsningar

- OPFS kräver säker kontext (HTTPS eller localhost) och en modern webbläsare.
- GitHub Contents API är avsett för filer under ~1 MB per request; månadsfiler håller sig normalt väl under det. Större filer läses via Git Blob API.
- Vyn renderar max 5 000 händelser per laddat tidsintervall. Intervallet cachar ungefär ±400 dagar och laddas om när du panorera utanför det.
- Årshjulet visar ett rullande år kring vyens centrumdatum. Årsgränsen ligger vid hjulets nederkant.
- DuckDB-Wasm laddar ~34 MB Wasm första gången; därefter cacheas det av service workern.
- Inga DuckDB-extensioner laddas alls – JSONL tolkas av Zod och infogas i typade tabeller, vilket håller appen offline-säker.
- `npm test` täcker de rena GoG-modulerna (projektion, skalor, scheman, scenbygge) i Vitest. OPFS, worker, canvas, gester och offline verifieras med `npm run smoke` i Chrome.

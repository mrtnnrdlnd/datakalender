# Datakalender 3D

En helt backend-fri **Progressive Web App** för en 3D-datakalender. All data ligger i webbläsarens Origin Private File System som Hive-partitionerade JSONL-filer, frågas via DuckDB-Wasm i en Web Worker, kan speglas till GitHub och kan styras av en BYOK-LLM-agent.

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
npm run smoke        # bygger + röktestar OPFS/workern/3D i Chrome
```

`verify:sql` kräver `web-worker` (devDependency). `smoke` använder Chrome via `playwright-core`; sätt `CHROME_PATH` om Chrome ligger någon annanstans.

## Funktioner

- **3D-vy:** En `InstancedMesh` per händelsestapel. X = vecka, Z = kategori, Y = aktivt mätvärde. Kameran är fast; klick öppnar en detaljpanel.
- **3D-kalender:** Dagarna är kvadratiska kuber i en kubvägg under grafens x-axel. Antalet veckokolumner auto-anpassas efter skärmens proportioner (4–32) så att grafen och kalendern tillsammans fyller både bredd och höjd; kuberna skalar med veckobredden. Skrolla eller nyp i kuberna — eller använd **−**, **+** och **1:1** i topbaren — för att zooma mellan 2 och 32 veckor. Kuberna färgas av dominant kategori, dagens datum är ljusgrått och aktuell vecka har en streckad ram. Dra kontinuerligt i kuberna eller använd veckopilarna.
- **Fasta kameravyer:** Välj mellan **Iso**, **Fram**, **Vänster**, **Höger** och **Fågel** i topbaren. Kameran fit:ar automatiskt in grafen och kubkalendern för vald vy; ingen fri orbit eller zoom.
- **Lokal-först:** All data skrivs först till OPFS (`data/year=YYYY/month=MM/events.jsonl`). Inget backend-konto krävs.
- **Frågemotor:** DuckDB-Wasm i en dedikerad worker (nästlad DuckDB-worker) med COI-bundle när webbläsaren är cross-origin isolerad. SQL ligger samlad i `src/core/db/queries.ts`. Workern bygger ett typat relationssnapshot (`event_rows`, `event_metrics`, `event_tags`) av OPFS-JSONL och exponerar vyn `events` – helt utan runtime-extensioner så att appen fungerar offline.
- **GitHub-backup:** Octokit Contents API med UTF-8-säker Base64, konflikthantering (merge per `event.id`, senaste `updated_at` vinner), tombstones och tydliga commit-meddelanden.
- **Agent:** Vercel AI SDK med OpenAI, Anthropic eller Google Gemini. Nyckeln sparas bara i IndexedDB. Verktyg för att läsa, aggregera, hitta luckor, flytta veckofönstret och förbereda ändringar.
- **PWA:** Installerbar med offline-cache för appskal, workers och Wasm.
- **Exempeldata:** Knappen i tomt-läget/Inställningar skapar ca 40 händelser med mätvärden.

## 3D-kalender och 3D-synk

Grafen och kubkalendern delar samma veckofönster. Antalet veckor auto-anpassas (4–32) från canvasens proportioner så att båda fyller både bredd och höjd; zoom i kuberna ändrar fönstret inom 2–32 veckor:

- Kalendern är en kubvägg i scenen, strax under x-axeln och i samma z-plan som veckoetiketterna. Veckokolumnerna ligger på grafens veckopositioner; de glider kontinuerligt med tidsaxeln och klipps vid plotkanten.
- Antalet veckor kommer från `visibleWeeksForViewport()`. Kubstorleken följer veckobredden via `dayGridMetrics()`, så dagarna förblir kvadratiska och fyller kolumnerna även när fönstret visar få veckor på en smal skärm eller många veckor vid utzoomning.
- Veckofönstret i `store.window` är normalt 4–32 hela veckor beroende på skärmens proportioner och kan zoomas inom 2–32 (`store.calendarZoom`, 50–250 %). Dagens vecka ligger nära mitten som standard; zoomning behåller fönstrets mitt.
- Kameran är **fast** men fit:ar mot scenens synliga innehåll (stapelkuvert, axlar, etiketter och kubvägg) i stället för tomma hörn. Den projicerade ytan centreras och skalas så att den täcker ~97 % av ramen i den begränsande riktningen – därför fyller grafen och kalendern både bredd och höjd på alla skärmproportioner.
- Dagarna aggregeras på lokal dag och färgas av dominant kategori. Dagens datum är ljusgrått, aktuell vecka har en streckad ram och den valda händelsens dag blir vit och skjuter ut.
- Dra i den nedre halvan av 3D-vyn för att flytta veckofönstret **kontinuerligt** — `window.from` flyttas i millisekunder, så grafen och kubkolumnerna glider i samma takt. **Skrolla eller nyp** i samma område för att zooma dagskuberna (antalet veckor i fönstret); kameran är fortfarande fast. Veckopilarna i topbaren, **Idag** och datumväljaren flyttar fönstret. Zoomkontrollen visar `N v · P %`; **−** / **+** ändrar zoomfaktorn och mittenknappen återställer till 1:1 (auto-fit). Klick på en dagskub markerar dagens första händelse.
- Kubkalendern läser `store.windowEvents`, så kategorifiltret slår igenom direkt. Hela det långa intervallet cachas i `store.calendarEvents`, så ett veckobyte kräver ingen ny DuckDB-fråga. Endast hopp utanför intervallet laddar om via `calendarRangeAroundWeek()`.
- Kameran är **fast**: ingen fri orbit och ingen zoom. Välj en av de fasta vyerna **Iso**, **Fram**, **Vänster**, **Höger** eller **Fågel** i topbaren; kameran räknar om fit:en för vald riktning.
- 3D-axeln visar ISO-veckor (`v.46`…`v.51`) och veckogränser på golvet.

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
- Rensa webbplatsdata i webbläsaren tar bort kalendern lokalt. Synka/exprortera först.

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
│   ├── calendar.ts       # ISO-veckor, veckofönster, dagaggregat
│   └── time.ts           # Tid, partitioner, tidszoner
├── agent/                # BYOK-modeller, verktyg, streamande agentloop
├── scene/                # R3F: instanser, axlar, dagskuber, fast kamera
├── state/store.ts        # Zustand: data, chatt, pending-mutationer, synk
├── ui/                   # Chatt, inspektör, inställningar
├── App.tsx
└── main.tsx
```

## Kända begränsningar

- OPFS kräver säker kontext (HTTPS eller localhost) och en modern webbläsare.
- GitHub Contents API är avsett för filer under ~1 MB per request; månadsfiler håller sig normalt väl under det. Större filer läses via Git Blob API.
- 3D-vyn visar max 5 000 händelser per veckofönster (2–32 veckor).
- DuckDB-Wasm laddar ~34 MB Wasm första gången; därefter cacheas det av service workern.
- Inga DuckDB-extensioner laddas alls – JSONL tolkas av Zod och infogas i typade tabeller, vilket håller appen offline-säker.
- Inga automatiska tester kör OPFS/WebGL i `npm test`; `npm run smoke` täcker det i Chrome.

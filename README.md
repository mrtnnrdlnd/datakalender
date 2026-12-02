# Datakalender PWA (Atom + DuckDB-Wasm + Böjbart Årshjul + BYOK Agent)

Backend-fri Progressive Web App (PWA) med lokal OPFS/IndexedDB-lagring, GitHub-backup, BYOK LLM-agent och ett polärt årshjul (52 veckor × 7 veckodagsringar med yttre Grammar of Graphics-spår) som roteras med momentum och böjs ut kontinuerligt vid inzoomning.

## Kom igång

```bash
npm install
npm run typecheck
npm run lint
npm test
npm run dev
```

Koden formateras med Prettier: `npm run format` formaterar och `npm run format:check` kontrollerar. ESLint (`npm run lint`) kontrollerar bland annat arkitekturgränserna i `CLAUDE.md` — `src/viz/` får inte importera DuckDB, lagring, Octokit eller AI SDK, och `src/ui/` går inte direkt mot `core/db`. CI (`.github/workflows/ci.yml`) kör typkontroll, lint, formatkontroll och tester på varje pull request, och deploy-workflowen kör samma steg innan något publiceras.

Öppna appen i webbläsaren:
1. Klicka på **Ladda demodata** uppe till vänster (eller i **Inställningar**) för att fylla kalendern med 365 dagars exempelposter. Demoposterna har id som börjar med `demo-` och kan tas bort igen med **Ta bort demodata** i Inställningar, eller genom att be agenten (`delete_demo_data`).
2. **Dra i kalendern** för att rotera årshjulet med tröghetsmoment (momentum).
3. **Zooma in** (mushjul eller pinch) för att böja ut hjulet från 360° cirkel ($k=1$) till rak veckovy ($k=0$).
4. Klicka på en färgad ruta eller topp i grafen för att inspektera posten, eller tryck på `1.0x` uppe till höger för att återgå till dagens datum och översiktsvy.

## Installera som app (PWA)

Appen är installerbar. Efter ett besök över HTTPS (GitHub Pages eller `npm run preview`):

- **Chrome/Edge på dator:** ikonen i adressfältet (”Installera”) eller menyn → ”Installera Datakalender”.
- **Android/Chrome:** menyn → ”Installera app” eller ”Lägg till på startskärmen”.
- **iOS/Safari:** dela-knappen → ”Lägg till på hemskärmen”.

Manifestet ligger i `vite.config.ts` med namn, färger, `start_url`/`scope` som följer `APP_BASE`, `display: standalone` och ikoner i 192, 512 och maskable. Ikonerna genereras av `npm run icons` (`scripts/generate-icons.mjs`) och ligger i `public/`; service workern precachar dem, så appen startar offline. Chrome kräver HTTPS (eller localhost), en manifest med 192- och 512-ikon samt en registrerad service worker — allt ingår i bygget.

## Vyer

Appen har flera **vyer**, och varje vy har sin egen datakontext:

- `streams` — vilka streams som hör till vyn. Vyn **filtrerar hjulet** till dessa, och ett tomt filter visar **ingen data alls**. Streams behöver inte ritas: en vy kan innehålla data som bara agenten använder.
- lager i årshjulets yttre spår, kalenderkolumn (`week`/`day`/`hour`), zoom och fokus.

Byt vy i **vymmenyn**, som öppnas med knappen till vänster i headern (den visar den aktiva vyns namn). Där byter du vy, skapar nya, byter namn, tar bort, filtrerar vyns streams och väljer kalenderkolumn. En ny vy ärver den aktiva vyns innehåll, och varje vy visar hur många poster den innehåller.

Agenten får den aktiva vyn som kontext — namn, streams (även de som inte syns), lager, kalenderläge, zoom och fokus. Den kan sätta vyns data med `set_view` (`streams`; tom lista = ingen data, lista alla streams för att visa allt) och byta vy med `switch_view`. När du säger "vyn" eller "den här datan" utgår agenten från vyns streams, inte bara det som ritas i hjulet.

### Filtrera vyn själv

I **vymmenyn** under "Data i vyn":

- Klicka på en stream-chip för att lägga till den i filtret — första klicket i en vy utan valda streams väljer just den streamen. Klicka igen för att ta bort den.
- **Alla** väljer alla streams som finns i datan, **Rensa** tömmer filtret (vyn visar då ingen data).
- Streams som ännu inte har några poster kan läggas till i textfältet (Enter), till exempel inför en koppling som inte körts än.

Hjulet filtreras direkt och vymmenyn visar `X av Y poster` för vyn.

### Samma data, olika visualisering

En vy är ett filter (`streams`) plus en presentation (`layers`, `calendar`, `zoom`, `focusStart`/`focusEnd`). Två vyer kan därför visa exakt samma data på olika sätt — t.ex. veckoläge med area i den ena och dygnsläge med punkter i den andra, eller samma mätvärde i olika färger.

Skapa vyn med **+** (den ärver datan) och ändra presentationen — eller be agenten: *"Skapa en vy som heter Träning – punkter som visar samma data som Träning, men som punkter per dygn."* Agenten skapar vyn med `create_view` och ställer in presentationen med `set_view`.

### Spår och skalor

Varje spår i hjulets yttre GoG-band kan styras:

- `aggregate`: `sum` (standard), `mean`, `min`, `max`, `count` eller `none`. Med `none` ritas **varje post för sig** — även när kalendern visas i veckor eller dagar — i stället för att summeras per cell.
- `yMin`/`yMax`: låser skalans gränser; annars anpassas de till datan.
- `showLabels` + `labelDecimals`: värdetext vid punkterna/staplarna.
- `showAxis`: min/mitt/max-etiketter längs en värdeaxel.
- `yTrack`: ger spåret en egen rad i bandet.

Exempelprompt: *"Visa alla temperaturposter som punkter i ett eget spår med datalabels, lås skalan till -10 till 30 och visa en axel."*

Vyer och deras innehåll sparas lokalt i webbläsaren (som API-nycklarna).

## LLM-leverantörer (BYOK)

Under **Inställningar → LLM-leverantör** väljs OpenAI, Anthropic, Google eller DeepSeek. Ange leverantörens API-nyckel och modell — nyckeln sparas bara lokalt i webbläsaren och skickas enbart till leverantörens API.

DeepSeek anropas via sitt OpenAI-kompatibla API (`https://api.deepseek.com/v1`) och använder `deepseek-chat` som standardmodell; `deepseek-reasoner` går också att skriva in.

**Testa anslutning** i Inställningar hämtar leverantörens modellista med din nyckel — utan att använda några tokens — och skiljer på nätverksfel (CORS/offline), avvisad nyckel och fel modellnamn. Chatten visar samma diagnos om agenten misslyckas: nätverksfel förklaras med vanliga orsaker, HTTP-fel visas med status, ett tips och leverantörens eget felmeddelande.

## Datakopplingar (API:er och kalendrar)

Agenten kan sätta upp en **koppling** en gång — sedan hämtar appen data själv enligt kopplingens intervall, utan att du behöver be agenten igen. Det finns två slag: `kind: 'json'` för data-API:er och `kind: 'ics'` för kalenderprenumerationer.

### API-koppling (JSON)

En koppling beskriver:

- `url` och valfria `headers` (för API-nycklar)
- `path` och `layout`: `rows` när svaret är en array av poster, `columns` när svaret är parallella arrayer som Open-Meteos `hourly`
- `timeField`/`timeFormat` (`iso`, `date`, `epoch_s`, `epoch_ms`) och `valueFields` (API-fält → metriknamn, t.ex. `{ temperature_2m: "temp_c" }`)
- `stream` (t.ex. `weather` eller `stock:AAPL`), `tz`, `intervalMinutes`, `enabled` och `reconcile`

`reconcile` är på som standard: poster som kopplingen skrev vid ett tidigare tillfälle men som inte längre finns i svaret mjukraderas, så flödet speglar nuläget. Om hämtningen blev avkortad (fler rader än `limit`) hoppas avstämningen över, så att inte data utanför fönstret raderas. För rullande fönster — prognoser eller "senaste N dagar" — sätts `reconcile: false`, eftersom en utebliven rad där inte betyder borttagen data.

Exempelprompt: *"Sätt upp en koppling mot Open-Meteo för dygnstemperatur i Stockholm som uppdateras varje timme."* Agenten skapar kopplingen med `save_connection` och verifierar den direkt med `run_connection`. Därefter syns den under **Inställningar → Datakopplingar**, där du kan pausa, köra eller ta bort den.

### Kalenderprenumeration (ICS)

En koppling med `kind: 'ics'` prenumererar på en iCal/ICS-länk — `https://` eller `webcal://` (som byts till https automatiskt). Appen läser `VEVENT`, tolkar `TZID` och heldagshändelser och expanderar enklare upprepningar (`RRULE` med DAILY/WEEKLY/MONTHLY/YEARLY samt `INTERVAL`, `COUNT`, `UNTIL`, `BYDAY`, och `EXDATE`). Varje händelse blir en post med start, slut och titel, så den syns i årshjulet och i inspektören.

Exempelprompt: *"Prenumerera på https://example.com/arbete.ics som `kalender:arbete` och uppdatera var 6:e timme."*

Upprepningar expanderas runt dagens datum (90 dagar bakåt, 400 dagar framåt), så flödet fyller årshjulet utan att fylla minnet. Händelser som försvinner ur flödet mjukraderas vid nästa hämtning (så länge `reconcile` är på och hämtningen inte blev avkortad), och händelser som kommer tillbaka blir synliga igen.

### Gemensamt

Kopplingar sparas lokalt i webbläsaren (som API-nycklarna) och uppdateras medan appen är öppen — webbläsaren kan inte hämta data när appen är stängd. Varje rad får ett deterministiskt id per koppling och tidpunkt, så en ny hämtning uppdaterar samma post i stället för att dubbla den.

Engångshämtningar går fortfarande bra: be agenten använda `fetch_url`.

Två saker att känna till:

- Anropet sker direkt från webbläsaren, så API:et måste tillåta CORS (`Access-Control-Allow-Origin`). Nekas anropet av webbläsaren får du en förklaring i chatten och i kopplingslistan.
- Fel i kopplingslistan visas med värd, HTTP-status och vad statusen brukar betyda, plus serverns egen text — HTML-felsidor avkodas till läsbar text. Medan en hämtning pågår står det `Hämtar från <värd>…` i listan.
- API:er som kräver nyckel kan få den som `headers` i kopplingen. Nyckeln sparas då lokalt, men skickas också till LLM-leverantören när agenten skapar kopplingen — använd helst nyckelfria API:er.

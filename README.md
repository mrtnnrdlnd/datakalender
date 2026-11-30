# Datakalender PWA (Atom + DuckDB-Wasm + Böjbart Årshjul + BYOK Agent)

Backend-fri Progressive Web App (PWA) med lokal OPFS/IndexedDB-lagring, GitHub-backup, BYOK LLM-agent och ett polärt årshjul (52 veckor × 7 veckodagsringar med yttre Grammar of Graphics-spår) som roteras med momentum och böjs ut kontinuerligt vid inzoomning.

## Kom igång

```bash
npm install
npm run typecheck
npm test
npm run dev
```

Öppna appen i webbläsaren:
1. Klicka på **Ladda demodata** uppe till vänster (eller i **Inställningar**) för att fylla kalendern med 365 dagars exempelposter.
2. **Dra i kalendern** för att rotera årshjulet med tröghetsmoment (momentum).
3. **Zooma in** (mushjul eller pinch) för att böja ut hjulet från 360° cirkel ($k=1$) till rak veckovy ($k=0$).
4. Klicka på en färgad ruta eller topp i grafen för att inspektera posten, eller tryck på `1.0x` uppe till höger för att återgå till dagens datum och översiktsvy.

## LLM-leverantörer (BYOK)

Under **Inställningar → LLM-leverantör** väljs OpenAI, Anthropic, Google eller DeepSeek. Ange leverantörens API-nyckel och modell — nyckeln sparas bara lokalt i webbläsaren och skickas enbart till leverantörens API.

DeepSeek anropas via sitt OpenAI-kompatibla API (`https://api.deepseek.com/v1`) och använder `deepseek-chat` som standardmodell; `deepseek-reasoner` går också att skriva in.

## Datakopplingar (API:er)

Agenten kan sätta upp en **koppling** mot ett API en gång — sedan hämtar appen data själv enligt kopplingens intervall, utan att du behöver be agenten igen.

En koppling beskriver:

- `url` och valfria `headers` (för API-nycklar)
- `path` och `layout`: `rows` när svaret är en array av poster, `columns` när svaret är parallella arrayer som Open-Meteos `hourly`
- `timeField`/`timeFormat` (`iso`, `date`, `epoch_s`, `epoch_ms`) och `valueFields` (API-fält → metriknamn, t.ex. `{ temperature_2m: "temp_c" }`)
- `stream` (t.ex. `weather` eller `stock:AAPL`), `tz`, `intervalMinutes` och `enabled`

Exempelprompt: *"Sätt upp en koppling mot Open-Meteo för dygnstemperatur i Stockholm som uppdateras varje timme."* Agenten skapar kopplingen med `save_connection` och verifierar den direkt med `run_connection`. Därefter syns den under **Inställningar → Datakopplingar**, där du kan pausa, köra eller ta bort den.

Kopplingar sparas lokalt i webbläsaren (som API-nycklarna) och uppdateras medan appen är öppen — webbläsaren kan inte hämta data när appen är stängd. Varje rad får ett deterministiskt id per koppling och tidpunkt, så en ny hämtning uppdaterar samma post i stället för att dubbla den.

Engångshämtningar går fortfarande bra: be agenten använda `fetch_url`.

Två saker att känna till:

- Anropet sker direkt från webbläsaren, så API:et måste tillåta CORS (`Access-Control-Allow-Origin`). Nekas anropet av webbläsaren får du en förklaring i chatten och i kopplingslistan.
- API:er som kräver nyckel kan få den som `headers` i kopplingen. Nyckeln sparas då lokalt, men skickas också till LLM-leverantören när agenten skapar kopplingen — använd helst nyckelfria API:er.

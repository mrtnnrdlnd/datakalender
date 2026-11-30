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

import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

/**
 * Feature smoke test for the flows that are not covered by smoke-test.mjs:
 * create/edit an event, import weather from Open-Meteo, remove imported
 * weather, remove demo data and clear the whole calendar.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const outDir = resolve(root, 'node_modules/.tmp');
mkdirSync(outDir, { recursive: true });

const PORT = 4174;
const URL_BASE = `http://127.0.0.1:${PORT}/`;
const chromePath =
  process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';

const server = spawn(
  process.execPath,
  [
    'node_modules/vite/bin/vite.js',
    'preview',
    '--port',
    String(PORT),
    '--strictPort',
    '--host',
    '127.0.0.1',
  ],
  { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] },
);
server.stdout.on('data', (chunk) => process.stdout.write(`[preview] ${chunk}`));
server.stderr.on('data', (chunk) => process.stderr.write(`[preview:err] ${chunk}`));

async function waitForServer() {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(URL_BASE);
      if (response.ok) return;
    } catch {
      // retry
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 500));
  }
  throw new Error('Preview-servern startade inte.');
}

const issues = [];
let browser;

try {
  await waitForServer();
  browser = await chromium.launch({
    executablePath: chromePath,
    headless: true,
    args: ['--no-sandbox', '--enable-unsafe-swiftshader'],
  });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: 'sv-SE',
    timezoneId: 'Europe/Stockholm',
  });
  const page = await context.newPage();
  page.on('console', (message) => {
    if (message.type() === 'error') {
      console.log(`[console:error] ${message.text()}`);
      issues.push({ kind: 'console', text: message.text() });
    }
  });
  page.on('pageerror', (error) => {
    console.log(`[pageerror] ${error.name}: ${error.message}`);
    issues.push({ kind: 'pageerror', text: `${error.name}: ${error.message}` });
  });
  page.on('requestfailed', (request) => {
    issues.push({
      kind: 'requestfailed',
      text: `${request.url()} :: ${request.failure()?.errorText ?? 'unknown'}`,
    });
  });

  await page.goto(URL_BASE, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.getByText('Kalendern är tom').waitFor({ timeout: 60_000 });

  // --- Create an event through the form -----------------------------------
  await page.getByRole('button', { name: 'Skapa händelse' }).click();
  const eventDialog = page.getByRole('dialog', { name: 'Ny händelse' });
  await eventDialog.getByLabel('Titel').fill('Testhändelse');
  await eventDialog.getByLabel('Datum').fill('2026-12-02');
  await eventDialog.getByLabel('Start').fill('09:00');
  await eventDialog.getByLabel('Slut (valfritt)').fill('10:30');
  await eventDialog.getByLabel('Kategori').fill('Test');
  await eventDialog.getByPlaceholder('t.ex. djuparbete, utveckling').fill('e2e, test');
  await eventDialog.getByRole('button', { name: 'Lägg till' }).click();
  await eventDialog.getByPlaceholder('nyckel').fill('focus');
  await eventDialog.getByPlaceholder('0').fill('8');
  await eventDialog.getByRole('button', { name: 'Skapa händelse' }).click();
  await page.getByText('Händelsen skapades.').waitFor({ timeout: 30_000 });
  await page.getByRole('heading', { name: 'Testhändelse' }).waitFor({ timeout: 30_000 });

  // --- Edit the same event ------------------------------------------------
  await page.getByRole('button', { name: 'Redigera händelsen' }).click();
  const editDialog = page.getByRole('dialog', { name: 'Redigera händelse' });
  await editDialog.getByLabel('Titel').fill('Uppdaterat pass');
  await editDialog.getByRole('button', { name: 'Spara ändringar' }).click();
  await page.getByText('Händelsen uppdaterades.').waitFor({ timeout: 30_000 });
  await page.getByRole('heading', { name: 'Uppdaterat pass' }).waitFor({ timeout: 30_000 });

  // --- Weather import from Open-Meteo ------------------------------------
  await page.locator('button[title="Inställningar"]').click();
  const settingsDialog = page.getByRole('dialog', { name: 'Inställningar' });
  await settingsDialog.getByRole('button', { name: 'API-data' }).click();
  await settingsDialog.getByText('Väder från Open-Meteo').waitFor({ timeout: 10_000 });

  // A January week guarantees negative temperatures in Stockholm and
  // exercises the archive endpoint. Relative to "now" so the test keeps
  // working in later years.
  const now = new Date();
  const winterYear = now.getMonth() >= 6 ? now.getFullYear() : now.getFullYear() - 1;
  const weatherFrom = `${winterYear}-01-10`;
  const weatherTo = `${winterYear}-01-20`;
  const weatherDates = settingsDialog.locator('input[type="date"]');
  await weatherDates.nth(0).fill(weatherFrom);
  await weatherDates.nth(1).fill(weatherTo);

  await settingsDialog.getByRole('button', { name: 'Importera väder' }).click();
  await page.getByText(/dagar väder för Stockholm importerades/).waitFor({ timeout: 120_000 });

  // Negative metrics use the same GoG y scale: the zero line moves up inside
  // the plot and negative values extend down toward the calendar band.
  await settingsDialog.getByRole('button', { name: 'Stäng', exact: true }).click();
  await page
    .locator('select[title="Mätvärde på Y-axeln"]')
    .selectOption('weather_temp_min');
  await page.waitForTimeout(800);
  const valueMin = Number(await page.locator('canvas').getAttribute('data-value-min'));
  const valueMax = Number(await page.locator('canvas').getAttribute('data-value-max'));
  if (!(valueMin < 0 && valueMax >= 0)) {
    issues.push({
      kind: 'assertion',
      text: `Negativ y-domän saknas: valueMin=${valueMin}, valueMax=${valueMax}.`,
    });
  }
  await page.screenshot({ path: resolve(outDir, 'smoke-negative.png') });

  // Weather events are one per day. Multi-select two adjacent days.
  await page.getByRole('button', { name: 'Flerval av händelser' }).click();
  const weatherBox = await page.locator('canvas').boundingBox();
  if (weatherBox) {
    const baseline = Number(await page.locator('canvas').getAttribute('data-baseline'));
    const cell = Number(await page.locator('canvas').getAttribute('data-cell'));
    // Centre 10 Jan is a Saturday; the next period column (12–18 Jan) starts
    // 5/7 of a cell to the right of centre. Row 0 is Monday 12 Jan, row 1 is
    // Tuesday 13 Jan.
    const columnX = weatherBox.x + weatherBox.width / 2 + (cell * 5) / 7;
    const rowY = (row) => weatherBox.y + baseline + 18 + (row + 0.5) * cell;
    await page.mouse.click(columnX, rowY(0));
    await page.mouse.click(columnX, rowY(1));
    await page.waitForTimeout(400);
    const weatherSelected = Number(
      (await page.locator('canvas').getAttribute('data-selected-count')) ?? 0,
    );
    if (weatherSelected !== 2) {
      issues.push({
        kind: 'assertion',
        text: `Kunde inte flervälja väderhändelser: ${weatherSelected} valda, förväntade 2.`,
      });
    }
    await page
      .getByRole('heading', { name: '2 händelser valda' })
      .waitFor({ timeout: 10_000 });
    await page.getByRole('button', { name: 'Rensa urvalet' }).click();
  }
  await page.getByRole('button', { name: 'Flerval av händelser' }).click();
  await page.waitForTimeout(300);

  // The same scale drives the annular wheel; make sure negative values render
  // there too without collapsing the calendar ring.
  await page.getByRole('button', { name: 'Visa det slutna årshjulet' }).click();
  await page.waitForTimeout(900);
  const negativeWheelBend = Number(
    await page.locator('canvas').getAttribute('data-bend'),
  );
  if (negativeWheelBend < 0.98) {
    issues.push({
      kind: 'assertion',
      text: `Negativt årshjul böjdes inte: bend=${negativeWheelBend}.`,
    });
  }
  await page.screenshot({ path: resolve(outDir, 'smoke-negative-wheel.png') });

  // --- Multiple metrics, a min/max band and a boxplot --------------------
  const graphDialog = page.getByRole('dialog', { name: 'Grafinställningar' });
  await page.getByRole('button', { name: 'Återställ zoom', exact: true }).click();
  await page.waitForTimeout(400);
  await page.locator('button[title="Grafinställningar"]').click();
  await graphDialog.getByRole('button', { name: 'Serie', exact: true }).click();
  await graphDialog.getByRole('button', { name: 'Serie', exact: true }).click();
  const seriesMetricSelects = graphDialog.getByRole('combobox', {
    name: /^Mätvärde för/,
  });
  await seriesMetricSelects.nth(0).selectOption('weather_temp_min');
  await seriesMetricSelects.nth(1).selectOption('weather_temp_max');
  await graphDialog.getByRole('textbox', { name: 'Serienamn 1' }).fill('Min');
  await graphDialog.getByRole('textbox', { name: 'Serienamn 2' }).fill('Max');
  await graphDialog
    .getByRole('combobox', { name: 'Aggregering för Min', exact: true })
    .selectOption('mean');
  await graphDialog
    .getByRole('combobox', { name: 'Aggregering för Max', exact: true })
    .selectOption('mean');
  await graphDialog.getByRole('button', { name: 'Band', exact: true }).click();
  await graphDialog.getByRole('button', { name: 'Klar' }).click();
  await page.waitForTimeout(700);

  const seriesCount = Number(
    (await page.locator('canvas').getAttribute('data-graph-series-count')) ?? 0,
  );
  const bandCount = Number(
    (await page.locator('canvas').getAttribute('data-graph-band-count')) ?? 0,
  );
  const legendCount = Number(
    (await page.locator('canvas').getAttribute('data-graph-legend-count')) ?? 0,
  );
  const seriesMin = Number(
    (await page.locator('canvas').getAttribute('data-value-min')) ?? 0,
  );
  const seriesMax = Number(
    (await page.locator('canvas').getAttribute('data-value-max')) ?? 0,
  );
  if (seriesCount !== 2 || bandCount !== 1 || legendCount !== 2) {
    issues.push({
      kind: 'assertion',
      text: `Egna serier/band ritades inte: serier=${seriesCount}, band=${bandCount}, legend=${legendCount}.`,
    });
  }
  if (!(seriesMin < 0 && seriesMax > 0)) {
    issues.push({
      kind: 'assertion',
      text: `Min/max-serierna delar inte en Y-domän med negativa värden: ${seriesMin}–${seriesMax}.`,
    });
  }

  await page.locator('button[title="Grafinställningar"]').click();
  await graphDialog.getByRole('button', { name: 'Boxplot', exact: true }).click();
  await graphDialog.getByRole('button', { name: 'Klar' }).click();
  await page.waitForTimeout(700);
  const boxSeriesCount = Number(
    (await page.locator('canvas').getAttribute('data-graph-series-count')) ?? 0,
  );
  if (boxSeriesCount !== 3) {
    issues.push({
      kind: 'assertion',
      text: `Boxplotten lades inte till som serie: ${boxSeriesCount}.`,
    });
  }

  // A derived series computed from two metrics: max - min.
  await page.locator('button[title="Grafinställningar"]').click();
  await graphDialog.getByRole('button', { name: 'Serie', exact: true }).click();
  await graphDialog
    .getByRole('combobox', { name: /^Mätvärde för/ })
    .last()
    .selectOption('__expression');
  const expressionInput = graphDialog.getByRole('textbox', { name: /^Uttryck för/ });
  await expressionInput.fill('weather_temp_max - weather_temp_min');
  await expressionInput.press('Enter');
  await graphDialog.getByRole('button', { name: 'Klar' }).click();
  await page.waitForTimeout(700);
  const derivedSeriesCount = Number(
    (await page.locator('canvas').getAttribute('data-graph-series-count')) ?? 0,
  );
  const derivedMax = Number(
    (await page.locator('canvas').getAttribute('data-value-max')) ?? 0,
  );
  if (derivedSeriesCount !== 4 || !(derivedMax > 10)) {
    issues.push({
      kind: 'assertion',
      text: `Beräknat uttryck ritades inte: serier=${derivedSeriesCount}, max=${derivedMax}.`,
    });
  }
  await page.screenshot({ path: resolve(outDir, 'smoke-series-band-box.png') });

  await page.locator('button[title="Grafinställningar"]').click();
  await graphDialog.getByRole('button', { name: 'Återställ standard' }).click();
  await graphDialog.getByRole('button', { name: 'Klar' }).click();
  await page.waitForTimeout(500);
  const resetSeriesCount = Number(
    (await page.locator('canvas').getAttribute('data-graph-series-count')) ?? 0,
  );
  if (resetSeriesCount !== 0) {
    issues.push({
      kind: 'assertion',
      text: `Återställ standard tog inte bort serierna: ${resetSeriesCount}.`,
    });
  }

  // --- Graph configuration UI --------------------------------------------
  await page.locator('button[title="Grafinställningar"]').click();
  await graphDialog
    .getByRole('combobox', { name: 'Per period', exact: true })
    .selectOption('mean');
  await graphDialog
    .getByRole('combobox', { name: 'Fyllning', exact: true })
    .selectOption('all');
  await graphDialog.getByRole('checkbox', { name: 'Rutnät', exact: true }).uncheck();
  await graphDialog.getByRole('checkbox', { name: 'Väder', exact: true }).uncheck();
  await graphDialog.getByRole('button', { name: 'Klar' }).click();
  await page.waitForTimeout(600);
  const configuredAggregate = await page
    .locator('canvas')
    .getAttribute('data-graph-aggregate');
  const configuredFill = await page.locator('canvas').getAttribute('data-graph-fill');
  const configuredHidden = Number(
    (await page.locator('canvas').getAttribute('data-graph-hidden-count')) ?? 0,
  );
  if (configuredAggregate !== 'mean' || configuredFill !== 'all' || configuredHidden !== 1) {
    issues.push({
      kind: 'assertion',
      text: `Grafkonfigurationen slog inte igenom: aggregate=${configuredAggregate}, fill=${configuredFill}, hidden=${configuredHidden}.`,
    });
  }
  await page.screenshot({ path: resolve(outDir, 'smoke-graph-config.png') });

  // The config is persisted in IndexedDB and must survive a reload.
  await page.waitForTimeout(900);
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.locator('canvas').waitFor({ timeout: 60_000 });
  await page.waitForTimeout(6000);
  const persistedAggregate = await page
    .locator('canvas')
    .getAttribute('data-graph-aggregate');
  const persistedHidden = Number(
    (await page.locator('canvas').getAttribute('data-graph-hidden-count')) ?? 0,
  );
  if (persistedAggregate !== 'mean' || persistedHidden !== 1) {
    issues.push({
      kind: 'assertion',
      text: `Grafkonfigurationen överlevde inte omladdning: aggregate=${persistedAggregate}, hidden=${persistedHidden}.`,
    });
  }

  await page.locator('button[title="Grafinställningar"]').click();
  await graphDialog.getByRole('button', { name: 'Återställ standard' }).click();
  await graphDialog.getByRole('button', { name: 'Klar' }).click();
  await page.waitForTimeout(500);
  const resetAggregate = await page.locator('canvas').getAttribute('data-graph-aggregate');
  if (resetAggregate !== 'sum') {
    issues.push({
      kind: 'assertion',
      text: `Grafinställningarna återställdes inte: aggregate=${resetAggregate}.`,
    });
  }

  // --- Remove the imported weather again ---------------------------------
  await page.locator('button[title="Inställningar"]').click();
  await settingsDialog.getByRole('button', { name: 'API-data' }).click();
  await settingsDialog.getByRole('button', { name: 'Ta bort väderdata' }).click();
  await settingsDialog.getByRole('button', { name: 'Säker? Klicka igen' }).click();
  await page
    .getByText(/väderhändelser togs bort|väderhändelse togs bort/)
    .waitFor({ timeout: 60_000 });

  // --- Demo data loads and can be removed without touching own events ----
  await settingsDialog.getByRole('button', { name: 'Data', exact: true }).click();

  const jsonlEvent = JSON.stringify({
    id: '11111111-2222-4333-8444-555555555555',
    title: 'JSONL-händelse',
    start: '2026-12-03T08:00:00.000Z',
    end: '2026-12-03T09:00:00.000Z',
    timezone: 'Europe/Stockholm',
    category: 'Import',
    metrics: { focus: 5 },
    tags: ['jsonl'],
    deleted: false,
    created_at: '2026-12-01T08:00:00.000Z',
    updated_at: '2026-12-01T08:00:00.000Z',
  });
  await settingsDialog.locator('input[type="file"]').setInputFiles({
    name: 'events.jsonl',
    mimeType: 'application/x-ndjson',
    buffer: Buffer.from(`${jsonlEvent}\n`, 'utf8'),
  });
  await page.getByText(/1 händelse importerades/).waitFor({ timeout: 60_000 });

  await settingsDialog.getByRole('button', { name: 'Ladda exempeldata' }).click();
  await page.getByText(/exempelhändelser laddades in/).waitFor({ timeout: 90_000 });
  await settingsDialog.getByRole('button', { name: 'Ta bort exempeldata' }).click();
  await settingsDialog.getByRole('button', { name: 'Säker? Klicka igen' }).click();
  await page
    .getByText(/exempelhändelser togs bort|exempelhändelse togs bort/)
    .waitFor({ timeout: 90_000 });

  await settingsDialog.getByRole('button', { name: 'Stäng', exact: true }).click();
  await page.getByRole('button', { name: 'Idag', exact: true }).click();
  await page.waitForTimeout(1500);
  const remaining = Number(
    (await page.locator('canvas').getAttribute('data-event-count')) ?? 0,
  );
  if (remaining !== 2) {
    issues.push({
      kind: 'assertion',
      text: `Egna händelserna försvann: canvas visar ${remaining}, förväntade 2.`,
    });
  }

  // --- Category multi-select and multi-event selection -------------------
  const canvas = page.locator('canvas');
  await page.getByRole('button', { name: /^Kategorifilter:/ }).click();
  await page.getByRole('button', { name: 'Test', exact: true }).click();
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await page.keyboard.press('Escape');
  const categoryFilterCount = Number(
    (await canvas.getAttribute('data-category-filter-count')) ?? 0,
  );
  if (categoryFilterCount !== 2) {
    issues.push({
      kind: 'assertion',
      text: `Flerval av kategorier fungerade inte: ${categoryFilterCount} filter, förväntade 2.`,
    });
  }

  await page.getByRole('button', { name: 'Flerval av händelser' }).click();
  const canvasBox = await canvas.boundingBox();
  if (canvasBox) {
    const baseline = Number(await canvas.getAttribute('data-baseline'));
    const cell = Number(await canvas.getAttribute('data-cell'));
    const columnX = canvasBox.x + canvasBox.width / 2 + 20;
    const rowY = (row) => canvasBox.y + baseline + 18 + (row + 0.5) * cell;
    // The custom events are Wednesday 2 Dec and Thursday 3 Dec in the period
    // column that starts on Monday 30 Nov.
    await page.mouse.click(columnX, rowY(2));
    await page.mouse.click(columnX, rowY(3));
    await page.waitForTimeout(400);
    const selectedCount = Number(
      (await canvas.getAttribute('data-selected-count')) ?? 0,
    );
    if (selectedCount !== 2) {
      issues.push({
        kind: 'assertion',
        text: `Flerval av händelser fungerade inte: ${selectedCount} valda, förväntade 2.`,
      });
    }
    await page.getByRole('heading', { name: '2 händelser valda' }).waitFor({ timeout: 10_000 });

    // Removing the Import category must prune the selected Import event, and
    // the now-filtered day must not be selectable.
    await page.getByRole('button', { name: /^Kategorifilter:/ }).click();
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    const prunedCount = Number((await canvas.getAttribute('data-selected-count')) ?? 0);
    if (prunedCount !== 1) {
      issues.push({
        kind: 'assertion',
        text: `Kategorifiltret rensade inte urvalet: ${prunedCount} valda, förväntade 1.`,
      });
    }
    await page.mouse.click(columnX, rowY(3));
    await page.waitForTimeout(300);
    const blockedCount = Number((await canvas.getAttribute('data-selected-count')) ?? 0);
    if (blockedCount !== 1) {
      issues.push({
        kind: 'assertion',
        text: `En händelse utanför kategorifiltret kunde väljas: ${blockedCount} valda.`,
      });
    }

    await page.getByRole('button', { name: /^Kategorifilter:/ }).click();
    await page.getByRole('button', { name: 'Alla kategorier', exact: true }).click();
    await page.keyboard.press('Escape');
  }
  await page.getByRole('button', { name: 'Flerval av händelser' }).click();
  const closeSelection = page.getByRole('button', { name: 'Stäng detaljvyn' });
  if (await closeSelection.isVisible().catch(() => false)) await closeSelection.click();
  await page.waitForTimeout(300);

  // --- Start multi-select from a single event, then bulk-select the view --
  const bulkBox = await canvas.boundingBox();
  if (bulkBox) {
    const baseline = Number(await canvas.getAttribute('data-baseline'));
    const cell = Number(await canvas.getAttribute('data-cell'));
    const columnX = bulkBox.x + bulkBox.width / 2 + 20;
    const rowY = (row) => bulkBox.y + baseline + 18 + (row + 0.5) * cell;

    // A plain click opens the single event view, which offers "add more".
    await page.mouse.click(columnX, rowY(2));
    await page
      .getByRole('heading', { name: 'Uppdaterat pass' })
      .waitFor({ timeout: 10_000 });
    await page.getByRole('button', { name: 'Lägg till fler i urvalet' }).click();
    await page.mouse.click(columnX, rowY(3));
    await page.waitForTimeout(400);
    const addedCount = Number((await canvas.getAttribute('data-selected-count')) ?? 0);
    if (addedCount !== 2) {
      issues.push({
        kind: 'assertion',
        text: `"Lägg till fler i urvalet" fungerade inte: ${addedCount} valda, förväntade 2.`,
      });
    }

    await page.getByRole('button', { name: /^Kategorifilter:/ }).click();
    await page.getByRole('button', { name: 'Välj alla händelser i vyn' }).click();
    await page.waitForTimeout(400);
    const allSelected = Number((await canvas.getAttribute('data-selected-count')) ?? 0);
    const allVisible = Number((await canvas.getAttribute('data-event-count')) ?? 0);
    if (allSelected !== allVisible || allSelected < 2) {
      issues.push({
        kind: 'assertion',
        text: `"Välj alla händelser i vyn" valde ${allSelected} av ${allVisible}.`,
      });
    }

    await page.getByRole('button', { name: 'Rensa urvalet' }).click();
    await page.getByRole('button', { name: 'Flerval av händelser' }).click();
    await page.waitForTimeout(300);
  }

  // --- Clear everything ---------------------------------------------------
  await page.locator('button[title="Inställningar"]').click();
  await settingsDialog.getByRole('button', { name: 'Data', exact: true }).click();
  await settingsDialog.getByRole('button', { name: 'Radera all data' }).click();
  await settingsDialog.getByRole('button', { name: 'Säker? Klicka igen' }).click();
  await page.getByText(/Alla 2 händelser togs bort/).waitFor({ timeout: 60_000 });
  await settingsDialog.getByRole('button', { name: 'Stäng', exact: true }).click();
  await page.getByText('Kalendern är tom').waitFor({ timeout: 30_000 });

  await page.screenshot({ path: resolve(outDir, 'smoke-features.png') });
} catch (error) {
  console.log('FEATURE SMOKE FAILED:', error instanceof Error ? error.message : error);
  issues.push({
    kind: 'failure',
    text: error instanceof Error ? error.message : String(error),
  });
} finally {
  if (browser) await browser.close();
  server.kill();
}

if (issues.length > 0) {
  console.log(JSON.stringify({ issues }, null, 2));
  process.exit(1);
}
console.log('Feature smoke test OK');

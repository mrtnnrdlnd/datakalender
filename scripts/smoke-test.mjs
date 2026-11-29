import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const outDir = resolve(root, 'node_modules/.tmp');
mkdirSync(outDir, { recursive: true });

const PORT = 4173;
const URL_BASE = `http://127.0.0.1:${PORT}/`;
const chromePath =
  process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const mode = process.env.SMOKE_MODE === 'dev' ? 'dev' : 'preview';

const viteArgs = [
  'node_modules/vite/bin/vite.js',
  ...(mode === 'preview' ? ['preview'] : []),
  '--port',
  String(PORT),
  '--strictPort',
  '--host',
  '127.0.0.1',
];

const server = spawn(process.execPath, viteArgs, {
  cwd: root,
  stdio: ['ignore', 'pipe', 'pipe'],
});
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
    if (message.type() === 'error' || message.type() === 'warning') {
      console.log(`[console:${message.type()}] ${message.text()}`);
    }
    if (message.type() === 'error') {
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

  const readView = () =>
    page.evaluate(() => {
      const canvas = document.querySelector('canvas');
      return {
        bend: Number(canvas?.getAttribute('data-bend') ?? 0),
        days: Number(canvas?.getAttribute('data-days') ?? 0),
        center: canvas?.getAttribute('data-center') ?? '',
        events: Number(canvas?.getAttribute('data-event-count') ?? 0),
        cell: Number(canvas?.getAttribute('data-cell') ?? 0),
        weekWidth: Number(canvas?.getAttribute('data-week-width') ?? 0),
        plotHeight: Number(canvas?.getAttribute('data-plot-height') ?? 0),
      };
    });

  await page.goto(URL_BASE, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  try {
    await page.getByText('Kalendern är tom').waitFor({ timeout: 60_000 });
  } catch (error) {
    await page.screenshot({ path: resolve(outDir, 'smoke-failure.png') });
    console.log('BODY TEXT:', await page.locator('body').innerText());
    console.log(
      'ENV:',
      await page.evaluate(() => ({
        isolated: globalThis.crossOriginIsolated,
        hasStorage: typeof navigator.storage?.getDirectory,
        secure: globalThis.isSecureContext,
      })),
    );
    throw error;
  }
  const isolated = await page.evaluate(() => globalThis.crossOriginIsolated);
  const initialView = await readView();
  const initialStats = await page.locator('main').innerText();
  await page.screenshot({ path: resolve(outDir, 'smoke-before.png') });

  await page.getByRole('button', { name: 'Ladda exempeldata' }).first().click();
  await page.getByText(/exempelhändelser laddades in/).waitFor({ timeout: 60_000 });
  await page.getByText('Kalendern är tom').waitFor({ state: 'detached', timeout: 30_000 });
  await page.waitForTimeout(3000);
  const seededView = await readView();
  const statsAfterSeed = await page.locator('main').innerText();
  const canvasCount = await page.locator('canvas').count();
  const calendarDays = Number(
    (await page.locator('canvas').getAttribute('data-calendar-days')) ?? 0,
  );
  const cellsAreSquare =
    seededView.cell > 0 && Math.abs(seededView.cell - seededView.weekWidth) < 0.6;
  await page.screenshot({ path: resolve(outDir, 'smoke-flat.png') });

  // Dragging the period strip up/down changes the calendar and series period.
  const periodBefore = Number(
    await page.locator('canvas').getAttribute('data-period'),
  );
  const dragPeriod = async (deltaY) => {
    const baseline = Number(
      await page.locator('canvas').getAttribute('data-baseline'),
    );
    const box = await page.locator('canvas').boundingBox();
    if (!box) return;
    const x = box.x + box.width / 2;
    const y = box.y + baseline + 8;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + deltaY, { steps: 30 });
    await page.mouse.up();
    await page.waitForTimeout(500);
  };
  await dragPeriod(-40);
  const periodAfterUp = Number(
    await page.locator('canvas').getAttribute('data-period'),
  );
  await dragPeriod(40);
  const periodAfterDown = Number(
    await page.locator('canvas').getAttribute('data-period'),
  );
  const periodWorked =
    periodBefore === 7 &&
    periodAfterUp > periodBefore &&
    periodAfterDown === periodBefore;

  // The topbar date field shows the centre date and the arrows shift it.
  const dateBeforeArrows = await page
    .locator('input[aria-label="Gå till datum"]')
    .inputValue();
  await page.getByRole('button', { name: 'Nästa vecka' }).click();
  await page.waitForTimeout(500);
  const dateAfterArrows = await page
    .locator('input[aria-label="Gå till datum"]')
    .inputValue();
  const weekButtonWorked = dateAfterArrows !== dateBeforeArrows;
  await page.getByRole('button', { name: 'Idag' }).click();
  await page.waitForTimeout(700);

  const mainBox = await page.locator('main').boundingBox();
  const canvasBox = await page.locator('canvas').boundingBox();
  const canvasFillsMain = Boolean(
    mainBox &&
      canvasBox &&
      canvasBox.width >= mainBox.width - 2 &&
      canvasBox.height >= mainBox.height - 2,
  );

  const centerX = canvasBox ? canvasBox.x + canvasBox.width / 2 : 720;
  const centerY = canvasBox ? canvasBox.y + canvasBox.height / 2 : 450;

  // A small zoom-out leaves the timeline partially bent. Day cells must stay
  // rounded and the week/month labels must follow the arc there too.
  await page.mouse.move(centerX, centerY);
  await page.mouse.wheel(0, 70);
  await page.waitForTimeout(700);
  const partialView = await readView();
  const partialBendWorked = partialView.bend > 0.04 && partialView.bend < 0.9;
  await page.screenshot({ path: resolve(outDir, 'smoke-bend.png') });

  // Zoom out until the timeline closes into the year wheel.
  await page.mouse.move(centerX, centerY);
  for (let step = 0; step < 10; step += 1) {
    await page.mouse.wheel(0, 260);
    await page.waitForTimeout(120);
  }
  await page.waitForTimeout(800);
  const wheelView = await readView();
  const wheelCenterDriftDays =
    Math.abs(Date.parse(wheelView.center) - Date.parse(seededView.center)) / 86_400_000;
  const wheelZoomWorked =
    wheelView.bend > 0.97 &&
    wheelView.days >= 360 &&
    wheelView.days <= 366 &&
    wheelCenterDriftDays < 1;
  await page.screenshot({ path: resolve(outDir, 'smoke-wheel.png') });

  // Reset the zoom (keep the centre).
  await page.getByRole('button', { name: 'Återställ zoom' }).click();
  await page.waitForTimeout(700);
  const afterReset = await readView();
  const resetWorked =
    afterReset.bend < 0.02 && Math.abs(afterReset.days - initialView.days) <= 2;

  // Dedicated year-wheel button.
  await page.locator('button[title="Visa det slutna årshjulet"]').click();
  await page.waitForTimeout(700);
  const wheelButtonView = await readView();
  const wheelButtonWorked = wheelButtonView.bend > 0.97;
  await page.getByRole('button', { name: 'Återställ zoom' }).click();
  await page.waitForTimeout(600);

  // Zoom in on the flat timeline.
  await page.mouse.move(centerX, centerY);
  for (let step = 0; step < 3; step += 1) {
    await page.mouse.wheel(0, -260);
    await page.waitForTimeout(120);
  }
  await page.waitForTimeout(600);
  const zoomedInView = await readView();
  const zoomInWorked =
    zoomedInView.days < seededView.days && zoomedInView.cell > seededView.cell * 1.15;
  await page.getByRole('button', { name: 'Återställ zoom' }).click();
  await page.waitForTimeout(600);

  // Drag horizontally to pan the timeline.
  const beforeDrag = await readView();
  await page.mouse.move(centerX + 160, centerY);
  await page.mouse.down();
  await page.mouse.move(centerX - 160, centerY, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(700);
  const afterDrag = await readView();
  const dragDays =
    Math.abs(Date.parse(afterDrag.center) - Date.parse(beforeDrag.center)) / 86_400_000;
  const dragWorked = dragDays > 1;

  await page.getByRole('button', { name: 'Idag' }).click();
  await page.waitForTimeout(700);
  await page.getByRole('button', { name: 'Återställ zoom' }).click();
  await page.waitForTimeout(600);

  // Click-scan the shared surface, starting in the week calendar below the
  // baseline, until an event is selected.
  let selected = false;
  if (canvasBox) {
    const found = await (async () => {
      for (let y = canvasBox.height - 30; y > 90; y -= 24) {
        for (let x = 40; x < canvasBox.width - 40; x += 24) {
          await page.mouse.click(canvasBox.x + x, canvasBox.y + y);
          const visible = await page
            .getByRole('button', { name: 'Fråga agenten' })
            .isVisible()
            .catch(() => false);
          if (visible) return true;
        }
      }
      return false;
    })();
    selected = found;
  }
  const inspectorPlotCount = selected
    ? await page.locator('.plot-chart svg').count()
    : 0;
  if (selected) {
    await page.waitForTimeout(350);
    await page.screenshot({ path: resolve(outDir, 'smoke-inspector.png') });
  }

  // The chat drawer contains the analysis plot.
  let chatPlotCount = 0;
  if (selected) {
    await page.getByRole('button', { name: 'Fråga agenten' }).click();
  } else {
    await page.getByRole('button', { name: 'Agent' }).click();
  }
  await page.getByText('Kalenderagenten', { exact: true }).waitFor({ timeout: 10_000 });
  await page.waitForTimeout(600);
  chatPlotCount = await page.locator('aside .plot-chart svg').count();
  await page.screenshot({ path: resolve(outDir, 'smoke-chat.png') });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  await page.getByRole('button', { name: 'Inställningar' }).first().click();
  await page.getByText('Inställningar', { exact: true }).first().waitFor({ timeout: 10_000 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: resolve(outDir, 'smoke-settings.png') });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.waitForTimeout(8000);
  const emptyAfterReload = await page
    .getByText('Kalendern är tom')
    .isVisible()
    .catch(() => false);
  const statsAfterReload = await page.locator('main').innerText();
  const viewAfterReload = await readView();
  const initErrorVisible = await page
    .getByText('Datalagret startade inte')
    .isVisible()
    .catch(() => false);
  const swCount = await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return 0;
    const registrations = await navigator.serviceWorker.getRegistrations();
    return registrations.length;
  });
  const isolatedAfterReload = await page.evaluate(() => globalThis.crossOriginIsolated);
  const swControlled = await page.evaluate(() => !!navigator.serviceWorker?.controller);
  await page.screenshot({ path: resolve(outDir, 'smoke-reload.png') });

  let offlineStats = '';
  let offlineInitError = false;
  if (swControlled) {
    await context.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 60_000 });
    await page.waitForTimeout(9000);
    offlineStats = await page.locator('main').innerText();
    offlineInitError = await page
      .getByText('Datalagret startade inte')
      .isVisible()
      .catch(() => false);
    await page.screenshot({ path: resolve(outDir, 'smoke-offline.png') });
    await context.setOffline(false);
  }

  // Mobile: a real touch context. Seed data, pinch to zoom, then close the wheel.
  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    locale: 'sv-SE',
    timezoneId: 'Europe/Stockholm',
    hasTouch: true,
    isMobile: true,
  });
  const mobilePage = await mobileContext.newPage();
  const mobileCdp = await mobileContext.newCDPSession(mobilePage);
  mobilePage.on('console', (message) => {
    if (message.type() === 'error') {
      issues.push({ kind: 'console', text: `[mobil] ${message.text()}` });
    }
  });
  mobilePage.on('pageerror', (error) => {
    issues.push({ kind: 'pageerror-mobile', text: `${error.name}: ${error.message}` });
  });
  await mobilePage.goto(URL_BASE, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await mobilePage.getByText('Kalendern är tom').waitFor({ timeout: 60_000 });
  await mobilePage.getByRole('button', { name: 'Ladda exempeldata' }).first().click();
  await mobilePage.getByText(/exempelhändelser laddades in/).waitFor({ timeout: 60_000 });
  await mobilePage.getByText('Kalendern är tom').waitFor({ state: 'detached', timeout: 30_000 });
  await mobilePage.waitForTimeout(2500);
  const mobileLayout = await mobilePage.evaluate(() => {
    const main = document.querySelector('main');
    const canvas = document.querySelector('canvas');
    if (!main || !canvas) return null;
    const mainRect = main.getBoundingClientRect();
    const canvasRect = canvas.getBoundingClientRect();
    return {
      canvasFillsMain:
        canvasRect.width >= mainRect.width - 2 &&
        canvasRect.height >= mainRect.height - 2,
      mainHeight: Math.round(mainRect.height),
      bend: Number(canvas.getAttribute('data-bend') ?? 0),
      days: Number(canvas.getAttribute('data-days') ?? 0),
      events: Number(canvas.getAttribute('data-event-count') ?? 0),
      center: canvas.getAttribute('data-center') ?? '',
    };
  });

  const mobileBox = await mobilePage.locator('canvas').boundingBox();
  const mobileCalendarDays = Number(
    (await mobilePage.locator('canvas').getAttribute('data-calendar-days')) ?? 0,
  );
  const pinchCenterX = mobileBox ? mobileBox.x + mobileBox.width / 2 : 195;
  const pinchCenterY = mobileBox ? mobileBox.y + mobileBox.height / 2 : 430;
  const pinchBefore = mobileLayout
    ? { bend: mobileLayout.bend, days: mobileLayout.days, center: mobileLayout.center }
    : { bend: 0, days: 0, center: '' };
  await mobileCdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [
      { id: 1, x: pinchCenterX - 35, y: pinchCenterY },
      { id: 2, x: pinchCenterX + 35, y: pinchCenterY },
    ],
  });
  await mobileCdp.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [
      { id: 1, x: pinchCenterX - 90, y: pinchCenterY },
      { id: 2, x: pinchCenterX + 90, y: pinchCenterY },
    ],
  });
  await mobilePage.waitForTimeout(150);
  await mobileCdp.send('Input.dispatchTouchEvent', {
    type: 'touchEnd',
    touchPoints: [],
  });
  await mobilePage.waitForTimeout(800);
  const pinchAfter = await mobilePage.evaluate(() => {
    const canvas = document.querySelector('canvas');
    return {
      bend: Number(canvas?.getAttribute('data-bend') ?? 0),
      days: Number(canvas?.getAttribute('data-days') ?? 0),
      center: canvas?.getAttribute('data-center') ?? '',
    };
  });
  const pinchWorked =
    pinchAfter.days < pinchBefore.days || pinchAfter.bend !== pinchBefore.bend;
  await mobilePage.screenshot({ path: resolve(outDir, 'smoke-pinch.png') });

  await mobilePage
    .locator('button[title="Visa det slutna årshjulet"]')
    .click();
  await mobilePage.waitForTimeout(800);
  const mobileWheel = await mobilePage.evaluate(() => {
    const canvas = document.querySelector('canvas');
    return {
      bend: Number(canvas?.getAttribute('data-bend') ?? 0),
      days: Number(canvas?.getAttribute('data-days') ?? 0),
    };
  });
  await mobilePage.screenshot({ path: resolve(outDir, 'smoke-mobile.png') });
  await mobilePage.close();
  await mobileContext.close();

  console.log(
    JSON.stringify(
      {
        isolated,
        isolatedAfterReload,
        mode,
        canvasCount,
        calendarDays,
        mobileCalendarDays,
        emptyAfterReload,
        initErrorVisible,
        swCount,
        swControlled,
        selected,
        canvasFillsMain,
        initialView,
        seededView,
        cellsAreSquare,
        periodBefore,
        periodAfterUp,
        periodAfterDown,
        periodWorked,
        partialView,
        partialBendWorked,
        wheelView,
        wheelCenterDriftDays,
        afterReset,
        wheelButtonView,
        wheelButtonWorked,
        weekButtonWorked,
        dateBeforeArrows,
        dateAfterArrows,
        zoomedInView,
        dragDays,
        pinchBefore,
        pinchAfter,
        inspectorPlotCount,
        chatPlotCount,
        mobileLayout,
        mobileWheel,
        viewAfterReload,
        wheelZoomWorked,
        resetWorked,
        zoomInWorked,
        dragWorked,
        pinchWorked,
        offlineInitError,
        initialStats: initialStats.slice(0, 400),
        statsAfterSeed: statsAfterSeed.slice(0, 500),
        statsAfterReload: statsAfterReload.slice(0, 500),
        offlineStats: offlineStats.slice(0, 500),
        issues,
      },
      null,
      2,
    ),
  );

  if (!isolated) throw new Error('Sidan är inte cross-origin isolerad (COOP/COEP saknas).');
  if (canvasCount !== 1) throw new Error(`Förväntade 1 canvas, hittade ${canvasCount}.`);
  if (!canvasFillsMain) throw new Error('2D-canvasen fyller inte hela main-ytan.');
  if (initialView.bend > 0.02) {
    throw new Error(`Startvyn ska vara platt, men böjningen är ${initialView.bend}.`);
  }
  if (initialView.days < 80 || initialView.days > 320) {
    throw new Error(`Oväntat startfönster: ${initialView.days} dagar.`);
  }
  if (calendarDays < 49 || calendarDays % 7 !== 0) {
    throw new Error(`Veckokalendern visar ${calendarDays} dagceller.`);
  }
  if (!cellsAreSquare) {
    throw new Error(
      `Dagcellerna är inte kvadratiska (cell=${seededView.cell}, vecka=${seededView.weekWidth}).`,
    );
  }
  if (!partialBendWorked) {
    throw new Error(`Delvis böjning gav bend=${partialView.bend}.`);
  }
  if (!periodWorked) {
    throw new Error(
      `Perioddragningen gav ${periodBefore} -> ${periodAfterUp} -> ${periodAfterDown}.`,
    );
  }
  if (seededView.events < 20) {
    throw new Error(`Exempeldata gav bara ${seededView.events} händelser.`);
  }
  if (!wheelZoomWorked) {
    throw new Error(
      `Skrollzoom gav bend=${wheelView.bend}, days=${wheelView.days}, drift=${wheelCenterDriftDays} d.`,
    );
  }
  if (!resetWorked) {
    throw new Error(`1:1 återställde inte vyn (bend=${afterReset.bend}, days=${afterReset.days}).`);
  }
  if (!wheelButtonWorked) throw new Error('Årshjul-knappen stängde inte cirkeln.');
  if (!weekButtonWorked) throw new Error('Veckopilarna flyttade inte centrumdatumet.');
  if (!zoomInWorked) throw new Error('Skroll in zoomade inte tidslinjen.');
  if (!dragWorked) throw new Error('Drag panorera inte tidslinjen.');
  if (!pinchWorked) {
    throw new Error(
      `Nyp zoomade inte vyn (${pinchBefore.days} -> ${pinchAfter.days} dagar).`,
    );
  }
  if (!selected) throw new Error('Kunde inte välja en händelse i vyn.');
  if (inspectorPlotCount < 1) throw new Error('Detaljvyn saknar Observable Plot-graf.');
  if (chatPlotCount < 1) throw new Error('Chattpanelen saknar Observable Plot-graf.');
  if (emptyAfterReload) throw new Error('Exempeldata försvann efter reload.');
  if (viewAfterReload.events < 20) {
    throw new Error(`Efter reload visade vyn bara ${viewAfterReload.events} händelser.`);
  }
  if (initErrorVisible) throw new Error('Datalagret visar init-fel.');
  if (!mobileLayout) throw new Error('Mobil layout saknar canvas.');
  if (mobileLayout.events < 20) {
    throw new Error(`Mobilens exempeldata gav ${mobileLayout.events} händelser.`);
  }
  if (!mobileLayout.canvasFillsMain) {
    throw new Error('2D-canvasen fyller inte mobilens main-yta.');
  }
  if (mobileCalendarDays < 21 || mobileCalendarDays % 7 !== 0) {
    throw new Error(`Mobilens veckokalender visar ${mobileCalendarDays} dagceller.`);
  }
  if (mobileWheel.bend < 0.97) {
    throw new Error(`Mobilens årshjul stängdes inte (bend=${mobileWheel.bend}).`);
  }
  if (swControlled && offlineInitError) {
    throw new Error('Offline-läget kunde inte starta datalagret.');
  }
  if (swControlled && !/händelser/.test(offlineStats)) {
    throw new Error('Offline-läget visade ingen kalenderdata.');
  }
  if (issues.some((issue) => issue.kind === 'pageerror')) {
    throw new Error('Sidan kastade ett JavaScript-fel, se issues.');
  }
  if (issues.some((issue) => issue.kind === 'console')) {
    throw new Error('Konsolen innehöll fel, se issues.');
  }
  if (issues.some((issue) => issue.kind === 'requestfailed')) {
    throw new Error('En nätverksförfrågan misslyckades, se issues.');
  }
  console.log('Smoke test OK');
} finally {
  if (browser) await browser.close();
  server.kill();
}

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
  const initialStats = await page.locator('main').innerText();
  await page.screenshot({ path: resolve(outDir, 'smoke-before.png') });

  await page.getByRole('button', { name: 'Ladda exempeldata' }).first().click();
  await page.getByText(/exempelhändelser laddades in/).waitFor({ timeout: 60_000 });
  await page.getByText('Kalendern är tom').waitFor({ state: 'detached', timeout: 30_000 });
  await page.waitForTimeout(3500);
  await page.waitForTimeout(350);
  const statsAfterSeed = await page.locator('main').innerText();
  const canvasCount = await page.locator('canvas').count();
  const desktopWeeks = await page.evaluate(() =>
    Number(document.querySelector('main')?.getAttribute('data-visible-weeks') ?? 0),
  );
  await page.screenshot({ path: resolve(outDir, 'smoke-after.png') });

  let viewPresetWorked = true;
  for (const view of [
    { label: 'Fram', file: 'smoke-view-front.png' },
    { label: 'Vänster', file: 'smoke-view-left.png' },
    { label: 'Höger', file: 'smoke-view-right.png' },
    { label: 'Fågel', file: 'smoke-view-high.png' },
  ]) {
    const button = page.locator(`button[title="Kameravy: ${view.label}"]`);
    await button.click();
    await page.waitForTimeout(500);
    if ((await button.getAttribute('aria-pressed')) !== 'true') viewPresetWorked = false;
    await page.screenshot({ path: resolve(outDir, view.file) });
  }
  await page.locator('button[title="Kameravy: Iso"]').click();
  await page.waitForTimeout(500);

  const mainBox = await page.locator('main').boundingBox();
  const canvasBox = await page.locator('canvas').boundingBox();
  const canvasFillsMain = Boolean(
    mainBox &&
      canvasBox &&
      canvasBox.width >= mainBox.width - 2 &&
      canvasBox.height >= mainBox.height - 2,
  );

  const dateBeforeWeek = await page
    .locator('input[aria-label="Gå till datum"]')
    .inputValue();
  await page.getByRole('button', { name: 'Nästa vecka' }).click();
  await page.waitForTimeout(600);
  const dateAfterButton = await page
    .locator('input[aria-label="Gå till datum"]')
    .inputValue();
  const weekButtonWorked = dateAfterButton !== dateBeforeWeek;

  let dateAfterDrag = dateAfterButton;
  let calendarDragWorked = false;
  if (canvasBox) {
    const centerX = canvasBox.x + canvasBox.width / 2;
    const dragY = canvasBox.y + canvasBox.height * 0.8;
    await page.mouse.move(centerX + 140, dragY);
    await page.mouse.down();
    await page.mouse.move(centerX - 140, dragY, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(700);
    dateAfterDrag = await page
      .locator('input[aria-label="Gå till datum"]')
      .inputValue();
    calendarDragWorked = dateAfterDrag !== dateAfterButton;
  }
  await page.screenshot({ path: resolve(outDir, 'smoke-calendar.png') });

  // The drag intentionally moved the window away from the demo data; return to
  // today before testing the day-cube zoom and 3D picking.
  await page.getByRole('button', { name: 'Idag' }).click();
  await page.waitForTimeout(700);

  const weeksFor = () =>
    page.evaluate(() =>
      Number(document.querySelector('main')?.getAttribute('data-visible-weeks') ?? 0),
    );
  const weeksBeforeWheel = await weeksFor();
  const dateBeforeWheel = await page
    .locator('input[aria-label="Gå till datum"]')
    .inputValue();
  if (canvasBox) {
    await page.mouse.move(
      canvasBox.x + canvasBox.width / 2,
      canvasBox.y + canvasBox.height * 0.8,
    );
    await page.mouse.wheel(0, 300);
  }
  await page.waitForTimeout(700);
  const weeksAfterZoomOut = await weeksFor();
  const dateAfterZoomOut = await page
    .locator('input[aria-label="Gå till datum"]')
    .inputValue();
  // Zooming recenters the window, so the view's centre should stay put even
  // though the start date moves.
  const centerShiftDays =
    Math.abs(
      Date.parse(dateAfterZoomOut) +
        (weeksAfterZoomOut / 2) * 7 * 86_400_000 -
        (Date.parse(dateBeforeWheel) + (weeksBeforeWheel / 2) * 7 * 86_400_000),
    ) / 86_400_000;
  const wheelZoomWorked =
    weeksAfterZoomOut > weeksBeforeWheel && centerShiftDays <= 7;
  await page.screenshot({ path: resolve(outDir, 'smoke-zoom-out.png') });

  if (canvasBox) await page.mouse.wheel(0, -300);
  await page.waitForTimeout(700);
  const weeksAfterZoomIn = await weeksFor();
  const wheelZoomRestored = Math.abs(weeksAfterZoomIn - weeksBeforeWheel) <= 1;

  const weeksBeforePinch = weeksAfterZoomIn;
  if (canvasBox) {
    await page.evaluate(() => {
      const canvas = document.querySelector('canvas');
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height * 0.8;
      const fire = (type, pointerId, clientX) => {
        canvas.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            pointerId,
            pointerType: 'touch',
            isPrimary: pointerId === 1,
            button: 0,
            buttons: 1,
            clientX,
            clientY: y,
          }),
        );
      };
      fire('pointerdown', 1, x - 60);
      fire('pointerdown', 2, x + 60);
      fire('pointermove', 1, x - 150);
      fire('pointermove', 2, x + 150);
      fire('pointerup', 1, x - 150);
      fire('pointerup', 2, x + 150);
    });
  }
  await page.waitForTimeout(700);
  const weeksAfterPinch = await weeksFor();
  const pinchZoomWorked = weeksAfterPinch < weeksBeforePinch;
  await page.screenshot({ path: resolve(outDir, 'smoke-zoom-in.png') });

  await page.locator('button[title="Återställ zoom till 1:1"]').click();
  await page.waitForTimeout(700);
  const weeksAfterReset = await weeksFor();
  const zoomResetWorked = weeksAfterReset === weeksBeforeWheel;

  for (let click = 0; click < 4; click += 1) {
    await page.locator('button[title="Zooma ut dagskuberna"]').click();
    await page.waitForTimeout(250);
  }
  await page.waitForTimeout(600);
  const weeksAtMinZoom = await weeksFor();
  const zoomOutLimitWorked = weeksAtMinZoom === 32;
  await page.screenshot({ path: resolve(outDir, 'smoke-zoom-max.png') });
  await page.locator('button[title="Återställ zoom till 1:1"]').click();
  await page.waitForTimeout(700);
  const weeksAfterSecondReset = await weeksFor();

  await page.getByRole('button', { name: 'Idag' }).click();
  await page.waitForTimeout(700);

  await page.locator('select[title="Mätvärde på Y-axeln"]').selectOption('focus');
  await page.waitForTimeout(1200);
  const statsAfterMetric = await page.locator('main').innerText();
  await page.screenshot({ path: resolve(outDir, 'smoke-metric.png') });

  const canvas = page.locator('canvas');
  const box = await canvas.boundingBox();
  let selected = false;
  if (box) {
    const points = [
      [700, 450],
      [900, 500],
      [350, 400],
      [1000, 550],
      [600, 600],
      [850, 650],
    ];
    for (const [x, y] of points) {
      await page.mouse.click(box.x + x, box.y + y);
      await page.waitForTimeout(80);
      selected = await page
        .getByText('Mätvärden', { exact: true })
        .isVisible()
        .catch(() => false);
      if (selected) break;
    }

    if (!selected) {
      for (let y = 200; y < box.height - 120 && !selected; y += 24) {
        for (let x = 240; x < box.width - 240 && !selected; x += 24) {
          await page.mouse.move(box.x + x, box.y + y);
          const cursor = await page.evaluate(() => document.body.style.cursor);
          if (cursor !== 'pointer') continue;
          await page.mouse.click(box.x + x, box.y + y);
          await page.waitForTimeout(60);
          selected = await page
            .getByText('Mätvärden', { exact: true })
            .isVisible()
            .catch(() => false);
        }
      }
    }
  }
  if (selected) {
    await page.waitForTimeout(350);
    await page.screenshot({ path: resolve(outDir, 'smoke-inspector.png') });
    await page.getByRole('button', { name: 'Fråga agenten' }).click();
    await page.getByText('Kalenderagenten', { exact: true }).waitFor({ timeout: 10_000 });
    await page.waitForTimeout(400);
    await page.screenshot({ path: resolve(outDir, 'smoke-chat.png') });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
  }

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

  const mobilePage = await context.newPage();
  await mobilePage.setViewportSize({ width: 390, height: 844 });
  mobilePage.on('pageerror', (error) => {
    issues.push({ kind: 'pageerror-mobile', text: `${error.name}: ${error.message}` });
  });
  await mobilePage.goto(URL_BASE, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await mobilePage.waitForTimeout(7000);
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
      weeks: Number(main.getAttribute('data-visible-weeks') ?? 0),
    };
  });
  await mobilePage.getByRole('button', { name: 'Nästa vecka' }).waitFor({ timeout: 10_000 });
  await mobilePage.screenshot({ path: resolve(outDir, 'smoke-mobile.png') });
  await mobilePage.close();

  console.log(
    JSON.stringify(
      {
        isolated,
        isolatedAfterReload,
        mode,
        canvasCount,
        emptyAfterReload,
        initErrorVisible,
        swCount,
        swControlled,
        selected,
        canvasFillsMain,
        desktopWeeks,
        viewPresetWorked,
        weekButtonWorked,
        calendarDragWorked,
        weeksBeforeWheel,
        weeksAfterZoomOut,
        weeksAfterZoomIn,
        weeksAfterPinch,
        weeksAfterReset,
        weeksAtMinZoom,
        weeksAfterSecondReset,
        wheelZoomWorked,
        wheelZoomRestored,
        pinchZoomWorked,
        zoomResetWorked,
        zoomOutLimitWorked,
        mobileLayout,
        dateBeforeWeek,
        dateAfterButton,
        dateAfterDrag,
        offlineInitError,
        initialStats: initialStats.slice(0, 400),
        statsAfterSeed: statsAfterSeed.slice(0, 500),
        statsAfterMetric: statsAfterMetric.slice(0, 500),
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
  if (!canvasFillsMain) throw new Error('3D-canvasen fyller inte hela main-ytan.');
  if (desktopWeeks < 12) {
    throw new Error(`Förväntade minst 12 veckor på desktop, fick ${desktopWeeks}.`);
  }
  if (!viewPresetWorked) throw new Error('Kameravyerna kunde inte väljas.');
  if (!weekButtonWorked) throw new Error('Veckopilarna flyttade inte kalenderfönstret.');
  if (!calendarDragWorked) throw new Error('Drag i 3D-kalendern flyttade inte veckofönstret.');
  if (!wheelZoomWorked) {
    throw new Error('Skroll i 3D-kalendern zoomade inte ut dagskuberna kring mitten.');
  }
  if (!wheelZoomRestored) {
    throw new Error('Skroll tillbaka återställde inte dagskubernas zoom.');
  }
  if (!pinchZoomWorked) throw new Error('Nyp i 3D-kalendern zoomade inte dagskuberna.');
  if (!zoomResetWorked) throw new Error('1:1-knappen återställde inte veckoantalet.');
  if (!zoomOutLimitWorked) {
    throw new Error(`Max utzoomning gav ${weeksAtMinZoom} veckor; förväntade 32.`);
  }
  if (weeksAfterSecondReset !== weeksBeforeWheel) {
    throw new Error('1:1 efter max utzoomning återställde inte veckoantalet.');
  }
  if (!mobileLayout) throw new Error('Mobil layout saknar canvas.');
  if (!mobileLayout.canvasFillsMain) {
    throw new Error('3D-canvasen fyller inte mobilens main-yta.');
  }
  if (mobileLayout.weeks < 4 || mobileLayout.weeks > 8) {
    throw new Error(`Mobilen visar ${mobileLayout.weeks} veckor; förväntade 4–8.`);
  }
  if (!/focus:\s*[1-9]/.test(statsAfterMetric)) {
    throw new Error('Mätvärdet focus renderades inte i 3D-vyn.');
  }
  if (!selected) throw new Error('Kunde inte välja en stapel i 3D-vyn.');
  if (emptyAfterReload) throw new Error('Exempeldata försvann efter reload.');
  if (initErrorVisible) throw new Error('Datalagret visar init-fel.');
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

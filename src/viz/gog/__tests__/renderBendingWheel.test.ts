/**
 * Golden master-test för hjulets ritning. Canvasen är fejkad och spelar in varje ritkommando, och
 * testet jämför ett fingeravtryck av hela inspelningen med det sparade i __snapshots__. Det är
 * skyddsnätet vid refaktorering av renderBendingWheel/renderGogLayers: ett beteende som är
 * oförändrat ger exakt samma kommandon i exakt samma ordning.
 *
 * Ändras ritningen medvetet: kontrollera resultatet i appen och kör `npx vitest -u` för att uppdatera
 * snapshoten. Sätt RENDER_LOG_DIR=<mapp> för att skriva hela loggen per scenario och jämföra med diff.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildDemoAtoms } from '../../../core/demoData';
import type { Atom, CalendarSpec, GogLayer } from '../../../core/schema';
import { recordCanvas, summarizeRecording } from '../../../test/canvasRecorder';
import { getBendingGeometry, getCalendarLayout, resolveDataCellMs } from '../../projection';
import { renderGogLayers } from '../renderGog';
import { renderBendingWheel } from '../marks.canvas';
import { startOfColumnUtc } from '../time';
import { prepareWheelData } from '../wheelData';

const NOW = Date.UTC(2026, 5, 17, 9, 30);
const CENTER_TIME = Date.UTC(2026, 5, 15, 12);
const atoms = buildDemoAtoms(2026, '2026-01-01T00:00:00.000Z');
const selectedAtomId = atoms.find(
  (atom) => atom.stream === 'fokus' && atom.start.startsWith('2026-06-16')
)?.id;

/** Fem enkla spår, ett per vanlig marktyp. */
const BASIC_LAYERS: GogLayer[] = [
  {
    id: 'temp',
    mark: 'area',
    stream: 'temperatur',
    y: 'temp',
    color: '#38bdf8',
    yTrack: 0,
    unit: '°C',
    showAxis: true,
  },
  { id: 'focus', mark: 'interval', stream: 'fokus', y: 'minuter', color: '#a3e635', yTrack: 1 },
  { id: 'train', mark: 'line', stream: 'träning', y: 'kalorier', color: '#fb923c', yTrack: 2 },
  {
    id: 'mood',
    mark: 'point',
    stream: 'humör',
    y: 'score',
    color: '#c084fc',
    yTrack: 3,
    showLabels: true,
  },
  { id: 'meet', mark: 'rule', stream: 'möte', color: '#f472b6', yTrack: 4 },
];

/** Alla marktyper, färgskalor, facet, kategorifärg, transformer och delade rader. */
const ALL_FEATURES_LAYERS: GogLayer[] = [
  {
    id: 'temp-band',
    mark: 'band',
    stream: 'temperatur',
    y: 'temp',
    y1: 'temp',
    y2: 'vind',
    color: { type: 'threshold', domain: [10], range: ['#3b82f6', '#ef4444'] },
    unit: '°C',
    showAxis: true,
    yTrack: 0,
  },
  {
    id: 'sleep-area',
    mark: 'area',
    stream: 'sömn',
    y: 'timmar',
    color: { type: 'linear', domain: [5, 10], range: ['#1d4ed8', '#f97316'] },
    showLabels: true,
    yTrack: 1,
  },
  { id: 'focus-bar', mark: 'bar', stream: 'fokus', y: 'minuter', color: 'tags.projekt', yTrack: 2 },
  {
    id: 'train-box',
    mark: 'boxplot',
    stream: 'träning',
    y: 'kalorier',
    color: '#facc15',
    yTrack: 3,
  },
  {
    id: 'train-err',
    mark: 'errorbar',
    stream: 'träning',
    y: 'kalorier',
    y1: 'minuter',
    y2: 'kalorier',
    yTrack: 4,
  },
  {
    id: 'mood-point',
    mark: 'point',
    stream: 'humör',
    y: 'score',
    aggregate: 'none',
    showLabels: true,
    yTrack: 5,
  },
  {
    id: 'mood-trend',
    mark: 'line',
    stream: 'humör',
    y: 'score',
    aggregate: 'none',
    transform: { type: 'trend', method: 'linear' },
    color: '#38bdf8',
    yTrack: 5,
  },
  { id: 'temp-heat', mark: 'heatmap', stream: 'temperatur', y: 'temp', yTrack: 6 },
  { id: 'wind-step', mark: 'step', stream: 'temperatur', y: 'vind', color: '#a3e635', yTrack: 7 },
  { id: 'meet-rule', mark: 'rule', stream: 'möte', color: '#f472b6', yTrack: 8 },
  {
    id: 'sleep-interval',
    mark: 'interval',
    stream: 'sömn',
    y: 'timmar',
    color: '#60a5fa',
    yTrack: 9,
  },
  {
    id: 'focus-text',
    mark: 'text',
    stream: 'fokus',
    y: 'minuter',
    text: '{value} min',
    yTrack: 10,
  },
  {
    id: 'focus-facet',
    mark: 'line',
    stream: 'fokus',
    y: 'minuter',
    facet: 'tags.projekt',
    yTrack: 11,
  },
  {
    id: 'load',
    mark: 'area',
    stream: 'träning',
    y: 'kalorier',
    transform: { type: 'response', timeConstant: '7d' },
    color: '#fb7185',
    yTrack: 14,
  },
  { id: 'by-stream', mark: 'line', y: 'minuter', color: 'stream', yTrack: 15 },
];

interface Scenario {
  name: string;
  width: number;
  height: number;
  zoom: number;
  calendar: CalendarSpec;
  layers: GogLayer[];
  selected?: boolean;
}

const SCENARIOS: Scenario[] = [
  {
    name: 'vecka, polärt hjul, fem spår',
    width: 390,
    height: 780,
    zoom: 1,
    calendar: { columnUnit: 'week' },
    layers: BASIC_LAYERS,
  },
  {
    name: 'vecka, delvis uträtat med kameravinkel, alla marktyper',
    width: 390,
    height: 780,
    zoom: 3,
    calendar: {
      columnUnit: 'week',
      cameraAngleByZoom: [
        { zoom: 1, angle: 0 },
        { zoom: 3, angle: 90 },
      ],
      breakAngleByZoom: [
        { zoom: 1, angle: 180 },
        { zoom: 3, angle: 90 },
      ],
    },
    layers: ALL_FEATURES_LAYERS,
  },
  {
    name: 'dag, helt uträtat, färgskalor',
    width: 900,
    height: 500,
    zoom: 4.5,
    calendar: { columnUnit: 'day', span: '3mo' },
    layers: ALL_FEATURES_LAYERS.slice(0, 4),
  },
  {
    name: 'timme, polärt, för små celler för att ritas',
    width: 390,
    height: 780,
    zoom: 1,
    calendar: { columnUnit: 'hour' },
    layers: BASIC_LAYERS.slice(0, 2),
  },
  {
    name: 'vecka, vald post, dagens cell och cellfärg efter metric',
    width: 600,
    height: 700,
    zoom: 2,
    calendar: { columnUnit: 'week', color: { by: 'temp', range: ['#1d4ed8', '#f97316'] } },
    layers: BASIC_LAYERS.slice(0, 3),
    selected: true,
  },
  {
    name: 'kolumnlängder per zoom, vecka till dygn vid 2.4x',
    width: 600,
    height: 700,
    zoom: 2.4,
    calendar: {
      columnUnit: 'week',
      columnSpan: '7d',
      span: '6mo',
      columnSpanByZoom: [
        { zoom: 1, span: '7d' },
        { zoom: 2.4, span: '1d' },
      ],
    },
    layers: BASIC_LAYERS.slice(0, 3),
  },
];

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
});

afterEach(() => {
  vi.useRealTimers();
});

function dumpLog(name: string, log: string[]) {
  const directory = process.env.RENDER_LOG_DIR;
  if (!directory) return;
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, `${name.replace(/[^a-z0-9åäö]+/gi, '-')}.log`), log.join('\n'));
}

describe('renderBendingWheel (golden master)', () => {
  it.each(SCENARIOS)('ritar $name', (scenario) => {
    const { ctx, log } = recordCanvas();
    const data = prepareWheelData(
      atoms,
      scenario.layers,
      getCalendarLayout(scenario.calendar, scenario.zoom).cellMs,
      scenario.calendar.color
    );

    const hitBoxes = renderBendingWheel({
      ctx,
      data,
      layers: scenario.layers,
      calendar: scenario.calendar,
      centerTime: CENTER_TIME,
      width: scenario.width,
      height: scenario.height,
      camera: { zoom: scenario.zoom },
      selectedAtomId: scenario.selected ? (selectedAtomId ?? null) : null,
    });

    dumpLog(scenario.name, log);
    const hits = hitBoxes.map((hit) => [
      hit.atom?.id ?? null,
      hit.atoms?.length ?? 0,
      hit.cellStartMs ?? null,
      hit.cellEndMs ?? null,
      [hit.x0, hit.x1, hit.y0, hit.y1].map((value) => Math.round(value * 1e4) / 1e4),
    ]);
    expect({
      draw: summarizeRecording(log),
      hitBoxes: {
        count: hitBoxes.length,
        sha256: summarizeRecording([JSON.stringify(hits)]).sha256,
      },
    }).toMatchSnapshot();
  });
});

describe('renderBendingWheel (etikettgränser)', () => {
  it('sätter veckodagen vid dygnsgränsen även när kolumnen inte börjar där', () => {
    // Sjutimmeskolumner delar inte dygnat: dygnsgränsen hamnar mitt i en kolumn.
    const calendar: CalendarSpec = { columnUnit: 'hour', columnSpan: '7h', span: '1w' };
    const data = prepareWheelData(atoms, [], getCalendarLayout(calendar, 1).cellMs);
    const { ctx, log } = recordCanvas();
    renderBendingWheel({
      ctx,
      data,
      layers: [],
      calendar,
      centerTime: CENTER_TIME,
      width: 390,
      height: 780,
      camera: { zoom: 1 },
      selectedAtomId: null,
    });

    const texts = log
      .filter((line) => line.startsWith('fillText('))
      .map((line) => line.slice('fillText('.length, line.indexOf(')')).split(',')[0]);
    const weekdays = ['MÅ', 'TI', 'ON', 'TO', 'FR', 'LÖ', 'SÖ'];

    for (const day of weekdays) {
      expect(texts).toContain(`"${day}"`);
    }
  });
});

describe('renderBendingWheel (välvt hjul)', () => {
  it('ritar hela perioden även när kolumner ligger utanför skärmbredden', () => {
    // Vid 1,46x är hjulet välvt men inte uträtat. Kolumner en bit bort kan
    // synas nedtill i vyn trots att de ligger utanför skärmens bredd; de får
    // inte cullas bort, för då försvinner månader ur årshjulet.
    const calendar: CalendarSpec = {
      columnUnit: 'week',
      columnSpan: '1d',
      span: '1y',
      breakAngle: 168,
      cameraAngleByZoom: [
        { zoom: 1, angle: 0 },
        { zoom: 2.4, angle: 20 },
      ],
    };
    const zoom = 1.46;
    const data = prepareWheelData([], [], getCalendarLayout(calendar, zoom).cellMs);
    const { ctx, log } = recordCanvas();
    renderBendingWheel({
      ctx,
      data,
      layers: [],
      calendar,
      centerTime: Date.UTC(2026, 11, 20, 12),
      width: 400,
      height: 868,
      camera: { zoom },
      selectedAtomId: null,
    });

    const texts = log
      .filter((line) => line.startsWith('fillText('))
      .map((line) => line.slice('fillText('.length, line.indexOf(')')).split(',')[0]);
    for (const month of [
      'JAN',
      'FEB',
      'MARS',
      'APR',
      'MAJ',
      'JUNI',
      'JULI',
      'AUG',
      'SEP',
      'OKT',
      'NOV',
      'DEC',
    ]) {
      expect(texts).toContain(`"${month}"`);
    }
  });
});

describe('renderBendingWheel (rörligt läge)', () => {
  /** Några få atomer i en timme, så att testet inte indexerar ett helt år per sekund. */
  const hourStart = Date.UTC(2026, 5, 15, 9);
  const tinyAtoms: Atom[] = Array.from({ length: 12 }, (_, index) => {
    const values: Record<string, number> = index % 2 === 0 ? { temp: 12 + index } : { minuter: 25 };
    return {
      id: `tiny-${index}`,
      stream: index % 2 === 0 ? 'temperatur' : 'fokus',
      start: new Date(hourStart + index * 5 * 60_000).toISOString(),
      end: null,
      tz: 'Europe/Stockholm',
      values,
      tags: {},
      updated_at: new Date(hourStart).toISOString(),
      deleted_at: null,
    };
  });

  it('ritar täta layouter som ring under en gest och som rutor i vila', () => {
    const calendar: CalendarSpec = { columnUnit: 'week', columnSpan: '60s', span: '1h' };
    const camera = { zoom: 4.5 };
    const cellMs = resolveDataCellMs(getCalendarLayout(calendar, camera.zoom).cellMs, calendar);
    const data = prepareWheelData(tinyAtoms, BASIC_LAYERS.slice(0, 2), cellMs);
    const render = (moving: boolean) => {
      const { ctx, log } = recordCanvas();
      const hitBoxes = renderBendingWheel({
        ctx,
        data,
        layers: BASIC_LAYERS.slice(0, 2),
        calendar,
        centerTime: hourStart + 30 * 60_000,
        width: 700,
        height: 300,
        camera,
        selectedAtomId: null,
        moving,
      });
      return { calls: log.length, hitBoxes: hitBoxes.length };
    };

    const still = render(false);
    const moving = render(true);

    expect(still.hitBoxes).toBeGreaterThan(0);
    expect(moving.hitBoxes).toBeLessThan(still.hitBoxes);
    expect(moving.calls).toBeLessThan(still.calls);
  });
});

describe('renderGogLayers (golden master)', () => {
  it('ritar legender direkt när ingen legendSink anges', () => {
    const layers = ALL_FEATURES_LAYERS;
    const calendar: CalendarSpec = { columnUnit: 'week' };
    const geom = getBendingGeometry(390, 780, { zoom: 2 }, calendar);
    const { ctx, log } = recordCanvas();
    const data = prepareWheelData(atoms, layers, geom.cellMs);

    const hitBoxes = renderGogLayers({
      ctx,
      data,
      layers,
      geom,
      centerTime: CENTER_TIME,
      centerColumnMs: startOfColumnUtc(CENTER_TIME, 'week'),
      halfColumns: 10,
    });

    dumpLog('renderGogLayers direkt', log);
    expect({
      draw: summarizeRecording(log),
      hitBoxes: hitBoxes.length,
    }).toMatchSnapshot();
  });
});

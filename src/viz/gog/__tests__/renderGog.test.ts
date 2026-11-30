import { describe, expect, it } from 'vitest';
import { Atom, GogLayer } from '../../../core/schema';
import { getBendingGeometry } from '../../projection';
import { renderGogLayers } from '../renderGog';
import { startOfColumnUtc } from '../time';
import { prepareWheelData } from '../wheelData';

const MS_DAY = 86_400_000;

function atom(
  id: string,
  stream: string,
  date: string,
  values: Record<string, number>
): Atom {
  return {
    id,
    stream,
    start: `${date}T08:00:00.000Z`,
    end: null,
    tz: 'Europe/Stockholm',
    values,
    tags: {},
    updated_at: `${date}T08:00:00.000Z`,
    deleted_at: null,
  };
}

const atoms = [
  atom('a1', 'A', '2026-06-01', { value: 2, lo: 1, hi: 3 }),
  atom('a2', 'A', '2026-06-02', { value: 4, lo: 2, hi: 5 }),
  atom('a3', 'A', '2026-06-08', { value: 10, lo: 8, hi: 12 }),
  atom('b1', 'B', '2026-06-01', { value: 5, lo: 4, hi: 6 }),
  atom('b2', 'B', '2026-06-03', { value: 7, lo: 6, hi: 8 }),
];

const centerTime = Date.UTC(2026, 5, 3, 12);
const centerColumnMs = startOfColumnUtc(centerTime, 'week');
const geom = getBendingGeometry(400, 800, { zoom: 1 });

const layers: GogLayer[] = [
  { id: 'line', mark: 'line', y: 'value', stream: 'A', yTrack: 0 },
  { id: 'bar', mark: 'bar', y: 'value', stream: 'A', yTrack: 1 },
  { id: 'box', mark: 'boxplot', y: 'value', stream: 'A', yTrack: 2 },
  { id: 'err', mark: 'errorbar', y: 'value', y1: 'lo', y2: 'hi', stream: 'A', yTrack: 3 },
  { id: 'band', mark: 'band', y: 'value', stream: 'A', yTrack: 4 },
  { id: 'heat', mark: 'heatmap', y: 'value', stream: 'A', yTrack: 5 },
  { id: 'step', mark: 'step', y: 'value', stream: 'A', yTrack: 6 },
  { id: 'text', mark: 'text', y: 'value', text: '{value}', stream: 'A', yTrack: 7 },
  { id: 'facet', mark: 'line', y: 'value', facet: 'stream', yTrack: 8 },
  { id: 'colors', mark: 'line', y: 'value', color: 'stream', yTrack: 10 },
];

function mockContext(): {
  ctx: CanvasRenderingContext2D;
  calls: () => number;
  clips: () => number;
} {
  let calls = 0;
  let clips = 0;
  const count = () => {
    calls += 1;
  };
  const ctx = {
    beginPath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    closePath: () => {},
    rect: () => {},
    roundRect: () => {},
    fillRect: () => {},
    quadraticCurveTo: () => {},
    stroke: count,
    fill: count,
    arc: () => {},
    clip: () => {
      clips += 1;
    },
    setLineDash: () => {},
    fillText: count,
    save: () => {},
    restore: () => {},
    globalAlpha: 1,
    lineWidth: 1,
  } as unknown as CanvasRenderingContext2D;
  return { ctx, calls: () => calls, clips: () => clips };
}

describe('renderGogLayers', () => {
  it('klipper ett band vid en färgtröskel', () => {
    const thresholdLayer: GogLayer = {
      id: 'temp',
      mark: 'band',
      y: 'value',
      y1: 'lo',
      y2: 'hi',
      stream: 'A',
      yTrack: 0,
      color: { type: 'threshold', domain: [3], range: ['#3b82f6', '#ef4444'] },
    };
    const data = prepareWheelData(atoms, [thresholdLayer], MS_DAY);
    const { ctx, clips } = mockContext();

    renderGogLayers({
      ctx,
      data,
      layers: [thresholdLayer],
      geom,
      centerTime,
      centerColumnMs,
      halfColumns: 4,
    });

    // En klippning per intervall (blått under tröskeln, rött över).
    expect(clips()).toBe(2);
  });

  it('ritar alla marktyper, facet och color-grupper', () => {
    const data = prepareWheelData(atoms, layers, MS_DAY);
    const { ctx, calls } = mockContext();

    const hitBoxes = renderGogLayers({
      ctx,
      data,
      layers,
      geom,
      centerTime,
      centerColumnMs,
      halfColumns: 4,
    });

    expect(calls()).toBeGreaterThan(0);
    expect(hitBoxes.length).toBeGreaterThan(0);
  });
});

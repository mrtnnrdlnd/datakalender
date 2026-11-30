import { describe, expect, it } from 'vitest';
import type { GogLayer } from '../../../core/schema';
import { getBendingGeometry, projectPoint } from '../../projection';
import { MARK_RENDERERS, MarkRenderContext, RenderPoint } from '../markRenderers';

const geom = getBendingGeometry(400, 800, { zoom: 1 });
const baseLayer: GogLayer = { id: 'l', mark: 'line', yTrack: 0 };

function draw(mark: GogLayer['mark']): number {
  let calls = 0;
  const ctx = {
    beginPath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    closePath: () => {},
    rect: () => {},
    roundRect: () => {},
    quadraticCurveTo: () => {},
    stroke: () => {
      calls += 1;
    },
    fill: () => {
      calls += 1;
    },
    arc: () => {},
    setLineDash: () => {},
    fillText: () => {
      calls += 1;
    },
    globalAlpha: 1,
    lineWidth: 1,
  } as unknown as CanvasRenderingContext2D;

  const first: RenderPoint = {
    x: 0,
    value: 1,
    yVal: 10,
    screen: projectPoint(0, 10, geom),
    samples: [1, 2, 3],
    lowerY: 4,
    upperY: 16,
    minY: 0,
    q1Y: 6,
    medianY: 10,
    q3Y: 14,
    maxY: 20,
    fillColor: '#facc15',
  };
  const second: RenderPoint = {
    ...first,
    x: 10,
    screen: projectPoint(10, 10, geom),
  };
  const points = mark === 'band' ? [first, second] : [first];

  const renderContext: MarkRenderContext = {
    ctx,
    geom,
    layer: { ...baseLayer, mark },
    points,
    values: [1],
    zeroY: 0,
    yScale: (value) => value,
    columnWidth: 10,
    plotThickness: 60,
    halfColumns: 3,
    bandInner: 0,
    bandOuter: 60,
  };

  MARK_RENDERERS[mark](renderContext);
  return calls;
}

describe('GoG-markrenderare', () => {
  it('ritar varje marktyp utan fel', () => {
    const marks: GogLayer['mark'][] = [
      'line',
      'area',
      'point',
      'interval',
      'rule',
      'bar',
      'boxplot',
      'errorbar',
      'band',
      'heatmap',
      'step',
      'text',
    ];
    for (const mark of marks) {
      expect(draw(mark)).toBeGreaterThan(0);
    }
  });
});

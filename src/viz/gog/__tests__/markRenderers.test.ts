import { describe, expect, it } from 'vitest';
import type { GogLayer } from '../../../core/schema';
import { getBendingGeometry, projectPoint } from '../../projection';
import { MARK_RENDERERS, MarkRenderContext } from '../markRenderers';

const geom = getBendingGeometry(400, 800, { zoom: 1 });
const baseLayer: GogLayer = { id: 'l', mark: 'line', yTrack: 0 };

function draw(mark: GogLayer['mark']): number {
  let calls = 0;
  const ctx = {
    beginPath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    closePath: () => {},
    stroke: () => {
      calls += 1;
    },
    fill: () => {
      calls += 1;
    },
    arc: () => {},
    setLineDash: () => {},
    fillText: () => {},
    globalAlpha: 1,
    lineWidth: 1,
  } as unknown as CanvasRenderingContext2D;

  const renderContext: MarkRenderContext = {
    ctx,
    geom,
    layer: { ...baseLayer, mark },
    points: [
      {
        x: 0,
        value: 1,
        yVal: 10,
        screen: projectPoint(0, 10, geom),
      },
    ],
    values: [1],
    zeroY: 0,
    yScale: (value) => value,
    columnWidth: 10,
    plotThickness: 60,
    halfColumns: 3,
  };

  MARK_RENDERERS[mark](renderContext);
  return calls;
}

describe('GoG-markrenderare', () => {
  it('ritar varje marktyp utan fel', () => {
    const marks: GogLayer['mark'][] = ['line', 'area', 'point', 'interval', 'rule'];
    for (const mark of marks) {
      expect(draw(mark)).toBeGreaterThan(0);
    }
  });
});

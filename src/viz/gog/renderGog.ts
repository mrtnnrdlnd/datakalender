import { scaleLinear } from 'd3-scale';
import type { GogLayer } from '../../core/schema';
import { BendingGeometry, projectPoint } from '../projection';
import type { WheelData } from './wheelData';
import { drawDataLabels, drawValueAxis } from './annotations';
import { MARK_RENDERERS, RenderPoint } from './markRenderers';
import { buildLayerSeries } from './series';
import type { RenderedHitBox } from './types';

export interface RenderGogOptions {
  ctx: CanvasRenderingContext2D;
  data: WheelData;
  layers: GogLayer[];
  geom: BendingGeometry;
  centerTime: number;
  centerColumnMs: number;
  halfColumns: number;
}

/**
 * Ritar alla GoG-spår i det yttre bandet. Varje marktyp har en egen renderer i
 * markRenderers.ts; den här funktionen sköter skalor, spårrader och träffytor.
 */
export function renderGogLayers(opts: RenderGogOptions): RenderedHitBox[] {
  const { ctx, data, layers, geom, centerTime, centerColumnMs, halfColumns } = opts;
  const { calThickness, plotThickness, columnWidth } = geom;
  const hitBoxes: RenderedHitBox[] = [];

  const trackCount = Math.max(
    1,
    ...layers.map((layer) => Math.max(0, Math.floor(layer.yTrack ?? 0)) + 1)
  );
  const trackHeight = plotThickness / trackCount;
  // Marginalen krymper när bandet delas i många spår, så att raden alltid får plats.
  const trackMargin = Math.min(6, trackHeight * 0.18);

  // Vid extremt täta kolumner (t.ex. timläget i årsöversikt) samplas serien i
  // stället för att skapa tusentals punkter varje frame.
  const maxSeriesPoints = 1200;
  const stride = Math.max(1, Math.ceil((halfColumns * 2) / maxSeriesPoints));

  for (const layer of layers) {
    const aggregate = layer.aggregate ?? 'sum';
    const trackIndex = Math.max(0, Math.floor(layer.yTrack ?? 0));
    const bandInner = calThickness + trackIndex * trackHeight + trackMargin;
    const bandOuter = calThickness + (trackIndex + 1) * trackHeight - trackMargin;

    const series = buildLayerSeries(layer, {
      data,
      centerTime,
      centerColumnMs,
      columnMs: geom.columnMs,
      cellMs: geom.cellMs,
      rings: geom.rings,
      columnWidth,
      halfColumns,
      stride,
    });
    const values = series.map((point) => point.value);
    // reduce i stället för spread: "none" kan ge tiotusentals punkter.
    const valueMin = values.reduce((min, value) => Math.min(min, value), 0);
    const valueMax = values.reduce((max, value) => Math.max(max, value), 1);
    const rawMin = layer.yMin ?? valueMin;
    const rawMax = layer.yMax ?? valueMax;
    const domainMin = Math.min(rawMin, rawMax);
    const domainMax = Math.max(rawMin, rawMax) > domainMin ? Math.max(rawMin, rawMax) : domainMin + 1;

    const yScale = scaleLinear().domain([domainMin, domainMax]).range([bandInner, bandOuter]);
    const zeroY = yScale(Math.min(Math.max(0, domainMin), domainMax));
    const points: RenderPoint[] = series
      .filter((point) => (aggregate === 'none' ? true : point.value !== 0))
      .map((point) => ({
        ...point,
        yVal: yScale(point.value),
        screen: projectPoint(point.x, yScale(point.value), geom),
      }));

    if (points.length === 0) continue;

    const color = layer.color ?? '#facc15';
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';

    MARK_RENDERERS[layer.mark]({
      ctx,
      geom,
      layer,
      points,
      values,
      zeroY,
      yScale,
      columnWidth,
      plotThickness,
      halfColumns,
    });

    drawDataLabels(ctx, geom, points, layer);
    drawValueAxis(ctx, geom, yScale, domainMin, domainMax, layer);

    for (const pt of points) {
      if (pt.primaryAtom) {
        hitBoxes.push({
          atom: pt.primaryAtom,
          x0: pt.x - columnWidth * 0.45,
          x1: pt.x + columnWidth * 0.45,
          y0: pt.yVal - Math.max(4, Math.min(10, plotThickness * 0.06)),
          y1: pt.yVal + Math.max(4, Math.min(10, plotThickness * 0.06)),
        });
      }
    }

    ctx.restore();
  }

  return hitBoxes;
}

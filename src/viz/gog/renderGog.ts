import { scaleLinear } from 'd3-scale';
import type { GogLayer } from '../../core/schema';
import { BendingGeometry, projectPoint, viewCenterX } from '../projection';
import type { WheelData } from './wheelData';
import { drawDataLabels, drawValueAxis } from './annotations';
import { colorChannelOf, colorScaleOf, isColorLiteral, literalColorOf } from './channels';
import {
  clipToColorInterval,
  colorForValue,
  colorGradient,
  colorIntervalLabel,
  colorIntervals,
  colorScaleStops,
  linearColorDomain,
} from './colorScale';
import { drawLegends, LegendSpec } from './legends';
import { MARK_RENDERERS, RenderPoint } from './markRenderers';
import { buildPlotSeries, PlotDatum, PlotFacet } from './plotSeries';
import type { RenderedHitBox } from './types';

export interface RenderGogOptions {
  ctx: CanvasRenderingContext2D;
  data: WheelData;
  layers: GogLayer[];
  geom: BendingGeometry;
  centerTime: number;
  centerColumnMs: number;
  /** Tiden i vyens mitt (skild från centerTime när kameran panorerar). */
  viewCenterTime?: number;
  halfColumns: number;
  /** Samla legenderna i stället för att rita dem, så de kan ritas oroterade. */
  legendSink?: LegendSpec[];
}

interface LayerData {
  layer: GogLayer;
  facets: PlotFacet[];
  domain: [number, number];
  colorDomain: [number, number];
}

interface Track {
  data: LayerData;
  facetIndex: number;
  trackIndex: number;
}

const RANGE_MARKS = new Set<GogLayer['mark']>(['errorbar', 'band']);
const SAMPLE_MARKS = new Set<GogLayer['mark']>(['boxplot']);
// Marks där en nollkolumn är meningsfull (tom stapel/ruta) i stället för en lucka.
const KEEP_ZERO_MARKS = new Set<GogLayer['mark']>([
  'bar',
  'boxplot',
  'errorbar',
  'band',
  'heatmap',
]);

function extent(values: number[]): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (const value of values) {
    if (!Number.isFinite(value)) continue;
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return Number.isFinite(min) ? [min, max] : [0, 1];
}

function domainFor(layer: GogLayer, facets: PlotFacet[]): [number, number] {
  const values: number[] = [];
  const ranged = RANGE_MARKS.has(layer.mark);
  const sampled = SAMPLE_MARKS.has(layer.mark);

  for (const facet of facets) {
    for (const group of facet.groups) {
      for (const point of group.points) {
        if (sampled) {
          if (point.samples.length > 0) values.push(...point.samples);
          else values.push(point.value);
        } else if (ranged && point.lower !== undefined && point.upper !== undefined) {
          values.push(point.lower, point.upper);
        } else {
          values.push(point.value);
        }
      }
    }
  }

  let [min, max] = extent(values);
  if (!ranged && !sampled) {
    min = Math.min(min, 0);
    max = Math.max(max, 1);
  }
  const rawMin = layer.yMin ?? min;
  const rawMax = layer.yMax ?? max;
  const low = Math.min(rawMin, rawMax);
  const high = Math.max(rawMin, rawMax) > low ? Math.max(rawMin, rawMax) : low + 1;
  return [low, high];
}

function colorDomainFor(layer: GogLayer, facets: PlotFacet[]): [number, number] {
  if (literalColorOf(layer.color)) return [0, 1];
  const values: number[] = [];
  for (const facet of facets) {
    for (const group of facet.groups) {
      for (const point of group.points) {
        values.push(point.colorValue ?? point.value);
      }
    }
  }
  const [min, max] = extent(values);
  return max > min ? [min, max] : [min, min + 1];
}

/** Neutral mörkgrå → varm gul, utan blå nyans. */
function heatColor(value: number, domain: [number, number]): string {
  const t = Math.max(
    0,
    Math.min(1, domain[1] > domain[0] ? (value - domain[0]) / (domain[1] - domain[0]) : 0.5)
  );
  const mix = (a: number, b: number) => Math.round(a + (b - a) * t);
  return `rgb(${mix(24, 250)}, ${mix(24, 204)}, ${mix(27, 21)})`;
}

function quantile(samples: number[], p: number): number {
  if (samples.length === 0) return NaN;
  const sorted = [...samples].sort((a, b) => a - b);
  const pos = (sorted.length - 1) * p;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function renderPoints(
  datum: PlotDatum[],
  layer: GogLayer,
  yScale: (value: number) => number,
  geom: BendingGeometry,
  colorDomain: [number, number]
): RenderPoint[] {
  const sampled = SAMPLE_MARKS.has(layer.mark);
  const literal = literalColorOf(layer.color);
  const scale = colorScaleOf(layer.color);
  return datum.map((point) => {
    const yVal = yScale(point.value);
    const renderPoint: RenderPoint = {
      x: point.x,
      value: point.value,
      yVal,
      screen: projectPoint(point.x, yVal, geom),
      samples: point.samples,
      lowerY: point.lower !== undefined ? yScale(point.lower) : undefined,
      upperY: point.upper !== undefined ? yScale(point.upper) : undefined,
      textValue: point.textValue,
      primaryAtom: point.primaryAtom,
      fillColor:
        layer.mark === 'heatmap'
          ? literal ??
            (scale
              ? colorForValue(point.colorValue ?? point.value, scale, colorDomain)
              : heatColor(point.colorValue ?? point.value, colorDomain))
          : undefined,
    };

    if (sampled && point.samples.length > 0) {
      renderPoint.minY = yScale(quantile(point.samples, 0));
      renderPoint.q1Y = yScale(quantile(point.samples, 0.25));
      renderPoint.medianY = yScale(quantile(point.samples, 0.5));
      renderPoint.q3Y = yScale(quantile(point.samples, 0.75));
      renderPoint.maxY = yScale(quantile(point.samples, 1));
    }

    return renderPoint;
  });
}

/**
 * Ritar alla GoG-spår i det yttre bandet. `facet` ger en rad per grupp,
 * `color` ger flera serier i samma rad och varje marktyp har en egen renderer
 * i markRenderers.ts.
 */
export function renderGogLayers(opts: RenderGogOptions): RenderedHitBox[] {
  const { ctx, data, layers, geom, centerTime, centerColumnMs, halfColumns } = opts;
  const { calThickness, plotThickness, columnWidth } = geom;
  const viewCenter = viewCenterX(geom);
  const viewCenterTime =
    opts.viewCenterTime ?? centerTime + (viewCenter / columnWidth) * geom.columnMs;
  const hitBoxes: RenderedHitBox[] = [];

  const maxSeriesPoints = 1200;
  const stride = Math.max(1, Math.ceil((halfColumns * 2) / maxSeriesPoints));

  const layerData: LayerData[] = [];
  for (const layer of layers) {
    const facets = buildPlotSeries(layer, {
      data,
      centerTime,
      centerColumnMs,
      viewCenterTime,
      columnMs: geom.columnMs,
      cellMs: geom.cellMs,
      rings: geom.rings,
      columnWidth,
      halfColumns,
      stride,
    });
    if (facets.length === 0) continue;
    layerData.push({
      layer,
      facets,
      domain: domainFor(layer, facets),
      colorDomain: colorDomainFor(layer, facets),
    });
  }

  const tracks: Track[] = [];
  let maxTrack = -1;
  for (const entry of layerData) {
    const base = Math.max(0, Math.floor(entry.layer.yTrack ?? 0));
    entry.facets.forEach((_, facetIndex) => {
      const trackIndex = entry.layer.facet ? base + facetIndex : base;
      tracks.push({ data: entry, facetIndex, trackIndex });
      maxTrack = Math.max(maxTrack, trackIndex);
    });
  }

  const trackCount = Math.max(1, maxTrack + 1);
  const trackHeight = plotThickness / trackCount;
  // Marginalen krymper när bandet delas i många spår, så att raden alltid får plats.
  const trackMargin = Math.min(6, trackHeight * 0.18);

  // Flera spår på samma rad får varsin axel, förskjuten i sidled, så att deras
  // siffror inte ritar över varandra.
  const axisSlots = new Map<number, Map<string, number>>();
  for (const track of tracks) {
    let slots = axisSlots.get(track.trackIndex);
    if (!slots) {
      slots = new Map();
      axisSlots.set(track.trackIndex, slots);
    }
    if (!slots.has(track.data.layer.id)) slots.set(track.data.layer.id, slots.size);
  }
  const axisSpacing = Math.max(30, columnWidth * 1.8);

  const axisDrawn = new Set<string>();
  for (const track of tracks) {
    const { layer, facets, domain, colorDomain } = track.data;
    const facet = facets[track.facetIndex];
    const bandInner = calThickness + track.trackIndex * trackHeight + trackMargin;
    const bandOuter = calThickness + (track.trackIndex + 1) * trackHeight - trackMargin;
    const yScale = scaleLinear().domain(domain).range([bandInner, bandOuter]);
    const zeroY = yScale(Math.min(Math.max(0, domain[0]), domain[1]));

    // Liten radetikett så att facet-grupperna går att skilja åt.
    if (layer.facet && facet.key) {
      const labelPos = projectPoint(
        viewCenter - halfColumns * columnWidth + 8,
        bandOuter - 4,
        geom
      );
      if (
        labelPos.sx > -40 &&
        labelPos.sx < geom.width + 40 &&
        labelPos.sy > -20 &&
        labelPos.sy < geom.height + 20
      ) {
        ctx.save();
        ctx.fillStyle = 'rgba(161, 161, 170, 0.9)';
        ctx.font = '600 9px ui-sans-serif, system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText(facet.key.slice(0, 18), labelPos.sx, labelPos.sy);
        ctx.restore();
      }
    }

    const colorScale = colorScaleOf(layer.color);
    for (const group of facet.groups) {
      const datum =
        layer.aggregate === 'none' || KEEP_ZERO_MARKS.has(layer.mark) || layer.transform
          ? group.points
          : group.points.filter((point) => point.value !== 0);
      const points = renderPoints(datum, layer, yScale, geom, colorDomain);
      if (points.length === 0) continue;

      const markContext = {
        ctx,
        geom,
        layer,
        points,
        values: group.points.map((point) => point.value),
        zeroY,
        yScale,
        columnWidth,
        plotThickness,
        halfColumns,
        bandInner,
        bandOuter,
      };

      ctx.save();
      ctx.lineWidth = 2;
      ctx.lineJoin = 'round';

      if (colorScale && layer.mark !== 'heatmap' && colorScale.type === 'threshold') {
        // Klipp marken vid tröskeln i stället för att dela upp datan i flera serier.
        const span = halfColumns * columnWidth + columnWidth * 2;
        for (const interval of colorIntervals(colorScale)) {
          ctx.save();
          clipToColorInterval(ctx, geom, yScale, interval, span);
          ctx.strokeStyle = interval.color;
          ctx.fillStyle = interval.color;
          MARK_RENDERERS[layer.mark](markContext);
          ctx.restore();
        }
      } else if (colorScale && layer.mark !== 'heatmap' && colorScale.type === 'linear') {
        const paint = colorGradient(ctx, geom, yScale, colorScale, domain);
        ctx.strokeStyle = paint;
        ctx.fillStyle = paint;
        MARK_RENDERERS[layer.mark](markContext);
      } else {
        ctx.strokeStyle = group.color;
        ctx.fillStyle = group.color;
        MARK_RENDERERS[layer.mark](markContext);
      }

      if (layer.mark !== 'text') drawDataLabels(ctx, geom, points, layer);
      if (layer.mark !== 'heatmap' && !axisDrawn.has(layer.id)) {
        const slot = axisSlots.get(track.trackIndex)?.get(layer.id) ?? 0;
        drawValueAxis(ctx, geom, yScale, domain[0], domain[1], layer, slot * axisSpacing);
        axisDrawn.add(layer.id);
      }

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
  }

  const legends: LegendSpec[] = [];
  for (const entry of layerData) {
    const layer = entry.layer;
    const scale = colorScaleOf(layer.color);
    if (scale) {
      if (scale.type === 'threshold') {
        legends.push({
          kind: 'swatch',
          title: layer.id,
          entries: colorIntervals(scale).map((interval) => ({
            label: colorIntervalLabel(interval, layer.unit, layer.labelDecimals ?? 1),
            color: interval.color,
          })),
        });
      } else {
        const [min, max] = linearColorDomain(scale, entry.colorDomain);
        legends.push({
          kind: 'heat',
          title: layer.id,
          min,
          max,
          unit: layer.unit,
          colors: colorScaleStops(scale),
        });
      }
      continue;
    }

    if (layer.mark === 'heatmap' && !literalColorOf(layer.color)) {
      const [min, max] = entry.colorDomain;
      legends.push({
        kind: 'heat',
        title: layer.id,
        min,
        max,
        unit: layer.unit,
        colors: [0, 0.25, 0.5, 0.75, 1].map((t) =>
          heatColor(min + t * (max - min), entry.colorDomain)
        ),
      });
      continue;
    }

    const colorChannel = colorChannelOf(layer.color);
    const isCategoricalChannel =
      !!colorChannel &&
      !isColorLiteral(colorChannel) &&
      (colorChannel === 'stream' || colorChannel.startsWith('tags.'));
    if (!isCategoricalChannel) continue;

    const entries = new Map<string, string>();
    for (const facet of entry.facets) {
      for (const group of facet.groups) {
        if (group.key) entries.set(group.key, group.color);
      }
    }
    if (entries.size > 1) {
      legends.push({
        kind: 'swatch',
        title: layer.id,
        entries: [...entries].map(([label, color]) => ({ label, color })),
      });
    }
  }

  const rowLayers = new Map<number, { id: string; color: string }[]>();
  for (const track of tracks) {
    const layer = track.data.layer;
    const colorChannel = colorChannelOf(layer.color);
    const hasColorChannel =
      !!colorChannel &&
      !isColorLiteral(colorChannel) &&
      (colorChannel === 'stream' || colorChannel.startsWith('tags.'));
    if (hasColorChannel || layer.facet || colorScaleOf(layer.color)) continue;

    const list = rowLayers.get(track.trackIndex) ?? [];
    if (!list.some((entry) => entry.id === layer.id)) {
      const color =
        track.data.facets[0]?.groups[0]?.color ?? literalColorOf(layer.color) ?? '#facc15';
      list.push({ id: layer.id, color });
    }
    rowLayers.set(track.trackIndex, list);
  }
  for (const [trackIndex, entries] of rowLayers) {
    if (entries.length > 1) {
      legends.push({
        kind: 'swatch',
        title: `Rad ${trackIndex}`,
        entries: entries.map(({ id, color }) => ({ label: id, color })),
      });
    }
  }

  if (opts.legendSink) opts.legendSink.push(...legends);
  else drawLegends(ctx, legends);

  return hitBoxes;
}

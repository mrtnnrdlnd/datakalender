import type { GogTrendTransform } from '../../../domain';
import { MS_PER_DAY } from '../../../core/datetime';
import { metricField } from '../channels';
import { parseDurationMs } from '../response';
import { createTrendFit, trendPoints } from '../trend';
import type { GogTransformPlugin, PlotDatum } from './types';

export const trendTransformPlugin: GogTransformPlugin<GogTrendTransform> = {
  type: 'trend',
  buildPoints(layer, atoms, ctx, transform): PlotDatum[] {
    const viewCenter = ctx.viewCenterTime ?? ctx.centerTime;
    const start = viewCenter - ctx.halfColumns * ctx.columnMs;
    const end = viewCenter + ctx.halfColumns * ctx.columnMs;

    const marginMs =
      transform.method === 'movingAverage'
        ? (parseDurationMs(transform.window ?? '7d') ?? 7 * MS_PER_DAY)
        : 0;
    const points = trendPoints(atoms, metricField(layer), start - marginMs, end + marginMs);
    if (points.length === 0) return [];

    const fit = createTrendFit(points, transform);
    if (!fit) return [];

    const fitStart = Math.max(start, points[0].x);
    const fitEnd = Math.min(end, points[points.length - 1].x);
    if (fitEnd <= fitStart) return [];

    const visibleWidth = ctx.halfColumns * ctx.columnWidth * 2;
    const steps = Math.max(2, Math.min(400, Math.round(visibleWidth / 3)));

    const result: PlotDatum[] = [];
    for (let i = 0; i <= steps; i++) {
      const time = fitStart + ((fitEnd - fitStart) * i) / steps;
      const value = fit(time);
      if (!Number.isFinite(value)) continue;
      result.push({
        x: ((time - ctx.centerTime) / ctx.columnMs) * ctx.columnWidth,
        value,
        samples: [],
      });
    }
    return result;
  },
};

import type { Atom, GogResponseTransform } from '../../../domain';
import { metricField } from '../channels';
import {
  createResponseModel,
  responseAt,
  responseDoses,
  responsePeakTimeMs,
  type ResponseDose,
} from '../response';
import type { GogTransformPlugin, PlotDatum } from './types';

// Cacha extraherade doser per (atoms-referens, metric) så att panorering inte parsar om alla atomer.
const doseCache = new WeakMap<Atom[], Map<string, ResponseDose[]>>();

function cachedDoses(atoms: Atom[], metric: string | undefined): ResponseDose[] {
  const key = metric ?? '';
  let byMetric = doseCache.get(atoms);
  if (!byMetric) {
    byMetric = new Map();
    doseCache.set(atoms, byMetric);
  }
  const hit = byMetric.get(key);
  if (hit) return hit;
  const doses = responseDoses(atoms, metric);
  byMetric.set(key, doses);
  return doses;
}

export const responseTransformPlugin: GogTransformPlugin<GogResponseTransform> = {
  type: 'response',
  buildPoints(layer, atoms, ctx, transform): PlotDatum[] {
    const doses = cachedDoses(atoms, metricField(layer));
    const model = createResponseModel(transform);
    const viewCenter = ctx.viewCenterTime ?? ctx.centerTime;
    const start = viewCenter - ctx.halfColumns * ctx.columnMs;
    const end = viewCenter + ctx.halfColumns * ctx.columnMs;
    const visibleWidth = ctx.halfColumns * ctx.columnWidth * 2;

    const fastestHalfLife = Math.min(
      model.halfLifeMs,
      model.absorptionHalfLifeMs ?? model.halfLifeMs
    );
    const pixelSteps = Math.round(visibleWidth / 3);
    const modelSteps = Math.ceil((end - start) / (fastestHalfLife / 8));
    const steps = Math.max(48, Math.min(1200, Math.max(pixelSteps, modelSteps)));

    const times = new Set<number>();
    for (let i = 0; i <= steps; i++) {
      times.add(start + ((end - start) * i) / steps);
    }

    const peak = responsePeakTimeMs(model);
    for (const dose of doses) {
      if (dose.time < start || dose.time > end) continue;
      times.add(dose.time);
      if (peak !== undefined && dose.time + peak <= end) {
        times.add(dose.time + peak);
      }
    }

    return [...times]
      .sort((a, b) => a - b)
      .map((time) => ({
        x: ((time - ctx.centerTime) / ctx.columnMs) * ctx.columnWidth,
        value: responseAt(time, doses, model),
        samples: [],
      }));
  },
};

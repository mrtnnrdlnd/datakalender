import type { GogTransform } from '../../../domain';
import { createPluginRegistry, type PluginRegistry } from '../../../plugins/registry';
import { responseTransformPlugin } from './responseTransform';
import { trendTransformPlugin } from './trendTransform';
import type { GogTransformPlugin } from './types';

export type { GogTransformPlugin, PlotDatum, PlotSeriesContext } from './types';
export type GogTransformRegistry = PluginRegistry<GogTransform['type'], GogTransformPlugin>;

export function createDefaultTransformRegistry(): GogTransformRegistry {
  return createPluginRegistry<GogTransform['type'], GogTransformPlugin>('gog-transforms')
    .register(responseTransformPlugin.type, responseTransformPlugin as GogTransformPlugin)
    .register(trendTransformPlugin.type, trendTransformPlugin as GogTransformPlugin);
}

export const defaultTransformRegistry = createDefaultTransformRegistry();

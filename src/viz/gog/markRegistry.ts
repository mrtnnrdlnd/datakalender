import type { GogMark } from '../../domain';
import { createPluginRegistry, type PluginRegistry } from '../../plugins/registry';
import { MARK_RENDERERS, type MarkRenderer } from './markRenderers';

/**
 * Kontrakt för en GoG-markplugin. Samlar renderare och domänmetadata på ett ställe så att
 * `renderGog.ts` slipper hårdkodade specialfall för nya marktyper.
 */
export interface GogMarkPlugin {
  readonly mark: GogMark;
  readonly render: MarkRenderer;
  /** Använder undre/övre intervall (y1/y2 eller kolumnens min/max) för y-skalans domän. */
  readonly isRange?: boolean;
  /** Använder råa samples i kolumnen (kvantiler som boxplot). */
  readonly isSampled?: boolean;
  /** Behåller nollkolumner som meningsfulla punkter i stället för luckor. */
  readonly keepZero?: boolean;
  /** Färgas per värde i cellen och saknar egen värdeaxel. */
  readonly isHeatmap?: boolean;
  /** Ritar egen text och ska inte få automatiska datalabels ovanpå. */
  readonly isText?: boolean;
}

export type GogMarkRegistry = PluginRegistry<GogMark, GogMarkPlugin>;

const BUILTIN_MARKS: GogMarkPlugin[] = [
  { mark: 'line', render: MARK_RENDERERS.line },
  { mark: 'area', render: MARK_RENDERERS.area },
  { mark: 'step', render: MARK_RENDERERS.step },
  { mark: 'point', render: MARK_RENDERERS.point },
  { mark: 'interval', render: MARK_RENDERERS.interval },
  { mark: 'rule', render: MARK_RENDERERS.rule },
  { mark: 'bar', render: MARK_RENDERERS.bar, keepZero: true },
  { mark: 'boxplot', render: MARK_RENDERERS.boxplot, isSampled: true, keepZero: true },
  { mark: 'errorbar', render: MARK_RENDERERS.errorbar, isRange: true, keepZero: true },
  { mark: 'band', render: MARK_RENDERERS.band, isRange: true, keepZero: true },
  { mark: 'heatmap', render: MARK_RENDERERS.heatmap, keepZero: true, isHeatmap: true },
  { mark: 'text', render: MARK_RENDERERS.text, isText: true },
];

export function createDefaultMarkRegistry(): GogMarkRegistry {
  const registry = createPluginRegistry<GogMark, GogMarkPlugin>('gog-marks');
  for (const plugin of BUILTIN_MARKS) {
    registry.register(plugin.mark, plugin);
  }
  return registry;
}

export const defaultMarkRegistry = createDefaultMarkRegistry();

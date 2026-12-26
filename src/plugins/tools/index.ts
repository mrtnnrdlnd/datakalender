import { createPluginRegistry, type PluginRegistry } from '../registry';
import type { ConnectorRegistry } from '../connectors';
import {
  deleteConnectionTool,
  listConnectionsTool,
  runConnectionTool,
  saveConnectionTool,
} from './connectionTools';
import { deleteDemoDataTool } from './demoTool';
import { fetchUrlTool } from './externalDataTool';
import { mutateAtomsTool } from './mutateAtomsTool';
import { querySqlTool } from './sqlTool';
import type { AgentToolPlugin } from './types';
import { createViewTool, setViewTool, switchViewTool } from './viewTools';

export type { AgentToolContext, AgentToolPlugin, ConnectionRunSummary } from './types';
export type AgentToolRegistry = PluginRegistry<string, AgentToolPlugin>;

export function createDefaultToolRegistry(): AgentToolRegistry {
  const registry = createPluginRegistry<string, AgentToolPlugin>('agent-tools');
  const builtins: AgentToolPlugin[] = [
    querySqlTool,
    mutateAtomsTool,
    setViewTool,
    switchViewTool,
    createViewTool,
    fetchUrlTool,
    saveConnectionTool,
    listConnectionsTool,
    runConnectionTool,
    deleteConnectionTool,
    deleteDemoDataTool,
  ];
  for (const plugin of builtins) {
    registry.register(plugin.name, plugin);
  }
  return registry;
}

export const defaultToolRegistry = createDefaultToolRegistry();

/**
 * Sätter ihop agentens systemprompt utifrån aktiv vy + registrerade verktygs- och
 * kopplingsplugins, så prompten alltid hålls synkad med registrerade plugins.
 */
export function composeSystemPrompt(options: {
  nowIso: string;
  localTz: string;
  viewLines: string[];
  toolRegistry: AgentToolRegistry;
  connectorRegistry: ConnectorRegistry;
}): string {
  const { nowIso, localTz, viewLines, toolRegistry, connectorRegistry } = options;

  const toolRules = toolRegistry.list().flatMap((plugin) => plugin.promptRules ?? []);
  const connectorGuides = connectorRegistry
    .list()
    .map((connector) => `- Kopplingstyp ${connector.promptGuide}`);

  return [
    'Du är en analytisk kalender- och dataagent.',
    `Aktuell tid (UTC): ${nowIso}. Användarens tidszon: ${localTz}.`,
    ...viewLines,
    'Databasvyer i DuckDB:',
    '- active_atoms(id, stream, start, "end", tz, values, tags, note)',
    '- metrics_long(id, stream, start, "end", tz, tags, metric, value)',
    '- daily_slices(id, stream, tz, tags, metric, local_date, sliced_value) -- använd denna för dygns-/vecko-/månadsaggregeringar.',
    'Regler:',
    ...toolRules.map((rule, index) => `${index + 1}. ${rule}`),
    ...(connectorGuides.length > 0 ? ['Tillgängliga datakopplingstyper:', ...connectorGuides] : []),
  ].join('\n');
}

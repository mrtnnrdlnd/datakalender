import type { AppConfig, CalendarSpec, GogLayer, ViewSpec } from '../domain';
import type {
  ConfigStorePort,
  HttpClientPort,
  LlmMessage,
  LlmRunnerPort,
  LlmTurnResult,
} from '../ports';
import type { ConnectorRegistry } from '../plugins/connectors';
import {
  composeSystemPrompt,
  type AgentToolContext,
  type AgentToolRegistry,
} from '../plugins/tools';
import { describeViewForPrompt } from '../core/viewContext';
import type { AtomService } from './atomService';
import type { ConnectionService } from './connectionService';
import type { SyncService } from './syncService';

/** Den aktiva vyns kontext, så att agenten vet vad användaren tittar på. */
export interface AgentViewContext {
  name: string;
  streams: string[];
  layers: GogLayer[];
  calendar: CalendarSpec;
  zoom: number;
  centerTime: number;
  focusStart?: string;
  focusEnd?: string;
}

export interface AgentTurnOptions {
  view?: AgentViewContext;
  viewNames?: string[];
  onDataChanged?: () => Promise<void>;
  onViewChange?: (spec: ViewSpec) => void;
  /** Returnerar false när ingen vy har det namnet. */
  onSwitchView?: (name: string) => boolean;
  /** Skapar en vy som ärver den aktiva vyns data och gör den aktiv. */
  onCreateView?: (name: string) => void;
}

export interface AgentServiceDeps {
  configStore: ConfigStorePort;
  http: HttpClientPort;
  llmRunner: LlmRunnerPort;
  atomService: AtomService;
  connectionService: ConnectionService;
  syncService: SyncService;
  toolRegistry: AgentToolRegistry;
  connectorRegistry: ConnectorRegistry;
}

export interface AgentService {
  runTurn(messages: LlmMessage[], options?: AgentTurnOptions): Promise<LlmTurnResult>;
}

/**
 * Tunn orkestrator för kalender-agenten: samlar vykontext, bygger systemprompt dynamiskt
 * från registrerade plugins och delegerar körningen till `LlmRunnerPort`.
 */
export function createAgentService(deps: AgentServiceDeps): AgentService {
  return {
    async runTurn(messages: LlmMessage[], options: AgentTurnOptions = {}): Promise<LlmTurnResult> {
      const { view, viewNames = [], onDataChanged, onViewChange, onSwitchView, onCreateView } =
        options;
      const cfg: AppConfig | undefined = await deps.configStore.getConfig();
      if (!cfg?.apiKey) throw new Error('API-nyckel saknas i inställningarna.');

      const localTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Stockholm';
      const nowIso = new Date().toISOString();

      const viewLines = view ? describeViewForPrompt(view, view.zoom) : [];
      if (viewNames.length > 0) {
        viewLines.push(`Sparade vyer: ${viewNames.join(', ')}.`);
      }

      const systemPrompt = composeSystemPrompt({
        nowIso,
        localTz,
        viewLines,
        toolRegistry: deps.toolRegistry,
        connectorRegistry: deps.connectorRegistry,
      });

      const toolContext: AgentToolContext = {
        config: cfg,
        connectorRegistry: deps.connectorRegistry,
        http: deps.http,
        querySql: deps.atomService.querySql,
        appendAtoms: deps.atomService.appendAtoms,
        syncRemote: deps.syncService.sync,
        demoAtomCount: deps.atomService.demoAtomCount,
        deleteDemoAtoms: deps.atomService.deleteDemoAtoms,
        listConnections: deps.connectionService.list,
        upsertConnection: deps.connectionService.upsert,
        runConnection: deps.connectionService.run,
        deleteConnection: deps.connectionService.delete,
        onDataChanged,
        onViewChange,
        onSwitchView,
        onCreateView,
      };

      const tools = deps.toolRegistry.list().map((plugin) => ({
        name: plugin.name,
        description: plugin.description,
        parameters: plugin.parameters,
        execute: (input: unknown) => plugin.execute(input, toolContext),
      }));

      return deps.llmRunner.runTurn({
        config: cfg,
        systemPrompt,
        messages,
        tools,
      });
    },
  };
}

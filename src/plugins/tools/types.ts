import type { z } from 'zod';
import type {
  AppConfig,
  Atom,
  DataConnection,
  SaveConnectionInput,
  ViewSpec,
} from '../../domain';
import type { HttpClientPort, SyncResult } from '../../ports';
import type { ConnectorRegistry } from '../connectors';

export interface ConnectionRunSummary {
  ok: boolean;
  id: string;
  count?: number;
  removed?: number;
  message?: string;
}

/** Kapaciteter som kärnan exponerar till agentverktyg — inga direkta adaptrar eller globaler. */
export interface AgentToolContext {
  config: AppConfig;
  connectorRegistry: ConnectorRegistry;
  http: HttpClientPort;
  querySql: <T = Record<string, unknown>>(sql: string) => Promise<T[]>;
  appendAtoms: (atoms: Atom[]) => Promise<string[]>;
  syncRemote: (commitMessage?: string) => Promise<SyncResult>;
  demoAtomCount: () => Promise<number>;
  deleteDemoAtoms: () => Promise<number>;
  listConnections: () => Promise<DataConnection[]>;
  upsertConnection: (input: SaveConnectionInput) => Promise<DataConnection>;
  runConnection: (connection: DataConnection, limit?: number) => Promise<ConnectionRunSummary>;
  deleteConnection: (id: string) => Promise<boolean>;
  onDataChanged?: () => Promise<void>;
  onViewChange?: (spec: ViewSpec) => void;
  onSwitchView?: (name: string) => boolean;
  onCreateView?: (name: string) => void;
}

/**
 * Kontrakt för en självständig agentverktygs-plugin.
 * Äger sitt namn, Zod-schema, sin exekvering och sina prompt-regler på ett ställe.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export interface AgentToolPlugin<TParams = any> {
  readonly name: string;
  readonly description: string;
  readonly parameters: z.ZodType<TParams, z.ZodTypeDef, unknown>;
  /** Regler och exempel som läggs in i agentens systemprompt när verktyget är registrerat. */
  readonly promptRules?: string[];
  execute(input: TParams, ctx: AgentToolContext): Promise<unknown>;
}

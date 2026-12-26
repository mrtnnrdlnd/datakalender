import type {
  ConfigStorePort,
  ConnectionStorePort,
  HttpClientPort,
  LlmRunnerPort,
  LockPort,
  PartitionStoragePort,
  QueryEnginePort,
  SyncPort,
} from '../ports';
import type { ConnectorRegistry } from '../plugins/connectors';
import type { ProviderRegistry } from '../plugins/providers';
import type { AgentToolRegistry } from '../plugins/tools';
import { createAgentService, type AgentService } from './agentService';
import { createAtomService, type AtomService } from './atomService';
import { createConfigService, type ConfigService } from './configService';
import { createConnectionService, type ConnectionService } from './connectionService';
import { createSyncService, type SyncService } from './syncService';

export interface AppKernelDeps {
  storage: PartitionStoragePort;
  queryEngine: QueryEnginePort;
  syncPort: SyncPort;
  configStore: ConfigStorePort;
  connectionStore: ConnectionStorePort;
  http: HttpClientPort;
  lock: LockPort;
  llmRunner: LlmRunnerPort;
  connectorRegistry: ConnectorRegistry;
  providerRegistry: ProviderRegistry;
  toolRegistry: AgentToolRegistry;
}

/**
 * Applikationskärnan: sammanställer alla use cases och plugin-register med ren
 * dependency injection. UI och tillståndslager pratar enbart med den här fasaden.
 */
export interface AppKernel {
  readonly atoms: AtomService;
  readonly sync: SyncService;
  readonly connections: ConnectionService;
  readonly agent: AgentService;
  readonly config: ConfigService;
  readonly plugins: {
    readonly connectors: ConnectorRegistry;
    readonly providers: ProviderRegistry;
    readonly tools: AgentToolRegistry;
  };
}

export function createAppKernel(deps: AppKernelDeps): AppKernel {
  const atoms = createAtomService({
    storage: deps.storage,
    queryEngine: deps.queryEngine,
  });

  const sync = createSyncService({
    syncPort: deps.syncPort,
    queryEngine: deps.queryEngine,
  });

  const connections = createConnectionService({
    connectionStore: deps.connectionStore,
    storage: deps.storage,
    queryEngine: deps.queryEngine,
    http: deps.http,
    lock: deps.lock,
    connectorRegistry: deps.connectorRegistry,
  });

  const agent = createAgentService({
    configStore: deps.configStore,
    http: deps.http,
    llmRunner: deps.llmRunner,
    atomService: atoms,
    connectionService: connections,
    syncService: sync,
    toolRegistry: deps.toolRegistry,
    connectorRegistry: deps.connectorRegistry,
  });

  const config = createConfigService({
    configStore: deps.configStore,
    providerRegistry: deps.providerRegistry,
  });

  return {
    atoms,
    sync,
    connections,
    agent,
    config,
    plugins: {
      connectors: deps.connectorRegistry,
      providers: deps.providerRegistry,
      tools: deps.toolRegistry,
    },
  };
}

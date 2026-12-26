import type { AppConfig } from '../domain';
import type { ConfigStorePort } from '../ports';
import {
  testProviderConnection,
  type ConnectionTestResult,
  type LlmProviderPlugin,
  type ProviderRegistry,
} from '../plugins/providers';

export interface ConfigServiceDeps {
  configStore: ConfigStorePort;
  providerRegistry: ProviderRegistry;
}

export interface ConfigService {
  getConfig(): Promise<AppConfig | undefined>;
  saveConfig(cfg: AppConfig): Promise<void>;
  testProvider(cfg: Pick<AppConfig, 'provider' | 'apiKey' | 'model'>): Promise<ConnectionTestResult>;
  listProviders(): LlmProviderPlugin[];
}

export function createConfigService(deps: ConfigServiceDeps): ConfigService {
  return {
    getConfig: () => deps.configStore.getConfig(),
    saveConfig: (cfg) => deps.configStore.saveConfig(cfg),
    testProvider: (cfg) => testProviderConnection(cfg, deps.providerRegistry),
    listProviders: () => deps.providerRegistry.list(),
  };
}

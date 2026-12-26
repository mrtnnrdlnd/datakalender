import type { AppConfig, ProviderId } from '../domain';
import {
  defaultProviderRegistry,
  testProviderConnection as testProviderWithRegistry,
  type ConnectionTestResult,
} from '../plugins/providers';

export type { ConnectionTestResult };

export interface ProviderInfo {
  label: string;
  baseUrl?: string;
  modelsUrl: string;
  headers: (apiKey: string) => Record<string, string>;
}

export const PROVIDERS: Record<ProviderId, ProviderInfo> = {
  openai: defaultProviderRegistry.require('openai'),
  anthropic: defaultProviderRegistry.require('anthropic'),
  google: defaultProviderRegistry.require('google'),
  deepseek: defaultProviderRegistry.require('deepseek'),
};

export function providerLabel(provider: AppConfig['provider']): string {
  return defaultProviderRegistry.require(provider).label;
}

export function testProviderConnection(
  cfg: Pick<AppConfig, 'provider' | 'apiKey' | 'model'>
): Promise<ConnectionTestResult> {
  return testProviderWithRegistry(cfg, defaultProviderRegistry);
}

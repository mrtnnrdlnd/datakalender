import type { ConnectionKind } from '../../domain';
import { createPluginRegistry, type PluginRegistry } from '../registry';
import { icsConnectorPlugin } from './icsConnector';
import { jsonConnectorPlugin } from './jsonConnector';
import type { ConnectorPlugin } from './types';

export type { ConnectorLoadContext, ConnectorLoadResult, ConnectorPlugin } from './types';
export type ConnectorRegistry = PluginRegistry<ConnectionKind, ConnectorPlugin>;

export function createDefaultConnectorRegistry(): ConnectorRegistry {
  return createPluginRegistry<ConnectionKind, ConnectorPlugin>('connectors')
    .register(jsonConnectorPlugin.kind, jsonConnectorPlugin)
    .register(icsConnectorPlugin.kind, icsConnectorPlugin);
}

export const defaultConnectorRegistry = createDefaultConnectorRegistry();

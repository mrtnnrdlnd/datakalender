import {
  createBrowserConfigStoreAdapter,
  createBrowserConnectionStoreAdapter,
  createBrowserLockAdapter,
  createBrowserPartitionStorageAdapter,
  createBrowserShaCacheAdapter,
} from '../adapters/browserStorageAdapter';
import { createDuckDbQueryAdapter } from '../adapters/duckdbQueryAdapter';
import { createFetchHttpAdapter } from '../adapters/fetchHttpAdapter';
import { createGitHubSyncAdapter } from '../adapters/githubSyncAdapter';
import { createVercelAiLlmAdapter } from '../adapters/vercelAiAdapter';
import { createAppKernel, type AppKernel } from '../application/kernel';
import { createDefaultConnectorRegistry } from '../plugins/connectors';
import { createDefaultProviderRegistry } from '../plugins/providers';
import { createDefaultToolRegistry } from '../plugins/tools';

let browserKernel: AppKernel | null = null;

/** Sammansättningsroten för webbläsaren: kopplar ihop alla adaptrar och standardplugins. */
export function createBrowserKernel(): AppKernel {
  const lock = createBrowserLockAdapter();
  const storage = createBrowserPartitionStorageAdapter(lock);
  const configStore = createBrowserConfigStoreAdapter();
  const connectionStore = createBrowserConnectionStoreAdapter();
  const shaCache = createBrowserShaCacheAdapter();
  const queryEngine = createDuckDbQueryAdapter({ storage });
  const syncPort = createGitHubSyncAdapter({ storage, configStore, shaCache });
  const http = createFetchHttpAdapter();

  const connectorRegistry = createDefaultConnectorRegistry();
  const providerRegistry = createDefaultProviderRegistry();
  const toolRegistry = createDefaultToolRegistry();
  const llmRunner = createVercelAiLlmAdapter({ providerRegistry });

  return createAppKernel({
    storage,
    queryEngine,
    syncPort,
    configStore,
    connectionStore,
    http,
    lock,
    llmRunner,
    connectorRegistry,
    providerRegistry,
    toolRegistry,
  });
}

export function getAppKernel(): AppKernel {
  browserKernel ??= createBrowserKernel();
  return browserKernel;
}

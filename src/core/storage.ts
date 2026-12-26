import {
  createBrowserConfigStoreAdapter,
  createBrowserLockAdapter,
  createBrowserPartitionStorageAdapter,
  createBrowserShaCacheAdapter,
} from '../adapters/browserStorageAdapter';
import { createGitHubSyncAdapter } from '../adapters/githubSyncAdapter';
import { buildDemoAtoms } from './demoData';
import type { AppConfig, Atom } from '../domain';

export { mergeJsonl, partitionPathFor } from '../domain';

const lock = createBrowserLockAdapter();
const storage = createBrowserPartitionStorageAdapter(lock);
const configStore = createBrowserConfigStoreAdapter();
const shaCache = createBrowserShaCacheAdapter();
const githubSync = createGitHubSyncAdapter({ storage, configStore, shaCache });

export const getConfig = () => configStore.getConfig();
export const saveConfig = (cfg: AppConfig) => configStore.saveConfig(cfg);

export const appendAtoms = (atoms: Atom[]) => storage.appendAtoms(atoms);
export const readPartition = (path: string) => storage.readPartition(path);
export const readAllPartitions = () => storage.readAllPartitions();
export const writeMergedPartition = (path: string, merged: string) =>
  storage.writeMergedPartition(path, merged);

export async function syncWithGithub(commitMessage = 'sync: uppdaterade kalenderdata'): Promise<{
  syncedPaths: string[];
}> {
  const { syncedPaths } = await githubSync.sync(commitMessage);
  return { syncedPaths };
}

export async function seedDemoAtoms(): Promise<void> {
  const now = new Date();
  await appendAtoms(buildDemoAtoms(now.getUTCFullYear(), now.toISOString()));
}

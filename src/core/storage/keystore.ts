import { createStore, del, get, set } from 'idb-keyval';
import { z } from 'zod';

/**
 * Secrets never touch OPFS or GitHub. They live in this IndexedDB database
 * and are only read by the AI provider factory / GitHub client at request time.
 */
export type SecretId = 'openai' | 'anthropic' | 'google' | 'github';

export const ProviderIdSchema = z.enum(['openai', 'anthropic', 'google']);
export type ProviderId = z.infer<typeof ProviderIdSchema>;

export const GitHubSettingsSchema = z.object({
  owner: z.string().trim().max(120).default(''),
  repo: z.string().trim().max(120).default(''),
  branch: z.string().trim().max(120).default('main'),
  pathPrefix: z.string().trim().max(200).default('datakalender'),
  autoSync: z.boolean().default(false),
});

export type GitHubSettings = z.infer<typeof GitHubSettingsSchema>;

export const AppSettingsSchema = z.object({
  activeProvider: ProviderIdSchema.default('openai'),
  models: z
    .object({
      openai: z.string().default('gpt-4o-mini'),
      anthropic: z.string().default('claude-3-5-haiku-latest'),
      google: z.string().default('gemini-2.0-flash'),
    })
    .default({
      openai: 'gpt-4o-mini',
      anthropic: 'claude-3-5-haiku-latest',
      google: 'gemini-2.0-flash',
    }),
  github: GitHubSettingsSchema.default({
    owner: '',
    repo: '',
    branch: 'main',
    pathPrefix: 'datakalender',
    autoSync: false,
  }),
});

export type AppSettings = z.infer<typeof AppSettingsSchema>;

export const DEFAULT_SETTINGS: AppSettings = AppSettingsSchema.parse({});

const SETTINGS_KEY = 'settings';
const SYNC_META_PREFIX = 'github-sync-meta:';

let keyStore: ReturnType<typeof createStore> | null = null;

/** Lazily opened so core modules can be imported in Node tests without IndexedDB. */
function store(): ReturnType<typeof createStore> {
  keyStore ??= createStore('datakalender-keystore', 'kv');
  return keyStore;
}

function secretKey(id: SecretId): string {
  return `secret:${id}`;
}

export async function getSecret(id: SecretId): Promise<string | null> {
  try {
    const value = await get<string>(secretKey(id), store());
    return typeof value === 'string' && value.trim() !== '' ? value : null;
  } catch {
    return null;
  }
}

export async function setSecret(id: SecretId, value: string | null): Promise<void> {
  if (value === null || value.trim() === '') {
    await del(secretKey(id), store());
    return;
  }
  await set(secretKey(id), value.trim(), store());
}

export async function loadSettings(): Promise<AppSettings> {
  try {
    const stored = await get<unknown>(SETTINGS_KEY, store());
    const parsed = AppSettingsSchema.safeParse(stored ?? {});
    return parsed.success ? parsed.data : DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  await set(SETTINGS_KEY, AppSettingsSchema.parse(settings), store());
}

export async function secretPresence(): Promise<Record<SecretId, boolean>> {
  const [openai, anthropic, google, github] = await Promise.all([
    getSecret('openai'),
    getSecret('anthropic'),
    getSecret('google'),
    getSecret('github'),
  ]);
  return {
    openai: openai !== null,
    anthropic: anthropic !== null,
    google: google !== null,
    github: github !== null,
  };
}

export interface SyncedFileMeta {
  sha: string;
  fingerprint: string;
}

export interface GitHubSyncMeta {
  files: Record<string, SyncedFileMeta>;
}

function syncMetaKey(owner: string, repo: string, branch: string): string {
  return `${SYNC_META_PREFIX}${owner}/${repo}@${branch || 'default'}`;
}

export async function loadSyncMeta(
  owner: string,
  repo: string,
  branch: string,
): Promise<GitHubSyncMeta> {
  try {
    const value = await get<GitHubSyncMeta>(syncMetaKey(owner, repo, branch), store());
    if (value && typeof value === 'object' && value.files && typeof value.files === 'object') {
      return value;
    }
  } catch {
    // Ignore unavailable IndexedDB; sync still works without the cache.
  }
  return { files: {} };
}

export async function saveSyncMeta(
  owner: string,
  repo: string,
  branch: string,
  meta: GitHubSyncMeta,
): Promise<void> {
  await set(syncMetaKey(owner, repo, branch), meta, store());
}

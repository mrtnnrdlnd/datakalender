import { Octokit } from '@octokit/rest';
import { mergeJsonl } from '../domain';
import type {
  ConfigStorePort,
  PartitionStoragePort,
  ShaCachePort,
  SyncPort,
  SyncResult,
} from '../ports';

const PARTITION_PATH_RE = /^data\/year=\d{4}\/month=\d{2}\/atoms\.jsonl$/;
const SYNC_CONCURRENCY = 4;

export interface GitHubOctokitLike {
  repos: {
    getContent(params: {
      owner: string;
      repo: string;
      path: string;
      ref: string;
    }): Promise<{
      data:
        | { type: string; sha: string; content: string }
        | Array<{ type: string; path: string }>;
    }>;
    createOrUpdateFileContents(params: {
      owner: string;
      repo: string;
      path: string;
      message: string;
      content: string;
      sha?: string;
      branch: string;
    }): Promise<{ data: { content?: { sha?: string } | null } }>;
  };
  git?: {
    getTree(params: {
      owner: string;
      repo: string;
      tree_sha: string;
      recursive: string;
    }): Promise<{ data: { tree?: Array<{ path?: string; type?: string }> } }>;
  };
}

function encodeBase64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function decodeBase64Utf8(b64: string): string {
  const binary = atob(b64.replace(/\s/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

function httpStatus(err: unknown): number | undefined {
  return typeof err === 'object' && err !== null
    ? (err as { status?: number }).status
    : undefined;
}

/** Upptäcker fjärrpartitioner i repot så att månader skapade på en annan enhet hämtas hem. */
async function discoverRemotePartitions(
  octokit: GitHubOctokitLike,
  owner: string,
  repo: string,
  branch: string
): Promise<string[]> {
  if (!octokit.git?.getTree) return [];
  try {
    const { data } = await octokit.git.getTree({
      owner,
      repo,
      tree_sha: branch,
      recursive: '1',
    });
    return (data.tree ?? [])
      .filter((entry) => entry.type === 'blob' && typeof entry.path === 'string')
      .map((entry) => entry.path as string)
      .filter((path) => PARTITION_PATH_RE.test(path));
  } catch (err) {
    // 404/409 uppstår på ett helt tomt repo eller ny gren; synka då bara lokala filer.
    const status = httpStatus(err);
    if (status === 404 || status === 409) return [];
    throw err;
  }
}

async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  let nextIndex = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIndex < items.length) {
      const current = items[nextIndex++];
      await worker(current);
    }
  });
  await Promise.all(runners);
}

export interface GitHubSyncAdapterDeps {
  storage: PartitionStoragePort;
  configStore: ConfigStorePort;
  shaCache: ShaCachePort;
  createOctokit?: (token: string) => GitHubOctokitLike;
}

/**
 * Tvåvägs GitHub-synk:
 * - Upptäcker både lokala och fjärrskapade månadsfiler.
 * - Synkar med begränsad parallellism.
 * - Gör omförsök med ny läsning och sammanslagning vid 409 Conflict.
 */
export function createGitHubSyncAdapter(deps: GitHubSyncAdapterDeps): SyncPort {
  const createOctokit =
    deps.createOctokit ?? ((token: string) => new Octokit({ auth: token }) as unknown as GitHubOctokitLike);

  return {
    async sync(commitMessage = 'sync: uppdaterade kalenderdata'): Promise<SyncResult> {
      const cfg = await deps.configStore.getConfig();
      if (!cfg?.githubToken || !cfg.githubOwner || !cfg.githubRepo) {
        throw new Error('GitHub-konfiguration saknas.');
      }

      const owner = cfg.githubOwner;
      const repo = cfg.githubRepo;
      const branch = cfg.githubBranch || 'main';
      const octokit = createOctokit(cfg.githubToken);

      const [shaCache, localFiles, remotePaths] = await Promise.all([
        deps.shaCache.getShas(),
        deps.storage.readAllPartitions(),
        discoverRemotePartitions(octokit, owner, repo, branch),
      ]);

      const allPaths = Array.from(new Set([...Object.keys(localFiles), ...remotePaths])).sort();
      const syncedPaths: string[] = [];
      const pulledPaths: string[] = [];
      const pushedPaths: string[] = [];
      const changedLocalPaths: string[] = [];

      const fetchRemote = async (
        path: string,
        fallbackSha?: string
      ): Promise<{ content: string; sha?: string }> => {
        try {
          const { data } = await octokit.repos.getContent({ owner, repo, path, ref: branch });
          if (!Array.isArray(data) && data.type === 'file') {
            return { sha: data.sha, content: decodeBase64Utf8(data.content) };
          }
          return { sha: fallbackSha, content: '' };
        } catch (err) {
          if (httpStatus(err) === 404) return { sha: undefined, content: '' };
          throw err;
        }
      };

      const syncOnePath = async (path: string, attempt: number): Promise<void> => {
        const localContent =
          attempt === 0 ? (localFiles[path] ?? '') : await deps.storage.readPartition(path);
        const remote = await fetchRemote(path, shaCache[path]);
        const merged = mergeJsonl(localContent, remote.content);

        if (merged !== localContent) {
          await deps.storage.writeMergedPartition(path, merged);
          pulledPaths.push(path);
          changedLocalPaths.push(path);
        }

        if (merged !== remote.content) {
          try {
            const res = await octokit.repos.createOrUpdateFileContents({
              owner,
              repo,
              path,
              message: commitMessage,
              content: encodeBase64Utf8(merged),
              sha: remote.sha,
              branch,
            });
            if (res.data.content?.sha) {
              shaCache[path] = res.data.content.sha;
            }
            pushedPaths.push(path);
            syncedPaths.push(path);
          } catch (err) {
            if (httpStatus(err) === 409 && attempt === 0) {
              // En annan enhet hann pusha emellan; hämta om, slå ihop och försök en gång till.
              await syncOnePath(path, 1);
              return;
            }
            throw err;
          }
        } else if (merged !== localContent) {
          if (remote.sha) shaCache[path] = remote.sha;
          syncedPaths.push(path);
        }
      };

      await runWithConcurrency(allPaths, SYNC_CONCURRENCY, (path) => syncOnePath(path, 0));
      await deps.shaCache.saveShas(shaCache);

      return {
        syncedPaths: Array.from(new Set(syncedPaths)),
        pulledPaths: Array.from(new Set(pulledPaths)),
        pushedPaths: Array.from(new Set(pushedPaths)),
        changedLocalPaths: Array.from(new Set(changedLocalPaths)),
      };
    },
  };
}

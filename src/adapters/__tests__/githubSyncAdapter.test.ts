import { describe, expect, it, vi } from 'vitest';
import { AtomSchema } from '../../domain';
import type { ConfigStorePort, PartitionStoragePort, ShaCachePort } from '../../ports';
import { createGitHubSyncAdapter, type GitHubOctokitLike } from '../githubSyncAdapter';

const b64 = (text: string) => Buffer.from(text, 'utf8').toString('base64');
const fromB64 = (encoded: string) => Buffer.from(encoded, 'base64').toString('utf8');

function atomLine(id: string, start: string, updatedAt: string): string {
  return `${JSON.stringify(
    AtomSchema.parse({
      id,
      start,
      tz: 'Europe/Stockholm',
      stream: 'kalender',
      note: id,
      updated_at: updatedAt,
    })
  )}\n`;
}

function createBaseDeps(localInitial: Record<string, string>) {
  const local = new Map(Object.entries(localInitial));
  const shas: Record<string, string> = {};

  const storage: PartitionStoragePort = {
    appendAtoms: vi.fn(async () => []),
    readAllPartitions: vi.fn(async () => Object.fromEntries(local.entries())),
    readPartition: vi.fn(async (path) => local.get(path) ?? ''),
    writeMergedPartition: vi.fn(async (path, content) => {
      local.set(path, content);
    }),
  };

  const configStore: ConfigStorePort = {
    getConfig: vi.fn(async () => ({
      provider: 'openai' as const,
      apiKey: 'sk-test',
      model: 'gpt-4o',
      githubToken: 'ghp-test',
      githubOwner: 'alice',
      githubRepo: 'calendar-data',
      githubBranch: 'main',
    })),
    saveConfig: vi.fn(async () => {}),
  };

  const shaCache: ShaCachePort = {
    getShas: vi.fn(async () => ({ ...shas })),
    saveShas: vi.fn(async (next) => {
      Object.assign(shas, next);
    }),
  };

  return { local, shas, storage, configStore, shaCache };
}

describe('githubSyncAdapter (tvåvägssynk + 409-omförsök)', () => {
  const janPath = 'data/year=2026/month=01/atoms.jsonl';
  const marPath = 'data/year=2026/month=03/atoms.jsonl';

  it('upptäcker och hämtar hem fjärrpartitioner som inte finns lokalt', async () => {
    const { local, storage, configStore, shaCache } = createBaseDeps({});
    const remoteLine = atomLine('remote-1', '2026-03-01T10:00:00Z', '2026-03-01T10:00:00Z');

    const octokit: GitHubOctokitLike = {
      git: {
        getTree: vi.fn(async () => ({
          data: {
            tree: [
              { type: 'blob', path: 'README.md' },
              { type: 'blob', path: marPath },
            ],
          },
        })),
      },
      repos: {
        getContent: vi.fn(async () => ({
          data: { type: 'file', sha: 'sha-mar-1', content: b64(remoteLine) },
        })),
        createOrUpdateFileContents: vi.fn(async () => ({
          data: { content: { sha: 'unused' } },
        })),
      },
    };

    const syncPort = createGitHubSyncAdapter({
      storage,
      configStore,
      shaCache,
      createOctokit: () => octokit,
    });

    const result = await syncPort.sync();

    expect(result.pulledPaths).toEqual([marPath]);
    expect(result.pushedPaths).toEqual([]);
    expect(result.changedLocalPaths).toEqual([marPath]);
    expect(result.syncedPaths).toEqual([marPath]);
    expect(local.get(marPath)).toBe(remoteLine);
    expect(octokit.repos.createOrUpdateFileContents).not.toHaveBeenCalled();
  });

  it('hanterar 409 Conflict genom att hämta om fjärrfilen, slå ihop och pusha igen', async () => {
    const localLine = atomLine('local-1', '2026-01-02T10:00:00Z', '2026-01-02T10:00:00Z');
    const remoteLineV1 = atomLine('remote-1', '2026-01-01T10:00:00Z', '2026-01-01T10:00:00Z');
    const remoteLineV2 = `${remoteLineV1}${atomLine(
      'remote-2',
      '2026-01-03T10:00:00Z',
      '2026-01-03T10:00:00Z'
    )}`;

    const { local, storage, configStore, shaCache } = createBaseDeps({
      [janPath]: localLine,
    });

    let getCalls = 0;
    let putCalls = 0;
    let lastPushedContent = '';

    const octokit: GitHubOctokitLike = {
      git: {
        getTree: vi.fn(async () => ({
          data: { tree: [{ type: 'blob', path: janPath }] },
        })),
      },
      repos: {
        getContent: vi.fn(async () => {
          getCalls += 1;
          return {
            data: {
              type: 'file',
              sha: getCalls === 1 ? 'sha-v1' : 'sha-v2',
              content: b64(getCalls === 1 ? remoteLineV1 : remoteLineV2),
            },
          };
        }),
        createOrUpdateFileContents: vi.fn(async (params) => {
          putCalls += 1;
          if (putCalls === 1) {
            throw Object.assign(new Error('Conflict'), { status: 409 });
          }
          lastPushedContent = fromB64(params.content);
          return { data: { content: { sha: 'sha-v3' } } };
        }),
      },
    };

    const syncPort = createGitHubSyncAdapter({
      storage,
      configStore,
      shaCache,
      createOctokit: () => octokit,
    });

    const result = await syncPort.sync();

    expect(putCalls).toBe(2);
    expect(result.pushedPaths).toEqual([janPath]);
    expect(result.pulledPaths).toEqual([janPath]);
    expect(lastPushedContent).toContain('"id":"local-1"');
    expect(lastPushedContent).toContain('"id":"remote-1"');
    expect(lastPushedContent).toContain('"id":"remote-2"');
    expect(local.get(janPath)).toBe(lastPushedContent);
  });
});

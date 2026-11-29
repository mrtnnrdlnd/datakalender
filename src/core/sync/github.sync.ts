import { Octokit } from '@octokit/rest';
import {
  eventFingerprint,
  mergeEvents,
  parseJsonl,
  serializeEvents,
  type CalendarEvent,
} from '../schema/event.schema';
import { readAllPartitions, type PartitionWarning } from '../storage/events.repository';
import { loadSyncMeta, saveSyncMeta, type GitHubSyncMeta } from '../storage/keystore';
import { writePartitionText } from '../storage/opfs';
import { partitionLabel } from '../time';

/**
 * GitHub is used as an optional backup/merge target via the Contents REST API.
 * Raw Git-over-HTTP cannot be used from a browser because of CORS.
 */

export interface GitHubSyncConfig {
  owner: string;
  repo: string;
  token: string;
  branch?: string;
  pathPrefix?: string;
}

export interface GitHubSyncOptions {
  message?: string;
  onProgress?: (message: string) => void;
}

export interface GitHubSyncResult {
  pulledEvents: number;
  pushedEvents: number;
  partitions: number;
  skippedPartitions: number;
  conflicts: number;
  remoteFiles: number;
  localFiles: number;
  warnings: string[];
}

interface RemotePartitionFile {
  key: string;
  path: string;
  sha: string;
}

interface RepoEntry {
  name: string;
  path: string;
  sha: string;
  type: string;
}

interface RemotePartitionContent {
  events: CalendarEvent[];
  sha: string;
  invalidLines: number;
}

interface PushOutcome {
  sha: string;
  events: CalendarEvent[];
}

export function encodeBase64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const chunkSize = 0x8000;
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

export function decodeBase64Utf8(base64: string): string {
  const binary = atob(base64.replace(/\s/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

export function normalizePrefix(prefix?: string): string {
  return (prefix ?? '').trim().replace(/^\/+/, '').replace(/\/+$/, '');
}

export function dataRootPath(prefix?: string): string {
  const clean = normalizePrefix(prefix);
  return clean === '' ? 'data' : `${clean}/data`;
}

function partitionPath(prefix: string | undefined, key: string): string {
  return `${dataRootPath(prefix)}/${key}/events.jsonl`;
}

function httpStatus(error: unknown): number | null {
  if (typeof error === 'object' && error !== null && 'status' in error) {
    const status = (error as { status?: unknown }).status;
    if (typeof status === 'number') return status;
  }
  return null;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'object' && error !== null && 'message' in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string') return message;
  }
  return String(error);
}

export function isGitHubConflict(error: unknown): boolean {
  const status = httpStatus(error);
  if (status === 409) return true;
  if (status === 422 && /sha|does not match|already exists/i.test(errorMessage(error))) return true;
  return /sha.*(does not match|already exists)|does not match.*sha/i.test(errorMessage(error));
}

function validateConfig(config: GitHubSyncConfig): void {
  if (!config.owner.trim() || !config.repo.trim() || !config.token.trim()) {
    throw new Error('GitHub-inställningarna saknar ägare, repo eller token.');
  }
}

function createOctokit(token: string): Octokit {
  return new Octokit({
    auth: token,
    userAgent: 'datakalender-pwa/0.1.0',
  });
}

function branchParam(branch?: string): { ref?: string } {
  const clean = branch?.trim();
  return clean ? { ref: clean } : {};
}

async function getDirectoryEntries(
  octokit: Octokit,
  config: GitHubSyncConfig,
  path: string,
): Promise<RepoEntry[]> {
  try {
    const { data } = await octokit.rest.repos.getContent({
      owner: config.owner,
      repo: config.repo,
      path,
      ...branchParam(config.branch),
    });
    if (!Array.isArray(data)) return [];
    return data.map((entry) => ({
      name: entry.name,
      path: entry.path,
      sha: entry.sha,
      type: entry.type,
    }));
  } catch (error) {
    if (httpStatus(error) === 404) return [];
    throw error;
  }
}

export async function listRemotePartitions(
  octokit: Octokit,
  config: GitHubSyncConfig,
): Promise<RemotePartitionFile[]> {
  const root = dataRootPath(config.pathPrefix);
  const years = (await getDirectoryEntries(octokit, config, root)).filter(
    (entry) => entry.type === 'dir' && /^year=\d{4}$/.test(entry.name),
  );
  const files: RemotePartitionFile[] = [];

  for (const year of years) {
    const months = (await getDirectoryEntries(octokit, config, year.path)).filter(
      (entry) => entry.type === 'dir' && /^month=\d{2}$/.test(entry.name),
    );
    for (const month of months) {
      const entries = await getDirectoryEntries(octokit, config, month.path);
      const file = entries.find((entry) => entry.type === 'file' && entry.name === 'events.jsonl');
      if (file) {
        files.push({
          key: `${year.name}/${month.name}`,
          path: file.path,
          sha: file.sha,
        });
      }
    }
  }
  return files.sort((a, b) => a.key.localeCompare(b.key));
}

async function fetchRemotePartition(
  octokit: Octokit,
  config: GitHubSyncConfig,
  path: string,
): Promise<RemotePartitionContent> {
  const { data } = await octokit.rest.repos.getContent({
    owner: config.owner,
    repo: config.repo,
    path,
    ...branchParam(config.branch),
  });
  if (Array.isArray(data)) throw new Error(`${path} är en mapp, inte en fil.`);
  if (data.type !== 'file') throw new Error(`${path} är inte en vanlig fil.`);
  let content = data.encoding === 'base64' ? data.content : '';
  if (!content) {
    const blob = await octokit.rest.git.getBlob({
      owner: config.owner,
      repo: config.repo,
      file_sha: data.sha,
    });
    content = blob.data.content;
  }
  const text = decodeBase64Utf8(content);
  const parsed = parseJsonl(text);
  return {
    events: mergeEvents(parsed.events),
    sha: data.sha,
    invalidLines: parsed.invalid.length,
  };
}

async function pushPartition(
  octokit: Octokit,
  config: GitHubSyncConfig,
  path: string,
  events: readonly CalendarEvent[],
  sha: string | null,
  message: string,
): Promise<string> {
  const { data } = await octokit.rest.repos.createOrUpdateFileContents({
    owner: config.owner,
    repo: config.repo,
    path,
    message,
    content: encodeBase64Utf8(serializeEvents(events)),
    ...(config.branch?.trim() ? { branch: config.branch.trim() } : {}),
    ...(sha ? { sha } : {}),
  });
  const nextSha = data.content?.sha;
  if (!nextSha) throw new Error('GitHub svarade utan ny fil-sha.');
  return nextSha;
}

export function countNewerEvents(
  candidate: readonly CalendarEvent[],
  against: readonly CalendarEvent[],
): number {
  const existing = new Map(against.map((event) => [event.id, event]));
  let count = 0;
  for (const event of candidate) {
    const other = existing.get(event.id);
    if (!other || Date.parse(event.updated_at) > Date.parse(other.updated_at)) count += 1;
  }
  return count;
}

export function buildCommitMessage(base: string | undefined, key: string): string {
  const prefix = (base ?? 'sync: uppdatera datakalender').replace(/\s+/g, ' ').trim();
  return `${prefix} (${partitionLabel(key)})`;
}

async function pushWithConflictRetry(
  octokit: Octokit,
  config: GitHubSyncConfig,
  key: string,
  path: string,
  initialEvents: readonly CalendarEvent[],
  initialSha: string | null,
  message: string | undefined,
  warnings: string[],
): Promise<{ outcome: PushOutcome; conflicts: number }> {
  let events = [...initialEvents];
  let sha = initialSha;
  let conflicts = 0;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const nextSha = await pushPartition(octokit, config, path, events, sha, buildCommitMessage(message, key));
      return { outcome: { sha: nextSha, events }, conflicts };
    } catch (error) {
      if (!isGitHubConflict(error) || attempt === 2) throw error;
      conflicts += 1;
      warnings.push(`${key}: konflikt med GitHub, slår ihop och försöker igen.`);
      const latest = await fetchRemotePartition(octokit, config, path);
      if (latest.invalidLines > 0) {
        warnings.push(`${key}: ${latest.invalidLines} ogiltiga rader i fjärrfilen hoppades över.`);
      }
      events = mergeEvents(events, latest.events);
      sha = latest.sha;
      await writePartitionText(key, serializeEvents(events));
    }
  }

  throw new Error(`Kunde inte puscha ${key} efter flera konflikter.`);
}

/**
 * Pull, merge and push every partition. Local always wins on newer
 * `updated_at`; deletions are tombstones and therefore merge cleanly.
 */
export async function syncGitHub(
  config: GitHubSyncConfig,
  options: GitHubSyncOptions = {},
): Promise<GitHubSyncResult> {
  validateConfig(config);
  const octokit = createOctokit(config.token);
  const branch = config.branch?.trim() ?? '';
  const progress = options.onProgress ?? (() => undefined);
  progress('Hämtar fillista från GitHub…');

  const remoteFiles = await listRemotePartitions(octokit, config);
  const remoteByKey = new Map(remoteFiles.map((file) => [file.key, file]));
  const local = await readAllPartitions();
  const meta = await loadSyncMeta(config.owner, config.repo, branch);
  const nextMeta: GitHubSyncMeta = { files: { ...meta.files } };

  const warnings: string[] = local.warnings.map(
    (warning: PartitionWarning) =>
      `${warning.partition}: rad ${warning.line}: ${warning.message}`,
  );
  let pulledEvents = 0;
  let pushedEvents = 0;
  let partitions = 0;
  let skippedPartitions = 0;
  let conflicts = 0;

  const keys = new Set([...local.partitions.keys(), ...remoteByKey.keys()]);
  for (const key of [...keys].sort()) {
    const remote = remoteByKey.get(key);
    const localEvents = local.partitions.get(key) ?? [];
    const localFingerprint = eventFingerprint(localEvents);
    const cached = remote ? meta.files[remote.path] : undefined;

    if (remote && cached && cached.sha === remote.sha && cached.fingerprint === localFingerprint) {
      skippedPartitions += 1;
      continue;
    }

    progress(`Synkar ${partitionLabel(key)}…`);

    let remoteEvents: CalendarEvent[] = [];
    let remoteSha: string | null = null;
    if (remote) {
      const fetched = await fetchRemotePartition(octokit, config, remote.path);
      if (fetched.invalidLines > 0) {
        warnings.push(
          `${key}: ${fetched.invalidLines} ogiltiga rader i GitHub-filen hoppades över.`,
        );
      }
      remoteEvents = fetched.events;
      remoteSha = fetched.sha;
    }

    const merged = mergeEvents(localEvents, remoteEvents);
    const mergedFingerprint = eventFingerprint(merged);
    pulledEvents += countNewerEvents(remoteEvents, localEvents);

    if (mergedFingerprint !== localFingerprint) {
      await writePartitionText(key, serializeEvents(merged));
    }

    const path = remote?.path ?? partitionPath(config.pathPrefix, key);
    if (mergedFingerprint !== eventFingerprint(remoteEvents)) {
      pushedEvents += countNewerEvents(merged, remoteEvents);
      const retry = await pushWithConflictRetry(
        octokit,
        config,
        key,
        path,
        merged,
        remoteSha,
        options.message,
        warnings,
      );
      conflicts += retry.conflicts;
      if (retry.outcome.events !== merged) {
        pulledEvents += countNewerEvents(retry.outcome.events, merged);
      }
      nextMeta.files[path] = {
        sha: retry.outcome.sha,
        fingerprint: eventFingerprint(retry.outcome.events),
      };
    } else if (remote) {
      nextMeta.files[path] = { sha: remoteSha ?? remote.sha, fingerprint: mergedFingerprint };
    }

    partitions += 1;
  }

  await saveSyncMeta(config.owner, config.repo, branch, nextMeta);
  progress('Synk klar.');

  return {
    pulledEvents,
    pushedEvents,
    partitions,
    skippedPartitions,
    conflicts,
    remoteFiles: remoteFiles.length,
    localFiles: local.partitions.size,
    warnings,
  };
}

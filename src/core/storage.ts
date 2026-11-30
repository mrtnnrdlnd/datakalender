import { get, set } from 'idb-keyval';
import { Octokit } from '@octokit/rest';
import { Atom, AtomSchema, AppConfig } from './schema';
import { buildDemoAtoms } from './demoData';

const CONFIG_KEY = 'datakalender_config_v1';
const SHA_CACHE_KEY = 'datakalender_github_shas_v1';
const IDB_PARTITIONS_KEY = 'datakalender_partitions_fallback_v1';

export const getConfig = () => get<AppConfig>(CONFIG_KEY);
export const saveConfig = (cfg: AppConfig) => set(CONFIG_KEY, cfg);

export function partitionPathFor(isoStart: string): string {
  const d = new Date(isoStart);
  const year = Number.isNaN(d.getTime()) ? '1970' : String(d.getUTCFullYear());
  const month = Number.isNaN(d.getTime()) ? '01' : String(d.getUTCMonth() + 1).padStart(2, '0');
  return `data/year=${year}/month=${month}/atoms.jsonl`;
}

async function getOpfsFileHandle(
  path: string,
  create: boolean
): Promise<FileSystemFileHandle | null> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) {
      return null;
    }
    let dir = await navigator.storage.getDirectory();
    const parts = path.split('/').filter(Boolean);
    const fileName = parts.pop()!;
    for (const part of parts) {
      dir = await dir.getDirectoryHandle(part, { create });
    }
    return await dir.getFileHandle(fileName, { create });
  } catch {
    return null;
  }
}

async function readIdbPartitions(): Promise<Record<string, string>> {
  return (await get<Record<string, string>>(IDB_PARTITIONS_KEY)) ?? {};
}

async function writeTextFile(path: string, content: string): Promise<void> {
  const handle = await getOpfsFileHandle(path, true);
  if (handle) {
    const writable = await handle.createWritable();
    await writable.write(content);
    await writable.close();
    return;
  }
  const map = await readIdbPartitions();
  map[path] = content;
  await set(IDB_PARTITIONS_KEY, map);
}

async function readTextFile(path: string): Promise<string> {
  const handle = await getOpfsFileHandle(path, false);
  if (handle) {
    return await (await handle.getFile()).text();
  }
  const map = await readIdbPartitions();
  return map[path] ?? '';
}

export async function appendAtoms(atoms: Atom[]): Promise<string[]> {
  const byPath = new Map<string, Atom[]>();
  for (const atom of atoms) {
    const path = partitionPathFor(atom.start);
    const list = byPath.get(path) ?? [];
    list.push(atom);
    byPath.set(path, list);
  }

  for (const [path, batch] of byPath) {
    const existing = await readTextFile(path);
    const prefix = existing.length > 0 && !existing.endsWith('\n') ? '\n' : '';
    const lines = batch.map((a) => JSON.stringify(a)).join('\n') + '\n';
    await writeTextFile(path, existing + prefix + lines);
  }

  return Array.from(byPath.keys());
}

export async function readAllPartitions(): Promise<Record<string, string>> {
  const result: Record<string, string> = {};

  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.getDirectory) {
      const root = await navigator.storage.getDirectory();
      const walk = async (dir: FileSystemDirectoryHandle, prefix: string) => {
        for await (const [name, handle] of dir.entries()) {
          const currentPath = prefix ? `${prefix}/${name}` : name;
          if (handle.kind === 'directory') {
            await walk(handle as FileSystemDirectoryHandle, currentPath);
          } else if (name.endsWith('.jsonl')) {
            result[currentPath] = await (await (handle as FileSystemFileHandle).getFile()).text();
          }
        }
      };
      const dataDir = await root.getDirectoryHandle('data', { create: false });
      await walk(dataDir, 'data');
    }
  } catch {
    // Ingen OPFS data-mapp eller begränsad kontext
  }

  if (Object.keys(result).length === 0) {
    const idbMap = await readIdbPartitions();
    Object.assign(result, idbMap);
  }

  return result;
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

function mergeJsonl(localText: string, remoteText: string): string {
  const byId = new Map<string, Atom>();
  for (const raw of `${remoteText}\n${localText}`.split('\n')) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    try {
      const parsed = AtomSchema.safeParse(JSON.parse(trimmed));
      if (!parsed.success) continue;
      const prev = byId.get(parsed.data.id);
      if (!prev || parsed.data.updated_at >= prev.updated_at) {
        byId.set(parsed.data.id, parsed.data);
      }
    } catch {
      // Hoppa över ogiltig rad
    }
  }
  return (
    Array.from(byId.values())
      .sort((a, b) => a.start.localeCompare(b.start))
      .map((a) => JSON.stringify(a))
      .join('\n') + '\n'
  );
}

export async function syncWithGithub(commitMessage = 'sync: uppdaterade kalenderdata'): Promise<{
  syncedPaths: string[];
}> {
  const cfg = await getConfig();
  if (!cfg?.githubToken || !cfg.githubOwner || !cfg.githubRepo) {
    throw new Error('GitHub-konfiguration saknas.');
  }

  const octokit = new Octokit({ auth: cfg.githubToken });
  const branch = cfg.githubBranch || 'main';
  const shaCache = (await get<Record<string, string>>(SHA_CACHE_KEY)) ?? {};
  const localFiles = await readAllPartitions();
  const syncedPaths: string[] = [];

  for (const [path, localContent] of Object.entries(localFiles)) {
    let remoteSha: string | undefined = shaCache[path];
    let remoteContent = '';

    try {
      const { data } = await octokit.repos.getContent({
        owner: cfg.githubOwner,
        repo: cfg.githubRepo,
        path,
        ref: branch,
      });
      if (!Array.isArray(data) && data.type === 'file') {
        remoteSha = data.sha;
        remoteContent = decodeBase64Utf8(data.content);
      }
    } catch (err: unknown) {
      if ((err as { status?: number }).status !== 404) throw err;
    }

    const merged = mergeJsonl(localContent, remoteContent);
    if (merged !== localContent) {
      await writeTextFile(path, merged);
    }

    if (merged !== remoteContent) {
      const res = await octokit.repos.createOrUpdateFileContents({
        owner: cfg.githubOwner,
        repo: cfg.githubRepo,
        path,
        message: commitMessage,
        content: encodeBase64Utf8(merged),
        sha: remoteSha,
        branch,
      });
      if (res.data.content?.sha) {
        shaCache[path] = res.data.content.sha;
      }
      syncedPaths.push(path);
    }
  }

  await set(SHA_CACHE_KEY, shaCache);
  return { syncedPaths };
}

export async function seedDemoAtoms(): Promise<void> {
  const now = new Date();
  await appendAtoms(buildDemoAtoms(now.getUTCFullYear(), now.toISOString()));
}

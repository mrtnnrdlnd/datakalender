import { get, set } from 'idb-keyval';
import { Octokit } from '@octokit/rest';
import { Atom, AtomSchema, AppConfig } from './schema';
import { buildDemoAtoms } from './demoData';
import { withLock } from './lock';
import { logWarningOnce } from './log';

const CONFIG_KEY = 'datakalender_config_v1';
const SHA_CACHE_KEY = 'datakalender_github_shas_v1';
const IDB_PARTITIONS_KEY = 'datakalender_partitions_fallback_v1';
/** Skyddar alla läs-ändra-skriv av partitionsfilerna, även mellan flikar. */
const STORAGE_LOCK = 'datakalender-storage';

export const getConfig = () => get<AppConfig>(CONFIG_KEY);
export const saveConfig = (cfg: AppConfig) => set(CONFIG_KEY, cfg);

export function partitionPathFor(isoStart: string): string {
  const d = new Date(isoStart);
  const year = Number.isNaN(d.getTime()) ? '1970' : String(d.getUTCFullYear());
  const month = Number.isNaN(d.getTime()) ? '01' : String(d.getUTCMonth() + 1).padStart(2, '0');
  return `data/year=${year}/month=${month}/atoms.jsonl`;
}

/** "Filen eller katalogen finns inte": det enda OPFS-felet som är ett förväntat läge. */
function isNotFound(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'NotFoundError';
}

/**
 * Roten i OPFS, eller null när den inte går att använda i den här webbläsaren eller sessionen
 * (saknas, eller är avstängd, som i vissa privata fönster). Då används IndexedDB i stället för hela
 * sessionen, så att läsning och skrivning alltid går mot samma plats.
 */
async function getOpfsRoot(): Promise<FileSystemDirectoryHandle | null> {
  if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) return null;
  try {
    return await navigator.storage.getDirectory();
  } catch (error) {
    logWarningOnce(
      'opfs-unavailable',
      'OPFS går inte att använda i den här sessionen. Data sparas i IndexedDB i stället.',
      error
    );
    return null;
  }
}

/**
 * Filens handtag, eller null när OPFS inte används eller filen inte finns (och `create` är falskt).
 * Andra fel kastas: de får inte tolkas som en tom fil, för då skriver nästa append över partitionen.
 */
async function getOpfsFileHandle(
  path: string,
  create: boolean
): Promise<FileSystemFileHandle | null> {
  const root = await getOpfsRoot();
  if (!root) return null;

  try {
    let dir = root;
    const parts = path.split('/').filter(Boolean);
    const fileName = parts.pop();
    if (!fileName) return null;
    for (const part of parts) {
      dir = await dir.getDirectoryHandle(part, { create });
    }
    return await dir.getFileHandle(fileName, { create });
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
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
  if (byPath.size === 0) return [];

  // Hela partitionsfilen läses, byggs ut och skrivs tillbaka. Utan lås kan två samtidiga anrop
  // (kopplingsuppdatering, händelseformuläret, agenten, en annan flik) läsa samma innehåll, och
  // det senare skriver då över det förras rader.
  await withLock(STORAGE_LOCK, async () => {
    for (const [path, batch] of byPath) {
      const existing = await readTextFile(path);
      const prefix = existing.length > 0 && !existing.endsWith('\n') ? '\n' : '';
      const lines = batch.map((a) => JSON.stringify(a)).join('\n') + '\n';
      await writeTextFile(path, existing + prefix + lines);
    }
  });

  return Array.from(byPath.keys());
}

export async function readAllPartitions(): Promise<Record<string, string>> {
  const result: Record<string, string> = {};

  const root = await getOpfsRoot();
  if (root) {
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
    try {
      await walk(await root.getDirectoryHandle('data', { create: false }), 'data');
    } catch (error) {
      // Ingen data-katalog än är förväntat. Andra fel kastas: en ofullständig lista skulle visas som
      // en tom kalender utan något fel.
      if (!isNotFound(error)) throw error;
    }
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

/**
 * Tidsstämplar jämförs som tidpunkter. Textordning stämmer inte när formaten skiljer sig:
 * "10:00+01:00" är tidigare än "09:30Z" men större som text, och ".500Z" sorterar före "Z".
 */
function isNewerOrEqual(candidate: string, current: string): boolean {
  const a = Date.parse(candidate);
  const b = Date.parse(current);
  return Number.isNaN(a) || Number.isNaN(b) ? candidate >= current : a >= b;
}

/**
 * Slår ihop två JSONL-texter: den senast uppdaterade raden per id vinner, och vid lika tid vinner
 * den lokala. Ogiltiga rader hoppas över.
 */
export function mergeJsonl(localText: string, remoteText: string): string {
  const byId = new Map<string, Atom>();
  for (const raw of `${remoteText}\n${localText}`.split('\n')) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    try {
      const parsed = AtomSchema.safeParse(JSON.parse(trimmed));
      if (!parsed.success) continue;
      const prev = byId.get(parsed.data.id);
      if (!prev || isNewerOrEqual(parsed.data.updated_at, prev.updated_at)) {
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

/**
 * Skriver den sammanslagna filen lokalt. Synken läste den lokala filen innan den väntade på
 * GitHub, och under tiden kan filen ha fått nya rader. Därför läses den om under låset och
 * slås ihop med det som ska skrivas. Låset hålls inte under nätverksanropen, så att man kan
 * spara händelser medan en synk pågår.
 */
async function writeMergedPartition(path: string, merged: string): Promise<void> {
  await withLock(STORAGE_LOCK, async () => {
    const current = await readTextFile(path);
    await writeTextFile(path, mergeJsonl(current, merged));
  });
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
      await writeMergedPartition(path, merged);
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
